import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { describe, test } from 'node:test'
import {
  REPO_ROOT,
  createMockReqRes,
  dynamicImport,
  makeScryptHash,
  mintAdminCookie,
  parseSetCookies,
  readBuiltBundle,
  runBuildOnce,
  runNpmAuditJson,
  startMockSupabaseServer,
  startViteServer,
  withEnv,
  withViteSsr,
} from './helpers.mjs'

const TEST_SECRET = '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef'
const TEST_ADMIN_PASSWORD = 'StrongTestPassword!2026'
const TEST_ORIGIN = 'http://localhost:5173'
const TEST_HOST = 'localhost:5173'

const VALID_PNG_BYTES = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d])

function sameOriginJsonHeaders(extra = {}) {
  return {
    host: TEST_HOST,
    origin: TEST_ORIGIN,
    'content-type': 'application/json',
    ...extra,
  }
}

function makeOrderSupabaseServer({ catalog, onOrderPost, onCatalogPut } = {}) {
  let activeCatalog = catalog ? structuredClone(catalog) : null
  return startMockSupabaseServer(async (req, res, entry) => {
    if (entry.path === '/rest/v1/catalog_config' && entry.method === 'GET') {
      res.statusCode = 200
      res.setHeader('Content-Type', 'application/json; charset=utf-8')
      res.end(JSON.stringify(activeCatalog ? [{ id: 'default', config: activeCatalog }] : []))
      return
    }
    if (entry.path === '/rest/v1/catalog_config' && entry.method === 'POST') {
      if (onCatalogPut) {
        return onCatalogPut(req, res, entry, (nextCat) => {
          activeCatalog = structuredClone(nextCat)
        })
      }
      if (entry.bodyJson?.config) {
        activeCatalog = structuredClone(entry.bodyJson.config)
      }
      res.statusCode = 201
      res.setHeader('Content-Type', 'application/json; charset=utf-8')
      res.end(JSON.stringify([entry.bodyJson]))
      return
    }
    if (entry.path === '/rest/v1/orders' && entry.method === 'POST') {
      if (onOrderPost) {
        return onOrderPost(req, res, entry)
      }
      const row = Array.isArray(entry.bodyJson) ? entry.bodyJson[0] : entry.bodyJson
      const created = {
        id: 'P4E-9301',
        created_at: '2026-11-30T18:00:00Z',
        updated_at: '2026-11-30T18:00:00Z',
        ...row,
      }
      res.statusCode = 201
      res.setHeader('Content-Type', 'application/json; charset=utf-8')
      res.end(JSON.stringify([created]))
      return
    }
    if (entry.path === '/rest/v1/orders' && (entry.method === 'PATCH' || entry.method === 'DELETE')) {
      res.statusCode = 200
      res.setHeader('Content-Type', 'application/json; charset=utf-8')
      res.end('[]')
      return
    }
    res.statusCode = 200
    res.setHeader('Content-Type', 'application/json; charset=utf-8')
    res.end('[]')
  })
}

async function listSourceFiles(dirPath, exts) {
  const results = []
  const entries = await fs.promises.readdir(dirPath, { withFileTypes: true })
  for (const entry of entries) {
    const full = path.join(dirPath, entry.name)
    if (entry.isDirectory()) {
      results.push(...(await listSourceFiles(full, exts)))
    } else if (exts.some((ext) => entry.name.endsWith(ext))) {
      results.push(full)
    }
  }
  return results
}

function extractBalancedJsonObject(sqlText, startSearch = '{') {
  const startIdx = sqlText.indexOf(startSearch)
  assert.notEqual(startIdx, -1, 'Expected JSON object start in SQL file')
  let depth = 0
  let inString = false
  let escaped = false
  for (let i = startIdx; i < sqlText.length; i++) {
    const ch = sqlText[i]
    if (inString) {
      if (escaped) escaped = false
      else if (ch === '\\') escaped = true
      else if (ch === '"') inString = false
      continue
    }
    if (ch === '"') inString = true
    else if (ch === '{') depth++
    else if (ch === '}') {
      depth--
      if (depth === 0) {
        return JSON.parse(sqlText.slice(startIdx, i + 1))
      }
    }
  }
  throw new assert.AssertionError({ message: 'Unterminated JSON object in SQL file' })
}

function getRouteSegments(appSrc) {
  const routesMatch = /<Routes\b[^>]*>([\s\S]*?)<\/Routes>/.exec(appSrc)
  const body = routesMatch ? routesMatch[1] : appSrc
  return body.split(/<Route\b/).slice(1)
}

function extractUseEffectBlocks(src) {
  const blocks = []
  const re = /\buseEffect\s*\(/g
  let match
  while ((match = re.exec(src)) !== null) {
    const startParen = match.index + match[0].length - 1
    let depth = 0
    let quote = null
    let escaped = false
    for (let i = startParen; i < src.length; i++) {
      const ch = src[i]
      if (quote) {
        if (escaped) escaped = false
        else if (ch === '\\') escaped = true
        else if (ch === quote) quote = null
        continue
      }
      if (ch === "'" || ch === '"' || ch === '`') {
        quote = ch
      } else if (ch === '(') {
        depth++
      } else if (ch === ')') {
        depth--
        if (depth === 0) {
          blocks.push(src.slice(match.index, i + 1))
          break
        }
      }
    }
  }
  return blocks
}

function findUnguardedMemberAccesses(src, varNames) {
  const unguarded = []
  const varAlt = varNames.join('|')
  const re = new RegExp(`\\b(${varAlt})\\.([A-Za-z_$][\\w$]*)\\b`, 'g')
  let match
  while ((match = re.exec(src)) !== null) {
    const varName = match[1]
    const idx = match.index

    // Walk backward up to 3000 chars tracking brace/paren nesting to inspect enclosing conditions & early returns
    const lookbackStart = Math.max(0, idx - 3000)
    const before = src.slice(lookbackStart, idx)

    // 1. Same-statement / same-expression guard (since last ';' or '{')
    const stmtStart = Math.max(before.lastIndexOf(';'), before.lastIndexOf('{'))
    const sameStmt = before.slice(stmtStart + 1)
    const exprGuardRe = new RegExp(
      `(?:\\b${varName}\\?\\.|\\b${varName}\\s*&&|!\\s*${varName}\\s*(?:\\?|\\|\\|))`,
    )
    if (exprGuardRe.test(sameStmt)) continue

    // 2. Unclosed enclosing block conditions (`{typeConfig?.x && (...)}`, `if (typeConfig) { ... }`)
    //    and early-return guards (`if (!typeConfig) return ...`) at the current brace level
    let braceDepth = 0
    let parenDepth = 0
    let quote = null
    let escaped = false
    const unclosedStarts = []
    let currentBlockFloor = 0
    for (let i = before.length - 1; i >= 0; i--) {
      const ch = before[i]
      if (quote) {
        if ((quote === "'" || quote === '"') && ch === '\n') {
          quote = null
        } else if (escaped) {
          escaped = false
        } else if (ch === '\\') {
          escaped = true
        } else if (ch === quote) {
          quote = null
        }
        continue
      }
      if (ch === "'" || ch === '"' || ch === '`') {
        quote = ch
        continue
      }
      if (ch === '}') braceDepth++
      else if (ch === '{') {
        if (braceDepth > 0) braceDepth--
        else {
          unclosedStarts.push(i)
          if (currentBlockFloor === 0) currentBlockFloor = i
        }
      } else if (ch === ')') parenDepth++
      else if (ch === '(') {
        if (parenDepth > 0) parenDepth--
        else unclosedStarts.push(i)
      }
    }

    let guarded = false
    const condGuardRe = new RegExp(
      `(?:\\b${varName}\\?\\.|\\b${varName}\\s*&&|\\bif\\s*\\([^)]*\\b${varName}\\b[^)]*\\)\\s*\\{?$)`,
    )
    for (const openPos of unclosedStarts) {
      const prefix = before.slice(Math.max(0, openPos - 200), openPos + 1)
      if (condGuardRe.test(prefix)) {
        guarded = true
        break
      }
    }
    if (guarded) continue

    // Check for early return guard inside the immediate enclosing function/block
    const blockBody = before.slice(currentBlockFloor)
    const earlyReturnRe = new RegExp(
      `\\bif\\s*\\([^)]*!\\s*${varName}\\b[^)]*\\)\\s*(?:\\{[^}]*\\breturn\\b|return\\b)`,
    )
    if (earlyReturnRe.test(blockBody)) continue

    unguarded.push(`${varName}.${match[2]}`)
  }
  return unguarded
}

function unquoteSqlLiteral(raw) {
  const trimmed = String(raw || '').trim()
  const m = /^'([\s\S]*)'(?:::[a-z0-9_ ]+)?$/i.exec(trimmed)
  if (m) return m[1].replace(/''/g, "'")
  return trimmed
}

function parseOrdersInsertTuples(sqlText) {
  const rows = []
  const insertRe = /\binsert\s+into\s+public\.orders\s*(?:\(([^)]+)\))?\s*values\b/gi
  let match
  while ((match = insertRe.exec(sqlText)) !== null) {
    const cols = match[1]
      ? match[1].split(',').map((c) => c.trim().replace(/^"|"$/g, '').toLowerCase())
      : null
    let i = match.index + match[0].length
    let parenDepth = 0
    let inString = false
    let fields = []
    let cur = ''

    while (i < sqlText.length) {
      const ch = sqlText[i]
      if (inString) {
        cur += ch
        if (ch === "'") {
          if (sqlText[i + 1] === "'") {
            cur += "'"
            i += 2
            continue
          }
          inString = false
        }
        i++
        continue
      }

      // Skip line comments outside strings
      if (ch === '-' && sqlText[i + 1] === '-') {
        const nl = sqlText.indexOf('\n', i)
        i = nl === -1 ? sqlText.length : nl + 1
        continue
      }
      // Skip block comments outside strings
      if (ch === '/' && sqlText[i + 1] === '*') {
        const endComment = sqlText.indexOf('*/', i + 2)
        i = endComment === -1 ? sqlText.length : endComment + 2
        continue
      }

      if (ch === "'") {
        inString = true
        if (parenDepth >= 1) cur += ch
        i++
        continue
      }

      if (parenDepth === 0) {
        if (ch === ';') break
        if (/on\s+conflict\b/i.test(sqlText.slice(i, i + 16))) break
        if (ch === '(') {
          parenDepth = 1
          fields = []
          cur = ''
        }
        i++
        continue
      }

      if (ch === '(') {
        parenDepth++
        cur += ch
      } else if (ch === ')') {
        parenDepth--
        if (parenDepth === 0) {
          fields.push(cur.trim())
          rows.push({ cols, fields })
          cur = ''
        } else {
          cur += ch
        }
      } else if (ch === ',' && parenDepth === 1) {
        fields.push(cur.trim())
        cur = ''
      } else {
        cur += ch
      }
      i++
    }
  }
  return rows
}

function buildFetchResponseFromMockRes(res) {
  const hdrs = new Headers()
  for (const [k, v] of Object.entries(res.getHeaders())) {
    if (Array.isArray(v)) {
      for (const item of v) hdrs.append(k, String(item))
    } else if (v !== undefined) {
      hdrs.set(k, String(v))
    }
  }
  return {
    ok: res.statusCode >= 200 && res.statusCode < 300,
    status: res.statusCode,
    headers: hdrs,
    text: async () => res.bodyText,
    json: async () => res.bodyJson,
  }
}

function assertNoSensitiveLeak(text, label = 'response') {
  for (const forbidden of [
    'SUPABASE_URL',
    'SUPABASE_SERVICE_ROLE_KEY',
    'ADMIN_PASSWORD_HASH',
    'ADMIN_SESSION_SECRET',
    'misconfigured',
    'secret_tbl',
    'secret_orders_tbl',
    'secret_bucket_internal_error',
    'secret_pg_err',
    'PG_INTERNAL',
  ]) {
    assert.equal(text.includes(forbidden), false, `${label} leaked sensitive token "${forbidden}": ${text}`)
  }
}

function runHashPasswordCli(args = [], stdinText = undefined) {
  const scriptPath = path.join(REPO_ROOT, 'scripts/hash-password.mjs')
  assert.equal(fs.existsSync(scriptPath), true, 'Missing scripts/hash-password.mjs')
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [scriptPath, ...args], {
      cwd: REPO_ROOT,
      shell: false,
      windowsHide: true,
      stdio: ['pipe', 'pipe', 'pipe'],
    })
    let stdout = ''
    let stderr = ''
    child.stdout.on('data', (chunk) => {
      stdout += chunk.toString('utf8')
    })
    child.stderr.on('data', (chunk) => {
      stderr += chunk.toString('utf8')
    })
    child.once('exit', (code) => resolve({ code, stdout, stderr }))
    if (stdinText !== undefined) {
      child.stdin.write(stdinText)
      child.stdin.end()
    } else {
      child.stdin.end()
    }
  })
}

// =============================================================================
// Tier 3 Cross-Feature Pairwise Interactions (T3-01 – T3-22)
// =============================================================================
describe('Tier 3: Cross-Feature Pairwise Interactions (T3-01 to T3-22)', () => {
  // ---------------------------------------------------------------------------
  // T3-01 (Int 1a): Guard Rejection Before Login -> Valid Login -> Cross-Origin
  // Logout Non-Revocation -> Same-Origin Logout -> jti Replay Block
  // ---------------------------------------------------------------------------
  test('T3-01 (Int 1a): pre-login guards do not consume quota, cross-origin logout does not revoke jti, same-origin logout blocks replay across admin endpoints', async () => {
    const { verifySessionToken } = await dynamicImport('api/_lib/auth.js')
    const { DEFAULT_CATALOG_CONFIG } = await dynamicImport('shared/pricing.js')
    const { default: loginHandler } = await dynamicImport('api/admin/login.js')
    const { default: sessionHandler } = await dynamicImport('api/admin/session.js')
    const { default: logoutHandler } = await dynamicImport('api/admin/logout.js')
    const { default: ordersHandler } = await dynamicImport('api/orders.js')
    const { default: catalogHandler } = await dynamicImport('api/catalog.js')

    const mockSb = await makeOrderSupabaseServer({ catalog: DEFAULT_CATALOG_CONFIG })
    const email = 'em3-t01@example.com'
    const hash = makeScryptHash(TEST_ADMIN_PASSWORD)
    const ip = '192.0.2.10'

    try {
      await withEnv(
        {
          ADMIN_EMAIL: email,
          ADMIN_PASSWORD_HASH: hash,
          ADMIN_SESSION_SECRET: TEST_SECRET,
          SUPABASE_URL: mockSb.url,
          SUPABASE_SERVICE_ROLE_KEY: 'test-sb-key',
          NODE_ENV: 'test',
          VERCEL_ENV: '',
          VERCEL: '',
          TRUST_PROXY: '',
          TURNSTILE_SECRET_KEY: '',
        },
        async () => {
          // Guard rejections (>5 calls) must NOT consume login rate-limit quota
          for (let i = 0; i < 3; i++) {
            const badOrigin = createMockReqRes({
              method: 'POST',
              url: '/api/admin/login',
              socketRemoteAddress: ip,
              headers: { host: TEST_HOST, origin: 'https://evil.example', 'content-type': 'application/json' },
              body: { email, password: TEST_ADMIN_PASSWORD },
            })
            await loginHandler(badOrigin.req, badOrigin.res)
            assert.equal(badOrigin.res.statusCode, 403)
            assert.equal(badOrigin.res.setCookies.length, 0)

            const badCt = createMockReqRes({
              method: 'POST',
              url: '/api/admin/login',
              socketRemoteAddress: ip,
              headers: { host: TEST_HOST, origin: TEST_ORIGIN, 'content-type': 'text/plain' },
              body: { email, password: TEST_ADMIN_PASSWORD },
            })
            await loginHandler(badCt.req, badCt.res)
            assert.equal(badCt.res.statusCode, 415)
            assert.equal(badCt.res.setCookies.length, 0)
          }

          // Valid login still succeeds with rememberMe: true capped <= 24h
          const validLogin = createMockReqRes({
            method: 'POST',
            url: '/api/admin/login',
            socketRemoteAddress: ip,
            headers: sameOriginJsonHeaders(),
            body: { email, password: TEST_ADMIN_PASSWORD, rememberMe: true },
          })
          await loginHandler(validLogin.req, validLogin.res)
          assert.equal(validLogin.res.statusCode, 200)

          const cookies = parseSetCookies(validLogin.res.setCookies)
          assert.equal(cookies.length, 1)
          const cookie = cookies[0]
          assert.equal(cookie.name, 'p4e_admin_token')
          assert.equal(cookie.attributes.httponly, true)
          assert.equal(cookie.attributes.samesite, 'Strict')
          const maxAge = Number(cookie.attributes['max-age'])
          assert.ok(Number.isFinite(maxAge) && maxAge > 0 && maxAge <= 86400, `Expected Max-Age <= 86400, got ${maxAge}`)

          const claims = verifySessionToken(cookie.value, TEST_SECRET, email)
          assert.ok(claims)
          assert.equal(claims.role, 'admin')
          assert.equal(claims.sub, email)
          assert.ok(typeof claims.jti === 'string' && claims.jti.length >= 16)

          const cookieHdr = `${cookie.name}=${encodeURIComponent(cookie.value)}`

          // Cross-origin logout -> 403 and MUST NOT revoke jti
          const evilLogout = createMockReqRes({
            method: 'POST',
            url: '/api/admin/logout',
            socketRemoteAddress: ip,
            headers: { host: TEST_HOST, origin: 'https://evil.example', cookie: cookieHdr },
          })
          await logoutHandler(evilLogout.req, evilLogout.res)
          assert.equal(evilLogout.res.statusCode, 403)

          const stillActive = createMockReqRes({
            method: 'GET',
            url: '/api/admin/session',
            socketRemoteAddress: ip,
            headers: { cookie: cookieHdr },
          })
          await sessionHandler(stillActive.req, stillActive.res)
          assert.equal(stillActive.res.statusCode, 200)
          assert.equal(stillActive.res.bodyJson.authenticated, true)

          // Same-origin logout WITHOUT Content-Type -> 200 + revokes jti
          const goodLogout = createMockReqRes({
            method: 'POST',
            url: '/api/admin/logout',
            socketRemoteAddress: ip,
            headers: { host: TEST_HOST, origin: TEST_ORIGIN, cookie: cookieHdr },
          })
          await logoutHandler(goodLogout.req, goodLogout.res)
          assert.equal(goodLogout.res.statusCode, 200)
          assert.equal(goodLogout.res.bodyJson.authenticated, false)
          const cleared = parseSetCookies(goodLogout.res.setCookies)
          assert.equal(cleared[0]?.attributes['max-age'], '0')

          // Replay revoked cookie across all 4 admin endpoints -> 401
          const replaySess = createMockReqRes({
            method: 'GET',
            url: '/api/admin/session',
            socketRemoteAddress: ip,
            headers: { cookie: cookieHdr },
          })
          await sessionHandler(replaySess.req, replaySess.res)
          assert.equal(replaySess.res.statusCode, 401)

          const replayGetOrders = createMockReqRes({
            method: 'GET',
            url: '/api/orders',
            socketRemoteAddress: ip,
            headers: { cookie: cookieHdr },
          })
          await ordersHandler(replayGetOrders.req, replayGetOrders.res)
          assert.equal(replayGetOrders.res.statusCode, 401)

          const replayPatchOrder = createMockReqRes({
            method: 'PATCH',
            url: '/api/orders?id=P4E-1000',
            socketRemoteAddress: ip,
            headers: sameOriginJsonHeaders({ cookie: cookieHdr }),
            body: { status: 'approved' },
          })
          await ordersHandler(replayPatchOrder.req, replayPatchOrder.res)
          assert.equal(replayPatchOrder.res.statusCode, 401)

          const replayPutCatalog = createMockReqRes({
            method: 'PUT',
            url: '/api/catalog',
            socketRemoteAddress: ip,
            headers: sameOriginJsonHeaders({ cookie: cookieHdr }),
            body: { config: DEFAULT_CATALOG_CONFIG },
          })
          await catalogHandler(replayPutCatalog.req, replayPutCatalog.res)
          assert.equal(replayPutCatalog.res.statusCode, 401)
        },
      )
    } finally {
      await mockSb.close()
    }
  })

  // ---------------------------------------------------------------------------
  // T3-02 (Int 1b): Prod __Host- Cookie + HTTPS Origin + Dev Cookie Reject +
  // Claim Mismatch + Rotating XFF Flood + Prod Logout
  // ---------------------------------------------------------------------------
  test('T3-02 (Int 1b): production __Host- cookie binding, HTTPS origin check, claim mismatch 401, XFF-resistant 429, and prod logout Secure clear', async () => {
    const { DEFAULT_CATALOG_CONFIG } = await dynamicImport('shared/pricing.js')
    const { default: loginHandler } = await dynamicImport('api/admin/login.js')
    const { default: sessionHandler } = await dynamicImport('api/admin/session.js')
    const { default: logoutHandler } = await dynamicImport('api/admin/logout.js')
    const { default: ordersHandler } = await dynamicImport('api/orders.js')
    const { default: catalogHandler } = await dynamicImport('api/catalog.js')

    const mockSb = await makeOrderSupabaseServer({ catalog: DEFAULT_CATALOG_CONFIG })
    const email = 'em3-t02@example.com'
    const floodEmail = 'em3-t02-flood@example.com'
    const hash = makeScryptHash(TEST_ADMIN_PASSWORD)

    try {
      await withEnv(
        {
          ADMIN_EMAIL: email,
          ADMIN_PASSWORD_HASH: hash,
          ADMIN_SESSION_SECRET: TEST_SECRET,
          SUPABASE_URL: mockSb.url,
          SUPABASE_SERVICE_ROLE_KEY: 'test-sb-key',
          NODE_ENV: 'production',
          VERCEL_ENV: 'production',
          VERCEL: '',
          TRUST_PROXY: '',
          TURNSTILE_SECRET_KEY: '',
        },
        async () => {
          // Plain http:// Origin on HTTPS prod request -> 403
          const httpOrigin = createMockReqRes({
            method: 'POST',
            url: '/api/admin/login',
            socketRemoteAddress: '192.0.2.11',
            socketEncrypted: true,
            headers: {
              host: 'patch4ever.com',
              origin: 'http://patch4ever.com',
              'content-type': 'application/json',
            },
            body: { email, password: TEST_ADMIN_PASSWORD },
          })
          await loginHandler(httpOrigin.req, httpOrigin.res)
          assert.equal(httpOrigin.res.statusCode, 403)

          // Valid https:// Origin -> 200 with __Host-p4e_admin_token; Secure; HttpOnly; SameSite=Strict; Path=/; no Domain
          const prodLogin = createMockReqRes({
            method: 'POST',
            url: '/api/admin/login',
            socketRemoteAddress: '192.0.2.11',
            socketEncrypted: true,
            headers: {
              host: 'patch4ever.com',
              origin: 'https://patch4ever.com',
              'content-type': 'application/json',
            },
            body: { email, password: TEST_ADMIN_PASSWORD },
          })
          await loginHandler(prodLogin.req, prodLogin.res)
          assert.equal(prodLogin.res.statusCode, 200)

          const cookies = parseSetCookies(prodLogin.res.setCookies)
          assert.equal(cookies.length, 1)
          const prodCookie = cookies[0]
          assert.equal(prodCookie.name, '__Host-p4e_admin_token')
          assert.equal(prodCookie.attributes.secure, true)
          assert.equal(prodCookie.attributes.httponly, true)
          assert.equal(prodCookie.attributes.samesite, 'Strict')
          assert.equal(prodCookie.attributes.path, '/')
          assert.equal(prodCookie.attributes.domain, undefined)

          // Dev cookie name rejected in production (401)
          const devNamePut = createMockReqRes({
            method: 'PUT',
            url: '/api/catalog',
            socketRemoteAddress: '192.0.2.11',
            socketEncrypted: true,
            headers: {
              host: 'patch4ever.com',
              origin: 'https://patch4ever.com',
              'content-type': 'application/json',
              cookie: `p4e_admin_token=${encodeURIComponent(prodCookie.value)}`,
            },
            body: { config: DEFAULT_CATALOG_CONFIG },
          })
          await catalogHandler(devNamePut.req, devNamePut.res)
          assert.equal(devNamePut.res.statusCode, 401)

          // Token claim mismatches (wrong role / wrong sub) -> 401
          const badRole = mintAdminCookie({
            email,
            secret: TEST_SECRET,
            role: 'viewer',
            cookieName: '__Host-p4e_admin_token',
          })
          const badSub = mintAdminCookie({
            email: 'em3-other@example.com',
            secret: TEST_SECRET,
            role: 'admin',
            cookieName: '__Host-p4e_admin_token',
          })

          for (const bad of [badRole, badSub]) {
            const sRes = createMockReqRes({
              method: 'GET',
              url: '/api/admin/session',
              socketRemoteAddress: '192.0.2.11',
              socketEncrypted: true,
              headers: { cookie: bad.cookieHeader },
            })
            await sessionHandler(sRes.req, sRes.res)
            assert.equal(sRes.res.statusCode, 401)

            const oRes = createMockReqRes({
              method: 'GET',
              url: '/api/orders',
              socketRemoteAddress: '192.0.2.11',
              socketEncrypted: true,
              headers: { cookie: bad.cookieHeader },
            })
            await ordersHandler(oRes.req, oRes.res)
            assert.equal(oRes.res.statusCode, 401)
          }

          // Prod logout clears __Host- cookie with Secure & Max-Age=0
          const prodLogout = createMockReqRes({
            method: 'POST',
            url: '/api/admin/logout',
            socketRemoteAddress: '192.0.2.11',
            socketEncrypted: true,
            headers: {
              host: 'patch4ever.com',
              origin: 'https://patch4ever.com',
              cookie: `${prodCookie.name}=${encodeURIComponent(prodCookie.value)}`,
            },
          })
          await logoutHandler(prodLogout.req, prodLogout.res)
          assert.equal(prodLogout.res.statusCode, 200)
          const cleared = parseSetCookies(prodLogout.res.setCookies)
          assert.equal(cleared[0]?.name, '__Host-p4e_admin_token')
          assert.equal(cleared[0]?.attributes.secure, true)
          assert.equal(cleared[0]?.attributes['max-age'], '0')
        },
      )

      // Rotating X-Forwarded-For on same socket IP still triggers 429 + Retry-After
      await withEnv(
        {
          ADMIN_EMAIL: floodEmail,
          ADMIN_PASSWORD_HASH: hash,
          ADMIN_SESSION_SECRET: TEST_SECRET,
          NODE_ENV: 'production',
          VERCEL_ENV: 'production',
          VERCEL: '',
          TRUST_PROXY: '',
          TURNSTILE_SECRET_KEY: '',
        },
        async () => {
          let saw429 = false
          let retryAfter = 0
          for (let i = 0; i < 8; i++) {
            const attempt = createMockReqRes({
              method: 'POST',
              url: '/api/admin/login',
              socketRemoteAddress: '192.0.2.12',
              socketEncrypted: true,
              headers: {
                host: 'patch4ever.com',
                origin: 'https://patch4ever.com',
                'content-type': 'application/json',
                'x-forwarded-for': `192.0.2.${200 + i}`,
              },
              body: { email: floodEmail, password: 'WrongPassword!2026' },
            })
            await loginHandler(attempt.req, attempt.res)
            if (attempt.res.statusCode === 429) {
              saw429 = true
              retryAfter = Number(attempt.res.getHeader('Retry-After'))
              break
            }
          }
          assert.equal(saw429, true, 'Expected 429 despite rotating X-Forwarded-For')
          assert.ok(Number.isFinite(retryAfter) && retryAfter > 0)
        },
      )
    } finally {
      await mockSb.close()
    }
  })

  // ---------------------------------------------------------------------------
  // T3-03 (Int 2a): 405 -> 401 -> 403/415/413/400 -> 503 Precedence Matrix
  // ---------------------------------------------------------------------------
  test('T3-03 (Int 2a): admin route precedence 405 -> 401 -> 403/415/413/400 -> sanitized 503 when Supabase blank', async () => {
    const { DEFAULT_CATALOG_CONFIG } = await dynamicImport('shared/pricing.js')
    const { default: ordersHandler } = await dynamicImport('api/orders.js')
    const { default: catalogHandler } = await dynamicImport('api/catalog.js')

    const email = 'em3-t03@example.com'
    const hash = makeScryptHash(TEST_ADMIN_PASSWORD)
    const ip = '192.0.2.20'

    await withEnv(
      {
        ADMIN_EMAIL: email,
        ADMIN_PASSWORD_HASH: hash,
        ADMIN_SESSION_SECRET: TEST_SECRET,
        SUPABASE_URL: '',
        SUPABASE_SERVICE_ROLE_KEY: '',
        NODE_ENV: 'test',
        VERCEL_ENV: '',
      },
      async () => {
        const adminCookie = mintAdminCookie({ email, secret: TEST_SECRET })

        // 1. 405 unsupported methods (even unauthenticated)
        for (const [handler, method, url] of [
          [ordersHandler, 'PUT', '/api/orders'],
          [catalogHandler, 'POST', '/api/catalog'],
          [catalogHandler, 'DELETE', '/api/catalog'],
        ]) {
          const { req, res } = createMockReqRes({ method, url, socketRemoteAddress: ip })
          await handler(req, res)
          assert.equal(res.statusCode, 405, `Expected 405 for ${method} ${url}`)
        }

        // 2. Unauthenticated admin calls -> 401 (never 503), even with bad Origin/CT
        for (const opts of [
          { handler: ordersHandler, method: 'GET', url: '/api/orders', headers: {} },
          {
            handler: ordersHandler,
            method: 'PATCH',
            url: '/api/orders?id=P4E-100',
            headers: { host: TEST_HOST, origin: 'https://evil.example', 'content-type': 'text/plain' },
            body: { status: 'approved' },
          },
          {
            handler: ordersHandler,
            method: 'DELETE',
            url: '/api/orders?id=P4E-100',
            headers: { host: TEST_HOST, origin: 'https://evil.example' },
          },
          {
            handler: catalogHandler,
            method: 'PUT',
            url: '/api/catalog',
            headers: { host: TEST_HOST, origin: 'https://evil.example', 'content-type': 'text/plain' },
            body: { config: DEFAULT_CATALOG_CONFIG },
          },
        ]) {
          const { req, res } = createMockReqRes({
            method: opts.method,
            url: opts.url,
            socketRemoteAddress: ip,
            headers: opts.headers,
            body: opts.body,
          })
          await opts.handler(req, res)
          assert.equal(res.statusCode, 401, `Expected 401 for unauth ${opts.method} ${opts.url}`)
        }

        // 3. Authenticated pre-DB guards (403, 415, 400, 413) execute BEFORE 503
        const badOrigin = createMockReqRes({
          method: 'PATCH',
          url: '/api/orders?id=P4E-100',
          socketRemoteAddress: ip,
          headers: {
            host: TEST_HOST,
            origin: 'https://evil.example',
            'content-type': 'application/json',
            cookie: adminCookie.cookieHeader,
          },
          body: { status: 'approved' },
        })
        await ordersHandler(badOrigin.req, badOrigin.res)
        assert.equal(badOrigin.res.statusCode, 403)

        const badCt = createMockReqRes({
          method: 'PATCH',
          url: '/api/orders?id=P4E-100',
          socketRemoteAddress: ip,
          headers: {
            host: TEST_HOST,
            origin: TEST_ORIGIN,
            'content-type': 'text/plain',
            cookie: adminCookie.cookieHeader,
          },
          body: { status: 'approved' },
        })
        await ordersHandler(badCt.req, badCt.res)
        assert.equal(badCt.res.statusCode, 415)

        const badId = createMockReqRes({
          method: 'PATCH',
          url: '/api/orders?id=bad',
          socketRemoteAddress: ip,
          headers: sameOriginJsonHeaders({ cookie: adminCookie.cookieHeader }),
          body: { status: 'approved' },
        })
        await ordersHandler(badId.req, badId.res)
        assert.equal(badId.res.statusCode, 400)

        const bigParsed = createMockReqRes({
          method: 'PATCH',
          url: '/api/orders?id=P4E-100',
          socketRemoteAddress: ip,
          headers: sameOriginJsonHeaders({ cookie: adminCookie.cookieHeader }),
          body: { adminNotes: 'x'.repeat(33000) },
        })
        await ordersHandler(bigParsed.req, bigParsed.res)
        assert.equal(bigParsed.res.statusCode, 413)

        const bigStream = createMockReqRes({
          method: 'PATCH',
          url: '/api/orders?id=P4E-100',
          socketRemoteAddress: ip,
          headers: sameOriginJsonHeaders({ cookie: adminCookie.cookieHeader }),
          rawBody: JSON.stringify({ adminNotes: 'y'.repeat(33000) }),
        })
        await ordersHandler(bigStream.req, bigStream.res)
        assert.equal(bigStream.res.statusCode, 413)
        assert.equal(bigStream.req.destroyCalled, true)

        // 4. Valid authenticated admin mutations -> sanitized 503
        for (const call of [
          { handler: ordersHandler, method: 'GET', url: '/api/orders', headers: { cookie: adminCookie.cookieHeader } },
          {
            handler: ordersHandler,
            method: 'PATCH',
            url: '/api/orders?id=P4E-100',
            headers: sameOriginJsonHeaders({ cookie: adminCookie.cookieHeader }),
            body: { status: 'approved' },
          },
          {
            handler: ordersHandler,
            method: 'DELETE',
            url: '/api/orders?id=P4E-100',
            headers: { host: TEST_HOST, origin: TEST_ORIGIN, cookie: adminCookie.cookieHeader },
          },
          {
            handler: catalogHandler,
            method: 'PUT',
            url: '/api/catalog',
            headers: sameOriginJsonHeaders({ cookie: adminCookie.cookieHeader }),
            body: { config: DEFAULT_CATALOG_CONFIG },
          },
        ]) {
          const { req, res } = createMockReqRes({
            method: call.method,
            url: call.url,
            socketRemoteAddress: ip,
            headers: call.headers,
            body: call.body,
          })
          await call.handler(req, res)
          assert.equal(res.statusCode, 503, `Expected 503 for valid ${call.method} ${call.url}`)
          assertNoSensitiveLeak(res.bodyText, `${call.method} ${call.url}`)
        }
      },
    )
  })

  // ---------------------------------------------------------------------------
  // T3-04 (Int 2b): Public Routes vs Auth-Unconfigured admin/* Routes
  // ---------------------------------------------------------------------------
  test('T3-04 (Int 2b): public routes vs auth-unconfigured admin/* routes enforce 403/400 before sanitized 503', async () => {
    const { default: catalogHandler } = await dynamicImport('api/catalog.js')
    const { default: ordersHandler } = await dynamicImport('api/orders.js')
    const { default: newsletterHandler } = await dynamicImport('api/newsletter.js')
    const { default: sessionHandler } = await dynamicImport('api/admin/session.js')
    const { default: loginHandler } = await dynamicImport('api/admin/login.js')

    await withEnv(
      {
        SUPABASE_URL: '',
        SUPABASE_SERVICE_ROLE_KEY: '',
        ADMIN_EMAIL: '',
        ADMIN_PASSWORD_HASH: '',
        ADMIN_SESSION_SECRET: 'too-short',
        TURNSTILE_SECRET_KEY: '',
      },
      async () => {
        const catRes = createMockReqRes({ method: 'GET', url: '/api/catalog', socketRemoteAddress: '192.0.2.21' })
        await catalogHandler(catRes.req, catRes.res)
        assert.equal(catRes.res.statusCode, 503)
        assertNoSensitiveLeak(catRes.res.bodyText, 'GET /api/catalog')

        const badOrder = createMockReqRes({
          method: 'POST',
          url: '/api/orders',
          socketRemoteAddress: '192.0.2.22',
          headers: sameOriginJsonHeaders(),
          body: { patchType: 'pvc', width: 3, height: 3, qty: 1, customerName: 'Buyer', email: 'em3-t04@example.com' },
        })
        await ordersHandler(badOrder.req, badOrder.res)
        assert.equal(badOrder.res.statusCode, 400)

        const validOrder = createMockReqRes({
          method: 'POST',
          url: '/api/orders',
          socketRemoteAddress: '192.0.2.21',
          headers: sameOriginJsonHeaders(),
          body: { patchType: 'embroidered', width: 3, height: 3, qty: 100, customerName: 'Buyer', email: 'em3-t04@example.com' },
        })
        await ordersHandler(validOrder.req, validOrder.res)
        assert.equal(validOrder.res.statusCode, 503)
        assertNoSensitiveLeak(validOrder.res.bodyText, 'POST /api/orders')

        const validNews = createMockReqRes({
          method: 'POST',
          url: '/api/newsletter',
          socketRemoteAddress: '192.0.2.21',
          headers: sameOriginJsonHeaders(),
          body: { email: 'em3-t04@example.com' },
        })
        await newsletterHandler(validNews.req, validNews.res)
        assert.equal(validNews.res.statusCode, 503)
        assertNoSensitiveLeak(validNews.res.bodyText, 'POST /api/newsletter')

        const sessRes = createMockReqRes({ method: 'GET', url: '/api/admin/session', socketRemoteAddress: '192.0.2.23' })
        await sessionHandler(sessRes.req, sessRes.res)
        assert.equal(sessRes.res.statusCode, 503)
        assert.equal(sessRes.res.bodyJson.authenticated, false)
        assert.equal('misconfigured' in sessRes.res.bodyJson, false)

        const evilLogin = createMockReqRes({
          method: 'POST',
          url: '/api/admin/login',
          socketRemoteAddress: '192.0.2.23',
          headers: { host: TEST_HOST, origin: 'https://evil.example', 'content-type': 'application/json' },
          body: { email: 'em3-t04@example.com', password: 'pw' },
        })
        await loginHandler(evilLogin.req, evilLogin.res)
        assert.equal(evilLogin.res.statusCode, 403)

        const goodLogin = createMockReqRes({
          method: 'POST',
          url: '/api/admin/login',
          socketRemoteAddress: '192.0.2.23',
          headers: sameOriginJsonHeaders(),
          body: { email: 'em3-t04@example.com', password: 'pw' },
        })
        await loginHandler(goodLogin.req, goodLogin.res)
        assert.equal(goodLogin.res.statusCode, 503)
        assertNoSensitiveLeak(goodLogin.res.bodyText, 'POST /api/admin/login')
      },
    )
  })

  // ---------------------------------------------------------------------------
  // T3-05 (Int 3a): Admin PUT /api/catalog -> GET /api/catalog -> POST /api/orders
  // ---------------------------------------------------------------------------
  test('T3-05 (Int 3a): admin PUT /api/catalog enforces schema (400), updates GET /api/catalog, and controls POST /api/orders acceptance & pricing', async () => {
    const { DEFAULT_CATALOG_CONFIG } = await dynamicImport('shared/pricing.js')
    const { default: catalogHandler } = await dynamicImport('api/catalog.js')
    const { default: ordersHandler } = await dynamicImport('api/orders.js')

    const mockSb = await makeOrderSupabaseServer({ catalog: DEFAULT_CATALOG_CONFIG })
    const adminEmail = 'em3-t05-admin@example.com'
    const hash = makeScryptHash(TEST_ADMIN_PASSWORD)

    try {
      await withEnv(
        {
          ADMIN_EMAIL: adminEmail,
          ADMIN_PASSWORD_HASH: hash,
          ADMIN_SESSION_SECRET: TEST_SECRET,
          SUPABASE_URL: mockSb.url,
          SUPABASE_SERVICE_ROLE_KEY: 'test-sb-key',
          NODE_ENV: 'test',
          VERCEL_ENV: '',
          TURNSTILE_SECRET_KEY: '',
        },
        async () => {
          const adminCookie = mintAdminCookie({ email: adminEmail, secret: TEST_SECRET })

          // 1. Invalid catalog update -> 400
          const badCfg = structuredClone(DEFAULT_CATALOG_CONFIG)
          badCfg.patchTypes[0].minQty = 0
          const badPut = createMockReqRes({
            method: 'PUT',
            url: '/api/catalog',
            socketRemoteAddress: '192.0.2.30',
            headers: sameOriginJsonHeaders({ cookie: adminCookie.cookieHeader }),
            body: { config: badCfg },
          })
          await catalogHandler(badPut.req, badPut.res)
          assert.equal(badPut.res.statusCode, 400)

          // 2. Valid catalog update: raise embroidered minQty to 50, disable rush, disable woven, raise iron-on to 0.30
          const nextCfg = structuredClone(DEFAULT_CATALOG_CONFIG)
          const emb = nextCfg.patchTypes.find((p) => p.id === 'embroidered')
          const woven = nextCfg.patchTypes.find((p) => p.id === 'woven')
          const ironOn = nextCfg.backings.find((b) => b.id === 'iron-on')
          emb.minQty = 50
          emb.rushAvailable = false
          woven.enabled = false
          ironOn.pricePerPatch = 0.30

          const goodPut = createMockReqRes({
            method: 'PUT',
            url: '/api/catalog',
            socketRemoteAddress: '192.0.2.30',
            headers: sameOriginJsonHeaders({ cookie: adminCookie.cookieHeader }),
            body: { config: nextCfg },
          })
          await catalogHandler(goodPut.req, goodPut.res)
          assert.equal(goodPut.res.statusCode, 200)

          // 3. Public GET /api/catalog reflects update
          const pubGet = createMockReqRes({
            method: 'GET',
            url: '/api/catalog',
            socketRemoteAddress: '192.0.2.31',
          })
          await catalogHandler(pubGet.req, pubGet.res)
          assert.equal(pubGet.res.statusCode, 200)
          assert.equal(pubGet.res.bodyJson.config.patchTypes.find((p) => p.id === 'woven').enabled, false)
          assert.equal(pubGet.res.bodyJson.config.patchTypes.find((p) => p.id === 'embroidered').minQty, 50)
          assert.equal(pubGet.res.bodyJson.config.backings.find((b) => b.id === 'iron-on').pricePerPatch, 0.30)

          // 4. Orders violating updated catalog rules -> 400 & 0 inserts
          for (const badOrder of [
            { patchType: 'embroidered', width: 3, height: 3, qty: 20 },
            { patchType: 'woven', width: 3, height: 3, qty: 100 },
            { patchType: 'embroidered', width: 3, height: 3, qty: 100, rush: true },
          ]) {
            const r = createMockReqRes({
              method: 'POST',
              url: '/api/orders',
              socketRemoteAddress: '192.0.2.31',
              headers: sameOriginJsonHeaders(),
              body: { ...badOrder, customerName: 'Buyer', email: 'em3-t05-buyer@example.com' },
            })
            await ordersHandler(r.req, r.res)
            assert.equal(r.res.statusCode, 400)
          }
          assert.equal(
            mockSb.requests.filter((r) => r.method === 'POST' && r.path === '/rest/v1/orders').length,
            0,
          )

          // 5. Valid order uses updated iron-on surcharge (1.99 + 0.30 = 2.29)
          const okOrder = createMockReqRes({
            method: 'POST',
            url: '/api/orders',
            socketRemoteAddress: '192.0.2.31',
            headers: sameOriginJsonHeaders(),
            body: {
              patchType: 'embroidered',
              width: 3,
              height: 3,
              qty: 100,
              backing: 'iron-on',
              customerName: 'Buyer',
              email: 'em3-t05-buyer@example.com',
            },
          })
          await ordersHandler(okOrder.req, okOrder.res)
          assert.equal(okOrder.res.statusCode, 201)
          assert.equal(okOrder.res.bodyJson.order.unitPrice, 2.29)
          assert.equal(okOrder.res.bodyJson.order.totalPrice, 229)
        },
      )
    } finally {
      await mockSb.close()
    }
  })

  // ---------------------------------------------------------------------------
  // T3-06 (Int 3b): POST /api/orders Rate Limiting + Pre-RL vs Domain 400s
  // ---------------------------------------------------------------------------
  test('T3-06 (Int 3b): POST /api/orders pre-RL guards (403/415/413) preserve quota, domain 400s consume quota, and 429 makes zero DB calls', async () => {
    const { DEFAULT_CATALOG_CONFIG } = await dynamicImport('shared/pricing.js')
    const { default: ordersHandler } = await dynamicImport('api/orders.js')

    const mockSb = await makeOrderSupabaseServer({ catalog: DEFAULT_CATALOG_CONFIG })
    const ip = '192.0.2.32'

    try {
      await withEnv(
        {
          SUPABASE_URL: mockSb.url,
          SUPABASE_SERVICE_ROLE_KEY: 'test-sb-key',
          TURNSTILE_SECRET_KEY: '',
        },
        async () => {
          // 6 pre-RL guard rejections (2x 403, 2x 415, 2x 413)
          for (let i = 0; i < 2; i++) {
            const c403 = createMockReqRes({
              method: 'POST',
              url: '/api/orders',
              socketRemoteAddress: ip,
              headers: { host: TEST_HOST, origin: 'https://evil.example', 'content-type': 'application/json' },
              body: { patchType: 'embroidered', width: 3, height: 3, qty: 100 },
            })
            await ordersHandler(c403.req, c403.res)
            assert.equal(c403.res.statusCode, 403)

            const c415 = createMockReqRes({
              method: 'POST',
              url: '/api/orders',
              socketRemoteAddress: ip,
              headers: { host: TEST_HOST, origin: TEST_ORIGIN, 'content-type': 'text/plain' },
              body: { patchType: 'embroidered', width: 3, height: 3, qty: 100 },
            })
            await ordersHandler(c415.req, c415.res)
            assert.equal(c415.res.statusCode, 415)

            const c413 = createMockReqRes({
              method: 'POST',
              url: '/api/orders',
              socketRemoteAddress: ip,
              headers: sameOriginJsonHeaders(),
              rawBody: JSON.stringify({ notes: 'a'.repeat(33000) }),
            })
            await ordersHandler(c413.req, c413.res)
            assert.equal(c413.res.statusCode, 413)
          }
          assert.equal(mockSb.requests.length, 0)

          // 5 domain calls: 2 domain 400s + 3 valid 201s -> none are 429
          for (let i = 0; i < 2; i++) {
            const dom400 = createMockReqRes({
              method: 'POST',
              url: '/api/orders',
              socketRemoteAddress: ip,
              headers: sameOriginJsonHeaders(),
              body: {
                patchType: 'pvc',
                width: 3,
                height: 3,
                qty: 10,
                customerName: 'RL Tester',
                email: 'em3-t06@example.com',
              },
            })
            await ordersHandler(dom400.req, dom400.res)
            assert.equal(dom400.res.statusCode, 400)
          }
          for (let i = 0; i < 3; i++) {
            const ok201 = createMockReqRes({
              method: 'POST',
              url: '/api/orders',
              socketRemoteAddress: ip,
              headers: sameOriginJsonHeaders(),
              body: {
                patchType: 'embroidered',
                width: 3,
                height: 3,
                qty: 100,
                customerName: 'RL Tester',
                email: 'em3-t06@example.com',
              },
            })
            await ordersHandler(ok201.req, ok201.res)
            assert.equal(ok201.res.statusCode, 201)
          }

          // 6th call -> 429 + Retry-After, 0 new Supabase requests
          const beforeCount = mockSb.requests.length
          const throttled = createMockReqRes({
            method: 'POST',
            url: '/api/orders',
            socketRemoteAddress: ip,
            headers: sameOriginJsonHeaders(),
            body: {
              patchType: 'embroidered',
              width: 3,
              height: 3,
              qty: 100,
              customerName: 'RL Tester',
              email: 'em3-t06@example.com',
            },
          })
          await ordersHandler(throttled.req, throttled.res)
          assert.equal(throttled.res.statusCode, 429)
          assert.ok(Number(throttled.res.getHeader('Retry-After')) > 0)
          assert.equal(mockSb.requests.length, beforeCount, 'Throttled 429 must make 0 Supabase requests')
        },
      )
    } finally {
      await mockSb.close()
    }
  })

  // ---------------------------------------------------------------------------
  // T3-07 (Int 4a): Leather & PVC Variants + Coverage + Deduplication + Rush +
  // Canonical Size + Tamper Override + Positive Prices
  // ---------------------------------------------------------------------------
  test('T3-07 (Int 4a): POST /api/orders canonicalizes leather/PVC/coverage, deduplicates upgrades, derives size, overrides tampering, and satisfies >0 prices', async () => {
    const { DEFAULT_CATALOG_CONFIG } = await dynamicImport('shared/pricing.js')
    const { default: ordersHandler } = await dynamicImport('api/orders.js')

    const mockSb = await makeOrderSupabaseServer({ catalog: DEFAULT_CATALOG_CONFIG })

    try {
      await withEnv(
        {
          SUPABASE_URL: mockSb.url,
          SUPABASE_SERVICE_ROLE_KEY: 'test-sb-key',
          TURNSTILE_SECRET_KEY: '',
        },
        async () => {
          // Case A: Leather genuine-debossed + duplicate upgrades + tampered metadata
          const leatherReq = createMockReqRes({
            method: 'POST',
            url: '/api/orders',
            socketRemoteAddress: '192.0.2.40',
            headers: sameOriginJsonHeaders(),
            body: {
              patchType: 'leather',
              coverage: 'Genuine Leather · Debossed',
              width: 2.5,
              height: 3.5,
              qty: 100,
              border: 'hot-cut',
              backing: 'iron-on',
              upgrades: ['poly-bag', 'Individual Poly Bag'],
              unitPrice: 0.01,
              totalPrice: 1.0,
              size: 1.0,
              status: 'completed',
              adminNotes: 'bypassed',
              source: 'EvilClient',
              artworkKey: 'uploads/2026-11-30/leather-crest.png',
              customerName: 'Leather Buyer',
              email: 'em3-t07-a@example.com',
            },
          })
          await ordersHandler(leatherReq.req, leatherReq.res)
          assert.equal(leatherReq.res.statusCode, 201)

          // Case B: PVC 3D + Free Quote
          const pvcReq = createMockReqRes({
            method: 'POST',
            url: '/api/orders',
            socketRemoteAddress: '192.0.2.41',
            headers: sameOriginJsonHeaders(),
            body: {
              patchType: 'pvc',
              coverage: '3D Molded PVC',
              width: 3,
              height: 3,
              qty: 100,
              backing: 'no-backing',
              source: 'Free Quote',
              customerName: 'PVC Buyer',
              email: 'em3-t07-b@example.com',
            },
          })
          await ordersHandler(pvcReq.req, pvcReq.res)
          assert.equal(pvcReq.res.statusCode, 201)

          // Case C: Embroidered 75% + Rush
          const embReq = createMockReqRes({
            method: 'POST',
            url: '/api/orders',
            socketRemoteAddress: '192.0.2.42',
            headers: sameOriginJsonHeaders(),
            body: {
              patchType: 'embroidered',
              coverage: '75%',
              width: 3,
              height: 3,
              qty: 100,
              rush: true,
              customerName: 'Emb Buyer',
              email: 'em3-t07-c@example.com',
            },
          })
          await ordersHandler(embReq.req, embReq.res)
          assert.equal(embReq.res.statusCode, 201)

          const inserts = mockSb.requests
            .filter((r) => r.method === 'POST' && r.path === '/rest/v1/orders')
            .map((r) => (Array.isArray(r.bodyJson) ? r.bodyJson[0] : r.bodyJson))
          assert.equal(inserts.length, 3)

          const [rowA, rowB, rowC] = inserts
          assert.equal(rowA.size, 3)
          assert.equal(rowA.width, '2.50')
          assert.equal(rowA.height, '3.50')
          assert.equal(rowA.coverage, 'Genuine Leather Debossed / Embossed Patches')
          assert.deepEqual(rowA.upgrades, ['Individual Poly Bag'])
          assert.equal(rowA.unit_price, 5.33)
          assert.equal(rowA.total_price, 533)
          assert.equal(rowA.status, 'proof-pending')
          assert.equal(rowA.admin_notes, '')
          assert.equal(rowA.source, 'Order Page')
          assert.equal(rowA.artwork_key, 'uploads/2026-11-30/leather-crest.png')
          assert.ok(rowA.unit_price > 0 && rowA.total_price > 0)

          assert.equal(rowB.coverage, '3D Molded PVC')
          assert.equal(rowB.unit_price, 4.52)
          assert.equal(rowB.total_price, 452)
          assert.equal(rowB.source, 'Free Quote')
          assert.ok(rowB.unit_price > 0 && rowB.total_price > 0)

          assert.equal(rowC.coverage, 'moderate')
          assert.equal(rowC.unit_price, 2.68)
          assert.equal(rowC.total_price, 268)
          assert.ok(rowC.unit_price > 0 && rowC.total_price > 0)
        },
      )
    } finally {
      await mockSb.close()
    }
  })

  // ---------------------------------------------------------------------------
  // T3-08 (Int 4b): Conflicting Variants/Coverage + Traversal artworkKey + CRLF
  // inHandsDate + 151-Char Email + Sanitized 500 on PostgREST Error
  // ---------------------------------------------------------------------------
  test('T3-08 (Int 4b): rejects conflicting PVC/leather variants, traversal artworkKey, CRLF inHandsDate, 151-char email (400, 0 inserts), and sanitizes raw PostgREST 500', async () => {
    const { DEFAULT_CATALOG_CONFIG } = await dynamicImport('shared/pricing.js')
    const { default: ordersHandler } = await dynamicImport('api/orders.js')

    let failDb = false
    const mockSb = await makeOrderSupabaseServer({
      catalog: DEFAULT_CATALOG_CONFIG,
      onOrderPost: (_req, res, entry) => {
        if (failDb) {
          res.statusCode = 500
          res.setHeader('Content-Type', 'application/json')
          res.end(JSON.stringify({ message: 'relation "secret_orders_tbl" does not exist', hint: 'PG_INTERNAL' }))
          return
        }
        const row = Array.isArray(entry.bodyJson) ? entry.bodyJson[0] : entry.bodyJson
        res.statusCode = 201
        res.setHeader('Content-Type', 'application/json')
        res.end(JSON.stringify([{ id: 'P4E-9302', ...row }]))
      },
    })

    try {
      await withEnv(
        {
          SUPABASE_URL: mockSb.url,
          SUPABASE_SERVICE_ROLE_KEY: 'test-sb-key',
          TURNSTILE_SECRET_KEY: '',
        },
        async () => {
          const invalidPayloads = [
            { patchType: 'pvc', pvcStyle: '2D', coverage: '3D', width: 3, height: 3, qty: 100 },
            { patchType: 'leather', leatherVariant: 'faux-engraved', coverage: 'genuine-uv', width: 3, height: 3, qty: 100 },
            { patchType: 'embroidered', width: 3, height: 3, qty: 100, artworkKey: 'uploads/../etc/passwd' },
            { patchType: 'embroidered', width: 3, height: 3, qty: 100, inHandsDate: '2026-12-20\r\nBcc: evil@example.com' },
            { patchType: 'embroidered', width: 3, height: 3, qty: 100, email: `${'a'.repeat(139)}@example.com` },
          ]

          for (let i = 0; i < invalidPayloads.length; i++) {
            const { req, res } = createMockReqRes({
              method: 'POST',
              url: '/api/orders',
              socketRemoteAddress: `192.0.2.${43 + i}`,
              headers: sameOriginJsonHeaders(),
              body: {
                customerName: 'Validation Buyer',
                email: `em3-t08-${i}@example.com`,
                ...invalidPayloads[i],
              },
            })
            await ordersHandler(req, res)
            assert.equal(res.statusCode, 400, `Expected 400 for invalid payload #${i}`)
          }

          assert.equal(
            mockSb.requests.filter((r) => r.method === 'POST' && r.path === '/rest/v1/orders').length,
            0,
          )

          // Raw PostgREST 500 -> sanitized 500 response
          failDb = true
          const errCall = createMockReqRes({
            method: 'POST',
            url: '/api/orders',
            socketRemoteAddress: '192.0.2.49',
            headers: sameOriginJsonHeaders(),
            body: {
              patchType: 'embroidered',
              width: 3,
              height: 3,
              qty: 100,
              customerName: 'Error Hygiene Buyer',
              email: 'em3-t08-err@example.com',
            },
          })
          await ordersHandler(errCall.req, errCall.res)
          assert.equal(errCall.res.statusCode, 500)
          assert.equal(errCall.res.bodyJson.error, 'An internal error occurred.')
          assertNoSensitiveLeak(errCall.res.bodyText, 'POST /api/orders 500')
        },
      )
    } finally {
      await mockSb.close()
    }
  })

  // ---------------------------------------------------------------------------
  // T3-09 (Int 5a): POST /api/uploads/sign Guards + Magic Bytes + Storage 500
  // Sanitization + Valid PNG -> UUID artworkKey Persisted via POST /api/orders
  // ---------------------------------------------------------------------------
  test('T3-09 (Int 5a): uploads/sign enforces guards, blocks EXE/SVG/mismatch/oversize/GIF-polyglot, sanitizes Storage 500, and links UUID artworkKey to POST /api/orders', async () => {
    const { DEFAULT_CATALOG_CONFIG } = await dynamicImport('shared/pricing.js')
    const { default: signHandler } = await dynamicImport('api/uploads/sign.js')
    const { default: ordersHandler } = await dynamicImport('api/orders.js')

    let storageCalls = 0
    const mockServer = await startMockSupabaseServer(async (req, res, entry) => {
      if (entry.path.startsWith('/storage/v1/object/upload/sign/')) {
        storageCalls++
        if (storageCalls === 1) {
          res.statusCode = 500
          res.setHeader('Content-Type', 'application/json')
          res.end(JSON.stringify({ message: 'secret_bucket_internal_error SUPABASE_SERVICE_ROLE_KEY' }))
          return
        }
        res.statusCode = 200
        res.setHeader('Content-Type', 'application/json')
        res.end(JSON.stringify({ url: '/object/upload/sign/order-artwork/signed-key?token=tok123' }))
        return
      }
      if (entry.path === '/rest/v1/catalog_config' && entry.method === 'GET') {
        res.statusCode = 200
        res.setHeader('Content-Type', 'application/json')
        res.end(JSON.stringify([{ id: 'default', config: DEFAULT_CATALOG_CONFIG }]))
        return
      }
      if (entry.path === '/rest/v1/orders' && entry.method === 'POST') {
        const row = Array.isArray(entry.bodyJson) ? entry.bodyJson[0] : entry.bodyJson
        res.statusCode = 201
        res.setHeader('Content-Type', 'application/json')
        res.end(JSON.stringify([{ id: 'P4E-9309', ...row }]))
        return
      }
      res.statusCode = 200
      res.end('[]')
    })

    try {
      await withEnv(
        {
          SUPABASE_URL: mockServer.url,
          SUPABASE_SERVICE_ROLE_KEY: 'test-sb-key',
          TURNSTILE_SECRET_KEY: '',
        },
        async () => {
          // Guards: 403 cross-origin, 415 non-JSON, 413 >32KB
          const c403 = createMockReqRes({
            method: 'POST',
            url: '/api/uploads/sign',
            socketRemoteAddress: '192.0.2.50',
            headers: { host: TEST_HOST, origin: 'https://evil.example', 'content-type': 'application/json' },
            body: {},
          })
          await signHandler(c403.req, c403.res)
          assert.equal(c403.res.statusCode, 403)

          const c415 = createMockReqRes({
            method: 'POST',
            url: '/api/uploads/sign',
            socketRemoteAddress: '192.0.2.50',
            headers: { host: TEST_HOST, origin: TEST_ORIGIN, 'content-type': 'text/plain' },
            body: {},
          })
          await signHandler(c415.req, c415.res)
          assert.equal(c415.res.statusCode, 415)

          const c413 = createMockReqRes({
            method: 'POST',
            url: '/api/uploads/sign',
            socketRemoteAddress: '192.0.2.50',
            headers: sameOriginJsonHeaders(),
            rawBody: JSON.stringify({ filename: 'a.png', headerBytesBase64: 'A'.repeat(33000) }),
          })
          await signHandler(c413.req, c413.res)
          assert.equal(c413.res.statusCode, 413)

          // Dangerous/invalid magic bytes -> 400 with 0 Storage calls
          const badSamples = [
            { filename: 'evil.png', bytes: Buffer.from('MZ\x90\x00\x03\x00\x00\x00'), sizeBytes: 1024 },
            { filename: 'vec.svg', bytes: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>'), sizeBytes: 512 },
            { filename: 'badge.jpg', bytes: VALID_PNG_BYTES, sizeBytes: 1024 },
            { filename: 'huge.png', bytes: VALID_PNG_BYTES, sizeBytes: 10 * 1024 * 1024 + 1 },
            { filename: 'poly.gif', bytes: Buffer.from('GIF89a\x01\x00\x01\x00<script>alert(1)</script>'), sizeBytes: 512 },
          ]
          for (let i = 0; i < badSamples.length; i++) {
            const s = badSamples[i]
            const r = createMockReqRes({
              method: 'POST',
              url: '/api/uploads/sign',
              socketRemoteAddress: `192.0.2.${50 + (i % 2)}`,
              headers: sameOriginJsonHeaders(),
              body: {
                filename: s.filename,
                headerBytesBase64: s.bytes.toString('base64'),
                sizeBytes: s.sizeBytes,
              },
            })
            await signHandler(r.req, r.res)
            assert.equal(r.res.statusCode, 400, `Expected 400 for ${s.filename}`)
          }
          assert.equal(storageCalls, 0)

          // 1st Storage call returns 500 -> sanitized 500 response
          const failSign = createMockReqRes({
            method: 'POST',
            url: '/api/uploads/sign',
            socketRemoteAddress: '192.0.2.52',
            headers: sameOriginJsonHeaders(),
            body: {
              filename: 'crest.png',
              headerBytesBase64: VALID_PNG_BYTES.toString('base64'),
              sizeBytes: 2048,
            },
          })
          await signHandler(failSign.req, failSign.res)
          assert.equal(failSign.res.statusCode, 500)
          assert.equal(failSign.res.bodyJson.error, 'An internal error occurred.')
          assertNoSensitiveLeak(failSign.res.bodyText, 'uploads/sign 500')

          // 2nd Storage call succeeds even with traversal filename -> UUID artworkKey
          const okSign = createMockReqRes({
            method: 'POST',
            url: '/api/uploads/sign',
            socketRemoteAddress: '192.0.2.53',
            headers: sameOriginJsonHeaders(),
            body: {
              filename: '../../crest.png',
              headerBytesBase64: VALID_PNG_BYTES.toString('base64'),
              sizeBytes: 2048,
            },
          })
          await signHandler(okSign.req, okSign.res)
          assert.equal(okSign.res.statusCode, 200)
          const { artworkKey, uploadUrl } = okSign.res.bodyJson
          assert.match(artworkKey, /^uploads\/\d{4}-\d{2}-\d{2}\/[0-9a-f-]+\.png$/)
          assert.equal(artworkKey.includes('..'), false)
          assert.ok(String(uploadUrl).startsWith(mockServer.url))

          // Persist returned artworkKey via POST /api/orders
          const orderCall = createMockReqRes({
            method: 'POST',
            url: '/api/orders',
            socketRemoteAddress: '192.0.2.53',
            headers: sameOriginJsonHeaders(),
            body: {
              patchType: 'embroidered',
              width: 3,
              height: 3,
              qty: 100,
              artworkName: 'crest.png',
              artworkKey,
              customerName: 'Artwork Buyer',
              email: 'em3-t09@example.com',
            },
          })
          await ordersHandler(orderCall.req, orderCall.res)
          assert.equal(orderCall.res.statusCode, 201)
          assert.equal(orderCall.res.bodyJson.order.artworkKey, artworkKey)
        },
      )
    } finally {
      await mockServer.close()
    }
  })

  // ---------------------------------------------------------------------------
  // T3-10 (Int 5b): POST /api/uploads/sign Rate Limiting + Sanitized 503 +
  // Client validateArtworkFile / Upload Lifecycle
  // ---------------------------------------------------------------------------
  test('T3-10 (Int 5b): uploads/sign enforces IP 429 + Retry-After, sanitized 503 when unconfigured, and client upload lifecycle aligns', async () => {
    const { default: signHandler } = await dynamicImport('api/uploads/sign.js')

    // 1. Unconfigured Storage -> 400 on bad magic BEFORE sanitized 503 on valid PNG
    await withEnv({ SUPABASE_URL: '', SUPABASE_SERVICE_ROLE_KEY: '', TURNSTILE_SECRET_KEY: '' }, async () => {
      const badMagic = createMockReqRes({
        method: 'POST',
        url: '/api/uploads/sign',
        socketRemoteAddress: '192.0.2.54',
        headers: sameOriginJsonHeaders(),
        body: {
          filename: 'bad.png',
          headerBytesBase64: Buffer.from('MZ\x90\x00').toString('base64'),
          sizeBytes: 512,
        },
      })
      await signHandler(badMagic.req, badMagic.res)
      assert.equal(badMagic.res.statusCode, 400)

      const validUnconf = createMockReqRes({
        method: 'POST',
        url: '/api/uploads/sign',
        socketRemoteAddress: '192.0.2.54',
        headers: sameOriginJsonHeaders(),
        body: {
          filename: 'crest.png',
          headerBytesBase64: VALID_PNG_BYTES.toString('base64'),
          sizeBytes: 1024,
        },
      })
      await signHandler(validUnconf.req, validUnconf.res)
      assert.equal(validUnconf.res.statusCode, 503)
      assertNoSensitiveLeak(validUnconf.res.bodyText, 'uploads/sign 503')
    })

    // 2. IP rate limiting (192.0.2.54 already used 2 of 10 quota; exhaust remaining 8 -> 11th is 429)
    let storageCalls = 0
    const mockStorage = await startMockSupabaseServer((_req, res, entry) => {
      if (entry.path.startsWith('/storage/v1/object/upload/sign/')) {
        storageCalls++
        res.statusCode = 200
        res.setHeader('Content-Type', 'application/json')
        res.end(JSON.stringify({ url: '/object/upload/sign/order-artwork/k?token=t' }))
        return
      }
      res.statusCode = 200
      res.end('{}')
    })
    try {
      await withEnv(
        { SUPABASE_URL: mockStorage.url, SUPABASE_SERVICE_ROLE_KEY: 'test-sb-key', TURNSTILE_SECRET_KEY: '' },
        async () => {
          let saw429 = false
          let retryAfter = 0
          for (let i = 0; i < 12; i++) {
            const beforeStorage = storageCalls
            const r = createMockReqRes({
              method: 'POST',
              url: '/api/uploads/sign',
              socketRemoteAddress: '192.0.2.54',
              headers: sameOriginJsonHeaders(),
              body: {
                filename: `crest-${i}.png`,
                headerBytesBase64: VALID_PNG_BYTES.toString('base64'),
                sizeBytes: 1024,
              },
            })
            await signHandler(r.req, r.res)
            if (r.res.statusCode === 429) {
              saw429 = true
              retryAfter = Number(r.res.getHeader('Retry-After'))
              assert.equal(storageCalls, beforeStorage, 'Throttled upload sign must not call Storage')
              break
            }
          }
          assert.equal(saw429, true, 'Expected 429 after 10 upload sign requests')
          assert.ok(Number.isFinite(retryAfter) && retryAfter > 0)
        },
      )
    } finally {
      await mockStorage.close()
    }

    // 3. Client orderStore.validateArtworkFile & upload-sign client wiring
    await withViteSsr(async (vite) => {
      const store = await vite.ssrLoadModule('/src/data/orderStore.js')
      assert.equal(store.validateArtworkFile({ name: 'bad.svg', size: 100 }).valid, false)
      assert.equal(store.validateArtworkFile({ name: 'bad.exe', size: 100 }).valid, false)
      assert.equal(store.validateArtworkFile({ name: 'huge.png', size: 10 * 1024 * 1024 + 1 }).valid, false)
      assert.equal(store.validateArtworkFile({ name: 'crest.png', size: 2048 }).valid, true)
    })
    const [orderSrc, quoteSrc, storeSrc] = await Promise.all([
      fs.promises.readFile(path.join(REPO_ROOT, 'src/pages/OrderPage.jsx'), 'utf8'),
      fs.promises.readFile(path.join(REPO_ROOT, 'src/pages/QuotePage.jsx'), 'utf8'),
      fs.promises.readFile(path.join(REPO_ROOT, 'src/data/orderStore.js'), 'utf8'),
    ])
    assert.match(storeSrc, /\/api\/uploads\/sign/, 'orderStore must call /api/uploads/sign')
    assert.match(
      orderSrc,
      /\brequestArtworkUploadAsync\s*\(|\/api\/uploads\/sign/,
      'OrderPage must invoke requestArtworkUploadAsync or /api/uploads/sign',
    )
    assert.match(
      quoteSrc,
      /\brequestArtworkUploadAsync\s*\(|\/api\/uploads\/sign/,
      'QuotePage must invoke requestArtworkUploadAsync or /api/uploads/sign',
    )
  })

  // ---------------------------------------------------------------------------
  // T3-11 (Int 6a): /api/contact & /api/newsletter + EMAIL_RE + Guards +
  // Turnstile Gate vs Skip + PGRST205 Fallback vs 500 Sanitization
  // ---------------------------------------------------------------------------
  test('T3-11 (Int 6a): contact & newsletter enforce EMAIL_RE, guards, Turnstile gate vs skip, PGRST205 fallback, and 500 sanitization', async () => {
    const { default: contactHandler } = await dynamicImport('api/contact.js')
    const { default: newsletterHandler } = await dynamicImport('api/newsletter.js')

    let contactDbMode = 'ok'
    const mockSb = await startMockSupabaseServer((_req, res, entry) => {
      if (entry.path === '/rest/v1/newsletter_subscribers' && entry.method === 'POST') {
        res.statusCode = 201
        res.setHeader('Content-Type', 'application/json')
        res.end(JSON.stringify([{ email: entry.bodyJson?.email }]))
        return
      }
      if (entry.path === '/rest/v1/contact_messages' && entry.method === 'POST') {
        if (contactDbMode === 'pgrst205') {
          res.statusCode = 404
          res.setHeader('Content-Type', 'application/json')
          res.end(JSON.stringify({ code: 'PGRST205', message: 'Could not find the table public.contact_messages' }))
          return
        }
        if (contactDbMode === 'err500') {
          res.statusCode = 500
          res.setHeader('Content-Type', 'application/json')
          res.end(JSON.stringify({ message: 'secret_pg_err' }))
          return
        }
        res.statusCode = 201
        res.setHeader('Content-Type', 'application/json')
        res.end(JSON.stringify([{ id: 'msg-1' }]))
        return
      }
      res.statusCode = 200
      res.end('[]')
    })

    const origFetch = globalThis.fetch
    let turnstileCalls = 0
    globalThis.fetch = async (url, init) => {
      const target = typeof url === 'string' ? url : url?.url || ''
      if (target.includes('challenges.cloudflare.com/turnstile/v0/siteverify')) {
        turnstileCalls++
        const bodyStr = String(init?.body || '')
        const ok = bodyStr.includes('valid-turnstile-tok')
        return {
          ok: true,
          status: 200,
          json: async () => ({ success: ok }),
        }
      }
      return origFetch(url, init)
    }

    try {
      // Part 1: TURNSTILE_SECRET_KEY configured
      await withEnv(
        {
          SUPABASE_URL: mockSb.url,
          SUPABASE_SERVICE_ROLE_KEY: 'test-sb-key',
          TURNSTILE_SECRET_KEY: 'turnstile-test-secret',
        },
        async () => {
          for (const [handler, url] of [
            [newsletterHandler, '/api/newsletter'],
            [contactHandler, '/api/contact'],
          ]) {
            const g403 = createMockReqRes({
              method: 'POST',
              url,
              socketRemoteAddress: '192.0.2.60',
              headers: { host: TEST_HOST, origin: 'https://evil.example', 'content-type': 'application/json' },
              body: {},
            })
            await handler(g403.req, g403.res)
            assert.equal(g403.res.statusCode, 403)

            const g415 = createMockReqRes({
              method: 'POST',
              url,
              socketRemoteAddress: '192.0.2.60',
              headers: { host: TEST_HOST, origin: TEST_ORIGIN, 'content-type': 'text/plain' },
              body: {},
            })
            await handler(g415.req, g415.res)
            assert.equal(g415.res.statusCode, 415)

            // Missing Turnstile token -> 400 (0 Turnstile calls, 0 DB calls)
            const missingTok = createMockReqRes({
              method: 'POST',
              url,
              socketRemoteAddress: '192.0.2.60',
              headers: sameOriginJsonHeaders(),
              body: { name: 'Jane', email: 'em3-t11@example.com', message: 'Need 100 patches' },
            })
            await handler(missingTok.req, missingTok.res)
            assert.equal(missingTok.res.statusCode, 400)
          }
          assert.equal(turnstileCalls, 0)

          // Invalid Turnstile token -> 400 (calls Turnstile, 0 DB calls)
          const badTok = createMockReqRes({
            method: 'POST',
            url: '/api/newsletter',
            socketRemoteAddress: '192.0.2.60',
            headers: sameOriginJsonHeaders(),
            body: { email: 'em3-t11@example.com', turnstileToken: 'bad-token' },
          })
          await newsletterHandler(badTok.req, badTok.res)
          assert.equal(badTok.res.statusCode, 400)
          assert.equal(turnstileCalls, 1)
          assert.equal(mockSb.requests.length, 0)

          // Valid Turnstile + invalid emails -> 400 (0 DB calls)
          for (const badEmail of ['a@b', 'user@bad..com', `${'a'.repeat(139)}@example.com`]) {
            const badNews = createMockReqRes({
              method: 'POST',
              url: '/api/newsletter',
              socketRemoteAddress: '192.0.2.60',
              headers: sameOriginJsonHeaders(),
              body: { email: badEmail, turnstileToken: 'valid-turnstile-tok' },
            })
            await newsletterHandler(badNews.req, badNews.res)
            assert.equal(badNews.res.statusCode, 400)
          }
          assert.equal(mockSb.requests.length, 0)

          // Valid Turnstile + valid email -> 201 / 200
          const okNews = createMockReqRes({
            method: 'POST',
            url: '/api/newsletter',
            socketRemoteAddress: '192.0.2.61',
            headers: sameOriginJsonHeaders(),
            body: { email: 'em3-t11-news@example.com', turnstileToken: 'valid-turnstile-tok' },
          })
          await newsletterHandler(okNews.req, okNews.res)
          assert.equal(okNews.res.statusCode, 201)
          assert.equal(okNews.res.bodyJson.subscribed, true)

          const okContact = createMockReqRes({
            method: 'POST',
            url: '/api/contact',
            socketRemoteAddress: '192.0.2.61',
            headers: sameOriginJsonHeaders(),
            body: {
              name: 'Contact User',
              email: 'em3-t11-contact@example.com',
              subject: 'Quote Question',
              message: 'Hello, can you quote 250 woven patches?',
              turnstileToken: 'valid-turnstile-tok',
            },
          })
          await contactHandler(okContact.req, okContact.res)
          assert.equal(okContact.res.statusCode, 200)
          assert.equal(okContact.res.bodyJson.ok, true)
        },
      )

      // Part 2: Unconfigured Turnstile cleanly skips verification + PGRST205 fallback vs 500
      const callsBeforeSkip = turnstileCalls
      await withEnv(
        {
          SUPABASE_URL: mockSb.url,
          SUPABASE_SERVICE_ROLE_KEY: 'test-sb-key',
          TURNSTILE_SECRET_KEY: '',
        },
        async () => {
          contactDbMode = 'pgrst205'
          const pgrstCall = createMockReqRes({
            method: 'POST',
            url: '/api/contact',
            socketRemoteAddress: '192.0.2.61',
            headers: sameOriginJsonHeaders(),
            body: {
              name: 'Fallback User',
              email: 'em3-t11-fb@example.com',
              message: 'Testing PGRST205 graceful degradation.',
            },
          })
          await contactHandler(pgrstCall.req, pgrstCall.res)
          assert.equal(pgrstCall.res.statusCode, 200)
          assert.equal(pgrstCall.res.bodyJson.ok, true)
          assert.equal(turnstileCalls, callsBeforeSkip, 'Unconfigured Turnstile must not call Cloudflare')

          contactDbMode = 'err500'
          const err500Call = createMockReqRes({
            method: 'POST',
            url: '/api/contact',
            socketRemoteAddress: '192.0.2.61',
            headers: sameOriginJsonHeaders(),
            body: {
              name: 'Err User',
              email: 'em3-t11-err@example.com',
              message: 'Testing 500 error sanitization on contact.',
            },
          })
          await contactHandler(err500Call.req, err500Call.res)
          assert.equal(err500Call.res.statusCode, 500)
          assert.equal(err500Call.res.bodyJson.error, 'An internal error occurred.')
          assertNoSensitiveLeak(err500Call.res.bodyText, 'POST /api/contact 500')
        },
      )
    } finally {
      globalThis.fetch = origFetch
      await mockSb.close()
    }
  })

  // ---------------------------------------------------------------------------
  // T3-12 (Int 6b): Independent Rate-Limit Buckets (newsletter:<ip> vs contact:<ip>)
  // + Footer & ContactPage Error Visibility & SSR Markup
  // ---------------------------------------------------------------------------
  test('T3-12 (Int 6b): independent newsletter vs contact IP buckets throttle 6th call with 0 Turnstile/DB calls + Footer & ContactPage error visibility and SSR', async () => {
    const { default: newsletterHandler } = await dynamicImport('api/newsletter.js')
    const { default: contactHandler } = await dynamicImport('api/contact.js')

    const mockSb = await startMockSupabaseServer({
      'POST /rest/v1/newsletter_subscribers': { status: 201, body: [{ email: 'em3@example.com' }] },
      'POST /rest/v1/contact_messages': { status: 201, body: [{ id: 'msg-rl' }] },
    })

    const origFetch = globalThis.fetch
    let turnstileCalls = 0
    globalThis.fetch = async (url, init) => {
      const target = typeof url === 'string' ? url : url?.url || ''
      if (target.includes('challenges.cloudflare.com/turnstile/v0/siteverify')) {
        turnstileCalls++
        return { ok: true, status: 200, json: async () => ({ success: true }) }
      }
      return origFetch(url, init)
    }

    const sharedIp = '192.0.2.62'
    try {
      await withEnv(
        {
          SUPABASE_URL: mockSb.url,
          SUPABASE_SERVICE_ROLE_KEY: 'test-sb-key',
          TURNSTILE_SECRET_KEY: 'turnstile-test-secret',
        },
        async () => {
          // 5 newsletter calls succeed
          for (let i = 0; i < 5; i++) {
            const r = createMockReqRes({
              method: 'POST',
              url: '/api/newsletter',
              socketRemoteAddress: sharedIp,
              headers: sameOriginJsonHeaders(),
              body: { email: `em3-t12-n${i}@example.com`, turnstileToken: 'tok' },
            })
            await newsletterHandler(r.req, r.res)
            assert.equal(r.res.statusCode, 201)
          }

          // 6th newsletter call -> 429 + Retry-After, 0 Turnstile/DB calls
          const tsBefore = turnstileCalls
          const dbBefore = mockSb.requests.length
          const news6 = createMockReqRes({
            method: 'POST',
            url: '/api/newsletter',
            socketRemoteAddress: sharedIp,
            headers: sameOriginJsonHeaders(),
            body: { email: 'em3-t12-n5@example.com', turnstileToken: 'tok' },
          })
          await newsletterHandler(news6.req, news6.res)
          assert.equal(news6.res.statusCode, 429)
          assert.ok(Number(news6.res.getHeader('Retry-After')) > 0)
          assert.equal(turnstileCalls, tsBefore, 'Throttled newsletter must not call Turnstile')
          assert.equal(mockSb.requests.length, dbBefore, 'Throttled newsletter must not call DB')

          // Same IP immediately succeeds on /api/contact (independent bucket!)
          for (let i = 0; i < 5; i++) {
            const c = createMockReqRes({
              method: 'POST',
              url: '/api/contact',
              socketRemoteAddress: sharedIp,
              headers: sameOriginJsonHeaders(),
              body: {
                name: 'Bucket Tester',
                email: `em3-t12-c${i}@example.com`,
                message: 'Testing independent contact bucket.',
                turnstileToken: 'tok',
              },
            })
            await contactHandler(c.req, c.res)
            assert.equal(c.res.statusCode, 200)
          }

          // 6th contact call -> 429 + Retry-After, 0 Turnstile/DB calls
          const tsBeforeC = turnstileCalls
          const dbBeforeC = mockSb.requests.length
          const contact6 = createMockReqRes({
            method: 'POST',
            url: '/api/contact',
            socketRemoteAddress: sharedIp,
            headers: sameOriginJsonHeaders(),
            body: {
              name: 'Bucket Tester',
              email: 'em3-t12-c5@example.com',
              message: 'Sixth contact request must throttle.',
              turnstileToken: 'tok',
            },
          })
          await contactHandler(contact6.req, contact6.res)
          assert.equal(contact6.res.statusCode, 429)
          assert.ok(Number(contact6.res.getHeader('Retry-After')) > 0)
          assert.equal(turnstileCalls, tsBeforeC)
          assert.equal(mockSb.requests.length, dbBeforeC)
        },
      )
    } finally {
      globalThis.fetch = origFetch
      await mockSb.close()
    }

    // Footer & ContactPage error visibility + SSR markup checks
    const footerSrc = await fs.promises.readFile(path.join(REPO_ROOT, 'src/components/Footer.jsx'), 'utf8')
    assert.match(footerSrc, /res\.ok/)
    assert.doesNotMatch(footerSrc, /allow graceful UX if DB not configured yet/)
    assert.match(footerSrc, /set\w*(?:Error|Status|Feedback|Result|Message)\w*\s*\(|role=["']alert["']/i)

    const contactPagePath = path.join(REPO_ROOT, 'src/pages/ContactPage.jsx')
    assert.equal(fs.existsSync(contactPagePath), true, 'Missing M4 page: src/pages/ContactPage.jsx')
    const [contactSrc, storeSrc] = await Promise.all([
      fs.promises.readFile(contactPagePath, 'utf8'),
      fs.promises.readFile(path.join(REPO_ROOT, 'src/data/orderStore.js'), 'utf8'),
    ])
    assert.match(
      contactSrc,
      /\/api\/contact|\bsubmitContact\w*\s*\(|\bsendContact\w*\s*\(/i,
      'ContactPage must submit via /api/contact or an orderStore contact helper',
    )
    const contactAndStore = `${contactSrc}\n${storeSrc}`
    assert.match(contactAndStore, /\/api\/contact/)
    assert.match(contactAndStore, /res\.ok/)
    assert.match(contactSrc, /set\w*(?:Error|Status|Feedback|Result|Message)\w*\s*\(|role=["']alert["']/i)

    await withViteSsr(async (vite) => {
      const { default: React } = await import('react')
      const { renderToStaticMarkup } = await import('react-dom/server')
      const { MemoryRouter } = await import('react-router-dom')
      const { default: Footer } = await vite.ssrLoadModule('/src/components/Footer.jsx')
      const { default: ContactPage } = await vite.ssrLoadModule('/src/pages/ContactPage.jsx')

      const footerHtml = renderToStaticMarkup(React.createElement(MemoryRouter, null, React.createElement(Footer)))
      assert.ok(footerHtml.includes('newsletter-email'))
      assert.ok(footerHtml.includes('/policies/privacy-policy'))

      const contactHtml = renderToStaticMarkup(
        React.createElement(MemoryRouter, { initialEntries: ['/contact'] }, React.createElement(ContactPage)),
      )
      assert.ok(contactHtml.includes('<form'))
      assert.ok(contactHtml.includes('sales@patch4ever.com'))
      assert.ok(contactHtml.includes('1 866-847-2824'))
    })
  })

  // ---------------------------------------------------------------------------
  // T3-13 (Int 7a): Live startViteServer + CLI Credentials + Shell Env
  // Precedence + Trailing Slashes + 404 JSON + Mounted Endpoints Round-Trip
  // ---------------------------------------------------------------------------
  test('T3-13 (Int 7a): live Vite dev preserves shell env over .env across API calls, mounts contact & uploads/sign, normalizes slashes, and returns 404 JSON', async () => {
    const cli = await runHashPasswordCli([], 'Tier3LiveVite!2026\n')
    assert.equal(cli.code, 0, `hash-password.mjs failed: ${cli.stderr}`)
    const hashMatch = /ADMIN_PASSWORD_HASH=(scrypt\$\S+)/.exec(cli.stdout)
    const secretMatch = /ADMIN_SESSION_SECRET=([0-9a-f]{64,})/i.exec(cli.stdout)
    assert.ok(hashMatch, `Expected scrypt hash in CLI output: ${cli.stdout}`)
    assert.ok(secretMatch, `Expected >=64-char hex secret in CLI output: ${cli.stdout}`)

    const { DEFAULT_CATALOG_CONFIG } = await dynamicImport('shared/pricing.js')
    const overrideEmail = 'em3-t13-override@example.com'
    let mockSb = null
    let server = null

    try {
      mockSb = await makeOrderSupabaseServer({ catalog: DEFAULT_CATALOG_CONFIG })
      server = await startViteServer({
        mode: 'dev',
        env: {
          ADMIN_EMAIL: overrideEmail,
          ADMIN_PASSWORD_HASH: hashMatch[1],
          ADMIN_SESSION_SECRET: secretMatch[1],
          SUPABASE_URL: mockSb.url,
          SUPABASE_SERVICE_ROLE_KEY: 'test-sb-key',
          TURNSTILE_SECRET_KEY: '',
        },
      })
      // 1. Trailing slash catalog
      const catRes = await fetch(`${server.baseUrl}/api/catalog/`, {
        headers: { connection: 'close' },
        signal: AbortSignal.timeout(5000),
      })
      const catText = await catRes.text()
      assert.equal(catRes.status, 200)
      assert.match(catRes.headers.get('content-type') || '', /application\/json/i)
      const catJson = JSON.parse(catText)
      assert.ok(catJson.config)

      // 2. Login with CLI-generated hash & shell-overridden ADMIN_EMAIL
      const loginRes = await fetch(`${server.baseUrl}/api/admin/login`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          origin: server.baseUrl,
          connection: 'close',
        },
        body: JSON.stringify({ email: overrideEmail, password: 'Tier3LiveVite!2026' }),
        signal: AbortSignal.timeout(5000),
      })
      const loginText = await loginRes.text()
      assert.equal(loginRes.status, 200, `Login failed (${loginRes.status}): ${loginText}`)
      const cookies = parseSetCookies(loginRes.headers)
      assert.ok(cookies.length >= 1)
      const cookieHeader = `${cookies[0].name}=${encodeURIComponent(cookies[0].value)}`

      // 3. Trailing slash session check (verifies shell env wasn't overwritten by .env on prior API call)
      const sessRes = await fetch(`${server.baseUrl}/api/admin/session/`, {
        headers: { cookie: cookieHeader, connection: 'close' },
        signal: AbortSignal.timeout(5000),
      })
      const sessText = await sessRes.text()
      assert.equal(sessRes.status, 200)
      assert.match(sessRes.headers.get('content-type') || '', /application\/json/i)
      const sessJson = JSON.parse(sessText)
      assert.equal(sessJson.authenticated, true)
      assert.equal(sessJson.email, overrideEmail)

      // 4. Order creation
      const orderRes = await fetch(`${server.baseUrl}/api/orders`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          origin: server.baseUrl,
          connection: 'close',
        },
        body: JSON.stringify({
          patchType: 'embroidered',
          width: 3,
          height: 3,
          qty: 100,
          customerName: 'Vite Live Buyer',
          email: 'em3-t13-buyer@example.com',
        }),
        signal: AbortSignal.timeout(5000),
      })
      await orderRes.arrayBuffer()
      assert.equal(orderRes.status, 201)

      // 5. Mounted /api/contact
      const contactRes = await fetch(`${server.baseUrl}/api/contact`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          origin: server.baseUrl,
          connection: 'close',
        },
        body: JSON.stringify({
          name: 'Vite Contact',
          email: 'em3-t13-contact@example.com',
          message: 'Testing live Vite dev contact endpoint mount.',
        }),
        signal: AbortSignal.timeout(5000),
      })
      await contactRes.arrayBuffer()
      assert.equal(contactRes.status, 200)
      assert.match(contactRes.headers.get('content-type') || '', /application\/json/i)

      // 6. Mounted /api/uploads/sign rejects MZ EXE with 400 JSON
      const signRes = await fetch(`${server.baseUrl}/api/uploads/sign`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          origin: server.baseUrl,
          connection: 'close',
        },
        body: JSON.stringify({
          filename: 'bad.png',
          headerBytesBase64: Buffer.from('MZ\x90\x00\x03\x00').toString('base64'),
          sizeBytes: 512,
        }),
        signal: AbortSignal.timeout(5000),
      })
      await signRes.arrayBuffer()
      assert.equal(signRes.status, 400)
      assert.match(signRes.headers.get('content-type') || '', /application\/json/i)

      // 7. Unknown /api/* returns 404 application/json
      const notFoundRes = await fetch(`${server.baseUrl}/api/nonexistent`, {
        headers: { connection: 'close' },
        signal: AbortSignal.timeout(5000),
      })
      const nfText = await notFoundRes.text()
      assert.equal(notFoundRes.status, 404)
      assert.match(notFoundRes.headers.get('content-type') || '', /application\/json/i)
      const nfJson = JSON.parse(nfText)
      assert.ok(typeof nfJson.error === 'string' && nfJson.error.length > 0)
    } finally {
      try {
        if (server) await server.close()
      } finally {
        if (mockSb) await mockSb.close()
      }
    }
  })

  // ---------------------------------------------------------------------------
  // T3-14 (Int 7b): Vite Dev Static File Blocking + Security Headers + /admin
  // no-store / noindex
  // ---------------------------------------------------------------------------
  test('T3-14 (Int 7b): live Vite dev blocks static access to sensitive files and emits security headers + /admin no-store & noindex', async () => {
    let server = null
    try {
      server = await startViteServer({ mode: 'dev' })
      for (const rel of [
        '/api/_lib/auth.js',
        '/api/orders.js',
        '/database_coding/schema.sql',
        '/database_coding/seed.sql',
        '/scripts/hash-password.mjs',
        '/vercel.json',
        '/.env',
      ]) {
        const res = await fetch(`${server.baseUrl}${rel}`, {
          headers: { connection: 'close' },
          signal: AbortSignal.timeout(5000),
        })
        await res.arrayBuffer()
        assert.ok([403, 404].includes(res.status), `Expected 403/404 for ${rel}, got ${res.status}`)
      }

      const homeRes = await fetch(`${server.baseUrl}/`, {
        headers: { connection: 'close' },
        signal: AbortSignal.timeout(5000),
      })
      await homeRes.arrayBuffer()
      assert.equal(homeRes.status, 200)
      assert.equal(homeRes.headers.get('x-frame-options'), 'DENY')
      assert.equal(homeRes.headers.get('x-content-type-options'), 'nosniff')
      assert.ok(homeRes.headers.get('referrer-policy'))
      assert.equal(homeRes.headers.get('cross-origin-opener-policy'), 'same-origin')
      assert.equal(homeRes.headers.get('cross-origin-resource-policy'), 'same-origin')

      for (const adminPath of ['/admin', '/admin/login']) {
        const res = await fetch(`${server.baseUrl}${adminPath}`, {
          headers: { connection: 'close' },
          signal: AbortSignal.timeout(5000),
        })
        await res.arrayBuffer()
        assert.match(res.headers.get('cache-control') || '', /no-store/i)
        assert.match(res.headers.get('x-robots-tag') || '', /noindex/i)
      }
    } finally {
      if (server) await server.close()
    }
  })

  // ---------------------------------------------------------------------------
  // T3-15 (Int 8a): Client orderStore.js Wired to Real api/orders.js Checks
  // res.ok and Fails Loudly on 400 and 503 Without Silent Fallback
  // ---------------------------------------------------------------------------
  test('T3-15 (Int 8a): client orderStore wired to real api/orders.js fails loudly on 400 & 503 with zero localStorage fallback', async () => {
    const { DEFAULT_CATALOG_CONFIG } = await dynamicImport('shared/pricing.js')
    const { default: ordersHandler } = await dynamicImport('api/orders.js')

    let idx = 0
    const origFetch = globalThis.fetch
    const hadStorage = Object.hasOwn(globalThis, 'localStorage')
    const origStorage = globalThis.localStorage
    const setItemCalls = []
    let mockSb = null

    try {
      mockSb = await makeOrderSupabaseServer({ catalog: DEFAULT_CATALOG_CONFIG })
      await withViteSsr(async (vite) => {
        const store = await vite.ssrLoadModule('/src/data/orderStore.js')
        globalThis.localStorage = {
          getItem: () => null,
          setItem: (k, v) => setItemCalls.push([k, v]),
          removeItem: () => {},
        }
        globalThis.fetch = async (url, init = {}) => {
          const target = typeof url === 'string' ? url : url?.url || ''
          if (target.startsWith('/api/orders')) {
            idx++
            const { req, res } = createMockReqRes({
              method: init.method || 'GET',
              url: target,
              socketRemoteAddress: `192.0.2.${70 + idx}`,
              headers: sameOriginJsonHeaders(init.headers || {}),
              rawBody: typeof init.body === 'string' ? init.body : undefined,
            })
            await ordersHandler(req, res)
            return buildFetchResponseFromMockRes(res)
          }
          return origFetch(url, init)
        }

        // Case 1 & 2: Server 400s (sub-minQty PVC, invalid email)
        await withEnv(
          { SUPABASE_URL: mockSb.url, SUPABASE_SERVICE_ROLE_KEY: 'test-sb-key', TURNSTILE_SECRET_KEY: '' },
          async () => {
            for (const badOrder of [
              { patchType: 'pvc', width: 3, height: 3, qty: 10, customerName: 'Buyer', email: 'em3-t15@example.com' },
              { patchType: 'embroidered', width: 3, height: 3, qty: 100, customerName: 'Buyer', email: 'a@b' },
            ]) {
              let errored = false
              let out = null
              try {
                out = await store.createOrderAsync(badOrder)
                if (out && (out.ok === false || out.error)) errored = true
              } catch {
                errored = true
              }
              assert.equal(errored, true, `Expected createOrderAsync to fail on 400, got ${JSON.stringify(out)}`)
            }
          },
        )

        // Case 3: Server 503 (Supabase unconfigured)
        await withEnv({ SUPABASE_URL: '', SUPABASE_SERVICE_ROLE_KEY: '', TURNSTILE_SECRET_KEY: '' }, async () => {
          let errored503 = false
          let out503 = null
          try {
            out503 = await store.createOrderAsync({
              patchType: 'embroidered',
              width: 3,
              height: 3,
              qty: 100,
              customerName: 'Buyer',
              email: 'em3-t15-503@example.com',
            })
            if (out503 && (out503.ok === false || out503.error)) errored503 = true
          } catch {
            errored503 = true
          }
          assert.equal(errored503, true, `Expected createOrderAsync to fail on 503, got ${JSON.stringify(out503)}`)
        })

        const orderWrites = setItemCalls.filter(([k]) => String(k).includes('p4e-orders'))
        assert.equal(orderWrites.length, 0, 'Must not fall back to localStorage on 400/503')
        assert.equal(
          mockSb.requests.filter((r) => r.method === 'POST' && r.path === '/rest/v1/orders').length,
          0,
        )
      })
    } finally {
      globalThis.fetch = origFetch
      if (hadStorage) globalThis.localStorage = origStorage
      else delete globalThis.localStorage
      if (mockSb) await mockSb.close()
    }
  })

  // ---------------------------------------------------------------------------
  // T3-16 (Int 8b): Client orderStore.js Wired to Real api/orders.js &
  // api/catalog.js with jti-Revoked Cookie (401)
  // ---------------------------------------------------------------------------
  test('T3-16 (Int 8b): client orderStore wired to real handlers with jti-revoked cookie fails 401 across all 4 admin methods with zero localStorage fallback', async () => {
    const { DEFAULT_CATALOG_CONFIG } = await dynamicImport('shared/pricing.js')
    const { default: loginHandler } = await dynamicImport('api/admin/login.js')
    const { default: logoutHandler } = await dynamicImport('api/admin/logout.js')
    const { default: ordersHandler } = await dynamicImport('api/orders.js')
    const { default: catalogHandler } = await dynamicImport('api/catalog.js')

    const email = 'em3-t16@example.com'
    const hash = makeScryptHash(TEST_ADMIN_PASSWORD)
    const ip = '192.0.2.75'

    const origFetch = globalThis.fetch
    const hadStorage = Object.hasOwn(globalThis, 'localStorage')
    const origStorage = globalThis.localStorage
    const setItemCalls = []
    const observedStatuses = []
    let mockSb = null

    try {
      mockSb = await makeOrderSupabaseServer({ catalog: DEFAULT_CATALOG_CONFIG })
      await withEnv(
        {
          ADMIN_EMAIL: email,
          ADMIN_PASSWORD_HASH: hash,
          ADMIN_SESSION_SECRET: TEST_SECRET,
          SUPABASE_URL: mockSb.url,
          SUPABASE_SERVICE_ROLE_KEY: 'test-sb-key',
          NODE_ENV: 'test',
          VERCEL_ENV: '',
          TURNSTILE_SECRET_KEY: '',
        },
        async () => {
          // Obtain and then revoke real session cookie
          const login = createMockReqRes({
            method: 'POST',
            url: '/api/admin/login',
            socketRemoteAddress: ip,
            headers: sameOriginJsonHeaders(),
            body: { email, password: TEST_ADMIN_PASSWORD },
          })
          await loginHandler(login.req, login.res)
          assert.equal(login.res.statusCode, 200)
          const cookie = parseSetCookies(login.res.setCookies)[0]
          const revokedCookieHdr = `${cookie.name}=${encodeURIComponent(cookie.value)}`

          const logout = createMockReqRes({
            method: 'POST',
            url: '/api/admin/logout',
            socketRemoteAddress: ip,
            headers: { host: TEST_HOST, origin: TEST_ORIGIN, cookie: revokedCookieHdr },
          })
          await logoutHandler(logout.req, logout.res)
          assert.equal(logout.res.statusCode, 200)

          await withViteSsr(async (vite) => {
            const store = await vite.ssrLoadModule('/src/data/orderStore.js')
            globalThis.localStorage = {
              getItem: () => null,
              setItem: (k, v) => setItemCalls.push([k, v]),
              removeItem: () => {},
            }
            globalThis.fetch = async (url, init = {}) => {
              const target = typeof url === 'string' ? url : url?.url || ''
              if (target.startsWith('/api/orders') || target.startsWith('/api/catalog')) {
                const { req, res } = createMockReqRes({
                  method: init.method || 'GET',
                  url: target,
                  socketRemoteAddress: ip,
                  headers: sameOriginJsonHeaders({ ...(init.headers || {}), cookie: revokedCookieHdr }),
                  rawBody: typeof init.body === 'string' ? init.body : undefined,
                })
                if (target.startsWith('/api/orders')) await ordersHandler(req, res)
                else await catalogHandler(req, res)
                observedStatuses.push(res.statusCode)
                return buildFetchResponseFromMockRes(res)
              }
              return origFetch(url, init)
            }

            for (const fn of [
              () => store.loadOrdersAsync(),
              () => store.updateOrderAsync('P4E-9001', { status: 'approved' }),
              () => store.deleteOrderAsync('P4E-9001'),
              () => store.saveCatalogConfigAsync(DEFAULT_CATALOG_CONFIG),
            ]) {
              let propagated = false
              try {
                const out = await fn()
                if (out && (out.ok === false || out.status === 401 || out.error)) propagated = true
              } catch {
                propagated = true
              }
              assert.equal(propagated, true, 'Expected orderStore admin call to propagate 401')
            }
          })

          assert.deepEqual(observedStatuses, [401, 401, 401, 401])
          const orderWrites = setItemCalls.filter(([k]) => String(k).includes('p4e-orders'))
          assert.equal(orderWrites.length, 0)
        },
      )
    } finally {
      globalThis.fetch = origFetch
      if (hadStorage) globalThis.localStorage = origStorage
      else delete globalThis.localStorage
      if (mockSb) await mockSb.close()
    }
  })

  // ---------------------------------------------------------------------------
  // T3-17 (Int 8c): AdminPage 401 Clear, Save Verification, Legacy Key Purge,
  // No Public Setup Banner, Notes Debounce/Save, Pagination, Retire cryptoStore
  // ---------------------------------------------------------------------------
  test('T3-17 (Int 8c): AdminPage handles 401, verifies saves, purges legacy keys, hides env setup banner, debounces/saves notes, wires pagination, and cryptoStore is retired', async () => {
    assert.equal(fs.existsSync(path.join(REPO_ROOT, 'src/utils/cryptoStore.js')), false, 'cryptoStore.js must be retired')

    const storeSrc = await fs.promises.readFile(path.join(REPO_ROOT, 'src/data/orderStore.js'), 'utf8')
    assert.equal(storeSrc.includes('SEED_ORDERS'), false)
    assert.equal(storeSrc.includes('cryptoStore'), false)

    const adminSrc = await fs.promises.readFile(path.join(REPO_ROOT, 'src/pages/AdminPage.jsx'), 'utf8')
    assert.match(adminSrc, /\b401\b/)
    assert.match(
      adminSrc,
      /(?:401[\s\S]{0,400}(?:false|logout|signOut|clearAuth|Unauthorized)|(?:false|logout|signOut|clearAuth)[\s\S]{0,400}401)/i,
    )
    assert.equal(
      /await\s+saveCatalogConfigAsync\([^)]*\)\s*;?\s*\r?\n\s*setSavedBanner\s*\(/.test(adminSrc),
      false,
      'AdminPage must verify saveCatalogConfigAsync result before showing saved banner',
    )
    const callsPurgeHelper = /\bpurgeLegacyOrderStorage\s*\(/.test(adminSrc)
    for (const key of ['p4e-orders-enc-v2', 'p4e-storage-salt-v1', 'p4e-storage-seed-v1', 'p4e-orders-v1']) {
      assert.ok(
        adminSrc.includes(key) || (callsPurgeHelper && storeSrc.includes(key)),
        `AdminPage (or orderStore.purgeLegacyOrderStorage called by AdminPage) must purge legacy key ${key}`,
      )
    }
    for (const secretTerm of ['ADMIN_PASSWORD_HASH', 'ADMIN_SESSION_SECRET', 'SUPABASE_SERVICE_ROLE_KEY', 'hash-password.mjs']) {
      assert.equal(adminSrc.includes(secretTerm), false, `AdminPage must not expose ${secretTerm}`)
    }
    assert.equal(
      /onChange=\{\([^)]*\)\s*=>\s*(?:handleNotesChange|updateOrderAsync)\s*\(/.test(adminSrc),
      false,
      'AdminPage must not fire PATCH synchronously on every notes keystroke',
    )
    const hasSaveNotes = /Save\s+Notes/i.test(adminSrc) || /\bhandleSaveNotes\w*\s*\(/.test(adminSrc)
    const timeoutMatches = [...adminSrc.matchAll(/setTimeout\s*\([\s\S]{0,300}?,\s*(\d+)\s*\)/g)]
    const hasDebounce = timeoutMatches.some((m) => Number(m[1]) >= 600 && !m[0].includes('setSavedBanner'))
    assert.ok(hasSaveNotes && hasDebounce, 'AdminPage must provide Save Notes action and >=600ms debounce')
    assert.match(adminSrc, /\blimit\b/)
    assert.match(adminSrc, /\boffset\b/)
    assert.match(adminSrc, /\btotal\b/)

    await withViteSsr(async (vite) => {
      const { default: React } = await import('react')
      const { renderToStaticMarkup } = await import('react-dom/server')
      const { MemoryRouter } = await import('react-router-dom')
      const { default: AdminPage } = await vite.ssrLoadModule('/src/pages/AdminPage.jsx')
      const html = renderToStaticMarkup(React.createElement(MemoryRouter, null, React.createElement(AdminPage)))
      assert.ok(typeof html === 'string' && html.length > 50)
    })
  })

  // ---------------------------------------------------------------------------
  // T3-18 (Int 9a): OrderPage, QuotePage, PricingPage, CatalogPage &
  // pricingData.js Align with shared/pricing.js and Server POST /api/orders
  // ---------------------------------------------------------------------------
  test('T3-18 (Int 9a): pricingData, OrderPage, QuotePage, PricingPage, and CatalogPage align with shared/pricing.js and match POST /api/orders to the cent', async () => {
    const sharedPricing = await dynamicImport('shared/pricing.js')
    const { default: ordersHandler } = await dynamicImport('api/orders.js')
    const mockSb = await makeOrderSupabaseServer({ catalog: sharedPricing.DEFAULT_CATALOG_CONFIG })

    try {
      let clientPricing
      await withViteSsr(async (vite) => {
        clientPricing = await vite.ssrLoadModule('/src/data/pricingData.js')
        const { default: React } = await import('react')
        const { renderToStaticMarkup } = await import('react-dom/server')
        const { MemoryRouter } = await import('react-router-dom')
        const { default: PricingPage } = await vite.ssrLoadModule('/src/pages/PricingPage.jsx')
        const { default: QuotePage } = await vite.ssrLoadModule('/src/pages/QuotePage.jsx')
        const { default: CatalogPage } = await vite.ssrLoadModule('/src/pages/CatalogPage.jsx')

        assert.ok(clientPricing.LEATHER_VARIANTS, 'pricingData.js must export LEATHER_VARIANTS')
        assert.ok(clientPricing.PVC_3D_ROWS, 'pricingData.js must export PVC_3D_ROWS')

        // Parity checks across patch types & variants
        const cases = [
          { patchType: 'embroidered', coverage: 'minimum', sizeInches: 3, qty: 100 },
          { patchType: 'embroidered', coverage: 'moderate', sizeInches: 3, qty: 100 },
          { patchType: 'embroidered', coverage: 'full', sizeInches: 3, qty: 100 },
          { patchType: 'woven', sizeInches: 3, qty: 100 },
          { patchType: 'printed', sizeInches: 3, qty: 100 },
          { patchType: 'name', sizeInches: 3, qty: 50 },
          { patchType: 'pvc', pvcStyle: '2D', sizeInches: 3, qty: 100 },
          { patchType: 'pvc', pvcStyle: '3D', sizeInches: 3, qty: 100 },
          { patchType: 'leather', leatherVariant: 'genuine-debossed', sizeInches: 3, qty: 100 },
          { patchType: 'leather', leatherVariant: 'faux-uv', sizeInches: 3, qty: 100 },
          { patchType: 'leather', leatherVariant: 'genuine-colorfill', sizeInches: 3, qty: 100 },
        ]
        for (const c of cases) {
          assert.equal(
            clientPricing.lookupUnitPrice(c),
            sharedPricing.lookupUnitPrice(c),
            `Client/shared pricing mismatch for ${JSON.stringify(c)}`,
          )
        }

        const pricingHtml = renderToStaticMarkup(
          React.createElement(MemoryRouter, { initialEntries: ['/pricing'] }, React.createElement(PricingPage, { onAddToCart: () => {} })),
        )
        const quoteHtml = renderToStaticMarkup(
          React.createElement(MemoryRouter, { initialEntries: ['/quote'] }, React.createElement(QuotePage)),
        )
        const catalogHtml = renderToStaticMarkup(
          React.createElement(MemoryRouter, { initialEntries: ['/embroidered-patches'] }, React.createElement(CatalogPage, { onAddToCart: () => {} })),
        )
        assert.ok(pricingHtml.length > 100 && quoteHtml.length > 100 && catalogHtml.length > 100)
      })

      // Exact-cent parity with live POST /api/orders
      await withEnv(
        { SUPABASE_URL: mockSb.url, SUPABASE_SERVICE_ROLE_KEY: 'test-sb-key', TURNSTILE_SECRET_KEY: '' },
        async () => {
          const leatherPrice = clientPricing.lookupUnitPrice({
            patchType: 'leather',
            leatherVariant: 'genuine-debossed',
            sizeInches: 3,
            qty: 100,
          })
          assert.equal(leatherPrice, 5.08)

          const lCall = createMockReqRes({
            method: 'POST',
            url: '/api/orders',
            socketRemoteAddress: '192.0.2.80',
            headers: sameOriginJsonHeaders(),
            body: {
              patchType: 'leather',
              leatherVariant: 'genuine-debossed',
              width: 3,
              height: 3,
              qty: 100,
              backing: 'no-backing',
              customerName: 'Parity Buyer',
              email: 'em3-t18-a@example.com',
            },
          })
          await ordersHandler(lCall.req, lCall.res)
          assert.equal(lCall.res.statusCode, 201)
          assert.equal(lCall.res.bodyJson.order.unitPrice, leatherPrice)

          const pvcPrice = clientPricing.lookupUnitPrice({
            patchType: 'pvc',
            pvcStyle: '3D',
            sizeInches: 3,
            qty: 100,
          })
          assert.equal(pvcPrice, 4.52)

          const pCall = createMockReqRes({
            method: 'POST',
            url: '/api/orders',
            socketRemoteAddress: '192.0.2.81',
            headers: sameOriginJsonHeaders(),
            body: {
              patchType: 'pvc',
              pvcStyle: '3D',
              width: 3,
              height: 3,
              qty: 100,
              backing: 'no-backing',
              customerName: 'Parity Buyer',
              email: 'em3-t18-b@example.com',
            },
          })
          await ordersHandler(pCall.req, pCall.res)
          assert.equal(pCall.res.statusCode, 201)
          assert.equal(pCall.res.bodyJson.order.unitPrice, pvcPrice)
        },
      )

      const [orderSrc, quoteSrc, pricingSrc, catalogSrc] = await Promise.all([
        fs.promises.readFile(path.join(REPO_ROOT, 'src/pages/OrderPage.jsx'), 'utf8'),
        fs.promises.readFile(path.join(REPO_ROOT, 'src/pages/QuotePage.jsx'), 'utf8'),
        fs.promises.readFile(path.join(REPO_ROOT, 'src/pages/PricingPage.jsx'), 'utf8'),
        fs.promises.readFile(path.join(REPO_ROOT, 'src/pages/CatalogPage.jsx'), 'utf8'),
      ])
      assert.match(orderSrc, /LEATHER_VARIANTS/)
      assert.equal(/\*\s*1\.28\b/.test(orderSrc), false, 'OrderPage must not apply naive * 1.28 multiplier')
      assert.equal(/min=\{10\}/.test(pricingSrc), false, 'PricingPage must derive minQty dynamically')
      assert.match(quoteSrc, /loadCatalogConfigAsync/)
      assert.equal(/min=\{10\}|Math\.max\(\s*10\s*,/.test(quoteSrc), false, 'QuotePage must not hardcode minQty 10')
      assert.equal(/fromPrice.*\*\s*3/.test(catalogSrc), false, 'CatalogPage must not compute fromPrice * 3')
      assert.match(catalogSrc, /lookupUnitPrice|calculateOrderPricing/)
    } finally {
      await mockSb.close()
    }
  })

  // ---------------------------------------------------------------------------
  // T3-19 (Int 9b): App.jsx Cart Tier Recompute + CartDrawer minQty & Handoff
  // + OrderPage Disabled/Empty Catalog Reconciliation Under SSR
  // ---------------------------------------------------------------------------
  test('T3-19 (Int 9b): App.jsx recomputes cart tiers, CartDrawer enforces item.minQty & checkout handoff, and OrderPage reconciles disabled/empty catalogs cleanly under SSR', async () => {
    const appSrc = await fs.promises.readFile(path.join(REPO_ROOT, 'src/App.jsx'), 'utf8')
    const drawerSrc = await fs.promises.readFile(path.join(REPO_ROOT, 'src/components/CartDrawer.jsx'), 'utf8')
    const orderSrc = await fs.promises.readFile(path.join(REPO_ROOT, 'src/pages/OrderPage.jsx'), 'utf8')
    const quoteSrc = await fs.promises.readFile(path.join(REPO_ROOT, 'src/pages/QuotePage.jsx'), 'utf8')

    assert.match(appSrc, /lookupUnitPrice|calculateOrderPricing/)
    assert.equal(/\*\s*(?:p|item)\.unitPrice\b/.test(appSrc), false, 'App.jsx must not multiply stale unitPrice')
    assert.match(drawerSrc, /minQty/)
    assert.equal(/Math\.max\(\s*10\s*,/.test(drawerSrc), false, 'CartDrawer must not hardcode minQty 10')
    const hasCartPass =
      /<Link[^>]*to=["']\/(?:quote|order|make-your-own-patches)[^"']*["'][^>]*state=\{/.test(drawerSrc) ||
      /<Link[^>]*\bstate=\{[^<]*\bto=["']\/(?:quote|order|make-your-own-patches)/.test(drawerSrc) ||
      /state=\{\s*\{[^}]*(?:items|cartItems|cart)/.test(drawerSrc) ||
      /navigate\s*\([^)]*(?:items|cartItems|cart)/.test(drawerSrc) ||
      /<(?:OrderPage|QuotePage)[^>]*\b(?:cart|cartItems)\s*=/.test(appSrc)
    assert.equal(hasCartPass, true, 'CartDrawer/App must pass cart state to checkout')
    const consumesCartState =
      /location\.state\?\.(?:cartItems|items)|state\?\.\s*cartItems/.test(orderSrc) ||
      /location\.state\?\.(?:cartItems|items)|state\?\.\s*cartItems/.test(quoteSrc) ||
      /\bcartItems\b/.test(orderSrc) ||
      /\bcartItems\b/.test(quoteSrc)
    assert.equal(consumesCartState, true, 'OrderPage or QuotePage must consume location.state?.cartItems / cartItems')

    // OrderPage safe dereferencing & reconciliation effect
    const unguardedAccesses = findUnguardedMemberAccesses(orderSrc, ['typeConfig', 'activeBorder', 'activeBacking'])
    assert.deepEqual(
      unguardedAccesses,
      [],
      `OrderPage must guard optional catalog object accesses (${unguardedAccesses.join(', ')})`,
    )
    const effectBlocks = extractUseEffectBlocks(orderSrc)
    const hasCatalogReconcile = effectBlocks.some(
      (b) => (/\bcatalog\b/.test(b) || /loadCatalogConfigAsync/.test(b)) && /\benabled\b/.test(b),
    )
    assert.equal(hasCatalogReconcile, true, 'OrderPage must reconcile selected options when catalog loads')

    const { DEFAULT_CATALOG_CONFIG } = await dynamicImport('shared/pricing.js')
    const origFetch = globalThis.fetch
    const hadStorage = Object.hasOwn(globalThis, 'localStorage')
    const origStorage = globalThis.localStorage

    try {
      await withViteSsr(async (vite) => {
        const { default: React } = await import('react')
        const { renderToStaticMarkup } = await import('react-dom/server')
        const { MemoryRouter } = await import('react-router-dom')
        const store = await vite.ssrLoadModule('/src/data/orderStore.js')
        const { default: CartDrawer } = await vite.ssrLoadModule('/src/components/CartDrawer.jsx')
        const { default: OrderPage } = await vite.ssrLoadModule('/src/pages/OrderPage.jsx')
        const { default: QuotePage } = await vite.ssrLoadModule('/src/pages/QuotePage.jsx')

        const drawerHtml = renderToStaticMarkup(
          React.createElement(
            MemoryRouter,
            null,
            React.createElement(CartDrawer, {
              open: true,
              onClose: () => {},
              items: [
                {
                  id: 'pvc-50',
                  title: 'PVC Patch',
                  specs: '3.00" PVC',
                  patchType: 'pvc',
                  qty: 50,
                  minQty: 50,
                  unitPrice: 6.6,
                  totalPrice: 330,
                },
                {
                  id: 'leather-25',
                  title: 'Leather Patch',
                  specs: '3.00" Leather',
                  patchType: 'leather',
                  qty: 25,
                  minQty: 25,
                  unitPrice: 7.25,
                  totalPrice: 181.25,
                },
              ],
              onUpdateQty: () => {},
              onRemove: () => {},
            }),
          ),
        )
        assert.ok(drawerHtml.includes('$330.00'))
        assert.ok(drawerHtml.includes('$181.25'))
        assert.ok(drawerHtml.includes('$511.25'))

        // Verify OrderPage & QuotePage consume CartDrawer handoff state under SSR MemoryRouter
        const cartHandoffState = {
          cartItems: [
            {
              id: 'pvc-50',
              title: 'PVC Patch',
              patchType: 'pvc',
              qty: 50,
              minQty: 50,
              totalPrice: 330,
            },
          ],
        }
        const orderHandoffHtml = renderToStaticMarkup(
          React.createElement(
            MemoryRouter,
            { initialEntries: [{ pathname: '/make-your-own-patches', state: cartHandoffState }] },
            React.createElement(OrderPage, { onAddToCart: () => {} }),
          ),
        )
        assert.match(orderHandoffHtml, /Loaded from your cart/i)
        assert.match(orderHandoffHtml, /PVC Patches/i)
        const quoteHandoffHtml = renderToStaticMarkup(
          React.createElement(
            MemoryRouter,
            { initialEntries: [{ pathname: '/quote', state: cartHandoffState }] },
            React.createElement(QuotePage, {}),
          ),
        )
        assert.match(quoteHandoffHtml, /Cart Checkout Prefill/i)

        // Empty catalog: orderStore.loadCatalogConfig() & loadCatalogConfigAsync() reject empty arrays via validateCatalogConfig
        // and fall back safely to a valid non-empty catalog, while OrderPage SSR renders cleanly without throwing
        const emptyCatalog = { patchTypes: [], borders: [], backings: [], upgrades: [] }
        globalThis.fetch = async () => ({ ok: true, json: async () => ({ config: emptyCatalog }) })
        globalThis.localStorage = {
          getItem: (k) => (String(k).includes('catalog') ? JSON.stringify(emptyCatalog) : null),
          setItem: () => {},
          removeItem: () => {},
        }
        const syncFallback = store.loadCatalogConfig()
        assert.ok(
          Array.isArray(syncFallback.patchTypes) && syncFallback.patchTypes.length >= 1,
          'loadCatalogConfig() must reject empty catalog and fall back to valid default catalog',
        )
        const asyncFallback = await store.loadCatalogConfigAsync()
        assert.ok(
          Array.isArray(asyncFallback.patchTypes) && asyncFallback.patchTypes.length >= 1,
          'loadCatalogConfigAsync() must reject empty catalog and fall back to valid default catalog',
        )
        const emptyHtml = renderToStaticMarkup(
          React.createElement(
            MemoryRouter,
            { initialEntries: ['/order?patch=embroidered'] },
            React.createElement(OrderPage, { onAddToCart: () => {} }),
          ),
        )
        assert.equal(typeof emptyHtml, 'string')
        assert.ok(emptyHtml.includes('<form'))

        // Valid disabled catalog (embroidered.enabled = false): OrderPage falls back to first enabled type (Woven Patches)
        const disabledCatalog = structuredClone(DEFAULT_CATALOG_CONFIG)
        disabledCatalog.patchTypes.find((p) => p.id === 'embroidered').enabled = false
        globalThis.fetch = async () => ({ ok: true, json: async () => ({ config: disabledCatalog }) })
        globalThis.localStorage = {
          getItem: (k) => (String(k).includes('catalog') ? JSON.stringify(disabledCatalog) : null),
          setItem: () => {},
          removeItem: () => {},
        }
        const loadedDisabled = await store.loadCatalogConfigAsync()
        assert.equal(loadedDisabled.patchTypes.find((p) => p.id === 'embroidered').enabled, false)
        const disabledHtml = renderToStaticMarkup(
          React.createElement(
            MemoryRouter,
            { initialEntries: ['/order?patch=embroidered'] },
            React.createElement(OrderPage, { onAddToCart: () => {} }),
          ),
        )
        assert.equal(disabledHtml.includes('Embroidered Patches'), false)
        assert.ok(disabledHtml.includes('Woven Patches'))
      })
    } finally {
      globalThis.fetch = origFetch
      if (hadStorage) globalThis.localStorage = origStorage
      else delete globalThis.localStorage
    }
  })

  // ---------------------------------------------------------------------------
  // T3-20 (Int 9c): App.jsx Lazy AdminPage + Explicit Routes + Safe
  // ScrollToTop + Nav Link Integrity
  // ---------------------------------------------------------------------------
  test('T3-20 (Int 9c): App.jsx lazy-loads AdminPage, registers explicit legal/contact/404 routes, guards ScrollToTop hashes, and resolves all nav links', async () => {
    for (const rel of ['src/pages/ContactPage.jsx', 'src/pages/PolicyPage.jsx', 'src/pages/NotFoundPage.jsx']) {
      assert.equal(fs.existsSync(path.join(REPO_ROOT, rel)), true, `Missing M4 page: ${rel}`)
    }

    const [appSrc, siteDataSrc, headerSrc, footerSrc, homeSrc, pillSrc] = await Promise.all([
      fs.promises.readFile(path.join(REPO_ROOT, 'src/App.jsx'), 'utf8'),
      fs.promises.readFile(path.join(REPO_ROOT, 'src/data/siteData.js'), 'utf8'),
      fs.promises.readFile(path.join(REPO_ROOT, 'src/components/Header.jsx'), 'utf8'),
      fs.promises.readFile(path.join(REPO_ROOT, 'src/components/Footer.jsx'), 'utf8'),
      fs.promises.readFile(path.join(REPO_ROOT, 'src/pages/HomePage.jsx'), 'utf8'),
      fs.promises.readFile(path.join(REPO_ROOT, 'src/components/SplitPillCTA.jsx'), 'utf8'),
    ])

    assert.match(appSrc, /lazy\s*\(\s*\(\)\s*=>\s*import\s*\(\s*['"]\.\/pages\/AdminPage(?:\.jsx?)?['"]\s*\)\s*\)/)
    assert.match(appSrc, /<Suspense\b/)

    const segments = getRouteSegments(appSrc)
    const wildcardSeg = segments.find((s) => /path\s*=\s*(?:\{\s*)?["']\*["']/.test(s))
    assert.ok(wildcardSeg)
    assert.equal(/\bCatalogPage\b/.test(wildcardSeg), false)
    assert.match(wildcardSeg, /\bNotFoundPage\b/)

    const paymentSeg = segments.find((s) => /path\s*=\s*(?:\{\s*)?["']\/payment-form["']/.test(s))
    assert.ok(paymentSeg && !/\bNotFoundPage\b/.test(paymentSeg))

    for (const reqRoute of ['/contact', '/policies/privacy-policy', '/policies/terms-and-conditions']) {
      assert.ok(appSrc.includes(reqRoute), `Missing route ${reqRoute} in App.jsx`)
    }

    // ScrollToTop safety
    const scrollMatch =
      /(?:function\s+ScrollToTop\s*\([^)]*\)|(?:const|let)\s+ScrollToTop\s*=\s*(?:\([^)]*\)|[A-Za-z0-9_]+)\s*=>)\s*\{[\s\S]*?\n\}/.exec(
        appSrc,
      )
    assert.ok(scrollMatch, 'Expected ScrollToTop in src/App.jsx')
    assert.equal(/document\.querySelector\s*\(\s*hash\s*\)/.test(scrollMatch[0]), false)
    assert.match(scrollMatch[0], /getElementById/)
    assert.match(scrollMatch[0], /try\s*\{/)

    // Nav link integrity
    const linkSet = new Set()
    for (const src of [siteDataSrc, headerSrc, footerSrc, homeSrc, pillSrc]) {
      for (const m of src.matchAll(/(?:to|href)\s*[:=]\s*(?:\{\s*)?['"](\/[^'"#?]*)['"]/g)) {
        linkSet.add(m[1])
      }
    }
    const routeSet = new Set()
    for (const m of appSrc.matchAll(/path\s*=\s*(?:\{\s*)?["']([^"']+)["']/g)) {
      routeSet.add(m[1])
    }
    for (const m of appSrc.matchAll(/(?:const|let)\s+([A-Za-z0-9_]+)\s*=\s*\[([\s\S]*?)\]/g)) {
      const varName = m[1]
      if (new RegExp(`\\b${varName}\\b[\\s\\S]{0,120}\\.map\\s*\\([\\s\\S]{0,200}<Route\\b`).test(appSrc)) {
        for (const strM of m[2].matchAll(/["'](\/[^"']*)["']/g)) {
          routeSet.add(strM[1])
        }
      }
    }
    const extractExportBlock = (src, exportName) => {
      const m = new RegExp(`export\\s+const\\s+${exportName}\\s*=\\s*([\\[\\{][\\s\\S]*?\\n[\\]\\}])\\s*(?:\\n|$)`).exec(src)
      return m ? m[1] : ''
    }
    for (const exportName of [
      'PATCH_TYPES',
      'ALL_PATCH_STYLES_ALPHA',
      'STYLE_CATEGORIES',
      'EXPLORE_LINKS',
      'BLOG_POSTS',
      'FOOTER_LINKS',
    ]) {
      if (appSrc.includes(exportName)) {
        const block = extractExportBlock(siteDataSrc, exportName)
        for (const m of block.matchAll(/href:\s*['"](\/[^'"]+)['"]/g)) {
          routeSet.add(m[1])
        }
      }
    }
    for (const link of linkSet) {
      if (link.startsWith('/blog/') && link !== '/blog/' && routeSet.has('/blog/:slug')) continue
      const ok =
        routeSet.has(link) ||
        (link.endsWith('/') && link.length > 1 && routeSet.has(link.slice(0, -1))) ||
        routeSet.has(`${link}/`)
      assert.ok(ok, `Navigation link "${link}" has no matching route in App.jsx`)
    }

    await withViteSsr(async (vite) => {
      const { default: React } = await import('react')
      const { renderToStaticMarkup } = await import('react-dom/server')
      const { MemoryRouter, Route, Routes } = await import('react-router-dom')
      const appMod = await vite.ssrLoadModule('/src/App.jsx')
      const Target = appMod.ScrollToTop || appMod.AppShell
      if (Target) {
        for (const badHash of ['/#a:b', '/#123', '/#/', '/#%E0%A4%A']) {
          const html = renderToStaticMarkup(
            React.createElement(MemoryRouter, { initialEntries: [badHash] }, React.createElement(Target)),
          )
          assert.equal(typeof html, 'string')
        }
      }
      const { default: PolicyPage } = await vite.ssrLoadModule('/src/pages/PolicyPage.jsx')
      const { default: NotFoundPage } = await vite.ssrLoadModule('/src/pages/NotFoundPage.jsx')
      const privacyHtml = renderToStaticMarkup(
        React.createElement(
          MemoryRouter,
          { initialEntries: ['/policies/privacy-policy'] },
          React.createElement(
            Routes,
            null,
            React.createElement(Route, {
              path: '/policies/privacy-policy',
              element: React.createElement(PolicyPage, { policy: 'privacy' }),
            }),
            React.createElement(Route, { path: '/policies/:slug', element: React.createElement(PolicyPage) }),
          ),
        ),
      )
      assert.match(privacyHtml, /Privacy Policy/i)
      const termsHtml = renderToStaticMarkup(
        React.createElement(
          MemoryRouter,
          { initialEntries: ['/policies/terms-and-conditions'] },
          React.createElement(
            Routes,
            null,
            React.createElement(Route, {
              path: '/policies/terms-and-conditions',
              element: React.createElement(PolicyPage, { policy: 'terms' }),
            }),
            React.createElement(Route, { path: '/policies/:slug', element: React.createElement(PolicyPage) }),
          ),
        ),
      )
      assert.match(termsHtml, /Terms/i)
      assert.match(
        renderToStaticMarkup(
          React.createElement(MemoryRouter, { initialEntries: ['/nonexistent-test-path'] }, React.createElement(NotFoundPage)),
        ),
        /404|Not Found/i,
      )
    })
  })

  // ---------------------------------------------------------------------------
  // T3-21 (Int 10a): Production Build + Lazy Chunk + Zero PII/Secrets +
  // Self-Hosted Fonts + vercel.json CSP/COOP/CORP + Zero Sinks + npm audit
  // ---------------------------------------------------------------------------
  test('T3-21 (Int 10a): production build splits AdminPage, drops PII/secrets & Google Fonts, emits dist/fonts, hardens vercel.json CSP/COOP/CORP, and passes sink scan + npm audit', async () => {
    const buildRes = await runBuildOnce()
    assert.equal(buildRes.exitCode, 0)
    const { indexHtml: builtIndexHtml, files, allJs } = await readBuiltBundle()

    const entryMatch = /src="\/assets\/([^"]+\.js)"/.exec(builtIndexHtml)
    assert.ok(entryMatch, 'Expected entry JS script in dist/index.html')
    const entryFile = files.find((f) => f.name === entryMatch[1])
    assert.ok(entryFile)
    assert.equal(entryFile.code.includes('Admin Sign In'), false, 'Entry chunk must not bundle AdminPage')
    assert.ok(
      files.some((f) => f.name !== entryFile.name && f.code.includes('Admin Sign In')),
      'Expected AdminPage in separate lazy chunk',
    )

    for (const forbidden of [
      'mvance@ocalafire.gov',
      'ocalafire.gov',
      'nighthawkairsoft.com',
      'SEED_ORDERS',
      'scrypt$',
      'scrypt:',
      'SUPABASE_SERVICE_ROLE_KEY',
    ]) {
      assert.equal(allJs.includes(forbidden), false, `Bundle leaked ${forbidden}`)
    }

    const fontsDir = path.join(REPO_ROOT, 'public/fonts')
    assert.equal(fs.existsSync(fontsDir), true, 'Missing public/fonts directory')
    assert.equal(fs.existsSync(path.join(REPO_ROOT, 'dist/fonts')), true, 'Missing dist/fonts directory')

    const [srcHtml, indexCss, vercelRaw] = await Promise.all([
      fs.promises.readFile(path.join(REPO_ROOT, 'index.html'), 'utf8'),
      fs.promises.readFile(path.join(REPO_ROOT, 'src/index.css'), 'utf8'),
      fs.promises.readFile(path.join(REPO_ROOT, 'vercel.json'), 'utf8'),
    ])
    for (const text of [srcHtml, builtIndexHtml, vercelRaw]) {
      assert.equal(text.includes('fonts.googleapis.com'), false)
      assert.equal(text.includes('fonts.gstatic.com'), false)
    }
    for (const family of ['Black Ops One', 'Chakra Petch', 'Kaushan Script', 'Roboto Condensed']) {
      assert.ok(indexCss.includes(family), `src/index.css missing @font-face for ${family}`)
    }

    const vercel = JSON.parse(vercelRaw)
    const globalRule = vercel.headers.find((h) => h.source === '/(.*)')
    assert.ok(globalRule)
    const hdrMap = Object.fromEntries(globalRule.headers.map((h) => [h.key.toLowerCase(), h.value]))
    const csp = hdrMap['content-security-policy'] || ''
    const imgSrcDirective = csp
      .split(';')
      .map((d) => d.trim())
      .find((d) => /^img-src\b/i.test(d))
    assert.ok(imgSrcDirective, 'CSP must define an img-src directive')
    const imgTokens = imgSrcDirective.split(/\s+/).slice(1)
    for (const reqTok of ["'self'", 'data:', 'blob:']) {
      assert.ok(imgTokens.includes(reqTok), `CSP img-src missing required token ${reqTok}: ${imgSrcDirective}`)
    }
    assert.equal(imgTokens.includes('https:'), false, `CSP img-src must not allow https:: ${imgSrcDirective}`)
    assert.equal(imgTokens.includes('*'), false, `CSP img-src must not allow wildcard *: ${imgSrcDirective}`)
    assert.equal(hdrMap['cross-origin-opener-policy'], 'same-origin')
    assert.equal(hdrMap['cross-origin-resource-policy'], 'same-origin')

    // Unsafe DOM sink scan
    const sourceFiles = [
      ...(await listSourceFiles(path.join(REPO_ROOT, 'src'), ['.js', '.jsx'])),
      path.join(REPO_ROOT, 'index.html'),
      path.join(REPO_ROOT, 'public/theme-init.js'),
    ].filter((p) => fs.existsSync(p))
    const sinkPatterns = [/dangerouslySetInnerHTML/, /\.innerHTML\b/, /\.outerHTML\b/, /\bdocument\.write\s*\(/, /\beval\s*\(/, /\bnew\s+Function\s*\(/]
    for (const fp of sourceFiles) {
      const code = await fs.promises.readFile(fp, 'utf8')
      for (const re of sinkPatterns) {
        assert.equal(re.test(code), false, `Unsafe sink ${re} found in ${fp}`)
      }
    }

    const { report } = await runNpmAuditJson()
    assert.equal(report?.metadata?.vulnerabilities?.total, 0)
  })

  // ---------------------------------------------------------------------------
  // T3-22 (Int 10b): DB Schema + seed.sql + seed.dev.sql + shared/pricing.js +
  // api/_lib/supabase.js Cross-Layer Parity
  // ---------------------------------------------------------------------------
  test('T3-22 (Int 10b): schema.sql, seed.sql, and seed.dev.sql enforce DB constraints, zero-PII split, and parity with shared/pricing.js & supabase.js', async () => {
    const { DEFAULT_CATALOG_CONFIG, calculateOrderPricing } = await dynamicImport('shared/pricing.js')
    const { validateCatalogConfig } = await dynamicImport('shared/validation.js')
    const { VALID_ORDER_STATUSES, validateAndBuildOrderRow } = await dynamicImport('api/_lib/supabase.js')

    const schema = await fs.promises.readFile(path.join(REPO_ROOT, 'database_coding/schema.sql'), 'utf8')
    assert.match(schema, /create\s+or\s+replace\s+function\s+public\.set_updated_at\s*\(/i)
    assert.match(schema, /set\s+search_path\s*=\s*public\s*,\s*pg_temp/i)
    assert.match(schema, /check\s*\(\s*unit_price\s*>\s*0\s*\)/i)
    assert.match(schema, /check\s*\(\s*total_price\s*>\s*0\s*\)/i)
    for (const tbl of ['orders', 'catalog_config', 'newsletter_subscribers']) {
      assert.match(schema, new RegExp(`alter\\s+table\\s+public\\.${tbl}\\s+enable\\s+row\\s+level\\s+security`, 'i'))
    }

    // Status constraint parity between schema.sql and api/_lib/supabase.js
    const statusCheckMatch = /status\s+text[\s\S]{0,200}check\s*\(\s*status\s+in\s*\(([^)]+)\)\s*\)/i.exec(schema)
    assert.ok(statusCheckMatch, 'Expected status check constraint in schema.sql')
    const sqlStatuses = [...statusCheckMatch[1].matchAll(/'([^']+)'/g)].map((m) => m[1])
    assert.deepEqual([...sqlStatuses].sort(), [...VALID_ORDER_STATUSES].sort())

    // seed.sql: catalog only, zero orders/PII, deep-equals DEFAULT_CATALOG_CONFIG, feeds pricing & supabase row builder
    const seed = await fs.promises.readFile(path.join(REPO_ROOT, 'database_coding/seed.sql'), 'utf8')
    assert.equal(/insert\s+into\s+public\.orders/i.test(seed), false)
    assert.equal(seed.includes('mvance@ocalafire.gov'), false)
    assert.equal(seed.includes('ocalafire.gov'), false)
    const seededConfig = extractBalancedJsonObject(seed, '{')
    assert.equal(validateCatalogConfig(seededConfig).ok, true)
    assert.deepEqual(seededConfig, DEFAULT_CATALOG_CONFIG)

    const pricingCheck = calculateOrderPricing({
      catalog: seededConfig,
      patchType: 'embroidered',
      width: 3,
      height: 3,
      qty: 100,
    })
    assert.equal(pricingCheck.ok, true)
    const rowCheck = validateAndBuildOrderRow(
      {
        patchType: 'embroidered',
        width: 3,
        height: 3,
        qty: 100,
        customerName: 'Seed Parity Buyer',
        email: 'em3-t22@example.com',
      },
      seededConfig,
    )
    assert.equal(rowCheck.ok, true)
    assert.ok(rowCheck.row.unit_price > 0 && rowCheck.row.total_price > 0)

    // seed.dev.sql: exists, synthetic @example.com emails only, valid positive prices & statuses
    const devSeedPath = path.join(REPO_ROOT, 'database_coding/seed.dev.sql')
    assert.equal(fs.existsSync(devSeedPath), true, 'Missing M4 file: database_coding/seed.dev.sql')
    const devSeed = await fs.promises.readFile(devSeedPath, 'utf8')
    assert.match(devSeed, /insert\s+into\s+public\.orders/i)

    const emails = devSeed.match(/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g) || []
    assert.ok(emails.length >= 1)
    for (const email of emails) {
      assert.ok(email.toLowerCase().endsWith('@example.com'), `Non-synthetic email in seed.dev.sql: ${email}`)
    }

    // Verify every sample row tuple in seed.dev.sql has valid status, valid patch_type, qty >= minQty, unit_price > 0, total_price > 0
    const parsedRows = parseOrdersInsertTuples(devSeed)
    assert.ok(parsedRows.length >= 1, 'Expected order row tuples in seed.dev.sql')
    const validPatchIds = new Set(DEFAULT_CATALOG_CONFIG.patchTypes.map((p) => p.id))
    for (const { cols, fields } of parsedRows) {
      let patchType
      let status
      let qty
      let unitPrice
      let totalPrice

      if (Array.isArray(cols) && cols.length === fields.length) {
        const byCol = Object.fromEntries(cols.map((c, idx) => [c, fields[idx]]))
        patchType = unquoteSqlLiteral(byCol.patch_type)
        status = unquoteSqlLiteral(byCol.status)
        qty = Number(byCol.qty)
        unitPrice = Number(byCol.unit_price)
        totalPrice = Number(byCol.total_price)
      } else {
        const unquoted = fields.map(unquoteSqlLiteral)
        patchType = unquoted.find((v) => validPatchIds.has(v))
        status = unquoted.find((v) => VALID_ORDER_STATUSES.includes(v))
        const boolIdx = fields.findIndex((f) => /^(?:true|false)$/i.test(f.trim()))
        assert.ok(boolIdx >= 1 && boolIdx + 2 < fields.length, `Expected qty/rush/unit_price/total_price in seed.dev.sql row`)
        qty = Number(fields[boolIdx - 1])
        unitPrice = Number(fields[boolIdx + 1])
        totalPrice = Number(fields[boolIdx + 2])
      }

      assert.ok(validPatchIds.has(patchType), `Expected valid patch_type in seed.dev.sql row, got ${patchType}`)
      assert.ok(VALID_ORDER_STATUSES.includes(status), `Expected valid status in seed.dev.sql row, got ${status}`)
      assert.ok(Number.isFinite(qty), `Expected numeric qty in seed.dev.sql row, got ${qty}`)
      const minQty = DEFAULT_CATALOG_CONFIG.patchTypes.find((p) => p.id === patchType).minQty
      assert.ok(qty >= minQty, `seed.dev.sql qty ${qty} < minQty ${minQty} for ${patchType}`)
      assert.ok(
        Number.isFinite(unitPrice) && Number.isFinite(totalPrice) && unitPrice > 0 && totalPrice > 0,
        `seed.dev.sql prices must be > 0 (got unit_price=${unitPrice}, total_price=${totalPrice})`,
      )
    }
  })
})
