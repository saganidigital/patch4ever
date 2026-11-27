// Pure ESM shared pricing tables, catalog defaults, canonicalizers, and order price calculator.
// Must remain environment-agnostic (zero browser DOM globals, zero Node-only built-ins).

export const EMBROIDERED_QTY_TIERS = [10, 20, 50, 100, 200, 300, 500, 1000, 2000]
export const EMBROIDERED_SIZES = [
  '1.00',
  '1.50',
  '2.00',
  '2.50',
  '3.00',
  '3.50',
  '4.00',
  '4.50',
  '5.00',
  '5.50',
  '6.00',
  '6.50',
  '7.00',
]

export const EMBROIDERED_MINIMUM_ROWS = {
  '1.00': [9.05, 4.68, 2.06, 1.48, 0.86, 0.75, 0.60, 0.50, 0.47],
  '1.50': [9.05, 4.68, 2.06, 1.48, 0.86, 0.75, 0.60, 0.50, 0.47],
  '2.00': [9.05, 4.68, 2.06, 1.48, 0.86, 0.75, 0.60, 0.50, 0.47],
  '2.50': [11.11, 5.76, 2.55, 1.70, 1.13, 0.96, 0.79, 0.65, 0.61],
  '3.00': [13.17, 6.81, 2.98, 1.99, 1.29, 1.21, 0.98, 0.66, 0.63],
  '3.50': [15.76, 8.17, 3.63, 2.25, 1.64, 1.54, 1.21, 0.86, 0.80],
  '4.00': [18.33, 9.53, 4.26, 2.55, 1.81, 1.66, 1.41, 1.09, 1.03],
  '4.50': [20.91, 10.90, 4.88, 3.07, 2.09, 2.00, 1.62, 1.25, 1.17],
  '5.00': [24.52, 12.78, 5.72, 3.39, 2.67, 2.32, 1.75, 1.48, 1.36],
  '5.50': [28.14, 14.70, 6.70, 4.12, 2.98, 2.51, 2.10, 1.81, 1.70],
  '6.00': [31.75, 16.68, 7.97, 4.71, 3.75, 3.27, 2.79, 2.60, 2.48],
  '6.50': [35.36, 18.63, 8.93, 5.31, 4.30, 3.90, 2.98, 2.80, 2.68],
  '7.00': [38.97, 20.67, 9.95, 6.49, 5.24, 4.81, 4.04, 3.64, 3.43],
}

const scaleRows = (baseRows, factor) =>
  Object.fromEntries(
    Object.entries(baseRows).map(([k, vals]) => [k, vals.map((v) => Number((v * factor).toFixed(2)))]),
  )

export const EMBROIDERED_COVERAGE_TABLES = {
  minimum: EMBROIDERED_MINIMUM_ROWS,
  moderate: scaleRows(EMBROIDERED_MINIMUM_ROWS, 1.12),
  full: scaleRows(EMBROIDERED_MINIMUM_ROWS, 1.25),
}

export const WOVEN_ROWS = {
  '1.00': [13.95, 7.22, 3.17, 2.11, 1.23, 1.10, 0.88, 0.75, 0.67],
  '1.50': [13.95, 7.22, 3.17, 2.11, 1.23, 1.10, 0.88, 0.75, 0.67],
  '2.00': [13.95, 7.22, 3.17, 2.11, 1.23, 1.10, 0.88, 0.75, 0.67],
  '2.50': [16.42, 8.52, 3.77, 2.41, 1.66, 1.40, 1.18, 0.95, 0.90],
  '3.00': [18.90, 9.78, 4.29, 2.84, 1.91, 1.78, 1.44, 0.95, 0.92],
  '3.50': [22.00, 11.42, 5.05, 3.22, 2.40, 2.26, 1.78, 1.23, 1.19],
  '4.00': [25.11, 13.03, 5.79, 3.66, 2.67, 2.42, 2.07, 1.57, 1.51],
  '4.50': [28.19, 14.74, 6.67, 4.40, 3.09, 2.90, 2.37, 1.81, 1.69],
  '5.00': [32.52, 16.99, 7.66, 4.93, 3.92, 3.40, 2.54, 2.12, 2.00],
  '5.50': [36.86, 19.37, 9.14, 5.95, 4.35, 3.65, 3.10, 2.67, 2.49],
  '6.00': [45.53, 24.08, 11.36, 6.77, 5.49, 4.81, 4.06, 3.83, 3.66],
  '6.50': [49.86, 26.48, 12.59, 7.69, 6.29, 5.71, 4.35, 4.08, 3.94],
  '7.00': [54.19, 29.13, 14.24, 9.48, 7.70, 7.02, 5.94, 5.34, 5.02],
}

export const PVC_QTY_TIERS = [50, 100, 250, 500, 1000, 3000, 5000]
export const PVC_SIZES = ['1.00', '1.50', '2.00', '2.50', '3.00', '3.50', '4.00']
export const PVC_2D_ROWS = {
  '1.00': [4.98, 3.02, 1.64, 1.30, 1.19, 1.09, 0.93],
  '1.50': [5.43, 3.29, 1.70, 1.42, 1.34, 1.24, 0.99],
  '2.00': [5.76, 3.56, 2.12, 1.69, 1.55, 1.45, 1.20],
  '2.50': [6.12, 3.71, 2.36, 1.90, 1.79, 1.75, 1.44],
  '3.00': [6.60, 3.83, 2.51, 2.08, 1.94, 1.84, 1.50],
  '3.50': [6.85, 4.42, 2.80, 2.21, 2.08, 1.96, 1.56],
  '4.00': [7.66, 4.94, 3.56, 2.44, 2.27, 2.15, 1.65],
}
export const PVC_3D_ROWS = scaleRows(PVC_2D_ROWS, 1.18)

export const PRINTED_ROWS = {
  '1.00': [14.53, 7.81, 3.76, 2.70, 1.82, 1.68, 1.47, 1.32, 1.26],
  '1.50': [14.53, 7.81, 3.76, 2.70, 1.82, 1.68, 1.47, 1.32, 1.26],
  '2.00': [14.53, 7.81, 3.76, 2.70, 1.82, 1.68, 1.47, 1.32, 1.26],
  '2.50': [17.01, 9.09, 4.35, 2.99, 2.24, 1.98, 1.76, 1.53, 1.48],
  '3.00': [19.48, 10.36, 4.86, 3.41, 2.49, 2.36, 2.01, 1.53, 1.50],
  '3.50': [22.57, 11.99, 5.62, 3.80, 2.98, 2.84, 2.36, 1.82, 1.78],
  '4.00': [25.68, 13.62, 6.39, 4.23, 3.25, 3.00, 2.66, 2.16, 2.09],
  '4.50': [28.77, 15.32, 7.26, 5.00, 3.66, 3.48, 2.95, 2.39, 2.26],
  '5.00': [33.11, 17.57, 8.23, 5.52, 4.49, 3.97, 3.11, 2.71, 2.57],
  '5.50': [37.43, 19.94, 9.71, 6.52, 4.93, 4.22, 3.67, 3.25, 3.07],
  '6.00': [46.10, 24.65, 11.93, 7.34, 6.07, 5.38, 4.65, 4.41, 4.23],
  '6.50': [50.43, 27.07, 13.16, 8.26, 6.86, 6.28, 4.93, 4.66, 4.51],
  '7.00': [54.78, 29.71, 14.81, 10.06, 8.27, 7.61, 6.51, 5.91, 5.60],
}

export const NAME_QTY_TIERS = [10, 20, 50]
export const NAME_SIZES = ['2.00', '2.50', '3.00', '3.50', '4.00', '4.50', '5.00']
export const NAME_ROWS = {
  '2.00': [8.14, 4.22, 1.85],
  '2.50': [10.00, 5.19, 2.29],
  '3.00': [11.85, 6.13, 2.69],
  '3.50': [14.18, 7.36, 3.26],
  '4.00': [16.50, 8.59, 3.82],
  '4.50': [18.83, 9.81, 4.39],
  '5.00': [22.07, 11.50, 5.15],
}

export const LEATHER_QTY_TIERS = [25, 50, 100, 200, 300, 500]
export const LEATHER_SIZES = ['1.00', '1.50', '2.00', '2.50', '3.00', '3.50', '4.00']
export const LEATHER_FAUX_ENGRAVED_ROWS = {
  '1.00': [6.00, 3.50, 2.25, 1.65, 1.25, 0.75],
  '1.50': [6.25, 3.75, 2.50, 2.00, 1.55, 1.05],
  '2.00': [6.50, 4.00, 2.85, 2.35, 1.85, 1.35],
  '2.50': [7.00, 4.50, 3.35, 2.70, 2.15, 1.65],
  '3.00': [7.25, 5.00, 3.85, 3.05, 2.40, 1.95],
  '3.50': [7.50, 5.50, 4.20, 3.40, 2.75, 2.25],
  '4.00': [8.00, 6.00, 4.50, 3.70, 3.10, 2.60],
}

export const LEATHER_VARIANTS = {
  'faux-engraved': {
    label: 'Faux Leather Laser Engraved Patches',
    multiplier: 1,
    rows: LEATHER_FAUX_ENGRAVED_ROWS,
  },
  'faux-uv': {
    label: 'Faux Leather UV Printed Patches',
    multiplier: 1.15,
    rows: scaleRows(LEATHER_FAUX_ENGRAVED_ROWS, 1.15),
  },
  'faux-debossed': {
    label: 'Faux Leather Debossed / Embossed Patches',
    multiplier: 1.1,
    rows: scaleRows(LEATHER_FAUX_ENGRAVED_ROWS, 1.1),
  },
  'faux-colorfill': {
    label: 'Faux Leather Debossed w/ Color-Fill Patches',
    multiplier: 1.22,
    rows: scaleRows(LEATHER_FAUX_ENGRAVED_ROWS, 1.22),
  },
  'genuine-engraved': {
    label: 'Genuine Leather Laser Engraved Patches',
    multiplier: 1.28,
    rows: scaleRows(LEATHER_FAUX_ENGRAVED_ROWS, 1.28),
  },
  'genuine-uv': {
    label: 'Genuine Leather UV Printed Patches',
    multiplier: 1.38,
    rows: scaleRows(LEATHER_FAUX_ENGRAVED_ROWS, 1.38),
  },
  'genuine-debossed': {
    label: 'Genuine Leather Debossed / Embossed Patches',
    multiplier: 1.32,
    rows: scaleRows(LEATHER_FAUX_ENGRAVED_ROWS, 1.32),
  },
  'genuine-colorfill': {
    label: 'Genuine Leather Debossed w/ Color-Fill Patches',
    multiplier: 1.45,
    rows: scaleRows(LEATHER_FAUX_ENGRAVED_ROWS, 1.45),
  },
}

export const PATCH_PRICING_META = {
  embroidered: {
    id: 'embroidered',
    qtyTiers: EMBROIDERED_QTY_TIERS,
    sizes: EMBROIDERED_SIZES,
    defaultMinQty: 10,
    defaultFinish: 'minimum',
  },
  woven: {
    id: 'woven',
    qtyTiers: EMBROIDERED_QTY_TIERS,
    sizes: EMBROIDERED_SIZES,
    defaultMinQty: 10,
    defaultFinish: 'Standard Fine Weave',
  },
  pvc: {
    id: 'pvc',
    qtyTiers: PVC_QTY_TIERS,
    sizes: PVC_SIZES,
    defaultMinQty: 50,
    defaultFinish: '2D Molded PVC',
  },
  printed: {
    id: 'printed',
    qtyTiers: EMBROIDERED_QTY_TIERS,
    sizes: EMBROIDERED_SIZES,
    defaultMinQty: 10,
    defaultFinish: 'Full-Color Dye Sublimation',
  },
  name: {
    id: 'name',
    qtyTiers: NAME_QTY_TIERS,
    sizes: NAME_SIZES,
    defaultMinQty: 10,
    defaultFinish: 'Standard Name Twill',
  },
  leather: {
    id: 'leather',
    qtyTiers: LEATHER_QTY_TIERS,
    sizes: LEATHER_SIZES,
    defaultMinQty: 25,
    defaultFinish: 'faux-engraved',
  },
}

export const DEFAULT_CATALOG_CONFIG = {
  patchTypes: [
    { id: 'embroidered', name: 'Embroidered', enabled: true, minQty: 10, turnaround: '14–22 days', rushAvailable: true, rushFeePerPatch: 0.45 },
    { id: 'woven', name: 'Woven', enabled: true, minQty: 10, turnaround: '4–6 weeks', rushAvailable: false, rushFeePerPatch: 0 },
    { id: 'pvc', name: 'PVC', enabled: true, minQty: 50, turnaround: '3–5 weeks', rushAvailable: false, rushFeePerPatch: 0 },
    { id: 'printed', name: 'Printed', enabled: true, minQty: 10, turnaround: '3–5 weeks', rushAvailable: false, rushFeePerPatch: 0 },
    { id: 'name', name: 'Name', enabled: true, minQty: 10, turnaround: '2–3 weeks', rushAvailable: false, rushFeePerPatch: 0 },
    { id: 'leather', name: 'Leather', enabled: true, minQty: 25, turnaround: '2–3 weeks', rushAvailable: false, rushFeePerPatch: 0 },
  ],
  borders: [
    { id: 'merrowed', name: 'Merrowed Border', note: 'Classic stitched overlock edge (Recommended)', pricePerPatch: 0, enabled: true },
    { id: 'hot-cut', name: 'Hot Cut / Laser Cut', note: 'Crisp heat-sealed edge for custom die-cut shapes', pricePerPatch: 0, enabled: true },
  ],
  backings: [
    { id: 'no-backing', name: 'No Backing (Sew-On)', note: 'Standard cloth backing', pricePerPatch: 0, enabled: true },
    { id: 'pvc', name: 'PVC Backing', note: 'Stiffens patch cleanly (Free)', pricePerPatch: 0, enabled: true },
    { id: 'iron-on', name: 'Iron-On (Heat Seal)', note: 'Easy heat-press application', pricePerPatch: 0.15, enabled: true },
    { id: 'peel-stick', name: 'Peel & Stick', note: 'Temporary adhesive backing', pricePerPatch: 0.15, enabled: true },
    { id: 'velcro', name: 'Velcro (Hook & Loop)', note: 'Both hook & loop sides included', pricePerPatch: 0.45, enabled: true },
    { id: 'magnet', name: 'Magnet Backing', note: 'Removable magnetic hold', pricePerPatch: 0.50, enabled: true },
    { id: 'button-loop', name: 'Button Loop', note: 'Top loop for uniform buttons', pricePerPatch: 0.20, enabled: true },
    { id: 'safety-pin', name: 'Safety Pin', note: 'Attached pin back', pricePerPatch: 0.25, enabled: true },
    { id: 'clutch-pin', name: 'Clutch Pin', note: 'Butterfly clutch lapel pin', pricePerPatch: 0.35, enabled: true },
    { id: 'key-ring', name: 'Key Ring', note: 'Keychain loop hardware', pricePerPatch: 0.40, enabled: true },
  ],
  upgrades: [
    { id: 'glow-thread', name: 'Glow-in-the-dark Thread', pricePerPatch: 0.25, enabled: true },
    { id: 'metallic-thread', name: 'Metallic Gold / Silver Thread', pricePerPatch: 0.20, enabled: true },
    { id: 'neon-thread', name: 'Neon Thread', pricePerPatch: 0.15, enabled: true },
    { id: 'poly-bag', name: 'Individual Poly Bag', pricePerPatch: 0.10, enabled: true },
    { id: 'backing-card', name: 'Custom Backing Card', pricePerPatch: 0.35, enabled: true },
  ],
}

export const ALLOWED_SHAPES = [
  'Rectangle',
  'Circle / Oval',
  'Shield',
  'Hexagon',
  'Die-Cut Custom',
  'Custom',
]

const COVERAGE_MAP = new Map([
  ['minimum', 'minimum'],
  ['min', 'minimum'],
  ['50%', 'minimum'],
  ['50', 'minimum'],
  ['50% minimum', 'minimum'],
  ['50% minimum embroidery', 'minimum'],
  ['moderate', 'moderate'],
  ['mod', 'moderate'],
  ['75%', 'moderate'],
  ['75', 'moderate'],
  ['75% moderate', 'moderate'],
  ['75% moderate embroidery', 'moderate'],
  ['full', 'full'],
  ['100%', 'full'],
  ['100', 'full'],
  ['100% full', 'full'],
  ['100% full embroidery', 'full'],
])

export function canonicalizeCoverage(value) {
  if (typeof value !== 'string') return null
  const norm = value.trim().toLowerCase().replace(/\s+/g, ' ')
  if (!norm) return null
  return COVERAGE_MAP.get(norm) || null
}

const PVC_STYLE_MAP = new Map([
  ['2d', '2D'],
  ['2d relief', '2D'],
  ['2d molded pvc', '2D'],
  ['2d pvc', '2D'],
  ['3d', '3D'],
  ['3d relief', '3D'],
  ['3d molded pvc', '3D'],
  ['3d pvc', '3D'],
])

export function canonicalizePvcStyle(value) {
  if (typeof value !== 'string') return null
  const norm = value.trim().toLowerCase().replace(/\s+/g, ' ')
  if (!norm) return null
  return PVC_STYLE_MAP.get(norm) || null
}

const LEATHER_LABEL_TO_KEY = new Map(
  Object.entries(LEATHER_VARIANTS).map(([key, item]) => [
    item.label.trim().toLowerCase().replace(/[·/]/g, ' ').replace(/\s+/g, ' '),
    key,
  ]),
)

export function canonicalizeLeatherVariant(value) {
  if (typeof value !== 'string') return null
  const rawLower = value.trim().toLowerCase()
  if (!rawLower) return null

  if (Object.prototype.hasOwnProperty.call(LEATHER_VARIANTS, rawLower)) {
    return rawLower
  }

  const norm = rawLower.replace(/[·/]/g, ' ').replace(/\s+/g, ' ')
  if (LEATHER_LABEL_TO_KEY.has(norm)) {
    return LEATHER_LABEL_TO_KEY.get(norm)
  }

  const isFaux = /\bfaux\b/.test(norm)
  const isGenuine = /\bgenuine\b/.test(norm)
  if (isFaux === isGenuine) return null

  let imprint = null
  // Check color-fill / colorfill BEFORE debossed so 'Debossed w/ Color-Fill' does not misclassify.
  if (/color[\s-]*fill/.test(norm)) {
    imprint = 'colorfill'
  } else if (/\buv\b|uv printed/.test(norm)) {
    imprint = 'uv'
  } else if (/debossed|embossed/.test(norm)) {
    imprint = 'debossed'
  } else if (/engraved/.test(norm)) {
    imprint = 'engraved'
  }

  if (!imprint) return null

  const candidate = `${isGenuine ? 'genuine' : 'faux'}-${imprint}`
  return Object.prototype.hasOwnProperty.call(LEATHER_VARIANTS, candidate) ? candidate : null
}

function parseStrictNumber(value) {
  if (typeof value === 'number') {
    return Number.isFinite(value) ? value : null
  }
  if (typeof value === 'string') {
    const trimmed = value.trim()
    if (!trimmed) return null
    if (!/^[+-]?(?:\d+\.?\d*|\.\d+)$/.test(trimmed)) return null
    const parsed = Number(trimmed)
    return Number.isFinite(parsed) ? parsed : null
  }
  return null
}

export function lookupUnitPrice({
  patchType,
  coverage = 'minimum',
  pvcStyle,
  leatherVariant,
  sizeInches = 3,
  qty = 100,
} = {}) {
  let tiers = EMBROIDERED_QTY_TIERS
  let rows = EMBROIDERED_COVERAGE_TABLES[canonicalizeCoverage(coverage) || 'minimum'] || EMBROIDERED_MINIMUM_ROWS

  if (patchType === 'woven') {
    tiers = EMBROIDERED_QTY_TIERS
    rows = WOVEN_ROWS
  } else if (patchType === 'pvc') {
    const hasPvcStyle = typeof pvcStyle === 'string' && pvcStyle.trim() !== ''
    const styleSource = hasPvcStyle ? pvcStyle : typeof coverage === 'string' ? coverage : ''
    const resolvedStyle = canonicalizePvcStyle(styleSource) || '2D'
    tiers = PVC_QTY_TIERS
    rows = resolvedStyle === '3D' ? PVC_3D_ROWS : PVC_2D_ROWS
  } else if (patchType === 'printed') {
    tiers = EMBROIDERED_QTY_TIERS
    rows = PRINTED_ROWS
  } else if (patchType === 'name') {
    tiers = NAME_QTY_TIERS
    rows = NAME_ROWS
  } else if (patchType === 'leather') {
    const hasVariant = typeof leatherVariant === 'string' && leatherVariant.trim() !== ''
    const variantSource = hasVariant ? leatherVariant : typeof coverage === 'string' ? coverage : ''
    const resolvedVariant = canonicalizeLeatherVariant(variantSource) || 'faux-engraved'
    tiers = LEATHER_QTY_TIERS
    rows = LEATHER_VARIANTS[resolvedVariant]?.rows || LEATHER_FAUX_ENGRAVED_ROWS
  }

  const parsedSize = parseStrictNumber(sizeInches)
  const numericSize = parsedSize !== null ? parsedSize : 3
  const availableSizes = Object.keys(rows).map(Number).sort((a, b) => a - b)
  const matchedSize = availableSizes.find((s) => s >= numericSize) ?? availableSizes[availableSizes.length - 1]
  const sizeKey = matchedSize.toFixed(2)
  const prices = rows[sizeKey]

  const parsedQty = parseStrictNumber(qty)
  const numericQty = parsedQty !== null ? parsedQty : 100
  let tierIdx = 0
  for (let i = 0; i < tiers.length; i++) {
    if (numericQty >= tiers[i]) tierIdx = i
  }

  return prices[tierIdx]
}

function failPricing(error) {
  return { ok: false, error }
}

function isPlainObject(value) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false
  const proto = Object.getPrototypeOf(value)
  return proto === Object.prototype || proto === null
}

function findEnabledCatalogItem(list, input, categoryLabel) {
  if (typeof input !== 'string') {
    return { item: null, error: `Invalid ${categoryLabel} selection.` }
  }
  const needle = input.trim().toLowerCase()
  if (!needle) {
    return { item: null, error: `${categoryLabel} selection is required.` }
  }
  const found = list.find(
    (entry) =>
      entry &&
      typeof entry.id === 'string' &&
      typeof entry.name === 'string' &&
      (entry.id.trim().toLowerCase() === needle || entry.name.trim().toLowerCase() === needle),
  )
  if (!found) {
    return { item: null, error: `Unknown ${categoryLabel}: "${input.trim()}".` }
  }
  if (found.enabled !== true) {
    return { item: null, error: `${categoryLabel} "${found.name}" is currently disabled.` }
  }
  return { item: found, error: null }
}

export function calculateOrderPricing({
  catalog,
  patchType,
  width,
  height,
  qty,
  coverage,
  pvcStyle,
  leatherVariant,
  border,
  backing,
  upgrades,
  rush = false,
  shape = 'Custom',
} = {}) {
  const activeCatalog = catalog === undefined ? DEFAULT_CATALOG_CONFIG : catalog
  if (
    !isPlainObject(activeCatalog) ||
    !Array.isArray(activeCatalog.patchTypes) ||
    activeCatalog.patchTypes.length === 0 ||
    !Array.isArray(activeCatalog.borders) ||
    activeCatalog.borders.length === 0 ||
    !Array.isArray(activeCatalog.backings) ||
    activeCatalog.backings.length === 0 ||
    (activeCatalog.upgrades !== undefined && !Array.isArray(activeCatalog.upgrades))
  ) {
    return failPricing('Invalid or incomplete catalog configuration.')
  }

  if (typeof patchType !== 'string' || !patchType.trim()) {
    return failPricing('Patch type is required.')
  }
  const patchNeedle = patchType.trim().toLowerCase()
  const typeConfig = activeCatalog.patchTypes.find(
    (entry) =>
      entry &&
      typeof entry.id === 'string' &&
      entry.id.trim().toLowerCase() === patchNeedle,
  )
  if (!typeConfig || !Object.prototype.hasOwnProperty.call(PATCH_PRICING_META, typeConfig.id)) {
    return failPricing(`Unsupported patch type: "${patchType.trim()}".`)
  }
  if (typeConfig.enabled !== true) {
    return failPricing(`Patch type "${typeConfig.name || typeConfig.id}" is currently disabled.`)
  }

  let normalizedShape = 'Custom'
  if (shape !== undefined && shape !== null) {
    if (typeof shape !== 'string') {
      return failPricing('Invalid patch shape.')
    }
    const trimmedShape = shape.trim()
    if (!ALLOWED_SHAPES.includes(trimmedShape)) {
      return failPricing(`Unsupported patch shape: "${trimmedShape}".`)
    }
    normalizedShape = trimmedShape
  }

  const parsedWidth = parseStrictNumber(width)
  const parsedHeight = parseStrictNumber(height)
  if (parsedWidth === null || parsedWidth < 0.5 || parsedWidth > 24.0) {
    return failPricing('Width must be a finite number between 0.50 and 24.00 inches.')
  }
  if (parsedHeight === null || parsedHeight < 0.5 || parsedHeight > 24.0) {
    return failPricing('Height must be a finite number between 0.50 and 24.00 inches.')
  }

  const wNorm = Number(parsedWidth.toFixed(2))
  const hNorm = Number(parsedHeight.toFixed(2))
  const widthStr = wNorm.toFixed(2)
  const heightStr = hNorm.toFixed(2)
  const size = Number(((wNorm + hNorm) / 2).toFixed(2))

  const parsedQty = parseStrictNumber(qty)
  if (parsedQty === null || !Number.isInteger(parsedQty)) {
    return failPricing('Quantity must be a finite integer.')
  }
  const minQty =
    Number.isInteger(typeConfig.minQty) && typeConfig.minQty >= 1
      ? typeConfig.minQty
      : PATCH_PRICING_META[typeConfig.id].defaultMinQty
  if (parsedQty < minQty) {
    return failPricing(`Minimum quantity for ${typeConfig.name || typeConfig.id} patches is ${minQty}.`)
  }
  if (parsedQty > 1000000) {
    return failPricing('Quantity cannot exceed 1,000,000.')
  }

  if (rush !== undefined && rush !== null && typeof rush !== 'boolean') {
    return failPricing('Rush flag must be a boolean.')
  }
  const isRush = rush === true
  if (isRush && typeConfig.rushAvailable !== true) {
    return failPricing('Rush turnaround is not available for this patch type.')
  }
  let rushFee = 0.45
  if (typeConfig.rushFeePerPatch !== undefined && typeConfig.rushFeePerPatch !== null) {
    const parsedRushFee = parseStrictNumber(typeConfig.rushFeePerPatch)
    if (parsedRushFee === null || parsedRushFee < 0 || parsedRushFee > 500) {
      return failPricing('Invalid rush fee configuration in catalog.')
    }
    rushFee = parsedRushFee
  }
  const rushExtra = isRush ? rushFee : 0

  if (coverage !== undefined && coverage !== null && typeof coverage !== 'string') {
    return failPricing('Invalid coverage/finish option.')
  }

  let covArg
  let resolvedPvcStyle = null
  let resolvedLeatherVariant = null
  let finalCoverage

  if (typeConfig.id === 'embroidered') {
    if (coverage === undefined || coverage === null || coverage.trim() === '') {
      covArg = 'minimum'
    } else {
      covArg = canonicalizeCoverage(coverage)
      if (!covArg) {
        return failPricing('Invalid embroidery coverage selection.')
      }
    }
    finalCoverage = covArg
  } else if (typeConfig.id === 'pvc') {
    if (pvcStyle !== undefined && pvcStyle !== null && typeof pvcStyle !== 'string') {
      return failPricing('Invalid PVC style.')
    }
    const trimmedPvcStyle = typeof pvcStyle === 'string' ? pvcStyle.trim() : ''
    const trimmedCoverage = typeof coverage === 'string' ? coverage.trim() : ''
    const hasPvcStyle = trimmedPvcStyle !== ''
    const hasCoverage = trimmedCoverage !== ''
    const coverageIsStandard = hasCoverage && trimmedCoverage.toLowerCase() === 'standard'

    if (hasPvcStyle) {
      resolvedPvcStyle = canonicalizePvcStyle(trimmedPvcStyle)
      if (!resolvedPvcStyle) {
        return failPricing('Invalid PVC relief style selection.')
      }
      if (hasCoverage && !coverageIsStandard) {
        const covStyle = canonicalizePvcStyle(trimmedCoverage)
        if (!covStyle || covStyle !== resolvedPvcStyle) {
          return failPricing('Conflicting PVC coverage and style selection.')
        }
      }
    } else if (hasCoverage && !coverageIsStandard) {
      resolvedPvcStyle = canonicalizePvcStyle(trimmedCoverage)
      if (!resolvedPvcStyle) {
        return failPricing('Invalid PVC relief style selection.')
      }
    } else {
      resolvedPvcStyle = '2D'
    }
    finalCoverage = `${resolvedPvcStyle} Molded PVC`
  } else if (typeConfig.id === 'leather') {
    if (leatherVariant !== undefined && leatherVariant !== null && typeof leatherVariant !== 'string') {
      return failPricing('Invalid leather variant.')
    }
    const trimmedVariant = typeof leatherVariant === 'string' ? leatherVariant.trim() : ''
    const trimmedCoverage = typeof coverage === 'string' ? coverage.trim() : ''
    const hasVariant = trimmedVariant !== ''
    const hasCoverage = trimmedCoverage !== ''
    const coverageIsStandard = hasCoverage && trimmedCoverage.toLowerCase() === 'standard'

    if (hasVariant) {
      resolvedLeatherVariant = canonicalizeLeatherVariant(trimmedVariant)
      if (!resolvedLeatherVariant) {
        return failPricing('Invalid leather variant selection.')
      }
      if (hasCoverage && !coverageIsStandard) {
        const covVariant = canonicalizeLeatherVariant(trimmedCoverage)
        if (!covVariant || covVariant !== resolvedLeatherVariant) {
          return failPricing('Conflicting leather coverage and variant selection.')
        }
      }
    } else if (hasCoverage && !coverageIsStandard) {
      resolvedLeatherVariant = canonicalizeLeatherVariant(trimmedCoverage)
      if (!resolvedLeatherVariant) {
        return failPricing('Invalid leather variant selection.')
      }
    } else {
      resolvedLeatherVariant = 'faux-engraved'
    }
    finalCoverage = LEATHER_VARIANTS[resolvedLeatherVariant].label
  } else {
    const defaultFinish = PATCH_PRICING_META[typeConfig.id].defaultFinish
    if (coverage === undefined || coverage === null || coverage.trim() === '') {
      finalCoverage = defaultFinish
    } else {
      const norm = coverage.trim().toLowerCase()
      if (norm === 'standard' || norm === defaultFinish.toLowerCase()) {
        finalCoverage = defaultFinish
      } else {
        return failPricing(`Invalid finish selection for ${typeConfig.name || typeConfig.id} patches.`)
      }
    }
  }

  let matchedBorder
  if (border === undefined) {
    matchedBorder = activeCatalog.borders.find((b) => b && b.enabled === true)
    if (!matchedBorder) {
      return failPricing('No enabled border options available in catalog.')
    }
  } else {
    const borderMatch = findEnabledCatalogItem(activeCatalog.borders, border, 'border')
    if (borderMatch.error) return failPricing(borderMatch.error)
    matchedBorder = borderMatch.item
  }

  let matchedBacking
  if (backing === undefined) {
    matchedBacking =
      activeCatalog.backings.find((b) => b && b.id === 'no-backing' && b.enabled === true) ||
      activeCatalog.backings.find((b) => b && b.enabled === true)
    if (!matchedBacking) {
      return failPricing('No enabled backing options available in catalog.')
    }
  } else {
    const backingMatch = findEnabledCatalogItem(activeCatalog.backings, backing, 'backing')
    if (backingMatch.error) return failPricing(backingMatch.error)
    matchedBacking = backingMatch.item
  }

  const catalogUpgrades = Array.isArray(activeCatalog.upgrades) ? activeCatalog.upgrades : []
  const matchedUpgrades = []
  if (upgrades !== undefined && upgrades !== null) {
    if (!Array.isArray(upgrades)) {
      return failPricing('Upgrades must be an array.')
    }
    if (upgrades.length > 10) {
      return failPricing('A maximum of 10 upgrades may be selected.')
    }
    const seenUpgradeIds = new Set()
    for (const u of upgrades) {
      const upgradeMatch = findEnabledCatalogItem(catalogUpgrades, u, 'upgrade')
      if (upgradeMatch.error) return failPricing(upgradeMatch.error)
      if (!seenUpgradeIds.has(upgradeMatch.item.id)) {
        seenUpgradeIds.add(upgradeMatch.item.id)
        matchedUpgrades.push(upgradeMatch.item)
      }
    }
  }

  const baseUnitPrice = lookupUnitPrice({
    patchType: typeConfig.id,
    coverage: covArg,
    pvcStyle: resolvedPvcStyle,
    leatherVariant: resolvedLeatherVariant,
    sizeInches: size,
    qty: parsedQty,
  })

  if (
    typeof matchedBorder.pricePerPatch !== 'number' ||
    !Number.isFinite(matchedBorder.pricePerPatch) ||
    matchedBorder.pricePerPatch < 0 ||
    matchedBorder.pricePerPatch > 500
  ) {
    return failPricing('Invalid border price configuration in catalog.')
  }
  if (
    typeof matchedBacking.pricePerPatch !== 'number' ||
    !Number.isFinite(matchedBacking.pricePerPatch) ||
    matchedBacking.pricePerPatch < 0 ||
    matchedBacking.pricePerPatch > 500
  ) {
    return failPricing('Invalid backing price configuration in catalog.')
  }
  let upgradesExtra = 0
  for (const u of matchedUpgrades) {
    if (
      typeof u.pricePerPatch !== 'number' ||
      !Number.isFinite(u.pricePerPatch) ||
      u.pricePerPatch < 0 ||
      u.pricePerPatch > 500
    ) {
      return failPricing('Invalid upgrade price configuration in catalog.')
    }
    upgradesExtra += u.pricePerPatch
  }

  const borderExtra = matchedBorder.pricePerPatch
  const backingExtra = matchedBacking.pricePerPatch

  const unitPrice = Number((baseUnitPrice + borderExtra + backingExtra + upgradesExtra + rushExtra).toFixed(2))
  const totalPrice = Number((unitPrice * parsedQty).toFixed(2))

  if (!Number.isFinite(unitPrice) || unitPrice <= 0 || !Number.isFinite(totalPrice) || totalPrice <= 0) {
    return failPricing('Calculated order pricing is invalid.')
  }

  return {
    ok: true,
    data: {
      width: widthStr,
      height: heightStr,
      size,
      qty: parsedQty,
      patchType: typeConfig.id,
      patchTypeName: typeConfig.name,
      shape: normalizedShape,
      coverage: finalCoverage,
      pvcStyle: resolvedPvcStyle,
      leatherVariant: resolvedLeatherVariant,
      border: matchedBorder.name,
      borderId: matchedBorder.id,
      backing: matchedBacking.name,
      backingId: matchedBacking.id,
      upgrades: matchedUpgrades.map((u) => u.name),
      upgradeIds: matchedUpgrades.map((u) => u.id),
      rush: isRush,
      baseUnitPrice,
      unitPrice,
      totalPrice,
      minQty,
      turnaround: typeConfig.turnaround || '',
    },
  }
}
