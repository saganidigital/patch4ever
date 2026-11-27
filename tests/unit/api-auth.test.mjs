import assert from 'node:assert/strict'
import crypto from 'node:crypto'
import http from 'node:http'
import { PassThrough } from 'node:stream'
import { describe, it } from 'node:test'
import {
  buildCookieHeader,
  checkAndConsumeRateLimit,
  checkRateLimit,
  clearFailedAttempts,
  getClientIp,
  getCookieName,
  getRateLimitMapSize,
  guardMutationRequest,
  hashPasswordScrypt,
  isAuthConfigured,
  isHttpsRequest,
  isTokenRevoked,
  logSecurityEvent,
  parseCookies,
  readJsonBody,
  recordFailedAttempt,
  requireAdmin,
  revokeToken,
  sendBodyParseError,
  sha256Equal,
  signSessionToken,
  verifyCaptchaIfConfigured,
  verifyPassword,
  verifySessionToken,
} from '../../api/_lib/auth.js'

const TEST_EMAIL = 'admin@patch4ever.com'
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

function makeReqRes({ method = 'POST', headers = {}, rawBody, body, socketRemoteAddress = '127.0.0.1', socketEncrypted = false } = {}) {
  const req = new PassThrough()
  req.method = method
  req.headers = Object.fromEntries(Object.entries(headers).map(([k, v]) => [k.toLowerCase(), v]))
  req.socket = { remoteAddress: socketRemoteAddress, encrypted: socketEncrypted }
  req.destroyCalled = false
  const origDestroy = req.destroy.bind(req)
  req.destroy = (...args) => {
    req.destroyCalled = true
    return origDestroy(...args)
  }
  if (body !== undefined) req.body = body
  if (rawBody !== undefined) {
    req.write(rawBody)
  }
  req.end()

  const resHeaders = new Map()
  const res = {
    statusCode: 200,
    bodyJson: null,
    setHeader(k, v) {
      resHeaders.set(k.toLowerCase(), v)
    },
    getHeader(k) {
      return resHeaders.get(k.toLowerCase())
    },
    status(code) {
      res.statusCode = code
      return res
    },
    json(obj) {
      res.bodyJson = obj
      return res
    },
  }
  return { req, res }
}

describe('api/_lib/auth.js', () => {
  it('getCookieName uses __Host- prefix only in production', async () => {
    await withEnv({ NODE_ENV: 'development', VERCEL_ENV: '' }, () => {
      assert.equal(getCookieName(), 'p4e_admin_token')
    })
    await withEnv({ NODE_ENV: 'production', VERCEL_ENV: '' }, () => {
      assert.equal(getCookieName(), '__Host-p4e_admin_token')
    })
    await withEnv({ NODE_ENV: 'development', VERCEL_ENV: 'production' }, () => {
      assert.equal(getCookieName(), '__Host-p4e_admin_token')
    })
  })

  it('isHttpsRequest ignores x-forwarded-proto and checks socket/prod/vercel', async () => {
    await withEnv({ NODE_ENV: 'development', VERCEL: '', VERCEL_ENV: '' }, () => {
      const { req: spoofed } = makeReqRes({
        socketEncrypted: false,
        headers: { 'x-forwarded-proto': 'https' },
      })
      assert.equal(isHttpsRequest(spoofed), false)

      const { req: tls } = makeReqRes({ socketEncrypted: true })
      assert.equal(isHttpsRequest(tls), true)
    })

    await withEnv({ NODE_ENV: 'development', VERCEL: '1', VERCEL_ENV: '' }, () => {
      const { req } = makeReqRes({ socketEncrypted: false })
      assert.equal(isHttpsRequest(req), true)
    })
  })

  it('buildCookieHeader and parseCookies enforce Secure and omit Domain', () => {
    const prodCookie = buildCookieHeader('__Host-p4e_admin_token', 'abc.def', {
      maxAge: 3600,
      httpOnly: true,
      secure: true,
      sameSite: 'Strict',
      path: '/',
    })
    assert.match(prodCookie, /^__Host-p4e_admin_token=abc\.def; Path=\/; SameSite=Strict; Max-Age=3600; HttpOnly; Secure$/)
    assert.equal(/domain=/i.test(prodCookie), false)

    const devCookie = buildCookieHeader('p4e_admin_token', 'tok', { secure: false })
    assert.equal(devCookie.includes('Secure'), false)

    const parsed = parseCookies({ headers: { cookie: 'a=1; p4e_admin_token=tok%2B1' } })
    assert.equal(parsed.a, '1')
    assert.equal(parsed.p4e_admin_token, 'tok+1')
  })

  it('isAuthConfigured rejects plaintext ADMIN_PASSWORD fallback and short/whitespace secrets', async () => {
    const validHash = hashPasswordScrypt('StrongPass123!')
    await withEnv(
      {
        ADMIN_EMAIL: TEST_EMAIL,
        ADMIN_PASSWORD: 'StrongPass123!',
        ADMIN_PASSWORD_HASH: '',
        ADMIN_SESSION_SECRET: TEST_SECRET,
      },
      () => {
        assert.equal(isAuthConfigured(), false)
      },
    )

    for (const secret of ['', ' '.repeat(40), 'short-secret', `  ${'a'.repeat(30)}  `]) {
      await withEnv(
        {
          ADMIN_EMAIL: TEST_EMAIL,
          ADMIN_PASSWORD_HASH: validHash,
          ADMIN_SESSION_SECRET: secret,
        },
        () => {
          assert.equal(isAuthConfigured(), false)
        },
      )
    }

    await withEnv(
      {
        ADMIN_EMAIL: TEST_EMAIL,
        ADMIN_PASSWORD_HASH: validHash,
        ADMIN_SESSION_SECRET: 'x'.repeat(32),
      },
      () => {
        assert.equal(isAuthConfigured(), true)
      },
    )
  })

  it('hashPasswordScrypt and verifyPassword support parameterized and legacy hashes without plaintext fallback', () => {
    const paramHash = hashPasswordScrypt('StrongPass123!')
    assert.match(paramHash, /^scrypt\$32768\$8\$1\$[0-9a-f]{32}\$[0-9a-f]{128}$/)
    assert.equal(verifyPassword('StrongPass123!', 'StrongPass123!', paramHash), true)
    assert.equal(verifyPassword('WrongPass123!', 'StrongPass123!', paramHash), false)
    assert.equal(verifyPassword('StrongPass123!', 'StrongPass123!', ''), false)

    const salt = crypto.randomBytes(16)
    const key = crypto.scryptSync('LegacyPass123!', salt, 64, { maxmem: 64 * 1024 * 1024 })
    const legacyHash = `scrypt:${salt.toString('hex')}:${key.toString('hex')}`
    assert.equal(verifyPassword('LegacyPass123!', '', legacyHash), true)
    assert.equal(verifyPassword('WrongPass', '', legacyHash), false)

    // Reject out-of-bounds scrypt parameters
    assert.equal(
      verifyPassword('StrongPass123!', '', `scrypt$1048576$8$1$${salt.toString('hex')}$${key.toString('hex')}`),
      false,
    )
    assert.equal(sha256Equal('alpha', 'alpha'), true)
    assert.equal(sha256Equal('alpha', 'beta'), false)
  })

  it('verifySessionToken validates role, sub, exp, and jti', () => {
    const now = Date.now()
    const validToken = signSessionToken(
      { sub: 'ADMIN@patch4ever.com', role: 'admin', jti: 'jti-1234567890abcdef', iat: now, exp: now + 60_000 },
      TEST_SECRET,
    )
    const verified = verifySessionToken(validToken, TEST_SECRET, TEST_EMAIL)
    assert.ok(verified)
    assert.equal(verified.role, 'admin')

    const badCases = [
      signSessionToken({ sub: TEST_EMAIL, role: 'user', jti: 'jti-1234567890abcdef', exp: now + 60_000 }, TEST_SECRET),
      signSessionToken({ sub: 'other@example.com', role: 'admin', jti: 'jti-1234567890abcdef', exp: now + 60_000 }, TEST_SECRET),
      signSessionToken({ sub: TEST_EMAIL, role: 'admin', jti: 'short', exp: now + 60_000 }, TEST_SECRET),
      signSessionToken({ sub: TEST_EMAIL, role: 'admin', jti: 'jti-1234567890abcdef', exp: now - 1000 }, TEST_SECRET),
    ]
    for (const tok of badCases) {
      assert.equal(verifySessionToken(tok, TEST_SECRET, TEST_EMAIL), null)
    }
  })

  it('revokeToken, isTokenRevoked, and requireAdmin block revoked sessions locally and via Redis REST', async () => {
    const hash = hashPasswordScrypt('StrongPass123!')
    const jti = crypto.randomUUID()
    const token = signSessionToken(
      { sub: TEST_EMAIL, role: 'admin', jti, iat: Date.now(), exp: Date.now() + 60_000 },
      TEST_SECRET,
    )

    await withEnv(
      {
        ADMIN_EMAIL: TEST_EMAIL,
        ADMIN_PASSWORD_HASH: hash,
        ADMIN_SESSION_SECRET: TEST_SECRET,
        NODE_ENV: 'test',
        VERCEL_ENV: '',
        UPSTASH_REDIS_REST_URL: '',
        UPSTASH_REDIS_REST_TOKEN: '',
      },
      async () => {
        const { req } = makeReqRes({
          method: 'GET',
          headers: { cookie: `p4e_admin_token=${encodeURIComponent(token)}` },
        })
        const before = await requireAdmin(req)
        assert.equal(before.ok, true)

        await revokeToken(jti, Date.now() + 60_000)
        assert.equal(await isTokenRevoked(jti), true)

        const after = await requireAdmin(req)
        assert.equal(after.ok, false)
        assert.equal(after.status, 401)
      },
    )

    const origFetch = globalThis.fetch
    const redisCalls = []
    try {
      globalThis.fetch = async (url, init) => {
        redisCalls.push({ url, body: JSON.parse(init.body) })
        return {
          ok: true,
          json: async () => [{ result: '1' }],
        }
      }
      await withEnv(
        {
          UPSTASH_REDIS_REST_URL: 'https://redis.example.test',
          UPSTASH_REDIS_REST_TOKEN: 'tok',
        },
        async () => {
          const remoteJti = crypto.randomUUID()
          await revokeToken(remoteJti, Math.floor((Date.now() + 60_000) / 1000))
          assert.equal(await isTokenRevoked(remoteJti), true)
          assert.ok(redisCalls.length >= 1)
        },
      )
    } finally {
      globalThis.fetch = origFetch
    }
  })

  it('guardMutationRequest enforces Sec-Fetch-Site, Origin/Referer, and Content-Type', async () => {
    await withEnv({ ALLOWED_ORIGINS: 'https://custom.example', NODE_ENV: 'test', VERCEL: '', TRUST_PROXY: '' }, () => {
      // Cross-site Sec-Fetch-Site
      const crossSite = makeReqRes({
        headers: { host: 'localhost:5173', origin: 'http://localhost:5173', 'sec-fetch-site': 'cross-site', 'content-type': 'application/json' },
      })
      assert.equal(guardMutationRequest(crossSite.req, crossSite.res), false)
      assert.equal(crossSite.res.statusCode, 403)

      // Origin: null
      const nullOrigin = makeReqRes({
        headers: { host: 'localhost:5173', origin: 'null', 'content-type': 'application/json' },
      })
      assert.equal(guardMutationRequest(nullOrigin.req, nullOrigin.res), false)
      assert.equal(nullOrigin.res.statusCode, 403)

      // Referer fallback mismatch
      const badReferer = makeReqRes({
        headers: { host: 'localhost:5173', referer: 'https://evil.example/form', 'content-type': 'application/json' },
      })
      assert.equal(guardMutationRequest(badReferer.req, badReferer.res), false)
      assert.equal(badReferer.res.statusCode, 403)

      // Non-JSON Content-Type
      const badCt = makeReqRes({
        headers: { host: 'localhost:5173', origin: 'http://localhost:5173', 'content-type': 'text/plain' },
      })
      assert.equal(guardMutationRequest(badCt.req, badCt.res), false)
      assert.equal(badCt.res.statusCode, 415)

      // Allowed custom origin + charset
      const goodCustom = makeReqRes({
        headers: { host: 'localhost:5173', origin: 'https://custom.example', 'content-type': 'application/json; charset=utf-8' },
      })
      assert.equal(guardMutationRequest(goodCustom.req, goodCustom.res), true)

      // Missing Content-Type allowed when requireJson: false
      const deleteCall = makeReqRes({
        method: 'DELETE',
        headers: { host: 'localhost:5173', origin: 'http://localhost:5173' },
      })
      assert.equal(guardMutationRequest(deleteCall.req, deleteCall.res, { requireJson: false }), true)
    })
  })

  it('readJsonBody enforces maxBytes across Content-Length, req.body, and raw streams, and rejects non-objects', async () => {
    const clOver = makeReqRes({ headers: { 'content-length': '33000' }, rawBody: '{"a":1}' })
    await assert.rejects(() => readJsonBody(clOver.req), (err) => err.status === 413)

    const preParsedOver = makeReqRes({ body: { text: 'é'.repeat(20000) } })
    await assert.rejects(() => readJsonBody(preParsedOver.req), (err) => err.status === 413)

    const preParsedNonObj = makeReqRes({ body: ['not-an-object'] })
    await assert.rejects(() => readJsonBody(preParsedNonObj.req), (err) => err.status === 400)

    const streamOver = makeReqRes({ rawBody: JSON.stringify({ data: 'x'.repeat(33000) }) })
    await assert.rejects(() => readJsonBody(streamOver.req), (err) => err.status === 413)
    assert.equal(streamOver.req.destroyCalled, true)

    const malformed = makeReqRes({ rawBody: '{bad json' })
    await assert.rejects(() => readJsonBody(malformed.req), (err) => err.status === 400)

    const empty = makeReqRes({ rawBody: '' })
    await assert.rejects(() => readJsonBody(empty.req), (err) => err.status === 400)

    const valid = makeReqRes({ rawBody: '{"ok":true,"count":3}' })
    const parsed = await readJsonBody(valid.req)
    assert.deepEqual(parsed, { ok: true, count: 3 })
  })

  it('real http.createServer returns HTTP 413 JSON (not ECONNRESET) on chunked >32KB requests', async () => {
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

      try {
        const body = await readJsonBody(req, { maxBytes: 32768 })
        wrappedRes.status(200).json({ ok: true, keys: Object.keys(body) })
      } catch (err) {
        sendBodyParseError(wrappedRes, err)
      }
    })

    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
    try {
      const { port } = server.address()

      const sendChunked = (chunks) =>
        new Promise((resolve, reject) => {
          let gotResponse = false
          const clientReq = http.request(
            {
              host: '127.0.0.1',
              port,
              path: '/api/orders',
              method: 'POST',
              headers: {
                'Content-Type': 'application/json',
                'Transfer-Encoding': 'chunked',
              },
            },
            (clientRes) => {
              gotResponse = true
              const bodyChunks = []
              clientRes.on('data', (d) => bodyChunks.push(d))
              clientRes.on('end', () => {
                resolve({
                  status: clientRes.statusCode,
                  connection: clientRes.headers.connection,
                  body: JSON.parse(Buffer.concat(bodyChunks).toString('utf8')),
                })
              })
              clientRes.on('error', reject)
            },
          )
          clientReq.on('error', (err) => {
            if (!gotResponse) {
              reject(err)
            }
          })
          for (const chunk of chunks) {
            clientReq.write(chunk)
          }
          clientReq.end()
        })

      const oversized = await sendChunked([
        `{"notes":"${'A'.repeat(20000)}`,
        `${'B'.repeat(20000)}"}`,
      ])
      assert.equal(oversized.status, 413)
      assert.equal(oversized.connection, 'close')
      assert.deepEqual(oversized.body, { error: 'Payload too large.' })

      const exactOk = await sendChunked(['{"ok":true}'])
      assert.equal(exactOk.status, 200)
      assert.deepEqual(exactOk.body, { ok: true, keys: ['ok'] })
    } finally {
      await new Promise((resolve) => server.close(resolve))
    }
  })

  it('getClientIp, checkAndConsumeRateLimit, verifyCaptchaIfConfigured, and logSecurityEvent work securely', async () => {
    await withEnv({ TRUST_PROXY: '', VERCEL: '' }, () => {
      const { req } = makeReqRes({
        socketRemoteAddress: '10.0.0.5',
        headers: { 'x-forwarded-for': '203.0.113.1', 'x-real-ip': '203.0.113.2' },
      })
      assert.equal(getClientIp(req), '10.0.0.5')
    })

    await withEnv({ TRUST_PROXY: 'true', VERCEL: '' }, () => {
      const { req } = makeReqRes({
        socketRemoteAddress: '10.0.0.5',
        headers: { 'x-real-ip': '198.51.100.8', 'x-forwarded-for': '203.0.113.1' },
      })
      assert.equal(getClientIp(req), '198.51.100.8')
    })

    // Sync login rate limit helpers still enforce 5 attempts and clear cleanly
    clearFailedAttempts('unit-ip')
    for (let i = 0; i < 5; i++) recordFailedAttempt('unit-ip', 1000 + i)
    assert.equal(checkRateLimit('unit-ip', 2000).blocked, true)
    clearFailedAttempts('unit-ip')
    assert.equal(checkRateLimit('unit-ip', 2000).blocked, false)

    // Bounded Map under 10,050 unique keys
    await withEnv({ UPSTASH_REDIS_REST_URL: '', UPSTASH_REDIS_REST_TOKEN: '' }, async () => {
      for (let i = 0; i < 10050; i++) {
        await checkAndConsumeRateLimit({ key: `unit-flood-${i}`, max: 2, windowMs: 60_000 })
      }
      assert.ok(getRateLimitMapSize() <= 10000)
    })

    // Turnstile skipped when unset, verified via fetch when set
    await withEnv({ TURNSTILE_SECRET_KEY: '' }, async () => {
      const res = await verifyCaptchaIfConfigured('', '127.0.0.1')
      assert.deepEqual(res, { ok: true, skipped: true })
    })

    const origFetch = globalThis.fetch
    try {
      globalThis.fetch = async () => ({ ok: true, json: async () => ({ success: true }) })
      await withEnv({ TURNSTILE_SECRET_KEY: 'turnstile-key' }, async () => {
        const missing = await verifyCaptchaIfConfigured('', '127.0.0.1')
        assert.equal(missing.ok, false)
        const ok = await verifyCaptchaIfConfigured('tok-123', '127.0.0.1')
        assert.equal(ok.ok, true)
      })
    } finally {
      globalThis.fetch = origFetch
    }

    // Structured audit logging strips secrets/PII
    const logs = []
    const origInfo = console.info
    console.info = (...args) => logs.push(args.join(' '))
    try {
      logSecurityEvent('test.event', {
        ip: '198.51.100.42',
        password: 'SecretPassword!',
        email: 'user@example.com',
        token: 'raw-token',
        action: 'allowed',
      })
    } finally {
      console.info = origInfo
    }
    const line = logs.join('\n')
    assert.ok(line.includes('test.event'))
    assert.ok(line.includes('ipHash'))
    assert.equal(line.includes('198.51.100.42'), false)
    assert.equal(line.includes('SecretPassword!'), false)
    assert.equal(line.includes('user@example.com'), false)
    assert.equal(line.includes('raw-token'), false)
  })
})
