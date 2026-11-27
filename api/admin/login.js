import crypto from 'node:crypto'
import {
  buildCookieHeader,
  checkLoginRateLimit,
  clearLoginFailedAttempts,
  getClientIp,
  getCookieName,
  guardMutationRequest,
  isAuthConfigured,
  isHttpsRequest,
  logSecurityEvent,
  readJsonBody,
  recordLoginFailedAttempt,
  sendBodyParseError,
  setNoStoreHeaders,
  sha256Equal,
  signSessionToken,
  verifyCaptchaIfConfigured,
  verifyPassword,
} from '../_lib/auth.js'

export const config = {
  api: {
    bodyParser: {
      sizeLimit: '32kb',
    },
  },
}

const SESSION_SHORT_MS = 2 * 60 * 60 * 1000
const SESSION_REMEMBER_MS = 24 * 60 * 60 * 1000
const LOGIN_IP_MAX_ATTEMPTS = 5
const LOGIN_EMAIL_MAX_ATTEMPTS = 10

function hashEmailKey(email) {
  return crypto.createHash('sha256').update(email, 'utf8').digest('hex').slice(0, 24)
}

export default async function handler(req, res) {
  setNoStoreHeaders(res)

  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST')
    return res.status(405).json({ error: 'Method not allowed.' })
  }

  if (!guardMutationRequest(req, res, { requireJson: true })) return

  if (!isAuthConfigured()) {
    return res.status(503).json({ error: 'Service temporarily unavailable.' })
  }

  const ip = getClientIp(req)
  const ipKey = `ip:${ip}`
  const ipLimit = await checkLoginRateLimit(ipKey, { max: LOGIN_IP_MAX_ATTEMPTS })
  if (ipLimit.blocked) {
    res.setHeader('Retry-After', String(ipLimit.retryAfterSeconds))
    logSecurityEvent('admin.login.rate_limited', { ip, scope: 'ip' })
    return res.status(429).json({
      error: `Too many failed login attempts. Please try again in ${Math.ceil(ipLimit.retryAfterSeconds / 60)} minute(s).`,
    })
  }

  let body
  try {
    body = await readJsonBody(req, { maxBytes: 32768 })
  } catch (err) {
    return sendBodyParseError(res, err)
  }

  const email = typeof body?.email === 'string' ? body.email.trim().toLowerCase() : ''
  const password = typeof body?.password === 'string' ? body.password : ''
  const rememberMe = Boolean(body?.rememberMe)
  const captchaToken = body?.turnstileToken ?? body?.captchaToken
  const emailKey = email && email.length <= 256 ? `email:${hashEmailKey(email)}` : ''

  if (emailKey) {
    const emailLimit = await checkLoginRateLimit(emailKey, { max: LOGIN_EMAIL_MAX_ATTEMPTS })
    if (emailLimit.blocked) {
      res.setHeader('Retry-After', String(emailLimit.retryAfterSeconds))
      logSecurityEvent('admin.login.rate_limited', { ip, scope: 'email' })
      return res.status(429).json({
        error: `Too many failed login attempts. Please try again in ${Math.ceil(emailLimit.retryAfterSeconds / 60)} minute(s).`,
      })
    }
  }

  const captcha = await verifyCaptchaIfConfigured(captchaToken, ip)
  if (!captcha.ok) {
    logSecurityEvent('admin.login.captcha_failed', { ip })
    return res.status(400).json({ error: 'Bot verification failed.' })
  }

  if (!email || !password || email.length > 256 || password.length > 256) {
    await recordLoginFailedAttempt(ipKey)
    if (emailKey) await recordLoginFailedAttempt(emailKey)
    logSecurityEvent('admin.login.failure', { ip, reason: 'invalid_input' })
    return res.status(400).json({ error: 'Valid email and password are required.' })
  }

  const configuredEmail = process.env.ADMIN_EMAIL.trim().toLowerCase()
  const emailMatch = sha256Equal(email, configuredEmail)
  const passwordMatch = verifyPassword(password, '', process.env.ADMIN_PASSWORD_HASH)

  if (!emailMatch || !passwordMatch) {
    await recordLoginFailedAttempt(ipKey)
    if (emailKey) await recordLoginFailedAttempt(emailKey)
    logSecurityEvent('admin.login.failure', { ip, reason: 'bad_credentials' })
    await new Promise((r) => setTimeout(r, 300))
    return res.status(401).json({ error: 'Invalid email or password.' })
  }

  await clearLoginFailedAttempts(ipKey)
  if (emailKey) await clearLoginFailedAttempts(emailKey)

  const ttlMs = rememberMe ? SESSION_REMEMBER_MS : SESSION_SHORT_MS
  const now = Date.now()
  const jti = crypto.randomUUID()
  const token = signSessionToken(
    {
      sub: process.env.ADMIN_EMAIL.trim(),
      role: 'admin',
      jti,
      iat: now,
      exp: now + ttlMs,
    },
    process.env.ADMIN_SESSION_SECRET,
  )

  const cookie = buildCookieHeader(getCookieName(), token, {
    maxAge: Math.floor(ttlMs / 1000),
    httpOnly: true,
    secure: isHttpsRequest(req),
    sameSite: 'Strict',
    path: '/',
  })

  res.setHeader('Set-Cookie', cookie)
  logSecurityEvent('admin.login.success', { ip, jti, rememberMe })
  return res.status(200).json({
    authenticated: true,
    email: process.env.ADMIN_EMAIL.trim(),
  })
}
