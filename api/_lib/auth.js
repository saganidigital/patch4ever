import crypto from 'node:crypto'

const RATE_WINDOW_MS = 15 * 60 * 1000
const MAX_FAILED_ATTEMPTS = 5
const MAX_RATE_LIMIT_KEYS = 10000
const MAX_REVOKED_TOKENS = 10000

const SCRYPT_N = 32768
const SCRYPT_R = 8
const SCRYPT_P = 1
const SCRYPT_MAXMEM = 64 * 1024 * 1024

const failedAttemptsByKey = new Map()
const rateLimitStore = new Map()
const revokedTokensStore = new Map()

function isPlainObject(value) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false
  const proto = Object.getPrototypeOf(value)
  return proto === Object.prototype || proto === null
}

function hashIdentifier(value) {
  return crypto.createHash('sha256').update(String(value), 'utf8').digest('hex').slice(0, 12)
}

function isRedisConfigured() {
  const url = process.env.UPSTASH_REDIS_REST_URL?.trim()
  const token = process.env.UPSTASH_REDIS_REST_TOKEN?.trim()
  return Boolean(url && token && /^https?:\/\//i.test(url))
}

async function redisPipeline(commands) {
  const baseUrl = process.env.UPSTASH_REDIS_REST_URL.trim().replace(/\/+$/, '')
  const token = process.env.UPSTASH_REDIS_REST_TOKEN.trim()
  const res = await fetch(`${baseUrl}/pipeline`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(commands),
    signal: AbortSignal.timeout(3000),
  })
  if (!res.ok) {
    throw new Error(`Redis REST failed (${res.status})`)
  }
  return res.json()
}

export function getCookieName() {
  if (process.env.NODE_ENV === 'production' || process.env.VERCEL_ENV === 'production') {
    return '__Host-p4e_admin_token'
  }
  return 'p4e_admin_token'
}

export function setNoStoreHeaders(res) {
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private')
  res.setHeader('Pragma', 'no-cache')
  res.setHeader('X-Content-Type-Options', 'nosniff')
}

export function isHttpsRequest(req) {
  return Boolean(
    req?.socket?.encrypted ||
      process.env.NODE_ENV === 'production' ||
      process.env.VERCEL === '1' ||
      process.env.VERCEL_ENV === 'production',
  )
}

export function parseCookies(req) {
  const header = req?.headers?.cookie
  if (!header || typeof header !== 'string') return {}
  const cookies = {}
  for (const part of header.split(';')) {
    const idx = part.indexOf('=')
    if (idx === -1) continue
    const key = part.slice(0, idx).trim()
    const val = part.slice(idx + 1).trim()
    if (!key) continue
    try {
      cookies[key] = decodeURIComponent(val)
    } catch {
      cookies[key] = val
    }
  }
  return cookies
}

export function buildCookieHeader(
  name,
  value,
  { maxAge, httpOnly = true, secure = false, sameSite = 'Strict', path = '/' } = {},
) {
  const safePath = typeof path === 'string' && path.startsWith('/') ? path : '/'
  const parts = [`${name}=${encodeURIComponent(value)}`, `Path=${safePath}`, `SameSite=${sameSite}`]
  if (typeof maxAge === 'number' && Number.isFinite(maxAge)) {
    parts.push(`Max-Age=${Math.max(0, Math.floor(maxAge))}`)
  }
  if (httpOnly) parts.push('HttpOnly')
  if (secure === true) parts.push('Secure')
  return parts.join('; ')
}

export function sha256Equal(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string') return false
  const digestA = crypto.createHash('sha256').update(a, 'utf8').digest()
  const digestB = crypto.createHash('sha256').update(b, 'utf8').digest()
  return crypto.timingSafeEqual(digestA, digestB)
}

function isPowerOfTwo(n) {
  return Number.isInteger(n) && n > 0 && (n & (n - 1)) === 0
}

export function verifyPassword(password, _unusedEnvPassword, envPasswordHash) {
  if (typeof password !== 'string' || password.length === 0 || password.length > 1024) return false
  if (typeof envPasswordHash !== 'string') return false
  const trimmed = envPasswordHash.trim()
  if (!trimmed) return false

  const paramMatch = /^scrypt\$(\d+)\$(\d+)\$(\d+)\$([0-9a-f]+)\$([0-9a-f]+)$/i.exec(trimmed)
  if (paramMatch) {
    try {
      const N = Number(paramMatch[1])
      const r = Number(paramMatch[2])
      const p = Number(paramMatch[3])
      const saltHex = paramMatch[4]
      const expectedHex = paramMatch[5]

      if (
        !isPowerOfTwo(N) ||
        N < 1024 ||
        N > 131072 ||
        !Number.isInteger(r) ||
        r < 1 ||
        r > 32 ||
        !Number.isInteger(p) ||
        p < 1 ||
        p > 16 ||
        128 * N * r > SCRYPT_MAXMEM
      ) {
        return false
      }
      if (saltHex.length % 2 !== 0 || expectedHex.length % 2 !== 0) return false

      const salt = Buffer.from(saltHex, 'hex')
      const expected = Buffer.from(expectedHex, 'hex')
      if (salt.length < 8 || expected.length < 16 || expected.length > 128) return false

      const derived = crypto.scryptSync(password, salt, expected.length, {
        N,
        r,
        p,
        maxmem: SCRYPT_MAXMEM,
      })
      return derived.length === expected.length && crypto.timingSafeEqual(derived, expected)
    } catch {
      return false
    }
  }

  const legacyMatch = /^scrypt[:$]([0-9a-f]+)[:$]([0-9a-f]+)$/i.exec(trimmed)
  if (legacyMatch) {
    try {
      const saltHex = legacyMatch[1]
      const expectedHex = legacyMatch[2]
      if (saltHex.length % 2 !== 0 || expectedHex.length % 2 !== 0) return false
      const salt = Buffer.from(saltHex, 'hex')
      const expected = Buffer.from(expectedHex, 'hex')
      if (salt.length < 8 || expected.length < 16 || expected.length > 128) return false
      const derived = crypto.scryptSync(password, salt, expected.length, { maxmem: SCRYPT_MAXMEM })
      return derived.length === expected.length && crypto.timingSafeEqual(derived, expected)
    } catch {
      return false
    }
  }

  return false
}

export function hashPasswordScrypt(password) {
  if (typeof password !== 'string' || password.length === 0) {
    throw new Error('Password must be a non-empty string.')
  }
  const salt = crypto.randomBytes(16)
  const key = crypto.scryptSync(password, salt, 64, {
    N: SCRYPT_N,
    r: SCRYPT_R,
    p: SCRYPT_P,
    maxmem: SCRYPT_MAXMEM,
  })
  return `scrypt$${SCRYPT_N}$${SCRYPT_R}$${SCRYPT_P}$${salt.toString('hex')}$${key.toString('hex')}`
}

export function signSessionToken(payload, secret) {
  if (!secret || typeof secret !== 'string') {
    throw new Error('Missing session secret')
  }
  const encodedPayload = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url')
  const signature = crypto.createHmac('sha256', secret).update(encodedPayload).digest('base64url')
  return `${encodedPayload}.${signature}`
}

export function verifySessionToken(token, secret, expectedEmail = process.env.ADMIN_EMAIL) {
  if (!token || typeof token !== 'string' || !secret || typeof secret !== 'string') {
    return null
  }
  const parts = token.split('.')
  if (parts.length !== 2) return null
  const [encodedPayload, providedSig] = parts
  if (!encodedPayload || !providedSig) return null

  const expectedSig = crypto.createHmac('sha256', secret).update(encodedPayload).digest('base64url')
  const bufProvided = Buffer.from(providedSig, 'utf8')
  const bufExpected = Buffer.from(expectedSig, 'utf8')
  if (bufProvided.length !== bufExpected.length || !crypto.timingSafeEqual(bufProvided, bufExpected)) {
    return null
  }

  try {
    const payload = JSON.parse(Buffer.from(encodedPayload, 'base64url').toString('utf8'))
    if (!isPlainObject(payload)) return null
    if (typeof payload.exp !== 'number' || !Number.isFinite(payload.exp) || payload.exp <= Date.now()) {
      return null
    }
    if (payload.role !== 'admin') return null
    if (typeof payload.jti !== 'string' || payload.jti.length < 16 || payload.jti.length > 128) {
      return null
    }
    const configuredEmail = typeof expectedEmail === 'string' ? expectedEmail.trim().toLowerCase() : ''
    if (!configuredEmail || typeof payload.sub !== 'string') {
      return null
    }
    if (!sha256Equal(payload.sub.trim().toLowerCase(), configuredEmail)) {
      return null
    }
    return payload
  } catch {
    return null
  }
}

export function isAuthConfigured() {
  const hasEmail = Boolean(process.env.ADMIN_EMAIL && process.env.ADMIN_EMAIL.trim())
  const hasPasswordHash = Boolean(process.env.ADMIN_PASSWORD_HASH && process.env.ADMIN_PASSWORD_HASH.trim())
  const hasSecret = Boolean(
    typeof process.env.ADMIN_SESSION_SECRET === 'string' && process.env.ADMIN_SESSION_SECRET.trim().length >= 32,
  )
  return hasEmail && hasPasswordHash && hasSecret
}

function sweepRevokedTokens(now) {
  for (const [k, expMs] of revokedTokensStore.entries()) {
    if (expMs <= now) {
      revokedTokensStore.delete(k)
    }
  }
  while (revokedTokensStore.size >= MAX_REVOKED_TOKENS) {
    const oldestKey = revokedTokensStore.keys().next().value
    if (oldestKey === undefined) break
    revokedTokensStore.delete(oldestKey)
  }
}

export async function revokeToken(jti, expSecondsOrMs) {
  if (typeof jti !== 'string' || jti.length < 16 || jti.length > 128) return
  const now = Date.now()
  let expMs
  if (expSecondsOrMs === undefined || expSecondsOrMs === null) {
    expMs = now + 24 * 60 * 60 * 1000
  } else {
    const num = Number(expSecondsOrMs)
    if (!Number.isFinite(num) || num <= 0) return
    expMs = num < 1e12 ? num * 1000 : num
  }
  if (expMs <= now) return

  if (revokedTokensStore.has(jti)) {
    revokedTokensStore.delete(jti)
  } else if (revokedTokensStore.size >= MAX_REVOKED_TOKENS) {
    sweepRevokedTokens(now)
  }
  revokedTokensStore.set(jti, expMs)

  if (isRedisConfigured()) {
    const ttlSeconds = Math.max(1, Math.ceil((expMs - now) / 1000))
    try {
      await redisPipeline([['SET', `revoked:jti:${jti}`, '1', 'EX', String(ttlSeconds)]])
    } catch (err) {
      console.warn('[auth] Redis revokeToken fallback to memory:', err?.message || 'error')
    }
  }
}

export async function isTokenRevoked(jti) {
  if (typeof jti !== 'string' || jti.length < 16 || jti.length > 128) return true
  const now = Date.now()
  const localExp = revokedTokensStore.get(jti)
  if (localExp !== undefined) {
    if (localExp > now) return true
    revokedTokensStore.delete(jti)
  }

  if (isRedisConfigured()) {
    try {
      const results = await redisPipeline([['GET', `revoked:jti:${jti}`]])
      if (Array.isArray(results) && results[0]?.result) {
        return true
      }
    } catch (err) {
      console.warn('[auth] Redis isTokenRevoked check failed:', err?.message || 'error')
    }
  }
  return false
}

export function getClientIp(req) {
  if (process.env.TRUST_PROXY === 'true' || process.env.VERCEL === '1') {
    const realIp = req?.headers?.['x-real-ip']
    if (typeof realIp === 'string' && realIp.trim()) {
      return realIp.trim()
    }
    const forwarded = req?.headers?.['x-forwarded-for']
    if (typeof forwarded === 'string' && forwarded.trim()) {
      return forwarded.split(',')[0].trim()
    }
  }
  return req?.socket?.remoteAddress || 'unknown'
}

function sweepRateLimitMap(map, now) {
  for (const [k, entry] of map.entries()) {
    if (Array.isArray(entry)) {
      const recent = entry.filter((ts) => now - ts < RATE_WINDOW_MS)
      if (recent.length === 0) map.delete(k)
      else if (recent.length !== entry.length) map.set(k, recent)
    } else if (!entry || entry.resetAt <= now) {
      map.delete(k)
    }
  }
  while (map.size >= MAX_RATE_LIMIT_KEYS) {
    const oldestKey = map.keys().next().value
    if (oldestKey === undefined) break
    map.delete(oldestKey)
  }
}

function pruneAttempts(key, now, windowMs = RATE_WINDOW_MS) {
  const timestamps = failedAttemptsByKey.get(key) || []
  const recent = timestamps.filter((ts) => now - ts < windowMs)
  if (recent.length > 0) {
    failedAttemptsByKey.delete(key)
    failedAttemptsByKey.set(key, recent)
  } else {
    failedAttemptsByKey.delete(key)
  }
  return recent
}

export function checkRateLimit(
  ip,
  now = Date.now(),
  { max = MAX_FAILED_ATTEMPTS, windowMs = RATE_WINDOW_MS } = {},
) {
  const recent = pruneAttempts(ip, now, windowMs)
  if (recent.length >= max) {
    const oldest = recent[0]
    const retryAfterMs = Math.max(1000, windowMs - (now - oldest))
    return { blocked: true, retryAfterSeconds: Math.ceil(retryAfterMs / 1000) }
  }
  return { blocked: false, retryAfterSeconds: 0 }
}

export function recordFailedAttempt(ip, now = Date.now(), { windowMs = RATE_WINDOW_MS } = {}) {
  const recent = pruneAttempts(ip, now, windowMs)
  if (!failedAttemptsByKey.has(ip) && failedAttemptsByKey.size >= MAX_RATE_LIMIT_KEYS) {
    sweepRateLimitMap(failedAttemptsByKey, now)
  }
  recent.push(now)
  failedAttemptsByKey.set(ip, recent)
}

export function clearFailedAttempts(ip) {
  failedAttemptsByKey.delete(ip)
}

export function getRateLimitMapSize() {
  return rateLimitStore.size
}

export async function checkAndConsumeRateLimit({
  key,
  max = 5,
  windowMs = RATE_WINDOW_MS,
  now = Date.now(),
} = {}) {
  const safeKey = typeof key === 'string' && key ? key : 'default'
  const safeMax = Number.isFinite(max) && max > 0 ? Math.floor(max) : 5
  const safeWindowMs = Number.isFinite(windowMs) && windowMs > 0 ? Math.floor(windowMs) : RATE_WINDOW_MS

  if (isRedisConfigured()) {
    const rlKey = `rl:${safeKey}`
    try {
      const results = await redisPipeline([
        ['INCR', rlKey],
        ['PTTL', rlKey],
      ])
      const count = Number(results?.[0]?.result ?? 1)
      let pttl = Number(results?.[1]?.result ?? -1)
      if (!Number.isFinite(pttl) || pttl < 0) {
        await redisPipeline([['PEXPIRE', rlKey, String(safeWindowMs)]])
        pttl = safeWindowMs
      }
      const allowed = count <= safeMax
      const retryAfterSeconds = allowed ? 0 : Math.max(1, Math.ceil(pttl / 1000))
      return {
        allowed,
        retryAfterSeconds,
        remaining: Math.max(0, safeMax - count),
      }
    } catch (err) {
      console.warn('[rate-limit] Redis fallback to memory:', err?.message || 'error')
    }
  }

  const existing = rateLimitStore.get(safeKey)
  if (existing && existing.resetAt > now) {
    rateLimitStore.delete(safeKey)
    rateLimitStore.set(safeKey, existing)
    if (existing.count >= safeMax) {
      return {
        allowed: false,
        retryAfterSeconds: Math.max(1, Math.ceil((existing.resetAt - now) / 1000)),
        remaining: 0,
      }
    }
    existing.count += 1
    return {
      allowed: true,
      retryAfterSeconds: 0,
      remaining: Math.max(0, safeMax - existing.count),
    }
  }

  if (existing) {
    rateLimitStore.delete(safeKey)
  }
  if (rateLimitStore.size >= MAX_RATE_LIMIT_KEYS) {
    sweepRateLimitMap(rateLimitStore, now)
  }
  rateLimitStore.set(safeKey, { count: 1, resetAt: now + safeWindowMs })
  return {
    allowed: true,
    retryAfterSeconds: 0,
    remaining: Math.max(0, safeMax - 1),
  }
}

export async function checkLoginRateLimit(key, { max = MAX_FAILED_ATTEMPTS, windowMs = RATE_WINDOW_MS, now = Date.now() } = {}) {
  const safeKey = `loginfail:${key}`
  if (isRedisConfigured()) {
    try {
      const results = await redisPipeline([
        ['GET', safeKey],
        ['PTTL', safeKey],
      ])
      const count = Number(results?.[0]?.result ?? 0)
      const pttl = Number(results?.[1]?.result ?? -1)
      if (Number.isFinite(count) && count >= max) {
        const effectiveTtl = pttl > 0 ? pttl : windowMs
        return { blocked: true, retryAfterSeconds: Math.max(1, Math.ceil(effectiveTtl / 1000)) }
      }
      return { blocked: false, retryAfterSeconds: 0 }
    } catch (err) {
      console.warn('[rate-limit] Redis login check fallback to memory:', err?.message || 'error')
    }
  }
  return checkRateLimit(safeKey, now, { max, windowMs })
}

export async function recordLoginFailedAttempt(key, { windowMs = RATE_WINDOW_MS, now = Date.now() } = {}) {
  const safeKey = `loginfail:${key}`
  if (isRedisConfigured()) {
    try {
      const results = await redisPipeline([
        ['INCR', safeKey],
        ['PTTL', safeKey],
      ])
      const pttl = Number(results?.[1]?.result ?? -1)
      if (!Number.isFinite(pttl) || pttl < 0) {
        await redisPipeline([['PEXPIRE', safeKey, String(windowMs)]])
      }
      return
    } catch (err) {
      console.warn('[rate-limit] Redis login record fallback to memory:', err?.message || 'error')
    }
  }
  recordFailedAttempt(safeKey, now, { windowMs })
}

export async function clearLoginFailedAttempts(key) {
  const safeKey = `loginfail:${key}`
  clearFailedAttempts(safeKey)
  if (isRedisConfigured()) {
    try {
      await redisPipeline([['DEL', safeKey]])
    } catch {
      // Ignore Redis cleanup failure
    }
  }
}

function isLoopbackHost(hostname) {
  const lower = String(hostname || '').toLowerCase()
  return lower === 'localhost' || lower === '127.0.0.1' || lower === '[::1]'
}

function getAllowedOriginsSet() {
  const allowed = new Set()
  const raw = process.env.ALLOWED_ORIGINS
  if (typeof raw === 'string' && raw.trim()) {
    for (const item of raw.split(',')) {
      const trimmed = item.trim()
      if (!trimmed) continue
      try {
        allowed.add(new URL(trimmed).origin.toLowerCase())
      } catch {
        // Ignore invalid configured origin
      }
    }
  }
  return allowed
}

function isAllowedOriginOrReferer(rawHeader, req, allowedOrigins) {
  if (typeof rawHeader !== 'string' || !rawHeader.trim() || rawHeader.trim() === 'null') {
    return false
  }
  let parsed
  try {
    parsed = new URL(rawHeader.trim())
  } catch {
    return false
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return false
  }
  if (allowedOrigins.has(parsed.origin.toLowerCase())) {
    return true
  }

  const reqHostRaw = req?.headers?.host
  const forwardedHostRaw =
    process.env.VERCEL === '1' || process.env.TRUST_PROXY === 'true'
      ? req?.headers?.['x-forwarded-host']
      : undefined

  const candidateHosts = []
  if (typeof reqHostRaw === 'string' && reqHostRaw.trim()) {
    candidateHosts.push(reqHostRaw.trim().toLowerCase())
  }
  if (typeof forwardedHostRaw === 'string' && forwardedHostRaw.trim()) {
    candidateHosts.push(forwardedHostRaw.split(',')[0].trim().toLowerCase())
  }

  const parsedHost = parsed.host.toLowerCase()
  if (!candidateHosts.includes(parsedHost)) {
    return false
  }

  if (isHttpsRequest(req) && !isLoopbackHost(parsed.hostname) && parsed.protocol !== 'https:') {
    return false
  }

  return true
}

export function guardMutationRequest(req, res, { requireJson = true } = {}) {
  const secFetchSite = String(req?.headers?.['sec-fetch-site'] || '').trim().toLowerCase()
  if (secFetchSite === 'cross-site') {
    res.status(403).json({ error: 'Cross-site request blocked.' })
    return false
  }

  const allowedOrigins = getAllowedOriginsSet()
  const originHeader = req?.headers?.origin
  const refererHeader = req?.headers?.referer

  if (originHeader !== undefined) {
    if (!isAllowedOriginOrReferer(originHeader, req, allowedOrigins)) {
      res.status(403).json({ error: 'Cross-origin request blocked.' })
      return false
    }
  } else if (refererHeader !== undefined) {
    if (!isAllowedOriginOrReferer(refererHeader, req, allowedOrigins)) {
      res.status(403).json({ error: 'Cross-origin request blocked.' })
      return false
    }
  }

  if (requireJson) {
    const rawContentType = req?.headers?.['content-type']
    const mediaType = typeof rawContentType === 'string' ? rawContentType.split(';')[0].trim().toLowerCase() : ''
    if (mediaType !== 'application/json') {
      res.status(415).json({ error: 'Unsupported media type. Expected application/json.' })
      return false
    }
  }

  return true
}

function createBodyError(status, message) {
  const err = new Error(message)
  err.status = status
  err.statusCode = status
  return err
}

export function sendBodyParseError(res, err) {
  const status = err?.status === 413 || err?.statusCode === 413 ? 413 : 400
  if (status === 413) {
    res.setHeader?.('Connection', 'close')
    res.once?.('finish', () => {
      res.req?.destroy?.()
    })
  }
  return res.status(status).json({
    error: status === 413 ? 'Payload too large.' : 'Invalid JSON payload.',
  })
}

export async function readJsonBody(req, { maxBytes = 32768 } = {}) {
  const clRaw = req?.headers?.['content-length']
  if (clRaw !== undefined) {
    const cl = Number(clRaw)
    if (Number.isFinite(cl) && cl > maxBytes) {
      throw createBodyError(413, 'Payload too large.')
    }
  }

  if (req?.body !== undefined) {
    if (typeof req.body === 'string') {
      if (Buffer.byteLength(req.body, 'utf8') > maxBytes) {
        throw createBodyError(413, 'Payload too large.')
      }
      if (!req.body.trim()) {
        throw createBodyError(400, 'Empty JSON payload.')
      }
      let parsed
      try {
        parsed = JSON.parse(req.body)
      } catch {
        throw createBodyError(400, 'Malformed JSON payload.')
      }
      if (!isPlainObject(parsed)) {
        throw createBodyError(400, 'JSON body must be an object.')
      }
      return parsed
    }

    if (Buffer.isBuffer(req.body)) {
      if (req.body.byteLength > maxBytes) {
        throw createBodyError(413, 'Payload too large.')
      }
      const raw = req.body.toString('utf8').trim()
      if (!raw) {
        throw createBodyError(400, 'Empty JSON payload.')
      }
      let parsed
      try {
        parsed = JSON.parse(raw)
      } catch {
        throw createBodyError(400, 'Malformed JSON payload.')
      }
      if (!isPlainObject(parsed)) {
        throw createBodyError(400, 'JSON body must be an object.')
      }
      return parsed
    }

    let serialized
    try {
      serialized = JSON.stringify(req.body)
    } catch {
      throw createBodyError(400, 'Invalid JSON payload.')
    }
    if (typeof serialized !== 'string') {
      throw createBodyError(400, 'Invalid JSON payload.')
    }
    if (Buffer.byteLength(serialized, 'utf8') > maxBytes) {
      throw createBodyError(413, 'Payload too large.')
    }
    if (!isPlainObject(req.body)) {
      throw createBodyError(400, 'JSON body must be an object.')
    }
    return req.body
  }

  if (typeof req?.on !== 'function') {
    throw createBodyError(400, 'Invalid request body.')
  }

  return new Promise((resolve, reject) => {
    const chunks = []
    let totalBytes = 0
    let settled = false
    const isTcpStream = typeof req?.socket?.destroy === 'function'

    const cleanup = () => {
      if (typeof req.off === 'function') {
        req.off('data', onData)
        req.off('end', onEnd)
        req.off('error', onError)
      } else if (typeof req.removeListener === 'function') {
        req.removeListener('data', onData)
        req.removeListener('end', onEnd)
        req.removeListener('error', onError)
      }
    }

    const fail = (status, message) => {
      if (settled) return
      settled = true
      cleanup()
      chunks.length = 0
      reject(createBodyError(status, message))
    }

    const onData = (chunk) => {
      if (settled) return
      const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk), 'utf8')
      totalBytes += buf.byteLength
      if (totalBytes > maxBytes) {
        fail(413, 'Payload too large.')
        if (typeof req.pause === 'function') {
          req.pause()
        }
        if (!isTcpStream && typeof req.destroy === 'function') {
          req.destroy()
        }
        return
      }
      chunks.push(buf)
    }

    const onEnd = () => {
      if (settled) return
      const raw = Buffer.concat(chunks).toString('utf8').trim()
      chunks.length = 0
      if (!raw) {
        fail(400, 'Empty JSON payload.')
        return
      }
      let parsed
      try {
        parsed = JSON.parse(raw)
      } catch {
        fail(400, 'Malformed JSON payload.')
        return
      }
      if (!isPlainObject(parsed)) {
        fail(400, 'JSON body must be an object.')
        return
      }
      settled = true
      cleanup()
      resolve(parsed)
    }

    const onError = () => {
      fail(400, 'Failed to read request body.')
    }

    req.on('data', onData)
    req.on('end', onEnd)
    req.on('error', onError)
  })
}

export async function requireAdmin(req) {
  if (!isAuthConfigured()) {
    return { ok: false, status: 503, error: 'Service temporarily unavailable.' }
  }
  const cookies = parseCookies(req)
  const token = cookies[getCookieName()]
  const payload = verifySessionToken(
    token,
    process.env.ADMIN_SESSION_SECRET,
    process.env.ADMIN_EMAIL,
  )
  if (!payload) {
    return { ok: false, status: 401, error: 'Unauthorized. Please sign in as admin.' }
  }
  if (await isTokenRevoked(payload.jti)) {
    return { ok: false, status: 401, error: 'Unauthorized. Please sign in as admin.' }
  }
  return { ok: true, payload }
}

export async function verifyCaptchaIfConfigured(token, ip) {
  const secret = process.env.TURNSTILE_SECRET_KEY?.trim()
  if (!secret) {
    return { ok: true, skipped: true }
  }
  if (typeof token !== 'string' || !token.trim() || token.length > 4096) {
    return { ok: false, skipped: false, error: 'Bot verification required.' }
  }

  try {
    const form = new URLSearchParams({
      secret,
      response: token.trim(),
    })
    if (typeof ip === 'string' && ip && ip !== 'unknown') {
      form.set('remoteip', ip)
    }
    const res = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: form.toString(),
      signal: AbortSignal.timeout(5000),
    })
    if (!res.ok) {
      return { ok: false, skipped: false, error: 'Bot verification failed.' }
    }
    const data = await res.json()
    return { ok: Boolean(data?.success), skipped: false }
  } catch {
    return { ok: false, skipped: false, error: 'Bot verification unavailable.' }
  }
}

const REDACTED_LOG_KEYS = new Set([
  'password',
  'passwordhash',
  'token',
  'cookie',
  'cookies',
  'secret',
  'email',
  'authorization',
  'headers',
  'body',
  'notes',
  'adminnotes',
  'message',
  'phone',
  'address',
])

export function logSecurityEvent(event, details = {}) {
  const safe = {
    ts: new Date().toISOString(),
    event: String(event || 'security.event'),
    requestId: crypto.randomUUID(),
  }

  if (details && typeof details === 'object') {
    if (typeof details.ip === 'string' && details.ip) {
      safe.ipHash = hashIdentifier(details.ip)
    }
    for (const [k, v] of Object.entries(details)) {
      if (k === 'ip') continue
      if (REDACTED_LOG_KEYS.has(k.toLowerCase())) continue
      if (typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean') {
        safe[k] = v
      }
    }
  }

  console.info(JSON.stringify(safe))
}

export const auditLog = logSecurityEvent
