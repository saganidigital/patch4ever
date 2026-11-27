import { describe, it } from 'node:test'
import assert from 'node:assert/strict'

import {
  EMBROIDERED_QTY_TIERS,
  EMBROIDERED_SIZES,
  EMBROIDERED_MINIMUM_ROWS,
  EMBROIDERED_COVERAGE_TABLES,
  WOVEN_ROWS,
  PVC_QTY_TIERS,
  PVC_SIZES,
  PVC_2D_ROWS,
  PVC_3D_ROWS,
  PRINTED_ROWS,
  NAME_QTY_TIERS,
  NAME_SIZES,
  NAME_ROWS,
  LEATHER_QTY_TIERS,
  LEATHER_SIZES,
  LEATHER_FAUX_ENGRAVED_ROWS,
  LEATHER_VARIANTS,
  PATCH_PRICING_META,
  DEFAULT_CATALOG_CONFIG,
  ALLOWED_SHAPES,
  canonicalizeCoverage,
  canonicalizePvcStyle,
  canonicalizeLeatherVariant,
  lookupUnitPrice,
  calculateOrderPricing,
} from '../../shared/pricing.js'

import {
  MAX_EMAIL_LENGTH,
  EMAIL_RE,
  isValidEmail,
  CATALOG_ID_RE,
  validateCatalogConfig,
  ALLOWED_ARTWORK_EXTENSIONS,
  MAX_ARTWORK_BYTES,
  validateArtworkMagicBytes,
} from '../../shared/validation.js'

function cloneCatalog() {
  return structuredClone(DEFAULT_CATALOG_CONFIG)
}

function asciiBytes(str, extra = []) {
  const out = new Uint8Array(str.length + extra.length)
  for (let i = 0; i < str.length; i++) {
    out[i] = str.charCodeAt(i) & 0xff
  }
  for (let j = 0; j < extra.length; j++) {
    out[str.length + j] = extra[j]
  }
  return out
}

describe('shared/pricing.js — tables & constants', () => {
  it('exports all pricing tables, meta, and catalog defaults with expected dimensions', () => {
    assert.equal(EMBROIDERED_QTY_TIERS.length, 9)
    assert.equal(EMBROIDERED_SIZES.length, 13)
    assert.equal(Object.keys(EMBROIDERED_MINIMUM_ROWS).length, 13)
    assert.equal(Object.keys(EMBROIDERED_COVERAGE_TABLES).length, 3)
    assert.equal(Object.keys(WOVEN_ROWS).length, 13)
    assert.equal(PVC_QTY_TIERS.length, 7)
    assert.equal(PVC_SIZES.length, 7)
    assert.equal(Object.keys(PVC_2D_ROWS).length, 7)
    assert.equal(Object.keys(PVC_3D_ROWS).length, 7)
    assert.equal(Object.keys(PRINTED_ROWS).length, 13)
    assert.equal(NAME_QTY_TIERS.length, 3)
    assert.equal(NAME_SIZES.length, 7)
    assert.equal(Object.keys(NAME_ROWS).length, 7)
    assert.equal(LEATHER_QTY_TIERS.length, 6)
    assert.equal(LEATHER_SIZES.length, 7)
    assert.equal(Object.keys(LEATHER_FAUX_ENGRAVED_ROWS).length, 7)
    assert.equal(Object.keys(LEATHER_VARIANTS).length, 8)
    assert.equal(Object.keys(PATCH_PRICING_META).length, 6)
    assert.equal(ALLOWED_SHAPES.length, 6)
    assert.equal(DEFAULT_CATALOG_CONFIG.patchTypes.length, 6)
    assert.equal(DEFAULT_CATALOG_CONFIG.borders.length, 2)
    assert.equal(DEFAULT_CATALOG_CONFIG.backings.length, 10)
    assert.equal(DEFAULT_CATALOG_CONFIG.upgrades.length, 5)
  })
})

describe('shared/pricing.js — lookupUnitPrice', () => {
  it('looks up embroidered minimum, moderate, and full coverage prices accurately', () => {
    assert.equal(lookupUnitPrice({ patchType: 'embroidered', coverage: 'minimum', sizeInches: 3, qty: 100 }), 1.99)
    assert.equal(lookupUnitPrice({ patchType: 'embroidered', coverage: 'moderate', sizeInches: 3, qty: 300 }), 1.36)
    assert.equal(lookupUnitPrice({ patchType: 'embroidered', coverage: 'full', sizeInches: 3.5, qty: 200 }), 2.05)
    assert.equal(lookupUnitPrice({ patchType: 'embroidered', coverage: '75%', sizeInches: 3, qty: 300 }), 1.36)
    assert.equal(lookupUnitPrice({ patchType: 'embroidered', coverage: '100% Full Embroidery', sizeInches: 3.5, qty: 200 }), 2.05)
  })

  it('looks up woven, printed, and name prices accurately', () => {
    assert.equal(lookupUnitPrice({ patchType: 'woven', sizeInches: 3, qty: 500 }), 1.44)
    assert.equal(lookupUnitPrice({ patchType: 'woven', sizeInches: 7, qty: 10 }), 54.19)
    assert.equal(lookupUnitPrice({ patchType: 'printed', sizeInches: 3.5, qty: 100 }), 3.80)
    assert.equal(lookupUnitPrice({ patchType: 'name', sizeInches: 2.75, qty: 50 }), 2.69)
  })

  it('looks up PVC 2D and 3D prices accurately', () => {
    assert.equal(lookupUnitPrice({ patchType: 'pvc', pvcStyle: '2D', sizeInches: 3, qty: 250 }), 2.51)
    assert.equal(lookupUnitPrice({ patchType: 'pvc', pvcStyle: '2D', sizeInches: 4, qty: 50 }), 7.66)
    assert.equal(lookupUnitPrice({ patchType: 'pvc', pvcStyle: '3D', sizeInches: 3, qty: 250 }), 2.96)
    assert.equal(lookupUnitPrice({ patchType: 'pvc', coverage: '3D Molded PVC', sizeInches: 3, qty: 250 }), 2.96)
  })

  it('looks up all 8 leather variants with exact table multipliers', () => {
    const base = 3.85 // 3.00" @ qty 100
    const expected = [
      ['faux-engraved', 1.0, 3.85],
      ['faux-uv', 1.15, Number((base * 1.15).toFixed(2))],
      ['faux-debossed', 1.1, Number((base * 1.1).toFixed(2))],
      ['faux-colorfill', 1.22, Number((base * 1.22).toFixed(2))],
      ['genuine-engraved', 1.28, Number((base * 1.28).toFixed(2))],
      ['genuine-uv', 1.38, Number((base * 1.38).toFixed(2))],
      ['genuine-debossed', 1.32, 5.08], // specifically fixes OrderPage's broken 1.28 (4.93)
      ['genuine-colorfill', 1.45, Number((base * 1.45).toFixed(2))],
    ]
    for (const [variant, , price] of expected) {
      assert.equal(
        lookupUnitPrice({ patchType: 'leather', leatherVariant: variant, sizeInches: 3, qty: 100 }),
        price,
        `mismatch for ${variant}`,
      )
    }
    assert.equal(
      lookupUnitPrice({ patchType: 'leather', coverage: 'Genuine Leather · Debossed', sizeInches: 3, qty: 100 }),
      5.08,
    )
  })

  it('rounds intermediate sizes up to next bracket and clamps above/below table range', () => {
    // 2.75 -> 3.00
    assert.equal(lookupUnitPrice({ patchType: 'embroidered', coverage: 'minimum', sizeInches: 2.75, qty: 100 }), 1.99)
    // Below minimum size clamps up to 2.00 for name
    assert.equal(lookupUnitPrice({ patchType: 'name', sizeInches: 1.0, qty: 10 }), 8.14)
    // Above maximum size clamps down to 7.00 for embroidered, 4.00 for pvc/leather
    assert.equal(lookupUnitPrice({ patchType: 'embroidered', coverage: 'minimum', sizeInches: 12.0, qty: 10 }), 38.97)
    assert.equal(lookupUnitPrice({ patchType: 'pvc', pvcStyle: '2D', sizeInches: 12.0, qty: 50 }), 7.66)
    assert.equal(lookupUnitPrice({ patchType: 'leather', leatherVariant: 'faux-engraved', sizeInches: 12.0, qty: 25 }), 8.0)
  })

  it('defaults null/empty/boolean/array sizeInches and qty to 3" and 100 and never throws on null-prototype objects', () => {
    const nullProto = JSON.parse('{"toString":null,"valueOf":null}')
    assert.equal(lookupUnitPrice({ patchType: 'embroidered', sizeInches: null, qty: null }), 1.99)
    assert.equal(lookupUnitPrice({ patchType: 'embroidered', sizeInches: '', qty: false }), 1.99)
    assert.equal(lookupUnitPrice({ patchType: 'embroidered', sizeInches: [], qty: nullProto }), 1.99)
    assert.equal(
      lookupUnitPrice({ patchType: 'pvc', pvcStyle: nullProto, coverage: [], sizeInches: null, qty: null }),
      3.83,
    )
    assert.equal(
      lookupUnitPrice({ patchType: 'leather', leatherVariant: nullProto, coverage: [], sizeInches: null, qty: null }),
      3.85,
    )
  })
})

describe('shared/pricing.js — canonicalizers', () => {
  it('canonicalizeCoverage normalizes all valid coverage formats and rejects invalid values', () => {
    for (const v of ['minimum', 'MIN', '50%', '50', '50% Minimum', '50% Minimum Embroidery']) {
      assert.equal(canonicalizeCoverage(v), 'minimum')
    }
    for (const v of ['moderate', 'mod', '75%', '75', '75% Moderate', '75% Moderate Embroidery']) {
      assert.equal(canonicalizeCoverage(v), 'moderate')
    }
    for (const v of ['full', '100%', '100', '100% Full', '100% Full Embroidery']) {
      assert.equal(canonicalizeCoverage(v), 'full')
    }
    for (const v of ['', '   ', '25%', 'invalid', null, undefined, 100]) {
      assert.equal(canonicalizeCoverage(v), null)
    }
  })

  it('canonicalizePvcStyle normalizes 2D and 3D PVC formats and rejects invalid values', () => {
    for (const v of ['2D', '2d', '2D Relief', '2D Molded PVC', '2D PVC']) {
      assert.equal(canonicalizePvcStyle(v), '2D')
    }
    for (const v of ['3D', '3d', '3D Relief', '3D Molded PVC', '3D PVC']) {
      assert.equal(canonicalizePvcStyle(v), '3D')
    }
    for (const v of ['', '4D', 'minimum', null, undefined, 3]) {
      assert.equal(canonicalizePvcStyle(v), null)
    }
  })

  it('canonicalizeLeatherVariant normalizes all 8 keys, PricingPage labels, and OrderPage labels', () => {
    for (const [key, entry] of Object.entries(LEATHER_VARIANTS)) {
      assert.equal(canonicalizeLeatherVariant(key), key)
      assert.equal(canonicalizeLeatherVariant(entry.label), key)
    }
    assert.equal(canonicalizeLeatherVariant('Faux Leather · Laser Engraved'), 'faux-engraved')
    assert.equal(canonicalizeLeatherVariant('Faux Leather · UV Printed'), 'faux-uv')
    assert.equal(canonicalizeLeatherVariant('Faux Leather · Debossed'), 'faux-debossed')
    assert.equal(canonicalizeLeatherVariant('Faux Leather · Debossed w/ Color-Fill'), 'faux-colorfill')
    assert.equal(canonicalizeLeatherVariant('Genuine Leather · Laser Engraved'), 'genuine-engraved')
    assert.equal(canonicalizeLeatherVariant('Genuine Leather · UV Printed'), 'genuine-uv')
    assert.equal(canonicalizeLeatherVariant('Genuine Leather · Debossed'), 'genuine-debossed')
    assert.equal(canonicalizeLeatherVariant('Genuine Leather · Debossed w/ Color-Fill'), 'genuine-colorfill')
    // Must classify colorfill before debossed
    assert.equal(canonicalizeLeatherVariant('Genuine Leather Debossed w/ Color-Fill Patches'), 'genuine-colorfill')
    assert.equal(canonicalizeLeatherVariant('Faux Leather Debossed w/ Color-Fill Patches'), 'faux-colorfill')

    for (const v of ['', 'Leather', 'Faux Genuine Engraved', 'Suede', null, undefined, 42]) {
      assert.equal(canonicalizeLeatherVariant(v), null)
    }
  })
})

describe('shared/pricing.js — calculateOrderPricing', () => {
  it('matches seed order P4E-1048 (embroidered rush order)', () => {
    const res = calculateOrderPricing({
      catalog: DEFAULT_CATALOG_CONFIG,
      patchType: 'embroidered',
      shape: 'Shield',
      width: '3.50',
      height: 3.5,
      coverage: 'full',
      border: 'Merrowed Border',
      backing: 'Iron-On (Heat Seal)',
      upgrades: ['Metallic Gold / Silver Thread'],
      qty: 200,
      rush: true,
    })
    assert.equal(res.ok, true)
    assert.equal(res.data.width, '3.50')
    assert.equal(res.data.height, '3.50')
    assert.equal(res.data.size, 3.5)
    assert.equal(res.data.unitPrice, 2.85)
    assert.equal(res.data.totalPrice, 570.0)
    assert.equal(res.data.rush, true)
  })

  it('matches seed order P4E-1047 (PVC 3D order with derived size)', () => {
    const res = calculateOrderPricing({
      catalog: DEFAULT_CATALOG_CONFIG,
      patchType: 'pvc',
      shape: 'Die-Cut Custom',
      width: 3,
      height: 2.5,
      coverage: '3D',
      border: 'hot-cut',
      backing: 'velcro',
      upgrades: ['glow-thread', 'glow-thread'], // duplicate id should deduplicate
      qty: 250,
      rush: false,
    })
    assert.equal(res.ok, true)
    assert.equal(res.data.width, '3.00')
    assert.equal(res.data.height, '2.50')
    assert.equal(res.data.size, 2.75)
    assert.equal(res.data.pvcStyle, '3D')
    assert.equal(res.data.coverage, '3D Molded PVC')
    assert.equal(res.data.border, 'Hot Cut / Laser Cut')
    assert.equal(res.data.backing, 'Velcro (Hook & Loop)')
    assert.deepEqual(res.data.upgrades, ['Glow-in-the-dark Thread'])
    assert.equal(res.data.unitPrice, 3.66)
    assert.equal(res.data.totalPrice, 915.0)
  })

  it('calculates leather genuine-debossed, woven, printed, and name orders accurately', () => {
    const leather = calculateOrderPricing({
      patchType: 'leather',
      width: 3,
      height: 3,
      qty: 100,
      leatherVariant: 'Genuine Leather · Debossed',
      border: 'hot-cut',
      backing: 'no-backing',
    })
    assert.equal(leather.ok, true)
    assert.equal(leather.data.leatherVariant, 'genuine-debossed')
    assert.equal(leather.data.unitPrice, 5.08)
    assert.equal(leather.data.totalPrice, 508.0)

    const woven = calculateOrderPricing({
      patchType: 'woven',
      width: 3,
      height: 3,
      qty: 500,
      border: 'merrowed',
      backing: 'no-backing',
      upgrades: ['poly-bag'],
    })
    assert.equal(woven.ok, true)
    assert.equal(woven.data.unitPrice, 1.54)
    assert.equal(woven.data.totalPrice, 770.0)

    const printed = calculateOrderPricing({
      patchType: 'printed',
      width: 4,
      height: 3,
      qty: 100,
      border: 'merrowed',
      backing: 'iron-on',
      upgrades: ['backing-card'],
    })
    assert.equal(printed.ok, true)
    assert.equal(printed.data.unitPrice, 4.3)
    assert.equal(printed.data.totalPrice, 430.0)

    const name = calculateOrderPricing({
      patchType: 'name',
      width: 4,
      height: 1.5,
      qty: 50,
      border: 'merrowed',
      backing: 'velcro',
    })
    assert.equal(name.ok, true)
    assert.equal(name.data.size, 2.75)
    assert.equal(name.data.unitPrice, 3.14)
    assert.equal(name.data.totalPrice, 157.0)
  })

  it('defaults shape to Custom when omitted or null and rejects invalid shapes', () => {
    const omitted = calculateOrderPricing({ patchType: 'embroidered', width: 3, height: 3, qty: 10 })
    assert.equal(omitted.ok, true)
    assert.equal(omitted.data.shape, 'Custom')

    const nullShape = calculateOrderPricing({ patchType: 'embroidered', width: 3, height: 3, qty: 10, shape: null })
    assert.equal(nullShape.ok, true)
    assert.equal(nullShape.data.shape, 'Custom')

    const badShape = calculateOrderPricing({ patchType: 'embroidered', width: 3, height: 3, qty: 10, shape: 'Triangle' })
    assert.equal(badShape.ok, false)
  })

  it('rejects invalid dimensions including formula strings, NaN, null, empty, and out-of-bounds', () => {
    for (const bad of [0.49, 24.01, NaN, Infinity, -1, 'not-a-num', '=CMD()', '', '   ', null, undefined, true, []]) {
      const resW = calculateOrderPricing({ patchType: 'embroidered', width: bad, height: 3, qty: 10 })
      assert.equal(resW.ok, false, `expected width ${String(bad)} to fail`)
      const resH = calculateOrderPricing({ patchType: 'embroidered', width: 3, height: bad, qty: 10 })
      assert.equal(resH.ok, false, `expected height ${String(bad)} to fail`)
    }
    const minOk = calculateOrderPricing({ patchType: 'embroidered', width: 0.5, height: 24.0, qty: 10 })
    assert.equal(minOk.ok, true)
    assert.equal(minOk.data.width, '0.50')
    assert.equal(minOk.data.height, '24.00')
    assert.equal(minOk.data.size, 12.25)
  })

  it('rejects sub-minQty, non-integer qty, and >1,000,000 qty', () => {
    assert.equal(calculateOrderPricing({ patchType: 'pvc', width: 3, height: 3, qty: 49 }).ok, false)
    assert.equal(calculateOrderPricing({ patchType: 'leather', width: 3, height: 3, qty: 24 }).ok, false)
    assert.equal(calculateOrderPricing({ patchType: 'embroidered', width: 3, height: 3, qty: 9 }).ok, false)
    assert.equal(calculateOrderPricing({ patchType: 'embroidered', width: 3, height: 3, qty: 10.5 }).ok, false)
    assert.equal(calculateOrderPricing({ patchType: 'embroidered', width: 3, height: 3, qty: 1000001 }).ok, false)
  })

  it('rejects rush on non-rush types and disabled or unknown catalog items', () => {
    assert.equal(calculateOrderPricing({ patchType: 'pvc', width: 3, height: 3, qty: 50, rush: true }).ok, false)
    assert.equal(calculateOrderPricing({ patchType: 'leather', width: 3, height: 3, qty: 25, rush: true }).ok, false)
    assert.equal(calculateOrderPricing({ patchType: 'woven', width: 3, height: 3, qty: 10, rush: true }).ok, false)

    const disabledCatalog = cloneCatalog()
    disabledCatalog.patchTypes[1].enabled = false // woven
    disabledCatalog.borders[1].enabled = false // hot-cut
    disabledCatalog.backings[2].enabled = false // iron-on
    disabledCatalog.upgrades[0].enabled = false // glow-thread

    assert.equal(
      calculateOrderPricing({ catalog: disabledCatalog, patchType: 'woven', width: 3, height: 3, qty: 10 }).ok,
      false,
    )
    assert.equal(
      calculateOrderPricing({ catalog: disabledCatalog, patchType: 'embroidered', width: 3, height: 3, qty: 10, border: 'hot-cut' }).ok,
      false,
    )
    assert.equal(
      calculateOrderPricing({ catalog: disabledCatalog, patchType: 'embroidered', width: 3, height: 3, qty: 10, backing: 'iron-on' }).ok,
      false,
    )
    assert.equal(
      calculateOrderPricing({ catalog: disabledCatalog, patchType: 'embroidered', width: 3, height: 3, qty: 10, upgrades: ['glow-thread'] }).ok,
      false,
    )

    assert.equal(calculateOrderPricing({ patchType: 'unknown', width: 3, height: 3, qty: 10 }).ok, false)
    assert.equal(calculateOrderPricing({ patchType: 'embroidered', width: 3, height: 3, qty: 10, border: 'bad' }).ok, false)
    assert.equal(calculateOrderPricing({ patchType: 'embroidered', width: 3, height: 3, qty: 10, backing: 'bad' }).ok, false)
    assert.equal(calculateOrderPricing({ patchType: 'embroidered', width: 3, height: 3, qty: 10, upgrades: ['bad'] }).ok, false)
    assert.equal(calculateOrderPricing({ patchType: 'embroidered', width: 3, height: 3, qty: 10, coverage: '200%' }).ok, false)
    assert.equal(calculateOrderPricing({ patchType: 'pvc', width: 3, height: 3, qty: 50, pvcStyle: '4D' }).ok, false)
    assert.equal(calculateOrderPricing({ patchType: 'leather', width: 3, height: 3, qty: 25, leatherVariant: 'suede' }).ok, false)
    assert.equal(
      calculateOrderPricing({
        patchType: 'embroidered',
        width: 3,
        height: 3,
        qty: 10,
        upgrades: Array(11).fill('glow-thread'),
      }).ok,
      false,
    )
  })

  it('rejects non-string coverage/pvcStyle/leatherVariant including [] and {toString:null,valueOf:null} without throwing', () => {
    const poison = () => JSON.parse('{"toString":null,"valueOf":null}')

    for (const bad of [poison(), [], 123, true]) {
      assert.equal(
        calculateOrderPricing({ patchType: 'pvc', width: 3, height: 3, qty: 50, coverage: bad }).ok,
        false,
      )
      assert.equal(
        calculateOrderPricing({ patchType: 'pvc', width: 3, height: 3, qty: 50, pvcStyle: bad }).ok,
        false,
      )
      assert.equal(
        calculateOrderPricing({ patchType: 'leather', width: 3, height: 3, qty: 25, coverage: bad }).ok,
        false,
      )
      assert.equal(
        calculateOrderPricing({ patchType: 'leather', width: 3, height: 3, qty: 25, leatherVariant: bad }).ok,
        false,
      )
      for (const patchType of ['embroidered', 'woven', 'printed', 'name']) {
        assert.equal(
          calculateOrderPricing({ patchType, width: 3, height: 3, qty: 10, coverage: bad }).ok,
          false,
        )
      }
    }
  })

  it('rejects negative or invalid rushFeePerPatch and pricePerPatch in custom catalogs and defaults null rushFeePerPatch to 0.45', () => {
    const negRush = cloneCatalog()
    negRush.patchTypes[0].rushFeePerPatch = -1.0
    assert.equal(
      calculateOrderPricing({ catalog: negRush, patchType: 'embroidered', width: 3, height: 3, qty: 100, rush: true }).ok,
      false,
    )

    const badRush = cloneCatalog()
    badRush.patchTypes[0].rushFeePerPatch = 'bad'
    assert.equal(
      calculateOrderPricing({ catalog: badRush, patchType: 'embroidered', width: 3, height: 3, qty: 100, rush: true }).ok,
      false,
    )

    const nullRush = cloneCatalog()
    nullRush.patchTypes[0].rushFeePerPatch = null
    const nullRushRes = calculateOrderPricing({
      catalog: nullRush,
      patchType: 'embroidered',
      width: 3,
      height: 3,
      qty: 100,
      rush: true,
    })
    assert.equal(nullRushRes.ok, true)
    assert.equal(nullRushRes.data.unitPrice, 2.44) // 1.99 + 0.45

    const negBorder = cloneCatalog()
    negBorder.borders[0].pricePerPatch = -0.25
    assert.equal(
      calculateOrderPricing({ catalog: negBorder, patchType: 'embroidered', width: 3, height: 3, qty: 100 }).ok,
      false,
    )

    const negBacking = cloneCatalog()
    negBacking.backings[2].pricePerPatch = -0.5
    assert.equal(
      calculateOrderPricing({
        catalog: negBacking,
        patchType: 'embroidered',
        width: 3,
        height: 3,
        qty: 100,
        backing: 'iron-on',
      }).ok,
      false,
    )

    const negUpgrade = cloneCatalog()
    negUpgrade.upgrades[0].pricePerPatch = -0.1
    assert.equal(
      calculateOrderPricing({
        catalog: negUpgrade,
        patchType: 'embroidered',
        width: 3,
        height: 3,
        qty: 100,
        upgrades: ['glow-thread'],
      }).ok,
      false,
    )

    const nanUpgrade = cloneCatalog()
    nanUpgrade.upgrades[0].pricePerPatch = Number.NaN
    assert.equal(
      calculateOrderPricing({
        catalog: nanUpgrade,
        patchType: 'embroidered',
        width: 3,
        height: 3,
        qty: 100,
        upgrades: ['glow-thread'],
      }).ok,
      false,
    )
  })
})

describe('shared/validation.js — email validation', () => {
  it('accepts valid emails including 2-char TLDs and exact 150-char length', () => {
    const valid = [
      'mvance@ocalafire.gov',
      'hannah@ironwoodroasters.co',
      'admin@patch4ever.com',
      'first.last+tag@sub.example-domain.org',
      'a@b.co',
      'user@XN--bcher-kva.example',
      'user@example.XN--P1AI',
      'user@example.Xn--vermgensberatung-pwb',
      `${'a'.repeat(138)}@example.com`, // 138 + 12 = 150
    ]
    for (const email of valid) {
      assert.equal(email.length <= MAX_EMAIL_LENGTH, true)
      assert.equal(isValidEmail(email), true, `expected valid: ${email}`)
      assert.equal(EMAIL_RE.test(email), true)
    }
  })

  it('rejects 1-char TLDs, consecutive/leading/trailing dots, whitespace, >150 chars, and invalid types', () => {
    const invalid = [
      'a@b.c',
      'a@b',
      'user@domain..com',
      'user@-domain.com',
      'user@domain-.com',
      '.user@domain.com',
      'user.@domain.com',
      'us..er@domain.com',
      ' user@example.com',
      'user@example.com ',
      `${'a'.repeat(145)}@b.com`, // 151 chars
      'user@123.45',
      '',
      null,
      undefined,
      123,
    ]
    for (const email of invalid) {
      assert.equal(isValidEmail(email), false, `expected invalid: ${String(email)}`)
    }
  })
})

describe('shared/validation.js — catalog schema validation', () => {
  it('validates DEFAULT_CATALOG_CONFIG and strips unknown keys', () => {
    const base = cloneCatalog()
    base.evil = true
    base.patchTypes[0].extra = 123
    base.borders[0].injected = 'x'
    base.backings[0].injected = 'y'
    base.upgrades[0].injected = 'z'

    const res = validateCatalogConfig(base)
    assert.equal(res.ok, true)
    assert.equal(res.error, null)
    assert.equal('evil' in res.config, false)
    assert.equal('extra' in res.config.patchTypes[0], false)
    assert.equal('injected' in res.config.borders[0], false)
    assert.equal('injected' in res.config.backings[0], false)
    assert.equal('injected' in res.config.upgrades[0], false)
    assert.deepEqual(res.config, DEFAULT_CATALOG_CONFIG)
  })

  it('allows empty upgrades array and enforces bounds and required categories', () => {
    const emptyUpgrades = cloneCatalog()
    emptyUpgrades.upgrades = []
    assert.equal(validateCatalogConfig(emptyUpgrades).ok, true)

    assert.equal(validateCatalogConfig(null).ok, false)
    assert.equal(validateCatalogConfig([]).ok, false)
    assert.equal(validateCatalogConfig('str').ok, false)

    for (const key of ['patchTypes', 'borders', 'backings']) {
      const empty = cloneCatalog()
      empty[key] = []
      assert.equal(validateCatalogConfig(empty).ok, false, `${key} empty should fail`)

      const allDisabled = cloneCatalog()
      allDisabled[key] = allDisabled[key].map((item) => ({ ...item, enabled: false }))
      assert.equal(validateCatalogConfig(allDisabled).ok, false, `${key} all-disabled should fail`)
    }

    const tooMany = cloneCatalog()
    tooMany.upgrades = Array.from({ length: 21 }, (_, i) => ({
      id: `up-${i}`,
      name: `Upgrade ${i}`,
      pricePerPatch: 0.1,
      enabled: true,
    }))
    assert.equal(validateCatalogConfig(tooMany).ok, false)
  })

  it('rejects duplicate ids, invalid ids, bad names, bad note/turnaround lengths, and out-of-range numbers', () => {
    const dup = cloneCatalog()
    dup.borders.push({ ...dup.borders[0] })
    assert.equal(validateCatalogConfig(dup).ok, false)

    for (const badId of ['Embroidered', 'bad_id', '', 'a'.repeat(41)]) {
      assert.equal(CATALOG_ID_RE.test(badId), false)
      const c = cloneCatalog()
      c.borders[0].id = badId
      assert.equal(validateCatalogConfig(c).ok, false, `id ${badId} should fail`)
    }

    for (const badName of ['', '   ', 'x'.repeat(81), null]) {
      const c = cloneCatalog()
      c.borders[0].name = badName
      assert.equal(validateCatalogConfig(c).ok, false)
    }

    const badNote = cloneCatalog()
    badNote.borders[0].note = 'n'.repeat(121)
    assert.equal(validateCatalogConfig(badNote).ok, false)

    const badTurnaround = cloneCatalog()
    badTurnaround.patchTypes[0].turnaround = 't'.repeat(121)
    assert.equal(validateCatalogConfig(badTurnaround).ok, false)

    const badEnabled = cloneCatalog()
    badEnabled.borders[0].enabled = 'true'
    assert.equal(validateCatalogConfig(badEnabled).ok, false)

    for (const badMinQty of [0, 10.5, 10001, '10', NaN]) {
      const c = cloneCatalog()
      c.patchTypes[0].minQty = badMinQty
      assert.equal(validateCatalogConfig(c).ok, false)
    }

    for (const badPrice of [-0.01, 500.01, NaN, Infinity, '0.15']) {
      const c1 = cloneCatalog()
      c1.backings[0].pricePerPatch = badPrice
      assert.equal(validateCatalogConfig(c1).ok, false)

      const c2 = cloneCatalog()
      c2.patchTypes[0].rushFeePerPatch = badPrice
      assert.equal(validateCatalogConfig(c2).ok, false)
    }
  })
})

describe('shared/validation.js — artwork magic-byte validation', () => {
  it('accepts valid magic bytes across Uint8Array, ArrayBuffer, DataView, and Buffer', () => {
    assert.equal(ALLOWED_ARTWORK_EXTENSIONS.length, 9)
    assert.equal(MAX_ARTWORK_BYTES, 10 * 1024 * 1024)

    const pngBytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00])
    assert.deepEqual(validateArtworkMagicBytes(pngBytes, 'crest.png'), {
      ok: true,
      mime: 'image/png',
      ext: '.png',
      error: null,
    })
    assert.equal(validateArtworkMagicBytes(pngBytes.buffer, 'crest.PNG').mime, 'image/png')
    assert.equal(validateArtworkMagicBytes(new DataView(pngBytes.buffer), 'crest.png').mime, 'image/png')
    assert.equal(validateArtworkMagicBytes(Buffer.from(pngBytes), 'crest.png').mime, 'image/png')

    const jpgBytes = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10])
    assert.equal(validateArtworkMagicBytes(jpgBytes, 'photo.jpg').mime, 'image/jpeg')
    assert.equal(validateArtworkMagicBytes(jpgBytes, 'photo.jpeg').mime, 'image/jpeg')

    assert.equal(validateArtworkMagicBytes(asciiBytes('GIF87a...'), 'anim1.gif').mime, 'image/gif')
    assert.equal(validateArtworkMagicBytes(asciiBytes('GIF89a...'), 'anim2.gif').mime, 'image/gif')

    const webpBytes = asciiBytes('RIFF\x00\x00\x00\x00WEBP')
    assert.equal(validateArtworkMagicBytes(webpBytes, 'patch.webp').mime, 'image/webp')

    const pdfBytes = asciiBytes('%PDF-1.7\n')
    assert.equal(validateArtworkMagicBytes(pdfBytes, 'proof.pdf').mime, 'application/pdf')
    assert.equal(validateArtworkMagicBytes(asciiBytes('%PDF-1.6\n'), 'modern.ai').mime, 'application/pdf')

    const psBytes = asciiBytes('%!PS-Adobe-3.0\n')
    assert.equal(validateArtworkMagicBytes(psBytes, 'vector.eps').mime, 'application/postscript')
    assert.equal(validateArtworkMagicBytes(psBytes, 'legacy.ai').mime, 'application/postscript')

    const psdBytes = asciiBytes('8BPS\x00\x01')
    assert.equal(validateArtworkMagicBytes(psdBytes, 'layers.psd').mime, 'image/vnd.adobe.photoshop')
  })

  it('rejects empty, oversized, non-buffer inputs, and disallowed extensions', () => {
    assert.equal(validateArtworkMagicBytes(new Uint8Array(0), 'empty.png').ok, false)
    assert.equal(validateArtworkMagicBytes(new Uint8Array(MAX_ARTWORK_BYTES + 1), 'big.png').ok, false)
    assert.equal(validateArtworkMagicBytes(null, 'a.png').ok, false)
    assert.equal(validateArtworkMagicBytes('str', 'a.png').ok, false)
    assert.equal(validateArtworkMagicBytes({}, 'a.png').ok, false)
    assert.equal(validateArtworkMagicBytes(asciiBytes('<svg></svg>'), 'art.svg').ok, false)
    assert.equal(validateArtworkMagicBytes(asciiBytes('<html></html>'), 'page.html').ok, false)
    assert.equal(validateArtworkMagicBytes(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), 'noext').ok, false)
  })

  it('rejects disguised SVG/HTML/BOM/executable payloads and extension-MIME mismatches', () => {
    assert.equal(
      validateArtworkMagicBytes(asciiBytes('<svg xmlns="http://www.w3.org/2000/svg"></svg>'), 'evil.png').ok,
      false,
    )
    assert.equal(
      validateArtworkMagicBytes(asciiBytes('  \n<!DOCTYPE html><html><script>alert(1)</script></html>'), 'fake.pdf').ok,
      false,
    )
    assert.equal(
      validateArtworkMagicBytes(new Uint8Array([0xef, 0xbb, 0xbf, ...asciiBytes('<svg></svg>')]), 'bom.jpg').ok,
      false,
    )
    assert.equal(
      validateArtworkMagicBytes(new Uint8Array([0x4d, 0x5a, 0x90, 0x00]), 'payload.png').ok,
      false,
    )
    assert.equal(
      validateArtworkMagicBytes(new Uint8Array([0x7f, 0x45, 0x4c, 0x46, 0x02]), 'elf.jpg').ok,
      false,
    )
    assert.equal(
      validateArtworkMagicBytes(new Uint8Array([0xfe, 0xed, 0xfa, 0xcf, 0x00]), 'macho.webp').ok,
      false,
    )
    assert.equal(
      validateArtworkMagicBytes(asciiBytes('RIFF\x00\x00\x00\x00AVI '), 'video.webp').ok,
      false,
    )
    assert.equal(
      validateArtworkMagicBytes(asciiBytes('#!/bin/sh\nid\n'), 'script.eps').ok,
      false,
    )
    assert.equal(
      validateArtworkMagicBytes(new Uint8Array([0x50, 0x4b, 0x03, 0x04, 0x14]), 'zip.psd').ok,
      false,
    )

    // Extension / MIME mismatches
    const pngBytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
    assert.equal(validateArtworkMagicBytes(pngBytes, 'photo.jpg').ok, false)

    const jpgBytes = new Uint8Array([0xff, 0xd8, 0xff, 0xe0])
    assert.equal(validateArtworkMagicBytes(jpgBytes, 'vector.pdf').ok, false)

    // GIF polyglots embedding HTML/script/SVG markers in first 512 bytes
    assert.deepEqual(
      validateArtworkMagicBytes(asciiBytes('GIF89a<script>alert(1)</script>'), 'evil.gif'),
      {
        ok: false,
        mime: null,
        ext: null,
        error: 'Executable, SVG, or HTML content is not allowed.',
      },
    )
    assert.deepEqual(
      validateArtworkMagicBytes(asciiBytes('GIF87a\x00\x00<SVG onload=alert(1)>'), 'evil2.gif'),
      {
        ok: false,
        mime: null,
        ext: null,
        error: 'Executable, SVG, or HTML content is not allowed.',
      },
    )
  })
})
