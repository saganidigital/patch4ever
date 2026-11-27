import {
  checkAndConsumeRateLimit,
  getClientIp,
  guardMutationRequest,
  logSecurityEvent,
  readJsonBody,
  requireAdmin,
  sendBodyParseError,
  setNoStoreHeaders,
  verifyCaptchaIfConfigured,
} from './_lib/auth.js'
import {
  VALID_ORDER_STATUSES,
  fetchActiveCatalog,
  isSupabaseConfigured,
  mapRowToOrder,
  parseContentRangeTotal,
  supabaseFetch,
  validateAndBuildOrderRow,
} from './_lib/supabase.js'

export const config = {
  api: {
    bodyParser: {
      sizeLimit: '32kb',
    },
  },
}

const ORDER_ID_RE = /^P4E-\d{1,12}$/
const ORDERS_RATE_LIMIT_MAX = 5
const ORDERS_RATE_LIMIT_WINDOW_MS = 15 * 60 * 1000

function getSearchParams(req) {
  try {
    return new URL(req.url || '/', 'http://localhost').searchParams
  } catch {
    return new URLSearchParams()
  }
}

function getQueryParam(req, name) {
  if (req?.query && req.query[name] !== undefined) {
    return String(req.query[name])
  }
  return getSearchParams(req).get(name)
}

function parsePagination(req) {
  const rawLimit = getQueryParam(req, 'limit')
  const rawOffset = getQueryParam(req, 'offset')

  let limit = 50
  if (rawLimit !== null && rawLimit !== '') {
    if (!/^\d+$/.test(rawLimit)) {
      return { ok: false, error: 'Invalid limit parameter.' }
    }
    const parsedLimit = Number(rawLimit)
    if (!Number.isSafeInteger(parsedLimit) || parsedLimit < 1) {
      return { ok: false, error: 'Invalid limit parameter.' }
    }
    limit = Math.min(200, parsedLimit)
  }

  let offset = 0
  if (rawOffset !== null && rawOffset !== '') {
    if (!/^\d+$/.test(rawOffset)) {
      return { ok: false, error: 'Invalid offset parameter.' }
    }
    const parsedOffset = Number(rawOffset)
    if (!Number.isSafeInteger(parsedOffset) || parsedOffset < 0) {
      return { ok: false, error: 'Invalid offset parameter.' }
    }
    offset = parsedOffset
  }

  return { ok: true, limit, offset }
}

export default async function handler(req, res) {
  setNoStoreHeaders(res)

  const allowedMethods = ['GET', 'POST', 'PATCH', 'DELETE']
  if (!allowedMethods.includes(req.method)) {
    res.setHeader('Allow', 'GET, POST, PATCH, DELETE')
    return res.status(405).json({ error: 'Method not allowed.' })
  }

  // PUBLIC: Create a new customer order or free quote
  if (req.method === 'POST') {
    if (!guardMutationRequest(req, res, { requireJson: true })) return

    let body
    try {
      body = await readJsonBody(req, { maxBytes: 32768 })
    } catch (err) {
      return sendBodyParseError(res, err)
    }

    const ip = getClientIp(req)
    const rl = await checkAndConsumeRateLimit({
      key: `orders:${ip}`,
      max: ORDERS_RATE_LIMIT_MAX,
      windowMs: ORDERS_RATE_LIMIT_WINDOW_MS,
    })
    if (!rl.allowed) {
      res.setHeader('Retry-After', String(rl.retryAfterSeconds))
      logSecurityEvent('orders.rate_limited', { ip })
      return res.status(429).json({
        error: 'Too many order submissions. Please wait a few minutes before trying again.',
      })
    }

    const captcha = await verifyCaptchaIfConfigured(body?.turnstileToken ?? body?.captchaToken, ip)
    if (!captcha.ok) {
      logSecurityEvent('orders.captcha_failed', { ip })
      return res.status(400).json({ error: 'Bot verification failed.' })
    }

    const catalog = await fetchActiveCatalog()
    const built = validateAndBuildOrderRow(body, catalog)
    if (!built.ok) {
      return res.status(400).json({ error: built.error })
    }

    if (!isSupabaseConfigured()) {
      console.error('[orders] Supabase environment variables are missing')
      return res.status(503).json({ error: 'Service temporarily unavailable.' })
    }

    try {
      const inserted = await supabaseFetch('orders', {
        method: 'POST',
        body: built.row,
        prefer: 'return=representation',
      })
      const created = Array.isArray(inserted) ? mapRowToOrder(inserted[0]) : mapRowToOrder(inserted)
      logSecurityEvent('orders.create', {
        ip,
        orderId: created?.id || '',
        patchType: built.row.patch_type,
        qty: built.row.qty,
      })
      return res.status(201).json({ order: created })
    } catch (err) {
      console.error('[orders] Create failed:', err?.message || 'error')
      return res.status(500).json({ error: 'An internal error occurred.' })
    }
  }

  // ADMIN-ONLY: GET, PATCH, DELETE
  const auth = await requireAdmin(req)
  if (!auth.ok) {
    return res.status(auth.status).json({ error: auth.error })
  }

  if (req.method === 'GET') {
    const pagination = parsePagination(req)
    if (!pagination.ok) {
      return res.status(400).json({ error: pagination.error })
    }

    if (!isSupabaseConfigured()) {
      console.error('[orders] Supabase environment variables are missing')
      return res.status(503).json({ error: 'Service temporarily unavailable.' })
    }

    try {
      const { limit, offset } = pagination
      const { data: rows, contentRange } = await supabaseFetch('orders', {
        method: 'GET',
        query: `select=*&order=created_at.desc&limit=${limit}&offset=${offset}`,
        prefer: 'count=exact',
        returnMeta: true,
      })
      const orders = Array.isArray(rows) ? rows.map(mapRowToOrder) : []
      const total = parseContentRangeTotal(contentRange, orders.length)
      return res.status(200).json({ orders, total, limit, offset })
    } catch (err) {
      console.error('[orders] Load failed:', err?.message || 'error')
      return res.status(500).json({ error: 'An internal error occurred.' })
    }
  }

  if (req.method === 'PATCH') {
    if (!guardMutationRequest(req, res, { requireJson: true })) return

    const id = getQueryParam(req, 'id') || ''
    if (!ORDER_ID_RE.test(id)) {
      return res.status(400).json({ error: 'Invalid or missing order id.' })
    }

    let body
    try {
      body = await readJsonBody(req, { maxBytes: 32768 })
    } catch (err) {
      return sendBodyParseError(res, err)
    }

    const patch = {}
    if (body?.status !== undefined) {
      if (typeof body.status !== 'string' || !VALID_ORDER_STATUSES.includes(body.status)) {
        return res.status(400).json({ error: 'Invalid order status.' })
      }
      patch.status = body.status
    }
    if (body?.adminNotes !== undefined) {
      if (typeof body.adminNotes !== 'string' || body.adminNotes.includes('\0')) {
        return res.status(400).json({ error: 'Invalid admin notes.' })
      }
      const trimmedNotes = body.adminNotes.trim()
      if (trimmedNotes.length > 2000) {
        return res.status(400).json({ error: 'Admin notes cannot exceed 2000 characters.' })
      }
      patch.admin_notes = trimmedNotes
    }
    if (Object.keys(patch).length === 0) {
      return res.status(400).json({ error: 'No valid fields provided for update.' })
    }

    if (!isSupabaseConfigured()) {
      console.error('[orders] Supabase environment variables are missing')
      return res.status(503).json({ error: 'Service temporarily unavailable.' })
    }

    try {
      const updated = await supabaseFetch('orders', {
        method: 'PATCH',
        query: `id=eq.${encodeURIComponent(id)}`,
        body: patch,
        prefer: 'return=representation',
      })
      if (!Array.isArray(updated) || updated.length === 0) {
        return res.status(404).json({ error: 'Order not found.' })
      }
      const order = mapRowToOrder(updated[0])
      logSecurityEvent('orders.update', { ip: getClientIp(req), orderId: id })
      return res.status(200).json({ order })
    } catch (err) {
      console.error('[orders] Update failed:', err?.message || 'error')
      return res.status(500).json({ error: 'An internal error occurred.' })
    }
  }

  if (req.method === 'DELETE') {
    if (!guardMutationRequest(req, res, { requireJson: false })) return

    const id = getQueryParam(req, 'id') || ''
    if (!ORDER_ID_RE.test(id)) {
      return res.status(400).json({ error: 'Invalid or missing order id.' })
    }

    if (!isSupabaseConfigured()) {
      console.error('[orders] Supabase environment variables are missing')
      return res.status(503).json({ error: 'Service temporarily unavailable.' })
    }

    try {
      const deleted = await supabaseFetch('orders', {
        method: 'DELETE',
        query: `id=eq.${encodeURIComponent(id)}`,
        prefer: 'return=representation',
      })
      if (!Array.isArray(deleted) || deleted.length === 0) {
        return res.status(404).json({ error: 'Order not found.' })
      }
      logSecurityEvent('orders.delete', { ip: getClientIp(req), orderId: id })
      return res.status(200).json({ deleted: id })
    } catch (err) {
      console.error('[orders] Delete failed:', err?.message || 'error')
      return res.status(500).json({ error: 'An internal error occurred.' })
    }
  }
}
