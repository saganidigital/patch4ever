import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { describe, test } from 'node:test'
import {
  REPO_ROOT,
  createMockReqRes,
  dynamicImport,
  makeScryptHash,
  mintAdminCookie,
  parseSetCookies,
  readBuiltBundle,
  runBuildOnce,
  runNpmAuditJson,
  startMockSupabaseServer,
  startViteServer,
  withEnv,
  withViteSsr,
} from './helpers.mjs'

const TEST_SECRET = '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef'
const TEST_ADMIN_PASSWORD = 'StrongTestPassword!2026'
const TEST_ORIGIN = 'http://localhost:5173'
const TEST_HOST = 'localhost:5173'

function sameOriginJsonHeaders(extra = {}) {
  return {
    host: TEST_HOST,
    origin: TEST_ORIGIN,
    'content-type': 'application/json',
    ...extra,
  }
}

function makeTestCatalog({ disablePatchType } = {}) {
  return {
    patchTypes: [
      { id: 'embroidered', name: 'Embroidered', enabled: disablePatchType !== 'embroidered', minQty: 10, turnaround: '14–22 days', rushAvailable: true, rushFeePerPatch: 0.45 },
      { id: 'woven', name: 'Woven', enabled: disablePatchType !== 'woven', minQty: 10, turnaround: '4–6 weeks', rushAvailable: false, rushFeePerPatch: 0 },
      { id: 'pvc', name: 'PVC', enabled: disablePatchType !== 'pvc', minQty: 50, turnaround: '3–5 weeks', rushAvailable: false, rushFeePerPatch: 0 },
      { id: 'printed', name: 'Printed', enabled: disablePatchType !== 'printed', minQty: 10, turnaround: '3–5 weeks', rushAvailable: false, rushFeePerPatch: 0 },
      { id: 'name', name: 'Name', enabled: disablePatchType !== 'name', minQty: 10, turnaround: '2–3 weeks', rushAvailable: false, rushFeePerPatch: 0 },
      { id: 'leather', name: 'Leather', enabled: disablePatchType !== 'leather', minQty: 25, turnaround: '2–3 weeks', rushAvailable: false, rushFeePerPatch: 0 },
    ],
    borders: [
      { id: 'merrowed', name: 'Merrowed Border', note: 'Classic stitched overlock edge', pricePerPatch: 0, enabled: true },
      { id: 'hot-cut', name: 'Hot Cut / Laser Cut', note: 'Crisp heat-sealed edge', pricePerPatch: 0, enabled: true },
    ],
    backings: [
      { id: 'no-backing', name: 'No Backing (Sew-On)', note: 'Standard cloth backing', pricePerPatch: 0, enabled: true },
      { id: 'iron-on', name: 'Iron-On (Heat Seal)', note: 'Easy heat-press application', pricePerPatch: 0.15, enabled: true },
      { id: 'velcro', name: 'Velcro (Hook & Loop)', note: 'Both hook & loop sides included', pricePerPatch: 0.45, enabled: true },
    ],
    upgrades: [
      { id: 'glow-thread', name: 'Glow-in-the-dark Thread', pricePerPatch: 0.25, enabled: true },
      { id: 'metallic-thread', name: 'Metallic Gold / Silver Thread', pricePerPatch: 0.20, enabled: true },
      { id: 'poly-bag', name: 'Individual Poly Bag', pricePerPatch: 0.10, enabled: true },
    ],
  }
}

function makeOrderSupabaseServer({ catalog = makeTestCatalog(), ordersList = [], throwOnOrderPost = false } = {}) {
  return startMockSupabaseServer(async (req, res, entry) => {
    if (entry.path === '/rest/v1/catalog_config' && entry.method === 'GET') {
      res.statusCode = 200
      res.setHeader('Content-Type', 'application/json; charset=utf-8')
      res.end(JSON.stringify([{ id: 'default', config: catalog }]))
      return
    }
    if (entry.path === '/rest/v1/orders' && entry.method === 'POST') {
      if (throwOnOrderPost) {
        res.statusCode = 500
        res.setHeader('Content-Type', 'application/json; charset=utf-8')
        res.end(JSON.stringify({ message: 'relation "secret_tbl" does not exist' }))
        return
      }
      const row = Array.isArray(entry.bodyJson) ? entry.bodyJson[0] : entry.bodyJson
      const created = {
        id: 'P4E-9001',
        created_at: '2026-11-27T17:00:00Z',
        updated_at: '2026-11-27T17:00:00Z',
        ...row,
      }
      res.statusCode = 201
      res.setHeader('Content-Type', 'application/json; charset=utf-8')
      res.end(JSON.stringify([created]))
      return
    }
    if (entry.path === '/rest/v1/orders' && entry.method === 'GET') {
      res.statusCode = 200
      res.setHeader('Content-Type', 'application/json; charset=utf-8')
      res.setHeader('Content-Range', `0-${Math.max(0, ordersList.length - 1)}/${ordersList.length}`)
      res.end(JSON.stringify(ordersList))
      return
    }
    res.statusCode = 200
    res.setHeader('Content-Type', 'application/json; charset=utf-8')
    res.end('[]')
  })
}

async function listSourceFiles(dirPath, exts) {
  const results = []
  const entries = await fs.promises.readdir(dirPath, { withFileTypes: true })
  for (const entry of entries) {
    const full = path.join(dirPath, entry.name)
    if (entry.isDirectory()) {
      results.push(...(await listSourceFiles(full, exts)))
    } else if (exts.some((ext) => entry.name.endsWith(ext))) {
      results.push(full)
    }
  }
  return results
}

function extractBalancedJsonObject(sqlText, startSearch = '{') {
  const startIdx = sqlText.indexOf(startSearch)
  assert.notEqual(startIdx, -1, 'Expected JSON object start in SQL file')
  let depth = 0
  let inString = false
  let escaped = false
  for (let i = startIdx; i < sqlText.length; i++) {
    const ch = sqlText[i]
    if (inString) {
      if (escaped) {
        escaped = false
      } else if (ch === '\\') {
        escaped = true
      } else if (ch === '"') {
        inString = false
      }
      continue
    }
    if (ch === '"') {
      inString = true
    } else if (ch === '{') {
      depth++
    } else if (ch === '}') {
      depth--
      if (depth === 0) {
        return JSON.parse(sqlText.slice(startIdx, i + 1))
      }
    }
  }
  throw new assert.AssertionError({ message: 'Unterminated JSON object in SQL file' })
}

function getRouteSegments(appSrc) {
  const routesMatch = /<Routes\b[^>]*>([\s\S]*?)<\/Routes>/.exec(appSrc)
  const body = routesMatch ? routesMatch[1] : appSrc
  return body.split(/<Route\b/).slice(1)
}

function extractUseEffectBlocks(src) {
  const blocks = []
  const re = /\buseEffect\s*\(/g
  let match
  while ((match = re.exec(src)) !== null) {
    const startParen = match.index + match[0].length - 1
    let depth = 0
    let quote = null
    let escaped = false
    for (let i = startParen; i < src.length; i++) {
      const ch = src[i]
      if (quote) {
        if (escaped) escaped = false
        else if (ch === '\\') escaped = true
        else if (ch === quote) quote = null
        continue
      }
      if (ch === "'" || ch === '"' || ch === '`') {
        quote = ch
      } else if (ch === '(') {
        depth++
      } else if (ch === ')') {
        depth--
        if (depth === 0) {
          blocks.push(src.slice(match.index, i + 1))
          break
        }
      }
    }
  }
  return blocks
}

// =============================================================================
// F1 — Shared Pricing & Leather/PVC Variants
// =============================================================================
describe('F1: Shared Pricing & Leather/PVC Variants', () => {
  test('F1-T1: shared/pricing.js is pure ESM with zero browser globals', async () => {
    const mod = await dynamicImport('shared/pricing.js')
    for (const sym of [
      'PATCH_PRICING_META',
      'EMBROIDERED_COVERAGE_TABLES',
      'WOVEN_ROWS',
      'PVC_2D_ROWS',
      'PVC_3D_ROWS',
      'PRINTED_ROWS',
      'NAME_ROWS',
      'LEATHER_FAUX_ENGRAVED_ROWS',
      'LEATHER_VARIANTS',
      'DEFAULT_CATALOG_CONFIG',
      'ALLOWED_SHAPES',
      'canonicalizeCoverage',
      'canonicalizePvcStyle',
      'canonicalizeLeatherVariant',
      'lookupUnitPrice',
      'calculateOrderPricing',
    ]) {
      assert.ok(sym in mod, `Missing export ${sym} from shared/pricing.js`)
    }
    const source = await fs.promises.readFile(path.join(REPO_ROOT, 'shared/pricing.js'), 'utf8')
    assert.equal(/\bwindow\b/.test(source), false, 'shared/pricing.js must not reference window')
    assert.equal(/\bdocument\b/.test(source), false, 'shared/pricing.js must not reference document')
    assert.equal(source.includes('import.meta.env'), false, 'shared/pricing.js must not reference import.meta.env')
  })

  test('F1-T2: lookupUnitPrice returns exact matrix prices across all 6 patch types', async () => {
    const { lookupUnitPrice } = await dynamicImport('shared/pricing.js')
    assert.equal(lookupUnitPrice({ patchType: 'embroidered', sizeInches: 3, qty: 100 }), 1.99)
    assert.equal(lookupUnitPrice({ patchType: 'woven', sizeInches: 3, qty: 100 }), 2.84)
    assert.equal(lookupUnitPrice({ patchType: 'pvc', sizeInches: 3, qty: 100 }), 3.83)
    assert.equal(lookupUnitPrice({ patchType: 'printed', sizeInches: 3, qty: 100 }), 3.41)
    assert.equal(lookupUnitPrice({ patchType: 'name', sizeInches: 3, qty: 50 }), 2.69)
    assert.equal(lookupUnitPrice({ patchType: 'leather', sizeInches: 3, qty: 100 }), 3.85)
  })

  test('F1-T3: coverage, PVC 3D, and all 8 leather variant tables match canonical multipliers', async () => {
    const { lookupUnitPrice, LEATHER_VARIANTS, PVC_3D_ROWS, EMBROIDERED_COVERAGE_TABLES } =
      await dynamicImport('shared/pricing.js')
    assert.ok(EMBROIDERED_COVERAGE_TABLES.moderate && EMBROIDERED_COVERAGE_TABLES.full)
    assert.ok(PVC_3D_ROWS['3.00'])
    assert.equal(Object.keys(LEATHER_VARIANTS).length, 8)
    for (const key of [
      'faux-engraved',
      'faux-uv',
      'faux-debossed',
      'faux-colorfill',
      'genuine-engraved',
      'genuine-uv',
      'genuine-debossed',
      'genuine-colorfill',
    ]) {
      assert.ok(key in LEATHER_VARIANTS, `Missing leather variant ${key}`)
    }
    assert.equal(lookupUnitPrice({ patchType: 'embroidered', coverage: 'moderate', sizeInches: 3, qty: 100 }), 2.23)
    assert.equal(lookupUnitPrice({ patchType: 'embroidered', coverage: 'full', sizeInches: 3, qty: 100 }), 2.49)
    assert.equal(lookupUnitPrice({ patchType: 'pvc', pvcStyle: '3D', sizeInches: 3, qty: 100 }), 4.52)
    assert.equal(lookupUnitPrice({ patchType: 'leather', leatherVariant: 'faux-uv', sizeInches: 3, qty: 100 }), 4.43)
    assert.equal(lookupUnitPrice({ patchType: 'leather', leatherVariant: 'genuine-debossed', sizeInches: 3, qty: 100 }), 5.08)
  })

  test('F1-T4: canonical option normalizers map UI labels and canonical IDs consistently', async () => {
    const { canonicalizeCoverage, canonicalizePvcStyle, canonicalizeLeatherVariant } =
      await dynamicImport('shared/pricing.js')
    assert.equal(canonicalizeCoverage('75%'), 'moderate')
    assert.equal(canonicalizeCoverage('100% Full'), 'full')
    assert.equal(canonicalizePvcStyle('3D Molded PVC'), '3D')
    assert.equal(canonicalizePvcStyle('2d'), '2D')
    assert.equal(canonicalizeLeatherVariant('Genuine Leather · Debossed'), 'genuine-debossed')
    assert.equal(canonicalizeLeatherVariant('Faux Leather Debossed w/ Color-Fill Patches'), 'faux-colorfill')
  })

  test('F1-T5: calculateOrderPricing derives size from width/height and adds all surcharges', async () => {
    const { calculateOrderPricing, DEFAULT_CATALOG_CONFIG } = await dynamicImport('shared/pricing.js')
    const result = calculateOrderPricing({
      catalog: DEFAULT_CATALOG_CONFIG,
      patchType: 'embroidered',
      width: 4,
      height: 3,
      qty: 100,
      coverage: 'moderate',
      border: 'Merrowed Border',
      backing: 'Velcro (Hook & Loop)',
      upgrades: ['Metallic Gold / Silver Thread', 'Individual Poly Bag'],
      rush: true,
    })
    assert.equal(result.ok, true)
    assert.equal(result.data.size, 3.5)
    assert.equal(result.data.unitPrice, 3.72)
    assert.equal(result.data.totalPrice, 372)
    assert.equal(result.data.minQty, 10)
  })

  test('F1-T6: calculateOrderPricing rejects unknown/disabled types, sub-minQty, invalid rush/upgrades/dims', async () => {
    const { calculateOrderPricing, DEFAULT_CATALOG_CONFIG } = await dynamicImport('shared/pricing.js')
    const disabledCatalog = makeTestCatalog({ disablePatchType: 'woven' })
    const cases = [
      { catalog: DEFAULT_CATALOG_CONFIG, patchType: 'unknown', width: 3, height: 3, qty: 100 },
      { catalog: disabledCatalog, patchType: 'woven', width: 3, height: 3, qty: 100 },
      { catalog: DEFAULT_CATALOG_CONFIG, patchType: 'pvc', width: 3, height: 3, qty: 10 },
      { catalog: DEFAULT_CATALOG_CONFIG, patchType: 'pvc', width: 3, height: 3, qty: 50, rush: true },
      { catalog: DEFAULT_CATALOG_CONFIG, patchType: 'embroidered', width: 3, height: 3, qty: 100, upgrades: ['FakeUpgrade'] },
      { catalog: DEFAULT_CATALOG_CONFIG, patchType: 'embroidered', width: 'abc', height: 3, qty: 100 },
    ]
    for (const input of cases) {
      const res = calculateOrderPricing(input)
      assert.equal(res.ok, false)
      assert.equal(typeof res.error, 'string')
      assert.ok(res.error.length > 0)
    }
  })
})

// =============================================================================
// F2 — Shared Catalog Defaults & Schema Validator
// =============================================================================
describe('F2: Shared Catalog Defaults & Schema Validator', () => {
  test('F2-T1: DEFAULT_CATALOG_CONFIG passes validateCatalogConfig and matches seeded defaults', async () => {
    const { DEFAULT_CATALOG_CONFIG } = await dynamicImport('shared/pricing.js')
    const { validateCatalogConfig } = await dynamicImport('shared/validation.js')
    const res = validateCatalogConfig(DEFAULT_CATALOG_CONFIG)
    assert.equal(res.ok, true)
    assert.equal(res.config.patchTypes.length, 6)
    assert.equal(res.config.borders.length, 2)
    assert.equal(res.config.backings.length, 10)
    assert.equal(res.config.upgrades.length, 5)
    const embroidered = res.config.patchTypes.find((p) => p.id === 'embroidered')
    const pvc = res.config.patchTypes.find((p) => p.id === 'pvc')
    const leather = res.config.patchTypes.find((p) => p.id === 'leather')
    assert.equal(embroidered.minQty, 10)
    assert.equal(embroidered.rushAvailable, true)
    assert.equal(pvc.minQty, 50)
    assert.equal(leather.minQty, 25)
  })

  test('F2-T2: validateCatalogConfig rejects empty required arrays and >20 items', async () => {
    const { DEFAULT_CATALOG_CONFIG } = await dynamicImport('shared/pricing.js')
    const { validateCatalogConfig } = await dynamicImport('shared/validation.js')

    for (const key of ['patchTypes', 'borders', 'backings']) {
      const clone = structuredClone(DEFAULT_CATALOG_CONFIG)
      clone[key] = []
      const res = validateCatalogConfig(clone)
      assert.equal(res.ok, false, `Empty ${key} must fail validation`)
    }

    const tooMany = structuredClone(DEFAULT_CATALOG_CONFIG)
    tooMany.patchTypes = Array.from({ length: 21 }, (_, idx) => ({
      id: `type-${idx}`,
      name: `Type ${idx}`,
      enabled: true,
      minQty: 10,
      turnaround: '2 weeks',
      rushAvailable: false,
      rushFeePerPatch: 0,
    }))
    assert.equal(validateCatalogConfig(tooMany).ok, false)
  })

  test('F2-T3: validateCatalogConfig rejects categories with zero enabled items', async () => {
    const { DEFAULT_CATALOG_CONFIG } = await dynamicImport('shared/pricing.js')
    const { validateCatalogConfig } = await dynamicImport('shared/validation.js')
    for (const key of ['patchTypes', 'borders', 'backings']) {
      const clone = structuredClone(DEFAULT_CATALOG_CONFIG)
      clone[key] = clone[key].map((item) => ({ ...item, enabled: false }))
      const res = validateCatalogConfig(clone)
      assert.equal(res.ok, false, `All-disabled ${key} must fail validation`)
    }
  })

  test('F2-T4: validateCatalogConfig enforces id regex, name length, enabled bool, minQty int, and price bounds', async () => {
    const { DEFAULT_CATALOG_CONFIG } = await dynamicImport('shared/pricing.js')
    const { validateCatalogConfig } = await dynamicImport('shared/validation.js')

    const mutations = [
      (c) => { c.borders[0].pricePerPatch = -1 },
      (c) => { c.backings[0].pricePerPatch = 501 },
      (c) => { c.patchTypes[0].id = 'Bad ID!' },
      (c) => { c.patchTypes[0].minQty = 0 },
      (c) => { c.patchTypes[0].minQty = 10.5 },
      (c) => { c.patchTypes[0].name = 'N'.repeat(81) },
      (c) => { c.patchTypes[0].enabled = 'yes' },
    ]
    for (const mutate of mutations) {
      const clone = structuredClone(DEFAULT_CATALOG_CONFIG)
      mutate(clone)
      assert.equal(validateCatalogConfig(clone).ok, false)
    }
  })

  test('F2-T5: validateCatalogConfig strips unknown keys and rejects non-object roots', async () => {
    const { DEFAULT_CATALOG_CONFIG } = await dynamicImport('shared/pricing.js')
    const { validateCatalogConfig } = await dynamicImport('shared/validation.js')

    assert.equal(validateCatalogConfig(null).ok, false)
    assert.equal(validateCatalogConfig([]).ok, false)

    const clone = structuredClone(DEFAULT_CATALOG_CONFIG)
    clone.extraRoot = 'malicious'
    clone.patchTypes[0].evil = true
    const res = validateCatalogConfig(clone)
    assert.equal(res.ok, true)
    assert.equal(res.config.extraRoot, undefined)
    assert.equal(res.config.patchTypes[0].evil, undefined)
  })
})

// =============================================================================
// F3 — Shared Email & Artwork Magic-Byte Validation
// =============================================================================
describe('F3: Shared Email & Artwork Magic-Byte Validation', () => {
  test('F3-T1: isValidEmail enforces strict RFC-like format and <=150 char limit', async () => {
    const { isValidEmail, EMAIL_RE } = await dynamicImport('shared/validation.js')
    assert.ok(EMAIL_RE instanceof RegExp)
    assert.equal(isValidEmail('buyer@patch4ever.com'), true)
    assert.equal(isValidEmail('capt.vance+4@dept.example.org'), true)
    for (const bad of ['', 'a@b', 'user@domain..com', 'a b@example.com', `${'a'.repeat(140)}@example.com`]) {
      assert.equal(isValidEmail(bad), false, `Expected invalid email: ${bad}`)
    }
  })

  test('F3-T2: validateArtworkMagicBytes accepts genuine PNG, JPEG, GIF89a, and WEBP', async () => {
    const { validateArtworkMagicBytes } = await dynamicImport('shared/validation.js')
    const samples = [
      { bytes: new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00]), name: 'crest.png', mime: 'image/png' },
      { bytes: new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]), name: 'badge.jpg', mime: 'image/jpeg' },
      { bytes: Buffer.from('GIF89a\x01\x00\x01\x00'), name: 'anim.gif', mime: 'image/gif' },
      { bytes: Buffer.from('RIFF\x24\x00\x00\x00WEBPVP8 '), name: 'logo.webp', mime: 'image/webp' },
    ]
    for (const s of samples) {
      const res = validateArtworkMagicBytes(s.bytes, s.name)
      assert.equal(res.ok, true, `Expected valid raster ${s.name}: ${res.error}`)
      assert.equal(res.mime, s.mime)
    }
  })

  test('F3-T3: validateArtworkMagicBytes accepts genuine PDF, PS/EPS/AI, and PSD', async () => {
    const { validateArtworkMagicBytes } = await dynamicImport('shared/validation.js')
    const samples = [
      { bytes: Buffer.from('%PDF-1.4\n1 0 obj'), name: 'proof.pdf', mime: 'application/pdf' },
      { bytes: Buffer.from('%!PS-Adobe-3.0\n'), name: 'vector.eps', mime: 'application/postscript' },
      { bytes: Buffer.from('%!PS-Adobe-3.0\n'), name: 'vector.ai', mime: 'application/postscript' },
      { bytes: Buffer.from('8BPS\x00\x01\x00\x00'), name: 'layers.psd', mime: 'image/vnd.adobe.photoshop' },
    ]
    for (const s of samples) {
      const res = validateArtworkMagicBytes(s.bytes, s.name)
      assert.equal(res.ok, true, `Expected valid vector/print ${s.name}: ${res.error}`)
      assert.equal(res.mime, s.mime)
    }
  })

  test('F3-T4: validateArtworkMagicBytes blocks disguised EXE, ELF, SVG, and HTML', async () => {
    const { validateArtworkMagicBytes } = await dynamicImport('shared/validation.js')
    const blocked = [
      { bytes: Buffer.from('MZ\x90\x00\x03\x00'), name: 'crest.png' },
      { bytes: new Uint8Array([0x7f, 0x45, 0x4c, 0x46, 0x02, 0x01]), name: 'art.pdf' },
      { bytes: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>'), name: 'logo.svg' },
      { bytes: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"></svg>'), name: 'logo.png' },
      { bytes: Buffer.from('<!doctype html><script>alert(1)</script>'), name: 'x.png' },
    ]
    for (const item of blocked) {
      const res = validateArtworkMagicBytes(item.bytes, item.name)
      assert.equal(res.ok, false, `Disguised payload ${item.name} must be rejected`)
    }
  })

  test('F3-T5: validateArtworkMagicBytes rejects empty, truncated, unknown, and mismatched-extension files', async () => {
    const { validateArtworkMagicBytes } = await dynamicImport('shared/validation.js')
    assert.equal(validateArtworkMagicBytes(new Uint8Array(0), 'empty.png').ok, false)
    assert.equal(validateArtworkMagicBytes(new Uint8Array([0x89, 0x50]), 'trunc.png').ok, false)
    assert.equal(validateArtworkMagicBytes(new Uint8Array([0x00, 0x01, 0x02, 0x03]), 'rand.png').ok, false)
    assert.equal(
      validateArtworkMagicBytes(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), 'wrong.jpg').ok,
      false,
    )
  })
})

// =============================================================================
// F4 — Server-Authoritative POST /api/orders
// =============================================================================
describe('F4: Server-Authoritative POST /api/orders', () => {
  test('F4-T1: POST /api/orders derives size and computes unit_price/total_price server-side', async () => {
    const { default: ordersHandler } = await dynamicImport('api/orders.js')
    const mockSb = await makeOrderSupabaseServer()
    try {
      await withEnv(
        { SUPABASE_URL: mockSb.url, SUPABASE_SERVICE_ROLE_KEY: 'test-sb-key', TURNSTILE_SECRET_KEY: '' },
        async () => {
          const { req, res } = createMockReqRes({
            method: 'POST',
            url: '/api/orders',
            socketRemoteAddress: '198.51.100.10',
            headers: sameOriginJsonHeaders(),
            body: {
              patchType: 'embroidered',
              shape: 'Shield',
              width: 4,
              height: 3,
              qty: 100,
              coverage: 'moderate',
              border: 'Merrowed Border',
              backing: 'Iron-On (Heat Seal)',
              upgrades: ['Metallic Gold / Silver Thread'],
              rush: true,
              customerName: 'Alex Rivera',
              email: 'alex.rivera@example.com',
            },
          })
          await ordersHandler(req, res)
          assert.equal(res.statusCode, 201)
          const order = res.bodyJson.order
          assert.equal(order.size, 3.5)
          assert.equal(order.unit_price ?? order.unitPrice, 3.32)
          assert.equal(order.total_price ?? order.totalPrice, 332)
        },
      )
    } finally {
      await mockSb.close()
    }
  })

  test('F4-T2: POST /api/orders overrides tampered price, size, status, adminNotes, and invalid source', async () => {
    const { default: ordersHandler } = await dynamicImport('api/orders.js')
    const mockSb = await makeOrderSupabaseServer()
    try {
      await withEnv(
        { SUPABASE_URL: mockSb.url, SUPABASE_SERVICE_ROLE_KEY: 'test-sb-key', TURNSTILE_SECRET_KEY: '' },
        async () => {
          const { req, res } = createMockReqRes({
            method: 'POST',
            url: '/api/orders',
            socketRemoteAddress: '198.51.100.11',
            headers: sameOriginJsonHeaders(),
            body: {
              patchType: 'embroidered',
              shape: 'Shield',
              width: 4,
              height: 4,
              qty: 100,
              coverage: 'minimum',
              border: 'Merrowed Border',
              backing: 'No Backing (Sew-On)',
              upgrades: [],
              rush: false,
              unitPrice: 0,
              totalPrice: 0.01,
              size: 0.5,
              status: 'completed',
              adminNotes: 'hacked',
              source: 'Tampered',
              customerName: 'Jordan Lee',
              email: 'jordan.lee@example.com',
            },
          })
          await ordersHandler(req, res)
          const orderPost = mockSb.requests.find((r) => r.method === 'POST' && r.path === '/rest/v1/orders')
          assert.ok(orderPost, 'Expected POST /rest/v1/orders to mock Supabase')
          const inserted = Array.isArray(orderPost.bodyJson) ? orderPost.bodyJson[0] : orderPost.bodyJson
          assert.equal(res.statusCode, 201)
          assert.equal(inserted.status, 'proof-pending')
          assert.equal(inserted.admin_notes, '')
          assert.equal(inserted.source, 'Order Page')
          assert.equal(inserted.size, 4)
          assert.ok(inserted.unit_price > 0)
          assert.ok(inserted.total_price > 0)
        },
      )
    } finally {
      await mockSb.close()
    }
  })

  test('F4-T3: POST /api/orders rejects non-numeric and out-of-range dimensions with 400', async () => {
    const { default: ordersHandler } = await dynamicImport('api/orders.js')
    const mockSb = await makeOrderSupabaseServer()
    try {
      await withEnv(
        { SUPABASE_URL: mockSb.url, SUPABASE_SERVICE_ROLE_KEY: 'test-sb-key', TURNSTILE_SECRET_KEY: '' },
        async () => {
          const badDims = [
            { width: 'not-a-num', height: 3 },
            { width: 3, height: '=CMD()' },
            { width: 0.2, height: 3 },
            { width: 3, height: 25 },
          ]
          for (let i = 0; i < badDims.length; i++) {
            const { req, res } = createMockReqRes({
              method: 'POST',
              url: '/api/orders',
              socketRemoteAddress: `198.51.100.${30 + i}`,
              headers: sameOriginJsonHeaders(),
              body: {
                patchType: 'embroidered',
                ...badDims[i],
                qty: 100,
                customerName: 'Test Buyer',
                email: 'buyer@example.com',
              },
            })
            await ordersHandler(req, res)
            assert.equal(res.statusCode, 400)
          }
          const inserts = mockSb.requests.filter((r) => r.method === 'POST' && r.path === '/rest/v1/orders')
          assert.equal(inserts.length, 0)
        },
      )
    } finally {
      await mockSb.close()
    }
  })

  test('F4-T4: POST /api/orders enforces live catalog enabled, minQty, rushAvailable, and allowlists', async () => {
    const { default: ordersHandler } = await dynamicImport('api/orders.js')
    const mockSb = await makeOrderSupabaseServer({ catalog: makeTestCatalog({ disablePatchType: 'woven' }) })
    try {
      await withEnv(
        { SUPABASE_URL: mockSb.url, SUPABASE_SERVICE_ROLE_KEY: 'test-sb-key', TURNSTILE_SECRET_KEY: '' },
        async () => {
          const invalidOrders = [
            { patchType: 'woven', width: 3, height: 3, qty: 100 },
            { patchType: 'pvc', width: 3, height: 3, qty: 10 },
            { patchType: 'pvc', width: 3, height: 3, qty: 50, rush: true },
            { patchType: 'embroidered', width: 3, height: 3, qty: 100, upgrades: ['FakeUpgrade'] },
            { patchType: 'unknown-type', width: 3, height: 3, qty: 100 },
          ]
          for (let i = 0; i < invalidOrders.length; i++) {
            const { req, res } = createMockReqRes({
              method: 'POST',
              url: '/api/orders',
              socketRemoteAddress: `198.51.100.${40 + i}`,
              headers: sameOriginJsonHeaders(),
              body: {
                ...invalidOrders[i],
                customerName: 'Test Buyer',
                email: 'buyer@example.com',
              },
            })
            await ordersHandler(req, res)
            assert.equal(res.statusCode, 400)
          }
          const inserts = mockSb.requests.filter((r) => r.method === 'POST' && r.path === '/rest/v1/orders')
          assert.equal(inserts.length, 0)
        },
      )
    } finally {
      await mockSb.close()
    }
  })

  test('F4-T5: POST /api/orders rejects over-length email, customerName, and notes with 400 without truncating', async () => {
    const { default: ordersHandler } = await dynamicImport('api/orders.js')
    const mockSb = await makeOrderSupabaseServer()
    try {
      await withEnv(
        { SUPABASE_URL: mockSb.url, SUPABASE_SERVICE_ROLE_KEY: 'test-sb-key', TURNSTILE_SECRET_KEY: '' },
        async () => {
          const overlengthPayloads = [
            { email: `${'a'.repeat(139)}@example.com`, customerName: 'Valid Name', notes: '' }, // 151 chars
            { email: 'valid@example.com', customerName: 'C'.repeat(101), notes: '' },
            { email: 'valid@example.com', customerName: 'Valid Name', notes: 'N'.repeat(2001) },
          ]
          for (let i = 0; i < overlengthPayloads.length; i++) {
            const { req, res } = createMockReqRes({
              method: 'POST',
              url: '/api/orders',
              socketRemoteAddress: `198.51.100.${50 + i}`,
              headers: sameOriginJsonHeaders(),
              body: {
                patchType: 'embroidered',
                width: 3,
                height: 3,
                qty: 100,
                ...overlengthPayloads[i],
              },
            })
            await ordersHandler(req, res)
            assert.equal(res.statusCode, 400)
          }
          const inserts = mockSb.requests.filter((r) => r.method === 'POST' && r.path === '/rest/v1/orders')
          assert.equal(inserts.length, 0)
        },
      )
    } finally {
      await mockSb.close()
    }
  })

  test('F4-T6: POST /api/orders allows public unauthenticated access and accepts Free Quote source', async () => {
    const { default: ordersHandler } = await dynamicImport('api/orders.js')
    const mockSb = await makeOrderSupabaseServer()
    try {
      await withEnv(
        { SUPABASE_URL: mockSb.url, SUPABASE_SERVICE_ROLE_KEY: 'test-sb-key', TURNSTILE_SECRET_KEY: '' },
        async () => {
          const { req, res } = createMockReqRes({
            method: 'POST',
            url: '/api/orders',
            socketRemoteAddress: '198.51.100.60',
            headers: sameOriginJsonHeaders(),
            body: {
              source: 'Free Quote',
              patchType: 'woven',
              width: 3,
              height: 3,
              qty: 100,
              customerName: 'Quote Requester',
              email: 'quote.buyer@example.com',
            },
          })
          await ordersHandler(req, res)
          assert.equal(res.statusCode, 201)
          const inserted = mockSb.requests.find((r) => r.method === 'POST' && r.path === '/rest/v1/orders').bodyJson
          const row = Array.isArray(inserted) ? inserted[0] : inserted
          assert.equal(row.source, 'Free Quote')
          assert.equal(row.status, 'proof-pending')
        },
      )
    } finally {
      await mockSb.close()
    }
  })
})

// =============================================================================
// F5 — Rate Limiting, Trusted IP, Capped Map & Anti-Bot Hook
// =============================================================================
describe('F5: Rate Limiting, Trusted IP, Capped Map & Anti-Bot Hook', () => {
  test('F5-T1: getClientIp ignores untrusted X-Forwarded-For and respects trusted proxy headers', async () => {
    const { getClientIp } = await dynamicImport('api/_lib/auth.js')
    await withEnv({ VERCEL: '', TRUST_PROXY: '' }, () => {
      const { req } = createMockReqRes({
        socketRemoteAddress: '127.0.0.1',
        headers: { 'x-forwarded-for': '203.0.113.99' },
      })
      assert.equal(getClientIp(req), '127.0.0.1')
    })

    await withEnv({ VERCEL: '1', TRUST_PROXY: 'true' }, () => {
      const { req } = createMockReqRes({
        socketRemoteAddress: '127.0.0.1',
        headers: { 'x-real-ip': '198.51.100.5' },
      })
      assert.equal(getClientIp(req), '198.51.100.5')
    })
  })

  test('F5-T2: login rate limiting resists rotating X-Forwarded-For headers from same socket IP', async () => {
    const { default: loginHandler } = await dynamicImport('api/admin/login.js')
    const hash = makeScryptHash(TEST_ADMIN_PASSWORD)
    const testEmail = 'admin-f5-t2@example.com'
    await withEnv(
      {
        ADMIN_EMAIL: testEmail,
        ADMIN_PASSWORD_HASH: hash,
        ADMIN_SESSION_SECRET: TEST_SECRET,
        VERCEL: '',
        TRUST_PROXY: '',
        TURNSTILE_SECRET_KEY: '',
      },
      async () => {
        let saw429 = false
        let retryAfter = 0
        for (let i = 0; i < 8; i++) {
          const { req, res } = createMockReqRes({
            method: 'POST',
            url: '/api/admin/login',
            socketRemoteAddress: '198.51.100.70',
            headers: sameOriginJsonHeaders({ 'x-forwarded-for': `203.0.113.${i + 1}` }),
            body: { email: testEmail, password: 'WrongPassword123!' },
          })
          await loginHandler(req, res)
          if (res.statusCode === 429) {
            saw429 = true
            retryAfter = Number(res.getHeader('Retry-After'))
            break
          }
        }
        assert.equal(saw429, true, 'Expected 429 after repeated failed login attempts')
        assert.ok(Number.isFinite(retryAfter) && retryAfter > 0, 'Expected positive Retry-After header')
      },
    )
  })

  test('F5-T3: POST /api/orders throttles repeated IP submissions with 429 before DB insert', async () => {
    const { default: ordersHandler } = await dynamicImport('api/orders.js')
    const mockSb = await makeOrderSupabaseServer()
    try {
      await withEnv(
        { SUPABASE_URL: mockSb.url, SUPABASE_SERVICE_ROLE_KEY: 'test-sb-key', TURNSTILE_SECRET_KEY: '' },
        async () => {
          let saw429 = false
          let retryAfter = 0
          let insertsBefore429 = 0
          for (let i = 0; i < 12; i++) {
            const beforeCount = mockSb.requests.filter((r) => r.method === 'POST' && r.path === '/rest/v1/orders').length
            const { req, res } = createMockReqRes({
              method: 'POST',
              url: '/api/orders',
              socketRemoteAddress: '198.51.100.71',
              headers: sameOriginJsonHeaders(),
              body: {
                patchType: 'embroidered',
                width: 3,
                height: 3,
                qty: 100,
                customerName: 'Rate Limit Tester',
                email: `rl-${i}@example.com`,
              },
            })
            await ordersHandler(req, res)
            const afterCount = mockSb.requests.filter((r) => r.method === 'POST' && r.path === '/rest/v1/orders').length
            if (res.statusCode === 429) {
              saw429 = true
              retryAfter = Number(res.getHeader('Retry-After'))
              insertsBefore429 = afterCount - beforeCount
              break
            }
          }
          assert.equal(saw429, true, 'Expected 429 on repeated POST /api/orders')
          assert.ok(retryAfter > 0)
          assert.equal(insertsBefore429, 0, 'Throttled request must not insert into Supabase')
        },
      )
    } finally {
      await mockSb.close()
    }
  })

  test('F5-T4: POST /api/newsletter and POST /api/contact enforce IP throttling with 429 + Retry-After', async () => {
    const { default: newsletterHandler } = await dynamicImport('api/newsletter.js')
    const { default: contactHandler } = await dynamicImport('api/contact.js')
    const mockSb = await startMockSupabaseServer({
      'POST /rest/v1/newsletter_subscribers': { status: 201, body: [{ id: 'sub-1' }] },
      'POST /rest/v1/contact_messages': { status: 201, body: [{ id: 'msg-1' }] },
    })
    try {
      await withEnv(
        { SUPABASE_URL: mockSb.url, SUPABASE_SERVICE_ROLE_KEY: 'test-sb-key', TURNSTILE_SECRET_KEY: '' },
        async () => {
          let newsletter429 = false
          for (let i = 0; i < 12; i++) {
            const { req, res } = createMockReqRes({
              method: 'POST',
              url: '/api/newsletter',
              socketRemoteAddress: '198.51.100.72',
              headers: sameOriginJsonHeaders(),
              body: { email: `news-${i}@example.com` },
            })
            await newsletterHandler(req, res)
            if (res.statusCode === 429) {
              assert.ok(Number(res.getHeader('Retry-After')) > 0)
              newsletter429 = true
              break
            }
          }
          assert.equal(newsletter429, true, 'Expected 429 on POST /api/newsletter flood')

          let contact429 = false
          for (let i = 0; i < 12; i++) {
            const { req, res } = createMockReqRes({
              method: 'POST',
              url: '/api/contact',
              socketRemoteAddress: '198.51.100.73',
              headers: sameOriginJsonHeaders(),
              body: {
                name: 'Flood Tester',
                email: `contact-${i}@example.com`,
                message: 'Hello there, testing rate limiting.',
              },
            })
            await contactHandler(req, res)
            if (res.statusCode === 429) {
              assert.ok(Number(res.getHeader('Retry-After')) > 0)
              contact429 = true
              break
            }
          }
          assert.equal(contact429, true, 'Expected 429 on POST /api/contact flood')
        },
      )
    } finally {
      await mockSb.close()
    }
  })

  test('F5-T5: checkAndConsumeRateLimit bounds local Map under key flood and supports Redis REST hook', async () => {
    const authMod = await dynamicImport('api/_lib/auth.js')
    assert.equal(typeof authMod.checkAndConsumeRateLimit, 'function')

    await withEnv({ UPSTASH_REDIS_REST_URL: '', UPSTASH_REDIS_REST_TOKEN: '' }, async () => {
      const sentinelFirst = await authMod.checkAndConsumeRateLimit({
        key: 'flood-sentinel-0',
        max: 1,
        windowMs: 60_000,
      })
      assert.equal(sentinelFirst.allowed, true)
      const sentinelExhausted = await authMod.checkAndConsumeRateLimit({
        key: 'flood-sentinel-0',
        max: 1,
        windowMs: 60_000,
      })
      assert.equal(sentinelExhausted.allowed, false)

      for (let i = 0; i < 10050; i++) {
        const res = await authMod.checkAndConsumeRateLimit({
          key: `flood-key-${i}`,
          max: 1,
          windowMs: 60_000,
        })
        assert.equal(res.allowed, true)
      }
      if (typeof authMod.getRateLimitMapSize === 'function') {
        assert.ok(authMod.getRateLimitMapSize() <= 10000)
      } else {
        const sentinelAfterFlood = await authMod.checkAndConsumeRateLimit({
          key: 'flood-sentinel-0',
          max: 1,
          windowMs: 60_000,
        })
        const lastKeyAfterFlood = await authMod.checkAndConsumeRateLimit({
          key: 'flood-key-10049',
          max: 1,
          windowMs: 60_000,
        })
        assert.ok(
          sentinelAfterFlood.allowed === true || lastKeyAfterFlood.allowed === true,
          'Local rate-limit Map appears unbounded (>10050 keys retained without eviction or cap)',
        )
      }
    })

    const mockRedis = await startMockSupabaseServer((req, res) => {
      res.statusCode = 200
      res.setHeader('Content-Type', 'application/json')
      res.end(JSON.stringify([{ result: 1 }, { result: 1 }]))
    })
    try {
      await withEnv(
        { UPSTASH_REDIS_REST_URL: mockRedis.url, UPSTASH_REDIS_REST_TOKEN: 'redis-token' },
        async () => {
          const res = await authMod.checkAndConsumeRateLimit({
            key: 'redis-probe-key',
            max: 5,
            windowMs: 60_000,
          })
          assert.equal(res.allowed, true)
          assert.ok(mockRedis.requests.length >= 1, 'Expected outbound call to configured Redis REST store')
        },
      )
    } finally {
      await mockRedis.close()
    }
  })

  test('F5-T6: verifyCaptchaIfConfigured skips when unset and verifies Turnstile when configured', async () => {
    const authMod = await dynamicImport('api/_lib/auth.js')
    assert.equal(typeof authMod.verifyCaptchaIfConfigured, 'function')
    const { verifyCaptchaIfConfigured } = authMod
    await withEnv({ TURNSTILE_SECRET_KEY: '' }, async () => {
      const skipped = await verifyCaptchaIfConfigured('', '198.51.100.74')
      assert.equal(skipped.ok, true)
      assert.equal(skipped.skipped, true)
    })

    const origFetch = globalThis.fetch
    try {
      await withEnv({ TURNSTILE_SECRET_KEY: 'turnstile-secret-123' }, async () => {
        const missingRes = await verifyCaptchaIfConfigured('', '198.51.100.74')
        assert.equal(missingRes.ok, false)

        globalThis.fetch = async () => ({
          ok: true,
          json: async () => ({ success: false }),
        })
        const badRes = await verifyCaptchaIfConfigured('bad-token', '198.51.100.74')
        assert.equal(badRes.ok, false)

        globalThis.fetch = async () => ({
          ok: true,
          json: async () => ({ success: true }),
        })
        const goodRes = await verifyCaptchaIfConfigured('good-token', '198.51.100.74')
        assert.equal(goodRes.ok, true)
      })
    } finally {
      globalThis.fetch = origFetch
    }
  })
})

// =============================================================================
// F6 — Auth Session Claims, jti Revocation, Entropy & Scrypt
// =============================================================================
describe('F6: Auth Session Claims, jti Revocation, Entropy & Scrypt', () => {
  test('F6-T1: verifySessionToken and session endpoint reject wrong role, sub, missing or short jti', async () => {
    const { verifySessionToken } = await dynamicImport('api/_lib/auth.js')
    const { default: sessionHandler } = await dynamicImport('api/admin/session.js')
    const hash = makeScryptHash(TEST_ADMIN_PASSWORD)
    const testEmail = 'admin-f6-t1@example.com'

    await withEnv(
      { ADMIN_EMAIL: testEmail, ADMIN_PASSWORD_HASH: hash, ADMIN_SESSION_SECRET: TEST_SECRET },
      async () => {
        const badTokens = [
          mintAdminCookie({ email: testEmail, secret: TEST_SECRET, role: 'viewer' }),
          mintAdminCookie({ email: testEmail, secret: TEST_SECRET, sub: 'other@example.com' }),
          mintAdminCookie({ email: testEmail, secret: TEST_SECRET, jti: '' }),
          mintAdminCookie({ email: testEmail, secret: TEST_SECRET, jti: 'short' }),
        ]
        for (const bad of badTokens) {
          assert.equal(verifySessionToken(bad.token, TEST_SECRET), null)
          const { req, res } = createMockReqRes({
            method: 'GET',
            url: '/api/admin/session',
            socketRemoteAddress: '198.51.100.79',
            headers: { cookie: bad.cookieHeader },
          })
          await sessionHandler(req, res)
          assert.equal(res.statusCode, 401)
        }
      },
    )
  })

  test('F6-T2: login mints jti >=16 and <=24h remember TTL; logout revokes jti blocking replay', async () => {
    const { default: loginHandler } = await dynamicImport('api/admin/login.js')
    const { default: logoutHandler } = await dynamicImport('api/admin/logout.js')
    const { default: sessionHandler } = await dynamicImport('api/admin/session.js')
    const { default: ordersHandler } = await dynamicImport('api/orders.js')
    const { verifySessionToken } = await dynamicImport('api/_lib/auth.js')

    const hash = makeScryptHash(TEST_ADMIN_PASSWORD)
    const testEmail = 'admin-f6-t2@example.com'
    await withEnv(
      {
        ADMIN_EMAIL: testEmail,
        ADMIN_PASSWORD_HASH: hash,
        ADMIN_SESSION_SECRET: TEST_SECRET,
        NODE_ENV: 'test',
        VERCEL_ENV: '',
        TURNSTILE_SECRET_KEY: '',
      },
      async () => {
        const loginCall = createMockReqRes({
          method: 'POST',
          url: '/api/admin/login',
          socketRemoteAddress: '198.51.100.80',
          headers: sameOriginJsonHeaders(),
          body: { email: testEmail, password: TEST_ADMIN_PASSWORD, rememberMe: true },
        })
        await loginHandler(loginCall.req, loginCall.res)
        assert.equal(loginCall.res.statusCode, 200)

        const cookies = parseSetCookies(loginCall.res.setCookies)
        assert.ok(cookies.length >= 1)
        const sessionCookie = cookies[0]
        const maxAge = Number(sessionCookie.attributes['max-age'])
        assert.ok(Number.isFinite(maxAge) && maxAge > 0 && maxAge <= 86400, `Max-Age must be <= 86400, got ${maxAge}`)

        const decoded = verifySessionToken(sessionCookie.value, TEST_SECRET)
        assert.ok(decoded && typeof decoded.jti === 'string' && decoded.jti.length >= 16)
        assert.equal(decoded.role, 'admin')

        const cookieHdr = `${sessionCookie.name}=${encodeURIComponent(sessionCookie.value)}`

        const logoutCall = createMockReqRes({
          method: 'POST',
          url: '/api/admin/logout',
          socketRemoteAddress: '198.51.100.80',
          headers: sameOriginJsonHeaders({ cookie: cookieHdr }),
        })
        await logoutHandler(logoutCall.req, logoutCall.res)
        assert.equal(logoutCall.res.statusCode, 200)

        const replaySession = createMockReqRes({
          method: 'GET',
          url: '/api/admin/session',
          headers: { cookie: cookieHdr },
        })
        await sessionHandler(replaySession.req, replaySession.res)
        assert.equal(replaySession.res.statusCode, 401)

        const replayOrders = createMockReqRes({
          method: 'GET',
          url: '/api/orders',
          headers: { cookie: cookieHdr },
        })
        await ordersHandler(replayOrders.req, replayOrders.res)
        assert.equal(replayOrders.res.statusCode, 401)
      },
    )
  })

  test('F6-T3: rejects plaintext ADMIN_PASSWORD fallback when ADMIN_PASSWORD_HASH is missing', async () => {
    const { isAuthConfigured } = await dynamicImport('api/_lib/auth.js')
    const { default: loginHandler } = await dynamicImport('api/admin/login.js')
    const testEmail = 'admin-f6-t3@example.com'
    await withEnv(
      {
        ADMIN_EMAIL: testEmail,
        ADMIN_PASSWORD: TEST_ADMIN_PASSWORD,
        ADMIN_PASSWORD_HASH: '',
        ADMIN_SESSION_SECRET: TEST_SECRET,
        TURNSTILE_SECRET_KEY: '',
      },
      async () => {
        assert.equal(isAuthConfigured(), false)
        const { req, res } = createMockReqRes({
          method: 'POST',
          url: '/api/admin/login',
          socketRemoteAddress: '198.51.100.81',
          headers: sameOriginJsonHeaders(),
          body: { email: testEmail, password: TEST_ADMIN_PASSWORD },
        })
        await loginHandler(req, res)
        assert.equal(res.statusCode, 503)
      },
    )
  })

  test('F6-T4: isAuthConfigured enforces .trim().length >= 32 for ADMIN_SESSION_SECRET', async () => {
    const { isAuthConfigured } = await dynamicImport('api/_lib/auth.js')
    const hash = makeScryptHash(TEST_ADMIN_PASSWORD)
    const testEmail = 'admin-f6-t4@example.com'
    for (const badSecret of [' '.repeat(32), 'a'.repeat(16), `  ${'a'.repeat(30)}  `]) {
      await withEnv(
        { ADMIN_EMAIL: testEmail, ADMIN_PASSWORD_HASH: hash, ADMIN_SESSION_SECRET: badSecret },
        () => {
          assert.equal(isAuthConfigured(), false)
        },
      )
    }
    await withEnv(
      { ADMIN_EMAIL: testEmail, ADMIN_PASSWORD_HASH: hash, ADMIN_SESSION_SECRET: 'a'.repeat(32) },
      () => {
        assert.equal(isAuthConfigured(), true)
      },
    )
  })

  test('F6-T5: hashPasswordScrypt emits scrypt$32768$8$1 and verifyPassword accepts parameterized & legacy hashes', async () => {
    const { hashPasswordScrypt, verifyPassword } = await dynamicImport('api/_lib/auth.js')
    const paramHash = hashPasswordScrypt(TEST_ADMIN_PASSWORD)
    assert.ok(paramHash.startsWith('scrypt$32768$8$1$'), `Unexpected hash format: ${paramHash}`)
    assert.equal(verifyPassword(TEST_ADMIN_PASSWORD, '', paramHash), true)
    assert.equal(verifyPassword('WrongPassword', '', paramHash), false)

    const legacyHash = makeScryptHash(TEST_ADMIN_PASSWORD, { format: 'legacy' })
    assert.equal(verifyPassword(TEST_ADMIN_PASSWORD, '', legacyHash), true)
    assert.equal(verifyPassword('WrongPassword', '', legacyHash), false)
    assert.equal(verifyPassword(TEST_ADMIN_PASSWORD, '', 'malformed-hash'), false)
  })

  test('F6-T6: GET /api/admin/session returns 200 with valid cookie and 401 without cookie', async () => {
    const { default: sessionHandler } = await dynamicImport('api/admin/session.js')
    const hash = makeScryptHash(TEST_ADMIN_PASSWORD)
    const testEmail = 'admin-f6-t6@example.com'
    await withEnv(
      {
        ADMIN_EMAIL: testEmail,
        ADMIN_PASSWORD_HASH: hash,
        ADMIN_SESSION_SECRET: TEST_SECRET,
        NODE_ENV: 'test',
        VERCEL_ENV: '',
      },
      async () => {
        const unauth = createMockReqRes({
          method: 'GET',
          url: '/api/admin/session',
          socketRemoteAddress: '198.51.100.82',
        })
        await sessionHandler(unauth.req, unauth.res)
        assert.equal(unauth.res.statusCode, 401)
        assert.equal(unauth.res.bodyJson.authenticated, false)

        const { cookieHeader } = mintAdminCookie({ email: testEmail, secret: TEST_SECRET })
        const authed = createMockReqRes({
          method: 'GET',
          url: '/api/admin/session',
          socketRemoteAddress: '198.51.100.82',
          headers: { cookie: cookieHeader },
        })
        await sessionHandler(authed.req, authed.res)
        assert.equal(authed.res.statusCode, 200)
        assert.equal(authed.res.bodyJson.authenticated, true)
        assert.equal(authed.res.bodyJson.email, testEmail)
      },
    )
  })
})

// =============================================================================
// F7 — Request Guards (415/403/413/400) & Cookies
// =============================================================================
describe('F7: Request Guards (415/403/413/400) & Cookies', () => {
  test('F7-T1: rejects non-JSON Content-Type with 415 and accepts application/json; charset=utf-8', async () => {
    const { default: loginHandler } = await dynamicImport('api/admin/login.js')
    const { default: ordersHandler } = await dynamicImport('api/orders.js')
    const { default: newsletterHandler } = await dynamicImport('api/newsletter.js')
    const hash = makeScryptHash(TEST_ADMIN_PASSWORD)
    const mockSb = await makeOrderSupabaseServer()

    const testEmail = 'admin-f7-t1@example.com'
    try {
      await withEnv(
        {
          ADMIN_EMAIL: testEmail,
          ADMIN_PASSWORD_HASH: hash,
          ADMIN_SESSION_SECRET: TEST_SECRET,
          SUPABASE_URL: mockSb.url,
          SUPABASE_SERVICE_ROLE_KEY: 'test-sb-key',
          TURNSTILE_SECRET_KEY: '',
        },
        async () => {
          for (const [handler, url] of [
            [loginHandler, '/api/admin/login'],
            [ordersHandler, '/api/orders'],
            [newsletterHandler, '/api/newsletter'],
          ]) {
            const bad = createMockReqRes({
              method: 'POST',
              url,
              socketRemoteAddress: '198.51.100.90',
              headers: { host: TEST_HOST, origin: TEST_ORIGIN, 'content-type': 'text/plain' },
              body: {},
            })
            await handler(bad.req, bad.res)
            assert.equal(bad.res.statusCode, 415, `Expected 415 for text/plain on ${url}`)
          }

          const good = createMockReqRes({
            method: 'POST',
            url: '/api/orders',
            socketRemoteAddress: '198.51.100.91',
            headers: { host: TEST_HOST, origin: TEST_ORIGIN, 'content-type': 'application/json; charset=utf-8' },
            body: {
              patchType: 'embroidered',
              width: 3,
              height: 3,
              qty: 100,
              customerName: 'Charset User',
              email: 'charset@example.com',
            },
          })
          await ordersHandler(good.req, good.res)
          assert.equal(good.res.statusCode, 201)
        },
      )
    } finally {
      await mockSb.close()
    }
  })

  test('F7-T2: rejects cross-origin Origin with 403 on state-changing routes', async () => {
    const { default: loginHandler } = await dynamicImport('api/admin/login.js')
    const { default: logoutHandler } = await dynamicImport('api/admin/logout.js')
    const { default: ordersHandler } = await dynamicImport('api/orders.js')
    const { default: catalogHandler } = await dynamicImport('api/catalog.js')

    const hash = makeScryptHash(TEST_ADMIN_PASSWORD)
    const testEmail = 'admin-f7-t2@example.com'
    await withEnv(
      { ADMIN_EMAIL: testEmail, ADMIN_PASSWORD_HASH: hash, ADMIN_SESSION_SECRET: TEST_SECRET },
      async () => {
        const { cookieHeader } = mintAdminCookie({ email: testEmail, secret: TEST_SECRET })
        const cases = [
          [loginHandler, 'POST', '/api/admin/login', {}],
          [logoutHandler, 'POST', '/api/admin/logout', { cookie: cookieHeader }],
          [ordersHandler, 'POST', '/api/orders', {}],
          [catalogHandler, 'PUT', '/api/catalog', { cookie: cookieHeader }],
        ]
        for (const [handler, method, url, extraHeaders] of cases) {
          const { req, res } = createMockReqRes({
            method,
            url,
            socketRemoteAddress: '198.51.100.92',
            headers: {
              host: 'patch4ever.com',
              origin: 'https://evil.example',
              'content-type': 'application/json',
              ...extraHeaders,
            },
            body: {},
          })
          await handler(req, res)
          assert.equal(res.statusCode, 403, `Expected 403 for cross-origin ${method} ${url}`)
        }
      },
    )
  })

  test('F7-T3: enforces 32KB (32768B) limit on Content-Length, pre-parsed req.body, and raw stream (destroying stream)', async () => {
    const { readJsonBody } = await dynamicImport('api/_lib/auth.js')

    const headerLimit = createMockReqRes({
      method: 'POST',
      url: '/api/orders',
      headers: { 'content-type': 'application/json', 'content-length': '40000' },
      rawBody: '{"a":1}',
    })
    await assert.rejects(
      () => readJsonBody(headerLimit.req),
      (err) => err?.status === 413 || err?.statusCode === 413,
    )

    const preParsedLimit = createMockReqRes({
      method: 'POST',
      url: '/api/orders',
      headers: { 'content-type': 'application/json' },
      body: { notes: 'A'.repeat(40000) },
    })
    await assert.rejects(
      () => readJsonBody(preParsedLimit.req),
      (err) => err?.status === 413 || err?.statusCode === 413,
    )

    const streamLimit = createMockReqRes({
      method: 'POST',
      url: '/api/orders',
      headers: { 'content-type': 'application/json' },
      rawBody: JSON.stringify({ notes: 'B'.repeat(33000) }),
    })
    await assert.rejects(
      () => readJsonBody(streamLimit.req),
      (err) => err?.status === 413 || err?.statusCode === 413,
    )
    assert.equal(streamLimit.req.destroyCalled, true, 'Oversized raw stream must invoke req.destroy()')
  })

  test('F7-T4: readJsonBody rejects malformed JSON and non-plain-object bodies with 400', async () => {
    const { readJsonBody } = await dynamicImport('api/_lib/auth.js')
    for (const rawBody of ['{invalid', '[]', 'null', '"hello"']) {
      const { req } = createMockReqRes({
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        rawBody,
      })
      await assert.rejects(
        () => readJsonBody(req),
        (err) => err?.status === 400 || err?.statusCode === 400,
      )
    }
    const preParsedArr = createMockReqRes({
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: [],
    })
    await assert.rejects(
      () => readJsonBody(preParsedArr.req),
      (err) => err?.status === 400 || err?.statusCode === 400,
    )
  })

  test('F7-T5: emits __Host-p4e_admin_token with Secure in prod and p4e_admin_token in local HTTP dev', async () => {
    const { default: loginHandler } = await dynamicImport('api/admin/login.js')
    const hash = makeScryptHash(TEST_ADMIN_PASSWORD)
    const prodEmail = 'admin-f7-t5a@example.com'
    const devEmail = 'admin-f7-t5b@example.com'

    await withEnv(
      {
        ADMIN_EMAIL: prodEmail,
        ADMIN_PASSWORD_HASH: hash,
        ADMIN_SESSION_SECRET: TEST_SECRET,
        NODE_ENV: 'production',
        VERCEL_ENV: 'production',
        VERCEL: '1',
        TURNSTILE_SECRET_KEY: '',
      },
      async () => {
        const { req, res } = createMockReqRes({
          method: 'POST',
          url: '/api/admin/login',
          socketRemoteAddress: '198.51.100.93',
          socketEncrypted: true,
          headers: { host: 'patch4ever.com', origin: 'https://patch4ever.com', 'content-type': 'application/json' },
          body: { email: prodEmail, password: TEST_ADMIN_PASSWORD },
        })
        await loginHandler(req, res)
        assert.equal(res.statusCode, 200)
        const cookies = parseSetCookies(res.setCookies)
        assert.equal(cookies[0].name, '__Host-p4e_admin_token')
        assert.equal(cookies[0].attributes.secure, true)
        assert.equal(cookies[0].attributes.httponly, true)
        assert.equal(cookies[0].attributes.samesite?.toLowerCase(), 'strict')
        assert.equal(cookies[0].attributes.path, '/')
        assert.equal(cookies[0].attributes.domain, undefined)
      },
    )

    await withEnv(
      {
        ADMIN_EMAIL: devEmail,
        ADMIN_PASSWORD_HASH: hash,
        ADMIN_SESSION_SECRET: TEST_SECRET,
        NODE_ENV: 'development',
        VERCEL_ENV: '',
        VERCEL: '',
        TURNSTILE_SECRET_KEY: '',
      },
      async () => {
        const { req, res } = createMockReqRes({
          method: 'POST',
          url: '/api/admin/login',
          socketRemoteAddress: '198.51.100.94',
          headers: sameOriginJsonHeaders(),
          body: { email: devEmail, password: TEST_ADMIN_PASSWORD },
        })
        await loginHandler(req, res)
        assert.equal(res.statusCode, 200)
        const cookies = parseSetCookies(res.setCookies)
        assert.equal(cookies[0].name, 'p4e_admin_token')
      },
    )
  })

  test('F7-T6: isHttpsRequest ignores spoofed x-forwarded-proto on unencrypted socket', async () => {
    const { isHttpsRequest } = await dynamicImport('api/_lib/auth.js')
    await withEnv({ NODE_ENV: 'development', VERCEL: '', TRUST_PROXY: '' }, () => {
      const spoofed = createMockReqRes({
        socketEncrypted: false,
        headers: { 'x-forwarded-proto': 'https' },
      })
      assert.equal(isHttpsRequest(spoofed.req), false)

      const tls = createMockReqRes({ socketEncrypted: true })
      assert.equal(isHttpsRequest(tls.req), true)
    })

    await withEnv({ VERCEL: '1' }, () => {
      const vercelReq = createMockReqRes({
        socketEncrypted: false,
        headers: { 'x-forwarded-proto': 'https' },
      })
      assert.equal(isHttpsRequest(vercelReq.req), true)
    })
  })
})

// =============================================================================
// F8 — Guard Ordering, Bounded Pagination, 404 & Error Hygiene
// =============================================================================
describe('F8: Guard Ordering, Bounded Pagination, 404 & Error Hygiene', () => {
  test('F8-T1: enforces 405 -> 401 -> 503 guard ordering on admin routes when Supabase is unset', async () => {
    const { default: ordersHandler } = await dynamicImport('api/orders.js')
    const { default: catalogHandler } = await dynamicImport('api/catalog.js')

    await withEnv(
      { SUPABASE_URL: '', SUPABASE_SERVICE_ROLE_KEY: '', ADMIN_SESSION_SECRET: TEST_SECRET, ADMIN_EMAIL: 'admin-f8-t1@example.com', ADMIN_PASSWORD_HASH: makeScryptHash(TEST_ADMIN_PASSWORD) },
      async () => {
        const wrongCat = createMockReqRes({ method: 'POST', url: '/api/catalog', socketRemoteAddress: '198.51.100.100' })
        await catalogHandler(wrongCat.req, wrongCat.res)
        assert.equal(wrongCat.res.statusCode, 405)

        const wrongOrd = createMockReqRes({ method: 'PUT', url: '/api/orders', socketRemoteAddress: '198.51.100.100' })
        await ordersHandler(wrongOrd.req, wrongOrd.res)
        assert.equal(wrongOrd.res.statusCode, 405)

        for (const [handler, method, url] of [
          [ordersHandler, 'GET', '/api/orders'],
          [ordersHandler, 'PATCH', '/api/orders?id=P4E-1000'],
          [ordersHandler, 'DELETE', '/api/orders?id=P4E-1000'],
          [catalogHandler, 'PUT', '/api/catalog'],
        ]) {
          const { req, res } = createMockReqRes({
            method,
            url,
            socketRemoteAddress: '198.51.100.100',
            headers: sameOriginJsonHeaders(),
          })
          await handler(req, res)
          assert.equal(res.statusCode, 401, `Expected 401 (never 503) for unauth ${method} ${url}`)
        }
      },
    )
  })

  test('F8-T2: public GET /api/catalog and POST /api/orders never return 401 without admin cookie', async () => {
    const { default: catalogHandler } = await dynamicImport('api/catalog.js')
    const { default: ordersHandler } = await dynamicImport('api/orders.js')
    const mockSb = await makeOrderSupabaseServer()

    try {
      await withEnv({ SUPABASE_URL: '', SUPABASE_SERVICE_ROLE_KEY: '' }, async () => {
        const catUnconf = createMockReqRes({ method: 'GET', url: '/api/catalog' })
        await catalogHandler(catUnconf.req, catUnconf.res)
        assert.equal(catUnconf.res.statusCode, 503)
      })

      await withEnv(
        { SUPABASE_URL: mockSb.url, SUPABASE_SERVICE_ROLE_KEY: 'test-sb-key', TURNSTILE_SECRET_KEY: '' },
        async () => {
          const catOk = createMockReqRes({ method: 'GET', url: '/api/catalog' })
          await catalogHandler(catOk.req, catOk.res)
          assert.equal(catOk.res.statusCode, 200)

          const ordOk = createMockReqRes({
            method: 'POST',
            url: '/api/orders',
            socketRemoteAddress: '198.51.100.101',
            headers: sameOriginJsonHeaders(),
            body: {
              patchType: 'embroidered',
              width: 3,
              height: 3,
              qty: 100,
              customerName: 'Public Buyer',
              email: 'public@example.com',
            },
          })
          await ordersHandler(ordOk.req, ordOk.res)
          assert.equal(ordOk.res.statusCode, 201)
        },
      )
    } finally {
      await mockSb.close()
    }
  })

  test('F8-T3: GET /api/orders enforces bounded pagination (limit <= 200, offset, total)', async () => {
    const { default: ordersHandler } = await dynamicImport('api/orders.js')
    const mockSb = await makeOrderSupabaseServer({
      ordersList: [{ id: 'P4E-1', patch_type: 'embroidered', qty: 100, unit_price: 1.99, total_price: 199 }],
    })
    const hash = makeScryptHash(TEST_ADMIN_PASSWORD)

    const testEmail = 'admin-f8-t3@example.com'

    try {
      await withEnv(
        {
          SUPABASE_URL: mockSb.url,
          SUPABASE_SERVICE_ROLE_KEY: 'test-sb-key',
          ADMIN_EMAIL: testEmail,
          ADMIN_PASSWORD_HASH: hash,
          ADMIN_SESSION_SECRET: TEST_SECRET,
          NODE_ENV: 'test',
          VERCEL_ENV: '',
        },
        async () => {
          const { cookieHeader } = mintAdminCookie({ email: testEmail, secret: TEST_SECRET })
          const { req, res } = createMockReqRes({
            method: 'GET',
            url: '/api/orders?limit=9999&offset=10',
            socketRemoteAddress: '198.51.100.102',
            headers: { cookie: cookieHeader },
          })
          await ordersHandler(req, res)
          assert.equal(res.statusCode, 200)
          assert.equal(res.bodyJson.limit, 200)
          assert.equal(res.bodyJson.offset, 10)
          assert.equal(typeof res.bodyJson.total, 'number')
          assert.ok(Array.isArray(res.bodyJson.orders))

          const sbGet = mockSb.requests.find((r) => r.method === 'GET' && r.path === '/rest/v1/orders')
          assert.ok(sbGet)
          assert.equal(sbGet.query.limit, '200')
          assert.equal(sbGet.query.offset, '10')
        },
      )
    } finally {
      await mockSb.close()
    }
  })

  test('F8-T4: PATCH and DELETE /api/orders return 404 when target ID does not exist', async () => {
    const { default: ordersHandler } = await dynamicImport('api/orders.js')
    const mockSb = await startMockSupabaseServer({
      'PATCH /rest/v1/orders': { status: 200, body: [] },
      'DELETE /rest/v1/orders': { status: 200, body: [] },
    })
    const hash = makeScryptHash(TEST_ADMIN_PASSWORD)
    const testEmail = 'admin-f8-t4@example.com'

    try {
      await withEnv(
        {
          SUPABASE_URL: mockSb.url,
          SUPABASE_SERVICE_ROLE_KEY: 'test-sb-key',
          ADMIN_EMAIL: testEmail,
          ADMIN_PASSWORD_HASH: hash,
          ADMIN_SESSION_SECRET: TEST_SECRET,
          NODE_ENV: 'test',
          VERCEL_ENV: '',
        },
        async () => {
          const { cookieHeader } = mintAdminCookie({ email: testEmail, secret: TEST_SECRET })

          const patchCall = createMockReqRes({
            method: 'PATCH',
            url: '/api/orders?id=P4E-999999',
            socketRemoteAddress: '198.51.100.103',
            headers: sameOriginJsonHeaders({ cookie: cookieHeader }),
            body: { status: 'approved' },
          })
          await ordersHandler(patchCall.req, patchCall.res)
          assert.equal(patchCall.res.statusCode, 404)

          const delCall = createMockReqRes({
            method: 'DELETE',
            url: '/api/orders?id=P4E-999999',
            socketRemoteAddress: '198.51.100.103',
            headers: sameOriginJsonHeaders({ cookie: cookieHeader }),
          })
          await ordersHandler(delCall.req, delCall.res)
          assert.equal(delCall.res.statusCode, 404)

          const delSb = mockSb.requests.find((r) => r.method === 'DELETE' && r.path === '/rest/v1/orders')
          assert.ok(delSb && String(delSb.headers.prefer || '').includes('return=representation'))
        },
      )
    } finally {
      await mockSb.close()
    }
  })

  test('F8-T5: 500 and 503 responses sanitize env var names, misconfigured flag, and raw PostgREST errors', async () => {
    const { default: ordersHandler } = await dynamicImport('api/orders.js')
    const { default: catalogHandler } = await dynamicImport('api/catalog.js')
    const { default: newsletterHandler } = await dynamicImport('api/newsletter.js')
    const { default: loginHandler } = await dynamicImport('api/admin/login.js')
    const { default: sessionHandler } = await dynamicImport('api/admin/session.js')

    const forbidden = [
      'SUPABASE_URL',
      'SUPABASE_SERVICE_ROLE_KEY',
      'ADMIN_PASSWORD',
      'ADMIN_SESSION_SECRET',
      'misconfigured',
      'secret_tbl',
    ]

    await withEnv(
      { SUPABASE_URL: '', SUPABASE_SERVICE_ROLE_KEY: '', ADMIN_EMAIL: '', ADMIN_PASSWORD_HASH: '', ADMIN_SESSION_SECRET: '' },
      async () => {
        const calls = [
          [catalogHandler, 'GET', '/api/catalog', {}],
          [ordersHandler, 'POST', '/api/orders', sameOriginJsonHeaders(), { patchType: 'embroidered', width: 3, height: 3, qty: 100, customerName: 'A', email: 'a@example.com' }],
          [newsletterHandler, 'POST', '/api/newsletter', sameOriginJsonHeaders(), { email: 'a@example.com' }],
          [loginHandler, 'POST', '/api/admin/login', sameOriginJsonHeaders(), { email: 'admin-f8-t5@example.com', password: 'Password123!' }],
          [sessionHandler, 'GET', '/api/admin/session', {}],
        ]
        for (const [handler, method, url, headers, body] of calls) {
          const { req, res } = createMockReqRes({
            method,
            url,
            socketRemoteAddress: '198.51.100.105',
            headers,
            body,
          })
          await handler(req, res)
          assert.equal(res.statusCode, 503)
          for (const term of forbidden) {
            assert.equal(res.bodyText.includes(term), false, `503 response on ${url} leaked "${term}"`)
          }
        }
      },
    )

    const mockErrSb = await makeOrderSupabaseServer({ throwOnOrderPost: true })
    try {
      await withEnv(
        { SUPABASE_URL: mockErrSb.url, SUPABASE_SERVICE_ROLE_KEY: 'test-sb-key', TURNSTILE_SECRET_KEY: '' },
        async () => {
          const { req, res } = createMockReqRes({
            method: 'POST',
            url: '/api/orders',
            socketRemoteAddress: '198.51.100.106',
            headers: sameOriginJsonHeaders(),
            body: {
              patchType: 'embroidered',
              width: 3,
              height: 3,
              qty: 100,
              customerName: 'Err Tester',
              email: 'err@example.com',
            },
          })
          await ordersHandler(req, res)
          assert.equal(res.statusCode, 500)
          for (const term of forbidden) {
            assert.equal(res.bodyText.includes(term), false, `500 response leaked "${term}"`)
          }
        },
      )
    } finally {
      await mockErrSb.close()
    }
  })

  test('F8-T6: emits structured JSON audit logs without leaking passwords, cookies, or full PII', async () => {
    const { default: loginHandler } = await dynamicImport('api/admin/login.js')
    const { default: logoutHandler } = await dynamicImport('api/admin/logout.js')
    const { default: ordersHandler } = await dynamicImport('api/orders.js')

    const hash = makeScryptHash(TEST_ADMIN_PASSWORD)
    const mockSb = await makeOrderSupabaseServer()
    const capturedLogs = []
    const origLog = console.log
    const origInfo = console.info
    const origWarn = console.warn
    console.log = (...args) => capturedLogs.push(args.map(String).join(' '))
    console.info = (...args) => capturedLogs.push(args.map(String).join(' '))
    console.warn = (...args) => capturedLogs.push(args.map(String).join(' '))

    const testEmail = 'admin-f8-t6@example.com'
    try {
      await withEnv(
        {
          ADMIN_EMAIL: testEmail,
          ADMIN_PASSWORD_HASH: hash,
          ADMIN_SESSION_SECRET: TEST_SECRET,
          SUPABASE_URL: mockSb.url,
          SUPABASE_SERVICE_ROLE_KEY: 'test-sb-key',
          NODE_ENV: 'test',
          VERCEL_ENV: '',
          TURNSTILE_SECRET_KEY: '',
        },
        async () => {
          const badLogin = createMockReqRes({
            method: 'POST',
            url: '/api/admin/login',
            socketRemoteAddress: '198.51.100.110',
            headers: sameOriginJsonHeaders(),
            body: { email: testEmail, password: 'WrongPassword!123' },
          })
          await loginHandler(badLogin.req, badLogin.res)

          const goodLogin = createMockReqRes({
            method: 'POST',
            url: '/api/admin/login',
            socketRemoteAddress: '198.51.100.111',
            headers: sameOriginJsonHeaders(),
            body: { email: testEmail, password: TEST_ADMIN_PASSWORD },
          })
          await loginHandler(goodLogin.req, goodLogin.res)
          assert.equal(goodLogin.res.statusCode, 200)

          const cookies = parseSetCookies(goodLogin.res.setCookies)
          assert.ok(cookies.length >= 1)
          const cookieHdr = `${cookies[0].name}=${encodeURIComponent(cookies[0].value)}`

          const logoutCall = createMockReqRes({
            method: 'POST',
            url: '/api/admin/logout',
            socketRemoteAddress: '198.51.100.111',
            headers: sameOriginJsonHeaders({ cookie: cookieHdr }),
          })
          await logoutHandler(logoutCall.req, logoutCall.res)

          const orderCall = createMockReqRes({
            method: 'POST',
            url: '/api/orders',
            socketRemoteAddress: '198.51.100.112',
            headers: sameOriginJsonHeaders(),
            body: {
              patchType: 'embroidered',
              width: 3,
              height: 3,
              qty: 100,
              customerName: 'Audit Buyer',
              email: 'audit-secret-email@example.com',
            },
          })
          await ordersHandler(orderCall.req, orderCall.res)

          const joined = capturedLogs.join('\n')
          assert.ok(joined.includes('admin.login.failure'))
          assert.ok(joined.includes('admin.login.success'))
          assert.ok(joined.includes('admin.logout'))
          assert.ok(joined.includes('orders.create'))
          assert.equal(joined.includes(TEST_ADMIN_PASSWORD), false)
          assert.equal(joined.includes('WrongPassword!123'), false)
          assert.equal(joined.includes(cookies[0].value), false)
          assert.equal(joined.includes('audit-secret-email@example.com'), false)
        },
      )
    } finally {
      console.log = origLog
      console.info = origInfo
      console.warn = origWarn
      await mockSb.close()
    }
  })
})

// =============================================================================
// F9 — Artwork Sign Endpoint, Contact Endpoint & Hash Script
// =============================================================================
describe('F9: Artwork Sign Endpoint, Contact Endpoint & Hash Script', () => {
  test('F9-T1: POST /api/uploads/sign enforces guards (405/403/415) and sanitized 503 when Storage unconfigured', async () => {
    const { default: signHandler } = await dynamicImport('api/uploads/sign.js')
    await withEnv({ SUPABASE_URL: '', SUPABASE_SERVICE_ROLE_KEY: '' }, async () => {
      const getCall = createMockReqRes({ method: 'GET', url: '/api/uploads/sign' })
      await signHandler(getCall.req, getCall.res)
      assert.equal(getCall.res.statusCode, 405)

      const evilOrigin = createMockReqRes({
        method: 'POST',
        url: '/api/uploads/sign',
        socketRemoteAddress: '198.51.100.120',
        headers: { host: 'patch4ever.com', origin: 'https://evil.example', 'content-type': 'application/json' },
        body: {},
      })
      await signHandler(evilOrigin.req, evilOrigin.res)
      assert.equal(evilOrigin.res.statusCode, 403)

      const badCt = createMockReqRes({
        method: 'POST',
        url: '/api/uploads/sign',
        socketRemoteAddress: '198.51.100.120',
        headers: { host: TEST_HOST, origin: TEST_ORIGIN, 'content-type': 'text/plain' },
        body: {},
      })
      await signHandler(badCt.req, badCt.res)
      assert.equal(badCt.res.statusCode, 415)

      const unconf = createMockReqRes({
        method: 'POST',
        url: '/api/uploads/sign',
        socketRemoteAddress: '198.51.100.120',
        headers: sameOriginJsonHeaders(),
        body: {
          filename: 'crest.png',
          headerBytesBase64: Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00]).toString('base64'),
          sizeBytes: 1024,
        },
      })
      await signHandler(unconf.req, unconf.res)
      assert.equal(unconf.res.statusCode, 503)
      assert.equal(unconf.res.bodyText.includes('SUPABASE_'), false)
    })
  })

  test('F9-T2: POST /api/uploads/sign validates magic bytes and returns signed uploadUrl + artworkKey', async () => {
    const { default: signHandler } = await dynamicImport('api/uploads/sign.js')
    const mockStorage = await startMockSupabaseServer((req, res, entry) => {
      if (entry.path.startsWith('/storage/v1/object/upload/sign/')) {
        res.statusCode = 200
        res.setHeader('Content-Type', 'application/json')
        res.end(JSON.stringify({ url: '/object/upload/sign/order-artwork/signed-key?token=abc', token: 'abc' }))
        return
      }
      res.statusCode = 200
      res.setHeader('Content-Type', 'application/json')
      res.end(JSON.stringify({ signedURL: '/object/upload/sign/order-artwork/signed-key?token=abc' }))
    })

    try {
      await withEnv(
        { SUPABASE_URL: mockStorage.url, SUPABASE_SERVICE_ROLE_KEY: 'test-sb-key', TURNSTILE_SECRET_KEY: '' },
        async () => {
          const badCall = createMockReqRes({
            method: 'POST',
            url: '/api/uploads/sign',
            socketRemoteAddress: '198.51.100.121',
            headers: sameOriginJsonHeaders(),
            body: {
              filename: 'crest.png',
              headerBytesBase64: Buffer.from('MZ\x90\x00\x03\x00\x00\x00').toString('base64'),
              sizeBytes: 512,
            },
          })
          await signHandler(badCall.req, badCall.res)
          assert.equal(badCall.res.statusCode, 400)
          assert.equal(mockStorage.requests.length, 0)

          const goodCall = createMockReqRes({
            method: 'POST',
            url: '/api/uploads/sign',
            socketRemoteAddress: '198.51.100.122',
            headers: sameOriginJsonHeaders(),
            body: {
              filename: 'crest.png',
              headerBytesBase64: Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00]).toString('base64'),
              sizeBytes: 2048,
            },
          })
          await signHandler(goodCall.req, goodCall.res)
          assert.equal(goodCall.res.statusCode, 200)
          assert.ok(goodCall.res.bodyJson.uploadUrl)
          assert.ok(goodCall.res.bodyJson.artworkKey)
        },
      )
    } finally {
      await mockStorage.close()
    }
  })

  test('F9-T3: POST /api/contact enforces guards, validates fields (400), and succeeds on valid message', async () => {
    const { default: contactHandler } = await dynamicImport('api/contact.js')
    const mockSb = await startMockSupabaseServer({
      'POST /rest/v1/contact_messages': { status: 201, body: [{ id: 'msg-1' }] },
    })
    try {
      await withEnv(
        { SUPABASE_URL: mockSb.url, SUPABASE_SERVICE_ROLE_KEY: 'test-sb-key', TURNSTILE_SECRET_KEY: '' },
        async () => {
          const getCall = createMockReqRes({ method: 'GET', url: '/api/contact' })
          await contactHandler(getCall.req, getCall.res)
          assert.equal(getCall.res.statusCode, 405)

          const badEmail = createMockReqRes({
            method: 'POST',
            url: '/api/contact',
            socketRemoteAddress: '198.51.100.123',
            headers: sameOriginJsonHeaders(),
            body: { name: 'Jane', email: 'a@b', message: 'Valid contact message' },
          })
          await contactHandler(badEmail.req, badEmail.res)
          assert.equal(badEmail.res.statusCode, 400)

          const emptyMsg = createMockReqRes({
            method: 'POST',
            url: '/api/contact',
            socketRemoteAddress: '198.51.100.124',
            headers: sameOriginJsonHeaders(),
            body: { name: 'Jane', email: 'jane@example.com', message: '   ' },
          })
          await contactHandler(emptyMsg.req, emptyMsg.res)
          assert.equal(emptyMsg.res.statusCode, 400)

          const validCall = createMockReqRes({
            method: 'POST',
            url: '/api/contact',
            socketRemoteAddress: '198.51.100.125',
            headers: sameOriginJsonHeaders(),
            body: { name: 'Jane Doe', email: 'jane@example.com', message: 'Interested in 200 embroidered patches.' },
          })
          await contactHandler(validCall.req, validCall.res)
          assert.ok([200, 201].includes(validCall.res.statusCode))
          assert.equal(validCall.res.bodyJson.ok, true)
        },
      )
    } finally {
      await mockSb.close()
    }
  })

  test('F9-T4: POST /api/contact rate limits excessive requests with 429 + Retry-After', async () => {
    const { default: contactHandler } = await dynamicImport('api/contact.js')
    const mockSb = await startMockSupabaseServer({
      'POST /rest/v1/contact_messages': { status: 201, body: [{ id: 'msg-1' }] },
    })
    try {
      await withEnv(
        { SUPABASE_URL: mockSb.url, SUPABASE_SERVICE_ROLE_KEY: 'test-sb-key', TURNSTILE_SECRET_KEY: '' },
        async () => {
          let saw429 = false
          for (let i = 0; i < 12; i++) {
            const { req, res } = createMockReqRes({
              method: 'POST',
              url: '/api/contact',
              socketRemoteAddress: '198.51.100.126',
              headers: sameOriginJsonHeaders(),
              body: { name: 'Tester', email: `c${i}@example.com`, message: 'Testing contact throttling' },
            })
            await contactHandler(req, res)
            if (res.statusCode === 429) {
              assert.ok(Number(res.getHeader('Retry-After')) > 0)
              saw429 = true
              break
            }
          }
          assert.equal(saw429, true)
        },
      )
    } finally {
      await mockSb.close()
    }
  })

  test('F9-T5: scripts/hash-password.mjs hashes via stdin, exits 1 on short password, warns on CLI arg', async () => {
    const scriptPath = path.join(REPO_ROOT, 'scripts/hash-password.mjs')
    assert.equal(fs.existsSync(scriptPath), true)

    const runCli = (args, stdinText) =>
      new Promise((resolve) => {
        const child = spawn(process.execPath, [scriptPath, ...args], {
          cwd: REPO_ROOT,
          shell: false,
          windowsHide: true,
          stdio: ['pipe', 'pipe', 'pipe'],
        })
        let stdout = ''
        let stderr = ''
        child.stdout.on('data', (c) => { stdout += c.toString('utf8') })
        child.stderr.on('data', (c) => { stderr += c.toString('utf8') })
        child.once('exit', (code) => resolve({ code, stdout, stderr }))
        if (stdinText !== undefined) {
          child.stdin.write(stdinText)
          child.stdin.end()
        }
      })

    const okStdin = await runCli([], 'StrongPass123!\n')
    assert.equal(okStdin.code, 0, `stdin failed: ${okStdin.stderr}`)
    assert.match(okStdin.stdout, /ADMIN_PASSWORD_HASH=scrypt\$32768\$8\$1\$[0-9a-f]+\$[0-9a-f]+/i)
    assert.match(okStdin.stdout, /ADMIN_SESSION_SECRET=[0-9a-f]{64,}/i)

    const shortStdin = await runCli([], 'short\n')
    assert.equal(shortStdin.code, 1)

    const cliArg = await runCli(['StrongPass123!'])
    assert.equal(cliArg.code, 0)
    assert.ok(cliArg.stderr.trim().length > 0, 'Expected deprecation/security warning on stderr when CLI arg used')
  })

  test('F9-T6: .env.example documents required env vars without unsafe plaintext CLI password example', async () => {
    const content = await fs.promises.readFile(path.join(REPO_ROOT, '.env.example'), 'utf8')
    for (const key of ['ADMIN_EMAIL', 'ADMIN_PASSWORD_HASH', 'ADMIN_SESSION_SECRET', 'SUPABASE_URL', 'SUPABASE_SERVICE_ROLE_KEY']) {
      assert.ok(content.includes(key), `.env.example missing ${key}`)
    }
    assert.equal(
      content.includes('hash-password.mjs "YourStrongPasswordHere"'),
      false,
      '.env.example must not recommend passing plaintext password as CLI argument',
    )
  })
})

// =============================================================================
// F10 — Client Error Handling & Remove Silent Fallbacks
// =============================================================================
describe('F10: Client Error Handling & Remove Silent Fallbacks', () => {
  test('F10-T1: createOrderAsync rejects/errors on 503 and 400 without silent localStorage fallback', async () => {
    await withViteSsr(async (vite) => {
      const store = await vite.ssrLoadModule('/src/data/orderStore.js')
      const origFetch = globalThis.fetch
      const origStorage = globalThis.localStorage
      const setItemCalls = []
      globalThis.localStorage = {
        getItem: () => null,
        setItem: (k, v) => setItemCalls.push([k, v]),
        removeItem: () => {},
      }
      try {
        for (const status of [503, 400]) {
          globalThis.fetch = async () => ({
            ok: false,
            status,
            json: async () => ({ error: `Error ${status}` }),
          })
          let threwOrErrored = false
          try {
            const res = await store.createOrderAsync({
              patchType: 'embroidered',
              width: 3,
              height: 3,
              qty: 100,
              customerName: 'Client Tester',
              email: 'client@example.com',
            })
            if (res && (res.ok === false || res.error)) threwOrErrored = true
          } catch {
            threwOrErrored = true
          }
          assert.equal(threwOrErrored, true, `Expected createOrderAsync to fail loudly on HTTP ${status}`)
        }
        const orderSetCalls = setItemCalls.filter(([k]) => String(k).includes('p4e-orders'))
        assert.equal(orderSetCalls.length, 0, 'Must not silently persist fallback orders to localStorage')
      } finally {
        globalThis.fetch = origFetch
        globalThis.localStorage = origStorage
      }
    })
  })

  test('F10-T2: loadOrdersAsync, updateOrderAsync, deleteOrderAsync, saveCatalogConfigAsync propagate 401/503', async () => {
    await withViteSsr(async (vite) => {
      const store = await vite.ssrLoadModule('/src/data/orderStore.js')
      const origFetch = globalThis.fetch
      const origStorage = globalThis.localStorage
      globalThis.localStorage = { getItem: () => null, setItem: () => {}, removeItem: () => {} }
      try {
        for (const status of [401, 503]) {
          globalThis.fetch = async () => ({
            ok: false,
            status,
            json: async () => ({ error: `HTTP ${status}` }),
          })
          for (const call of [
            () => store.loadOrdersAsync(),
            () => store.updateOrderAsync('P4E-1', { status: 'approved' }),
            () => store.deleteOrderAsync('P4E-1'),
            () => store.saveCatalogConfigAsync(makeTestCatalog()),
          ]) {
            let propagated = false
            try {
              const out = await call()
              if (out && (out.ok === false || out.status === status || out.error)) {
                propagated = true
              }
            } catch (err) {
              if (err?.status === status || String(err?.message || '').includes(String(status)) || err) {
                propagated = true
              }
            }
            assert.equal(propagated, true, `Expected orderStore call to propagate HTTP ${status}`)
          }
        }
      } finally {
        globalThis.fetch = origFetch
        globalThis.localStorage = origStorage
      }
    })
  })

  test('F10-T3: AdminPage clears authed on 401 and renders visible error state on save failure', async () => {
    const adminSrc = await fs.promises.readFile(path.join(REPO_ROOT, 'src/pages/AdminPage.jsx'), 'utf8')
    assert.match(adminSrc, /\b401\b/)
    assert.match(
      adminSrc,
      /(?:401[\s\S]{0,400}(?:false|logout|signOut|clearAuth|Unauthorized)|(?:false|logout|signOut|clearAuth)[\s\S]{0,400}401)/i,
    )
    assert.equal(
      /await\s+saveCatalogConfigAsync\([^)]*\)\s*;?\s*\r?\n\s*setSavedBanner\s*\(/.test(adminSrc),
      false,
      'AdminPage must check saveCatalogConfigAsync result/error before showing saved banner',
    )
    assert.match(adminSrc, /try\s*\{[\s\S]*?saveCatalogConfigAsync[\s\S]*?catch|saveCatalogConfigAsync[\s\S]{0,300}(?:!\s*\w+\.ok|\.error\b)/)
    await withViteSsr(async (vite) => {
      const mod = await vite.ssrLoadModule('/src/pages/AdminPage.jsx')
      assert.equal(typeof mod.default, 'function')
    })
  })

  test('F10-T4: OrderPage and QuotePage handle createOrderAsync failures with visible error state', async () => {
    const orderSrc = await fs.promises.readFile(path.join(REPO_ROOT, 'src/pages/OrderPage.jsx'), 'utf8')
    const quoteSrc = await fs.promises.readFile(path.join(REPO_ROOT, 'src/pages/QuotePage.jsx'), 'utf8')

    for (const [label, src] of [
      ['OrderPage.jsx', orderSrc],
      ['QuotePage.jsx', quoteSrc],
    ]) {
      const hasErrorHandling =
        /try\s*\{[\s\S]*?createOrderAsync[\s\S]*?catch/.test(src) ||
        /createOrderAsync[\s\S]{0,900}(?:!\s*\w+\.ok|\.error\b)/.test(src)
      assert.equal(hasErrorHandling, true, `${label} must handle createOrderAsync failure via try/catch or result.ok`)
      assert.match(
        src,
        /createOrderAsync[\s\S]{0,1200}(?:catch|!\s*\w+\.ok|\.error\b)[\s\S]{0,400}set\w*Error\w*\s*\(/i,
        `${label} must set visible submission error state when createOrderAsync fails`,
      )
    }

    await withViteSsr(async (vite) => {
      const orderMod = await vite.ssrLoadModule('/src/pages/OrderPage.jsx')
      const quoteMod = await vite.ssrLoadModule('/src/pages/QuotePage.jsx')
      assert.equal(typeof orderMod.default, 'function')
      assert.equal(typeof quoteMod.default, 'function')
    })
  })

  test('F10-T5: Footer checks res.ok on newsletter subscribe and renders error state instead of fake confirmation', async () => {
    const footerSrc = await fs.promises.readFile(path.join(REPO_ROOT, 'src/components/Footer.jsx'), 'utf8')
    assert.match(footerSrc, /res\.ok/)
    assert.doesNotMatch(footerSrc, /allow graceful UX if DB not configured yet/)
    await withViteSsr(async (vite) => {
      const { default: React } = await import('react')
      const { renderToStaticMarkup } = await import('react-dom/server')
      const { MemoryRouter } = await import('react-router-dom')
      const { default: Footer } = await vite.ssrLoadModule('/src/components/Footer.jsx')
      const html = renderToStaticMarkup(
        React.createElement(MemoryRouter, null, React.createElement(Footer)),
      )
      assert.ok(html.includes('newsletter-email'))
    })
  })
})

// =============================================================================
// F11 — PII Removal, Lazy AdminPage, Retire cryptoStore.js
// =============================================================================
describe('F11: PII Removal, Lazy AdminPage, Retire cryptoStore.js', () => {
  test('F11-T1: npm run build (vite build) succeeds with dist/index.html and dist/assets/*.js', async () => {
    const buildRes = await runBuildOnce()
    assert.equal(buildRes.exitCode, 0)
    const bundle = await readBuiltBundle()
    assert.ok(bundle.indexHtml.includes('<div id="root">'))
    assert.ok(bundle.files.length >= 1)
  })

  test('F11-T2: dist/assets/*.js contains zero SEED_ORDERS PII and zero .env secrets', async () => {
    await runBuildOnce()
    const { allJs } = await readBuiltBundle()
    for (const forbidden of [
      'mvance@ocalafire.gov',
      'ocalafire.gov',
      'SEED_ORDERS',
      'nighthawkairsoft.com',
      'scrypt$',
      'scrypt:',
      'SUPABASE_SERVICE_ROLE_KEY',
    ]) {
      assert.equal(allJs.includes(forbidden), false, `Bundle leaked forbidden string: ${forbidden}`)
    }
  })

  test('F11-T3: AdminPage is lazy-loaded via React.lazy + Suspense into a separate chunk', async () => {
    const appSrc = await fs.promises.readFile(path.join(REPO_ROOT, 'src/App.jsx'), 'utf8')
    assert.match(appSrc, /lazy\s*\(\s*\(\)\s*=>\s*import\s*\(\s*['"]\.\/pages\/AdminPage(?:\.jsx?)?['"]\s*\)\s*\)/)
    assert.match(appSrc, /<Suspense\b/)

    await runBuildOnce()
    const { indexHtml, files } = await readBuiltBundle()
    const entryMatch = /src="\/assets\/([^"]+\.js)"/.exec(indexHtml)
    assert.ok(entryMatch, 'Expected entry script tag in dist/index.html')
    const entryFile = files.find((f) => f.name === entryMatch[1])
    assert.ok(entryFile, `Entry JS chunk ${entryMatch[1]} not found`)
    assert.equal(entryFile.code.includes('Admin Sign In'), false, 'Entry chunk must not include AdminPage UI')

    const adminChunk = files.find((f) => f.name !== entryFile.name && f.code.includes('Admin Sign In'))
    assert.ok(adminChunk, 'Expected separate lazy chunk containing AdminPage UI')
  })

  test('F11-T4: zero unsafe DOM sinks in src/ and zero vulnerabilities in npm audit --json', async () => {
    const sourceFiles = [
      ...(await listSourceFiles(path.join(REPO_ROOT, 'src'), ['.js', '.jsx'])),
      path.join(REPO_ROOT, 'index.html'),
      path.join(REPO_ROOT, 'public/theme-init.js'),
    ].filter((p) => fs.existsSync(p))

    const sinkPatterns = [
      /dangerouslySetInnerHTML/,
      /\.innerHTML\b/,
      /\.outerHTML\b/,
      /\bdocument\.write\s*\(/,
      /\beval\s*\(/,
      /\bnew\s+Function\s*\(/,
    ]
    for (const filePath of sourceFiles) {
      const content = await fs.promises.readFile(filePath, 'utf8')
      for (const re of sinkPatterns) {
        assert.equal(re.test(content), false, `Unsafe sink ${re} found in ${filePath}`)
      }
    }

    const { report } = await runNpmAuditJson()
    const total = report?.metadata?.vulnerabilities?.total
    assert.equal(total, 0, `Expected 0 npm audit vulnerabilities, got ${total}`)
  })

  test('F11-T5: retires cryptoStore.js, deletes SEED_ORDERS, and purges legacy localStorage keys', async () => {
    assert.equal(fs.existsSync(path.join(REPO_ROOT, 'src/utils/cryptoStore.js')), false)
    const storeSrc = await fs.promises.readFile(path.join(REPO_ROOT, 'src/data/orderStore.js'), 'utf8')
    assert.equal(storeSrc.includes('SEED_ORDERS'), false)
    assert.equal(storeSrc.includes('cryptoStore'), false)

    const adminSrc = await fs.promises.readFile(path.join(REPO_ROOT, 'src/pages/AdminPage.jsx'), 'utf8')
    for (const key of ['p4e-orders-enc-v2', 'p4e-storage-salt-v1', 'p4e-storage-seed-v1', 'p4e-orders-v1']) {
      assert.ok(adminSrc.includes(key), `AdminPage.jsx should purge legacy key ${key}`)
    }
  })

  test('F11-T6: removes public env setup instruction banner from AdminPage', async () => {
    const adminSrc = await fs.promises.readFile(path.join(REPO_ROOT, 'src/pages/AdminPage.jsx'), 'utf8')
    for (const secretTerm of [
      'ADMIN_PASSWORD_HASH',
      'ADMIN_SESSION_SECRET',
      'SUPABASE_SERVICE_ROLE_KEY',
      'hash-password.mjs',
    ]) {
      assert.equal(adminSrc.includes(secretTerm), false, `AdminPage.jsx must not expose ${secretTerm} in UI`)
    }
  })
})

// =============================================================================
// F12 — Unified Cart/Pricing/Catalog/Admin UX & ScrollToTop
// =============================================================================
describe('F12: Unified Cart/Pricing/Catalog/Admin UX & ScrollToTop', () => {
  test('F12-T1: ScrollToTop handles invalid CSS selector hashes safely without throwing', async () => {
    const appSrc = await fs.promises.readFile(path.join(REPO_ROOT, 'src/App.jsx'), 'utf8')
    const scrollMatch =
      /(?:function\s+ScrollToTop\s*\([^)]*\)|(?:const|let)\s+ScrollToTop\s*=\s*(?:\([^)]*\)|[A-Za-z0-9_]+)\s*=>)\s*\{[\s\S]*?\n\}/.exec(
        appSrc,
      )
    assert.ok(scrollMatch, 'Expected ScrollToTop definition in src/App.jsx')
    const scrollSrc = scrollMatch[0]
    assert.equal(
      /document\.querySelector\s*\(\s*hash\s*\)/.test(scrollSrc),
      false,
      'ScrollToTop must not pass raw hash to document.querySelector(hash)',
    )
    assert.match(scrollSrc, /getElementById/)
    assert.match(scrollSrc, /try\s*\{/)

    await withViteSsr(async (vite) => {
      const { default: React } = await import('react')
      const { renderToStaticMarkup } = await import('react-dom/server')
      const { MemoryRouter } = await import('react-router-dom')
      const appMod = await vite.ssrLoadModule('/src/App.jsx')
      assert.equal(typeof appMod.default, 'function')
      const TargetComp = appMod.ScrollToTop || appMod.AppShell
      if (TargetComp) {
        for (const badHashUrl of ['/#a:b', '/#123', '/#/', '/#%E0%A4%A']) {
          const html = renderToStaticMarkup(
            React.createElement(MemoryRouter, { initialEntries: [badHashUrl] }, React.createElement(TargetComp)),
          )
          assert.equal(typeof html, 'string')
        }
      }
    })
  })

  test('F12-T2: AdminPage uses draft/Save or >=600ms debounce for adminNotes and wires pagination UI', async () => {
    const adminSrc = await fs.promises.readFile(path.join(REPO_ROOT, 'src/pages/AdminPage.jsx'), 'utf8')
    assert.equal(
      /onChange=\{\([^)]*\)\s*=>\s*(?:handleNotesChange|updateOrderAsync)\s*\(/.test(adminSrc),
      false,
      'AdminPage must not fire PATCH synchronously on every notes keystroke',
    )
    const hasSaveBtn = /Save\s*(?:Notes)?/i.test(adminSrc)
    const timeoutMatches = [...adminSrc.matchAll(/setTimeout\s*\([\s\S]{0,300}?,\s*(\d+)\s*\)/g)]
    const hasNotesDebounce =
      timeoutMatches.some((m) => Number(m[1]) >= 600 && !m[0].includes('setSavedBanner')) &&
      /notesDraft|adminNotes|notes/i.test(adminSrc)
    assert.ok(hasSaveBtn || hasNotesDebounce, 'AdminPage must debounce (>=600ms) or use explicit Save Notes button')
    assert.match(adminSrc, /offset/)
    assert.match(adminSrc, /total/)
  })

  test('F12-T3: App.jsx recomputes cart item unitPrice on qty change via shared pricing', async () => {
    const appSrc = await fs.promises.readFile(path.join(REPO_ROOT, 'src/App.jsx'), 'utf8')
    assert.match(appSrc, /lookupUnitPrice|calculateOrderPricing/)
    assert.equal(
      /\*\s*(?:p|item)\.unitPrice\b/.test(appSrc),
      false,
      'App.jsx must recompute unitPrice on qty change rather than multiplying stale unitPrice',
    )
  })

  test('F12-T4: CartDrawer respects per-item minQty and passes cart state to checkout', async () => {
    const drawerSrc = await fs.promises.readFile(path.join(REPO_ROOT, 'src/components/CartDrawer.jsx'), 'utf8')
    const appSrc = await fs.promises.readFile(path.join(REPO_ROOT, 'src/App.jsx'), 'utf8')
    assert.match(drawerSrc, /minQty/)
    assert.equal(/Math\.max\(\s*10\s*,/.test(drawerSrc), false, 'Must not hardcode minQty 10 in CartDrawer')
    const drawerPassesCartState =
      /<Link[^>]*to=["']\/(?:quote|order)[^"']*["'][^>]*state=\{/.test(drawerSrc) ||
      /<Link[^>]*\bstate=\{[^<]*\bto=["']\/(?:quote|order)/.test(drawerSrc) ||
      /state=\{\s*\{[^}]*(?:items|cart)/.test(drawerSrc) ||
      /navigate\s*\([^)]*(?:items|cart)/.test(drawerSrc)
    const appPassesCartToCheckout = /<(?:OrderPage|QuotePage)[^>]*\b(?:cart|cartItems)\s*=/.test(appSrc)
    assert.ok(
      drawerPassesCartState || appPassesCartToCheckout,
      'CartDrawer or App.jsx must pass cart items/state to /order or /quote checkout handoff',
    )

    await withViteSsr(async (vite) => {
      const { default: React } = await import('react')
      const { renderToStaticMarkup } = await import('react-dom/server')
      const { MemoryRouter } = await import('react-router-dom')
      const { default: CartDrawer } = await vite.ssrLoadModule('/src/components/CartDrawer.jsx')
      const html = renderToStaticMarkup(
        React.createElement(
          MemoryRouter,
          null,
          React.createElement(CartDrawer, {
            open: true,
            onClose: () => {},
            items: [{
              id: 'pvc-1',
              title: 'PVC Patch',
              specs: '3.00" PVC',
              patchType: 'pvc',
              qty: 50,
              minQty: 50,
              unitPrice: 3.83,
              totalPrice: 191.5,
            }],
            onUpdateQty: () => {},
            onRemove: () => {},
          }),
        ),
      )
      assert.ok(html.includes('PVC Patch'))
      assert.ok(html.includes('$191.50'))
    })
  })

  test('F12-T5: PricingPage, QuotePage, CatalogPage, and OrderPage share unified pricing and per-type minQty', async () => {
    const pricingSrc = await fs.promises.readFile(path.join(REPO_ROOT, 'src/pages/PricingPage.jsx'), 'utf8')
    const quoteSrc = await fs.promises.readFile(path.join(REPO_ROOT, 'src/pages/QuotePage.jsx'), 'utf8')
    const catalogSrc = await fs.promises.readFile(path.join(REPO_ROOT, 'src/pages/CatalogPage.jsx'), 'utf8')
    const orderSrc = await fs.promises.readFile(path.join(REPO_ROOT, 'src/pages/OrderPage.jsx'), 'utf8')

    assert.equal(/min=\{10\}/.test(pricingSrc), false, 'PricingPage must derive minQty dynamically')
    assert.match(quoteSrc, /loadCatalogConfigAsync/)
    assert.equal(/fromPrice.*\*\s*3/.test(catalogSrc), false, 'CatalogPage must use lookupUnitPrice instead of naive *3')
    assert.match(orderSrc, /LEATHER_VARIANTS/)

    await withViteSsr(async (vite) => {
      const { default: React } = await import('react')
      const { renderToStaticMarkup } = await import('react-dom/server')
      const { MemoryRouter } = await import('react-router-dom')
      const { default: PricingPage } = await vite.ssrLoadModule('/src/pages/PricingPage.jsx')
      const { default: QuotePage } = await vite.ssrLoadModule('/src/pages/QuotePage.jsx')
      const pricingHtml = renderToStaticMarkup(
        React.createElement(MemoryRouter, null, React.createElement(PricingPage, { onAddToCart: () => {} })),
      )
      const quoteHtml = renderToStaticMarkup(
        React.createElement(MemoryRouter, null, React.createElement(QuotePage)),
      )
      assert.ok(pricingHtml.length > 100)
      assert.ok(quoteHtml.length > 100)
    })
  })

  test('F12-T6: OrderPage reconciles disabled catalog items and renders empty/disabled catalogs via SSR without TypeError', async () => {
    const orderSrc = await fs.promises.readFile(path.join(REPO_ROOT, 'src/pages/OrderPage.jsx'), 'utf8')
    const effectBlocks = extractUseEffectBlocks(orderSrc)
    const hasCatalogReconcile = effectBlocks.some(
      (block) => (/\bcatalog\b/.test(block) || /loadCatalogConfigAsync/.test(block)) && /\benabled\b/.test(block),
    )

    await withViteSsr(async (vite) => {
      const { default: React } = await import('react')
      const { renderToStaticMarkup } = await import('react-dom/server')
      const { MemoryRouter } = await import('react-router-dom')
      const { default: OrderPage } = await vite.ssrLoadModule('/src/pages/OrderPage.jsx')

      const origFetch = globalThis.fetch
      const origStorage = globalThis.localStorage
      try {
        const emptyCatalog = { patchTypes: [], borders: [], backings: [], upgrades: [] }
        globalThis.fetch = async () => ({
          ok: true,
          json: async () => ({ config: emptyCatalog }),
        })
        globalThis.localStorage = {
          getItem: (k) => (String(k).includes('catalog') ? JSON.stringify(emptyCatalog) : null),
          setItem: () => {},
          removeItem: () => {},
        }
        const emptyHtml = renderToStaticMarkup(
          React.createElement(
            MemoryRouter,
            { initialEntries: ['/order?patch=embroidered'] },
            React.createElement(OrderPage, { onAddToCart: () => {} }),
          ),
        )
        assert.equal(
          typeof emptyHtml,
          'string',
          'OrderPage SSR with empty catalog must render cleanly without throwing TypeError',
        )

        const disabledCatalog = makeTestCatalog({ disablePatchType: 'embroidered' })
        globalThis.fetch = async () => ({
          ok: true,
          json: async () => ({ config: disabledCatalog }),
        })
        globalThis.localStorage = {
          getItem: (k) => (String(k).includes('catalog') ? JSON.stringify(disabledCatalog) : null),
          setItem: () => {},
          removeItem: () => {},
        }
        const disabledHtml = renderToStaticMarkup(
          React.createElement(
            MemoryRouter,
            { initialEntries: ['/order?patch=embroidered'] },
            React.createElement(OrderPage, { onAddToCart: () => {} }),
          ),
        )
        assert.equal(disabledHtml.includes('Embroidered Patches'), false, 'Disabled initial patchType must not remain selected')
        assert.ok(disabledHtml.includes('Woven Patches'), 'Expected fallback to first enabled patchType (Woven)')
      } finally {
        globalThis.fetch = origFetch
        globalThis.localStorage = origStorage
      }
    })

    assert.equal(
      hasCatalogReconcile,
      true,
      'OrderPage.jsx must reconcile selected options to enabled items when catalog loads',
    )
  })
})

// =============================================================================
// F13 — Database Schema Pin, Positive Price Checks & Dev Seed Split
// =============================================================================
describe('F13: Database Schema Pin, Positive Price Checks & Dev Seed Split', () => {
  test('F13-T1: schema.sql pins search_path = public, pg_temp on public.set_updated_at()', async () => {
    const schema = await fs.promises.readFile(path.join(REPO_ROOT, 'database_coding/schema.sql'), 'utf8')
    assert.match(schema, /create\s+or\s+replace\s+function\s+public\.set_updated_at\s*\(/i)
    assert.match(schema, /set\s+search_path\s*=\s*public\s*,\s*pg_temp/i)
  })

  test('F13-T2: schema.sql enforces positive price checks and enables RLS on all 3 tables', async () => {
    const schema = await fs.promises.readFile(path.join(REPO_ROOT, 'database_coding/schema.sql'), 'utf8')
    assert.match(schema, /check\s*\(\s*unit_price\s*>\s*0\s*\)/i)
    assert.match(schema, /check\s*\(\s*total_price\s*>\s*0\s*\)/i)
    for (const tbl of ['orders', 'catalog_config', 'newsletter_subscribers']) {
      assert.match(schema, new RegExp(`alter\\s+table\\s+public\\.${tbl}\\s+enable\\s+row\\s+level\\s+security`, 'i'))
    }
  })

  test('F13-T3: seed.sql contains catalog_config only with zero sample orders or real PII', async () => {
    const seed = await fs.promises.readFile(path.join(REPO_ROOT, 'database_coding/seed.sql'), 'utf8')
    assert.match(seed, /insert\s+into\s+public\.catalog_config/i)
    assert.equal(/insert\s+into\s+public\.orders/i.test(seed), false, 'seed.sql must not insert sample orders')
    assert.equal(seed.includes('mvance@ocalafire.gov'), false)
    assert.equal(seed.includes('ocalafire.gov'), false)
  })

  test('F13-T4: seed.dev.sql exists with synthetic @example.com emails only', async () => {
    const devSeedPath = path.join(REPO_ROOT, 'database_coding/seed.dev.sql')
    assert.equal(fs.existsSync(devSeedPath), true, 'database_coding/seed.dev.sql must exist')
    const devSeed = await fs.promises.readFile(devSeedPath, 'utf8')
    assert.match(devSeed, /insert\s+into\s+public\.orders/i)
    const emails = devSeed.match(/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g) || []
    assert.ok(emails.length >= 1, 'Expected synthetic order emails in seed.dev.sql')
    for (const email of emails) {
      assert.ok(email.toLowerCase().endsWith('@example.com'), `Non-synthetic email in seed.dev.sql: ${email}`)
    }
  })

  test('F13-T5: seed.sql catalog_config JSON aligns with DEFAULT_CATALOG_CONFIG', async () => {
    const { DEFAULT_CATALOG_CONFIG } = await dynamicImport('shared/pricing.js')
    const seed = await fs.promises.readFile(path.join(REPO_ROOT, 'database_coding/seed.sql'), 'utf8')
    const seededConfig = extractBalancedJsonObject(seed, '{')
    assert.deepEqual(seededConfig, DEFAULT_CATALOG_CONFIG)
  })
})

// =============================================================================
// F14 — CSP, Self-Hosted Fonts & COOP/CORP Headers
// =============================================================================
describe('F14: CSP, Self-Hosted Fonts & COOP/CORP Headers', () => {
  test('F14-T1: vercel.json tightens img-src to self data: blob: without broad https:', async () => {
    const vercel = JSON.parse(await fs.promises.readFile(path.join(REPO_ROOT, 'vercel.json'), 'utf8'))
    const globalRule = vercel.headers.find((h) => h.source === '/(.*)')
    assert.ok(globalRule)
    const csp = globalRule.headers.find((h) => h.key.toLowerCase() === 'content-security-policy')?.value || ''
    assert.ok(csp.includes("img-src 'self' data: blob:"), `Expected tightened img-src in CSP: ${csp}`)
    assert.equal(/img-src[^;]*https:/.test(csp), false, 'CSP img-src must not allow broad https:')
    assert.ok(csp.includes("script-src 'self'"))
    assert.ok(csp.includes("object-src 'none'"))
    assert.ok(csp.includes("frame-ancestors 'none'"))
  })

  test('F14-T2: vercel.json includes COOP and CORP same-origin headers alongside baseline headers', async () => {
    const vercel = JSON.parse(await fs.promises.readFile(path.join(REPO_ROOT, 'vercel.json'), 'utf8'))
    const globalRule = vercel.headers.find((h) => h.source === '/(.*)')
    const hdrMap = Object.fromEntries(globalRule.headers.map((h) => [h.key.toLowerCase(), h.value]))
    assert.equal(hdrMap['cross-origin-opener-policy'], 'same-origin')
    assert.equal(hdrMap['cross-origin-resource-policy'], 'same-origin')
    assert.equal(hdrMap['x-frame-options'], 'DENY')
    assert.equal(hdrMap['x-content-type-options'], 'nosniff')
    assert.ok(hdrMap['strict-transport-security'])
  })

  test('F14-T3: vercel.json enforces no-store and noindex on /admin and /admin/(.*)', async () => {
    const vercel = JSON.parse(await fs.promises.readFile(path.join(REPO_ROOT, 'vercel.json'), 'utf8'))
    for (const src of ['/admin', '/admin/(.*)']) {
      const rule = vercel.headers.find((h) => h.source === src)
      assert.ok(rule, `Missing vercel.json header rule for ${src}`)
      const hdrMap = Object.fromEntries(rule.headers.map((h) => [h.key.toLowerCase(), h.value]))
      assert.match(hdrMap['cache-control'] || '', /no-store/)
      assert.match(hdrMap['x-robots-tag'] || '', /noindex/i)
    }
  })

  test('F14-T4: index.html and vercel.json drop external Google Fonts links', async () => {
    const indexHtml = await fs.promises.readFile(path.join(REPO_ROOT, 'index.html'), 'utf8')
    const vercelText = await fs.promises.readFile(path.join(REPO_ROOT, 'vercel.json'), 'utf8')
    assert.equal(indexHtml.includes('fonts.googleapis.com'), false)
    assert.equal(indexHtml.includes('fonts.gstatic.com'), false)
    assert.equal(vercelText.includes('fonts.googleapis.com'), false)
    assert.equal(vercelText.includes('fonts.gstatic.com'), false)
  })

  test('F14-T5: self-hosted fonts for all 4 font families exist in public/fonts and dist/', async () => {
    const fontsDir = path.join(REPO_ROOT, 'public/fonts')
    assert.equal(fs.existsSync(fontsDir), true, 'public/fonts directory must exist')
    const fontFiles = await fs.promises.readdir(fontsDir)
    assert.ok(fontFiles.some((f) => /\.(woff2|woff|ttf)$/i.test(f)), 'Expected font files in public/fonts')

    const indexCss = await fs.promises.readFile(path.join(REPO_ROOT, 'src/index.css'), 'utf8')
    for (const family of ['Black Ops One', 'Chakra Petch', 'Kaushan Script', 'Roboto Condensed']) {
      assert.ok(indexCss.includes(family), `src/index.css missing @font-face for ${family}`)
    }

    await runBuildOnce()
    const distFontsDir = path.join(REPO_ROOT, 'dist/fonts')
    assert.equal(fs.existsSync(distFontsDir), true, 'dist/fonts must be emitted on build')
  })
})

// =============================================================================
// F15 — Vite Dev Parity, Env Precedence & Static File Blocking
// =============================================================================
describe('F15: Vite Dev Parity, Env Precedence & Static File Blocking', () => {
  test('F15-T1: Vite dev preserves shell ADMIN_EMAIL override over .env', async () => {
    const viteCfgSrc = await fs.promises.readFile(path.join(REPO_ROOT, 'vite.config.js'), 'utf8')
    const hasUnguardedOverwrite =
      /for\s*\(\s*(?:const|let)\s*\[\s*\w+\s*,\s*\w+\s*\]\s*of\s*Object\.entries\s*\([^)]*\)\s*\)\s*\{\s*process\.env\[\w+\]\s*=\s*\w+\s*\}/.test(
        viteCfgSrc,
      )
    assert.equal(
      hasUnguardedOverwrite,
      false,
      'vite.config.js must check process.env[k] === undefined (or preserve initial env) before assigning loadEnv entries',
    )

    const overrideEmail = 'override-admin@example.com'
    const hash = makeScryptHash(TEST_ADMIN_PASSWORD)
    const server = await startViteServer({
      mode: 'dev',
      env: {
        ADMIN_EMAIL: overrideEmail,
        ADMIN_PASSWORD_HASH: hash,
        ADMIN_SESSION_SECRET: TEST_SECRET,
        TURNSTILE_SECRET_KEY: '',
      },
    })
    try {
      const loginRes = await fetch(`${server.baseUrl}/api/admin/login`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          origin: server.baseUrl,
          connection: 'close',
        },
        body: JSON.stringify({ email: overrideEmail, password: TEST_ADMIN_PASSWORD }),
        signal: AbortSignal.timeout(5000),
      })
      const loginText = await loginRes.text()
      assert.equal(
        loginRes.status,
        200,
        `POST /api/admin/login with shell-overridden ADMIN_EMAIL failed (${loginRes.status}): ${loginText}`,
      )

      const cookies = parseSetCookies(loginRes.headers)
      assert.ok(cookies.length >= 1, 'Expected session Set-Cookie from /api/admin/login')
      const cookieHeader = `${cookies[0].name}=${encodeURIComponent(cookies[0].value)}`

      const sessRes = await fetch(`${server.baseUrl}/api/admin/session`, {
        headers: { cookie: cookieHeader, connection: 'close' },
        signal: AbortSignal.timeout(5000),
      })
      const sessText = await sessRes.text()
      assert.equal(sessRes.status, 200, `GET /api/admin/session failed (${sessRes.status}): ${sessText}`)
      const json = JSON.parse(sessText)
      assert.equal(json.authenticated, true)
      assert.equal(json.email, overrideEmail)
    } finally {
      await server.close()
    }
  })

  test('F15-T2: Vite dev normalizes /api/* trailing slashes without returning HTML', async () => {
    const server = await startViteServer({
      mode: 'dev',
      env: {
        SUPABASE_URL: '',
        SUPABASE_SERVICE_ROLE_KEY: '',
        ADMIN_EMAIL: 'admin-f15-t2@example.com',
        ADMIN_PASSWORD_HASH: makeScryptHash(TEST_ADMIN_PASSWORD),
        ADMIN_SESSION_SECRET: TEST_SECRET,
      },
    })
    try {
      const catRes = await fetch(`${server.baseUrl}/api/catalog/`, {
        headers: { connection: 'close' },
        signal: AbortSignal.timeout(5000),
      })
      await catRes.arrayBuffer()
      assert.ok([200, 503].includes(catRes.status))
      assert.match(catRes.headers.get('content-type') || '', /application\/json/i)

      const sessRes = await fetch(`${server.baseUrl}/api/admin/session/`, {
        headers: { connection: 'close' },
        signal: AbortSignal.timeout(5000),
      })
      await sessRes.arrayBuffer()
      assert.equal(sessRes.status, 401)
      assert.match(sessRes.headers.get('content-type') || '', /application\/json/i)
    } finally {
      await server.close()
    }
  })

  test('F15-T3: Vite dev returns 404 application/json for unknown /api/* paths', async () => {
    const server = await startViteServer({ mode: 'dev' })
    try {
      for (const method of ['GET', 'POST']) {
        const res = await fetch(`${server.baseUrl}/api/nonexistent`, {
          method,
          headers: { connection: 'close' },
          signal: AbortSignal.timeout(5000),
        })
        const bodyText = await res.text()
        assert.equal(res.status, 404)
        assert.match(res.headers.get('content-type') || '', /application\/json/i)
        const json = JSON.parse(bodyText)
        assert.ok(typeof json.error === 'string' && json.error.length > 0)
      }
    } finally {
      await server.close()
    }
  })

  test('F15-T4: Vite dev blocks static HTTP access to /api/*, /database_coding/*, /scripts/*, and /vercel.json', async () => {
    const server = await startViteServer({ mode: 'dev' })
    try {
      for (const rel of [
        '/api/_lib/auth.js',
        '/api/orders.js',
        '/database_coding/schema.sql',
        '/database_coding/seed.sql',
        '/scripts/hash-password.mjs',
        '/vercel.json',
      ]) {
        const res = await fetch(`${server.baseUrl}${rel}`, {
          headers: { connection: 'close' },
          signal: AbortSignal.timeout(5000),
        })
        await res.arrayBuffer()
        assert.ok([403, 404].includes(res.status), `Expected 403/404 for ${rel}, got ${res.status}`)
      }
    } finally {
      await server.close()
    }
  })

  test('F15-T5: Vite dev emits baseline security headers on HTML responses', async () => {
    const server = await startViteServer({ mode: 'dev' })
    try {
      const res = await fetch(`${server.baseUrl}/`, {
        headers: { connection: 'close' },
        signal: AbortSignal.timeout(5000),
      })
      await res.arrayBuffer()
      assert.equal(res.status, 200)
      assert.equal(res.headers.get('x-frame-options'), 'DENY')
      assert.equal(res.headers.get('x-content-type-options'), 'nosniff')
      assert.ok(res.headers.get('referrer-policy'))
      assert.equal(res.headers.get('cross-origin-opener-policy'), 'same-origin')
      assert.equal(res.headers.get('cross-origin-resource-policy'), 'same-origin')
    } finally {
      await server.close()
    }
  })

  test('F15-T6: Vite dev emits no-store and noindex headers on /admin and /admin/login', async () => {
    const server = await startViteServer({ mode: 'dev' })
    try {
      for (const p of ['/admin', '/admin/login']) {
        const res = await fetch(`${server.baseUrl}${p}`, {
          headers: { connection: 'close' },
          signal: AbortSignal.timeout(5000),
        })
        await res.arrayBuffer()
        assert.match(res.headers.get('cache-control') || '', /no-store/i)
        assert.match(res.headers.get('x-robots-tag') || '', /noindex/i)
      }
    } finally {
      await server.close()
    }
  })
})

// =============================================================================
// F16 — Dedicated Legal/Contact Routes & Explicit NotFoundPage
// =============================================================================
describe('F16: Dedicated Legal/Contact Routes & Explicit NotFoundPage', () => {
  test('F16-T1: /contact renders dedicated ContactPage with form and company contact details', async () => {
    const appSrc = await fs.promises.readFile(path.join(REPO_ROOT, 'src/App.jsx'), 'utf8')
    const segments = getRouteSegments(appSrc)
    const contactSeg = segments.find((s) => /path\s*=\s*(?:\{\s*)?["']\/contact["']/.test(s))
    assert.ok(contactSeg && /\bContactPage\b/.test(contactSeg), 'Expected /contact route rendering ContactPage in src/App.jsx')

    await withViteSsr(async (vite) => {
      const { default: React } = await import('react')
      const { renderToStaticMarkup } = await import('react-dom/server')
      const { MemoryRouter } = await import('react-router-dom')
      const { default: ContactPage } = await vite.ssrLoadModule('/src/pages/ContactPage.jsx')
      const html = renderToStaticMarkup(
        React.createElement(MemoryRouter, { initialEntries: ['/contact'] }, React.createElement(ContactPage)),
      )
      assert.ok(html.includes('<form'))
      assert.ok(html.includes('sales@patch4ever.com'))
      assert.ok(html.includes('1 866-847-2824'))
    })
  })

  test('F16-T2: /policies/privacy-policy and /policies/terms-and-conditions render dedicated PolicyPage', async () => {
    const appSrc = await fs.promises.readFile(path.join(REPO_ROOT, 'src/App.jsx'), 'utf8')
    assert.match(appSrc, /\/policies\/privacy-policy/)
    assert.match(appSrc, /\/policies\/terms-and-conditions/)
    assert.match(appSrc, /PolicyPage/)

    await withViteSsr(async (vite) => {
      const { default: React } = await import('react')
      const { renderToStaticMarkup } = await import('react-dom/server')
      const { MemoryRouter, Route, Routes } = await import('react-router-dom')
      const { default: PolicyPage } = await vite.ssrLoadModule('/src/pages/PolicyPage.jsx')

      const privacyHtml = renderToStaticMarkup(
        React.createElement(
          MemoryRouter,
          { initialEntries: ['/policies/privacy-policy'] },
          React.createElement(
            Routes,
            null,
            React.createElement(Route, { path: '/policies/privacy-policy', element: React.createElement(PolicyPage, { policy: 'privacy' }) }),
            React.createElement(Route, { path: '/policies/:slug', element: React.createElement(PolicyPage) }),
          ),
        ),
      )
      const termsHtml = renderToStaticMarkup(
        React.createElement(
          MemoryRouter,
          { initialEntries: ['/policies/terms-and-conditions'] },
          React.createElement(
            Routes,
            null,
            React.createElement(Route, { path: '/policies/terms-and-conditions', element: React.createElement(PolicyPage, { policy: 'terms' }) }),
            React.createElement(Route, { path: '/policies/:slug', element: React.createElement(PolicyPage) }),
          ),
        ),
      )
      assert.match(privacyHtml, /Privacy Policy/i)
      assert.match(termsHtml, /Terms/i)
    })
  })

  test('F16-T3: /payment-form defines a dedicated route distinct from NotFoundPage and generic fallback', async () => {
    const appSrc = await fs.promises.readFile(path.join(REPO_ROOT, 'src/App.jsx'), 'utf8')
    const segments = getRouteSegments(appSrc)
    const paymentSeg = segments.find((s) => /path\s*=\s*(?:\{\s*)?["']\/payment-form["']/.test(s))
    assert.ok(paymentSeg, 'Expected explicit /payment-form route in src/App.jsx')
    assert.match(paymentSeg, /element\s*=\s*\{/, 'Expected element prop on /payment-form route')
    assert.equal(/\bNotFoundPage\b/.test(paymentSeg), false, '/payment-form must not render NotFoundPage')
  })

  test('F16-T4: explicit catalog, content, blog, and 20 style routes are registered', async () => {
    const appSrc = await fs.promises.readFile(path.join(REPO_ROOT, 'src/App.jsx'), 'utf8')
    const requiredRoutes = [
      '/embroidered-patches',
      '/woven-patches',
      '/pvc-patches',
      '/printed-patches',
      '/name-patches',
      '/leather-patches',
      '/rush-patches',
      '/options',
      '/how-to-iron-on-patches',
      '/reviews',
      '/gallery',
      '/faq',
      '/about',
      '/custom-patches-guide',
      '/patch-university',
      '/customer-stories',
      '/sitemap',
      '/blog/',
      '/blog/:slug',
      '/hat-patches',
      '/fire-department-patches',
    ]
    for (const r of requiredRoutes) {
      assert.ok(
        appSrc.includes(`"${r}"`) || appSrc.includes(`'${r}'`) || appSrc.includes('ALL_PATCH_STYLES_ALPHA'),
        `Missing explicit route registration for ${r} in src/App.jsx`,
      )
    }

    await withViteSsr(async (vite) => {
      const { default: React } = await import('react')
      const { renderToStaticMarkup } = await import('react-dom/server')
      const { MemoryRouter } = await import('react-router-dom')
      const { default: CatalogPage } = await vite.ssrLoadModule('/src/pages/CatalogPage.jsx')
      const html = renderToStaticMarkup(
        React.createElement(
          MemoryRouter,
          { initialEntries: ['/embroidered-patches'] },
          React.createElement(CatalogPage, { onAddToCart: () => {} }),
        ),
      )
      assert.match(html, /Embroidered/i)
    })
  })

  test('F16-T5: catch-all * route renders NotFoundPage instead of CatalogPage', async () => {
    const appSrc = await fs.promises.readFile(path.join(REPO_ROOT, 'src/App.jsx'), 'utf8')
    const segments = getRouteSegments(appSrc)
    const wildcardSeg = segments.find((s) => /path\s*=\s*(?:\{\s*)?["']\*["']/.test(s))
    assert.ok(wildcardSeg, 'Expected catch-all * route in src/App.jsx')
    assert.equal(/\bCatalogPage\b/.test(wildcardSeg), false, 'Catch-all * must not render CatalogPage')
    assert.match(wildcardSeg, /\bNotFoundPage\b/)

    await withViteSsr(async (vite) => {
      const { default: React } = await import('react')
      const { renderToStaticMarkup } = await import('react-dom/server')
      const { MemoryRouter } = await import('react-router-dom')
      const { default: NotFoundPage } = await vite.ssrLoadModule('/src/pages/NotFoundPage.jsx')
      const html = renderToStaticMarkup(
        React.createElement(
          MemoryRouter,
          { initialEntries: ['/nonexistent-test-path'] },
          React.createElement(NotFoundPage),
        ),
      )
      assert.match(html, /404|Not Found/i)
      assert.match(html, /href=["']\//)
    })
  })

  test('F16-T6: all existing internal navigation links resolve to registered routes in App.jsx', async () => {
    const appSrc = await fs.promises.readFile(path.join(REPO_ROOT, 'src/App.jsx'), 'utf8')
    const siteDataSrc = await fs.promises.readFile(path.join(REPO_ROOT, 'src/data/siteData.js'), 'utf8')
    const headerSrc = await fs.promises.readFile(path.join(REPO_ROOT, 'src/components/Header.jsx'), 'utf8')
    const footerSrc = await fs.promises.readFile(path.join(REPO_ROOT, 'src/components/Footer.jsx'), 'utf8')
    const homeSrc = await fs.promises.readFile(path.join(REPO_ROOT, 'src/pages/HomePage.jsx'), 'utf8')
    const pillSrc = await fs.promises.readFile(path.join(REPO_ROOT, 'src/components/SplitPillCTA.jsx'), 'utf8')

    // Extract static internal paths from navigation components & siteData
    const linkSet = new Set()
    for (const src of [siteDataSrc, headerSrc, footerSrc, homeSrc, pillSrc]) {
      for (const m of src.matchAll(/(?:to|href)\s*[:=]\s*(?:\{\s*)?['"](\/[^'"#?]*)['"]/g)) {
        linkSet.add(m[1])
      }
    }
    assert.ok(linkSet.size >= 25, `Expected >=25 internal navigation links, found ${linkSet.size}`)

    // Collect explicit routes from App.jsx plus dynamic PATCH_TYPES / ALL_PATCH_STYLES_ALPHA / BLOG_POSTS if mapped
    const routeSet = new Set()
    for (const m of appSrc.matchAll(/path\s*=\s*(?:\{\s*)?["']([^"']+)["']/g)) {
      routeSet.add(m[1])
    }
    if (appSrc.includes('PATCH_TYPES')) {
      for (const m of siteDataSrc.matchAll(/href:\s*'(\/[^']+-patches)'/g)) {
        routeSet.add(m[1])
      }
    }
    if (appSrc.includes('ALL_PATCH_STYLES_ALPHA') || appSrc.includes('STYLE_CATEGORIES')) {
      for (const m of siteDataSrc.matchAll(/href:\s*'(\/[^']+-patches)'/g)) {
        routeSet.add(m[1])
      }
    }

    for (const link of linkSet) {
      if (link.startsWith('/blog/') && link !== '/blog/' && routeSet.has('/blog/:slug')) continue
      const normalizedMatch =
        routeSet.has(link) ||
        (link.endsWith('/') && link.length > 1 && routeSet.has(link.slice(0, -1))) ||
        routeSet.has(`${link}/`)
      assert.ok(normalizedMatch, `Internal navigation link "${link}" has no matching route in src/App.jsx`)
    }
  })
})
