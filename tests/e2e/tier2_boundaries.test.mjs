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
  if (!fs.existsSync(dirPath)) return results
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

function runHashCli(args, stdinText) {
  const scriptPath = path.join(REPO_ROOT, 'scripts/hash-password.mjs')
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [scriptPath, ...args], {
      cwd: REPO_ROOT,
      shell: false,
      windowsHide: true,
      stdio: ['pipe', 'pipe', 'pipe'],
    })
    let stdout = ''
    let stderr = ''
    child.stdout.on('data', (c) => {
      stdout += c.toString('utf8')
    })
    child.stderr.on('data', (c) => {
      stderr += c.toString('utf8')
    })
    child.once('exit', (code) => resolve({ code, stdout, stderr }))
    if (stdinText !== undefined) {
      child.stdin.write(stdinText)
      child.stdin.end()
    }
  })
}

async function loadSsrModuleOrFail(vite, spec) {
  try {
    return await vite.ssrLoadModule(spec)
  } catch (err) {
    assert.fail(`Failed to load ${spec} via Vite SSR: ${err?.message || err}`)
  }
}

// =============================================================================
// F1 — Shared Pricing & Leather/PVC Variants
// =============================================================================
describe('F1: Shared Pricing & Leather/PVC Variants (Tier 2 Boundaries)', () => {
  test('F1-B1: width/height exact bounds (0.49 fail, 0.50 pass, 24.00 pass, 24.01 fail, asymmetric 0.5x24)', async () => {
    const { DEFAULT_CATALOG_CONFIG, calculateOrderPricing, lookupUnitPrice } = await dynamicImport('shared/pricing.js')

    for (const [w, h] of [
      [0.49, 3],
      [3, 0.49],
      [24.01, 3],
      [3, 24.01],
    ]) {
      const res = calculateOrderPricing({
        catalog: DEFAULT_CATALOG_CONFIG,
        patchType: 'embroidered',
        qty: 100,
        width: w,
        height: h,
      })
      assert.equal(res.ok, false, `Expected failure for dimensions (${w}, ${h})`)
      assert.ok(typeof res.error === 'string' && res.error.length > 0)
    }

    const minSq = calculateOrderPricing({
      catalog: DEFAULT_CATALOG_CONFIG,
      patchType: 'embroidered',
      qty: 100,
      width: 0.5,
      height: 0.5,
    })
    assert.equal(minSq.ok, true)
    assert.equal(minSq.data.width, '0.50')
    assert.equal(minSq.data.height, '0.50')
    assert.equal(minSq.data.size, 0.5)

    const maxSq = calculateOrderPricing({
      catalog: DEFAULT_CATALOG_CONFIG,
      patchType: 'embroidered',
      qty: 100,
      width: 24,
      height: 24,
    })
    assert.equal(maxSq.ok, true)
    assert.equal(maxSq.data.width, '24.00')
    assert.equal(maxSq.data.height, '24.00')
    assert.equal(maxSq.data.size, 24)
    assert.equal(
      maxSq.data.baseUnitPrice,
      lookupUnitPrice({ patchType: 'embroidered', coverage: 'minimum', sizeInches: 7, qty: 100 }),
    )

    const asym = calculateOrderPricing({
      catalog: DEFAULT_CATALOG_CONFIG,
      patchType: 'embroidered',
      qty: 100,
      width: 0.5,
      height: 24,
    })
    assert.equal(asym.ok, true)
    assert.equal(asym.data.size, 12.25)
    assert.equal(
      asym.data.baseUnitPrice,
      lookupUnitPrice({ patchType: 'embroidered', coverage: 'minimum', sizeInches: 7, qty: 100 }),
    )
  })

  test('F1-B2: parseStrictNumber rejects formula injection, scientific notation, units, NaN, Infinity, empty/non-numeric', async () => {
    const { DEFAULT_CATALOG_CONFIG, calculateOrderPricing } = await dynamicImport('shared/pricing.js')
    const badInputs = ['=CMD()', 'not-a-num', '', '3px', '1e2', 'NaN', 'Infinity', NaN, Infinity, -Infinity, -3, 0, null, undefined, {}, []]

    for (const bad of badInputs) {
      const badW = calculateOrderPricing({
        catalog: DEFAULT_CATALOG_CONFIG,
        patchType: 'embroidered',
        qty: 100,
        width: bad,
        height: 3,
      })
      assert.equal(badW.ok, false, `Expected width ${String(bad)} to fail`)
      assert.ok(typeof badW.error === 'string' && badW.error.length > 0)

      const badH = calculateOrderPricing({
        catalog: DEFAULT_CATALOG_CONFIG,
        patchType: 'embroidered',
        qty: 100,
        width: 3,
        height: bad,
      })
      assert.equal(badH.ok, false, `Expected height ${String(bad)} to fail`)
      assert.ok(typeof badH.error === 'string' && badH.error.length > 0)
    }
  })

  test('F1-B3: quantity exact bounds (minQty-1, minQty, 1000000, 1000001, floats, <=0)', async () => {
    const { DEFAULT_CATALOG_CONFIG, calculateOrderPricing } = await dynamicImport('shared/pricing.js')

    for (const [patchType, minQty] of [
      ['embroidered', 10],
      ['pvc', 50],
      ['leather', 25],
    ]) {
      const below = calculateOrderPricing({ catalog: DEFAULT_CATALOG_CONFIG, patchType, width: 3, height: 3, qty: minQty - 1 })
      assert.equal(below.ok, false, `Expected ${patchType} qty ${minQty - 1} to fail`)

      const exactMin = calculateOrderPricing({ catalog: DEFAULT_CATALOG_CONFIG, patchType, width: 3, height: 3, qty: minQty })
      assert.equal(exactMin.ok, true, `Expected ${patchType} qty ${minQty} to pass`)
      assert.equal(exactMin.data.totalPrice, Number((exactMin.data.unitPrice * minQty).toFixed(2)))
    }

    const maxPass = calculateOrderPricing({
      catalog: DEFAULT_CATALOG_CONFIG,
      patchType: 'embroidered',
      width: 3,
      height: 3,
      qty: 1000000,
    })
    assert.equal(maxPass.ok, true)
    assert.equal(maxPass.data.qty, 1000000)
    assert.equal(maxPass.data.totalPrice, Number((maxPass.data.unitPrice * 1000000).toFixed(2)))

    for (const badQty of [1000001, 10.5, 100.001, 0, -1, NaN, Infinity, '100abc']) {
      const res = calculateOrderPricing({
        catalog: DEFAULT_CATALOG_CONFIG,
        patchType: 'embroidered',
        width: 3,
        height: 3,
        qty: badQty,
      })
      assert.equal(res.ok, false, `Expected qty ${String(badQty)} to fail`)
    }
  })

  test('F1-B4: lookupUnitPrice size & qty step boundaries and fallback clamping', async () => {
    const { lookupUnitPrice, EMBROIDERED_COVERAGE_TABLES, PVC_2D_ROWS } = await dynamicImport('shared/pricing.js')

    assert.equal(
      lookupUnitPrice({ patchType: 'embroidered', coverage: 'minimum', sizeInches: 2.0, qty: 100 }),
      EMBROIDERED_COVERAGE_TABLES.minimum['2.00'][3],
    )
    assert.equal(lookupUnitPrice({ patchType: 'embroidered', coverage: 'minimum', sizeInches: 2.0, qty: 100 }), 1.48)
    assert.equal(lookupUnitPrice({ patchType: 'embroidered', coverage: 'minimum', sizeInches: 2.01, qty: 100 }), 1.7)

    assert.equal(lookupUnitPrice({ patchType: 'pvc', pvcStyle: '2D', sizeInches: 4.0, qty: 50 }), PVC_2D_ROWS['4.00'][0])
    assert.equal(lookupUnitPrice({ patchType: 'pvc', pvcStyle: '2D', sizeInches: 4.01, qty: 50 }), PVC_2D_ROWS['4.00'][0])
    assert.equal(lookupUnitPrice({ patchType: 'pvc', pvcStyle: '2D', sizeInches: 4.01, qty: 50 }), 7.66)

    assert.equal(lookupUnitPrice({ patchType: 'embroidered', coverage: 'minimum', sizeInches: 3, qty: 49 }), 6.81)
    assert.equal(lookupUnitPrice({ patchType: 'embroidered', coverage: 'minimum', sizeInches: 3, qty: 50 }), 2.98)
    assert.equal(lookupUnitPrice({ patchType: 'embroidered', coverage: 'minimum', sizeInches: 3, qty: 99 }), 2.98)
    assert.equal(lookupUnitPrice({ patchType: 'embroidered', coverage: 'minimum', sizeInches: 3, qty: 100 }), 1.99)

    assert.equal(lookupUnitPrice({ patchType: 'embroidered', coverage: 'minimum', sizeInches: 'abc', qty: 'xyz' }), 1.99)
  })

  test('F1-B5: leather 8-variant / PVC 2D-3D canonicalization, conflict rejection, and rush boundaries', async () => {
    const {
      DEFAULT_CATALOG_CONFIG,
      LEATHER_VARIANTS,
      calculateOrderPricing,
      canonicalizeLeatherVariant,
      lookupUnitPrice,
    } = await dynamicImport('shared/pricing.js')

    for (const [key, variant] of Object.entries(LEATHER_VARIANTS)) {
      assert.equal(canonicalizeLeatherVariant(key), key)
      assert.equal(canonicalizeLeatherVariant(variant.label), key)
      const calc = calculateOrderPricing({
        catalog: DEFAULT_CATALOG_CONFIG,
        patchType: 'leather',
        leatherVariant: variant.label,
        width: 3,
        height: 3,
        qty: 100,
      })
      assert.equal(calc.ok, true, `Expected leather variant ${key} to price`)
      assert.equal(calc.data.leatherVariant, key)
      assert.equal(calc.data.baseUnitPrice, variant.rows['3.00'][2])
    }

    // Color-fill must not misclassify as debossed
    assert.equal(canonicalizeLeatherVariant('Faux Leather Debossed w/ Color-Fill Patches'), 'faux-colorfill')
    assert.equal(lookupUnitPrice({ patchType: 'leather', leatherVariant: 'Faux Leather Debossed w/ Color-Fill Patches', sizeInches: 3, qty: 100 }), 4.7)
    assert.equal(lookupUnitPrice({ patchType: 'leather', leatherVariant: 'faux-debossed', sizeInches: 3, qty: 100 }), 4.24)

    const pvcConflict = calculateOrderPricing({
      catalog: DEFAULT_CATALOG_CONFIG,
      patchType: 'pvc',
      pvcStyle: '2D',
      coverage: '3D Molded PVC',
      width: 3,
      height: 3,
      qty: 50,
    })
    assert.equal(pvcConflict.ok, false)

    const leatherConflict = calculateOrderPricing({
      catalog: DEFAULT_CATALOG_CONFIG,
      patchType: 'leather',
      leatherVariant: 'faux-uv',
      coverage: 'genuine-debossed',
      width: 3,
      height: 3,
      qty: 25,
    })
    assert.equal(leatherConflict.ok, false)

    const pvcStandardCov = calculateOrderPricing({
      catalog: DEFAULT_CATALOG_CONFIG,
      patchType: 'pvc',
      pvcStyle: '2D',
      coverage: 'Standard',
      width: 3,
      height: 3,
      qty: 50,
    })
    assert.equal(pvcStandardCov.ok, true)
    assert.equal(pvcStandardCov.data.pvcStyle, '2D')

    const embRush = calculateOrderPricing({
      catalog: DEFAULT_CATALOG_CONFIG,
      patchType: 'embroidered',
      width: 3,
      height: 3,
      qty: 100,
      rush: true,
    })
    assert.equal(embRush.ok, true)
    assert.equal(embRush.data.unitPrice, Number((embRush.data.baseUnitPrice + 0.45).toFixed(2)))

    for (const nonRushType of ['woven', 'pvc', 'printed', 'name', 'leather']) {
      const minQty = nonRushType === 'pvc' ? 50 : nonRushType === 'leather' ? 25 : 10
      const res = calculateOrderPricing({
        catalog: DEFAULT_CATALOG_CONFIG,
        patchType: nonRushType,
        width: 3,
        height: 3,
        qty: minQty,
        rush: true,
      })
      assert.equal(res.ok, false, `Expected rush=true on ${nonRushType} to fail`)
    }

    const stringRush = calculateOrderPricing({
      catalog: DEFAULT_CATALOG_CONFIG,
      patchType: 'embroidered',
      width: 3,
      height: 3,
      qty: 100,
      rush: 'true',
    })
    assert.equal(stringRush.ok, false)
  })

  test('F1-B6: upgrades max 10 vs 11, deduplication, disabled catalog items, and shape allowlist', async () => {
    const { ALLOWED_SHAPES, DEFAULT_CATALOG_CONFIG, calculateOrderPricing } = await dynamicImport('shared/pricing.js')

    const customCat = structuredClone(DEFAULT_CATALOG_CONFIG)
    for (let i = 0; i < 11; i++) {
      customCat.upgrades.push({ id: `extra-${i}`, name: `Extra ${i}`, pricePerPatch: 0.05, enabled: true })
    }
    customCat.borders[1].enabled = false
    customCat.backings[1].enabled = false
    customCat.upgrades[0].enabled = false

    const tenUniqueIds = Array.from({ length: 10 }, (_, i) => `extra-${i}`)
    const ok10 = calculateOrderPricing({
      catalog: customCat,
      patchType: 'embroidered',
      width: 3,
      height: 3,
      qty: 100,
      upgrades: tenUniqueIds,
    })
    assert.equal(ok10.ok, true)
    assert.equal(ok10.data.upgradeIds.length, 10)
    assert.equal(ok10.data.unitPrice, Number((ok10.data.baseUnitPrice + 0.5).toFixed(2)))

    // Duplicate IDs within <= 10 entries do not double-charge
    const dupUpgrades = ['extra-0', 'extra-0', 'extra-1']
    const deduped = calculateOrderPricing({
      catalog: customCat,
      patchType: 'embroidered',
      width: 3,
      height: 3,
      qty: 100,
      upgrades: dupUpgrades,
    })
    assert.equal(deduped.ok, true)
    assert.deepEqual(deduped.data.upgradeIds, ['extra-0', 'extra-1'])
    assert.equal(deduped.data.unitPrice, Number((deduped.data.baseUnitPrice + 0.1).toFixed(2)))

    // 11 entries fails (> 10 max)
    const elevenEntries = [...tenUniqueIds, 'extra-10']
    const tooMany = calculateOrderPricing({
      catalog: customCat,
      patchType: 'embroidered',
      width: 3,
      height: 3,
      qty: 100,
      upgrades: elevenEntries,
    })
    assert.equal(tooMany.ok, false)

    const elevenWithDup = [...tenUniqueIds, 'extra-0']
    assert.equal(
      calculateOrderPricing({
        catalog: customCat,
        patchType: 'embroidered',
        width: 3,
        height: 3,
        qty: 100,
        upgrades: elevenWithDup,
      }).ok,
      false,
    )

    assert.equal(
      calculateOrderPricing({ catalog: customCat, patchType: 'embroidered', width: 3, height: 3, qty: 100, border: 'hot-cut' }).ok,
      false,
    )
    assert.equal(
      calculateOrderPricing({ catalog: customCat, patchType: 'embroidered', width: 3, height: 3, qty: 100, backing: customCat.backings[1].id }).ok,
      false,
    )
    assert.equal(
      calculateOrderPricing({ catalog: customCat, patchType: 'embroidered', width: 3, height: 3, qty: 100, upgrades: [customCat.upgrades[0].id] }).ok,
      false,
    )
    assert.equal(
      calculateOrderPricing({ catalog: customCat, patchType: 'embroidered', width: 3, height: 3, qty: 100, upgrades: 'glow-thread' }).ok,
      false,
    )

    for (const validShape of ALLOWED_SHAPES) {
      const sRes = calculateOrderPricing({
        catalog: DEFAULT_CATALOG_CONFIG,
        patchType: 'embroidered',
        width: 3,
        height: 3,
        qty: 100,
        shape: validShape,
      })
      assert.equal(sRes.ok, true)
      assert.equal(sRes.data.shape, validShape)
    }
    assert.equal(
      calculateOrderPricing({ catalog: DEFAULT_CATALOG_CONFIG, patchType: 'embroidered', width: 3, height: 3, qty: 100, shape: 'Star' }).ok,
      false,
    )
    assert.equal(
      calculateOrderPricing({ catalog: DEFAULT_CATALOG_CONFIG, patchType: 'embroidered', width: 3, height: 3, qty: 100, shape: 123 }).ok,
      false,
    )
  })
})

// =============================================================================
// F2 — Shared Catalog Defaults & Schema Validator
// =============================================================================
describe('F2: Shared Catalog Defaults & Schema Validator (Tier 2 Boundaries)', () => {
  test('F2-B1: empty arrays fail on required categories while upgrades: [] passes and upgrades: undefined fails', async () => {
    const { DEFAULT_CATALOG_CONFIG } = await dynamicImport('shared/pricing.js')
    const { validateCatalogConfig } = await dynamicImport('shared/validation.js')

    for (const reqKey of ['patchTypes', 'borders', 'backings']) {
      const cfg = structuredClone(DEFAULT_CATALOG_CONFIG)
      cfg[reqKey] = []
      const res = validateCatalogConfig(cfg)
      assert.equal(res.ok, false, `Expected ${reqKey}: [] to fail`)
    }

    const undefUpg = structuredClone(DEFAULT_CATALOG_CONFIG)
    undefUpg.upgrades = undefined
    assert.equal(validateCatalogConfig(undefUpg).ok, false)

    const emptyUpg = structuredClone(DEFAULT_CATALOG_CONFIG)
    emptyUpg.upgrades = []
    const okRes = validateCatalogConfig(emptyUpg)
    assert.equal(okRes.ok, true)
    assert.deepEqual(okRes.config.upgrades, [])
  })

  test('F2-B2: all-disabled items fail for patchTypes/borders/backings but pass for upgrades', async () => {
    const { DEFAULT_CATALOG_CONFIG } = await dynamicImport('shared/pricing.js')
    const { validateCatalogConfig } = await dynamicImport('shared/validation.js')

    for (const reqKey of ['patchTypes', 'borders', 'backings']) {
      const cfg = structuredClone(DEFAULT_CATALOG_CONFIG)
      cfg[reqKey] = cfg[reqKey].map((item) => ({ ...item, enabled: false }))
      assert.equal(validateCatalogConfig(cfg).ok, false, `Expected all-disabled ${reqKey} to fail`)
    }

    const cfgUpgDisabled = structuredClone(DEFAULT_CATALOG_CONFIG)
    cfgUpgDisabled.upgrades = cfgUpgDisabled.upgrades.map((item) => ({ ...item, enabled: false }))
    const okRes = validateCatalogConfig(cfgUpgDisabled)
    assert.equal(okRes.ok, true)
    assert.equal(okRes.config.upgrades.every((u) => u.enabled === false), true)
  })

  test('F2-B3: exact 1..20 vs 21 item bounds across all 4 catalog categories', async () => {
    const { DEFAULT_CATALOG_CONFIG } = await dynamicImport('shared/pricing.js')
    const { validateCatalogConfig } = await dynamicImport('shared/validation.js')

    const makeItems = (catKey, count) =>
      Array.from({ length: count }, (_, i) => {
        if (catKey === 'patchTypes') {
          return { id: `pt-${i}`, name: `Type ${i}`, enabled: i === 0, minQty: 10, turnaround: '2 weeks', rushAvailable: false, rushFeePerPatch: 0 }
        }
        if (catKey === 'borders' || catKey === 'backings') {
          return { id: `item-${i}`, name: `Item ${i}`, note: 'Note', pricePerPatch: 0, enabled: i === 0 }
        }
        return { id: `upg-${i}`, name: `Upg ${i}`, pricePerPatch: 0.1, enabled: true }
      })

    for (const catKey of ['patchTypes', 'borders', 'backings', 'upgrades']) {
      const oneCfg = structuredClone(DEFAULT_CATALOG_CONFIG)
      oneCfg[catKey] = makeItems(catKey, 1)
      assert.equal(validateCatalogConfig(oneCfg).ok, true, `Expected 1 item in ${catKey} to pass`)

      const twentyCfg = structuredClone(DEFAULT_CATALOG_CONFIG)
      twentyCfg[catKey] = makeItems(catKey, 20)
      assert.equal(validateCatalogConfig(twentyCfg).ok, true, `Expected 20 items in ${catKey} to pass`)

      const twentyOneCfg = structuredClone(DEFAULT_CATALOG_CONFIG)
      twentyOneCfg[catKey] = makeItems(catKey, 21)
      assert.equal(validateCatalogConfig(twentyOneCfg).ok, false, `Expected 21 items in ${catKey} to fail`)
    }
  })

  test('F2-B4: pricePerPatch & rushFeePerPatch exact bounds (0, 500, -0.01, 500.01, NaN, Infinity, rounding)', async () => {
    const { DEFAULT_CATALOG_CONFIG } = await dynamicImport('shared/pricing.js')
    const { validateCatalogConfig } = await dynamicImport('shared/validation.js')

    for (const badPrice of [-0.01, 500.01, NaN, Infinity, '1.50']) {
      const cfgBorder = structuredClone(DEFAULT_CATALOG_CONFIG)
      cfgBorder.borders[0].pricePerPatch = badPrice
      assert.equal(validateCatalogConfig(cfgBorder).ok, false, `Expected border price ${String(badPrice)} to fail`)

      const cfgRush = structuredClone(DEFAULT_CATALOG_CONFIG)
      cfgRush.patchTypes[0].rushFeePerPatch = badPrice
      assert.equal(validateCatalogConfig(cfgRush).ok, false, `Expected rushFeePerPatch ${String(badPrice)} to fail`)
    }

    const zeroCfg = structuredClone(DEFAULT_CATALOG_CONFIG)
    zeroCfg.borders[0].pricePerPatch = 0
    zeroCfg.backings[0].pricePerPatch = 0
    zeroCfg.upgrades[0].pricePerPatch = 0
    zeroCfg.patchTypes[0].rushFeePerPatch = 0
    const zeroRes = validateCatalogConfig(zeroCfg)
    assert.equal(zeroRes.ok, true)
    assert.equal(zeroRes.config.borders[0].pricePerPatch, 0)

    const maxCfg = structuredClone(DEFAULT_CATALOG_CONFIG)
    maxCfg.borders[0].pricePerPatch = 500
    maxCfg.patchTypes[0].rushFeePerPatch = 500
    const maxRes = validateCatalogConfig(maxCfg)
    assert.equal(maxRes.ok, true)
    assert.equal(maxRes.config.borders[0].pricePerPatch, 500)
    assert.equal(maxRes.config.patchTypes[0].rushFeePerPatch, 500)

    const roundCfg = structuredClone(DEFAULT_CATALOG_CONFIG)
    roundCfg.upgrades[0].pricePerPatch = 1.236
    const roundRes = validateCatalogConfig(roundCfg)
    assert.equal(roundRes.ok, true)
    assert.equal(roundRes.config.upgrades[0].pricePerPatch, 1.24)
  })

  test('F2-B5: minQty integer bounds (0, 1, 10000, 10001, 10.5) & duplicate ID rejection across all 4 categories', async () => {
    const { DEFAULT_CATALOG_CONFIG } = await dynamicImport('shared/pricing.js')
    const { validateCatalogConfig } = await dynamicImport('shared/validation.js')

    for (const badMin of [0, 10001, 10.5, '10']) {
      const cfg = structuredClone(DEFAULT_CATALOG_CONFIG)
      cfg.patchTypes[0].minQty = badMin
      assert.equal(validateCatalogConfig(cfg).ok, false, `Expected minQty ${String(badMin)} to fail`)
    }

    for (const goodMin of [1, 10000]) {
      const cfg = structuredClone(DEFAULT_CATALOG_CONFIG)
      cfg.patchTypes[0].minQty = goodMin
      const res = validateCatalogConfig(cfg)
      assert.equal(res.ok, true, `Expected minQty ${goodMin} to pass`)
      assert.equal(res.config.patchTypes[0].minQty, goodMin)
    }

    for (const catKey of ['patchTypes', 'borders', 'backings', 'upgrades']) {
      const cfg = structuredClone(DEFAULT_CATALOG_CONFIG)
      cfg[catKey][1].id = cfg[catKey][0].id
      assert.equal(validateCatalogConfig(cfg).ok, false, `Expected duplicate id in ${catKey} to fail`)
    }
  })

  test('F2-B6: id regex/length (1..40 vs 41), name (1..80 vs 81), note/turnaround (120 vs 121), & non-string/boolean types', async () => {
    const { DEFAULT_CATALOG_CONFIG } = await dynamicImport('shared/pricing.js')
    const { validateCatalogConfig } = await dynamicImport('shared/validation.js')

    const validBoundaryCfg = structuredClone(DEFAULT_CATALOG_CONFIG)
    validBoundaryCfg.patchTypes[0].id = 'a'
    validBoundaryCfg.patchTypes[1].id = 'a'.repeat(40)
    validBoundaryCfg.patchTypes[0].name = 'N'.repeat(80)
    validBoundaryCfg.patchTypes[0].turnaround = 'T'.repeat(120)
    validBoundaryCfg.borders[0].note = 'B'.repeat(120)
    const okRes = validateCatalogConfig(validBoundaryCfg)
    assert.equal(okRes.ok, true)

    const badMutations = [
      (c) => { c.patchTypes[0].id = 'a'.repeat(41) },
      (c) => { c.patchTypes[0].id = 'Upper' },
      (c) => { c.patchTypes[0].id = '' },
      (c) => { c.patchTypes[0].name = '   ' },
      (c) => { c.patchTypes[0].name = 'N'.repeat(81) },
      (c) => { c.patchTypes[0].name = 123 },
      (c) => { c.patchTypes[0].turnaround = 'T'.repeat(121) },
      (c) => { c.patchTypes[0].turnaround = 123 },
      (c) => { c.borders[0].note = 'B'.repeat(121) },
      (c) => { c.borders[0].note = 123 },
      (c) => { c.patchTypes[0].rushAvailable = 'yes' },
      (c) => { c.borders[0].enabled = 1 },
    ]
    for (let i = 0; i < badMutations.length; i++) {
      const cfg = structuredClone(DEFAULT_CATALOG_CONFIG)
      badMutations[i](cfg)
      assert.equal(validateCatalogConfig(cfg).ok, false, `Expected mutation #${i} to fail`)
    }
  })
})

// =============================================================================
// F3 — Shared Email & Artwork Magic-Byte Validation
// =============================================================================
describe('F3: Shared Email & Artwork Magic-Byte Validation (Tier 2 Boundaries)', () => {
  test('F3-B1: isValidEmail exact 150 vs 151 char boundary and non-string/empty inputs', async () => {
    const { MAX_EMAIL_LENGTH, isValidEmail } = await dynamicImport('shared/validation.js')
    assert.equal(MAX_EMAIL_LENGTH, 150)

    const email150 = `${'a'.repeat(138)}@example.com`
    const email151 = `${'a'.repeat(139)}@example.com`
    assert.equal(email150.length, 150)
    assert.equal(email151.length, 151)

    assert.equal(isValidEmail(email150), true)
    assert.equal(isValidEmail(email151), false)
    for (const bad of ['', null, undefined, 123, {}, []]) {
      assert.equal(isValidEmail(bad), false)
    }
  })

  test('F3-B2: isValidEmail rejects missing TLD, short TLD, consecutive/edge dots/hyphens, whitespace, CRLF; accepts punycode', async () => {
    const { isValidEmail } = await dynamicImport('shared/validation.js')

    const invalidEmails = [
      'a@b',
      'user@localhost',
      'a@b.c',
      'a..b@example.com',
      'a@b..com',
      '.a@example.com',
      'a.@example.com',
      'a@-example.com',
      'a@example-.com',
      ' a@example.com',
      'a@example.com ',
      'a@example.com\r\nBcc:x@y.com',
      'a@example.com\n',
    ]
    for (const bad of invalidEmails) {
      assert.equal(isValidEmail(bad), false, `Expected invalid email rejected: ${JSON.stringify(bad)}`)
    }

    assert.equal(isValidEmail('user.name+tag@sub-1.example.xn--p1ai'), true)
  })

  test('F3-B3: validateArtworkMagicBytes truncated <8-byte headers, exact min headers, & 10MB cap', async () => {
    const { MAX_ARTWORK_BYTES, validateArtworkMagicBytes } = await dynamicImport('shared/validation.js')
    assert.equal(MAX_ARTWORK_BYTES, 10 * 1024 * 1024)

    const truncatedCases = [
      [Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a]), 'a.png'],
      [Uint8Array.from([0xff, 0xd8]), 'a.jpg'],
      [Buffer.from('GIF89', 'ascii'), 'a.gif'],
      [Buffer.from('RIFF\0\0\0\0WEB', 'latin1'), 'a.webp'],
      [Buffer.from('%PDF', 'ascii'), 'a.pdf'],
    ]
    for (const [bytes, name] of truncatedCases) {
      assert.equal(validateArtworkMagicBytes(bytes, name).ok, false, `Expected truncated ${name} to fail`)
    }

    const exactMinCases = [
      [Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), 'a.png', 'image/png'],
      [Uint8Array.from([0xff, 0xd8, 0xff]), 'a.jpg', 'image/jpeg'],
      [Buffer.from('GIF87a', 'ascii'), 'a.gif', 'image/gif'],
      [Buffer.from('RIFF\0\0\0\0WEBP', 'latin1'), 'a.webp', 'image/webp'],
    ]
    for (const [bytes, name, expectedMime] of exactMinCases) {
      const res = validateArtworkMagicBytes(bytes, name)
      assert.equal(res.ok, true, `Expected exact min ${name} to pass: ${res.error}`)
      assert.equal(res.mime, expectedMime)
    }

    const pngHeader = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]
    const exact10Mb = new Uint8Array(MAX_ARTWORK_BYTES)
    exact10Mb.set(pngHeader, 0)
    assert.equal(validateArtworkMagicBytes(exact10Mb, 'max.png').ok, true)

    const over10Mb = new Uint8Array(MAX_ARTWORK_BYTES + 1)
    over10Mb.set(pngHeader, 0)
    assert.equal(validateArtworkMagicBytes(over10Mb, 'over.png').ok, false)
  })

  test('F3-B4: disguised executables, archives, SVG/HTML/PHP, UTF-8 BOM, & GIF polyglot rejected', async () => {
    const { validateArtworkMagicBytes } = await dynamicImport('shared/validation.js')

    const disguised = [
      [Buffer.from('MZ\x90\x00\x03\x00\x00\x00', 'latin1'), 'exec.png'],
      [Uint8Array.from([0x7f, 0x45, 0x4c, 0x46, 0x02, 0x01, 0x01, 0x00]), 'elf.png'],
      [Uint8Array.from([0xfe, 0xed, 0xfa, 0xce, 0x00, 0x00, 0x00, 0x00]), 'macho.png'],
      [Buffer.from('#!/bin/sh\necho hi', 'ascii'), 'sh.png'],
      [Uint8Array.from([0x50, 0x4b, 0x03, 0x04, 0x14, 0x00, 0x00, 0x00]), 'zip.png'],
      [Buffer.from('<svg xmlns="http://www.w3.org/2000/svg">', 'utf8'), 'vec.png'],
      [Buffer.from('\xef\xbb\xbf<svg></svg>', 'latin1'), 'bom.png'],
      [Buffer.from('  \n<!DOCTYPE html><html>', 'utf8'), 'doc.png'],
      [Buffer.from('<?php echo 1; ?>', 'utf8'), 'php.png'],
      [Buffer.from('GIF89a<script>alert(1)</script>', 'ascii'), 'polyglot.gif'],
    ]

    for (const [bytes, name] of disguised) {
      const res = validateArtworkMagicBytes(bytes, name)
      assert.equal(res.ok, false, `Expected disguised ${name} to be rejected`)
      assert.ok(typeof res.error === 'string' && res.error.length > 0)
    }
  })

  test('F3-B5: all 7 valid magic-byte families, .ai dual MIME (PS & PDF), ArrayBuffer & DataView support', async () => {
    const { validateArtworkMagicBytes } = await dynamicImport('shared/validation.js')

    const validPairs = [
      [Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00]), 'crest.png', 'image/png', '.png'],
      [Uint8Array.from([0xff, 0xd8, 0xff, 0xe0]), 'a.jpg', 'image/jpeg', '.jpg'],
      [Uint8Array.from([0xff, 0xd8, 0xff, 0xe1]), 'b.jpeg', 'image/jpeg', '.jpeg'],
      [Buffer.from('GIF87a\x01\x00', 'latin1'), 'c1.gif', 'image/gif', '.gif'],
      [Buffer.from('GIF89a\x01\x00', 'latin1'), 'c2.gif', 'image/gif', '.gif'],
      [Buffer.from('RIFF\x24\x00\x00\x00WEBPVP8 ', 'latin1'), 'd.webp', 'image/webp', '.webp'],
      [Buffer.from('%PDF-1.7\n', 'ascii'), 'e.pdf', 'application/pdf', '.pdf'],
      [Buffer.from('%!PS-Adobe-3.0\n', 'ascii'), 'f.eps', 'application/postscript', '.eps'],
      [Buffer.from('%!PS-Adobe-3.0\n', 'ascii'), 'g1.ai', 'application/postscript', '.ai'],
      [Buffer.from('%PDF-1.7\n', 'ascii'), 'g2.ai', 'application/pdf', '.ai'],
      [Buffer.from('8BPS\x00\x01\x00\x00', 'latin1'), 'h.psd', 'image/vnd.adobe.photoshop', '.psd'],
    ]

    for (const [bytes, filename, expectedMime, expectedExt] of validPairs) {
      const res = validateArtworkMagicBytes(bytes, filename)
      assert.equal(res.ok, true, `Expected ${filename} to pass: ${res.error}`)
      assert.equal(res.mime, expectedMime)
      assert.equal(res.ext, expectedExt)
    }

    const pngArr = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
    assert.equal(validateArtworkMagicBytes(pngArr.buffer, 'ab.png').ok, true)
    assert.equal(validateArtworkMagicBytes(new DataView(pngArr.buffer), 'dv.png').ok, true)
  })

  test('F3-B6: filename edge cases (empty, null-byte, dotfile, uppercase, path prefix), extension mismatch, & non-buffer', async () => {
    const { validateArtworkMagicBytes } = await dynamicImport('shared/validation.js')
    const validPng = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])

    for (const badName of ['', '   ', 'art\0.png', 'noext', '.png', 'wrong.jpg', 'wrong.pdf']) {
      assert.equal(validateArtworkMagicBytes(validPng, badName).ok, false, `Expected filename ${JSON.stringify(badName)} to fail`)
    }
    assert.equal(validateArtworkMagicBytes(Buffer.from('%PDF-1.7\n', 'ascii'), 'doc.eps').ok, false)
    assert.equal(validateArtworkMagicBytes('not-bytes', 'a.png').ok, false)
    assert.equal(validateArtworkMagicBytes(null, 'a.png').ok, false)

    const upper = validateArtworkMagicBytes(validPng, 'ART.PNG')
    assert.equal(upper.ok, true)
    assert.equal(upper.ext, '.png')

    const nested = validateArtworkMagicBytes(validPng, 'dir/../../art.png')
    assert.equal(nested.ok, true)
    assert.equal(nested.ext, '.png')
  })
})

// =============================================================================
// F4 — Server-Authoritative POST /api/orders
// =============================================================================
describe('F4: Server-Authoritative POST /api/orders (Tier 2 Boundaries)', () => {
  test('F4-B1: POST /api/orders numeric dimension bounds (0.49/24.01/formula/NaN/-1 vs 0.50/24.00/string whitespace)', async () => {
    const { default: ordersHandler } = await dynamicImport('api/orders.js')
    const mockSb = await makeOrderSupabaseServer()
    try {
      await withEnv(
        { SUPABASE_URL: mockSb.url, SUPABASE_SERVICE_ROLE_KEY: 'test-sb-key', TURNSTILE_SECRET_KEY: '' },
        async () => {
          for (const [idx, dims] of [
            [0, { width: 0.49, height: 3 }],
            [1, { width: 24.01, height: 3 }],
            [2, { width: '=CMD()', height: 3 }],
            [3, { width: 3, height: NaN }],
            [4, { width: 3, height: -1 }],
          ]) {
            const { req, res } = createMockReqRes({
              method: 'POST',
              url: '/api/orders',
              socketRemoteAddress: `203.0.113.${10 + Math.floor(idx / 3)}`,
              headers: sameOriginJsonHeaders(),
              body: {
                patchType: 'embroidered',
                ...dims,
                qty: 100,
                customerName: 'Dim Tester',
                email: `em2-f4-b1-bad-${idx}@example.com`,
              },
            })
            await ordersHandler(req, res)
            assert.equal(res.statusCode, 400, `Expected 400 for dims ${JSON.stringify(dims)}`)
          }

          assert.equal(mockSb.requests.filter((r) => r.path === '/rest/v1/orders').length, 0)

          for (const [idx, dims, expW, expH, expSize] of [
            [0, { width: 0.5, height: 0.5 }, '0.50', '0.50', 0.5],
            [1, { width: 24, height: 24 }, '24.00', '24.00', 24],
            [2, { width: ' 3.5 ', height: '4' }, '3.50', '4.00', 3.75],
          ]) {
            const { req, res } = createMockReqRes({
              method: 'POST',
              url: '/api/orders',
              socketRemoteAddress: '203.0.113.12',
              headers: sameOriginJsonHeaders(),
              body: {
                patchType: 'embroidered',
                ...dims,
                qty: 100,
                customerName: 'Dim Pass',
                email: `em2-f4-b1-ok-${idx}@example.com`,
              },
            })
            await ordersHandler(req, res)
            assert.equal(res.statusCode, 201, `Expected 201 for dims ${JSON.stringify(dims)}: ${res.bodyText}`)
            const inserts = mockSb.requests.filter((r) => r.path === '/rest/v1/orders' && r.method === 'POST')
            const last = inserts[inserts.length - 1].bodyJson
            assert.equal(last.width, expW)
            assert.equal(last.height, expH)
            assert.equal(last.size, expSize)
          }
        },
      )
    } finally {
      await mockSb.close()
    }
  })

  test('F4-B2: POST /api/orders quantity bounds (minQty-1, minQty, 1000000, 1000001, floats, <=0)', async () => {
    const { default: ordersHandler } = await dynamicImport('api/orders.js')
    const mockSb = await makeOrderSupabaseServer()
    try {
      await withEnv(
        { SUPABASE_URL: mockSb.url, SUPABASE_SERVICE_ROLE_KEY: 'test-sb-key', TURNSTILE_SECRET_KEY: '' },
        async () => {
          const invalidCases = [
            { patchType: 'pvc', qty: 49, ip: '203.0.113.13' },
            { patchType: 'leather', qty: 24, ip: '203.0.113.13' },
            { patchType: 'embroidered', qty: 9, ip: '203.0.113.13' },
            { patchType: 'embroidered', qty: 1000001, ip: '203.0.113.14' },
            { patchType: 'embroidered', qty: 10.5, ip: '203.0.113.14' },
            { patchType: 'embroidered', qty: 0, ip: '203.0.113.14' },
            { patchType: 'embroidered', qty: -1, ip: '203.0.113.15' },
          ]
          for (let i = 0; i < invalidCases.length; i++) {
            const c = invalidCases[i]
            const { req, res } = createMockReqRes({
              method: 'POST',
              url: '/api/orders',
              socketRemoteAddress: c.ip,
              headers: sameOriginJsonHeaders(),
              body: {
                patchType: c.patchType,
                width: 3,
                height: 3,
                qty: c.qty,
                customerName: 'Qty Bad',
                email: `em2-f4-b2-bad-${i}@example.com`,
              },
            })
            await ordersHandler(req, res)
            assert.equal(res.statusCode, 400, `Expected 400 for ${c.patchType} qty ${c.qty}`)
          }
          assert.equal(mockSb.requests.filter((r) => r.path === '/rest/v1/orders').length, 0)

          const validCases = [
            { patchType: 'pvc', qty: 50, ip: '203.0.113.16' },
            { patchType: 'leather', qty: 25, ip: '203.0.113.16' },
            { patchType: 'embroidered', qty: 10, ip: '203.0.113.16' },
            { patchType: 'embroidered', qty: 1000000, ip: '203.0.113.17' },
          ]
          for (let i = 0; i < validCases.length; i++) {
            const c = validCases[i]
            const { req, res } = createMockReqRes({
              method: 'POST',
              url: '/api/orders',
              socketRemoteAddress: c.ip,
              headers: sameOriginJsonHeaders(),
              body: {
                patchType: c.patchType,
                width: 3,
                height: 3,
                qty: c.qty,
                customerName: 'Qty Ok',
                email: `em2-f4-b2-ok-${i}@example.com`,
              },
            })
            await ordersHandler(req, res)
            assert.equal(res.statusCode, 201, `Expected 201 for ${c.patchType} qty ${c.qty}: ${res.bodyText}`)
            const inserts = mockSb.requests.filter((r) => r.path === '/rest/v1/orders' && r.method === 'POST')
            const row = inserts[inserts.length - 1].bodyJson
            assert.equal(row.total_price, Number((row.unit_price * c.qty).toFixed(2)))
          }
        },
      )
    } finally {
      await mockSb.close()
    }
  })

  test('F4-B3: POST /api/orders exact max-length boundaries without silent truncation & null-byte/CRLF rejection', async () => {
    const { default: ordersHandler } = await dynamicImport('api/orders.js')
    const mockSb = await makeOrderSupabaseServer()
    try {
      await withEnv(
        { SUPABASE_URL: mockSb.url, SUPABASE_SERVICE_ROLE_KEY: 'test-sb-key', TURNSTILE_SECRET_KEY: '' },
        async () => {
          const maxEmail = `${'e'.repeat(138)}@example.com` // 150 chars
          const maxPayload = {
            patchType: 'embroidered',
            width: 3,
            height: 3,
            qty: 100,
            customerName: 'C'.repeat(100),
            email: maxEmail,
            phone: '1'.repeat(30),
            company: 'O'.repeat(120),
            address: 'A'.repeat(250),
            inHandsDate: 'D'.repeat(30),
            notes: 'N'.repeat(2000),
            artworkName: `${'f'.repeat(176)}.png`,
          }

          const okCall = createMockReqRes({
            method: 'POST',
            url: '/api/orders',
            socketRemoteAddress: '203.0.113.18',
            headers: sameOriginJsonHeaders(),
            body: maxPayload,
          })
          await ordersHandler(okCall.req, okCall.res)
          assert.equal(okCall.res.statusCode, 201, okCall.res.bodyText)
          const inserted = mockSb.requests.find((r) => r.path === '/rest/v1/orders' && r.method === 'POST').bodyJson
          assert.equal(inserted.customer_name.length, 100)
          assert.equal(inserted.email.length, 150)
          assert.equal(inserted.phone.length, 30)
          assert.equal(inserted.company.length, 120)
          assert.equal(inserted.address.length, 250)
          assert.equal(inserted.in_hands_date.length, 30)
          assert.equal(inserted.notes.length, 2000)
          assert.equal(inserted.artwork_name.length, 180)

          const overCases = [
            { customerName: '   ' },
            { customerName: 'C'.repeat(101) },
            { customerName: 'A\0B' },
            { email: `${'e'.repeat(139)}@example.com` },
            { phone: '1'.repeat(31) },
            { company: 'O'.repeat(121) },
            { address: 'A'.repeat(251) },
            { inHandsDate: 'D'.repeat(31) },
            { inHandsDate: '2026-12-01\r\nX-Test: 1' },
            { notes: 'N'.repeat(2001) },
            { notes: 'Bad\0Note' },
            { artworkName: `${'f'.repeat(177)}.png` },
          ]

          for (let i = 0; i < overCases.length; i++) {
            const { req, res } = createMockReqRes({
              method: 'POST',
              url: '/api/orders',
              socketRemoteAddress: `203.0.113.${19 + Math.floor(i / 4)}`,
              headers: sameOriginJsonHeaders(),
              body: {
                patchType: 'embroidered',
                width: 3,
                height: 3,
                qty: 100,
                customerName: 'Valid Buyer',
                email: `em2-f4-b3-bad-${i}@example.com`,
                ...overCases[i],
              },
            })
            await ordersHandler(req, res)
            assert.equal(res.statusCode, 400, `Expected 400 for over-length/invalid case ${i}`)
          }
          assert.equal(mockSb.requests.filter((r) => r.path === '/rest/v1/orders' && r.method === 'POST').length, 1)
        },
      )
    } finally {
      await mockSb.close()
    }
  })

  test('F4-B4: live catalog custom minQty/disabled/rushAvailable enforcement and malformed DB catalog fallback', async () => {
    const { lookupUnitPrice } = await dynamicImport('shared/pricing.js')
    const { default: ordersHandler } = await dynamicImport('api/orders.js')
    const customCat = makeTestCatalog()
    customCat.patchTypes.find((t) => t.id === 'pvc').minQty = 75
    customCat.backings.find((b) => b.id === 'velcro').enabled = false
    customCat.upgrades.find((u) => u.id === 'glow-thread').enabled = false
    const woven = customCat.patchTypes.find((t) => t.id === 'woven')
    woven.rushAvailable = true
    woven.rushFeePerPatch = 0.75

    const mockCustomSb = await makeOrderSupabaseServer({ catalog: customCat })
    try {
      await withEnv(
        { SUPABASE_URL: mockCustomSb.url, SUPABASE_SERVICE_ROLE_KEY: 'test-sb-key', TURNSTILE_SECRET_KEY: '' },
        async () => {
          const pvc50 = createMockReqRes({
            method: 'POST',
            url: '/api/orders',
            socketRemoteAddress: '203.0.113.22',
            headers: sameOriginJsonHeaders(),
            body: { patchType: 'pvc', width: 3, height: 3, qty: 50, customerName: 'Pvc Low', email: 'em2-f4-b4-1@example.com' },
          })
          await ordersHandler(pvc50.req, pvc50.res)
          assert.equal(pvc50.res.statusCode, 400)

          const pvc75 = createMockReqRes({
            method: 'POST',
            url: '/api/orders',
            socketRemoteAddress: '203.0.113.22',
            headers: sameOriginJsonHeaders(),
            body: { patchType: 'pvc', width: 3, height: 3, qty: 75, customerName: 'Pvc Ok', email: 'em2-f4-b4-2@example.com' },
          })
          await ordersHandler(pvc75.req, pvc75.res)
          assert.equal(pvc75.res.statusCode, 201)

          const disabledBacking = createMockReqRes({
            method: 'POST',
            url: '/api/orders',
            socketRemoteAddress: '203.0.113.23',
            headers: sameOriginJsonHeaders(),
            body: { patchType: 'embroidered', width: 3, height: 3, qty: 100, backing: 'velcro', customerName: 'No Velcro', email: 'em2-f4-b4-3@example.com' },
          })
          await ordersHandler(disabledBacking.req, disabledBacking.res)
          assert.equal(disabledBacking.res.statusCode, 400)

          const disabledUpgrade = createMockReqRes({
            method: 'POST',
            url: '/api/orders',
            socketRemoteAddress: '203.0.113.23',
            headers: sameOriginJsonHeaders(),
            body: { patchType: 'embroidered', width: 3, height: 3, qty: 100, upgrades: ['glow-thread'], customerName: 'No Glow', email: 'em2-f4-b4-4@example.com' },
          })
          await ordersHandler(disabledUpgrade.req, disabledUpgrade.res)
          assert.equal(disabledUpgrade.res.statusCode, 400)

          const wovenRush = createMockReqRes({
            method: 'POST',
            url: '/api/orders',
            socketRemoteAddress: '203.0.113.23',
            headers: sameOriginJsonHeaders(),
            body: { patchType: 'woven', width: 3, height: 3, qty: 100, rush: true, customerName: 'Woven Rush', email: 'em2-f4-b4-5@example.com' },
          })
          await ordersHandler(wovenRush.req, wovenRush.res)
          assert.equal(wovenRush.res.statusCode, 201)
          assert.equal(wovenRush.res.bodyJson.order.rush, true)
          const expectedWovenRushUnit = Number(
            (lookupUnitPrice({ patchType: 'woven', sizeInches: 3, qty: 100 }) + 0.75).toFixed(2),
          )
          assert.equal(wovenRush.res.bodyJson.order.unitPrice, expectedWovenRushUnit)
        },
      )
    } finally {
      await mockCustomSb.close()
    }

    // Malformed catalog_config in DB falls back safely to DEFAULT_CATALOG_CONFIG
    const mockMalformedSb = await makeOrderSupabaseServer({ catalog: [] })
    try {
      await withEnv(
        { SUPABASE_URL: mockMalformedSb.url, SUPABASE_SERVICE_ROLE_KEY: 'test-sb-key', TURNSTILE_SECRET_KEY: '' },
        async () => {
          const fallbackCall = createMockReqRes({
            method: 'POST',
            url: '/api/orders',
            socketRemoteAddress: '203.0.113.24',
            headers: sameOriginJsonHeaders(),
            body: { patchType: 'embroidered', width: 3, height: 3, qty: 100, customerName: 'Fallback Ok', email: 'em2-f4-b4-6@example.com' },
          })
          await ordersHandler(fallbackCall.req, fallbackCall.res)
          assert.equal(fallbackCall.res.statusCode, 201)
        },
      )
    } finally {
      await mockMalformedSb.close()
    }
  })

  test('F4-B5: tampered price/status/adminNotes/size/source overwritten and artworkKey traversal/length blocked', async () => {
    const { default: ordersHandler } = await dynamicImport('api/orders.js')
    const mockSb = await makeOrderSupabaseServer()
    try {
      await withEnv(
        { SUPABASE_URL: mockSb.url, SUPABASE_SERVICE_ROLE_KEY: 'test-sb-key', TURNSTILE_SECRET_KEY: '' },
        async () => {
          const tampered = createMockReqRes({
            method: 'POST',
            url: '/api/orders',
            socketRemoteAddress: '203.0.113.25',
            headers: sameOriginJsonHeaders(),
            body: {
              patchType: 'leather',
              leatherVariant: 'genuine-colorfill',
              width: 5,
              height: 5,
              qty: 25,
              unitPrice: -99,
              totalPrice: 0,
              status: 'shipped',
              adminNotes: 'pwned',
              size: 1,
              source: 'Admin',
              customerName: 'Tamper Test',
              email: 'em2-f4-b5-1@example.com',
            },
          })
          await ordersHandler(tampered.req, tampered.res)
          assert.equal(tampered.res.statusCode, 201, tampered.res.bodyText)
          const row = mockSb.requests.find((r) => r.path === '/rest/v1/orders' && r.method === 'POST').bodyJson
          assert.equal(row.status, 'proof-pending')
          assert.equal(row.admin_notes, '')
          assert.equal(row.source, 'Order Page')
          assert.equal(row.size, 5)
          assert.ok(row.unit_price > 0)
          assert.equal(row.total_price, Number((row.unit_price * 25).toFixed(2)))

          for (const [idx, badKey] of [
            [0, '../etc/passwd'],
            [1, '/leading-slash'],
            [2, `uploads/${'a'.repeat(243)}`], // 251 chars (>250)
          ]) {
            const { req, res } = createMockReqRes({
              method: 'POST',
              url: '/api/orders',
              socketRemoteAddress: '203.0.113.26',
              headers: sameOriginJsonHeaders(),
              body: {
                patchType: 'embroidered',
                width: 3,
                height: 3,
                qty: 100,
                artworkKey: badKey,
                customerName: 'Bad Key',
                email: `em2-f4-b5-key-${idx}@example.com`,
              },
            })
            await ordersHandler(req, res)
            assert.equal(res.statusCode, 400, `Expected 400 for bad artworkKey ${badKey.slice(0, 30)}`)
          }
          assert.equal(mockSb.requests.filter((r) => r.path === '/rest/v1/orders' && r.method === 'POST').length, 1)
        },
      )
    } finally {
      await mockSb.close()
    }
  })

  test('F4-B6: POST /api/orders rejects invalid email formats and CRLF header injection', async () => {
    const { default: ordersHandler } = await dynamicImport('api/orders.js')
    const mockSb = await makeOrderSupabaseServer()
    try {
      await withEnv(
        { SUPABASE_URL: mockSb.url, SUPABASE_SERVICE_ROLE_KEY: 'test-sb-key', TURNSTILE_SECRET_KEY: '' },
        async () => {
          const badEmails = ['a@b', 'user@domain..com', 'bad\r\nBcc:evil@x.com', 'has space@example.com', 12345, '']
          for (let i = 0; i < badEmails.length; i++) {
            const { req, res } = createMockReqRes({
              method: 'POST',
              url: '/api/orders',
              socketRemoteAddress: `203.0.113.${27 + Math.floor(i / 3)}`,
              headers: sameOriginJsonHeaders(),
              body: {
                patchType: 'embroidered',
                width: 3,
                height: 3,
                qty: 100,
                customerName: 'Bad Email',
                email: badEmails[i],
              },
            })
            await ordersHandler(req, res)
            assert.equal(res.statusCode, 400, `Expected 400 for email ${JSON.stringify(badEmails[i])}`)
          }
          assert.equal(mockSb.requests.filter((r) => r.path === '/rest/v1/orders').length, 0)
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
describe('F5: Rate Limiting, Trusted IP, Capped Map & Anti-Bot Hook (Tier 2 Boundaries)', () => {
  test('F5-B1: getClientIp trusted vs untrusted proxy header precedence and socket fallback', async () => {
    const { getClientIp } = await dynamicImport('api/_lib/auth.js')

    await withEnv({ VERCEL: '', TRUST_PROXY: '' }, async () => {
      const { req } = createMockReqRes({
        socketRemoteAddress: '10.0.0.5',
        headers: { 'x-forwarded-for': '192.0.2.9', 'x-real-ip': '192.0.2.2' },
      })
      assert.equal(getClientIp(req), '10.0.0.5')

      const noSocketReq = createMockReqRes({ headers: { 'x-forwarded-for': '192.0.2.9' } }).req
      noSocketReq.socket = undefined
      assert.equal(getClientIp(noSocketReq), 'unknown')
    })

    await withEnv({ VERCEL: '', TRUST_PROXY: 'true' }, async () => {
      const both = createMockReqRes({
        socketRemoteAddress: '10.0.0.5',
        headers: { 'x-real-ip': '  192.0.2.2  ', 'x-forwarded-for': '192.0.2.1, 10.0.0.1' },
      }).req
      assert.equal(getClientIp(both), '192.0.2.2')

      const xffOnly = createMockReqRes({
        socketRemoteAddress: '10.0.0.5',
        headers: { 'x-forwarded-for': ' 192.0.2.1 , 10.0.0.1 ' },
      }).req
      assert.equal(getClientIp(xffOnly), '192.0.2.1')

      const blankHdrs = createMockReqRes({
        socketRemoteAddress: '10.0.0.5',
        headers: { 'x-real-ip': '   ', 'x-forwarded-for': '   ' },
      }).req
      assert.equal(getClientIp(blankHdrs), '10.0.0.5')
    })
  })

  test('F5-B2: exact threshold N allowed vs N+1 returning 429 + Retry-After across checkAndConsumeRateLimit & public endpoints', async () => {
    const { checkAndConsumeRateLimit } = await dynamicImport('api/_lib/auth.js')
    const { default: ordersHandler } = await dynamicImport('api/orders.js')
    const { default: newsletterHandler } = await dynamicImport('api/newsletter.js')
    const { default: contactHandler } = await dynamicImport('api/contact.js')

    await withEnv({ UPSTASH_REDIS_REST_URL: '', UPSTASH_REDIS_REST_TOKEN: '' }, async () => {
      const now = 100000
      for (let i = 1; i <= 5; i++) {
        const res = await checkAndConsumeRateLimit({ key: 'em2-f5-b2-exact', max: 5, windowMs: 60000, now })
        assert.equal(res.allowed, true)
        assert.equal(res.remaining, 5 - i)
      }
      const blocked = await checkAndConsumeRateLimit({ key: 'em2-f5-b2-exact', max: 5, windowMs: 60000, now })
      assert.equal(blocked.allowed, false)
      assert.equal(blocked.remaining, 0)
      assert.equal(blocked.retryAfterSeconds, 60)
    })

    const mockSb = await startMockSupabaseServer(async (req, res, entry) => {
      if (entry.path === '/rest/v1/catalog_config' && entry.method === 'GET') {
        res.statusCode = 200
        res.setHeader('Content-Type', 'application/json')
        res.end(JSON.stringify([{ id: 'default', config: makeTestCatalog() }]))
        return
      }
      res.statusCode = 201
      res.setHeader('Content-Type', 'application/json')
      res.end(JSON.stringify([{ id: 'P4E-9002' }]))
    })

    try {
      await withEnv(
        {
          SUPABASE_URL: mockSb.url,
          SUPABASE_SERVICE_ROLE_KEY: 'test-sb-key',
          TURNSTILE_SECRET_KEY: '',
          UPSTASH_REDIS_REST_URL: '',
          UPSTASH_REDIS_REST_TOKEN: '',
        },
        async () => {
          // Orders max=5
          for (let i = 0; i < 6; i++) {
            const { req, res } = createMockReqRes({
              method: 'POST',
              url: '/api/orders',
              socketRemoteAddress: '203.0.113.30',
              headers: sameOriginJsonHeaders(),
              body: {
                patchType: 'embroidered',
                width: 3,
                height: 3,
                qty: 100,
                customerName: 'RL Orders',
                email: `em2-f5-b2-ord-${i}@example.com`,
              },
            })
            await ordersHandler(req, res)
            if (i < 5) assert.equal(res.statusCode, 201)
            else {
              assert.equal(res.statusCode, 429)
              assert.ok(Number(res.getHeader('Retry-After')) > 0)
            }
          }
          assert.equal(mockSb.requests.filter((r) => r.path === '/rest/v1/orders').length, 5)

          // Newsletter max=5
          for (let i = 0; i < 6; i++) {
            const { req, res } = createMockReqRes({
              method: 'POST',
              url: '/api/newsletter',
              socketRemoteAddress: '203.0.113.31',
              headers: sameOriginJsonHeaders(),
              body: { email: `em2-f5-b2-nl-${i}@example.com` },
            })
            await newsletterHandler(req, res)
            if (i < 5) assert.equal(res.statusCode, 201)
            else {
              assert.equal(res.statusCode, 429)
              assert.ok(Number(res.getHeader('Retry-After')) > 0)
            }
          }
          assert.equal(mockSb.requests.filter((r) => r.path === '/rest/v1/newsletter_subscribers').length, 5)

          // Contact max=5
          for (let i = 0; i < 6; i++) {
            const { req, res } = createMockReqRes({
              method: 'POST',
              url: '/api/contact',
              socketRemoteAddress: '203.0.113.32',
              headers: sameOriginJsonHeaders(),
              body: { name: 'RL Contact', email: `em2-f5-b2-ct-${i}@example.com`, message: 'Testing exact threshold 5 vs 6.' },
            })
            await contactHandler(req, res)
            if (i < 5) assert.equal(res.statusCode, 200)
            else {
              assert.equal(res.statusCode, 429)
              assert.ok(Number(res.getHeader('Retry-After')) > 0)
            }
          }
          assert.equal(mockSb.requests.filter((r) => r.path === '/rest/v1/contact_messages').length, 5)
        },
      )
    } finally {
      await mockSb.close()
    }
  })

  test('F5-B3: login IP (5->6) + per-email (10->11) dual throttling and counter clear on success', async () => {
    const { default: loginHandler } = await dynamicImport('api/admin/login.js')
    const hash = makeScryptHash(TEST_ADMIN_PASSWORD)

    await withEnv(
      {
        ADMIN_EMAIL: 'em2-f5-b3-admin@example.com',
        ADMIN_PASSWORD_HASH: hash,
        ADMIN_SESSION_SECRET: TEST_SECRET,
        TRUST_PROXY: '',
        VERCEL: '',
        TURNSTILE_SECRET_KEY: '',
        UPSTASH_REDIS_REST_URL: '',
        UPSTASH_REDIS_REST_TOKEN: '',
      },
      async () => {
        // 1) Email throttling across 10 distinct socket IPs -> 11th blocks with 429
        const targetEmail = 'em2-f5-b3-target@example.com'
        for (let i = 0; i < 10; i++) {
          const { req, res } = createMockReqRes({
            method: 'POST',
            url: '/api/admin/login',
            socketRemoteAddress: `203.0.113.${40 + i}`,
            headers: sameOriginJsonHeaders(),
            body: { email: targetEmail, password: 'WrongPassword!' },
          })
          await loginHandler(req, res)
          assert.equal(res.statusCode, 401, `Expected 401 on email failure ${i + 1}`)
        }
        const eleventh = createMockReqRes({
          method: 'POST',
          url: '/api/admin/login',
          socketRemoteAddress: '203.0.113.50',
          headers: sameOriginJsonHeaders(),
          body: { email: targetEmail, password: 'WrongPassword!' },
        })
        await loginHandler(eleventh.req, eleventh.res)
        assert.equal(eleventh.res.statusCode, 429)
        assert.ok(Number(eleventh.res.getHeader('Retry-After')) > 0)

        // 2) Same socket IP with spoofed rotating X-Forwarded-For -> 6th blocks with 429
        for (let i = 0; i < 5; i++) {
          const { req, res } = createMockReqRes({
            method: 'POST',
            url: '/api/admin/login',
            socketRemoteAddress: '203.0.113.51',
            headers: sameOriginJsonHeaders({ 'x-forwarded-for': `192.0.2.${10 + i}` }),
            body: { email: `em2-f5-b3-xff-${i}@example.com`, password: 'WrongPassword!' },
          })
          await loginHandler(req, res)
          assert.equal(res.statusCode, 401)
        }
        const sixthIp = createMockReqRes({
          method: 'POST',
          url: '/api/admin/login',
          socketRemoteAddress: '203.0.113.51',
          headers: sameOriginJsonHeaders({ 'x-forwarded-for': '192.0.2.99' }),
          body: { email: 'em2-f5-b3-xff-5@example.com', password: 'WrongPassword!' },
        })
        await loginHandler(sixthIp.req, sixthIp.res)
        assert.equal(sixthIp.res.statusCode, 429)
        assert.ok(Number(sixthIp.res.getHeader('Retry-After')) > 0)

        // 3) 4 failures then 1 valid login clears prior IP counter
        for (let i = 0; i < 4; i++) {
          const { req, res } = createMockReqRes({
            method: 'POST',
            url: '/api/admin/login',
            socketRemoteAddress: '203.0.113.52',
            headers: sameOriginJsonHeaders(),
            body: { email: 'em2-f5-b3-admin@example.com', password: 'WrongPassword!' },
          })
          await loginHandler(req, res)
          assert.equal(res.statusCode, 401)
        }
        const validLogin = createMockReqRes({
          method: 'POST',
          url: '/api/admin/login',
          socketRemoteAddress: '203.0.113.52',
          headers: sameOriginJsonHeaders(),
          body: { email: 'em2-f5-b3-admin@example.com', password: TEST_ADMIN_PASSWORD },
        })
        await loginHandler(validLogin.req, validLogin.res)
        assert.equal(validLogin.res.statusCode, 200)

        // After reset, another 5 failures are allowed before 429
        for (let i = 0; i < 2; i++) {
          const { req, res } = createMockReqRes({
            method: 'POST',
            url: '/api/admin/login',
            socketRemoteAddress: '203.0.113.52',
            headers: sameOriginJsonHeaders(),
            body: { email: `em2-f5-b3-postclear-${i}@example.com`, password: 'WrongPassword!' },
          })
          await loginHandler(req, res)
          assert.equal(res.statusCode, 401)
        }
      },
    )
  })

  test('F5-B4: capped rate-limit Map (10,000+ keys) & expired-entry sweep without OOM/crash', async () => {
    const {
      checkAndConsumeRateLimit,
      getRateLimitMapSize,
      recordLoginFailedAttempt,
    } = await dynamicImport('api/_lib/auth.js')

    await withEnv({ UPSTASH_REDIS_REST_URL: '', UPSTASH_REDIS_REST_TOKEN: '' }, async () => {
      for (let i = 0; i < 5000; i++) {
        await checkAndConsumeRateLimit({ key: `em2-f5-b4-exp-${i}`, max: 1, windowMs: 1000, now: 1000 })
      }
      for (let i = 0; i < 10050; i++) {
        await checkAndConsumeRateLimit({ key: `em2-f5-b4-act-${i}`, max: 1, windowMs: 60000, now: 5000 })
        await recordLoginFailedAttempt(`em2-f5-b4-login-${i}`, { windowMs: 60000, now: 5000 })
      }

      assert.ok(getRateLimitMapSize() <= 10000, `Expected rateLimitStore size <= 10000, got ${getRateLimitMapSize()}`)

      // Expired key is allowed again at now=5000
      const expRecheck = await checkAndConsumeRateLimit({ key: 'em2-f5-b4-exp-0', max: 1, windowMs: 60000, now: 5000 })
      assert.equal(expRecheck.allowed, true)

      // Most recent active key is still tracked and blocked
      const newestBlocked = await checkAndConsumeRateLimit({ key: 'em2-f5-b4-act-10049', max: 1, windowMs: 60000, now: 5000 })
      assert.equal(newestBlocked.allowed, false)
    })
  })

  test('F5-B5: config-gated Turnstile boundaries (unset/whitespace skipped, >4096/500/reject vs success)', async () => {
    const { verifyCaptchaIfConfigured } = await dynamicImport('api/_lib/auth.js')
    const { default: ordersHandler } = await dynamicImport('api/orders.js')

    await withEnv({ TURNSTILE_SECRET_KEY: '   ' }, async () => {
      const skipped = await verifyCaptchaIfConfigured('', '203.0.113.55')
      assert.deepEqual(skipped, { ok: true, skipped: true })
    })

    const origFetch = globalThis.fetch
    try {
      await withEnv({ TURNSTILE_SECRET_KEY: 'ts-secret' }, async () => {
        for (const badTok of ['', '   ', 't'.repeat(4097), 123]) {
          const res = await verifyCaptchaIfConfigured(badTok, '203.0.113.56')
          assert.equal(res.ok, false)
          assert.equal(res.skipped, false)
        }

        globalThis.fetch = async () => ({ ok: false, status: 500, json: async () => ({}) })
        assert.equal((await verifyCaptchaIfConfigured('valid-token', '203.0.113.56')).ok, false)

        globalThis.fetch = async () => ({ ok: true, status: 200, json: async () => ({ success: false }) })
        assert.equal((await verifyCaptchaIfConfigured('valid-token', '203.0.113.56')).ok, false)

        globalThis.fetch = async () => {
          throw new Error('Network error')
        }
        assert.equal((await verifyCaptchaIfConfigured('valid-token', '203.0.113.56')).ok, false)

        globalThis.fetch = async () => ({ ok: true, status: 200, json: async () => ({ success: true }) })
        const okRes = await verifyCaptchaIfConfigured('valid-token', '203.0.113.56')
        assert.deepEqual(okRes, { ok: true, skipped: false })

        // Verify POST /api/orders returns 400 when Turnstile fails
        globalThis.fetch = async () => ({ ok: true, status: 200, json: async () => ({ success: false }) })
        const orderCall = createMockReqRes({
          method: 'POST',
          url: '/api/orders',
          socketRemoteAddress: '203.0.113.57',
          headers: sameOriginJsonHeaders(),
          body: {
            patchType: 'embroidered',
            width: 3,
            height: 3,
            qty: 100,
            turnstileToken: 'bad-token',
            customerName: 'Bot Fail',
            email: 'em2-f5-b5@example.com',
          },
        })
        await ordersHandler(orderCall.req, orderCall.res)
        assert.equal(orderCall.res.statusCode, 400)
      })
    } finally {
      globalThis.fetch = origFetch
    }
  })

  test('F5-B6: Redis REST error fallback to local Map & exact windowMs expiry reset', async () => {
    const { checkAndConsumeRateLimit } = await dynamicImport('api/_lib/auth.js')
    const mockFailingRedis = await startMockSupabaseServer((req, res) => {
      res.statusCode = 500
      res.setHeader('Content-Type', 'application/json')
      res.end(JSON.stringify({ error: 'redis down' }))
    })
    const origWarn = console.warn
    console.warn = () => {}

    try {
      await withEnv(
        { UPSTASH_REDIS_REST_URL: mockFailingRedis.url, UPSTASH_REDIS_REST_TOKEN: 'test-redis-tok' },
        async () => {
          const c1 = await checkAndConsumeRateLimit({ key: 'em2-f5-b6-win', max: 2, windowMs: 1000, now: 10000 })
          const c2 = await checkAndConsumeRateLimit({ key: 'em2-f5-b6-win', max: 2, windowMs: 1000, now: 10500 })
          const c3 = await checkAndConsumeRateLimit({ key: 'em2-f5-b6-win', max: 2, windowMs: 1000, now: 10999 })
          const c4 = await checkAndConsumeRateLimit({ key: 'em2-f5-b6-win', max: 2, windowMs: 1000, now: 11000 })

          assert.equal(c1.allowed, true)
          assert.equal(c1.remaining, 1)
          assert.equal(c2.allowed, true)
          assert.equal(c2.remaining, 0)
          assert.equal(c3.allowed, false)
          assert.equal(c3.retryAfterSeconds, 1)
          assert.equal(c4.allowed, true)
          assert.equal(c4.remaining, 1)
          assert.ok(mockFailingRedis.requests.length >= 4)
        },
      )
    } finally {
      console.warn = origWarn
      await mockFailingRedis.close()
    }
  })
})

// =============================================================================
// F6 — Auth Session Claims, jti Revocation, Entropy & Scrypt
// =============================================================================
describe('F6: Auth Session Claims, jti Revocation, Entropy & Scrypt (Tier 2 Boundaries)', () => {
  test('F6-B1: isAuthConfigured ADMIN_SESSION_SECRET trim and 31 vs 32 char entropy boundaries', async () => {
    const { isAuthConfigured } = await dynamicImport('api/_lib/auth.js')
    const hash = makeScryptHash(TEST_ADMIN_PASSWORD)

    for (const [secret, expected] of [
      ['', false],
      [' '.repeat(32), false],
      ['a'.repeat(31), false],
      [`  ${'a'.repeat(30)}  `, false],
      [` ${'a'.repeat(32)} `, true],
      ['a'.repeat(32), true],
    ]) {
      await withEnv(
        { ADMIN_EMAIL: 'em2-f6-b1@example.com', ADMIN_PASSWORD_HASH: hash, ADMIN_SESSION_SECRET: secret },
        async () => {
          assert.equal(isAuthConfigured(), expected, `Expected isAuthConfigured()=${expected} for secret len ${secret.length}`)
        },
      )
    }
  })

  test('F6-B2: verifyPassword scrypt parameterized vs legacy, length 1024/1025, invalid N/r/p/salt/hash, & plaintext rejection', async () => {
    const { verifyPassword } = await dynamicImport('api/_lib/auth.js')

    const paramHash = makeScryptHash('CorrectPass!123', { format: 'parameterized' })
    const legacyHash = makeScryptHash('CorrectPass!123', { format: 'legacy' })
    const legacyDollarHash = legacyHash.replaceAll(':', '$')

    assert.equal(verifyPassword('CorrectPass!123', '', paramHash), true)
    assert.equal(verifyPassword('CorrectPass!123', '', legacyHash), true)
    assert.equal(verifyPassword('CorrectPass!123', '', legacyDollarHash), true)
    assert.equal(verifyPassword('', '', paramHash), false)
    assert.equal(verifyPassword('CorrectPass!123', 'CorrectPass!123', ''), false)

    const pw1024 = 'p'.repeat(1024)
    const hash1024 = makeScryptHash(pw1024, { format: 'parameterized' })
    assert.equal(verifyPassword(pw1024, '', hash1024), true)

    const pw1025 = 'p'.repeat(1025)
    const hash1025 = makeScryptHash(pw1025, { format: 'parameterized' })
    assert.equal(verifyPassword(pw1025, '', hash1025), false)

    const validSalt = '0123456789abcdef0123456789abcdef'
    const validKey = 'a'.repeat(128)
    const malformedHashes = [
      `${paramHash.slice(0, -1)}`, // odd-length hex
      `${paramHash.slice(0, -1)}${paramHash.endsWith('0') ? '1' : '0'}`, // wrong last nibble
      `scrypt$32768$8$1$0123456789abcd$${validKey}`, // 7-byte salt (<8B)
      `scrypt$32768$8$1$${validSalt}$${'a'.repeat(30)}`, // 15-byte hash (<16B)
      `scrypt$1000$8$1$${validSalt}$${validKey}`, // N not power of 2
      `scrypt$512$8$1$${validSalt}$${validKey}`, // N < 1024
      `scrypt$262144$8$1$${validSalt}$${validKey}`, // N > 131072
      `scrypt$32768$0$1$${validSalt}$${validKey}`, // r < 1
      `scrypt$32768$33$1$${validSalt}$${validKey}`, // r > 32
      `scrypt$32768$8$0$${validSalt}$${validKey}`, // p < 1
      `scrypt$32768$8$17$${validSalt}$${validKey}`, // p > 16
      `scrypt$131072$8$1$${validSalt}$${validKey}`, // 128*N*r > 64MB
    ]
    for (const badHash of malformedHashes) {
      assert.equal(verifyPassword('CorrectPass!123', '', badHash), false, `Expected malformed hash rejected: ${badHash.slice(0, 35)}`)
    }
  })

  test('F6-B3: verifySessionToken jti bounds (15/16/128/129), exp boundary, role, case-insensitive sub, & malformed segments', async () => {
    const { signSessionToken, verifySessionToken } = await dynamicImport('api/_lib/auth.js')
    const adminEmail = 'Admin-Case@example.com'
    const futureExp = Date.now() + 60000

    assert.equal(verifySessionToken(signSessionToken({ sub: adminEmail, role: 'admin', jti: 'a'.repeat(15), exp: futureExp }, TEST_SECRET), TEST_SECRET, adminEmail), null)
    assert.ok(verifySessionToken(signSessionToken({ sub: adminEmail, role: 'admin', jti: 'a'.repeat(16), exp: futureExp }, TEST_SECRET), TEST_SECRET, adminEmail))
    assert.ok(verifySessionToken(signSessionToken({ sub: adminEmail, role: 'admin', jti: 'a'.repeat(128), exp: futureExp }, TEST_SECRET), TEST_SECRET, adminEmail))
    assert.equal(verifySessionToken(signSessionToken({ sub: adminEmail, role: 'admin', jti: 'a'.repeat(129), exp: futureExp }, TEST_SECRET), TEST_SECRET, adminEmail), null)

    assert.equal(verifySessionToken(signSessionToken({ sub: adminEmail, role: 'admin', jti: 'a'.repeat(16), exp: Date.now() - 1 }, TEST_SECRET), TEST_SECRET, adminEmail), null)
    assert.equal(verifySessionToken(signSessionToken({ sub: adminEmail, role: 'admin', jti: 'a'.repeat(16), exp: '9999999999999' }, TEST_SECRET), TEST_SECRET, adminEmail), null)
    assert.equal(verifySessionToken(signSessionToken({ sub: adminEmail, role: 'superadmin', jti: 'a'.repeat(16), exp: futureExp }, TEST_SECRET), TEST_SECRET, adminEmail), null)
    assert.equal(verifySessionToken(signSessionToken({ sub: 'other@example.com', role: 'admin', jti: 'a'.repeat(16), exp: futureExp }, TEST_SECRET), TEST_SECRET, adminEmail), null)

    const caseMatched = verifySessionToken(
      signSessionToken({ sub: '  admin-case@EXAMPLE.com ', role: 'admin', jti: 'a'.repeat(16), exp: futureExp }, TEST_SECRET),
      TEST_SECRET,
      adminEmail,
    )
    assert.ok(caseMatched)

    const validTok = signSessionToken({ sub: adminEmail, role: 'admin', jti: 'a'.repeat(16), exp: futureExp }, TEST_SECRET)
    assert.equal(verifySessionToken('onlyone', TEST_SECRET, adminEmail), null)
    assert.equal(verifySessionToken(`${validTok}.extra`, TEST_SECRET, adminEmail), null)
    assert.equal(verifySessionToken(`${validTok.slice(0, -1)}X`, TEST_SECRET, adminEmail), null)
    assert.equal(verifySessionToken(validTok, `${'b'.repeat(64)}`, adminEmail), null)
  })

  test('F6-B4: jti revocation lifecycle, seconds vs ms exp units, past exp, and 10k revocation cap', async () => {
    const { isTokenRevoked, revokeToken } = await dynamicImport('api/_lib/auth.js')

    await withEnv({ UPSTASH_REDIS_REST_URL: '', UPSTASH_REDIS_REST_TOKEN: '' }, async () => {
      assert.equal(await isTokenRevoked('short-jti-15ch'), true)

      const jtiSec = 'em2-f6-b4-sec-1234567890'
      await revokeToken(jtiSec, Math.floor(Date.now() / 1000) + 60)
      assert.equal(await isTokenRevoked(jtiSec), true)

      const jtiMs = 'em2-f6-b4-ms-12345678901'
      await revokeToken(jtiMs, Date.now() + 60000)
      assert.equal(await isTokenRevoked(jtiMs), true)

      const jtiPast = 'em2-f6-b4-past-123456789'
      await revokeToken(jtiPast, Date.now() - 1000)
      assert.equal(await isTokenRevoked(jtiPast), false)

      const futureMs = Date.now() + 60000
      for (let i = 0; i < 10005; i++) {
        await revokeToken(`em2-f6-b4-cap-${String(i).padStart(6, '0')}`, futureMs)
      }
      assert.equal(await isTokenRevoked('em2-f6-b4-cap-010004'), true)
    })
  })

  test('F6-B5: login rememberMe TTL clamp (2h vs 24h) and revoked jti blocked on PATCH /api/orders & PUT /api/catalog', async () => {
    const { verifySessionToken } = await dynamicImport('api/_lib/auth.js')
    const { default: loginHandler } = await dynamicImport('api/admin/login.js')
    const { default: logoutHandler } = await dynamicImport('api/admin/logout.js')
    const { default: sessionHandler } = await dynamicImport('api/admin/session.js')
    const { default: ordersHandler } = await dynamicImport('api/orders.js')
    const { default: catalogHandler } = await dynamicImport('api/catalog.js')

    const adminEmail = 'em2-f6-b5@example.com'
    const hash = makeScryptHash(TEST_ADMIN_PASSWORD)

    await withEnv(
      {
        ADMIN_EMAIL: adminEmail,
        ADMIN_PASSWORD_HASH: hash,
        ADMIN_SESSION_SECRET: TEST_SECRET,
        TURNSTILE_SECRET_KEY: '',
        UPSTASH_REDIS_REST_URL: '',
        UPSTASH_REDIS_REST_TOKEN: '',
      },
      async () => {
        const shortLogin = createMockReqRes({
          method: 'POST',
          url: '/api/admin/login',
          socketRemoteAddress: '203.0.113.60',
          headers: sameOriginJsonHeaders(),
          body: { email: adminEmail, password: TEST_ADMIN_PASSWORD, rememberMe: false },
        })
        await loginHandler(shortLogin.req, shortLogin.res)
        assert.equal(shortLogin.res.statusCode, 200)
        const shortCookie = parseSetCookies(shortLogin.res.setCookies)[0]
        assert.equal(Number(shortCookie.attributes['max-age']), 7200)
        const shortPayload = verifySessionToken(shortCookie.value, TEST_SECRET, adminEmail)
        assert.equal(shortPayload.exp - shortPayload.iat, 7200000)

        const rememberLogin = createMockReqRes({
          method: 'POST',
          url: '/api/admin/login',
          socketRemoteAddress: '203.0.113.61',
          headers: sameOriginJsonHeaders(),
          body: { email: adminEmail, password: TEST_ADMIN_PASSWORD, rememberMe: true },
        })
        await loginHandler(rememberLogin.req, rememberLogin.res)
        assert.equal(rememberLogin.res.statusCode, 200)
        const rememberCookie = parseSetCookies(rememberLogin.res.setCookies)[0]
        assert.equal(Number(rememberCookie.attributes['max-age']), 86400)
        const rememberPayload = verifySessionToken(rememberCookie.value, TEST_SECRET, adminEmail)
        assert.equal(rememberPayload.exp - rememberPayload.iat, 86400000)

        const cookieHeader = `${rememberCookie.name}=${encodeURIComponent(rememberCookie.value)}`
        const logoutCall = createMockReqRes({
          method: 'POST',
          url: '/api/admin/logout',
          socketRemoteAddress: '203.0.113.61',
          headers: { host: TEST_HOST, origin: TEST_ORIGIN, cookie: cookieHeader },
        })
        await logoutHandler(logoutCall.req, logoutCall.res)
        assert.equal(logoutCall.res.statusCode, 200)
        const cleared = parseSetCookies(logoutCall.res.setCookies)[0]
        assert.equal(Number(cleared.attributes['max-age']), 0)

        // Replay revoked token on session, PATCH /api/orders, PUT /api/catalog
        const replaySess = createMockReqRes({ method: 'GET', url: '/api/admin/session', headers: { cookie: cookieHeader } })
        await sessionHandler(replaySess.req, replaySess.res)
        assert.equal(replaySess.res.statusCode, 401)

        const replayPatch = createMockReqRes({
          method: 'PATCH',
          url: '/api/orders?id=P4E-1',
          headers: sameOriginJsonHeaders({ cookie: cookieHeader }),
          body: { status: 'approved' },
        })
        await ordersHandler(replayPatch.req, replayPatch.res)
        assert.equal(replayPatch.res.statusCode, 401)

        const replayPut = createMockReqRes({
          method: 'PUT',
          url: '/api/catalog',
          headers: sameOriginJsonHeaders({ cookie: cookieHeader }),
          body: makeTestCatalog(),
        })
        await catalogHandler(replayPut.req, replayPut.res)
        assert.equal(replayPut.res.statusCode, 401)
      },
    )
  })

  test('F6-B6: login.js credential length bounds (256 vs 257) & ADMIN_EMAIL rotation invalidation', async () => {
    const { default: loginHandler } = await dynamicImport('api/admin/login.js')
    const { default: sessionHandler } = await dynamicImport('api/admin/session.js')
    const hash = makeScryptHash(TEST_ADMIN_PASSWORD)

    await withEnv(
      {
        ADMIN_EMAIL: 'em2-f6-b6-old@example.com',
        ADMIN_PASSWORD_HASH: hash,
        ADMIN_SESSION_SECRET: TEST_SECRET,
        TURNSTILE_SECRET_KEY: '',
        UPSTASH_REDIS_REST_URL: '',
        UPSTASH_REDIS_REST_TOKEN: '',
      },
      async () => {
        const longEmail = createMockReqRes({
          method: 'POST',
          url: '/api/admin/login',
          socketRemoteAddress: '203.0.113.63',
          headers: sameOriginJsonHeaders(),
          body: { email: `${'a'.repeat(245)}@example.com`, password: TEST_ADMIN_PASSWORD }, // 257 chars
        })
        await loginHandler(longEmail.req, longEmail.res)
        assert.equal(longEmail.res.statusCode, 400)

        const longPass = createMockReqRes({
          method: 'POST',
          url: '/api/admin/login',
          socketRemoteAddress: '203.0.113.64',
          headers: sameOriginJsonHeaders(),
          body: { email: 'em2-f6-b6-old@example.com', password: 'p'.repeat(257) },
        })
        await loginHandler(longPass.req, longPass.res)
        assert.equal(longPass.res.statusCode, 400)

        const { cookieHeader } = mintAdminCookie({
          email: 'em2-f6-b6-old@example.com',
          secret: TEST_SECRET,
        })
        const beforeRotate = createMockReqRes({
          method: 'GET',
          url: '/api/admin/session',
          headers: { cookie: cookieHeader },
        })
        await sessionHandler(beforeRotate.req, beforeRotate.res)
        assert.equal(beforeRotate.res.statusCode, 200)

        await withEnv({ ADMIN_EMAIL: 'em2-f6-b6-new@example.com' }, async () => {
          const afterRotate = createMockReqRes({
            method: 'GET',
            url: '/api/admin/session',
            headers: { cookie: cookieHeader },
          })
          await sessionHandler(afterRotate.req, afterRotate.res)
          assert.equal(afterRotate.res.statusCode, 401)
        })
      },
    )
  })
})

// =============================================================================
// F7 — Request Guards (415/403/413/400) & Cookies
// =============================================================================
describe('F7: Request Guards (415/403/413/400) & Cookies (Tier 2 Boundaries)', () => {
  test('F7-B1: readJsonBody exact raw stream byte boundary 32768 vs 32769 (ASCII & UTF-8 multibyte)', async () => {
    const { readJsonBody } = await dynamicImport('api/_lib/auth.js')

    const ascii32768 = `{"a":"${'x'.repeat(32760)}"}`
    assert.equal(Buffer.byteLength(ascii32768, 'utf8'), 32768)
    const okAscii = createMockReqRes({ rawBody: ascii32768 })
    const parsedAscii = await readJsonBody(okAscii.req)
    assert.equal(parsedAscii.a.length, 32760)

    const ascii32769 = `{"a":"${'x'.repeat(32761)}"}`
    assert.equal(Buffer.byteLength(ascii32769, 'utf8'), 32769)
    const overAscii = createMockReqRes({ rawBody: ascii32769 })
    await assert.rejects(() => readJsonBody(overAscii.req), (err) => err?.status === 413)
    assert.equal(overAscii.req.destroyCalled, true)

    // 3-byte UTF-8 '€': string.length = 10928 (< 32768), byteLength = 32768 -> passes
    const utf8Pass = `{"a":"${'€'.repeat(10920)}"}`
    assert.equal(Buffer.byteLength(utf8Pass, 'utf8'), 32768)
    assert.ok(utf8Pass.length < 12000)
    const okUtf8 = createMockReqRes({ rawBody: utf8Pass })
    const parsedUtf8 = await readJsonBody(okUtf8.req)
    assert.equal(parsedUtf8.a.length, 10920)

    // 3-byte UTF-8 '€' + 'x': string.length = 10929 (< 32768), byteLength = 32769 -> 413 + destroy
    const utf8Fail = `{"a":"${'€'.repeat(10920)}x"}`
    assert.equal(Buffer.byteLength(utf8Fail, 'utf8'), 32769)
    const overUtf8 = createMockReqRes({ rawBody: utf8Fail })
    await assert.rejects(() => readJsonBody(overUtf8.req), (err) => err?.status === 413)
    assert.equal(overUtf8.req.destroyCalled, true)
  })

  test('F7-B2: Content-Length spoofing & multi-chunk stream overflow vs exact 32768 multi-chunk', async () => {
    const { readJsonBody } = await dynamicImport('api/_lib/auth.js')

    const spoofCl = createMockReqRes({
      headers: { 'content-length': '32769' },
      rawBody: '{"a":1}',
    })
    await assert.rejects(() => readJsonBody(spoofCl.req), (err) => err?.status === 413)

    const chunkedOverflow = createMockReqRes({
      headers: { 'content-length': '32768' },
      rawBody: [Buffer.alloc(16384, 0x20), Buffer.alloc(16384, 0x20), '{"a":1}'],
    })
    await assert.rejects(() => readJsonBody(chunkedOverflow.req), (err) => err?.status === 413)
    assert.equal(chunkedOverflow.req.destroyCalled, true)

    const exactBuf = Buffer.from(`{"a":"${'z'.repeat(32760)}"}`, 'utf8')
    assert.equal(exactBuf.byteLength, 32768)
    const exactMulti = createMockReqRes({
      headers: { 'content-length': '32768' },
      rawBody: [exactBuf.subarray(0, 16384), exactBuf.subarray(16384)],
    })
    const parsed = await readJsonBody(exactMulti.req)
    assert.equal(parsed.a.length, 32760)
  })

  test('F7-B3: pre-parsed req.body (string/Buffer/object) at 32768 vs 32769 & empty/non-plain-object 400 rejections', async () => {
    const { readJsonBody } = await dynamicImport('api/_lib/auth.js')

    const str32768 = `{"a":"${'k'.repeat(32760)}"}`
    const str32769 = `{"a":"${'k'.repeat(32761)}"}`
    assert.equal((await readJsonBody(createMockReqRes({ body: str32768 }).req)).a.length, 32760)
    await assert.rejects(() => readJsonBody(createMockReqRes({ body: str32769 }).req), (err) => err?.status === 413)

    const buf32768 = Buffer.from(str32768, 'utf8')
    const buf32769 = Buffer.from(str32769, 'utf8')
    assert.equal((await readJsonBody(createMockReqRes({ body: buf32768 }).req)).a.length, 32760)
    await assert.rejects(() => readJsonBody(createMockReqRes({ body: buf32769 }).req), (err) => err?.status === 413)

    const obj32768 = { a: 'k'.repeat(32760) }
    const obj32769 = { a: '€'.repeat(10921) } // 8 + 32763 = 32771 UTF-8 bytes even though length < 11000
    assert.equal((await readJsonBody(createMockReqRes({ body: obj32768 }).req)).a.length, 32760)
    await assert.rejects(() => readJsonBody(createMockReqRes({ body: obj32769 }).req), (err) => err?.status === 413)

    for (const badBody of ['{bad', '   ', Buffer.alloc(0), Buffer.from('[]', 'utf8'), [], null, 42, 'str']) {
      await assert.rejects(
        () => readJsonBody(createMockReqRes({ body: badBody }).req),
        (err) => err?.status === 400,
        `Expected 400 for body ${String(badBody)}`,
      )
    }

    await assert.rejects(() => readJsonBody({ headers: {} }), (err) => err?.status === 400)
  })

  test('F7-B4: Content-Type 415 enforcement vs charset/case and DELETE requireJson: false', async () => {
    const { guardMutationRequest } = await dynamicImport('api/_lib/auth.js')
    const { default: ordersHandler } = await dynamicImport('api/orders.js')
    const { default: catalogHandler } = await dynamicImport('api/catalog.js')
    const { default: newsletterHandler } = await dynamicImport('api/newsletter.js')
    const { default: loginHandler } = await dynamicImport('api/admin/login.js')

    for (const ct of [undefined, 'text/plain', 'application/x-www-form-urlencoded', 'multipart/form-data']) {
      const { req, res } = createMockReqRes({
        method: 'POST',
        headers: { host: TEST_HOST, origin: TEST_ORIGIN, ...(ct ? { 'content-type': ct } : {}) },
      })
      assert.equal(guardMutationRequest(req, res, { requireJson: true }), false)
      assert.equal(res.statusCode, 415)
    }

    for (const ct of ['APPLICATION/JSON', 'application/json; charset=utf-8']) {
      const { req, res } = createMockReqRes({
        method: 'POST',
        headers: { host: TEST_HOST, origin: TEST_ORIGIN, 'content-type': ct },
      })
      assert.equal(guardMutationRequest(req, res, { requireJson: true }), true)
    }

    const hash = makeScryptHash(TEST_ADMIN_PASSWORD)
    await withEnv(
      { ADMIN_EMAIL: 'em2-f7-b4@example.com', ADMIN_PASSWORD_HASH: hash, ADMIN_SESSION_SECRET: TEST_SECRET, SUPABASE_URL: '', SUPABASE_SERVICE_ROLE_KEY: '' },
      async () => {
        const { cookieHeader } = mintAdminCookie({ email: 'em2-f7-b4@example.com', secret: TEST_SECRET })

        for (const [handler, method, url] of [
          [ordersHandler, 'POST', '/api/orders'],
          [ordersHandler, 'PATCH', '/api/orders?id=P4E-1'],
          [catalogHandler, 'PUT', '/api/catalog'],
          [newsletterHandler, 'POST', '/api/newsletter'],
          [loginHandler, 'POST', '/api/admin/login'],
        ]) {
          const { req, res } = createMockReqRes({
            method,
            url,
            socketRemoteAddress: '203.0.113.70',
            headers: { host: TEST_HOST, origin: TEST_ORIGIN, 'content-type': 'text/plain', cookie: cookieHeader },
            body: {},
          })
          await handler(req, res)
          assert.equal(res.statusCode, 415, `Expected 415 on ${method} ${url}`)
        }

        // DELETE /api/orders with no Content-Type proceeds past guardMutationRequest (reaches 503 when SB unset)
        const delCall = createMockReqRes({
          method: 'DELETE',
          url: '/api/orders?id=P4E-1',
          socketRemoteAddress: '203.0.113.71',
          headers: { host: TEST_HOST, origin: TEST_ORIGIN, cookie: cookieHeader },
        })
        await ordersHandler(delCall.req, delCall.res)
        assert.equal(delCall.res.statusCode, 503)
      },
    )
  })

  test('F7-B5: Origin, Referer, Sec-Fetch-Site, HTTPS-downgrade, & ALLOWED_ORIGINS boundaries', async () => {
    const { guardMutationRequest } = await dynamicImport('api/_lib/auth.js')

    await withEnv({ VERCEL: '1', ALLOWED_ORIGINS: 'not-a-url, https://preview.patch4ever.com' }, async () => {
      const blockedCases = [
        { host: TEST_HOST, origin: TEST_ORIGIN, 'sec-fetch-site': 'cross-site' },
        { host: TEST_HOST, origin: 'null' },
        { host: TEST_HOST, origin: 'ftp://localhost:5173' },
        { host: TEST_HOST, origin: 'invalid-url' },
        { host: TEST_HOST, referer: 'https://evil.example/page' },
        { host: 'patch4ever.com', origin: 'http://patch4ever.com' }, // HTTPS downgrade on non-loopback
      ]
      for (const hdrs of blockedCases) {
        const { req, res } = createMockReqRes({
          method: 'POST',
          headers: { 'content-type': 'application/json', ...hdrs },
        })
        assert.equal(guardMutationRequest(req, res, { requireJson: true }), false, `Expected 403 for ${JSON.stringify(hdrs)}`)
        assert.equal(res.statusCode, 403)
      }

      const refOk = createMockReqRes({
        method: 'POST',
        headers: { host: 'patch4ever.com', referer: 'https://patch4ever.com/order', 'content-type': 'application/json' },
      })
      assert.equal(guardMutationRequest(refOk.req, refOk.res, { requireJson: true }), true)

      const allowedOriginOk = createMockReqRes({
        method: 'POST',
        headers: { host: 'patch4ever.com', origin: 'https://preview.patch4ever.com', 'content-type': 'application/json' },
      })
      assert.equal(guardMutationRequest(allowedOriginOk.req, allowedOriginOk.res, { requireJson: true }), true)
    })
  })

  test('F7-B6: getCookieName, isHttpsRequest, and production __Host- cookie attributes on login/logout', async () => {
    const { getCookieName, isHttpsRequest } = await dynamicImport('api/_lib/auth.js')
    const { default: loginHandler } = await dynamicImport('api/admin/login.js')
    const { default: logoutHandler } = await dynamicImport('api/admin/logout.js')

    await withEnv({ NODE_ENV: 'production', VERCEL_ENV: '' }, async () => {
      assert.equal(getCookieName(), '__Host-p4e_admin_token')
    })
    await withEnv({ NODE_ENV: 'test', VERCEL_ENV: 'production' }, async () => {
      assert.equal(getCookieName(), '__Host-p4e_admin_token')
    })
    await withEnv({ NODE_ENV: 'development', VERCEL_ENV: '', VERCEL: '' }, async () => {
      assert.equal(getCookieName(), 'p4e_admin_token')
      const spoofHttps = createMockReqRes({ socketEncrypted: false, headers: { 'x-forwarded-proto': 'https' } }).req
      assert.equal(isHttpsRequest(spoofHttps), false)
      const tlsReq = createMockReqRes({ socketEncrypted: true }).req
      assert.equal(isHttpsRequest(tlsReq), true)
    })

    await withEnv(
      {
        NODE_ENV: 'production',
        VERCEL: '1',
        ADMIN_EMAIL: 'em2-f7-b6@example.com',
        ADMIN_PASSWORD_HASH: makeScryptHash(TEST_ADMIN_PASSWORD),
        ADMIN_SESSION_SECRET: TEST_SECRET,
        TURNSTILE_SECRET_KEY: '',
      },
      async () => {
        const loginCall = createMockReqRes({
          method: 'POST',
          url: '/api/admin/login',
          socketRemoteAddress: '203.0.113.76',
          socketEncrypted: true,
          headers: { host: 'patch4ever.com', origin: 'https://patch4ever.com', 'content-type': 'application/json' },
          body: { email: 'em2-f7-b6@example.com', password: TEST_ADMIN_PASSWORD },
        })
        await loginHandler(loginCall.req, loginCall.res)
        assert.equal(loginCall.res.statusCode, 200)
        const parsed = parseSetCookies(loginCall.res.setCookies)[0]
        assert.equal(parsed.name, '__Host-p4e_admin_token')
        assert.equal(parsed.attributes.secure, true)
        assert.equal(parsed.attributes.httponly, true)
        assert.equal(parsed.attributes.samesite, 'Strict')
        assert.equal(parsed.attributes.path, '/')
        assert.equal('domain' in parsed.attributes, false)

        const logoutCall = createMockReqRes({
          method: 'POST',
          url: '/api/admin/logout',
          socketRemoteAddress: '203.0.113.76',
          socketEncrypted: true,
          headers: { host: 'patch4ever.com', origin: 'https://patch4ever.com' },
        })
        await logoutHandler(logoutCall.req, logoutCall.res)
        assert.equal(logoutCall.res.statusCode, 200)
        const cleared = parseSetCookies(logoutCall.res.setCookies)[0]
        assert.equal(cleared.name, '__Host-p4e_admin_token')
        assert.equal(cleared.value, '')
        assert.equal(Number(cleared.attributes['max-age']), 0)
        assert.equal(cleared.attributes.secure, true)
      },
    )
  })
})

// =============================================================================
// F8 — Guard Ordering, Bounded Pagination, 404 & Error Hygiene
// =============================================================================
describe('F8: Guard Ordering, Bounded Pagination, 404 & Error Hygiene (Tier 2 Boundaries)', () => {
  test('F8-B1: strict 405 -> requireAdmin (401/503) -> isSupabaseConfigured (503) guard ordering across all routes', async () => {
    const { default: ordersHandler } = await dynamicImport('api/orders.js')
    const { default: catalogHandler } = await dynamicImport('api/catalog.js')
    const { default: newsletterHandler } = await dynamicImport('api/newsletter.js')
    const { default: signHandler } = await dynamicImport('api/uploads/sign.js')
    const { default: contactHandler } = await dynamicImport('api/contact.js')
    const { default: loginHandler } = await dynamicImport('api/admin/login.js')
    const { default: logoutHandler } = await dynamicImport('api/admin/logout.js')
    const { default: sessionHandler } = await dynamicImport('api/admin/session.js')

    await withEnv(
      {
        SUPABASE_URL: '',
        SUPABASE_SERVICE_ROLE_KEY: '',
        ADMIN_EMAIL: 'em2-f8-b1@example.com',
        ADMIN_PASSWORD_HASH: makeScryptHash(TEST_ADMIN_PASSWORD),
        ADMIN_SESSION_SECRET: TEST_SECRET,
      },
      async () => {
        for (const [handler, method, url, expectedAllow] of [
          [ordersHandler, 'PUT', '/api/orders', 'GET, POST, PATCH, DELETE'],
          [ordersHandler, 'HEAD', '/api/orders', 'GET, POST, PATCH, DELETE'],
          [catalogHandler, 'POST', '/api/catalog', 'GET, PUT'],
          [catalogHandler, 'DELETE', '/api/catalog', 'GET, PUT'],
          [newsletterHandler, 'GET', '/api/newsletter', 'POST'],
          [signHandler, 'GET', '/api/uploads/sign', 'POST'],
          [contactHandler, 'GET', '/api/contact', 'POST'],
          [loginHandler, 'GET', '/api/admin/login', 'POST'],
          [logoutHandler, 'GET', '/api/admin/logout', 'POST'],
          [sessionHandler, 'POST', '/api/admin/session', 'GET'],
        ]) {
          const { req, res } = createMockReqRes({ method, url })
          await handler(req, res)
          assert.equal(res.statusCode, 405, `Expected 405 on ${method} ${url}`)
          assert.equal(res.getHeader('Allow'), expectedAllow)
        }

        // Unauthenticated admin methods return 401 before 503 when auth configured & Supabase blank
        for (const [handler, method, url] of [
          [ordersHandler, 'GET', '/api/orders'],
          [ordersHandler, 'PATCH', '/api/orders?id=P4E-1'],
          [ordersHandler, 'DELETE', '/api/orders?id=P4E-1'],
          [catalogHandler, 'PUT', '/api/catalog'],
        ]) {
          const { req, res } = createMockReqRes({ method, url, headers: sameOriginJsonHeaders() })
          await handler(req, res)
          assert.equal(res.statusCode, 401, `Expected 401 before 503 on ${method} ${url}`)
        }

        // Public GET /api/catalog returns 503 (never 401)
        const pubCat = createMockReqRes({ method: 'GET', url: '/api/catalog' })
        await catalogHandler(pubCat.req, pubCat.res)
        assert.equal(pubCat.res.statusCode, 503)
      },
    )

    // When auth is ALSO unconfigured, admin routes return sanitized 503
    await withEnv({ ADMIN_SESSION_SECRET: '', SUPABASE_URL: '', SUPABASE_SERVICE_ROLE_KEY: '' }, async () => {
      const { req, res } = createMockReqRes({ method: 'DELETE', url: '/api/orders?id=P4E-1' })
      await ordersHandler(req, res)
      assert.equal(res.statusCode, 503)
    })
  })

  test('F8-B2: GET /api/orders pagination bounds (default 50, limit=1/200/201, invalid limit/offset -> 400)', async () => {
    const { default: ordersHandler } = await dynamicImport('api/orders.js')
    const mockSb = await makeOrderSupabaseServer({ ordersList: [{ id: 'P4E-1', qty: 100 }] })

    try {
      await withEnv(
        {
          SUPABASE_URL: mockSb.url,
          SUPABASE_SERVICE_ROLE_KEY: 'test-sb-key',
          ADMIN_EMAIL: 'em2-f8-b2@example.com',
          ADMIN_PASSWORD_HASH: makeScryptHash(TEST_ADMIN_PASSWORD),
          ADMIN_SESSION_SECRET: TEST_SECRET,
        },
        async () => {
          const { cookieHeader } = mintAdminCookie({ email: 'em2-f8-b2@example.com', secret: TEST_SECRET })

          const defCall = createMockReqRes({ method: 'GET', url: '/api/orders', headers: { cookie: cookieHeader } })
          await ordersHandler(defCall.req, defCall.res)
          assert.equal(defCall.res.statusCode, 200)
          assert.equal(defCall.res.bodyJson.limit, 50)
          assert.equal(defCall.res.bodyJson.offset, 0)

          for (const [qs, expectedLimit, expectedOffset] of [
            ['limit=1&offset=0', 1, 0],
            ['limit=200&offset=10', 200, 10],
            ['limit=201&offset=0', 200, 0],
          ]) {
            const { req, res } = createMockReqRes({ method: 'GET', url: `/api/orders?${qs}`, headers: { cookie: cookieHeader } })
            await ordersHandler(req, res)
            assert.equal(res.statusCode, 200)
            assert.equal(res.bodyJson.limit, expectedLimit)
            assert.equal(res.bodyJson.offset, expectedOffset)
            const lastReq = mockSb.requests[mockSb.requests.length - 1]
            assert.equal(lastReq.query.limit, String(expectedLimit))
            assert.equal(lastReq.query.offset, String(expectedOffset))
          }

          const beforeBadCount = mockSb.requests.length
          for (const badQs of ['limit=0', 'limit=-1', 'limit=1.5', 'limit=abc', 'offset=-1', 'offset=1.5', 'offset=abc']) {
            const { req, res } = createMockReqRes({ method: 'GET', url: `/api/orders?${badQs}`, headers: { cookie: cookieHeader } })
            await ordersHandler(req, res)
            assert.equal(res.statusCode, 400, `Expected 400 for query ${badQs}`)
          }
          assert.equal(mockSb.requests.length, beforeBadCount)
        },
      )
    } finally {
      await mockSb.close()
    }
  })

  test('F8-B3: PATCH/DELETE /api/orders ID regex bounds (1..12 digits vs 0/13), 404 missing ID, & PATCH field bounds', async () => {
    const { default: ordersHandler } = await dynamicImport('api/orders.js')
    const mockSb = await startMockSupabaseServer((req, res) => {
      res.statusCode = 200
      res.setHeader('Content-Type', 'application/json')
      res.end('[]')
    })

    try {
      await withEnv(
        {
          SUPABASE_URL: mockSb.url,
          SUPABASE_SERVICE_ROLE_KEY: 'test-sb-key',
          ADMIN_EMAIL: 'em2-f8-b3@example.com',
          ADMIN_PASSWORD_HASH: makeScryptHash(TEST_ADMIN_PASSWORD),
          ADMIN_SESSION_SECRET: TEST_SECRET,
        },
        async () => {
          const { cookieHeader } = mintAdminCookie({ email: 'em2-f8-b3@example.com', secret: TEST_SECRET })

          for (const badId of ['', 'abc', 'P4E-', 'P4E-1234567890123', 'P4E-1;drop']) {
            const pCall = createMockReqRes({
              method: 'PATCH',
              url: `/api/orders?id=${encodeURIComponent(badId)}`,
              headers: sameOriginJsonHeaders({ cookie: cookieHeader }),
              body: { status: 'approved' },
            })
            await ordersHandler(pCall.req, pCall.res)
            assert.equal(pCall.res.statusCode, 400, `Expected 400 on PATCH id=${badId}`)

            const dCall = createMockReqRes({
              method: 'DELETE',
              url: `/api/orders?id=${encodeURIComponent(badId)}`,
              headers: { host: TEST_HOST, origin: TEST_ORIGIN, cookie: cookieHeader },
            })
            await ordersHandler(dCall.req, dCall.res)
            assert.equal(dCall.res.statusCode, 400, `Expected 400 on DELETE id=${badId}`)
          }
          assert.equal(mockSb.requests.length, 0)

          for (const validMissingId of ['P4E-0', 'P4E-123456789012']) {
            const pMiss = createMockReqRes({
              method: 'PATCH',
              url: `/api/orders?id=${validMissingId}`,
              headers: sameOriginJsonHeaders({ cookie: cookieHeader }),
              body: { status: 'approved' },
            })
            await ordersHandler(pMiss.req, pMiss.res)
            assert.equal(pMiss.res.statusCode, 404)
            assert.equal(pMiss.res.bodyJson.error, 'Order not found.')

            const dMiss = createMockReqRes({
              method: 'DELETE',
              url: `/api/orders?id=${validMissingId}`,
              headers: { host: TEST_HOST, origin: TEST_ORIGIN, cookie: cookieHeader },
            })
            await ordersHandler(dMiss.req, dMiss.res)
            assert.equal(dMiss.res.statusCode, 404)
            assert.equal(dMiss.res.bodyJson.error, 'Order not found.')
          }

          for (const badPatch of [{}, { status: 'invalid' }, { adminNotes: 'x'.repeat(2001) }, { adminNotes: 'x\0y' }]) {
            const { req, res } = createMockReqRes({
              method: 'PATCH',
              url: '/api/orders?id=P4E-1',
              headers: sameOriginJsonHeaders({ cookie: cookieHeader }),
              body: badPatch,
            })
            await ordersHandler(req, res)
            assert.equal(res.statusCode, 400)
          }

          // 2000-char trimmed adminNotes succeeds when row exists
          const mockFoundSb = await startMockSupabaseServer((req, res) => {
            res.statusCode = 200
            res.setHeader('Content-Type', 'application/json')
            res.end(JSON.stringify([{ id: 'P4E-1', admin_notes: 'x'.repeat(2000) }]))
          })
          try {
            await withEnv({ SUPABASE_URL: mockFoundSb.url }, async () => {
              const okPatch = createMockReqRes({
                method: 'PATCH',
                url: '/api/orders?id=P4E-1',
                headers: sameOriginJsonHeaders({ cookie: cookieHeader }),
                body: { adminNotes: `  ${'x'.repeat(2000)}  ` },
              })
              await ordersHandler(okPatch.req, okPatch.res)
              assert.equal(okPatch.res.statusCode, 200)
              assert.equal(okPatch.res.bodyJson.order.adminNotes.length, 2000)
            })
          } finally {
            await mockFoundSb.close()
          }
        },
      )
    } finally {
      await mockSb.close()
    }
  })

  test('F8-B4: 500/503 error sanitization across all endpoints (zero env/DB/stack leaks)', async () => {
    const { default: ordersHandler } = await dynamicImport('api/orders.js')
    const { default: catalogHandler } = await dynamicImport('api/catalog.js')
    const { default: newsletterHandler } = await dynamicImport('api/newsletter.js')
    const { default: signHandler } = await dynamicImport('api/uploads/sign.js')
    const { default: contactHandler } = await dynamicImport('api/contact.js')
    const { default: loginHandler } = await dynamicImport('api/admin/login.js')
    const { default: sessionHandler } = await dynamicImport('api/admin/session.js')

    const forbidden = ['SUPABASE_', 'ADMIN_', 'UPSTASH_', 'TURNSTILE_', 'misconfigured', 'secret_tbl', 'postgres', 'Error:']
    const assertClean = (res, label) => {
      for (const term of forbidden) {
        assert.equal(res.bodyText.includes(term), false, `${label} leaked forbidden string ${term}: ${res.bodyText}`)
      }
    }

    const origErr = console.error
    console.error = () => {}
    try {
      // 1) 503 unconfigured checks
      await withEnv(
        { SUPABASE_URL: '', SUPABASE_SERVICE_ROLE_KEY: '', ADMIN_EMAIL: '', ADMIN_PASSWORD_HASH: '', ADMIN_SESSION_SECRET: '' },
        async () => {
          const calls = [
            [ordersHandler, { method: 'GET', url: '/api/orders' }],
            [catalogHandler, { method: 'GET', url: '/api/catalog' }],
            [newsletterHandler, { method: 'POST', url: '/api/newsletter', socketRemoteAddress: '203.0.113.90', headers: sameOriginJsonHeaders(), body: { email: 'em2-f8-b4@example.com' } }],
            [signHandler, { method: 'POST', url: '/api/uploads/sign', socketRemoteAddress: '203.0.113.91', headers: sameOriginJsonHeaders(), body: { filename: 'a.png', sizeBytes: 100, headerBytesBase64: Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).toString('base64') } }],
            [loginHandler, { method: 'POST', url: '/api/admin/login', socketRemoteAddress: '203.0.113.92', headers: sameOriginJsonHeaders(), body: { email: 'a@example.com', password: 'pw' } }],
            [sessionHandler, { method: 'GET', url: '/api/admin/session' }],
          ]
          for (const [fn, opts] of calls) {
            const { req, res } = createMockReqRes(opts)
            await fn(req, res)
            assert.equal(res.statusCode, 503)
            assertClean(res, `503 ${opts.method} ${opts.url}`)
          }
        },
      )

      // 2) 500 DB error checks
      const failingSb = await startMockSupabaseServer((req, res, entry) => {
        if (entry.path === '/rest/v1/catalog_config' && entry.method === 'GET') {
          res.statusCode = 500
          res.setHeader('Content-Type', 'application/json')
          res.end(JSON.stringify({ message: 'password authentication failed for user postgres', hint: 'check SUPABASE_SERVICE_ROLE_KEY', details: 'relation "orders" secret_tbl' }))
          return
        }
        res.statusCode = 500
        res.setHeader('Content-Type', 'application/json')
        res.end(JSON.stringify({ message: 'password authentication failed for user postgres', hint: 'check SUPABASE_SERVICE_ROLE_KEY', details: 'relation "orders" secret_tbl' }))
      })
      try {
        await withEnv(
          {
            SUPABASE_URL: failingSb.url,
            SUPABASE_SERVICE_ROLE_KEY: 'test-sb-key',
            ADMIN_EMAIL: 'em2-f8-b4-adm@example.com',
            ADMIN_PASSWORD_HASH: makeScryptHash(TEST_ADMIN_PASSWORD),
            ADMIN_SESSION_SECRET: TEST_SECRET,
            TURNSTILE_SECRET_KEY: '',
          },
          async () => {
            const { cookieHeader } = mintAdminCookie({ email: 'em2-f8-b4-adm@example.com', secret: TEST_SECRET })
            const dbCalls = [
              [ordersHandler, { method: 'GET', url: '/api/orders', headers: { cookie: cookieHeader } }],
              [ordersHandler, { method: 'POST', url: '/api/orders', socketRemoteAddress: '203.0.113.93', headers: sameOriginJsonHeaders(), body: { patchType: 'embroidered', width: 3, height: 3, qty: 100, customerName: 'Fail', email: 'em2-f8-b4-2@example.com' } }],
              [ordersHandler, { method: 'PATCH', url: '/api/orders?id=P4E-1', headers: sameOriginJsonHeaders({ cookie: cookieHeader }), body: { status: 'approved' } }],
              [ordersHandler, { method: 'DELETE', url: '/api/orders?id=P4E-1', headers: { host: TEST_HOST, origin: TEST_ORIGIN, cookie: cookieHeader } }],
              [catalogHandler, { method: 'GET', url: '/api/catalog' }],
              [catalogHandler, { method: 'PUT', url: '/api/catalog', headers: sameOriginJsonHeaders({ cookie: cookieHeader }), body: makeTestCatalog() }],
              [newsletterHandler, { method: 'POST', url: '/api/newsletter', socketRemoteAddress: '203.0.113.94', headers: sameOriginJsonHeaders(), body: { email: 'em2-f8-b4-3@example.com' } }],
              [signHandler, { method: 'POST', url: '/api/uploads/sign', socketRemoteAddress: '203.0.113.95', headers: sameOriginJsonHeaders(), body: { filename: 'a.png', sizeBytes: 100, headerBytesBase64: Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).toString('base64') } }],
              [contactHandler, { method: 'POST', url: '/api/contact', socketRemoteAddress: '203.0.113.96', headers: sameOriginJsonHeaders(), body: { name: 'Fail', email: 'em2-f8-b4-4@example.com', message: 'Testing 500 error sanitization' } }],
            ]
            for (const [fn, opts] of dbCalls) {
              const { req, res } = createMockReqRes(opts)
              await fn(req, res)
              assert.equal(res.statusCode, 500, `Expected 500 on ${opts.method} ${opts.url}`)
              assertClean(res, `500 ${opts.method} ${opts.url}`)
            }
          },
        )
      } finally {
        await failingSb.close()
      }
    } finally {
      console.error = origErr
    }
  })

  test('F8-B5: parseContentRangeTotal edge cases on GET /api/orders', async () => {
    const { default: ordersHandler } = await dynamicImport('api/orders.js')
    let activeRangeHeader = '0-0/42'
    const mockSb = await startMockSupabaseServer((req, res) => {
      res.statusCode = 200
      res.setHeader('Content-Type', 'application/json')
      if (activeRangeHeader !== null) {
        res.setHeader('Content-Range', activeRangeHeader)
      }
      res.end(JSON.stringify([{ id: 'P4E-1' }, { id: 'P4E-2' }]))
    })

    try {
      await withEnv(
        {
          SUPABASE_URL: mockSb.url,
          SUPABASE_SERVICE_ROLE_KEY: 'test-sb-key',
          ADMIN_EMAIL: 'em2-f8-b5@example.com',
          ADMIN_PASSWORD_HASH: makeScryptHash(TEST_ADMIN_PASSWORD),
          ADMIN_SESSION_SECRET: TEST_SECRET,
        },
        async () => {
          const { cookieHeader } = mintAdminCookie({ email: 'em2-f8-b5@example.com', secret: TEST_SECRET })
          for (const [hdr, expectedTotal] of [
            ['0-0/42', 42],
            ['0-49/1250', 1250],
            ['*/0', 0],
            ['*/15', 15],
            ['invalid', 2],
            [null, 2],
          ]) {
            activeRangeHeader = hdr
            const { req, res } = createMockReqRes({ method: 'GET', url: '/api/orders', headers: { cookie: cookieHeader } })
            await ordersHandler(req, res)
            assert.equal(res.statusCode, 200)
            assert.equal(res.bodyJson.total, expectedTotal, `Expected total=${expectedTotal} for Content-Range=${hdr}`)
          }
        },
      )
    } finally {
      await mockSb.close()
    }
  })

  test('F8-B6: logSecurityEvent PII/secret redaction & structured schema boundaries', async () => {
    const { logSecurityEvent } = await dynamicImport('api/_lib/auth.js')
    const captured = []
    const origInfo = console.info
    console.info = (...args) => captured.push(args.join(' '))

    try {
      logSecurityEvent('orders.create', {
        ip: '203.0.113.101',
        password: 'pw-secret-value',
        token: 'tok-secret-value',
        cookie: 'cookie-secret-value',
        secret: 'secret-value',
        email: 'pii-email@example.com',
        notes: 'pii-notes-value',
        adminNotes: 'pii-admin-notes',
        message: 'pii-message-value',
        phone: '555-0199-pii',
        address: '123 Secret Lane',
        orderId: 'P4E-1',
        qty: 100,
      })
    } finally {
      console.info = origInfo
    }

    assert.equal(captured.length, 1)
    const parsed = JSON.parse(captured[0])
    assert.ok(typeof parsed.ts === 'string' && !Number.isNaN(Date.parse(parsed.ts)))
    assert.equal(parsed.event, 'orders.create')
    assert.match(parsed.requestId, /^[0-9a-f-]{36}$/i)
    assert.match(parsed.ipHash, /^[0-9a-f]{12}$/)
    assert.equal(parsed.orderId, 'P4E-1')
    assert.equal(parsed.qty, 100)

    for (const secretVal of [
      '203.0.113.101',
      'pw-secret-value',
      'tok-secret-value',
      'cookie-secret-value',
      'secret-value',
      'pii-email@example.com',
      'pii-notes-value',
      'pii-admin-notes',
      'pii-message-value',
      '555-0199-pii',
      '123 Secret Lane',
    ]) {
      assert.equal(captured[0].includes(secretVal), false, `Log leaked redacted value: ${secretVal}`)
    }
  })
})

// =============================================================================
// F9 — Artwork Sign Endpoint, Contact Endpoint & Hash Script
// =============================================================================
describe('F9: Artwork Sign Endpoint, Contact Endpoint & Hash Script (Tier 2 Boundaries)', () => {
  test('F9-B1: POST /api/uploads/sign sizeBytes (0/1/10MB/10MB+1/float) and filename (180/181/null-byte) boundaries', async () => {
    const { MAX_ARTWORK_BYTES } = await dynamicImport('shared/validation.js')
    const { default: signHandler } = await dynamicImport('api/uploads/sign.js')
    const validPngB64 = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).toString('base64')

    const mockStorage = await startMockSupabaseServer((req, res) => {
      res.statusCode = 200
      res.setHeader('Content-Type', 'application/json')
      res.end(JSON.stringify({ url: '/object/upload/sign/order-artwork/signed-key?token=ok' }))
    })

    try {
      await withEnv(
        { SUPABASE_URL: mockStorage.url, SUPABASE_SERVICE_ROLE_KEY: 'test-sb-key', TURNSTILE_SECRET_KEY: '' },
        async () => {
          for (const [idx, payload] of [
            [0, { filename: 'crest.png', sizeBytes: 0, headerBytesBase64: validPngB64 }],
            [1, { filename: 'crest.png', sizeBytes: MAX_ARTWORK_BYTES + 1, headerBytesBase64: validPngB64 }],
            [2, { filename: 'crest.png', sizeBytes: 1024.5, headerBytesBase64: validPngB64 }],
            [3, { filename: `${'a'.repeat(177)}.png`, sizeBytes: 1024, headerBytesBase64: validPngB64 }],
            [4, { filename: 'art\0.png', sizeBytes: 1024, headerBytesBase64: validPngB64 }],
          ]) {
            const { req, res } = createMockReqRes({
              method: 'POST',
              url: '/api/uploads/sign',
              socketRemoteAddress: `203.0.113.${110 + Math.floor(idx / 3)}`,
              headers: sameOriginJsonHeaders(),
              body: payload,
            })
            await signHandler(req, res)
            assert.equal(res.statusCode, 400, `Expected 400 for uploads/sign bad case ${idx}`)
          }
          assert.equal(mockStorage.requests.length, 0)

          for (const [idx, payload] of [
            [0, { filename: 'crest.png', sizeBytes: 1, headerBytesBase64: validPngB64 }],
            [1, { filename: 'crest.png', sizeBytes: MAX_ARTWORK_BYTES, headerBytesBase64: validPngB64 }],
            [2, { filename: `${'a'.repeat(176)}.png`, sizeBytes: 512, headerBytesBase64: validPngB64 }],
          ]) {
            const { req, res } = createMockReqRes({
              method: 'POST',
              url: '/api/uploads/sign',
              socketRemoteAddress: '203.0.113.112',
              headers: sameOriginJsonHeaders(),
              body: payload,
            })
            await signHandler(req, res)
            assert.equal(res.statusCode, 200, `Expected 200 for uploads/sign valid case ${idx}: ${res.bodyText}`)
            assert.equal(res.bodyJson.method, 'PUT')
            assert.equal(res.bodyJson.mime, 'image/png')
            assert.equal(res.bodyJson.maxBytes, MAX_ARTWORK_BYTES)
            assert.ok(res.bodyJson.uploadUrl.includes('/storage/v1/object/upload/sign/'))
            assert.ok(res.bodyJson.artworkKey.endsWith('.png'))
          }
        },
      )
    } finally {
      await mockStorage.close()
    }
  })

  test('F9-B2: POST /api/uploads/sign base64 header bounds (4096/4097/>8192), GIF polyglot, & Storage error sanitization', async () => {
    const { default: signHandler } = await dynamicImport('api/uploads/sign.js')
    const validPng = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
    const buf4096 = Buffer.concat([validPng, Buffer.alloc(4096 - validPng.length, 0)])
    const buf4097 = Buffer.concat([validPng, Buffer.alloc(4097 - validPng.length, 0)])

    let storageMode = 'ok'
    const mockStorage = await startMockSupabaseServer((req, res) => {
      if (storageMode === '500') {
        res.statusCode = 500
        res.setHeader('Content-Type', 'application/json')
        res.end(JSON.stringify({ message: 'internal storage secret_bucket SUPABASE_SERVICE_ROLE_KEY' }))
        return
      }
      if (storageMode === 'missing-url') {
        res.statusCode = 200
        res.setHeader('Content-Type', 'application/json')
        res.end(JSON.stringify({ token: 'no-url' }))
        return
      }
      res.statusCode = 200
      res.setHeader('Content-Type', 'application/json')
      res.end(JSON.stringify({ signedURL: '/object/upload/sign/order-artwork/key?token=1' }))
    })

    const origErr = console.error
    console.error = () => {}
    try {
      await withEnv(
        { SUPABASE_URL: mockStorage.url, SUPABASE_SERVICE_ROLE_KEY: 'test-sb-key', TURNSTILE_SECRET_KEY: '' },
        async () => {
          for (const [idx, fname, b64] of [
            [0, 'a.png', ''],
            [1, 'a.png', 'not-b64!'],
            [2, 'a.png', 'A'.repeat(8196)], // >8192 compact b64 chars
            [3, 'a.png', buf4097.toString('base64')], // 4097 decoded bytes
            [4, 'poly.gif', Buffer.from('GIF89a<body onload=alert(1)>', 'ascii').toString('base64')],
            [5, 'poly2.gif', Buffer.from('GIF89a<script>alert(1)</script>', 'ascii').toString('base64')],
            [6, 'poly3.gif', Buffer.from('GIF89ajavascript:alert(1)', 'ascii').toString('base64')],
          ]) {
            const { req, res } = createMockReqRes({
              method: 'POST',
              url: '/api/uploads/sign',
              socketRemoteAddress: `203.0.113.${120 + Math.floor(idx / 4)}`,
              headers: sameOriginJsonHeaders(),
              body: { filename: fname, sizeBytes: 1024, headerBytesBase64: b64 },
            })
            await signHandler(req, res)
            assert.equal(res.statusCode, 400, `Expected 400 for header case ${idx}`)
          }

          const ok4096 = createMockReqRes({
            method: 'POST',
            url: '/api/uploads/sign',
            socketRemoteAddress: '203.0.113.122',
            headers: sameOriginJsonHeaders(),
            body: { filename: 'maxhdr.png', sizeBytes: 4096, headerBytesBase64: buf4096.toString('base64') },
          })
          await signHandler(ok4096.req, ok4096.res)
          assert.equal(ok4096.res.statusCode, 200)

          for (const mode of ['500', 'missing-url']) {
            storageMode = mode
            const errCall = createMockReqRes({
              method: 'POST',
              url: '/api/uploads/sign',
              socketRemoteAddress: '203.0.113.123',
              headers: sameOriginJsonHeaders(),
              body: { filename: 'ok.png', sizeBytes: 100, headerBytesBase64: validPng.toString('base64') },
            })
            await signHandler(errCall.req, errCall.res)
            assert.equal(errCall.res.statusCode, 500)
            assert.equal(errCall.res.bodyJson.error, 'An internal error occurred.')
            assert.equal(errCall.res.bodyText.includes('SUPABASE_'), false)
            assert.equal(errCall.res.bodyText.includes('secret_bucket'), false)
          }
        },
      )
    } finally {
      console.error = origErr
      await mockStorage.close()
    }
  })

  test('F9-B3: POST /api/contact exact field length bounds (name/subject/message/email) & null bytes', async () => {
    const { default: contactHandler } = await dynamicImport('api/contact.js')
    const mockSb = await startMockSupabaseServer({
      'POST /rest/v1/contact_messages': { status: 201, body: [{ id: 'msg-1' }] },
    })

    try {
      await withEnv(
        { SUPABASE_URL: mockSb.url, SUPABASE_SERVICE_ROLE_KEY: 'test-sb-key', TURNSTILE_SECRET_KEY: '' },
        async () => {
          const validCases = [
            { name: 'A', email: 'em2-f9-b3-1@example.com', subject: '', message: '1234567890' },
            { name: 'A'.repeat(100), email: `${'e'.repeat(138)}@example.com`, subject: 'S'.repeat(150), message: 'M'.repeat(2000) },
          ]
          for (let i = 0; i < validCases.length; i++) {
            const { req, res } = createMockReqRes({
              method: 'POST',
              url: '/api/contact',
              socketRemoteAddress: '203.0.113.130',
              headers: sameOriginJsonHeaders(),
              body: validCases[i],
            })
            await contactHandler(req, res)
            assert.equal(res.statusCode, 200, `Expected 200 for valid contact case ${i}: ${res.bodyText}`)
            assert.equal(res.bodyJson.ok, true)
          }

          const badCases = [
            { name: '   ', email: 'em2-f9-b3@example.com', message: '1234567890' },
            { name: 'A'.repeat(101), email: 'em2-f9-b3@example.com', message: '1234567890' },
            { name: 'A\0B', email: 'em2-f9-b3@example.com', message: '1234567890' },
            { name: 'Alice', email: 'em2-f9-b3@example.com', subject: 'S'.repeat(151), message: '1234567890' },
            { name: 'Alice', email: 'em2-f9-b3@example.com', subject: 'S\0', message: '1234567890' },
            { name: 'Alice', email: 'em2-f9-b3@example.com', message: '123456789' }, // 9 chars
            { name: 'Alice', email: 'em2-f9-b3@example.com', message: 'M'.repeat(2001) },
            { name: 'Alice', email: 'em2-f9-b3@example.com', message: `${'M'.repeat(10)}\0` },
            { name: 'Alice', email: `${'e'.repeat(139)}@example.com`, message: '1234567890' }, // 151 email
          ]
          for (let i = 0; i < badCases.length; i++) {
            const { req, res } = createMockReqRes({
              method: 'POST',
              url: '/api/contact',
              socketRemoteAddress: `203.0.113.${131 + Math.floor(i / 4)}`,
              headers: sameOriginJsonHeaders(),
              body: badCases[i],
            })
            await contactHandler(req, res)
            assert.equal(res.statusCode, 400, `Expected 400 for invalid contact case ${i}`)
          }
        },
      )
    } finally {
      await mockSb.close()
    }
  })

  test('F9-B4: POST /api/contact 415/403/413 guards & PGRST205 missing table tolerance vs sanitized 500', async () => {
    const { default: contactHandler } = await dynamicImport('api/contact.js')
    let dbMode = 'pgrst205'
    const mockSb = await startMockSupabaseServer((req, res) => {
      if (dbMode === 'pgrst205') {
        res.statusCode = 404
        res.setHeader('Content-Type', 'application/json')
        res.end(JSON.stringify({ code: 'PGRST205', message: 'Could not find the table public.contact_messages' }))
        return
      }
      res.statusCode = 500
      res.setHeader('Content-Type', 'application/json')
      res.end(JSON.stringify({ message: 'postgres secret_tbl failure' }))
    })

    const origWarn = console.warn
    const origErr = console.error
    console.warn = () => {}
    console.error = () => {}
    try {
      await withEnv(
        { SUPABASE_URL: mockSb.url, SUPABASE_SERVICE_ROLE_KEY: 'test-sb-key', TURNSTILE_SECRET_KEY: '' },
        async () => {
          const badCt = createMockReqRes({
            method: 'POST',
            url: '/api/contact',
            socketRemoteAddress: '203.0.113.140',
            headers: { host: TEST_HOST, origin: TEST_ORIGIN, 'content-type': 'text/plain' },
            body: {},
          })
          await contactHandler(badCt.req, badCt.res)
          assert.equal(badCt.res.statusCode, 415)

          const badOrigin = createMockReqRes({
            method: 'POST',
            url: '/api/contact',
            socketRemoteAddress: '203.0.113.140',
            headers: { host: TEST_HOST, origin: 'https://evil.example', 'content-type': 'application/json' },
            body: {},
          })
          await contactHandler(badOrigin.req, badOrigin.res)
          assert.equal(badOrigin.res.statusCode, 403)

          const overBytes = createMockReqRes({
            method: 'POST',
            url: '/api/contact',
            socketRemoteAddress: '203.0.113.140',
            headers: sameOriginJsonHeaders(),
            rawBody: `{"name":"A","email":"em2-f9-b4@example.com","message":"${'m'.repeat(32730)}"}`,
          })
          await contactHandler(overBytes.req, overBytes.res)
          assert.equal(overBytes.res.statusCode, 413)

          dbMode = 'pgrst205'
          const missingTbl = createMockReqRes({
            method: 'POST',
            url: '/api/contact',
            socketRemoteAddress: '203.0.113.141',
            headers: sameOriginJsonHeaders(),
            body: { name: 'Jane', email: 'em2-f9-b4@example.com', message: 'Valid contact message' },
          })
          await contactHandler(missingTbl.req, missingTbl.res)
          assert.equal(missingTbl.res.statusCode, 200)
          assert.equal(missingTbl.res.bodyJson.ok, true)

          dbMode = '500'
          const dbFail = createMockReqRes({
            method: 'POST',
            url: '/api/contact',
            socketRemoteAddress: '203.0.113.142',
            headers: sameOriginJsonHeaders(),
            body: { name: 'Jane', email: 'em2-f9-b4@example.com', message: 'Valid contact message' },
          })
          await contactHandler(dbFail.req, dbFail.res)
          assert.equal(dbFail.res.statusCode, 500)
          assert.equal(dbFail.res.bodyJson.error, 'An internal error occurred.')
          assert.equal(dbFail.res.bodyText.includes('secret_tbl'), false)
        },
      )
    } finally {
      console.warn = origWarn
      console.error = origErr
      await mockSb.close()
    }
  })

  test('F9-B5: scripts/hash-password.mjs stdin length boundaries (empty, whitespace, 7 vs 8 chars, multiline)', async () => {
    const { verifyPassword } = await dynamicImport('api/_lib/auth.js')

    for (const badStdin of ['', '   \n', '1234567\n']) {
      const res = await runHashCli([], badStdin)
      assert.equal(res.code, 1, `Expected exit 1 for stdin ${JSON.stringify(badStdin)}`)
      assert.ok(res.stderr.includes('at least 8 characters'))
    }

    const ok8 = await runHashCli([], '12345678\n')
    assert.equal(ok8.code, 0, ok8.stderr)
    const hashMatch8 = /ADMIN_PASSWORD_HASH=(scrypt\$32768\$8\$1\$[0-9a-f]+\$[0-9a-f]+)/i.exec(ok8.stdout)
    assert.ok(hashMatch8)
    assert.match(ok8.stdout, /ADMIN_SESSION_SECRET=[0-9a-f]{64,}/i)
    assert.equal(verifyPassword('12345678', '', hashMatch8[1]), true)

    const multi = await runHashCli([], '  Pass1234!  \nignored-second-line')
    assert.equal(multi.code, 0, multi.stderr)
    const hashMatchMulti = /ADMIN_PASSWORD_HASH=(scrypt\$32768\$8\$1\$[0-9a-f]+\$[0-9a-f]+)/i.exec(multi.stdout)
    assert.ok(hashMatchMulti)
    assert.equal(verifyPassword('Pass1234!', '', hashMatchMulti[1]), true)
  })

  test('F9-B6: scripts/hash-password.mjs deprecated CLI arg warning & short CLI arg failure', async () => {
    const shortArg = await runHashCli(['short'])
    assert.equal(shortArg.code, 1)
    assert.match(shortArg.stderr, /deprecated/i)
    assert.match(shortArg.stderr, /at least 8 characters/i)

    const validArg = await runHashCli(['ValidPass123!'])
    assert.equal(validArg.code, 0)
    assert.match(validArg.stderr, /deprecated/i)
    assert.match(validArg.stdout, /ADMIN_PASSWORD_HASH=scrypt\$32768\$8\$1\$[0-9a-f]+\$[0-9a-f]+/i)
  })
})

// =============================================================================
// F10 — Client Error Handling & Remove Silent Fallbacks (M3)
// =============================================================================
describe('F10: Client Error Handling & Remove Silent Fallbacks (Tier 2 Boundaries)', () => {
  test('F10-B1: orderStore propagates HTTP 400/401/413/429/500/503 without localStorage fallback', async () => {
    await withViteSsr(async (vite) => {
      const store = await loadSsrModuleOrFail(vite, '/src/data/orderStore.js')
      const origFetch = globalThis.fetch
      const origStorage = globalThis.localStorage
      const setCalls = []
      globalThis.localStorage = {
        getItem: () => null,
        setItem: (k, v) => setCalls.push([k, v]),
        removeItem: () => {},
      }
      try {
        for (const status of [400, 401, 413, 429, 500, 503]) {
          globalThis.fetch = async () => ({
            ok: false,
            status,
            text: async () => JSON.stringify({ error: `HTTP ${status}` }),
            json: async () => ({ error: `HTTP ${status}` }),
          })
          const calls = [
            () => store.createOrderAsync({ patchType: 'embroidered', width: 3, height: 3, qty: 100, customerName: 'T', email: 'em2-f10@example.com' }),
            () => store.loadOrdersAsync(),
            () => store.updateOrderAsync('P4E-1', { status: 'approved' }),
            () => store.deleteOrderAsync('P4E-1'),
            () => store.saveCatalogConfigAsync(makeTestCatalog()),
          ]
          for (const fn of calls) {
            let propagated = false
            try {
              const out = await fn()
              if (out && (out.ok === false || out.status === status || out.error)) propagated = true
            } catch {
              propagated = true
            }
            assert.equal(propagated, true, `Expected orderStore method to propagate HTTP ${status}`)
          }
        }
        assert.equal(setCalls.filter(([k]) => String(k).includes('p4e-orders')).length, 0)
      } finally {
        globalThis.fetch = origFetch
        globalThis.localStorage = origStorage
      }
    })
  })

  test('F10-B2: orderStore handles non-JSON 502 HTML error responses and network TypeError rejections cleanly', async () => {
    await withViteSsr(async (vite) => {
      const store = await loadSsrModuleOrFail(vite, '/src/data/orderStore.js')
      const origFetch = globalThis.fetch
      const origStorage = globalThis.localStorage
      const setCalls = []
      globalThis.localStorage = {
        getItem: () => null,
        setItem: (k, v) => setCalls.push([k, v]),
        removeItem: () => {},
      }
      try {
        const mockResponses = [
          async () => ({
            ok: false,
            status: 502,
            text: async () => '<html>Bad Gateway</html>',
            json: async () => {
              throw new SyntaxError('Unexpected token <')
            },
          }),
          async () => {
            throw new TypeError('Failed to fetch')
          },
        ]

        for (const responder of mockResponses) {
          globalThis.fetch = responder
          for (const fn of [
            () => store.createOrderAsync({ patchType: 'embroidered', width: 3, height: 3, qty: 100, customerName: 'T', email: 'em2-f10-b2@example.com' }),
            () => store.loadOrdersAsync(),
            () => store.updateOrderAsync('P4E-1', { status: 'approved' }),
            () => store.deleteOrderAsync('P4E-1'),
            () => store.saveCatalogConfigAsync(makeTestCatalog()),
          ]) {
            let handledCleanly = false
            try {
              const out = await fn()
              if (out && (out.ok === false || out.error)) handledCleanly = true
            } catch (err) {
              if (!(err instanceof SyntaxError)) handledCleanly = true
            }
            assert.equal(handledCleanly, true, 'Expected clean error propagation without raw SyntaxError or silent success')
          }
        }
        assert.equal(setCalls.filter(([k]) => String(k).includes('p4e-orders')).length, 0)
      } finally {
        globalThis.fetch = origFetch
        globalThis.localStorage = origStorage
      }
    })
  })

  test('F10-B3: AdminPage clears authed on 401 across actions and checks saveCatalogConfigAsync before savedBanner', async () => {
    const adminSrc = await fs.promises.readFile(path.join(REPO_ROOT, 'src/pages/AdminPage.jsx'), 'utf8')
    assert.match(adminSrc, /\b401\b/)
    assert.match(
      adminSrc,
      /(?:401[\s\S]{0,400}(?:false|logout|signOut|clearAuth|Unauthorized)|(?:false|logout|signOut|clearAuth)[\s\S]{0,400}401)/i,
    )
    assert.equal(
      /await\s+saveCatalogConfigAsync\([^)]*\)\s*;?\s*\r?\n\s*setSavedBanner\s*\(/.test(adminSrc),
      false,
      'AdminPage must verify saveCatalogConfigAsync succeeds before showing savedBanner',
    )
    assert.match(adminSrc, /try\s*\{[\s\S]*?saveCatalogConfigAsync[\s\S]*?catch|saveCatalogConfigAsync[\s\S]{0,300}(?:!\s*\w+\.ok|\.error\b)/)
  })

  test('F10-B4: Footer newsletter checks res.ok and surfaces error state instead of fake subscribed=true', async () => {
    const footerSrc = await fs.promises.readFile(path.join(REPO_ROOT, 'src/components/Footer.jsx'), 'utf8')
    assert.match(footerSrc, /res\.ok/)
    assert.doesNotMatch(footerSrc, /allow graceful UX if DB not configured yet/)
    assert.match(footerSrc, /set\w*Error\w*\s*\(|error/i)
  })

  test('F10-B5: OrderPage & QuotePage handle createOrderAsync failure with visible error banner and zero fake confirmation', async () => {
    for (const rel of ['src/pages/OrderPage.jsx', 'src/pages/QuotePage.jsx']) {
      const src = await fs.promises.readFile(path.join(REPO_ROOT, rel), 'utf8')
      const handlesError =
        /try\s*\{[\s\S]*?createOrderAsync[\s\S]*?catch/.test(src) ||
        /createOrderAsync[\s\S]{0,900}(?:!\s*\w+\.ok|\.error\b)/.test(src)
      assert.equal(handlesError, true, `${rel} must handle createOrderAsync error/rejection`)
      assert.match(
        src,
        /createOrderAsync[\s\S]{0,1200}(?:catch|!\s*\w+\.ok|\.error\b)[\s\S]{0,400}set\w*Error\w*\s*\(/i,
        `${rel} must set visible error state on order failure`,
      )
    }
  })

  test('F10-B6: orderStore removes silent local fallback and loadCatalogConfigAsync handles 503/null config gracefully', async () => {
    const storeSrc = await fs.promises.readFile(path.join(REPO_ROOT, 'src/data/orderStore.js'), 'utf8')
    assert.equal(storeSrc.includes('loadOrdersLocalFallback'), false, 'Silent local order fallback must be removed')

    await withViteSsr(async (vite) => {
      const store = await loadSsrModuleOrFail(vite, '/src/data/orderStore.js')
      const { DEFAULT_CATALOG_CONFIG } = await dynamicImport('shared/pricing.js')
      const origFetch = globalThis.fetch
      const origStorage = globalThis.localStorage
      globalThis.localStorage = { getItem: () => null, setItem: () => {}, removeItem: () => {} }
      try {
        globalThis.fetch = async () => ({ ok: false, status: 503, json: async () => ({ error: 'Unavailable' }) })
        const cfgOn503 = await store.loadCatalogConfigAsync()
        assert.ok(cfgOn503 && Array.isArray(cfgOn503.patchTypes) && cfgOn503.patchTypes.length >= 1)

        globalThis.fetch = async () => ({ ok: true, status: 200, json: async () => ({ config: null }) })
        const cfgOnNull = await store.loadCatalogConfigAsync()
        assert.deepEqual(cfgOnNull.patchTypes.length, DEFAULT_CATALOG_CONFIG.patchTypes.length)
      } finally {
        globalThis.fetch = origFetch
        globalThis.localStorage = origStorage
      }
    })
  })
})

// =============================================================================
// F11 — PII Removal, Lazy AdminPage, Retire cryptoStore.js (M3)
// =============================================================================
describe('F11: PII Removal, Lazy AdminPage, Retire cryptoStore.js (Tier 2 Boundaries)', () => {
  test('F11-B1: dist/assets/*.js contains zero SEED_ORDERS customer PII (emails, names, phones, order IDs)', async () => {
    await runBuildOnce()
    const { allJs } = await readBuiltBundle()
    for (const pii of [
      'mvance@ocalafire.gov',
      'ocalafire.gov',
      'nighthawkairsoft.com',
      'Capt. Marcus Vance',
      'Devon Kowalski',
      '352-555-0194',
      'P4E-1042',
      'P4E-1048',
      'SEED_ORDERS',
    ]) {
      assert.equal(allJs.includes(pii), false, `Built bundle leaked PII: ${pii}`)
    }
  })

  test('F11-B2: dist/ contains zero .env secrets or server-only env identifiers across all assets', async () => {
    await runBuildOnce()
    const { allJs, indexHtml } = await readBuiltBundle()
    const combined = `${indexHtml}\n${allJs}`
    for (const secretTerm of [
      'scrypt$',
      'scrypt:',
      'SUPABASE_SERVICE_ROLE_KEY',
      'ADMIN_SESSION_SECRET',
      'ADMIN_PASSWORD_HASH',
      'TURNSTILE_SECRET_KEY',
      'UPSTASH_REDIS_REST_TOKEN',
    ]) {
      assert.equal(combined.includes(secretTerm), false, `Built bundle exposed secret identifier: ${secretTerm}`)
    }
  })

  test('F11-B3: AdminPage isolated in lazy chunk via React.lazy + Suspense; zero admin UI in main entry chunk', async () => {
    const appSrc = await fs.promises.readFile(path.join(REPO_ROOT, 'src/App.jsx'), 'utf8')
    assert.match(appSrc, /lazy\s*\(\s*\(\)\s*=>\s*import\s*\(\s*['"]\.\/pages\/AdminPage(?:\.jsx?)?['"]\s*\)\s*\)/)
    assert.match(appSrc, /<Suspense\b/)

    await runBuildOnce()
    const { indexHtml, files } = await readBuiltBundle()
    const entryMatch = /src="\/assets\/([^"]+\.js)"/.exec(indexHtml)
    assert.ok(entryMatch)
    const entryFile = files.find((f) => f.name === entryMatch[1])
    assert.ok(entryFile)
    assert.equal(entryFile.code.includes('Admin Sign In'), false)
    assert.equal(entryFile.code.includes('Order Page Settings'), false)

    const adminChunk = files.find((f) => f.name !== entryFile.name && f.code.includes('Admin Sign In'))
    assert.ok(adminChunk, 'Expected separate lazy chunk for AdminPage')
  })

  test('F11-B4: cryptoStore.js retired, zero references in src/, and AdminPage purges all legacy localStorage keys', async () => {
    assert.equal(fs.existsSync(path.join(REPO_ROOT, 'src/utils/cryptoStore.js')), false)
    const srcFiles = await listSourceFiles(path.join(REPO_ROOT, 'src'), ['.js', '.jsx'])
    for (const file of srcFiles) {
      const content = await fs.promises.readFile(file, 'utf8')
      for (const term of ['cryptoStore', 'getEncryptedItem', 'setEncryptedItem']) {
        assert.equal(content.includes(term), false, `Legacy reference ${term} found in ${file}`)
      }
    }
    const adminSrc = await fs.promises.readFile(path.join(REPO_ROOT, 'src/pages/AdminPage.jsx'), 'utf8')
    for (const legacyKey of [
      'p4e-orders-enc-v2',
      'p4e-storage-salt-v1',
      'p4e-storage-seed-v1',
      'p4e-orders-v1',
    ]) {
      assert.ok(adminSrc.includes(legacyKey), `AdminPage.jsx must purge ${legacyKey}`)
    }
  })

  test('F11-B5: zero unsafe DOM sinks across src/, shared/, index.html, and public/', async () => {
    const scanFiles = [
      ...(await listSourceFiles(path.join(REPO_ROOT, 'src'), ['.js', '.jsx'])),
      ...(await listSourceFiles(path.join(REPO_ROOT, 'shared'), ['.js'])),
      ...(await listSourceFiles(path.join(REPO_ROOT, 'public'), ['.js', '.html'])),
      path.join(REPO_ROOT, 'index.html'),
    ].filter((f) => fs.existsSync(f))

    const sinkPatterns = [
      /dangerouslySetInnerHTML/,
      /\.innerHTML\b/,
      /\.outerHTML\b/,
      /\.insertAdjacentHTML\b/,
      /\bdocument\.write\s*\(/,
      /\beval\s*\(/,
      /\bnew\s+Function\s*\(/,
    ]
    for (const filePath of scanFiles) {
      const content = await fs.promises.readFile(filePath, 'utf8')
      for (const re of sinkPatterns) {
        assert.equal(re.test(content), false, `Unsafe sink ${re} found in ${filePath}`)
      }
    }
  })

  test('F11-B6: npm audit --json reports 0 vulnerabilities across all severities & AdminPage drops env setup banner', async () => {
    const { report } = await runNpmAuditJson()
    const vulns = report?.metadata?.vulnerabilities || {}
    for (const sev of ['info', 'low', 'moderate', 'high', 'critical', 'total']) {
      assert.equal(vulns[sev], 0, `Expected 0 ${sev} npm audit vulnerabilities, got ${vulns[sev]}`)
    }

    const adminSrc = await fs.promises.readFile(path.join(REPO_ROOT, 'src/pages/AdminPage.jsx'), 'utf8')
    for (const term of ['ADMIN_PASSWORD_HASH', 'ADMIN_SESSION_SECRET', 'SUPABASE_SERVICE_ROLE_KEY', 'hash-password.mjs']) {
      assert.equal(adminSrc.includes(term), false, `AdminPage.jsx must not expose ${term}`)
    }
  })
})

// =============================================================================
// F12 — Unified Cart/Pricing/Catalog/Admin UX & ScrollToTop (M3)
// =============================================================================
describe('F12: Unified Cart/Pricing/Catalog/Admin UX & ScrollToTop (Tier 2 Boundaries)', () => {
  test('F12-B1: ScrollToTop safely handles extreme invalid URL hashes without throwing', async () => {
    const appSrc = await fs.promises.readFile(path.join(REPO_ROOT, 'src/App.jsx'), 'utf8')
    const scrollMatch =
      /(?:function\s+ScrollToTop\s*\([^)]*\)|(?:const|let)\s+ScrollToTop\s*=\s*(?:\([^)]*\)|[A-Za-z0-9_]+)\s*=>)\s*\{[\s\S]*?\n\}/.exec(
        appSrc,
      )
    assert.ok(scrollMatch, 'Expected ScrollToTop in src/App.jsx')
    assert.equal(/document\.querySelector\s*\(\s*hash\s*\)/.test(scrollMatch[0]), false)
    assert.match(scrollMatch[0], /getElementById/)
    assert.match(scrollMatch[0], /try\s*\{/)

    await withViteSsr(async (vite) => {
      const { default: React } = await import('react')
      const { renderToStaticMarkup } = await import('react-dom/server')
      const { MemoryRouter } = await import('react-router-dom')
      const appMod = await vite.ssrLoadModule('/src/App.jsx')
      const Comp = appMod.ScrollToTop || appMod.AppShell
      if (Comp) {
        for (const badHash of ['/#/', '/#123', '/#a:b', '/#%ZZ', '/#%E0%A4%A', '/#[x=1]']) {
          const html = renderToStaticMarkup(
            React.createElement(MemoryRouter, { initialEntries: [badHash] }, React.createElement(Comp)),
          )
          assert.equal(typeof html, 'string')
        }
      }
    })
  })

  test('F12-B2: OrderPage SSR with empty [] and all-disabled catalog renders without TypeError', async () => {
    await withViteSsr(async (vite) => {
      const { default: React } = await import('react')
      const { renderToStaticMarkup } = await import('react-dom/server')
      const { MemoryRouter } = await import('react-router-dom')
      const { default: OrderPage } = await loadSsrModuleOrFail(vite, '/src/pages/OrderPage.jsx')

      const origFetch = globalThis.fetch
      const origStorage = globalThis.localStorage
      try {
        for (const cat of [
          { patchTypes: [], borders: [], backings: [], upgrades: [] },
          {
            patchTypes: makeTestCatalog().patchTypes.map((x) => ({ ...x, enabled: false })),
            borders: makeTestCatalog().borders.map((x) => ({ ...x, enabled: false })),
            backings: makeTestCatalog().backings.map((x) => ({ ...x, enabled: false })),
            upgrades: [],
          },
        ]) {
          globalThis.fetch = async () => ({ ok: true, json: async () => ({ config: cat }) })
          globalThis.localStorage = {
            getItem: (k) => (String(k).includes('catalog') ? JSON.stringify(cat) : null),
            setItem: () => {},
            removeItem: () => {},
          }
          const html = renderToStaticMarkup(
            React.createElement(
              MemoryRouter,
              { initialEntries: ['/order?patch=embroidered'] },
              React.createElement(OrderPage, { onAddToCart: () => {} }),
            ),
          )
          assert.equal(typeof html, 'string')
        }
      } finally {
        globalThis.fetch = origFetch
        globalThis.localStorage = origStorage
      }
    })
  })

  test('F12-B3: OrderPage reconciles disabled initial ?patch=pvc and disabled border/backing/upgrades on catalog load', async () => {
    const orderSrc = await fs.promises.readFile(path.join(REPO_ROOT, 'src/pages/OrderPage.jsx'), 'utf8')
    const effectBlocks = extractUseEffectBlocks(orderSrc)
    const hasCatalogReconcile = effectBlocks.some(
      (block) =>
        (/\bcatalog\b/.test(block) || /loadCatalogConfigAsync/.test(block)) &&
        (/(?:enabledCatalogTypes|enabledBorders|enabledBackings|enabledUpgrades)/.test(block) ||
          /\benabled\b/.test(block)),
    )
    assert.equal(hasCatalogReconcile, true, 'OrderPage must reconcile enabled items on async catalog load')

    await withViteSsr(async (vite) => {
      const { default: React } = await import('react')
      const { renderToStaticMarkup } = await import('react-dom/server')
      const { MemoryRouter } = await import('react-router-dom')
      const { default: OrderPage } = await loadSsrModuleOrFail(vite, '/src/pages/OrderPage.jsx')

      const origFetch = globalThis.fetch
      const origStorage = globalThis.localStorage
      const disabledPvc = makeTestCatalog({ disablePatchType: 'pvc' })
      try {
        globalThis.fetch = async () => ({ ok: true, json: async () => ({ config: disabledPvc }) })
        globalThis.localStorage = {
          getItem: (k) => (String(k).includes('catalog') ? JSON.stringify(disabledPvc) : null),
          setItem: () => {},
          removeItem: () => {},
        }
        const html = renderToStaticMarkup(
          React.createElement(
            MemoryRouter,
            { initialEntries: ['/order?patch=pvc'] },
            React.createElement(OrderPage, { onAddToCart: () => {} }),
          ),
        )
        assert.equal(html.includes('PVC Patches'), false, 'Disabled ?patch=pvc must fall back to first enabled type')
        assert.ok(html.includes('Embroidered Patches'))
      } finally {
        globalThis.fetch = origFetch
        globalThis.localStorage = origStorage
      }
    })
  })

  test('F12-B4: OrderPage, PricingPage, QuotePage, & CatalogPage share LEATHER_VARIANTS/PVC_3D/lookupUnitPrice & per-type minQty', async () => {
    const orderSrc = await fs.promises.readFile(path.join(REPO_ROOT, 'src/pages/OrderPage.jsx'), 'utf8')
    const pricingSrc = await fs.promises.readFile(path.join(REPO_ROOT, 'src/pages/PricingPage.jsx'), 'utf8')
    const quoteSrc = await fs.promises.readFile(path.join(REPO_ROOT, 'src/pages/QuotePage.jsx'), 'utf8')
    const catalogSrc = await fs.promises.readFile(path.join(REPO_ROOT, 'src/pages/CatalogPage.jsx'), 'utf8')

    assert.match(orderSrc, /LEATHER_VARIANTS/)
    assert.equal(/\*\s*1\.28\b/.test(orderSrc), false, 'OrderPage must not apply flat 1.28 multiplier')
    assert.equal(/min=\{10\}/.test(pricingSrc), false, 'PricingPage must derive minQty dynamically')
    assert.match(quoteSrc, /loadCatalogConfigAsync/)
    assert.match(quoteSrc, /minQty/)
    assert.equal(/fromPrice.*\*\s*3/.test(catalogSrc), false, 'CatalogPage must use lookupUnitPrice instead of *3')
  })

  test('F12-B5: CartDrawer clamps decrement via item.minQty and App.jsx recomputes unitPrice via shared pricing on qty change', async () => {
    const appSrc = await fs.promises.readFile(path.join(REPO_ROOT, 'src/App.jsx'), 'utf8')
    const drawerSrc = await fs.promises.readFile(path.join(REPO_ROOT, 'src/components/CartDrawer.jsx'), 'utf8')

    assert.match(appSrc, /lookupUnitPrice|calculateOrderPricing/)
    assert.equal(/\*\s*(?:p|item)\.unitPrice\b/.test(appSrc), false)
    assert.match(drawerSrc, /minQty/)
    assert.equal(/Math\.max\(\s*10\s*,/.test(drawerSrc), false)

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
            items: [
              { id: 'pvc-1', title: 'PVC Patch', specs: '3.00" PVC', patchType: 'pvc', qty: 50, minQty: 50, unitPrice: 3.83, totalPrice: 191.5 },
              { id: 'leather-1', title: 'Leather Patch', specs: '3.00" Leather', patchType: 'leather', qty: 25, minQty: 25, unitPrice: 5.5, totalPrice: 137.5 },
            ],
            onUpdateQty: () => {},
            onRemove: () => {},
          }),
        ),
      )
      assert.ok(html.includes('$191.50'))
      assert.ok(html.includes('$137.50'))
    })
  })

  test('F12-B6: AdminPage adminNotes save/debounce (>=600ms), pagination bounds (offset/total), and clean SSR', async () => {
    const adminSrc = await fs.promises.readFile(path.join(REPO_ROOT, 'src/pages/AdminPage.jsx'), 'utf8')
    assert.equal(/onChange=\{\([^)]*\)\s*=>\s*(?:handleNotesChange|updateOrderAsync)\s*\(/.test(adminSrc), false)
    const hasSaveBtn = /Save\s*(?:Notes)?/i.test(adminSrc)
    const timeoutMatches = [...adminSrc.matchAll(/setTimeout\s*\([\s\S]{0,300}?,\s*(\d+)\s*\)/g)]
    const hasDebounce = timeoutMatches.some((m) => Number(m[1]) >= 600 && !m[0].includes('setSavedBanner'))
    assert.ok(hasSaveBtn || hasDebounce)
    assert.match(adminSrc, /offset/)
    assert.match(adminSrc, /total/)
  })
})

// =============================================================================
// F13 — Database Schema Pin, Positive Price Checks & Dev Seed Split (M4)
// =============================================================================
describe('F13: Database Schema Pin, Positive Price Checks & Dev Seed Split (Tier 2 Boundaries)', () => {
  test('F13-B1: schema.sql public.set_updated_at() sets search_path = public, pg_temp and triggers bind cleanly', async () => {
    const schema = await fs.promises.readFile(path.join(REPO_ROOT, 'database_coding/schema.sql'), 'utf8')
    assert.match(schema, /create\s+or\s+replace\s+function\s+public\.set_updated_at\s*\(/i)
    assert.match(schema, /set\s+search_path\s*=\s*public\s*,\s*pg_temp/i)
    assert.match(schema, /create\s+trigger\s+trg_orders_updated_at[\s\S]*?execute\s+function\s+public\.set_updated_at\(\)/i)
    assert.match(schema, /create\s+trigger\s+trg_catalog_config_updated_at[\s\S]*?execute\s+function\s+public\.set_updated_at\(\)/i)
  })

  test('F13-B2: schema.sql enforces strict unit_price > 0 and total_price > 0 alongside size/qty bounds', async () => {
    const schema = await fs.promises.readFile(path.join(REPO_ROOT, 'database_coding/schema.sql'), 'utf8')
    assert.match(schema, /check\s*\(\s*unit_price\s*>\s*0\s*\)/i)
    assert.match(schema, /check\s*\(\s*total_price\s*>\s*0\s*\)/i)
    assert.equal(/unit_price\s*>=\s*0/i.test(schema), false, 'schema.sql must not allow unit_price = 0')
    assert.equal(/total_price\s*>=\s*0/i.test(schema), false, 'schema.sql must not allow total_price = 0')
    assert.match(schema, /check\s*\(\s*size\s*>\s*0\s+and\s+size\s*<=\s*24\s*\)/i)
    assert.match(schema, /check\s*\(\s*qty\s*>\s*0\s+and\s+qty\s*<=\s*1000000\s*\)/i)
  })

  test('F13-B3: schema.sql status check constraint matches VALID_ORDER_STATUSES 1:1', async () => {
    const schema = await fs.promises.readFile(path.join(REPO_ROOT, 'database_coding/schema.sql'), 'utf8')
    const { VALID_ORDER_STATUSES } = await dynamicImport('api/_lib/supabase.js')
    const statusMatch = /check\s*\(\s*status\s+in\s*\(([^)]+)\)\s*\)/i.exec(schema)
    assert.ok(statusMatch, 'Expected status check constraint in schema.sql')
    const sqlStatuses = [...statusMatch[1].matchAll(/'([^']+)'/g)].map((m) => m[1])
    assert.deepEqual(new Set(sqlStatuses), new Set(VALID_ORDER_STATUSES))
  })

  test('F13-B4: schema.sql enables RLS on all 3 tables with zero anon/authenticated policies on orders & newsletter_subscribers', async () => {
    const schema = await fs.promises.readFile(path.join(REPO_ROOT, 'database_coding/schema.sql'), 'utf8')
    for (const tbl of ['orders', 'catalog_config', 'newsletter_subscribers']) {
      assert.match(schema, new RegExp(`alter\\s+table\\s+public\\.${tbl}\\s+enable\\s+row\\s+level\\s+security`, 'i'))
    }
    const policyTargets = [...schema.matchAll(/create\s+policy\s+[\s\S]*?\bon\s+public\.([a-z0-9_]+)/gi)].map((m) => m[1])
    assert.deepEqual(policyTargets, ['catalog_config'])
    assert.equal(/on\s+public\.orders\b/i.test(schema.slice(schema.indexOf('create policy'))), false)
  })

  test('F13-B5: seed.sql contains zero sample orders/PII and catalog_config deep-equals DEFAULT_CATALOG_CONFIG', async () => {
    const seed = await fs.promises.readFile(path.join(REPO_ROOT, 'database_coding/seed.sql'), 'utf8')
    const { DEFAULT_CATALOG_CONFIG } = await dynamicImport('shared/pricing.js')
    assert.equal(/insert\s+into\s+public\.orders/i.test(seed), false)
    for (const pii of ['mvance@ocalafire.gov', 'ocalafire.gov', 'nighthawkairsoft.com']) {
      assert.equal(seed.includes(pii), false, `seed.sql leaked ${pii}`)
    }
    assert.deepEqual(extractBalancedJsonObject(seed, '{'), DEFAULT_CATALOG_CONFIG)
  })

  test('F13-B6: seed.dev.sql exists separately with synthetic @example.com emails and strictly positive prices', async () => {
    const devSeedPath = path.join(REPO_ROOT, 'database_coding/seed.dev.sql')
    assert.equal(fs.existsSync(devSeedPath), true, 'database_coding/seed.dev.sql must exist')
    const devSeed = await fs.promises.readFile(devSeedPath, 'utf8')
    assert.match(devSeed, /insert\s+into\s+public\.orders/i)

    const emails = devSeed.match(/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g) || []
    assert.ok(emails.length >= 1)
    for (const e of emails) {
      assert.ok(e.toLowerCase().endsWith('@example.com'), `Non-synthetic email in seed.dev.sql: ${e}`)
    }
    for (const forbidden of ['.gov', 'nighthawkairsoft.com']) {
      assert.equal(devSeed.toLowerCase().includes(forbidden), false)
    }
    assert.equal(/,\s*0(?:\.00)?\s*,\s*0(?:\.00)?\s*,/.test(devSeed), false, 'seed.dev.sql must not insert $0.00 prices')
  })
})

// =============================================================================
// F14 — CSP, Self-Hosted Fonts & COOP/CORP Headers (M4)
// =============================================================================
describe('F14: CSP, Self-Hosted Fonts & COOP/CORP Headers (Tier 2 Boundaries)', () => {
  test('F14-B1: vercel.json CSP tightens img-src to self data: blob: without https:/http:/* and enforces strict script/object/frame/base/form directives', async () => {
    const vercel = JSON.parse(await fs.promises.readFile(path.join(REPO_ROOT, 'vercel.json'), 'utf8'))
    const globalRule = vercel.headers.find((h) => h.source === '/(.*)')
    assert.ok(globalRule)
    const csp = globalRule.headers.find((h) => h.key.toLowerCase() === 'content-security-policy')?.value || ''
    const directives = Object.fromEntries(
      csp.split(';').map((d) => d.trim()).filter(Boolean).map((d) => {
        const [k, ...rest] = d.split(/\s+/)
        return [k.toLowerCase(), rest.join(' ')]
      }),
    )

    assert.ok(directives['img-src']?.includes("'self'") && directives['img-src']?.includes('data:') && directives['img-src']?.includes('blob:'))
    assert.equal(/(?:https:|http:|\*|unsafe-inline)/.test(directives['img-src'] || ''), false, `Unsafe img-src: ${directives['img-src']}`)
    assert.equal(directives['script-src'], "'self'")
    assert.equal(directives['object-src'], "'none'")
    assert.equal(directives['frame-ancestors'], "'none'")
    assert.equal(directives['base-uri'], "'self'")
    assert.equal(directives['form-action'], "'self'")
  })

  test('F14-B2: vercel.json emits COOP/CORP same-origin alongside HSTS, X-Frame-Options, nosniff, Referrer-Policy', async () => {
    const vercel = JSON.parse(await fs.promises.readFile(path.join(REPO_ROOT, 'vercel.json'), 'utf8'))
    const globalRule = vercel.headers.find((h) => h.source === '/(.*)')
    const hdrs = Object.fromEntries(globalRule.headers.map((h) => [h.key.toLowerCase(), h.value]))
    assert.equal(hdrs['cross-origin-opener-policy'], 'same-origin')
    assert.equal(hdrs['cross-origin-resource-policy'], 'same-origin')
    assert.equal(hdrs['x-frame-options'], 'DENY')
    assert.equal(hdrs['x-content-type-options'], 'nosniff')
    assert.equal(hdrs['referrer-policy'], 'strict-origin-when-cross-origin')
    assert.match(hdrs['strict-transport-security'] || '', /max-age=63072000;\s*includeSubDomains;\s*preload/i)
  })

  test('F14-B3: vercel.json /admin & /admin/(.*) enforce no-store & noindex and style-src/font-src drop external Google Fonts', async () => {
    const vercel = JSON.parse(await fs.promises.readFile(path.join(REPO_ROOT, 'vercel.json'), 'utf8'))
    for (const src of ['/admin', '/admin/(.*)']) {
      const rule = vercel.headers.find((h) => h.source === src)
      assert.ok(rule, `Missing rule for ${src}`)
      const hdrs = Object.fromEntries(rule.headers.map((h) => [h.key.toLowerCase(), h.value]))
      assert.match(hdrs['cache-control'] || '', /no-store/i)
      assert.match(hdrs['x-robots-tag'] || '', /noindex/i)
    }
    const globalRule = vercel.headers.find((h) => h.source === '/(.*)')
    const csp = globalRule.headers.find((h) => h.key.toLowerCase() === 'content-security-policy')?.value || ''
    assert.equal(csp.includes('fonts.googleapis.com'), false)
    assert.equal(csp.includes('fonts.gstatic.com'), false)
  })

  test('F14-B4: index.html and dist/index.html drop Google Fonts CDN links and contain zero inline scripts', async () => {
    const indexHtml = await fs.promises.readFile(path.join(REPO_ROOT, 'index.html'), 'utf8')
    assert.equal(indexHtml.includes('fonts.googleapis.com'), false)
    assert.equal(indexHtml.includes('fonts.gstatic.com'), false)

    await runBuildOnce()
    const { indexHtml: builtHtml } = await readBuiltBundle()
    assert.equal(builtHtml.includes('fonts.googleapis.com'), false)
    assert.equal(builtHtml.includes('fonts.gstatic.com'), false)
    for (const m of builtHtml.matchAll(/<script\b([^>]*)>/gi)) {
      assert.match(m[1], /\bsrc\s*=/i, `Unexpected inline script tag in dist/index.html: ${m[0]}`)
    }
  })

  test('F14-B5: self-hosted font files for all 4 families exist in public/fonts/, src/index.css, & dist/fonts/', async () => {
    const publicFontsDir = path.join(REPO_ROOT, 'public/fonts')
    assert.equal(fs.existsSync(publicFontsDir), true, 'public/fonts directory must exist')
    const indexCss = await fs.promises.readFile(path.join(REPO_ROOT, 'src/index.css'), 'utf8')
    for (const family of ['Black Ops One', 'Chakra Petch', 'Kaushan Script', 'Roboto Condensed']) {
      assert.ok(indexCss.includes(family), `Missing @font-face for ${family} in src/index.css`)
    }
    const refs = [...indexCss.matchAll(/url\(\s*['"]?(\/fonts\/[^'")\s]+)['"]?\s*\)/g)].map((m) => m[1])
    assert.ok(refs.length >= 4, 'Expected at least 4 self-hosted /fonts/* @font-face URLs in src/index.css')

    await runBuildOnce()
    for (const ref of refs) {
      const rel = ref.replace(/^\/+/, '')
      const pubFile = path.join(REPO_ROOT, 'public', rel)
      const distFile = path.join(REPO_ROOT, 'dist', rel)
      assert.equal(fs.existsSync(pubFile), true, `Missing public font file ${pubFile}`)
      assert.equal(fs.existsSync(distFile), true, `Missing built font file ${distFile}`)
      assert.ok(fs.statSync(distFile).size > 0, `Built font file is empty: ${distFile}`)
    }
  })

  test('F14-B6: vercel.json frame-src restricts to YouTube only and rewrites exclude /api/', async () => {
    const vercel = JSON.parse(await fs.promises.readFile(path.join(REPO_ROOT, 'vercel.json'), 'utf8'))
    const globalRule = vercel.headers.find((h) => h.source === '/(.*)')
    const csp = globalRule.headers.find((h) => h.key.toLowerCase() === 'content-security-policy')?.value || ''
    const frameSrcMatch = /frame-src\s+([^;]+)/i.exec(csp)
    assert.ok(frameSrcMatch, 'Expected frame-src in CSP')
    assert.equal(/\*/.test(frameSrcMatch[1]), false)
    assert.match(frameSrcMatch[1], /youtube/)

    const spaRewrite = vercel.rewrites.find((r) => r.destination === '/index.html')
    assert.ok(spaRewrite)
    assert.ok(spaRewrite.source.includes('api/'), 'SPA rewrite must exclude /api/')
  })
})

// =============================================================================
// F15 — Vite Dev Parity, Env Precedence & Static File Blocking (M4)
// =============================================================================
describe('F15: Vite Dev Parity, Env Precedence & Static File Blocking (Tier 2 Boundaries)', () => {
  test('F15-B1: Vite dev normalizes trailing slashes & query strings on /api/* without serving SPA HTML', async () => {
    const server = await startViteServer({
      mode: 'dev',
      env: {
        SUPABASE_URL: '',
        SUPABASE_SERVICE_ROLE_KEY: '',
        ADMIN_EMAIL: 'em2-f15-b1@example.com',
        ADMIN_PASSWORD_HASH: makeScryptHash(TEST_ADMIN_PASSWORD),
        ADMIN_SESSION_SECRET: TEST_SECRET,
      },
    })
    try {
      for (const p of ['/api/catalog/', '/api/catalog/?test=1']) {
        const res = await fetch(`${server.baseUrl}${p}`, { headers: { connection: 'close' }, signal: AbortSignal.timeout(5000) })
        await res.arrayBuffer()
        assert.equal(res.status, 503)
        assert.match(res.headers.get('content-type') || '', /application\/json/i)
      }

      const sess = await fetch(`${server.baseUrl}/api/admin/session/`, { headers: { connection: 'close' }, signal: AbortSignal.timeout(5000) })
      await sess.arrayBuffer()
      assert.equal(sess.status, 401)
      assert.match(sess.headers.get('content-type') || '', /application\/json/i)

      const ord = await fetch(`${server.baseUrl}/api/orders/`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', origin: server.baseUrl, connection: 'close' },
        body: JSON.stringify({}),
        signal: AbortSignal.timeout(5000),
      })
      await ord.arrayBuffer()
      assert.ok([400, 503].includes(ord.status))
      assert.match(ord.headers.get('content-type') || '', /application\/json/i)
    } finally {
      await server.close()
    }
  })

  test('F15-B2: Vite dev returns 404 application/json for unknown & nested /api/* paths across methods', async () => {
    const server = await startViteServer({ mode: 'dev' })
    try {
      for (const [method, p] of [
        ['GET', '/api/'],
        ['GET', '/api/nonexistent'],
        ['POST', '/api/nonexistent'],
        ['GET', '/api/admin/unknown'],
        ['GET', '/api/orders/extra'],
        ['DELETE', '/api/nope'],
      ]) {
        const res = await fetch(`${server.baseUrl}${p}`, {
          method,
          headers: { connection: 'close' },
          signal: AbortSignal.timeout(5000),
        })
        const text = await res.text()
        assert.equal(res.status, 404, `Expected 404 on ${method} ${p}`)
        assert.match(res.headers.get('content-type') || '', /application\/json/i)
        const json = JSON.parse(text)
        assert.ok(typeof json.error === 'string' && json.error.length > 0)
      }
    } finally {
      await server.close()
    }
  })

  test('F15-B3: Vite dev blocks static HTTP & traversal access to /api/*, /database_coding/*, /scripts/*, /vercel.json, /.env', async () => {
    const server = await startViteServer({ mode: 'dev' })
    try {
      for (const p of [
        '/api/_lib/auth.js',
        '/api/_lib/supabase.js',
        '/api/orders.js',
        '/database_coding/schema.sql',
        '/database_coding/seed.sql',
        '/database_coding/seed.dev.sql',
        '/scripts/hash-password.mjs',
        '/scripts/hash-password.mjs?import',
        '/vercel.json',
        '/.env',
        '/api/../database_coding/seed.sql',
      ]) {
        const res = await fetch(`${server.baseUrl}${p}`, { headers: { connection: 'close' }, signal: AbortSignal.timeout(5000) })
        const body = await res.text()
        assert.ok([403, 404].includes(res.status), `Expected 403/404 for ${p}, got ${res.status}`)
        assert.equal(body.includes('ADMIN_SESSION_SECRET'), false)
        assert.equal(body.includes('create table'), false)
      }
    } finally {
      await server.close()
    }
  })

  test('F15-B4: Vite dev preserves shell ADMIN_EMAIL & SUPABASE_URL overrides across consecutive /api/* requests', async () => {
    const overrideEmail = 'em2-f15-b4@example.com'
    const server = await startViteServer({
      mode: 'dev',
      env: {
        ADMIN_EMAIL: overrideEmail,
        ADMIN_PASSWORD_HASH: makeScryptHash(TEST_ADMIN_PASSWORD),
        ADMIN_SESSION_SECRET: TEST_SECRET,
        SUPABASE_URL: '',
        SUPABASE_SERVICE_ROLE_KEY: '',
        TURNSTILE_SECRET_KEY: '',
      },
    })
    try {
      // First API call (could trigger per-request env reload if buggy)
      const catRes = await fetch(`${server.baseUrl}/api/catalog`, { headers: { connection: 'close' }, signal: AbortSignal.timeout(5000) })
      await catRes.arrayBuffer()
      assert.equal(catRes.status, 503, 'Blank SUPABASE_URL shell override must not be overwritten by .env')

      // Second API call
      const loginRes = await fetch(`${server.baseUrl}/api/admin/login`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', origin: server.baseUrl, connection: 'close' },
        body: JSON.stringify({ email: overrideEmail, password: TEST_ADMIN_PASSWORD }),
        signal: AbortSignal.timeout(5000),
      })
      const loginText = await loginRes.text()
      assert.equal(loginRes.status, 200, `Login failed after previous API request: ${loginText}`)

      const cookies = parseSetCookies(loginRes.headers)
      const cookieHdr = `${cookies[0].name}=${encodeURIComponent(cookies[0].value)}`
      const sessRes = await fetch(`${server.baseUrl}/api/admin/session`, {
        headers: { cookie: cookieHdr, connection: 'close' },
        signal: AbortSignal.timeout(5000),
      })
      assert.equal(sessRes.status, 200)
      const sessJson = await sessRes.json()
      assert.equal(sessJson.email, overrideEmail)
    } finally {
      await server.close()
    }
  })

  test('F15-B5: Vite dev emits baseline security headers on /, /order, and /contact HTML responses', async () => {
    const server = await startViteServer({ mode: 'dev' })
    try {
      for (const p of ['/', '/order', '/contact']) {
        const res = await fetch(`${server.baseUrl}${p}`, { headers: { connection: 'close' }, signal: AbortSignal.timeout(5000) })
        await res.arrayBuffer()
        assert.equal(res.status, 200)
        assert.equal(res.headers.get('x-frame-options'), 'DENY')
        assert.equal(res.headers.get('x-content-type-options'), 'nosniff')
        assert.equal(res.headers.get('cross-origin-opener-policy'), 'same-origin')
        assert.equal(res.headers.get('cross-origin-resource-policy'), 'same-origin')
        assert.ok(res.headers.get('referrer-policy'))
      }
    } finally {
      await server.close()
    }
  })

  test('F15-B6: Vite dev emits Cache-Control no-store, X-Robots-Tag noindex, and security headers on /admin routes', async () => {
    const server = await startViteServer({ mode: 'dev' })
    try {
      for (const p of ['/admin', '/admin/', '/admin/login', '/admin/orders']) {
        const res = await fetch(`${server.baseUrl}${p}`, { headers: { connection: 'close' }, signal: AbortSignal.timeout(5000) })
        await res.arrayBuffer()
        assert.match(res.headers.get('cache-control') || '', /no-store/i)
        assert.match(res.headers.get('x-robots-tag') || '', /noindex/i)
        assert.equal(res.headers.get('x-frame-options'), 'DENY')
        assert.equal(res.headers.get('x-content-type-options'), 'nosniff')
      }
    } finally {
      await server.close()
    }
  })
})

// =============================================================================
// F16 — Dedicated Legal/Contact Routes & Explicit NotFoundPage (M4)
// =============================================================================
describe('F16: Dedicated Legal/Contact Routes & Explicit NotFoundPage (Tier 2 Boundaries)', () => {
  test('F16-B1: dedicated /contact, /policies/privacy-policy, /policies/terms-and-conditions, & /payment-form render distinct pages', async () => {
    assert.equal(fs.existsSync(path.join(REPO_ROOT, 'src/pages/ContactPage.jsx')), true, 'Missing src/pages/ContactPage.jsx')
    assert.equal(fs.existsSync(path.join(REPO_ROOT, 'src/pages/PolicyPage.jsx')), true, 'Missing src/pages/PolicyPage.jsx')

    const appSrc = await fs.promises.readFile(path.join(REPO_ROOT, 'src/App.jsx'), 'utf8')
    const segments = getRouteSegments(appSrc)
    const paymentSeg = segments.find((s) => /path\s*=\s*(?:\{\s*)?["']\/payment-form["']/.test(s))
    assert.ok(paymentSeg && !/\bNotFoundPage\b/.test(paymentSeg))

    await withViteSsr(async (vite) => {
      const { default: React } = await import('react')
      const { renderToStaticMarkup } = await import('react-dom/server')
      const { MemoryRouter, Route, Routes } = await import('react-router-dom')
      const { default: ContactPage } = await vite.ssrLoadModule('/src/pages/ContactPage.jsx')
      const { default: PolicyPage } = await vite.ssrLoadModule('/src/pages/PolicyPage.jsx')

      const contactHtml = renderToStaticMarkup(
        React.createElement(MemoryRouter, { initialEntries: ['/contact'] }, React.createElement(ContactPage)),
      )
      assert.ok(contactHtml.includes('<form'))
      assert.ok(contactHtml.includes('sales@patch4ever.com'))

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
      assert.notEqual(privacyHtml, termsHtml)
    })
  })

  test('F16-B2: unknown, nested, & fake-admin paths hit wildcard NotFoundPage (never CatalogPage)', async () => {
    assert.equal(fs.existsSync(path.join(REPO_ROOT, 'src/pages/NotFoundPage.jsx')), true, 'Missing src/pages/NotFoundPage.jsx')
    const appSrc = await fs.promises.readFile(path.join(REPO_ROOT, 'src/App.jsx'), 'utf8')
    const wildcardSeg = getRouteSegments(appSrc).find((s) => /path\s*=\s*(?:\{\s*)?["']\*["']/.test(s))
    assert.ok(wildcardSeg)
    assert.equal(/\bCatalogPage\b/.test(wildcardSeg), false)
    assert.match(wildcardSeg, /\bNotFoundPage\b/)

    await withViteSsr(async (vite) => {
      const { default: React } = await import('react')
      const { renderToStaticMarkup } = await import('react-dom/server')
      const { MemoryRouter } = await import('react-router-dom')
      const { default: NotFoundPage } = await vite.ssrLoadModule('/src/pages/NotFoundPage.jsx')

      for (const badPath of ['/nonexistent-test-path', '/deep/nested/unknown/path', '/admin-portal-fake']) {
        const html = renderToStaticMarkup(
          React.createElement(MemoryRouter, { initialEntries: [badPath] }, React.createElement(NotFoundPage)),
        )
        assert.match(html, /404|Not Found/i)
        assert.match(html, /href=["']\//)
      }
    })
  })

  test('F16-B3: all 6 patch-type routes plus /rush-patches, /options, & /hat-patches explicitly registered and render cleanly', async () => {
    const appSrc = await fs.promises.readFile(path.join(REPO_ROOT, 'src/App.jsx'), 'utf8')
    const required = [
      '/embroidered-patches',
      '/woven-patches',
      '/pvc-patches',
      '/printed-patches',
      '/name-patches',
      '/leather-patches',
      '/rush-patches',
      '/options',
      '/hat-patches',
    ]
    for (const r of required) {
      assert.ok(
        appSrc.includes(`"${r}"`) || appSrc.includes(`'${r}'`) || appSrc.includes('PATCH_TYPES'),
        `Missing explicit registration for ${r} in src/App.jsx`,
      )
    }

    await withViteSsr(async (vite) => {
      const { default: React } = await import('react')
      const { renderToStaticMarkup } = await import('react-dom/server')
      const { MemoryRouter } = await import('react-router-dom')
      const { default: CatalogPage } = await vite.ssrLoadModule('/src/pages/CatalogPage.jsx')

      for (const [route, expectedHeading] of [
        ['/embroidered-patches', /Embroidered/i],
        ['/pvc-patches', /PVC/i],
        ['/leather-patches', /Leather/i],
        ['/rush-patches', /Rush/i],
        ['/options', /Options|Backings/i],
        ['/hat-patches', /Hat/i],
      ]) {
        const html = renderToStaticMarkup(
          React.createElement(MemoryRouter, { initialEntries: [route] }, React.createElement(CatalogPage, { onAddToCart: () => {} })),
        )
        assert.match(html, expectedHeading)
      }
    })
  })

  test('F16-B4: all 20 ALL_PATCH_STYLES_ALPHA style routes resolve in App.jsx and render cleanly', async () => {
    const appSrc = await fs.promises.readFile(path.join(REPO_ROOT, 'src/App.jsx'), 'utf8')
    const siteDataSrc = await fs.promises.readFile(path.join(REPO_ROOT, 'src/data/siteData.js'), 'utf8')
    const styleHrefs = [...new Set([...siteDataSrc.matchAll(/href:\s*'(\/[^']+-patches)'/g)].map((m) => m[1]))].filter(
      (h) => !['/embroidered-patches', '/woven-patches', '/pvc-patches', '/printed-patches', '/name-patches', '/leather-patches'].includes(h),
    )
    assert.ok(styleHrefs.length >= 20, `Expected >= 20 style routes, found ${styleHrefs.length}`)

    const usesDynamicArray = appSrc.includes('ALL_PATCH_STYLES_ALPHA') || appSrc.includes('STYLE_CATEGORIES')
    for (const href of styleHrefs) {
      assert.ok(
        usesDynamicArray || appSrc.includes(`"${href}"`) || appSrc.includes(`'${href}'`),
        `Style route ${href} not registered in src/App.jsx`,
      )
    }

    await withViteSsr(async (vite) => {
      const { default: React } = await import('react')
      const { renderToStaticMarkup } = await import('react-dom/server')
      const { MemoryRouter } = await import('react-router-dom')
      const { default: CatalogPage } = await vite.ssrLoadModule('/src/pages/CatalogPage.jsx')

      for (const route of ['/airsoft-patches', '/velcro-patches']) {
        const html = renderToStaticMarkup(
          React.createElement(MemoryRouter, { initialEntries: [route] }, React.createElement(CatalogPage, { onAddToCart: () => {} })),
        )
        assert.ok(html.length > 100)
      }
    })
  })

  test('F16-B5: blog index /blog/, all 3 BLOG_POSTS slugs, and unknown /blog/nonexistent-slug render without crashing', async () => {
    const appSrc = await fs.promises.readFile(path.join(REPO_ROOT, 'src/App.jsx'), 'utf8')
    assert.match(appSrc, /\/blog\//)
    assert.match(appSrc, /\/blog\/:slug/)

    await withViteSsr(async (vite) => {
      const { default: React } = await import('react')
      const { renderToStaticMarkup } = await import('react-dom/server')
      const { MemoryRouter } = await import('react-router-dom')
      const { default: CatalogPage } = await vite.ssrLoadModule('/src/pages/CatalogPage.jsx')
      const { BLOG_POSTS } = await vite.ssrLoadModule('/src/data/siteData.js')

      const indexHtml = renderToStaticMarkup(
        React.createElement(MemoryRouter, { initialEntries: ['/blog/'] }, React.createElement(CatalogPage, { onAddToCart: () => {} })),
      )
      assert.ok(indexHtml.includes(BLOG_POSTS[0].title))

      for (const post of BLOG_POSTS) {
        const postHtml = renderToStaticMarkup(
          React.createElement(MemoryRouter, { initialEntries: [post.href] }, React.createElement(CatalogPage, { onAddToCart: () => {} })),
        )
        assert.ok(postHtml.includes(post.title))
      }

      const missingHtml = renderToStaticMarkup(
        React.createElement(
          MemoryRouter,
          { initialEntries: ['/blog/nonexistent-slug'] },
          React.createElement(CatalogPage, { onAddToCart: () => {} }),
        ),
      )
      assert.equal(typeof missingHtml, 'string')
    })
  })

  test('F16-B6: Footer legal links and all internal nav/CTA paths resolve to App.jsx routes', async () => {
    const appSrc = await fs.promises.readFile(path.join(REPO_ROOT, 'src/App.jsx'), 'utf8')
    const siteDataSrc = await fs.promises.readFile(path.join(REPO_ROOT, 'src/data/siteData.js'), 'utf8')
    const headerSrc = await fs.promises.readFile(path.join(REPO_ROOT, 'src/components/Header.jsx'), 'utf8')
    const footerSrc = await fs.promises.readFile(path.join(REPO_ROOT, 'src/components/Footer.jsx'), 'utf8')
    const homeSrc = await fs.promises.readFile(path.join(REPO_ROOT, 'src/pages/HomePage.jsx'), 'utf8')
    const pillSrc = await fs.promises.readFile(path.join(REPO_ROOT, 'src/components/SplitPillCTA.jsx'), 'utf8')

    await withViteSsr(async (vite) => {
      const { default: React } = await import('react')
      const { renderToStaticMarkup } = await import('react-dom/server')
      const { MemoryRouter } = await import('react-router-dom')
      const { default: Footer } = await vite.ssrLoadModule('/src/components/Footer.jsx')

      const footerHtml = renderToStaticMarkup(React.createElement(MemoryRouter, null, React.createElement(Footer)))
      assert.ok(footerHtml.includes('/policies/privacy-policy'))
      assert.ok(footerHtml.includes('/policies/terms-and-conditions'))
    })

    const linkSet = new Set()
    for (const src of [siteDataSrc, headerSrc, footerSrc, homeSrc, pillSrc]) {
      for (const m of src.matchAll(/(?:to|href)\s*[:=]\s*(?:\{\s*)?['"](\/[^'"#?]*)['"]/g)) {
        linkSet.add(m[1])
      }
    }
    const routeSet = new Set()
    for (const m of appSrc.matchAll(/path\s*=\s*(?:\{\s*)?["']([^"']+)["']/g)) {
      routeSet.add(m[1])
    }
    if (appSrc.includes('PATCH_TYPES') || appSrc.includes('ALL_PATCH_STYLES_ALPHA') || appSrc.includes('STYLE_CATEGORIES')) {
      for (const m of siteDataSrc.matchAll(/href:\s*'(\/[^']+-patches)'/g)) {
        routeSet.add(m[1])
      }
    }
    for (const link of linkSet) {
      if (link.startsWith('/blog/') && link !== '/blog/' && routeSet.has('/blog/:slug')) continue
      const ok =
        routeSet.has(link) ||
        (link.endsWith('/') && link.length > 1 && routeSet.has(link.slice(0, -1))) ||
        routeSet.has(`${link}/`)
      assert.ok(ok, `Dead internal link "${link}" has no matching route in src/App.jsx`)
    }
  })
})
