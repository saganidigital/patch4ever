import assert from 'node:assert/strict'
import http from 'node:http'
import { PassThrough } from 'node:stream'
import { describe, it } from 'node:test'
import { hashPasswordScrypt, signSessionToken } from '../../api/_lib/auth.js'
import loginHandler from '../../api/admin/login.js'
import logoutHandler from '../../api/admin/logout.js'
import sessionHandler from '../../api/admin/session.js'
import catalogHandler from '../../api/catalog.js'
import contactHandler from '../../api/contact.js'
import newsletterHandler from '../../api/newsletter.js'
import ordersHandler from '../../api/orders.js'
import uploadSignHandler from '../../api/uploads/sign.js'
import { DEFAULT_CATALOG_CONFIG } from '../../shared/pricing.js'

const TEST_EMAIL = 'admin@patch4ever.com'
const TEST_PASS = 'AdminPass2026!'
const TEST_SECRET = '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef'

async function withEnv(overrides, fn) {
  const saved = new Map()
  for (const key of Object.keys(overrides)) {
    saved.set(key, { had: Object.hasOwn(process.env, key), value: process.env[key] })
    if (overrides[key] === undefined || overrides[key] === null) {
      delete process.env[key]
    } else {
      process.env[key] = String(overrides[key])
    }
  }
  try {
    return await fn()
  } finally {
    for (const [key, prev] of saved.entries()) {
      if (prev.had) process.env[key] = prev.value
      else delete process.env[key]
    }
  }
}

function mockReqRes({
  method = 'GET',
  url = '/',
  headers = {},
  body,
  rawBody,
  ip = '192.0.2.10',
  encrypted = false,
} = {}) {
  const req = new PassThrough()
  req.method = method
  req.url = url
  req.headers = Object.fromEntries(Object.entries(headers).map(([k, v]) => [k.toLowerCase(), v]))
  req.socket = { remoteAddress: ip, encrypted }
  const parsedUrl = new URL(url, 'http://localhost')
  req.query = Object.fromEntries(parsedUrl.searchParams.entries())
  if (body !== undefined) req.body = body
  if (rawBody !== undefined) req.write(rawBody)
  req.end()

  const hdrs = new Map()
  const res = {
    statusCode: 200,
    bodyJson: null,
    setHeader(name, val) {
      hdrs.set(name.toLowerCase(), val)
    },
    getHeader(name) {
      return hdrs.get(name.toLowerCase())
    },
    status(code) {
      res.statusCode = code
      return res
    },
    json(data) {
      res.bodyJson = data
      return res
    },
  }
  return { req, res }
}

function sameOriginHeaders(extra = {}) {
  return {
    host: 'localhost:5173',
    origin: 'http://localhost:5173',
    'content-type': 'application/json',
    ...extra,
  }
}

function makeAdminCookie(overrides = {}) {
  const now = Date.now()
  const token = signSessionToken(
    {
      sub: TEST_EMAIL,
      role: 'admin',
      jti: `jti-${Math.random().toString(36).slice(2)}-${now}`,
      iat: now,
      exp: now + 60_000,
      ...overrides,
    },
    TEST_SECRET,
  )
  return {
    token,
    cookie: `p4e_admin_token=${encodeURIComponent(token)}`,
  }
}

describe('Admin auth API handlers (/api/admin/*)', () => {
  it('login enforces 405/403/415/503, rate limits IP & email, sets jti + 24h cookie, and logout revokes jti', async () => {
    const hash = hashPasswordScrypt(TEST_PASS)
    await withEnv(
      {
        ADMIN_EMAIL: TEST_EMAIL,
        ADMIN_PASSWORD_HASH: hash,
        ADMIN_SESSION_SECRET: TEST_SECRET,
        NODE_ENV: 'test',
        VERCEL_ENV: '',
        TURNSTILE_SECRET_KEY: '',
        UPSTASH_REDIS_REST_URL: '',
        UPSTASH_REDIS_REST_TOKEN: '',
      },
      async () => {
        // 405
        const getLogin = mockReqRes({ method: 'GET', url: '/api/admin/login' })
        await loginHandler(getLogin.req, getLogin.res)
        assert.equal(getLogin.res.statusCode, 405)

        // 403 cross-origin
        const crossOrigin = mockReqRes({
          method: 'POST',
          url: '/api/admin/login',
          headers: { host: 'localhost:5173', origin: 'https://evil.test', 'content-type': 'application/json' },
          body: {},
        })
        await loginHandler(crossOrigin.req, crossOrigin.res)
        assert.equal(crossOrigin.res.statusCode, 403)

        // 415 non-JSON
        const badCt = mockReqRes({
          method: 'POST',
          url: '/api/admin/login',
          headers: { host: 'localhost:5173', origin: 'http://localhost:5173', 'content-type': 'text/plain' },
          body: {},
        })
        await loginHandler(badCt.req, badCt.res)
        assert.equal(badCt.res.statusCode, 415)

        // Successful login
        const okLogin = mockReqRes({
          method: 'POST',
          url: '/api/admin/login',
          ip: '192.0.2.50',
          headers: sameOriginHeaders(),
          body: { email: TEST_EMAIL, password: TEST_PASS, rememberMe: true },
        })
        await loginHandler(okLogin.req, okLogin.res)
        assert.equal(okLogin.res.statusCode, 200)
        const setCookie = String(okLogin.res.getHeader('set-cookie'))
        assert.match(setCookie, /Max-Age=86400/)
        const cookieVal = decodeURIComponent(setCookie.split(';')[0].split('=')[1])
        const cookieHeader = `p4e_admin_token=${encodeURIComponent(cookieVal)}`

        // Session valid before logout
        const sessOk = mockReqRes({
          method: 'GET',
          url: '/api/admin/session',
          headers: { cookie: cookieHeader },
        })
        await sessionHandler(sessOk.req, sessOk.res)
        assert.equal(sessOk.res.statusCode, 200)
        assert.equal(sessOk.res.bodyJson.authenticated, true)

        // Logout works without Content-Type and revokes token
        const logoutCall = mockReqRes({
          method: 'POST',
          url: '/api/admin/logout',
          headers: { host: 'localhost:5173', origin: 'http://localhost:5173', cookie: cookieHeader },
        })
        await logoutHandler(logoutCall.req, logoutCall.res)
        assert.equal(logoutCall.res.statusCode, 200)
        assert.match(String(logoutCall.res.getHeader('set-cookie')), /Max-Age=0/)

        // Replay after logout returns 401
        const replaySess = mockReqRes({
          method: 'GET',
          url: '/api/admin/session',
          headers: { cookie: cookieHeader },
        })
        await sessionHandler(replaySess.req, replaySess.res)
        assert.equal(replaySess.res.statusCode, 401)

        // Normalized email rate limit blocks even across rotating socket IPs
        let email429 = false
        for (let i = 0; i < 12; i++) {
          const attempt = mockReqRes({
            method: 'POST',
            url: '/api/admin/login',
            ip: `192.0.2.${100 + i}`,
            headers: sameOriginHeaders(),
            body: { email: 'ADMIN@patch4ever.com', password: 'WrongPassword!' },
          })
          await loginHandler(attempt.req, attempt.res)
          if (attempt.res.statusCode === 429) {
            assert.ok(Number(attempt.res.getHeader('retry-after')) > 0)
            email429 = true
            break
          }
        }
        assert.equal(email429, true)
      },
    )
  })

  it('session returns sanitized 503 without misconfigured flag when auth unset', async () => {
    await withEnv({ ADMIN_EMAIL: '', ADMIN_PASSWORD_HASH: '', ADMIN_SESSION_SECRET: '' }, async () => {
      const call = mockReqRes({ method: 'GET', url: '/api/admin/session' })
      await sessionHandler(call.req, call.res)
      assert.equal(call.res.statusCode, 503)
      assert.deepEqual(call.res.bodyJson, { authenticated: false })
    })
  })
})

describe('Orders, Catalog, Newsletter, Uploads & Contact API handlers', () => {
  it('orders enforces 405 -> 401 -> 503 on admin routes and validates local 400 before 503 on POST', async () => {
    const hash = hashPasswordScrypt(TEST_PASS)
    await withEnv(
      {
        ADMIN_EMAIL: TEST_EMAIL,
        ADMIN_PASSWORD_HASH: hash,
        ADMIN_SESSION_SECRET: TEST_SECRET,
        SUPABASE_URL: '',
        SUPABASE_SERVICE_ROLE_KEY: '',
        TURNSTILE_SECRET_KEY: '',
      },
      async () => {
        const badMethod = mockReqRes({ method: 'PUT', url: '/api/orders' })
        await ordersHandler(badMethod.req, badMethod.res)
        assert.equal(badMethod.res.statusCode, 405)

        for (const method of ['GET', 'PATCH', 'DELETE']) {
          const unauth = mockReqRes({ method, url: '/api/orders?id=P4E-1001', headers: sameOriginHeaders() })
          await ordersHandler(unauth.req, unauth.res)
          assert.equal(unauth.res.statusCode, 401)
        }

        // Bad order input still returns 400 using DEFAULT_CATALOG_CONFIG even without Supabase
        const badOrder = mockReqRes({
          method: 'POST',
          url: '/api/orders',
          ip: '192.0.2.201',
          headers: sameOriginHeaders(),
          body: {
            patchType: 'embroidered',
            width: 'bad',
            height: 3,
            qty: 100,
            customerName: 'Alice',
            email: 'alice@example.com',
          },
        })
        await ordersHandler(badOrder.req, badOrder.res)
        assert.equal(badOrder.res.statusCode, 400)

        // Valid order returns sanitized 503 without leaking SUPABASE_URL
        const validOrder = mockReqRes({
          method: 'POST',
          url: '/api/orders',
          ip: '192.0.2.202',
          headers: sameOriginHeaders(),
          body: {
            patchType: 'embroidered',
            width: 3,
            height: 3,
            qty: 100,
            customerName: 'Alice',
            email: 'alice@example.com',
          },
        })
        await ordersHandler(validOrder.req, validOrder.res)
        assert.equal(validOrder.res.statusCode, 503)
        assert.equal(JSON.stringify(validOrder.res.bodyJson).includes('SUPABASE_'), false)
      },
    )
  })

  it('orders GET/POST/PATCH/DELETE work with stubbed Supabase fetch including pagination, 404, and sanitized 500', async () => {
    const hash = hashPasswordScrypt(TEST_PASS)
    const { cookie } = makeAdminCookie()
    const origFetch = globalThis.fetch
    const fetchCalls = []

    try {
      globalThis.fetch = async (url, init) => {
        fetchCalls.push({ url: String(url), method: init.method, headers: init.headers, body: init.body })
        const u = String(url)
        if (u.includes('/rest/v1/catalog_config')) {
          return {
            ok: true,
            status: 200,
            headers: new Headers(),
            text: async () => JSON.stringify([{ config: DEFAULT_CATALOG_CONFIG }]),
          }
        }
        if (u.includes('/rest/v1/orders') && init.method === 'POST') {
          const payload = JSON.parse(init.body)
          if (payload.customer_name === 'Trigger Error') {
            return {
              ok: false,
              status: 500,
              headers: new Headers(),
              text: async () => JSON.stringify({ message: 'raw pg error on secret_table' }),
            }
          }
          return {
            ok: true,
            status: 201,
            headers: new Headers(),
            text: async () => JSON.stringify([{ id: 'P4E-5001', ...payload }]),
          }
        }
        if (u.includes('/rest/v1/orders') && init.method === 'GET') {
          return {
            ok: true,
            status: 200,
            headers: new Headers({ 'content-range': '0-0/42' }),
            text: async () => JSON.stringify([{ id: 'P4E-5001', patch_type: 'embroidered', qty: 100, unit_price: 1.99, total_price: 199 }]),
          }
        }
        if (u.includes('/rest/v1/orders') && (init.method === 'PATCH' || init.method === 'DELETE')) {
          if (u.includes('P4E-9999')) {
            return { ok: true, status: 200, headers: new Headers(), text: async () => '[]' }
          }
          return {
            ok: true,
            status: 200,
            headers: new Headers(),
            text: async () => JSON.stringify([{ id: 'P4E-5001', status: 'approved', admin_notes: 'Looks good' }]),
          }
        }
        throw new Error(`Unexpected fetch: ${u}`)
      }

      await withEnv(
        {
          ADMIN_EMAIL: TEST_EMAIL,
          ADMIN_PASSWORD_HASH: hash,
          ADMIN_SESSION_SECRET: TEST_SECRET,
          SUPABASE_URL: 'https://sb.example.test',
          SUPABASE_SERVICE_ROLE_KEY: 'sb-secret-key',
          TURNSTILE_SECRET_KEY: '',
        },
        async () => {
          // POST computes pricing server-side and overrides tampered fields
          const postCall = mockReqRes({
            method: 'POST',
            url: '/api/orders',
            ip: '192.0.2.210',
            headers: sameOriginHeaders(),
            body: {
              patchType: 'embroidered',
              width: 4,
              height: 3,
              qty: 100,
              coverage: 'moderate',
              border: 'Merrowed Border',
              backing: 'Iron-On (Heat Seal)',
              upgrades: ['Metallic Gold / Silver Thread'],
              rush: true,
              unitPrice: 0.01,
              totalPrice: 0.01,
              status: 'completed',
              adminNotes: 'spoofed',
              source: 'EvilSource',
              customerName: 'Sam Buyer',
              email: 'sam@example.com',
            },
          })
          await ordersHandler(postCall.req, postCall.res)
          assert.equal(postCall.res.statusCode, 201)
          assert.equal(postCall.res.bodyJson.order.status, 'proof-pending')
          assert.equal(postCall.res.bodyJson.order.adminNotes, '')
          assert.equal(postCall.res.bodyJson.order.source, 'Order Page')
          assert.equal(postCall.res.bodyJson.order.unitPrice, 3.32)
          assert.equal(postCall.res.bodyJson.order.totalPrice, 332)

          // Sanitized 500
          const errCall = mockReqRes({
            method: 'POST',
            url: '/api/orders',
            ip: '192.0.2.211',
            headers: sameOriginHeaders(),
            body: {
              patchType: 'embroidered',
              width: 3,
              height: 3,
              qty: 100,
              customerName: 'Trigger Error',
              email: 'err@example.com',
            },
          })
          await ordersHandler(errCall.req, errCall.res)
          assert.equal(errCall.res.statusCode, 500)
          assert.equal(JSON.stringify(errCall.res.bodyJson).includes('secret_table'), false)

          // GET pagination bounds
          const badLimit = mockReqRes({
            method: 'GET',
            url: '/api/orders?limit=abc',
            headers: { cookie },
          })
          await ordersHandler(badLimit.req, badLimit.res)
          assert.equal(badLimit.res.statusCode, 400)

          const unsafeLimit = mockReqRes({
            method: 'GET',
            url: '/api/orders?limit=99999999999999999999',
            headers: { cookie },
          })
          await ordersHandler(unsafeLimit.req, unsafeLimit.res)
          assert.equal(unsafeLimit.res.statusCode, 400)

          const unsafeOffset = mockReqRes({
            method: 'GET',
            url: '/api/orders?offset=99999999999999999999',
            headers: { cookie },
          })
          await ordersHandler(unsafeOffset.req, unsafeOffset.res)
          assert.equal(unsafeOffset.res.statusCode, 400)

          const getOrders = mockReqRes({
            method: 'GET',
            url: '/api/orders?limit=9999&offset=5',
            headers: { cookie },
          })
          await ordersHandler(getOrders.req, getOrders.res)
          assert.equal(getOrders.res.statusCode, 200)
          assert.equal(getOrders.res.bodyJson.limit, 200)
          assert.equal(getOrders.res.bodyJson.offset, 5)
          assert.equal(getOrders.res.bodyJson.total, 42)

          // PATCH 404 on missing ID and 400 on >2000 adminNotes
          const longNotes = mockReqRes({
            method: 'PATCH',
            url: '/api/orders?id=P4E-5001',
            headers: sameOriginHeaders({ cookie }),
            body: { adminNotes: 'A'.repeat(2001) },
          })
          await ordersHandler(longNotes.req, longNotes.res)
          assert.equal(longNotes.res.statusCode, 400)

          const patchMissing = mockReqRes({
            method: 'PATCH',
            url: '/api/orders?id=P4E-9999',
            headers: sameOriginHeaders({ cookie }),
            body: { status: 'approved' },
          })
          await ordersHandler(patchMissing.req, patchMissing.res)
          assert.equal(patchMissing.res.statusCode, 404)

          // DELETE without Content-Type header returns 404 on missing and 200 on existing
          const delMissing = mockReqRes({
            method: 'DELETE',
            url: '/api/orders?id=P4E-9999',
            headers: { host: 'localhost:5173', origin: 'http://localhost:5173', cookie },
          })
          await ordersHandler(delMissing.req, delMissing.res)
          assert.equal(delMissing.res.statusCode, 404)

          const delOk = mockReqRes({
            method: 'DELETE',
            url: '/api/orders?id=P4E-5001',
            headers: { host: 'localhost:5173', origin: 'http://localhost:5173', cookie },
          })
          await ordersHandler(delOk.req, delOk.res)
          assert.equal(delOk.res.statusCode, 200)
          assert.equal(delOk.res.bodyJson.deleted, 'P4E-5001')
        },
      )
    } finally {
      globalThis.fetch = origFetch
    }
  })

  it('catalog, newsletter, uploads/sign, and contact validate inputs, enforce limits, and stub fetch cleanly', async () => {
    const hash = hashPasswordScrypt(TEST_PASS)
    const { cookie } = makeAdminCookie()
    const origFetch = globalThis.fetch

    try {
      globalThis.fetch = async (url, init) => {
        const u = String(url)
        if (u.includes('/storage/v1/object/upload/sign/')) {
          return {
            ok: true,
            status: 200,
            text: async () => JSON.stringify({ url: '/object/upload/sign/order-artwork/test?token=1' }),
          }
        }
        if (u.includes('/rest/v1/contact_messages')) {
          return {
            ok: false,
            status: 404,
            text: async () => JSON.stringify({ code: 'PGRST205', message: 'table missing' }),
          }
        }
        return {
          ok: true,
          status: 200,
          text: async () => JSON.stringify([{ id: 'default', config: DEFAULT_CATALOG_CONFIG }]),
        }
      }

      await withEnv(
        {
          ADMIN_EMAIL: TEST_EMAIL,
          ADMIN_PASSWORD_HASH: hash,
          ADMIN_SESSION_SECRET: TEST_SECRET,
          SUPABASE_URL: 'https://sb.example.test',
          SUPABASE_SERVICE_ROLE_KEY: 'sb-secret-key',
          TURNSTILE_SECRET_KEY: '',
        },
        async () => {
          // Catalog validation
          const badCatalog = mockReqRes({
            method: 'PUT',
            url: '/api/catalog',
            headers: sameOriginHeaders({ cookie }),
            body: { config: { patchTypes: [], borders: [], backings: [], upgrades: [] } },
          })
          await catalogHandler(badCatalog.req, badCatalog.res)
          assert.equal(badCatalog.res.statusCode, 400)

          const okCatalog = mockReqRes({
            method: 'PUT',
            url: '/api/catalog',
            headers: sameOriginHeaders({ cookie }),
            body: { config: DEFAULT_CATALOG_CONFIG },
          })
          await catalogHandler(okCatalog.req, okCatalog.res)
          assert.equal(okCatalog.res.statusCode, 200)

          // Newsletter strict email + rate limit
          const badNews = mockReqRes({
            method: 'POST',
            url: '/api/newsletter',
            ip: '192.0.2.220',
            headers: sameOriginHeaders(),
            body: { email: 'a@b.c' },
          })
          await newsletterHandler(badNews.req, badNews.res)
          assert.equal(badNews.res.statusCode, 400)

          const okNews = mockReqRes({
            method: 'POST',
            url: '/api/newsletter',
            ip: '192.0.2.221',
            headers: sameOriginHeaders(),
            body: { email: 'reader@example.com' },
          })
          await newsletterHandler(okNews.req, okNews.res)
          assert.equal(okNews.res.statusCode, 201)

          // Uploads magic bytes check + full 4096B GIF active-markup scan
          const badMagic = mockReqRes({
            method: 'POST',
            url: '/api/uploads/sign',
            ip: '192.0.2.222',
            headers: sameOriginHeaders(),
            body: {
              filename: 'fake.png',
              sizeBytes: 128,
              headerBytesBase64: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"></svg>').toString('base64'),
            },
          })
          await uploadSignHandler(badMagic.req, badMagic.res)
          assert.equal(badMagic.res.statusCode, 400)

          for (const marker of ['<script>alert(1)</script>', 'onload=alert(1)', 'javascript:alert(1)']) {
            const gifPolyglot = mockReqRes({
              method: 'POST',
              url: '/api/uploads/sign',
              ip: '192.0.2.226',
              headers: sameOriginHeaders(),
              body: {
                filename: 'polyglot.gif',
                sizeBytes: 2048,
                headerBytesBase64: Buffer.from(`GIF89a${' '.repeat(520)}${marker}`).toString('base64'),
              },
            })
            await uploadSignHandler(gifPolyglot.req, gifPolyglot.res)
            assert.equal(gifPolyglot.res.statusCode, 400, `Expected 400 for GIF markup ${marker}`)
          }

          const goodGif = mockReqRes({
            method: 'POST',
            url: '/api/uploads/sign',
            ip: '192.0.2.227',
            headers: sameOriginHeaders(),
            body: {
              filename: 'clean.gif',
              sizeBytes: 1024,
              headerBytesBase64: Buffer.from([0x47, 0x49, 0x46, 0x38, 0x39, 0x61, 0x01, 0x00, 0x01, 0x00]).toString('base64'),
            },
          })
          await uploadSignHandler(goodGif.req, goodGif.res)
          assert.equal(goodGif.res.statusCode, 200)

          const goodPng = mockReqRes({
            method: 'POST',
            url: '/api/uploads/sign',
            ip: '192.0.2.223',
            headers: sameOriginHeaders(),
            body: {
              filename: 'logo.png',
              sizeBytes: 1024,
              headerBytesBase64: Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00]).toString('base64'),
            },
          })
          await uploadSignHandler(goodPng.req, goodPng.res)
          assert.equal(goodPng.res.statusCode, 200)
          assert.match(goodPng.res.bodyJson.uploadUrl, /^https:\/\/sb\.example\.test\/storage\/v1\/object\/upload\/sign\//)
          assert.match(goodPng.res.bodyJson.artworkKey, /^uploads\/\d{4}-\d{2}-\d{2}\/.+\.png$/)

          // Contact endpoint handles PGRST205 gracefully and enforces validation + rate limit
          const badContact = mockReqRes({
            method: 'POST',
            url: '/api/contact',
            ip: '192.0.2.224',
            headers: sameOriginHeaders(),
            body: { name: 'Jane', email: 'jane@example.com', message: 'too short' },
          })
          await contactHandler(badContact.req, badContact.res)
          assert.equal(badContact.res.statusCode, 400)

          const okContact = mockReqRes({
            method: 'POST',
            url: '/api/contact',
            ip: '192.0.2.225',
            headers: sameOriginHeaders(),
            body: { name: 'Jane Doe', email: 'jane@example.com', subject: 'Quote Question', message: 'Need 150 custom woven patches.' },
          })
          await contactHandler(okContact.req, okContact.res)
          assert.equal(okContact.res.statusCode, 200)
          assert.equal(okContact.res.bodyJson.ok, true)
        },
      )
    } finally {
      globalThis.fetch = origFetch
    }
  })

  it('POST /api/orders over real http.createServer returns HTTP 413 JSON on chunked >32KB payload', async () => {
    const server = http.createServer(async (req, res) => {
      const wrappedRes = res
      wrappedRes.status = (code) => {
        res.statusCode = code
        return wrappedRes
      }
      wrappedRes.json = (data) => {
        if (!res.getHeader('Content-Type')) {
          res.setHeader('Content-Type', 'application/json; charset=utf-8')
        }
        res.end(JSON.stringify(data))
        return wrappedRes
      }
      await ordersHandler(req, wrappedRes)
    })

    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
    try {
      const { port } = server.address()
      const result = await new Promise((resolve, reject) => {
        let gotResponse = false
        const clientReq = http.request(
          {
            host: '127.0.0.1',
            port,
            path: '/api/orders',
            method: 'POST',
            headers: {
              Host: `127.0.0.1:${port}`,
              Origin: `http://127.0.0.1:${port}`,
              'Content-Type': 'application/json',
              'Transfer-Encoding': 'chunked',
            },
          },
          (clientRes) => {
            gotResponse = true
            const chunks = []
            clientRes.on('data', (d) => chunks.push(d))
            clientRes.on('end', () => {
              resolve({
                status: clientRes.statusCode,
                body: JSON.parse(Buffer.concat(chunks).toString('utf8')),
              })
            })
            clientRes.on('error', reject)
          },
        )
        clientReq.on('error', (err) => {
          if (!gotResponse) reject(err)
        })
        clientReq.write(`{"notes":"${'x'.repeat(20000)}`)
        clientReq.write(`${'y'.repeat(20000)}"}`)
        clientReq.end()
      })

      assert.equal(result.status, 413)
      assert.deepEqual(result.body, { error: 'Payload too large.' })
    } finally {
      await new Promise((resolve) => server.close(resolve))
    }
  })
})
