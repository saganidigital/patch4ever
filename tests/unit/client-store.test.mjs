import { afterEach, describe, it } from 'node:test'
import assert from 'node:assert/strict'

import * as pricingData from '../../src/data/pricingData.js'
import * as sharedPricing from '../../shared/pricing.js'
import * as orderStore from '../../src/data/orderStore.js'

const origFetch = globalThis.fetch
const origLocalStorage = globalThis.localStorage

function mockStorage(initial = {}) {
  const store = new Map(Object.entries(initial))
  const calls = { getItem: [], setItem: [], removeItem: [] }
  const storage = {
    getItem(k) {
      calls.getItem.push(k)
      return store.has(k) ? store.get(k) : null
    },
    setItem(k, v) {
      calls.setItem.push([k, v])
      store.set(k, String(v))
    },
    removeItem(k) {
      calls.removeItem.push(k)
      store.delete(k)
    },
  }
  return { storage, store, calls }
}

function makeMockFile({ name, size, bytes }) {
  const u8 = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes || 0)
  return {
    name,
    size: typeof size === 'number' ? size : u8.byteLength,
    type: '',
    slice(start = 0, end = u8.byteLength) {
      const sliced = u8.slice(start, end)
      return {
        async arrayBuffer() {
          return sliced.buffer.slice(sliced.byteOffset, sliced.byteOffset + sliced.byteLength)
        },
      }
    },
  }
}

function asciiBytes(str, extra = []) {
  const out = new Uint8Array(str.length + extra.length)
  for (let i = 0; i < str.length; i++) out[i] = str.charCodeAt(i) & 0xff
  for (let j = 0; j < extra.length; j++) out[str.length + j] = extra[j]
  return out
}

afterEach(() => {
  globalThis.fetch = origFetch
  globalThis.localStorage = origLocalStorage
})

describe('src/data/pricingData.js — shared/pricing.js re-export parity', () => {
  it('re-exports all 26 named symbols from shared/pricing.js identically', () => {
    const expectedKeys = [
      'ALLOWED_SHAPES',
      'DEFAULT_CATALOG_CONFIG',
      'EMBROIDERED_COVERAGE_TABLES',
      'EMBROIDERED_MINIMUM_ROWS',
      'EMBROIDERED_QTY_TIERS',
      'EMBROIDERED_SIZES',
      'LEATHER_FAUX_ENGRAVED_ROWS',
      'LEATHER_QTY_TIERS',
      'LEATHER_SIZES',
      'LEATHER_VARIANTS',
      'NAME_QTY_TIERS',
      'NAME_ROWS',
      'NAME_SIZES',
      'PATCH_PRICING_META',
      'PRINTED_ROWS',
      'PVC_2D_ROWS',
      'PVC_3D_ROWS',
      'PVC_QTY_TIERS',
      'PVC_SIZES',
      'WOVEN_ROWS',
      'calculateOrderPricing',
      'canonicalizeCoverage',
      'canonicalizeLeatherVariant',
      'canonicalizePvcStyle',
      'lookupUnitPrice',
    ]
    for (const key of expectedKeys) {
      assert.equal(pricingData[key], sharedPricing[key], `Mismatch on export ${key}`)
    }
    assert.equal(Object.keys(pricingData.LEATHER_VARIANTS).length, 8)
    assert.equal(pricingData.lookupUnitPrice({ patchType: 'pvc', pvcStyle: '3D', sizeInches: 3, qty: 100 }), 4.52)
    assert.equal(
      pricingData.lookupUnitPrice({ patchType: 'leather', leatherVariant: 'genuine-debossed', sizeInches: 3, qty: 100 }),
      5.08,
    )
  })
})

describe('src/data/orderStore.js — legacy storage purge & no SEED_ORDERS', () => {
  it('does not export SEED_ORDERS and defaults demo mode to false', () => {
    assert.equal('SEED_ORDERS' in orderStore, false)
    assert.equal(orderStore.isDemoModeEnabled(), false)
  })

  it('purgeLegacyOrderStorage removes all 4 legacy localStorage keys', () => {
    const { storage, store, calls } = mockStorage({
      'p4e-orders-enc-v2': 'enc',
      'p4e-storage-salt-v1': 'salt',
      'p4e-storage-seed-v1': 'seed',
      'p4e-orders-v1': 'legacy',
      'p4e-theme': 'dark',
    })
    globalThis.localStorage = storage

    orderStore.purgeLegacyOrderStorage()

    for (const key of ['p4e-orders-enc-v2', 'p4e-storage-salt-v1', 'p4e-storage-seed-v1', 'p4e-orders-v1']) {
      assert.equal(store.has(key), false, `${key} should be purged`)
      assert.ok(calls.removeItem.includes(key))
    }
    assert.equal(store.get('p4e-theme'), 'dark')
  })
})

describe('src/data/orderStore.js — orders API error propagation without localStorage fallback', () => {
  it('loadOrdersAsync passes pagination params and propagates 401/503/network errors', async () => {
    const { storage, calls } = mockStorage()
    globalThis.localStorage = storage

    let seenUrl = ''
    globalThis.fetch = async (url) => {
      seenUrl = url
      return {
        ok: true,
        status: 200,
        json: async () => ({ orders: [{ id: 'P4E-1' }], total: 42, limit: 25, offset: 50 }),
      }
    }

    const okRes = await orderStore.loadOrdersAsync({ limit: 25, offset: 50 })
    assert.equal(seenUrl, '/api/orders?limit=25&offset=50')
    assert.equal(okRes.ok, true)
    assert.equal(okRes.status, 200)
    assert.equal(okRes.total, 42)
    assert.equal(okRes.orders.length, 1)

    for (const status of [401, 500, 503]) {
      globalThis.fetch = async () => ({
        ok: false,
        status,
        json: async () => ({ error: `HTTP ${status} failure` }),
      })
      const errRes = await orderStore.loadOrdersAsync()
      assert.equal(errRes.ok, false)
      assert.equal(errRes.status, status)
      assert.equal(errRes.error, `HTTP ${status} failure`)
      assert.deepEqual(errRes.orders, [])
    }

    globalThis.fetch = async () => {
      throw new TypeError('Failed to fetch')
    }
    const netRes = await orderStore.loadOrdersAsync()
    assert.equal(netRes.ok, false)
    assert.equal(netRes.status, 0)
    assert.ok(netRes.error.length > 0)
    assert.equal(calls.setItem.length, 0)
  })

  it('createOrderAsync does not truncate over-length inputs and never falls back to localStorage', async () => {
    const { storage, calls } = mockStorage()
    globalThis.localStorage = storage

    const longEmail = `${'a'.repeat(180)}@example.com`
    const longNotes = 'n'.repeat(2500)
    let postedBody = null
    globalThis.fetch = async (_url, opts) => {
      postedBody = JSON.parse(opts.body)
      return {
        ok: false,
        status: 400,
        json: async () => ({ error: 'Notes cannot exceed 2000 characters.' }),
      }
    }

    const res400 = await orderStore.createOrderAsync({
      patchType: 'embroidered',
      width: '3.00',
      height: '3.00',
      qty: 100,
      customerName: 'Tester',
      email: longEmail,
      notes: longNotes,
    })

    assert.equal(postedBody.email, longEmail)
    assert.equal(postedBody.notes, longNotes)
    assert.equal(res400.ok, false)
    assert.equal(res400.status, 400)
    assert.equal(res400.order, null)

    globalThis.fetch = async () => ({
      ok: true,
      status: 201,
      json: async () => ({ order: { id: 'P4E-9001', totalPrice: 199 } }),
    })
    const res201 = await orderStore.createOrderAsync({
      patchType: 'embroidered',
      width: '3.00',
      height: '3.00',
      qty: 100,
      customerName: 'Tester',
      email: 'tester@example.com',
    })
    assert.equal(res201.ok, true)
    assert.equal(res201.status, 201)
    assert.equal(res201.order.id, 'P4E-9001')
    assert.equal(calls.setItem.length, 0)
  })

  it('updateOrderAsync and deleteOrderAsync return structured results and never write localStorage', async () => {
    const { storage, calls } = mockStorage()
    globalThis.localStorage = storage

    globalThis.fetch = async () => ({
      ok: false,
      status: 404,
      json: async () => ({ error: 'Order not found.' }),
    })
    const patch404 = await orderStore.updateOrderAsync('P4E-MISSING', { status: 'approved' })
    assert.equal(patch404.ok, false)
    assert.equal(patch404.status, 404)
    assert.equal(patch404.error, 'Order not found.')

    const del404 = await orderStore.deleteOrderAsync('P4E-MISSING')
    assert.equal(del404.ok, false)
    assert.equal(del404.status, 404)

    globalThis.fetch = async () => ({
      ok: true,
      status: 200,
      json: async () => ({ order: { id: 'P4E-1', status: 'approved' } }),
    })
    const patch200 = await orderStore.updateOrderAsync('P4E-1', { status: 'approved' })
    assert.equal(patch200.ok, true)
    assert.equal(patch200.order.status, 'approved')

    globalThis.fetch = async () => ({
      ok: true,
      status: 200,
      json: async () => ({ deleted: 'P4E-1' }),
    })
    const del200 = await orderStore.deleteOrderAsync('P4E-1')
    assert.equal(del200.ok, true)
    assert.equal(del200.deleted, 'P4E-1')
    assert.equal(calls.setItem.length, 0)
  })
})

describe('src/data/orderStore.js — catalog persistence', () => {
  it('loadCatalogConfig validates stored config and falls back to DEFAULT_CATALOG_CONFIG on invalid JSON', () => {
    const { storage } = mockStorage({
      'p4e-catalog-config-v1': JSON.stringify({ patchTypes: [] }),
    })
    globalThis.localStorage = storage

    const cfg = orderStore.loadCatalogConfig()
    assert.equal(cfg.patchTypes.length, orderStore.DEFAULT_CATALOG_CONFIG.patchTypes.length)
  })

  it('saveCatalogConfigAsync writes localStorage ONLY after PUT /api/catalog succeeds', async () => {
    const { storage, calls } = mockStorage()
    globalThis.localStorage = storage

    globalThis.fetch = async () => ({
      ok: false,
      status: 401,
      json: async () => ({ error: 'Unauthorized' }),
    })
    const failRes = await orderStore.saveCatalogConfigAsync(orderStore.DEFAULT_CATALOG_CONFIG)
    assert.equal(failRes.ok, false)
    assert.equal(failRes.status, 401)
    assert.equal(calls.setItem.length, 0)

    globalThis.fetch = async () => ({
      ok: true,
      status: 200,
      json: async () => ({ config: orderStore.DEFAULT_CATALOG_CONFIG }),
    })
    const okRes = await orderStore.saveCatalogConfigAsync(orderStore.DEFAULT_CATALOG_CONFIG)
    assert.equal(okRes.ok, true)
    assert.equal(okRes.status, 200)
    assert.equal(calls.setItem.length, 1)
    assert.equal(calls.setItem[0][0], 'p4e-catalog-config-v1')
  })

  it('loadCatalogConfigAsync handles 503 and null config gracefully', async () => {
    const { storage } = mockStorage()
    globalThis.localStorage = storage

    globalThis.fetch = async () => ({
      ok: false,
      status: 503,
      json: async () => ({ error: 'Unavailable' }),
    })
    const cfg503 = await orderStore.loadCatalogConfigAsync()
    assert.equal(cfg503.patchTypes.length, orderStore.DEFAULT_CATALOG_CONFIG.patchTypes.length)

    globalThis.fetch = async () => ({
      ok: true,
      status: 200,
      json: async () => ({ config: null }),
    })
    const cfgNull = await orderStore.loadCatalogConfigAsync()
    assert.equal(cfgNull.patchTypes.length, orderStore.DEFAULT_CATALOG_CONFIG.patchTypes.length)
  })
})

describe('src/data/orderStore.js — artwork magic-byte validation & upload sign', () => {
  it('validateArtworkFileContent accepts valid PNG/PDF and rejects disguised SVG, MZ EXE, >10MB, and active GIF', async () => {
    const pngFile = makeMockFile({
      name: 'crest.png',
      bytes: new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00]),
    })
    const pngCheck = await orderStore.validateArtworkFileContent(pngFile)
    assert.equal(pngCheck.valid, true)
    assert.equal(pngCheck.mime, 'image/png')

    const pdfFile = makeMockFile({
      name: 'proof.pdf',
      bytes: asciiBytes('%PDF-1.7\n'),
    })
    const pdfCheck = await orderStore.validateArtworkFileContent(pdfFile)
    assert.equal(pdfCheck.valid, true)
    assert.equal(pdfCheck.mime, 'application/pdf')

    const svgDisguised = makeMockFile({
      name: 'evil.png',
      bytes: asciiBytes('<svg onload="alert(1)"></svg>'),
    })
    const svgCheck = await orderStore.validateArtworkFileContent(svgDisguised)
    assert.equal(svgCheck.valid, false)

    const mzDisguised = makeMockFile({
      name: 'payload.jpg',
      bytes: asciiBytes('MZ\x90\x00'),
    })
    const mzCheck = await orderStore.validateArtworkFileContent(mzDisguised)
    assert.equal(mzCheck.valid, false)

    const oversized = makeMockFile({
      name: 'huge.png',
      size: orderStore.MAX_ARTWORK_BYTES + 1,
      bytes: new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    })
    const sizeCheck = await orderStore.validateArtworkFileContent(oversized)
    assert.equal(sizeCheck.valid, false)

    // GIF with <script beyond 512 bytes (inside 4096-byte header)
    const pad = 'A'.repeat(700)
    const polyglotGif = makeMockFile({
      name: 'poly.gif',
      bytes: asciiBytes(`GIF89a${pad}<script>alert(1)</script>`),
    })
    const gifCheck = await orderStore.validateArtworkFileContent(polyglotGif)
    assert.equal(gifCheck.valid, false)
  })

  it('requestArtworkUploadAsync handles invalid bytes, 503 skipped, 200+PUT 200, and PUT 500', async () => {
    let fetchCalls = 0
    globalThis.fetch = async () => {
      fetchCalls++
      return { ok: true, status: 200, json: async () => ({}) }
    }

    const badFile = makeMockFile({
      name: 'bad.png',
      bytes: asciiBytes('<svg></svg>'),
    })
    const badRes = await orderStore.requestArtworkUploadAsync(badFile)
    assert.equal(badRes.ok, false)
    assert.equal(badRes.status, 400)
    assert.equal(fetchCalls, 0)

    const validPng = makeMockFile({
      name: 'crest.png',
      bytes: new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x01]),
    })

    globalThis.fetch = async () => ({
      ok: false,
      status: 503,
      json: async () => ({ error: 'Service temporarily unavailable.' }),
    })
    const res503 = await orderStore.requestArtworkUploadAsync(validPng)
    assert.equal(res503.ok, false)
    assert.equal(res503.status, 503)
    assert.equal(res503.skipped, true)
    assert.equal(res503.artworkKey, '')

    globalThis.fetch = async (url, opts) => {
      if (url === '/api/uploads/sign') {
        assert.equal(opts.method, 'POST')
        return {
          ok: true,
          status: 200,
          json: async () => ({
            uploadUrl: 'https://storage.example.test/signed-put',
            artworkKey: 'uploads/2026-11-30/uuid.png',
            method: 'PUT',
            mime: 'image/png',
          }),
        }
      }
      assert.equal(url, 'https://storage.example.test/signed-put')
      assert.equal(opts.method, 'PUT')
      return { ok: true, status: 200 }
    }
    const res200 = await orderStore.requestArtworkUploadAsync(validPng)
    assert.equal(res200.ok, true)
    assert.equal(res200.status, 200)
    assert.equal(res200.artworkKey, 'uploads/2026-11-30/uuid.png')

    globalThis.fetch = async (url) => {
      if (url === '/api/uploads/sign') {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            uploadUrl: 'https://storage.example.test/signed-put',
            artworkKey: 'uploads/2026-11-30/uuid.png',
          }),
        }
      }
      return { ok: false, status: 500 }
    }
    const putFail = await orderStore.requestArtworkUploadAsync(validPng)
    assert.equal(putFail.ok, false)
    assert.equal(putFail.status, 500)
  })
})

describe('src/data/orderStore.js — CSV injection neutralization', () => {
  it('safeCsvCell prefixes formula triggers and escapes double quotes', () => {
    assert.equal(orderStore.safeCsvCell('=CMD()'), `"'=CMD()"`)
    assert.equal(orderStore.safeCsvCell('+1+1'), `"'+1+1"`)
    assert.equal(orderStore.safeCsvCell('-2+3'), `"'-2+3"`)
    assert.equal(orderStore.safeCsvCell('@SUM(A1)'), `"'@SUM(A1)"`)
    assert.equal(orderStore.safeCsvCell('\t=1'), `"\t=1"`.replace('\t', "'\t"))
    assert.equal(orderStore.safeCsvCell('He said "hi"'), `"He said ""hi"""`)
  })
})
