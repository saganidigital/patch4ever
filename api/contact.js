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

const CONTACT_RATE_LIMIT_MAX = 5
const CONTACT_RATE_LIMIT_WINDOW_MS = 15 * 60 * 1000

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
    key: `contact:${ip}`,
    max: CONTACT_RATE_LIMIT_MAX,
    windowMs: CONTACT_RATE_LIMIT_WINDOW_MS,
  })
  if (!rl.allowed) {
    res.setHeader('Retry-After', String(rl.retryAfterSeconds))
    logSecurityEvent('contact.rate_limited', { ip })
    return res.status(429).json({
      error: 'Too many contact submissions. Please wait a few minutes before trying again.',
    })
  }

  const captcha = await verifyCaptchaIfConfigured(body?.turnstileToken ?? body?.captchaToken, ip)
  if (!captcha.ok) {
    logSecurityEvent('contact.captcha_failed', { ip })
    return res.status(400).json({ error: 'Bot verification failed.' })
  }

  if (typeof body?.name !== 'string' || body.name.includes('\0')) {
    return res.status(400).json({ error: 'Name must be between 1 and 100 characters.' })
  }
  const name = body.name.trim()
  if (name.length < 1 || name.length > 100) {
    return res.status(400).json({ error: 'Name must be between 1 and 100 characters.' })
  }

  const email = typeof body?.email === 'string' ? body.email.trim().toLowerCase() : ''
  if (!isValidEmail(email)) {
    return res.status(400).json({ error: 'Please provide a valid email address.' })
  }

  let subject = ''
  if (body?.subject !== undefined && body?.subject !== null) {
    if (typeof body.subject !== 'string' || body.subject.includes('\0')) {
      return res.status(400).json({ error: 'Invalid subject.' })
    }
    subject = body.subject.trim()
    if (subject.length > 150) {
      return res.status(400).json({ error: 'Subject cannot exceed 150 characters.' })
    }
  }

  if (typeof body?.message !== 'string' || body.message.includes('\0')) {
    return res.status(400).json({ error: 'Message must be between 10 and 2000 characters.' })
  }
  const message = body.message.trim()
  if (message.length < 10 || message.length > 2000) {
    return res.status(400).json({ error: 'Message must be between 10 and 2000 characters.' })
  }

  if (isSupabaseConfigured()) {
    try {
      await supabaseFetch('contact_messages', {
        method: 'POST',
        body: { name, email, subject, message },
      })
    } catch (err) {
      const code = err?.details?.code
      if (err?.status === 404 || code === 'PGRST205') {
        console.warn('[contact] contact_messages table not provisioned; continuing with audit log')
      } else {
        console.error('[contact] Persist failed:', err?.message || 'error')
        return res.status(500).json({ error: 'An internal error occurred.' })
      }
    }
  }

  logSecurityEvent('contact.submit', { ip })
  return res.status(200).json({
    ok: true,
    message: 'Thank you for contacting Patch4Ever. Our team will respond within 1 business day.',
  })
}
