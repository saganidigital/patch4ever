import { useEffect, useMemo, useState } from 'react'
import { useLocation } from 'react-router-dom'
import { AlertTriangle, Check, CheckCircle2, Mail, Phone, Upload, X, Zap } from 'lucide-react'
import { CONTACT, PATCH_TYPES } from '../data/siteData'
import {
  LEATHER_VARIANTS,
  PATCH_PRICING_META,
  canonicalizeCoverage,
  canonicalizeLeatherVariant,
  canonicalizePvcStyle,
  lookupUnitPrice,
} from '../data/pricingData'
import {
  createOrderAsync,
  isValidEmail,
  loadCatalogConfig,
  loadCatalogConfigAsync,
  requestArtworkUploadAsync,
  validateArtworkFileContent,
} from '../data/orderStore'

const DIMENSIONS = ['0.50', '1.00', '1.50', '2.00', '2.50', '3.00', '3.50', '4.00', '4.50', '5.00', '6.00', '7.00', '8.00', '10.00', '12.00']
const QUICK_SIZES = ['2', '2.5', '3', '3.5', '4']
const QUICK_QTYS = [10, 25, 50, 100, 250, 500, 1000]

export default function QuotePage({ onClearCart }) {
  const location = useLocation()
  const initialCartItems = Array.isArray(location.state?.cartItems) ? location.state.cartItems : []
  const primaryCartPatch = initialCartItems.find((item) => item?.patchType) || null
  const extraCartItems = primaryCartPatch
    ? initialCartItems.filter((item) => item !== primaryCartPatch)
    : initialCartItems

  const [catalog, setCatalog] = useState(() => loadCatalogConfig())

  useEffect(() => {
    let cancelled = false
    loadCatalogConfigAsync().then((loaded) => {
      if (!cancelled && loaded) setCatalog(loaded)
    })
    return () => {
      cancelled = true
    }
  }, [])

  const safePatchTypes = useMemo(
    () => (Array.isArray(catalog?.patchTypes) ? catalog.patchTypes : []),
    [catalog],
  )
  const safeBorders = useMemo(
    () => (Array.isArray(catalog?.borders) ? catalog.borders : []),
    [catalog],
  )
  const safeBackings = useMemo(
    () => (Array.isArray(catalog?.backings) ? catalog.backings : []),
    [catalog],
  )
  const safeUpgrades = useMemo(
    () => (Array.isArray(catalog?.upgrades) ? catalog.upgrades : []),
    [catalog],
  )

  const enabledCatalogTypes = useMemo(() => safePatchTypes.filter((t) => t?.enabled === true), [safePatchTypes])
  const enabledBorders = useMemo(() => safeBorders.filter((b) => b?.enabled === true), [safeBorders])
  const enabledBackings = useMemo(() => safeBackings.filter((b) => b?.enabled === true), [safeBackings])
  const enabledUpgrades = useMemo(() => safeUpgrades.filter((u) => u?.enabled === true), [safeUpgrades])

  const enabledTypes = useMemo(() => {
    const enabledIds = new Set(enabledCatalogTypes.map((t) => t.id))
    return PATCH_TYPES.filter((t) => enabledIds.has(t.id))
  }, [enabledCatalogTypes])

  const [patchType, setPatchType] = useState(
    primaryCartPatch?.patchType && enabledCatalogTypes.some((t) => t.id === primaryCartPatch.patchType)
      ? primaryCartPatch.patchType
      : enabledCatalogTypes[0]?.id || 'embroidered',
  )
  const [width, setWidth] = useState(
    DIMENSIONS.includes(primaryCartPatch?.width) ? primaryCartPatch.width : '3.00',
  )
  const [height, setHeight] = useState(
    DIMENSIONS.includes(primaryCartPatch?.height) ? primaryCartPatch.height : '3.00',
  )
  const [coverage, setCoverage] = useState(
    canonicalizeCoverage(primaryCartPatch?.coverage) || 'moderate',
  )
  const [pvcStyle, setPvcStyle] = useState(
    canonicalizePvcStyle(primaryCartPatch?.pvcStyle || primaryCartPatch?.coverage) || '2D',
  )
  const [leatherVariant, setLeatherVariant] = useState(
    canonicalizeLeatherVariant(primaryCartPatch?.leatherVariant || primaryCartPatch?.coverage) || 'faux-engraved',
  )
  const [borderId, setBorderId] = useState(
    enabledBorders.find((b) => b.id === primaryCartPatch?.borderId)?.id || enabledBorders[0]?.id || 'merrowed',
  )
  const [backingId, setBackingId] = useState(
    enabledBackings.find((b) => b.id === (primaryCartPatch?.backingId || 'iron-on'))?.id ||
      enabledBackings[0]?.id ||
      'no-backing',
  )
  const [selectedUpgrades, setSelectedUpgrades] = useState(
    Array.isArray(primaryCartPatch?.upgradeIds)
      ? primaryCartPatch.upgradeIds.filter((id) => enabledUpgrades.some((u) => u.id === id))
      : [],
  )
  const [qty, setQty] = useState(Number(primaryCartPatch?.qty) || 100)
  const [rush, setRush] = useState(Boolean(primaryCartPatch?.rush))
  const [files, setFiles] = useState([])
  const [notes, setNotes] = useState(() => {
    if (extraCartItems.length === 0) return ''
    const summary = extraCartItems
      .map((item) => `${item.qty}x ${item.title} (${item.specs || 'Custom'}) - $${Number(item.totalPrice || 0).toFixed(2)}`)
      .join('\n')
    return `Cart items:\n${summary}`
  })
  const [fullName, setFullName] = useState('')
  const [email, setEmail] = useState('')
  const [phone, setPhone] = useState('')
  const [company, setCompany] = useState('')
  const [inHandsDate, setInHandsDate] = useState('')
  const [fileError, setFileError] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const [submitError, setSubmitError] = useState('')
  const [submitted, setSubmitted] = useState(false)

  useEffect(() => {
    const activeTypes = (Array.isArray(catalog?.patchTypes) ? catalog.patchTypes : []).filter((t) => t?.enabled === true)
    const activeBorders = (Array.isArray(catalog?.borders) ? catalog.borders : []).filter((b) => b?.enabled === true)
    const activeBackings = (Array.isArray(catalog?.backings) ? catalog.backings : []).filter((b) => b?.enabled === true)
    const activeUpgrades = (Array.isArray(catalog?.upgrades) ? catalog.upgrades : []).filter((u) => u?.enabled === true)

    const activeType = activeTypes.find((t) => t.id === patchType) || activeTypes[0] || null
    if (activeType && activeType.id !== patchType) {
      setPatchType(activeType.id)
    }
    const minForType = activeType?.minQty || PATCH_PRICING_META[activeType?.id]?.defaultMinQty || 10
    setQty((prev) => (prev < minForType ? minForType : prev))
    if (!activeType?.rushAvailable) {
      setRush(false)
    }

    if (activeBorders.length > 0 && !activeBorders.some((b) => b.id === borderId)) {
      setBorderId(activeBorders[0].id)
    }
    if (activeBackings.length > 0 && !activeBackings.some((b) => b.id === backingId)) {
      setBackingId(activeBackings[0].id)
    }
    const enabledUpgradeIds = new Set(activeUpgrades.map((u) => u.id))
    setSelectedUpgrades((prev) => {
      const next = prev.filter((id) => enabledUpgradeIds.has(id))
      return next.length === prev.length ? prev : next
    })
  }, [catalog, patchType, borderId, backingId])

  const typeConfig = enabledCatalogTypes.find((t) => t.id === patchType) || enabledCatalogTypes[0] || null
  const effectivePatchType = typeConfig?.id || ''
  const activeBorder = enabledBorders.find((b) => b.id === borderId) || enabledBorders[0] || null
  const activeBacking = enabledBackings.find((b) => b.id === backingId) || enabledBackings[0] || null

  const minQty = typeConfig?.minQty || PATCH_PRICING_META[effectivePatchType]?.defaultMinQty || 10
  const effectiveQty = Math.max(minQty, qty)
  const avgSize = useMemo(() => Number(((Number(width) + Number(height)) / 2).toFixed(2)), [width, height])

  const estimate = useMemo(() => {
    const baseUnit = lookupUnitPrice({
      patchType: effectivePatchType || 'embroidered',
      coverage: effectivePatchType === 'embroidered' ? coverage : undefined,
      pvcStyle: effectivePatchType === 'pvc' ? pvcStyle : undefined,
      leatherVariant: effectivePatchType === 'leather' ? leatherVariant : undefined,
      sizeInches: avgSize,
      qty: effectiveQty,
    })
    const borderExtra = activeBorder?.pricePerPatch || 0
    const backingExtra = activeBacking?.pricePerPatch || 0
    const upgradesExtra = selectedUpgrades.reduce((sum, id) => {
      const upg = enabledUpgrades.find((u) => u.id === id)
      return sum + (upg ? upg.pricePerPatch : 0)
    }, 0)
    const rushExtra = rush && typeConfig?.rushAvailable ? typeConfig.rushFeePerPatch || 0.45 : 0
    const unitPrice = Number((baseUnit + borderExtra + backingExtra + upgradesExtra + rushExtra).toFixed(2))
    const totalPrice = Number((unitPrice * effectiveQty).toFixed(2))
    return { unitPrice, totalPrice }
  }, [
    effectivePatchType,
    coverage,
    pvcStyle,
    leatherVariant,
    avgSize,
    effectiveQty,
    activeBorder,
    activeBacking,
    selectedUpgrades,
    enabledUpgrades,
    rush,
    typeConfig,
  ])

  const finishLabel =
    effectivePatchType === 'embroidered'
      ? coverage
      : effectivePatchType === 'pvc'
        ? `${pvcStyle} Molded PVC`
        : effectivePatchType === 'leather'
          ? LEATHER_VARIANTS[leatherVariant]?.label || LEATHER_VARIANTS['faux-engraved'].label
          : PATCH_PRICING_META[effectivePatchType]?.defaultFinish || 'Standard'

  const toggleUpgrade = (id) => {
    setSelectedUpgrades((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]))
  }

  const handleFiles = async (fileList) => {
    if (!fileList) return
    setFileError('')
    const incoming = []
    for (const f of Array.from(fileList)) {
      const check = await validateArtworkFileContent(f)
      if (!check.valid) {
        setFileError(check.error)
        continue
      }
      incoming.push({
        name: f.name,
        sizeKb: Math.max(1, Math.round(f.size / 1024)),
        rawFile: f,
      })
    }
    if (incoming.length > 0) {
      setFiles((prev) => [...prev, ...incoming].slice(0, 10))
    }
  }

  const handleSubmit = async (e) => {
    e.preventDefault()
    setSubmitError('')

    if (!fullName.trim()) {
      setSubmitError('Please enter your full name.')
      return
    }
    const cleanEmail = email.trim()
    if (!isValidEmail(cleanEmail)) {
      setSubmitError('Please enter a valid email address.')
      return
    }
    if (!typeConfig?.enabled || !activeBorder?.enabled || !activeBacking?.enabled) {
      setSubmitError('Selected patch options are currently unavailable. Please review your selections.')
      return
    }

    const upgradeNames = selectedUpgrades
      .map((id) => enabledUpgrades.find((u) => u.id === id)?.name)
      .filter(Boolean)

    setSubmitting(true)
    try {
      let artworkKey = ''
      if (files[0]?.rawFile) {
        const uploadRes = await requestArtworkUploadAsync(files[0].rawFile)
        if (!uploadRes.ok && !uploadRes.skipped) {
          setSubmitError(uploadRes.error || 'Artwork upload failed. Please try again.')
          return
        }
        if (uploadRes.ok && uploadRes.artworkKey) {
          artworkKey = uploadRes.artworkKey
        }
      }

      const res = await createOrderAsync({
        source: 'Free Quote',
        patchType: effectivePatchType,
        shape: primaryCartPatch?.shape || 'Custom',
        width,
        height,
        size: avgSize,
        coverage: finishLabel,
        pvcStyle: effectivePatchType === 'pvc' ? pvcStyle : undefined,
        leatherVariant: effectivePatchType === 'leather' ? leatherVariant : undefined,
        border: activeBorder?.name || borderId,
        backing: activeBacking?.name || backingId,
        upgrades: upgradeNames,
        qty: effectiveQty,
        rush: Boolean(rush && typeConfig?.rushAvailable),
        unitPrice: estimate.unitPrice,
        totalPrice: estimate.totalPrice,
        customerName: fullName.trim(),
        email: cleanEmail,
        phone: phone.trim(),
        company: company.trim(),
        address: '',
        inHandsDate,
        artworkName: files.map((f) => f.name).join(', ') || 'No file uploaded',
        ...(artworkKey ? { artworkKey } : {}),
        notes: notes.trim(),
      })

      if (!res?.ok || !res.order) {
        setSubmitError(res?.error || 'Unable to submit quote request. Please try again.')
        return
      }

      setSubmitted(true)
      if (initialCartItems.length > 0) {
        onClearCart?.()
      }
      window.scrollTo({ top: 0, behavior: 'smooth' })
    } catch (err) {
      setSubmitError(err?.message || 'Unable to submit quote request. Please try again.')
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <main className="mx-auto max-w-7xl px-4 py-12 sm:px-6">
      <div className="mb-10">
        <h1 className="font-heading text-4xl font-black text-primary-800 uppercase sm:text-5xl dark:text-white">
          Free Quote
        </h1>
        <p className="mt-2 text-lg text-neutral-600 dark:text-neutral-300">
          We’ll send a proof and price estimate. You only pay after you approve.
        </p>
      </div>

      {initialCartItems.length > 0 && !submitted && (
        <div className="mb-6 rounded-2xl border border-primary-200 bg-primary-50 px-4 py-3 text-sm text-primary-900 dark:border-primary-800 dark:bg-primary-950/60 dark:text-primary-100">
          <strong>Cart Checkout Prefill:</strong> {initialCartItems.length} item{initialCartItems.length > 1 ? 's' : ''} loaded from your cart.
        </div>
      )}

      {submitted ? (
        <div className="stitched-card rounded-3xl bg-white p-10 text-center shadow-lg dark:bg-neutral-800">
          <CheckCircle2 className="mx-auto size-14 text-primary-600 dark:text-primary-400" />
          <h2 className="mt-4 font-heading text-3xl font-black text-primary-800 uppercase dark:text-white">
            Quote Request Received!
          </h2>
          <p className="mx-auto mt-2 max-w-xl text-neutral-600 dark:text-neutral-300">
            Thank you, <strong>{fullName}</strong>! Our design team is preparing your digital proof and estimate for{' '}
            <strong>
              {effectiveQty} × {avgSize.toFixed(2)}&quot; {effectivePatchType}
            </strong>{' '}
            patches (${estimate.totalPrice.toFixed(2)}) and will send it to <strong>{email}</strong> within 1–2 business days.
          </p>
          <button
            type="button"
            onClick={() => setSubmitted(false)}
            className="mt-6 cursor-pointer rounded-full bg-accent px-7 py-3 font-heading text-base font-bold text-white uppercase hover:bg-accent-600"
          >
            Submit Another Quote
          </button>
        </div>
      ) : (
        <div className="grid grid-cols-1 items-start gap-8 lg:grid-cols-12">
          <form onSubmit={handleSubmit} className="space-y-8 lg:col-span-8">
            {/* Step 1: Patch Type */}
            <section className="stitched-card rounded-3xl bg-white p-6 shadow-sm sm:p-8 dark:bg-neutral-800">
              <div className="flex items-center justify-between gap-2">
                <h2 className="font-heading text-2xl font-bold text-primary-800 uppercase dark:text-white">
                  1. Patch Type
                </h2>
                <span className="text-xs font-semibold text-neutral-500">Min {minQty} patches</span>
              </div>
              <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-3">
                {enabledTypes.map((type) => {
                  const selected = effectivePatchType === type.id
                  return (
                    <button
                      key={type.id}
                      type="button"
                      onClick={() => {
                        setPatchType(type.id)
                        const cfg = enabledCatalogTypes.find((c) => c.id === type.id)
                        const nextMin = cfg?.minQty || PATCH_PRICING_META[type.id]?.defaultMinQty || 10
                        if (qty < nextMin) setQty(nextMin)
                        if (!cfg?.rushAvailable) setRush(false)
                      }}
                      className={`cursor-pointer rounded-2xl border-2 p-3 text-left transition ${
                        selected
                          ? 'border-accent bg-accent/5 ring-2 ring-accent/30'
                          : 'border-neutral-200 hover:border-primary-300 dark:border-neutral-700'
                      }`}
                    >
                      <img src={type.image} alt={type.name} className="mx-auto aspect-square w-20 rounded-xl object-cover" />
                      <p className="mt-2 text-center font-heading text-base font-bold text-primary-800 uppercase dark:text-white">
                        {type.name}
                      </p>
                      <p className="text-center text-xs text-neutral-500">from {type.fromPrice}</p>
                    </button>
                  )
                })}
              </div>
            </section>

            {/* Step 2: Patch Size */}
            <section className="stitched-card rounded-3xl bg-white p-6 shadow-sm sm:p-8 dark:bg-neutral-800">
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <h2 className="font-heading text-2xl font-bold text-primary-800 uppercase dark:text-white">
                  2. Patch Size
                </h2>
                <span className="rounded-full bg-primary-50 px-3 py-1 text-sm font-bold text-primary-800 dark:bg-primary-900 dark:text-primary-200">
                  Calculated Size: {avgSize.toFixed(2)}&quot;
                </span>
              </div>

              <div className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block text-sm font-bold">Width (inches)</label>
                  <select
                    value={width}
                    onChange={(e) => setWidth(e.target.value)}
                    className="w-full rounded-xl border border-neutral-300 bg-white px-3 py-2.5 text-sm dark:border-neutral-700 dark:bg-neutral-900"
                  >
                    {DIMENSIONS.map((d) => (
                      <option key={d} value={d}>
                        {d}&quot;
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="mb-1 block text-sm font-bold">Height (inches)</label>
                  <select
                    value={height}
                    onChange={(e) => setHeight(e.target.value)}
                    className="w-full rounded-xl border border-neutral-300 bg-white px-3 py-2.5 text-sm dark:border-neutral-700 dark:bg-neutral-900"
                  >
                    {DIMENSIONS.map((d) => (
                      <option key={d} value={d}>
                        {d}&quot;
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="mt-4 flex flex-wrap items-center gap-2">
                <span className="text-xs font-bold text-neutral-500 uppercase">Quick Pick:</span>
                {QUICK_SIZES.map((s) => (
                  <button
                    key={s}
                    type="button"
                    onClick={() => {
                      const val = Number(s).toFixed(2)
                      setWidth(val)
                      setHeight(val)
                    }}
                    className={`cursor-pointer rounded-full border px-3.5 py-1 text-sm font-bold transition ${
                      Number(width) === Number(s) && Number(height) === Number(s)
                        ? 'border-primary-600 bg-primary-600 text-white'
                        : 'border-neutral-300 hover:bg-primary-50 dark:border-neutral-700 dark:hover:bg-neutral-700'
                    }`}
                  >
                    {s}&quot;
                  </button>
                ))}
              </div>
            </section>

            {/* Step 3 & 4: Coverage/Finish + Border */}
            <section className="stitched-card rounded-3xl bg-white p-6 shadow-sm sm:p-8 dark:bg-neutral-800">
              {effectivePatchType === 'embroidered' && (
                <div className="mb-7">
                  <h2 className="font-heading text-2xl font-bold text-primary-800 uppercase dark:text-white">
                    3. Embroidery Coverage
                  </h2>
                  <div className="mt-3 grid grid-cols-3 gap-3">
                    {[
                      { id: 'minimum', label: '50% Minimum' },
                      { id: 'moderate', label: '75% Moderate' },
                      { id: 'full', label: '100% Full' },
                    ].map((cov) => (
                      <button
                        key={cov.id}
                        type="button"
                        onClick={() => setCoverage(cov.id)}
                        className={`cursor-pointer rounded-xl border-2 py-3 font-heading text-base font-bold transition ${
                          coverage === cov.id
                            ? 'border-primary-600 bg-primary-50 text-primary-800 dark:bg-primary-900 dark:text-white'
                            : 'border-neutral-200 dark:border-neutral-700'
                        }`}
                      >
                        {cov.label}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {effectivePatchType === 'pvc' && (
                <div className="mb-7">
                  <h2 className="font-heading text-2xl font-bold text-primary-800 uppercase dark:text-white">
                    3. PVC Mold Dimension
                  </h2>
                  <div className="mt-3 grid grid-cols-2 gap-3">
                    {['2D', '3D'].map((mode) => (
                      <button
                        key={mode}
                        type="button"
                        onClick={() => setPvcStyle(mode)}
                        className={`cursor-pointer rounded-xl border-2 p-3 text-left transition ${
                          pvcStyle === mode
                            ? 'border-primary-600 bg-primary-50 text-primary-800 dark:bg-primary-900 dark:text-white'
                            : 'border-neutral-200 dark:border-neutral-700'
                        }`}
                      >
                        <p className="font-heading text-lg font-bold">{mode} Relief</p>
                        <p className="text-xs text-neutral-500">
                          {mode === '2D' ? 'Flat layered levels' : 'Sculpted contoured 3D (+18%)'}
                        </p>
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {effectivePatchType === 'leather' && (
                <div className="mb-7">
                  <h2 className="font-heading text-2xl font-bold text-primary-800 uppercase dark:text-white">
                    3. Leather Material &amp; Imprint
                  </h2>
                  <div className="mt-3 grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                    {Object.entries(LEATHER_VARIANTS).map(([key, variant]) => (
                      <button
                        key={key}
                        type="button"
                        onClick={() => setLeatherVariant(key)}
                        className={`cursor-pointer rounded-xl border-2 px-4 py-3 text-left font-heading text-sm font-bold transition ${
                          leatherVariant === key
                            ? 'border-primary-600 bg-primary-50 text-primary-800 dark:bg-primary-900/60 dark:text-white'
                            : 'border-neutral-200 text-neutral-700 dark:border-neutral-700 dark:text-neutral-200'
                        }`}
                      >
                        {variant.label}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              <h2 className="font-heading text-2xl font-bold text-primary-800 uppercase dark:text-white">
                {effectivePatchType === 'embroidered' || effectivePatchType === 'pvc' || effectivePatchType === 'leather'
                  ? '4. Border'
                  : '3. Border'}
              </h2>
              <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2">
                {enabledBorders.map((b) => (
                  <button
                    key={b.id}
                    type="button"
                    onClick={() => setBorderId(b.id)}
                    className={`cursor-pointer rounded-xl border-2 p-4 text-left transition ${
                      activeBorder?.id === b.id
                        ? 'border-primary-600 bg-primary-50 dark:bg-primary-900/60'
                        : 'border-neutral-200 dark:border-neutral-700'
                    }`}
                  >
                    <div className="flex items-center justify-between">
                      <p className="font-heading text-lg font-bold text-primary-800 dark:text-white">{b.name}</p>
                      <span className="text-xs font-bold text-primary-700 dark:text-primary-300">
                        {b.pricePerPatch > 0 ? `+$${b.pricePerPatch.toFixed(2)}/ea` : 'Free'}
                      </span>
                    </div>
                    <p className="text-xs text-neutral-600 dark:text-neutral-300">{b.note}</p>
                  </button>
                ))}
              </div>
            </section>

            {/* Step 5: Backing */}
            <section className="stitched-card rounded-3xl bg-white p-6 shadow-sm sm:p-8 dark:bg-neutral-800">
              <h2 className="font-heading text-2xl font-bold text-primary-800 uppercase dark:text-white">
                5. Backing
              </h2>
              <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-5">
                {enabledBackings.map((b) => (
                  <button
                    key={b.id}
                    type="button"
                    onClick={() => setBackingId(b.id)}
                    className={`cursor-pointer rounded-xl border-2 p-3 text-left transition ${
                      activeBacking?.id === b.id
                        ? 'border-accent bg-accent/5'
                        : 'border-neutral-200 hover:border-primary-300 dark:border-neutral-700'
                    }`}
                  >
                    <p className="font-heading text-sm font-bold text-primary-800 uppercase dark:text-white">{b.name}</p>
                    <p className="text-[11px] font-bold text-accent-600">
                      {b.pricePerPatch > 0 ? `+$${b.pricePerPatch.toFixed(2)}/patch` : 'Free'}
                    </p>
                  </button>
                ))}
              </div>
            </section>

            {/* Step 6 & 7: Add-ons & Quantity */}
            <section className="stitched-card rounded-3xl bg-white p-6 shadow-sm sm:p-8 dark:bg-neutral-800">
              <h2 className="font-heading text-2xl font-bold text-primary-800 uppercase dark:text-white">
                6. Add-ons
              </h2>
              <div className="mt-3 flex flex-wrap gap-2.5">
                {enabledUpgrades.map((u) => {
                  const checked = selectedUpgrades.includes(u.id)
                  return (
                    <button
                      key={u.id}
                      type="button"
                      onClick={() => toggleUpgrade(u.id)}
                      className={`inline-flex cursor-pointer items-center gap-2 rounded-full border px-4 py-2 text-sm font-semibold transition ${
                        checked
                          ? 'border-primary-600 bg-primary-600 text-white'
                          : 'border-neutral-300 hover:bg-primary-50 dark:border-neutral-700 dark:hover:bg-neutral-700'
                      }`}
                    >
                      {checked && <Check className="size-3.5" />}
                      {u.name} <span className="opacity-80">(+${u.pricePerPatch.toFixed(2)})</span>
                    </button>
                  )
                })}
              </div>

              <div className="mt-7">
                <h2 className="font-heading text-2xl font-bold text-primary-800 uppercase dark:text-white">
                  7. Quantity
                </h2>
                <div className="mt-3 flex flex-wrap items-center gap-3">
                  <input
                    type="number"
                    min={minQty}
                    max={50000}
                    value={effectiveQty}
                    onChange={(e) => setQty(Math.max(minQty, Number(e.target.value) || minQty))}
                    className="w-32 rounded-xl border border-neutral-300 bg-white px-3.5 py-2 font-heading text-lg font-bold dark:border-neutral-700 dark:bg-neutral-900"
                  />
                  <div className="flex flex-wrap gap-2">
                    {QUICK_QTYS.filter((q) => q >= minQty).map((q) => (
                      <button
                        key={q}
                        type="button"
                        onClick={() => setQty(q)}
                        className={`cursor-pointer rounded-full border px-3.5 py-1 text-sm font-bold ${
                          effectiveQty === q
                            ? 'border-accent bg-accent text-white'
                            : 'border-neutral-300 hover:bg-primary-50 dark:border-neutral-700'
                        }`}
                      >
                        {q}
                      </button>
                    ))}
                  </div>
                </div>

                {typeConfig?.rushAvailable && (
                  <label className="mt-4 flex cursor-pointer items-center justify-between gap-4 rounded-2xl border-2 border-accent/40 bg-accent/5 p-4">
                    <div className="flex items-center gap-3">
                      <input
                        type="checkbox"
                        checked={rush}
                        onChange={(e) => setRush(e.target.checked)}
                        className="size-5 accent-accent"
                      />
                      <div>
                        <p className="inline-flex items-center gap-1.5 font-heading text-base font-black text-primary-800 uppercase dark:text-white">
                          <Zap className="size-4 fill-accent text-accent" />
                          Rush Turnaround (5–10 Business Days)
                        </p>
                        <p className="text-xs text-neutral-600 dark:text-neutral-300">
                          Expedited embroidered production &amp; priority air shipping.
                        </p>
                      </div>
                    </div>
                    <span className="font-heading text-sm font-black text-accent-600">
                      +${(typeConfig.rushFeePerPatch || 0.45).toFixed(2)}/ea
                    </span>
                  </label>
                )}
              </div>
            </section>

            {/* Step 8 & 9: Artwork Upload & Design Details */}
            <section className="stitched-card rounded-3xl bg-white p-6 shadow-sm sm:p-8 dark:bg-neutral-800">
              <h2 className="font-heading text-2xl font-bold text-primary-800 uppercase dark:text-white">
                8. Artwork Upload
              </h2>
              <label className="mt-3 flex cursor-pointer flex-col items-center justify-center rounded-2xl border-2 border-dashed border-primary-300 bg-primary-50/40 p-8 text-center transition hover:bg-primary-50 dark:border-primary-700 dark:bg-primary-950/40">
                <Upload className="size-9 text-primary-600 dark:text-primary-300" />
                <span className="mt-2 font-heading text-lg font-bold text-primary-800 dark:text-white">
                  Drop your design or click to browse
                </span>
                <span className="mt-1 text-xs text-neutral-500">
                  JPG, PNG, GIF, WEBP, PDF, AI, EPS, PSD, up to 10MB
                </span>
                <input
                  type="file"
                  multiple
                  accept=".png,.jpg,.jpeg,.webp,.gif,.pdf,.ai,.eps,.psd"
                  className="sr-only"
                  onChange={(e) => handleFiles(e.target.files)}
                />
              </label>

              {fileError && (
                <p role="alert" className="mt-2 rounded-lg border border-red-300 bg-red-50 px-3 py-2 text-xs font-semibold text-red-700 dark:border-red-800 dark:bg-red-950/50 dark:text-red-300">
                  {fileError}
                </p>
              )}

              {files.length > 0 && (
                <ul className="mt-3 space-y-1.5">
                  {files.map((f, i) => (
                    <li key={`${f.name}-${i}`} className="flex items-center justify-between rounded-lg bg-neutral-100 px-3 py-1.5 text-sm dark:bg-neutral-700">
                      <span>
                        {f.name} <span className="text-xs text-neutral-500">({f.sizeKb} KB)</span>
                      </span>
                      <button
                        type="button"
                        onClick={() => setFiles((prev) => prev.filter((_, idx) => idx !== i))}
                        className="text-neutral-400 hover:text-red-500"
                      >
                        <X className="size-4" />
                      </button>
                    </li>
                  ))}
                </ul>
              )}

              <div className="mt-6">
                <label htmlFor="design-notes" className="block font-heading text-2xl font-bold text-primary-800 uppercase dark:text-white">
                  9. Design Details &amp; Special Instructions
                </label>
                <textarea
                  id="design-notes"
                  rows={4}
                  maxLength={2000}
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  placeholder="Tell us about colors, text changes, thread preferences, or anything else our artists should know..."
                  className="mt-2 w-full rounded-xl border border-neutral-300 bg-white p-3.5 text-sm dark:border-neutral-700 dark:bg-neutral-900"
                />
              </div>
            </section>

            {/* Step 10: Contact Details */}
            <section className="stitched-card rounded-3xl bg-white p-6 shadow-sm sm:p-8 dark:bg-neutral-800">
              <h2 className="font-heading text-2xl font-bold text-primary-800 uppercase dark:text-white">
                10. Contact Details
              </h2>
              <div className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block text-sm font-bold">Full Name *</label>
                  <input
                    required
                    type="text"
                    maxLength={100}
                    value={fullName}
                    onChange={(e) => setFullName(e.target.value)}
                    className="w-full rounded-xl border border-neutral-300 bg-white px-3.5 py-2.5 text-sm dark:border-neutral-700 dark:bg-neutral-900"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-sm font-bold">Email *</label>
                  <input
                    required
                    type="email"
                    maxLength={150}
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    className="w-full rounded-xl border border-neutral-300 bg-white px-3.5 py-2.5 text-sm dark:border-neutral-700 dark:bg-neutral-900"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-sm font-bold">Phone Number</label>
                  <input
                    type="tel"
                    maxLength={30}
                    value={phone}
                    onChange={(e) => setPhone(e.target.value)}
                    className="w-full rounded-xl border border-neutral-300 bg-white px-3.5 py-2.5 text-sm dark:border-neutral-700 dark:bg-neutral-900"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-sm font-bold">Company or Organization</label>
                  <input
                    type="text"
                    maxLength={120}
                    value={company}
                    onChange={(e) => setCompany(e.target.value)}
                    className="w-full rounded-xl border border-neutral-300 bg-white px-3.5 py-2.5 text-sm dark:border-neutral-700 dark:bg-neutral-900"
                  />
                </div>
                <div className="sm:col-span-2">
                  <label className="mb-1 block text-sm font-bold">In-Hands Date (optional)</label>
                  <input
                    type="date"
                    value={inHandsDate}
                    onChange={(e) => setInHandsDate(e.target.value)}
                    className="w-full rounded-xl border border-neutral-300 bg-white px-3.5 py-2.5 text-sm sm:w-64 dark:border-neutral-700 dark:bg-neutral-900"
                  />
                </div>
              </div>

              {submitError && (
                <div role="alert" className="mt-5 flex items-start gap-2 rounded-xl border border-red-300 bg-red-50 px-4 py-3 text-sm font-semibold text-red-700 dark:border-red-800 dark:bg-red-950/60 dark:text-red-200">
                  <AlertTriangle className="mt-0.5 size-4 shrink-0" />
                  <span>{submitError}</span>
                </div>
              )}

              <button
                type="submit"
                disabled={submitting || !typeConfig?.enabled}
                className="mt-7 w-full cursor-pointer rounded-full bg-accent py-4 font-heading text-xl font-black tracking-wide text-white uppercase shadow-lg transition hover:bg-accent-600 disabled:cursor-not-allowed disabled:opacity-50"
              >
                {submitting ? 'SUBMITTING...' : 'GET MY FREE QUOTE →'}
              </button>
            </section>
          </form>

          {/* Sticky Right Sidebar */}
          <aside className="space-y-6 lg:sticky lg:top-24 lg:col-span-4">
            <div className="stitched-card rounded-3xl bg-white p-6 shadow-md dark:bg-neutral-800">
              <p className="font-heading text-xs font-black tracking-widest text-accent-600 uppercase">
                LIVE ESTIMATE
              </p>
              <div className="mt-2 flex items-baseline justify-between">
                <span className="font-heading text-lg font-bold text-primary-800 uppercase dark:text-white">
                  {typeConfig?.name || 'Custom'} ({effectiveQty})
                </span>
                <span className="font-heading text-3xl font-black text-primary-800 dark:text-white">
                  ${estimate.totalPrice.toFixed(2)}
                </span>
              </div>
              <p className="text-right text-xs font-semibold text-neutral-500">
                ${estimate.unitPrice.toFixed(2)} each · {avgSize.toFixed(2)}&quot; · {activeBacking?.name || 'Standard'}
              </p>

              <hr className="my-5 border-neutral-200 dark:border-neutral-700" />

              <h2 className="font-heading text-2xl font-black text-primary-800 uppercase dark:text-white">
                WHAT TO EXPECT
              </h2>
              <ol className="mt-5 space-y-5">
                {[
                  {
                    n: 1,
                    title: 'We draw your proof',
                    desc: '1–2 business days by an artist, never automated.',
                  },
                  {
                    n: 2,
                    title: 'Revisions are free',
                    desc: 'Unlimited changes until approved.',
                  },
                  {
                    n: 3,
                    title: 'No obligation',
                    desc: 'You pay only after approving your proof.',
                  },
                ].map((item) => (
                  <li key={item.n} className="flex items-start gap-3.5">
                    <span className="grid size-8 shrink-0 place-items-center rounded-full bg-accent font-heading text-base font-black text-white">
                      {item.n}
                    </span>
                    <div>
                      <p className="font-heading text-lg font-bold text-primary-800 dark:text-white">
                        {item.title}
                      </p>
                      <p className="text-sm text-neutral-600 dark:text-neutral-300">{item.desc}</p>
                    </div>
                  </li>
                ))}
              </ol>
            </div>

            <div className="rounded-3xl bg-primary-800 p-6 text-white shadow-md">
              <h3 className="font-heading text-xl font-black uppercase">NEED HELP?</h3>
              <p className="mt-1 text-sm text-primary-100">
                Talk directly with a Patch4Ever specialist in Austin, TX.
              </p>
              <div className="mt-4 space-y-2.5 text-sm font-bold">
                <a href={CONTACT.phoneHref} className="flex items-center gap-2.5 text-white no-underline hover:text-accent-300">
                  <Phone className="size-4 text-accent" />
                  {CONTACT.phone}
                </a>
                <a href={`mailto:${CONTACT.email}`} className="flex items-center gap-2.5 text-white no-underline hover:text-accent-300">
                  <Mail className="size-4 text-accent" />
                  {CONTACT.email}
                </a>
              </div>
            </div>
          </aside>
        </div>
      )}
    </main>
  )
}
