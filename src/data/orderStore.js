// Client API store for Patch4Ever Orders, Catalog Configuration & Artwork Uploads
import { DEFAULT_CATALOG_CONFIG } from '../../shared/pricing.js'
import {
  ALLOWED_ARTWORK_EXTENSIONS,
  MAX_ARTWORK_BYTES,
  isValidEmail,
  validateArtworkMagicBytes,
  validateCatalogConfig,
} from '../../shared/validation.js'

export {
  ALLOWED_ARTWORK_EXTENSIONS,
  DEFAULT_CATALOG_CONFIG,
  MAX_ARTWORK_BYTES,
  isValidEmail,
  validateCatalogConfig,
}

const CATALOG_KEY = 'p4e-catalog-config-v1'
export const LEGACY_ORDER_STORAGE_KEYS = [
  'p4e-orders-enc-v2',
  'p4e-storage-salt-v1',
  'p4e-storage-seed-v1',
  'p4e-orders-v1',
]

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

export function isDemoModeEnabled() {
  return Boolean(import.meta.env?.DEV && import.meta.env?.VITE_DEMO_MODE === 'true')
}

export function purgeLegacyOrderStorage(keys = LEGACY_ORDER_STORAGE_KEYS) {
  if (typeof localStorage === 'undefined') return
  for (const key of keys) {
    try {
      localStorage.removeItem(key)
    } catch {
      // ignore storage cleanup errors
    }
  }
}

async function readJsonSafe(res) {
  if (!res || typeof res.json !== 'function') return null
  try {
    return await res.json()
  } catch {
    return null
  }
}

function extractApiError(data, status, fallback) {
  if (data && typeof data.error === 'string' && data.error.trim()) {
    return data.error.trim()
  }
  if (status === 401) return 'Authentication required. Please sign in again.'
  if (status === 403) return 'Request blocked by security policy.'
  if (status === 404) return 'Requested record was not found.'
  if (status === 413) return 'Submitted payload is too large.'
  if (status === 415) return 'Unsupported request format.'
  if (status === 429) return 'Too many requests. Please wait a moment and try again.'
  if (status === 503) return 'Service temporarily unavailable. Please try again shortly.'
  return fallback
}

function hasGifActiveMarkupBytes(u8) {
  let text = ''
  const limit = Math.min(u8.byteLength, 4096)
  for (let i = 0; i < limit; i++) {
    text += String.fromCharCode(u8[i])
  }
  const lower = text.toLowerCase()
  return GIF_ACTIVE_MARKUP_MARKERS.some((marker) => lower.includes(marker))
}

function uint8ToBase64(u8) {
  let binary = ''
  for (let i = 0; i < u8.byteLength; i++) {
    binary += String.fromCharCode(u8[i])
  }
  if (typeof btoa === 'function') {
    return btoa(binary)
  }
  if (typeof Buffer !== 'undefined') {
    return Buffer.from(u8).toString('base64')
  }
  throw new Error('Base64 encoding is unavailable in this environment.')
}

export function validateArtworkFile(file) {
  if (!file || typeof file.name !== 'string') {
    return { valid: false, error: 'Invalid file selected.' }
  }
  const dotIdx = file.name.lastIndexOf('.')
  const ext = dotIdx >= 0 ? file.name.slice(dotIdx).toLowerCase() : ''
  if (!ALLOWED_ARTWORK_EXTENSIONS.includes(ext)) {
    return {
      valid: false,
      error: `Unsupported file type "${ext || 'unknown'}". Allowed: JPG, PNG, GIF, WEBP, PDF, AI, EPS, PSD.`,
    }
  }
  if (typeof file.size === 'number') {
    if (file.size <= 0) {
      return { valid: false, error: `File "${file.name}" is empty.` }
    }
    if (file.size > MAX_ARTWORK_BYTES) {
      return {
        valid: false,
        error: `File "${file.name}" exceeds the 10 MB upload limit.`,
      }
    }
  }
  return { valid: true }
}

export async function validateArtworkFileContent(file) {
  const basic = validateArtworkFile(file)
  if (!basic.valid) {
    return basic
  }
  if (typeof file.slice !== 'function') {
    return { valid: false, error: 'Unable to read selected artwork file.' }
  }

  let bytes
  try {
    const buffer = await file.slice(0, 4096).arrayBuffer()
    bytes = new Uint8Array(buffer)
  } catch {
    return { valid: false, error: 'Unable to read artwork file contents.' }
  }

  const magic = validateArtworkMagicBytes(bytes, file.name)
  if (!magic.ok) {
    return { valid: false, error: magic.error }
  }
  if (magic.mime === 'image/gif' && hasGifActiveMarkupBytes(bytes)) {
    return { valid: false, error: 'Executable, SVG, or HTML content is not allowed.' }
  }

  return {
    valid: true,
    mime: magic.mime,
    ext: magic.ext,
    headerBytes: bytes,
  }
}

export async function requestArtworkUploadAsync(file) {
  const check = await validateArtworkFileContent(file)
  if (!check.valid) {
    return {
      ok: false,
      status: 400,
      skipped: false,
      artworkKey: '',
      error: check.error,
    }
  }

  let headerBytesBase64
  try {
    headerBytesBase64 = uint8ToBase64(check.headerBytes)
  } catch {
    return {
      ok: false,
      status: 400,
      skipped: false,
      artworkKey: '',
      error: 'Unable to prepare artwork header bytes.',
    }
  }

  try {
    const signRes = await fetch('/api/uploads/sign', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'same-origin',
      body: JSON.stringify({
        filename: file.name,
        sizeBytes: typeof file.size === 'number' ? file.size : check.headerBytes.byteLength,
        headerBytesBase64,
      }),
    })
    const signData = await readJsonSafe(signRes)

    if (signRes.status === 503) {
      return {
        ok: false,
        status: 503,
        skipped: true,
        artworkKey: '',
        error: extractApiError(signData, 503, 'Artwork upload service is temporarily unavailable.'),
      }
    }

    if (!signRes.ok) {
      return {
        ok: false,
        status: signRes.status,
        skipped: false,
        artworkKey: '',
        error: extractApiError(signData, signRes.status, 'Unable to authorize artwork upload.'),
      }
    }

    const uploadUrl = typeof signData?.uploadUrl === 'string' ? signData.uploadUrl : ''
    const artworkKey = typeof signData?.artworkKey === 'string' ? signData.artworkKey : ''
    if (!uploadUrl || !artworkKey) {
      return {
        ok: false,
        status: 500,
        skipped: false,
        artworkKey: '',
        error: 'Upload service returned an incomplete response.',
      }
    }

    const putRes = await fetch(uploadUrl, {
      method: signData?.method || 'PUT',
      headers: {
        'Content-Type': signData?.mime || check.mime || 'application/octet-stream',
      },
      body: file,
    })
    if (!putRes.ok) {
      return {
        ok: false,
        status: putRes.status || 500,
        skipped: false,
        artworkKey: '',
        error: 'Failed to upload artwork file to storage.',
      }
    }

    return {
      ok: true,
      status: 200,
      skipped: false,
      artworkKey,
      mime: signData?.mime || check.mime,
      error: null,
    }
  } catch {
    return {
      ok: false,
      status: 0,
      skipped: false,
      artworkKey: '',
      error: 'Network error while uploading artwork. Please try again.',
    }
  }
}

export const ORDER_STATUSES = [
  { id: 'proof-pending', label: 'Proof Pending', badge: 'bg-amber-100 text-amber-800 dark:bg-amber-500/20 dark:text-amber-300' },
  { id: 'proof-sent', label: 'Proof Sent', badge: 'bg-sky-100 text-sky-800 dark:bg-sky-500/20 dark:text-sky-300' },
  { id: 'approved', label: 'Approved', badge: 'bg-emerald-100 text-emerald-800 dark:bg-emerald-500/20 dark:text-emerald-300' },
  { id: 'in-production', label: 'In Production', badge: 'bg-indigo-100 text-indigo-800 dark:bg-indigo-500/20 dark:text-indigo-300' },
  { id: 'shipped', label: 'Shipped', badge: 'bg-primary-100 text-primary-800 dark:bg-primary-500/20 dark:text-primary-200' },
  { id: 'completed', label: 'Completed', badge: 'bg-neutral-200 text-neutral-800 dark:bg-neutral-700 dark:text-neutral-200' },
  { id: 'cancelled', label: 'Cancelled', badge: 'bg-red-100 text-red-700 dark:bg-red-500/20 dark:text-red-300' },
]

function prepareOrderPayload(data) {
  const payload = { ...(data && typeof data === 'object' ? data : {}) }
  for (const field of [
    'source',
    'patchType',
    'shape',
    'coverage',
    'pvcStyle',
    'leatherVariant',
    'border',
    'backing',
    'customerName',
    'email',
    'phone',
    'company',
    'address',
    'inHandsDate',
    'artworkName',
    'artworkKey',
    'notes',
  ]) {
    if (typeof payload[field] === 'string') {
      payload[field] = payload[field].trim()
    }
  }
  return payload
}

export async function loadOrdersAsync({ limit = 50, offset = 0 } = {}) {
  const safeLimit = Math.min(200, Math.max(1, Math.floor(Number(limit) || 50)))
  const safeOffset = Math.max(0, Math.floor(Number(offset) || 0))
  try {
    const res = await fetch(`/api/orders?limit=${safeLimit}&offset=${safeOffset}`, {
      method: 'GET',
      credentials: 'same-origin',
    })
    const data = await readJsonSafe(res)
    if (res.ok && Array.isArray(data?.orders)) {
      return {
        ok: true,
        status: res.status,
        orders: data.orders,
        total: typeof data.total === 'number' ? data.total : data.orders.length,
        limit: typeof data.limit === 'number' ? data.limit : safeLimit,
        offset: typeof data.offset === 'number' ? data.offset : safeOffset,
        error: null,
      }
    }
    return {
      ok: false,
      status: res.status || 500,
      orders: [],
      total: 0,
      limit: safeLimit,
      offset: safeOffset,
      error: extractApiError(data, res.status, 'Unable to load orders.'),
    }
  } catch {
    return {
      ok: false,
      status: 0,
      orders: [],
      total: 0,
      limit: safeLimit,
      offset: safeOffset,
      error: 'Unable to reach order service. Please check your connection.',
    }
  }
}

export async function createOrderAsync(orderData) {
  const payload = prepareOrderPayload(orderData)
  try {
    const res = await fetch('/api/orders', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'same-origin',
      body: JSON.stringify(payload),
    })
    const data = await readJsonSafe(res)
    if (res.ok && data?.order) {
      return {
        ok: true,
        status: res.status,
        order: data.order,
        error: null,
      }
    }
    return {
      ok: false,
      status: res.status || 500,
      order: null,
      error: extractApiError(data, res.status, 'Unable to submit order. Please try again.'),
    }
  } catch {
    return {
      ok: false,
      status: 0,
      order: null,
      error: 'Unable to reach order server. Please try again shortly.',
    }
  }
}

export async function updateOrderAsync(orderId, patch) {
  const safePatch = { ...(patch && typeof patch === 'object' ? patch : {}) }
  try {
    const res = await fetch(`/api/orders?id=${encodeURIComponent(orderId)}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'same-origin',
      body: JSON.stringify(safePatch),
    })
    const data = await readJsonSafe(res)
    if (res.ok && data?.order) {
      return {
        ok: true,
        status: res.status,
        order: data.order,
        error: null,
      }
    }
    return {
      ok: false,
      status: res.status || 500,
      order: null,
      error: extractApiError(data, res.status, 'Unable to update order.'),
    }
  } catch {
    return {
      ok: false,
      status: 0,
      order: null,
      error: 'Unable to reach order server. Changes were not saved.',
    }
  }
}

export async function deleteOrderAsync(orderId) {
  try {
    const res = await fetch(`/api/orders?id=${encodeURIComponent(orderId)}`, {
      method: 'DELETE',
      credentials: 'same-origin',
    })
    const data = await readJsonSafe(res)
    if (res.ok) {
      return {
        ok: true,
        status: res.status,
        deleted: data?.deleted || orderId,
        error: null,
      }
    }
    return {
      ok: false,
      status: res.status || 500,
      deleted: null,
      error: extractApiError(data, res.status, 'Unable to delete order.'),
    }
  } catch {
    return {
      ok: false,
      status: 0,
      deleted: null,
      error: 'Unable to reach order server. Order was not deleted.',
    }
  }
}

export function loadCatalogConfig() {
  if (typeof localStorage === 'undefined') {
    return DEFAULT_CATALOG_CONFIG
  }
  try {
    const raw = localStorage.getItem(CATALOG_KEY)
    if (raw) {
      const parsed = JSON.parse(raw)
      const checked = validateCatalogConfig(parsed)
      if (checked.ok) return checked.config
    }
  } catch {
    // ignore storage/parse errors
  }
  return DEFAULT_CATALOG_CONFIG
}

export function saveCatalogConfig(config) {
  if (typeof localStorage === 'undefined') return
  try {
    localStorage.setItem(CATALOG_KEY, JSON.stringify(config))
  } catch {
    // ignore
  }
}

export async function loadCatalogConfigAsync() {
  try {
    const res = await fetch('/api/catalog', {
      method: 'GET',
      credentials: 'same-origin',
    })
    if (res.ok) {
      const data = await readJsonSafe(res)
      if (data?.config) {
        const checked = validateCatalogConfig(data.config)
        if (checked.ok) {
          saveCatalogConfig(checked.config)
          return checked.config
        }
      }
      return DEFAULT_CATALOG_CONFIG
    }
  } catch {
    // fallback to last valid display config or default
  }
  return loadCatalogConfig()
}

export async function saveCatalogConfigAsync(config) {
  try {
    const res = await fetch('/api/catalog', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'same-origin',
      body: JSON.stringify({ config }),
    })
    const data = await readJsonSafe(res)
    if (res.ok) {
      const saved = data?.config || config
      saveCatalogConfig(saved)
      return {
        ok: true,
        status: res.status,
        config: saved,
        error: null,
      }
    }
    return {
      ok: false,
      status: res.status || 500,
      config: null,
      error: extractApiError(data, res.status, 'Unable to save catalog configuration.'),
    }
  } catch {
    return {
      ok: false,
      status: 0,
      config: null,
      error: 'Unable to reach catalog service. Settings were not saved.',
    }
  }
}

export function resetCatalogConfig() {
  saveCatalogConfig(DEFAULT_CATALOG_CONFIG)
  return DEFAULT_CATALOG_CONFIG
}

export async function resetCatalogConfigAsync() {
  return saveCatalogConfigAsync(DEFAULT_CATALOG_CONFIG)
}

export function safeCsvCell(v) {
  let str = String(v ?? '')
  // Neutralize CSV formula injection (=, +, -, @, tab, CR)
  if (/^\s*[=+\-@\t\r]/.test(str)) {
    str = `'${str}`
  }
  return `"${str.replace(/"/g, '""')}"`
}

export function exportOrdersCsv(orders) {
  const headers = [
    'Order ID',
    'Date',
    'Source',
    'Status',
    'Patch Category',
    'Shape',
    'Size',
    'Coverage/Finish',
    'Border',
    'Backing',
    'Upgrades',
    'Qty',
    'Rush',
    'Unit Price',
    'Total Price',
    'Customer',
    'Email',
    'Phone',
    'Company',
  ]
  const rows = orders.map((o) =>
    [
      o.id,
      new Date(o.createdAt).toLocaleDateString(),
      o.source || 'Order Page',
      o.status,
      o.patchType,
      o.shape,
      `${o.width}"x${o.height}"`,
      o.coverage,
      o.border,
      o.backing,
      (o.upgrades || []).join('; '),
      o.qty,
      o.rush ? 'Yes' : 'No',
      Number(o.unitPrice || 0).toFixed(2),
      Number(o.totalPrice || 0).toFixed(2),
      o.customerName,
      o.email,
      o.phone,
      o.company,
    ]
      .map(safeCsvCell)
      .join(','),
  )
  const csv = [headers.map(safeCsvCell).join(','), ...rows].join('\n')
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = `patch4ever-orders-${new Date().toISOString().slice(0, 10)}.csv`
  a.click()
  URL.revokeObjectURL(url)
}
