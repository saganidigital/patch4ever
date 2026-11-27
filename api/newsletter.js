import { isValidEmail } from '../shared/validation.js'
import {
  checkAndConsumeRateLimit,
  getClientIp,
  guardMutationRequest,
  logSecurityEvent,
  readJsonBody,
  sendBodyParseError,
  setNoStoreHeaders,
  verifyCaptchaIfConfigured,
} from './_lib/auth.js'
import { isSupabaseConfigured, supabaseFetch } from './_lib/supabase.js'

export const config = {
  api: {
    bodyParser: {
      sizeLimit: '32kb',
    },
  },
}

const NEWSLETTER_RATE_LIMIT_MAX = 5
const NEWSLETTER_RATE_LIMIT_WINDOW_MS = 15 * 60 * 1000

export default async function handler(req, res) {
  setNoStoreHeaders(res)

  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST')
    return res.status(405).json({ error: 'Method not allowed.' })
  }

  if (!guardMutationRequest(req, res, { requireJson: true })) return

  let body
  try {
    body = await readJsonBody(req, { maxBytes: 32768 })
  } catch (err) {
    return sendBodyParseError(res, err)
  }

  const ip = getClientIp(req)
  const rl = await checkAndConsumeRateLimit({
    key: `newsletter:${ip}`,
    max: NEWSLETTER_RATE_LIMIT_MAX,
    windowMs: NEWSLETTER_RATE_LIMIT_WINDOW_MS,
  })
  if (!rl.allowed) {
    res.setHeader('Retry-After', String(rl.retryAfterSeconds))
    logSecurityEvent('newsletter.rate_limited', { ip })
    return res.status(429).json({
      error: 'Too many subscription requests. Please try again shortly.',
    })
  }

  const captcha = await verifyCaptchaIfConfigured(body?.turnstileToken ?? body?.captchaToken, ip)
  if (!captcha.ok) {
    logSecurityEvent('newsletter.captcha_failed', { ip })
    return res.status(400).json({ error: 'Bot verification failed.' })
  }

  const email = typeof body?.email === 'string' ? body.email.trim().toLowerCase() : ''
  if (!isValidEmail(email)) {
    return res.status(400).json({ error: 'Please provide a valid email address.' })
  }

  if (!isSupabaseConfigured()) {
    console.error('[newsletter] Supabase environment variables are missing')
    return res.status(503).json({ error: 'Service temporarily unavailable.' })
  }

  try {
    await supabaseFetch('newsletter_subscribers', {
      method: 'POST',
      body: { email },
      prefer: 'resolution=ignore-duplicates',
    })
    logSecurityEvent('newsletter.subscribe', { ip })
    return res.status(201).json({ subscribed: true })
  } catch (err) {
    console.error('[newsletter] Subscription failed:', err?.message || 'error')
    return res.status(500).json({ error: 'An internal error occurred.' })
  }
}
