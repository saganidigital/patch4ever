// Pure ESM shared validation utilities: email, catalog configuration schema, and artwork magic bytes.
// Must remain environment-agnostic (zero Buffer, zero node:* imports, zero browser DOM globals).

export const MAX_EMAIL_LENGTH = 150

// Local part: RFC-safe chars, dots only between non-empty segments (no leading/trailing/consecutive dots).
// Domain: 1+ labels [a-zA-Z0-9-] (1..63 chars, no leading/trailing '-'), followed by TLD >= 2 alpha chars or punycode.
export const EMAIL_RE =
  /^[a-zA-Z0-9!#$%&'*+/=?^_`{|}~-]+(?:\.[a-zA-Z0-9!#$%&'*+/=?^_`{|}~-]+)*@(?:[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?\.)+(?:[a-zA-Z]{2,63}|[xX][nN]--[a-zA-Z0-9-]{1,58}[a-zA-Z0-9])$/

export function isValidEmail(email) {
  if (typeof email !== 'string') return false
  if (email.length === 0 || email.length > MAX_EMAIL_LENGTH) return false
  return EMAIL_RE.test(email)
}

export const CATALOG_ID_RE = /^[a-z0-9-]{1,40}$/
const MAX_CATALOG_ITEMS = 20
const MAX_NAME_LEN = 80
const MAX_NOTE_LEN = 120
const MAX_TURNAROUND_LEN = 120
const MIN_QTY = 1
const MAX_QTY = 10000
const MIN_PRICE = 0
const MAX_PRICE = 500

function isPlainObject(value) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false
  const proto = Object.getPrototypeOf(value)
  return proto === Object.prototype || proto === null
}

function failConfig(error) {
  return { ok: false, config: null, error }
}

function validateCommonCatalogFields(item, categoryName, seenIds) {
  if (!isPlainObject(item)) {
    return { error: `Each entry in ${categoryName} must be an object.` }
  }
  if (typeof item.id !== 'string' || !CATALOG_ID_RE.test(item.id)) {
    return { error: `Invalid id in ${categoryName}; must match /^[a-z0-9-]{1,40}$/.` }
  }
  if (seenIds.has(item.id)) {
    return { error: `Duplicate id "${item.id}" in ${categoryName}.` }
  }
  seenIds.add(item.id)

  if (typeof item.name !== 'string') {
    return { error: `Invalid name for "${item.id}" in ${categoryName}.` }
  }
  const name = item.name.trim()
  if (name.length < 1 || name.length > MAX_NAME_LEN) {
    return { error: `Name for "${item.id}" in ${categoryName} must be 1..${MAX_NAME_LEN} characters.` }
  }
  if (typeof item.enabled !== 'boolean') {
    return { error: `"enabled" must be a boolean for "${item.id}" in ${categoryName}.` }
  }

  return { id: item.id, name, enabled: item.enabled, error: null }
}

function validatePriceField(value, fieldName, itemId, categoryName) {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < MIN_PRICE || value > MAX_PRICE) {
    return {
      value: null,
      error: `"${fieldName}" for "${itemId}" in ${categoryName} must be a finite number between ${MIN_PRICE} and ${MAX_PRICE}.`,
    }
  }
  return { value: Number(value.toFixed(2)), error: null }
}

export function validateCatalogConfig(input) {
  if (!isPlainObject(input)) {
    return failConfig('Catalog configuration must be a plain object.')
  }

  const requiredCategories = [
    ['patchTypes', true],
    ['borders', true],
    ['backings', true],
    ['upgrades', false],
  ]

  for (const [key, requiredNonEmpty] of requiredCategories) {
    const arr = input[key]
    if (!Array.isArray(arr)) {
      return failConfig(`Catalog "${key}" must be an array.`)
    }
    if (requiredNonEmpty && arr.length < 1) {
      return failConfig(`Catalog "${key}" must contain at least 1 item.`)
    }
    if (arr.length > MAX_CATALOG_ITEMS) {
      return failConfig(`Catalog "${key}" cannot exceed ${MAX_CATALOG_ITEMS} items.`)
    }
  }

  const patchTypes = []
  const patchTypeIds = new Set()
  for (const raw of input.patchTypes) {
    const common = validateCommonCatalogFields(raw, 'patchTypes', patchTypeIds)
    if (common.error) return failConfig(common.error)

    if (
      typeof raw.minQty !== 'number' ||
      !Number.isInteger(raw.minQty) ||
      raw.minQty < MIN_QTY ||
      raw.minQty > MAX_QTY
    ) {
      return failConfig(`"minQty" for "${common.id}" in patchTypes must be an integer between ${MIN_QTY} and ${MAX_QTY}.`)
    }

    let turnaround = ''
    if (raw.turnaround !== undefined) {
      if (typeof raw.turnaround !== 'string') {
        return failConfig(`"turnaround" for "${common.id}" in patchTypes must be a string.`)
      }
      turnaround = raw.turnaround.trim()
      if (turnaround.length > MAX_TURNAROUND_LEN) {
        return failConfig(`"turnaround" for "${common.id}" in patchTypes cannot exceed ${MAX_TURNAROUND_LEN} characters.`)
      }
    }

    const rushAvailable = raw.rushAvailable === undefined ? false : raw.rushAvailable
    if (typeof rushAvailable !== 'boolean') {
      return failConfig(`"rushAvailable" for "${common.id}" in patchTypes must be a boolean.`)
    }

    const rushFeeRaw = raw.rushFeePerPatch === undefined ? 0 : raw.rushFeePerPatch
    const rushFee = validatePriceField(rushFeeRaw, 'rushFeePerPatch', common.id, 'patchTypes')
    if (rushFee.error) return failConfig(rushFee.error)

    patchTypes.push({
      id: common.id,
      name: common.name,
      enabled: common.enabled,
      minQty: raw.minQty,
      turnaround,
      rushAvailable,
      rushFeePerPatch: rushFee.value,
    })
  }
  if (!patchTypes.some((item) => item.enabled)) {
    return failConfig('Catalog "patchTypes" must have at least 1 enabled item.')
  }

  const borders = []
  const borderIds = new Set()
  for (const raw of input.borders) {
    const common = validateCommonCatalogFields(raw, 'borders', borderIds)
    if (common.error) return failConfig(common.error)

    let note = ''
    if (raw.note !== undefined) {
      if (typeof raw.note !== 'string') {
        return failConfig(`"note" for "${common.id}" in borders must be a string.`)
      }
      note = raw.note.trim()
      if (note.length > MAX_NOTE_LEN) {
        return failConfig(`"note" for "${common.id}" in borders cannot exceed ${MAX_NOTE_LEN} characters.`)
      }
    }

    const price = validatePriceField(raw.pricePerPatch, 'pricePerPatch', common.id, 'borders')
    if (price.error) return failConfig(price.error)

    borders.push({
      id: common.id,
      name: common.name,
      note,
      pricePerPatch: price.value,
      enabled: common.enabled,
    })
  }
  if (!borders.some((item) => item.enabled)) {
    return failConfig('Catalog "borders" must have at least 1 enabled item.')
  }

  const backings = []
  const backingIds = new Set()
  for (const raw of input.backings) {
    const common = validateCommonCatalogFields(raw, 'backings', backingIds)
    if (common.error) return failConfig(common.error)

    let note = ''
    if (raw.note !== undefined) {
      if (typeof raw.note !== 'string') {
        return failConfig(`"note" for "${common.id}" in backings must be a string.`)
      }
      note = raw.note.trim()
      if (note.length > MAX_NOTE_LEN) {
        return failConfig(`"note" for "${common.id}" in backings cannot exceed ${MAX_NOTE_LEN} characters.`)
      }
    }

    const price = validatePriceField(raw.pricePerPatch, 'pricePerPatch', common.id, 'backings')
    if (price.error) return failConfig(price.error)

    backings.push({
      id: common.id,
      name: common.name,
      note,
      pricePerPatch: price.value,
      enabled: common.enabled,
    })
  }
  if (!backings.some((item) => item.enabled)) {
    return failConfig('Catalog "backings" must have at least 1 enabled item.')
  }

  const upgrades = []
  const upgradeIds = new Set()
  for (const raw of input.upgrades) {
    const common = validateCommonCatalogFields(raw, 'upgrades', upgradeIds)
    if (common.error) return failConfig(common.error)

    const price = validatePriceField(raw.pricePerPatch, 'pricePerPatch', common.id, 'upgrades')
    if (price.error) return failConfig(price.error)

    upgrades.push({
      id: common.id,
      name: common.name,
      pricePerPatch: price.value,
      enabled: common.enabled,
    })
  }

  return {
    ok: true,
    config: {
      patchTypes,
      borders,
      backings,
      upgrades,
    },
    error: null,
  }
}

export const ALLOWED_ARTWORK_EXTENSIONS = [
  '.png',
  '.jpg',
  '.jpeg',
  '.webp',
  '.gif',
  '.pdf',
  '.ai',
  '.eps',
  '.psd',
]
export const MAX_ARTWORK_BYTES = 10 * 1024 * 1024 // 10 MB

const ARTWORK_EXTENSION_MIME_MAP = {
  '.png': ['image/png'],
  '.jpg': ['image/jpeg'],
  '.jpeg': ['image/jpeg'],
  '.gif': ['image/gif'],
  '.webp': ['image/webp'],
  '.pdf': ['application/pdf'],
  '.eps': ['application/postscript'],
  '.ai': ['application/postscript', 'application/pdf'],
  '.psd': ['image/vnd.adobe.photoshop'],
}

function toUint8Array(bytes) {
  if (bytes instanceof Uint8Array) {
    return new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  }
  if (bytes instanceof ArrayBuffer) {
    return new Uint8Array(bytes)
  }
  if (ArrayBuffer.isView(bytes)) {
    return new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  }
  return null
}

function startsWithBytes(u8, signature, offset = 0) {
  if (u8.byteLength < offset + signature.length) return false
  for (let i = 0; i < signature.length; i++) {
    if (u8[offset + i] !== signature[i]) return false
  }
  return true
}

function matchesAsciiAt(u8, text, offset = 0) {
  if (u8.byteLength < offset + text.length) return false
  for (let i = 0; i < text.length; i++) {
    if (u8[offset + i] !== text.charCodeAt(i)) return false
  }
  return true
}

function hasDangerousHeader(u8) {
  const binarySignatures = [
    [0x4d, 0x5a], // PE/MZ executable
    [0x7f, 0x45, 0x4c, 0x46], // ELF binary
    [0xfe, 0xed, 0xfa, 0xce], // Mach-O 32-bit BE
    [0xfe, 0xed, 0xfa, 0xcf], // Mach-O 64-bit BE
    [0xce, 0xfa, 0xed, 0xfe], // Mach-O 32-bit LE
    [0xcf, 0xfa, 0xed, 0xfe], // Mach-O 64-bit LE
    [0xca, 0xfe, 0xba, 0xbe], // Mach-O universal / Java class
    [0x23, 0x21], // Shebang script (#!)
    [0x50, 0x4b, 0x03, 0x04], // ZIP/JAR/OOXML archive
  ]

  for (const sig of binarySignatures) {
    if (startsWithBytes(u8, sig)) {
      return true
    }
  }

  let start = 0
  if (startsWithBytes(u8, [0xef, 0xbb, 0xbf])) {
    start = 3
  }
  const limit = Math.min(u8.byteLength, 512)
  let prefix = ''
  for (let i = start; i < limit; i++) {
    prefix += String.fromCharCode(u8[i])
  }
  const lowerPrefix = prefix.toLowerCase()
  const trimmedLower = lowerPrefix.replace(/^[\t\n\r\f ]+/, '')
  const blockedPrefixes = ['<svg', '<?xml', '<!doctype', '<html', '<script', '<head', '<body', '<iframe', '<?php']
  if (blockedPrefixes.some((p) => trimmedLower.startsWith(p))) {
    return true
  }

  if (matchesAsciiAt(u8, 'GIF87a') || matchesAsciiAt(u8, 'GIF89a')) {
    const gifEmbeddedMarkers = ['<script', '<svg', '<html', '<!doctype', '<iframe', '<?php']
    if (gifEmbeddedMarkers.some((marker) => lowerPrefix.includes(marker))) {
      return true
    }
  }

  return false
}

function detectArtworkMime(u8) {
  if (startsWithBytes(u8, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) {
    return 'image/png'
  }
  if (startsWithBytes(u8, [0xff, 0xd8, 0xff])) {
    return 'image/jpeg'
  }
  if (matchesAsciiAt(u8, 'GIF87a') || matchesAsciiAt(u8, 'GIF89a')) {
    return 'image/gif'
  }
  if (u8.byteLength >= 12 && matchesAsciiAt(u8, 'RIFF', 0) && matchesAsciiAt(u8, 'WEBP', 8)) {
    return 'image/webp'
  }
  if (matchesAsciiAt(u8, '%PDF-')) {
    return 'application/pdf'
  }
  if (matchesAsciiAt(u8, '%!PS-Adobe')) {
    return 'application/postscript'
  }
  if (matchesAsciiAt(u8, '8BPS')) {
    return 'image/vnd.adobe.photoshop'
  }
  return null
}

export function validateArtworkMagicBytes(bytes, filename) {
  const u8 = toUint8Array(bytes)
  if (!u8) {
    return { ok: false, mime: null, ext: null, error: 'Invalid artwork byte buffer.' }
  }
  if (u8.byteLength === 0) {
    return { ok: false, mime: null, ext: null, error: 'Artwork file is empty.' }
  }
  if (u8.byteLength > MAX_ARTWORK_BYTES) {
    return { ok: false, mime: null, ext: null, error: 'Artwork file exceeds the 10 MB upload limit.' }
  }
  if (typeof filename !== 'string' || filename.includes('\0') || !filename.trim()) {
    return { ok: false, mime: null, ext: null, error: 'Invalid artwork filename.' }
  }

  const baseName = filename.trim().split(/[/\\]/).pop() || ''
  const dotIdx = baseName.lastIndexOf('.')
  const ext = dotIdx > 0 ? baseName.slice(dotIdx).toLowerCase() : ''
  if (!Object.prototype.hasOwnProperty.call(ARTWORK_EXTENSION_MIME_MAP, ext)) {
    return {
      ok: false,
      mime: null,
      ext: null,
      error: `Unsupported file extension "${ext || 'unknown'}".`,
    }
  }

  if (hasDangerousHeader(u8)) {
    return {
      ok: false,
      mime: null,
      ext: null,
      error: 'Executable, SVG, or HTML content is not allowed.',
    }
  }

  const mime = detectArtworkMime(u8)
  if (!mime) {
    return {
      ok: false,
      mime: null,
      ext: null,
      error: 'Unsupported or unrecognized artwork file content.',
    }
  }

  if (!ARTWORK_EXTENSION_MIME_MAP[ext].includes(mime)) {
    return {
      ok: false,
      mime: null,
      ext: null,
      error: `File extension "${ext}" does not match detected content (${mime}).`,
    }
  }

  return { ok: true, mime, ext, error: null }
}
