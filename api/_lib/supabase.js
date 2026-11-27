// Server-side Supabase PostgREST helper (uses native fetch, zero extra dependencies)
import { DEFAULT_CATALOG_CONFIG, calculateOrderPricing } from '../../shared/pricing.js'
import { isValidEmail, validateCatalogConfig } from '../../shared/validation.js'

export const VALID_ORDER_STATUSES = [
  'proof-pending',
  'proof-sent',
  'approved',
  'in-production',
  'shipped',
  'completed',
  'cancelled',
]

const ALLOWED_ORDER_SOURCES = ['Order Page', 'Free Quote']
const ARTWORK_KEY_RE = /^[a-zA-Z0-9][a-zA-Z0-9/_.-]{0,249}$/

export function isSupabaseConfigured() {
  const url = process.env.SUPABASE_URL?.trim()
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim()
  return Boolean(url && key && /^https?:\/\//i.test(url))
}

export async function supabaseFetch(
  tablePath,
  { method = 'GET', body, query = '', prefer, returnMeta = false } = {},
) {
  const baseUrl = process.env.SUPABASE_URL.trim().replace(/\/+$/, '')
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY.trim()
  const qs = query ? (query.startsWith('?') ? query : `?${query}`) : ''
  const url = `${baseUrl}/rest/v1/${tablePath}${qs}`

  const headers = {
    apikey: serviceKey,
    Authorization: `Bearer ${serviceKey}`,
    Accept: 'application/json',
  }
  if (body !== undefined) {
    headers['Content-Type'] = 'application/json'
  }
  if (prefer) {
    headers.Prefer = prefer
  }

  const res = await fetch(url, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  })

  const text = await res.text()
  let data = null
  if (text) {
    try {
      data = JSON.parse(text)
    } catch {
      data = text
    }
  }

  if (!res.ok) {
    const err = new Error(
      (data && typeof data === 'object' && (data.message || data.error_description || data.hint)) ||
        `Supabase request failed (${res.status})`,
    )
    err.status = res.status
    err.details = data
    throw err
  }

  if (returnMeta) {
    return {
      data,
      status: res.status,
      headers: res.headers,
      contentRange: res.headers.get('content-range') || '',
    }
  }

  return data
}

export function parseContentRangeTotal(contentRange, fallbackLength = 0) {
  if (typeof contentRange !== 'string' || !contentRange.trim()) {
    return fallbackLength
  }
  const match = /\/(\d+|\*)$/.exec(contentRange.trim())
  if (!match) return fallbackLength
  if (match[1] === '*') return fallbackLength
  const total = Number(match[1])
  return Number.isFinite(total) && total >= 0 ? total : fallbackLength
}

export async function fetchActiveCatalog() {
  if (!isSupabaseConfigured()) {
    return DEFAULT_CATALOG_CONFIG
  }
  try {
    const rows = await supabaseFetch('catalog_config', {
      method: 'GET',
      query: 'select=config&id=eq.default&limit=1',
    })
    const stored = Array.isArray(rows) && rows[0]?.config ? rows[0].config : null
    if (!stored) return DEFAULT_CATALOG_CONFIG
    const validated = validateCatalogConfig(stored)
    if (!validated.ok) {
      console.warn('[catalog] Invalid stored catalog_config; falling back to defaults')
      return DEFAULT_CATALOG_CONFIG
    }
    return validated.config
  } catch (err) {
    console.warn('[catalog] Failed to load catalog_config; falling back to defaults:', err?.message || 'error')
    return DEFAULT_CATALOG_CONFIG
  }
}

function validateOptionalText(value, fieldLabel, maxLen) {
  if (value === undefined || value === null) {
    return { ok: true, value: '' }
  }
  if (typeof value !== 'string') {
    return { ok: false, error: `${fieldLabel} must be a string.` }
  }
  if (value.includes('\0')) {
    return { ok: false, error: `${fieldLabel} contains invalid characters.` }
  }
  const trimmed = value.trim()
  if (trimmed.length > maxLen) {
    return { ok: false, error: `${fieldLabel} cannot exceed ${maxLen} characters.` }
  }
  return { ok: true, value: trimmed }
}

export function validateAndBuildOrderRow(body, catalog = DEFAULT_CATALOG_CONFIG) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return { ok: false, error: 'Invalid order payload.' }
  }

  if (typeof body.customerName !== 'string' || body.customerName.includes('\0')) {
    return { ok: false, error: 'Customer name is required.' }
  }
  const customerName = body.customerName.trim()
  if (customerName.length < 1 || customerName.length > 100) {
    return { ok: false, error: 'Customer name must be between 1 and 100 characters.' }
  }

  if (typeof body.email !== 'string') {
    return { ok: false, error: 'Valid email address is required.' }
  }
  const email = body.email.trim().toLowerCase()
  if (!isValidEmail(email)) {
    return { ok: false, error: 'Please provide a valid email address.' }
  }

  const phoneRes = validateOptionalText(body.phone, 'Phone number', 30)
  if (!phoneRes.ok) return phoneRes

  const companyRes = validateOptionalText(body.company, 'Company name', 120)
  if (!companyRes.ok) return companyRes

  const addressRes = validateOptionalText(body.address, 'Address', 250)
  if (!addressRes.ok) return addressRes

  const inHandsRes = validateOptionalText(body.inHandsDate, 'In-hands date', 30)
  if (!inHandsRes.ok) return inHandsRes
  if (inHandsRes.value && /[\r\n]/.test(inHandsRes.value)) {
    return { ok: false, error: 'Invalid in-hands date.' }
  }

  const notesRes = validateOptionalText(body.notes, 'Notes', 2000)
  if (!notesRes.ok) return notesRes

  const artworkNameRes = validateOptionalText(body.artworkName, 'Artwork name', 180)
  if (!artworkNameRes.ok) return artworkNameRes
  const artworkName = artworkNameRes.value || 'No file uploaded'

  let artworkKey = ''
  if (body.artworkKey !== undefined && body.artworkKey !== null && body.artworkKey !== '') {
    if (
      typeof body.artworkKey !== 'string' ||
      body.artworkKey.length > 250 ||
      body.artworkKey.includes('..') ||
      !ARTWORK_KEY_RE.test(body.artworkKey)
    ) {
      return { ok: false, error: 'Invalid artwork key.' }
    }
    artworkKey = body.artworkKey
  }

  const source =
    typeof body.source === 'string' && ALLOWED_ORDER_SOURCES.includes(body.source.trim())
      ? body.source.trim()
      : 'Order Page'

  const pricingRes = calculateOrderPricing({
    catalog,
    patchType: body.patchType,
    shape: body.shape,
    width: body.width,
    height: body.height,
    qty: body.qty,
    coverage: body.coverage,
    pvcStyle: body.pvcStyle,
    leatherVariant: body.leatherVariant,
    border: body.border,
    backing: body.backing,
    upgrades: body.upgrades,
    rush: body.rush,
  })

  if (!pricingRes.ok) {
    return { ok: false, error: pricingRes.error }
  }

  const p = pricingRes.data
  const row = {
    source,
    status: 'proof-pending',
    patch_type: p.patchType,
    shape: p.shape,
    width: p.width,
    height: p.height,
    size: p.size,
    coverage: p.coverage,
    border: p.border,
    backing: p.backing,
    upgrades: p.upgrades,
    qty: p.qty,
    rush: p.rush,
    unit_price: p.unitPrice,
    total_price: p.totalPrice,
    customer_name: customerName,
    email,
    phone: phoneRes.value,
    company: companyRes.value,
    address: addressRes.value,
    in_hands_date: inHandsRes.value,
    artwork_name: artworkName,
    notes: notesRes.value,
    admin_notes: '',
  }

  if (artworkKey) {
    row.artwork_key = artworkKey
  }

  return { ok: true, row, pricing: p }
}

export function mapRowToOrder(row) {
  if (!row || typeof row !== 'object') return null
  const order = {
    id: row.id,
    source: row.source || 'Order Page',
    createdAt: row.created_at || new Date().toISOString(),
    status: row.status || 'proof-pending',
    patchType: row.patch_type || 'embroidered',
    shape: row.shape || 'Custom',
    width: row.width || '3.00',
    height: row.height || '3.00',
    size: Number(row.size ?? 3),
    coverage: row.coverage || 'Standard',
    border: row.border || 'Merrowed Border',
    backing: row.backing || 'No Backing (Sew-On)',
    upgrades: Array.isArray(row.upgrades) ? row.upgrades : [],
    qty: Number(row.qty ?? 10),
    rush: Boolean(row.rush),
    unitPrice: Number(row.unit_price ?? 0),
    totalPrice: Number(row.total_price ?? 0),
    customerName: row.customer_name || '',
    email: row.email || '',
    phone: row.phone || '',
    company: row.company || '',
    address: row.address || '',
    inHandsDate: row.in_hands_date || '',
    artworkName: row.artwork_name || 'No file uploaded',
    notes: row.notes || '',
    adminNotes: row.admin_notes || '',
  }
  if (row.artwork_key !== undefined) {
    order.artworkKey = row.artwork_key || ''
  }
  return order
}
