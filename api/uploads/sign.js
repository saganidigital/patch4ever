import crypto from 'node:crypto'
import { MAX_ARTWORK_BYTES, validateArtworkMagicBytes } from '../../shared/validation.js'
import {
  checkAndConsumeRateLimit,
  getClientIp,
  guardMutationRequest,
  logSecurityEvent,
  readJsonBody,
  sendBodyParseError,
  setNoStoreHeaders,
  verifyCaptchaIfConfigured,
} from '../_lib/auth.js'
import { isSupabaseConfigured } from '../_lib/supabase.js'

export const config = {
  api: {
    bodyParser: {
      sizeLimit: '32kb',
    },
  },
}

const UPLOADS_RATE_LIMIT_MAX = 10
const UPLOADS_RATE_LIMIT_WINDOW_MS = 15 * 60 * 1000
const BASE64_RE = /^[A-Za-z0-9+/]*={0,2}$/
const GIF_ACTIVE_MARKUP_MARKERS = [
  '<script',
  '<svg',
  '<?php',
  '<html',
  '<!doctype',
  '<iframe',
  'javascript:',
  'onload=',
  'onerror=',
]

function hasGifActiveMarkup(buf) {
  const lower = buf.toString('latin1').toLowerCase()
  return GIF_ACTIVE_MARKUP_MARKERS.some((marker) => lower.includes(marker))
}

function parseBase64Header(raw) {
  if (typeof raw !== 'string') return null
  const compact = raw.replace(/\s+/g, '')
  if (!compact || compact.length > 8192 || compact.length % 4 !== 0 || !BASE64_RE.test(compact)) {
    return null
  }
  const buf = Buffer.from(compact, 'base64')
  if (buf.byteLength === 0 || buf.byteLength > 4096) {
    return null
  }
  return buf
}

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
    key: `uploads:${ip}`,
    max: UPLOADS_RATE_LIMIT_MAX,
    windowMs: UPLOADS_RATE_LIMIT_WINDOW_MS,
  })
  if (!rl.allowed) {
    res.setHeader('Retry-After', String(rl.retryAfterSeconds))
    logSecurityEvent('uploads.rate_limited', { ip })
    return res.status(429).json({
      error: 'Too many upload requests. Please try again shortly.',
    })
  }

  const captcha = await verifyCaptchaIfConfigured(body?.turnstileToken ?? body?.captchaToken, ip)
  if (!captcha.ok) {
    logSecurityEvent('uploads.captcha_failed', { ip })
    return res.status(400).json({ error: 'Bot verification failed.' })
  }

  const filename = typeof body?.filename === 'string' ? body.filename.trim() : ''
  if (!filename || filename.length > 180 || filename.includes('\0')) {
    return res.status(400).json({ error: 'Invalid artwork filename.' })
  }

  if (body?.sizeBytes !== undefined) {
    if (
      typeof body.sizeBytes !== 'number' ||
      !Number.isInteger(body.sizeBytes) ||
      body.sizeBytes < 1 ||
      body.sizeBytes > MAX_ARTWORK_BYTES
    ) {
      return res.status(400).json({ error: 'Artwork file size must be between 1 byte and 10 MB.' })
    }
  }

  const rawHeaderB64 = body?.headerBytesBase64 ?? body?.headerBase64
  const headerBytes = parseBase64Header(rawHeaderB64)
  if (!headerBytes) {
    return res.status(400).json({ error: 'Valid artwork header bytes are required.' })
  }

  const magic = validateArtworkMagicBytes(headerBytes, filename)
  if (!magic.ok) {
    return res.status(400).json({ error: magic.error })
  }

  if (magic.mime === 'image/gif' && hasGifActiveMarkup(headerBytes)) {
    return res.status(400).json({ error: 'Executable, SVG, or HTML content is not allowed.' })
  }

  if (!isSupabaseConfigured()) {
    console.error('[uploads] Supabase environment variables are missing')
    return res.status(503).json({ error: 'Service temporarily unavailable.' })
  }

  const baseUrl = process.env.SUPABASE_URL.trim().replace(/\/+$/, '')
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY.trim()
  const bucket = (process.env.SUPABASE_ARTWORK_BUCKET || 'order-artwork').trim() || 'order-artwork'
  const datePrefix = new Date().toISOString().slice(0, 10)
  const artworkKey = `uploads/${datePrefix}/${crypto.randomUUID()}${magic.ext}`

  try {
    const signRes = await fetch(
      `${baseUrl}/storage/v1/object/upload/sign/${encodeURIComponent(bucket)}/${artworkKey}`,
      {
        method: 'POST',
        headers: {
          apikey: serviceKey,
          Authorization: `Bearer ${serviceKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ upsert: false }),
      },
    )

    const text = await signRes.text()
    let data = null
    if (text) {
      try {
        data = JSON.parse(text)
      } catch {
        data = null
      }
    }

    if (!signRes.ok || !data || typeof data !== 'object') {
      console.error('[uploads] Signed URL request failed with status', signRes.status)
      return res.status(500).json({ error: 'An internal error occurred.' })
    }

    const rawUrl = data.url || data.signedURL || data.signedUrl
    if (typeof rawUrl !== 'string' || !rawUrl) {
      console.error('[uploads] Storage sign response missing URL')
      return res.status(500).json({ error: 'An internal error occurred.' })
    }

    let uploadUrl = rawUrl
    if (rawUrl.startsWith('/object/')) {
      uploadUrl = `${baseUrl}/storage/v1${rawUrl}`
    } else if (rawUrl.startsWith('/')) {
      uploadUrl = `${baseUrl}${rawUrl}`
    }

    logSecurityEvent('uploads.sign', { ip, mime: magic.mime })
    return res.status(200).json({
      uploadUrl,
      artworkKey,
      method: 'PUT',
      mime: magic.mime,
      maxBytes: MAX_ARTWORK_BYTES,
    })
  } catch (err) {
    console.error('[uploads] Signed URL error:', err?.message || 'error')
    return res.status(500).json({ error: 'An internal error occurred.' })
  }
}
