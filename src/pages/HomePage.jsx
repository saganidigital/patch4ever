import { useState } from 'react'
import { Link } from 'react-router-dom'
import {
  ArrowRight,
  Check,
  Mail,
  Phone,
  Play,
  Star,
  Zap,
} from 'lucide-react'
import SplitPillCTA from '../components/SplitPillCTA'
import StyleIcon from '../components/StyleIcon'
import { MaskedText, RevealBlock } from '../components/TextReveal'
import { ASSETS } from '../data/assets'
import { lookupUnitPrice } from '../data/pricingData'
import {
  ALL_PATCH_STYLES_ALPHA,
  BLOG_POSTS,
  CONTACT,
  PATCH_TYPES,
  PROCESS_STEPS,
  PURPOSES,
  REVIEWS,
  TRUSTED_CLIENTS,
  VALUE_PROPS,
  WHY_CHOOSE_ROWS,
} from '../data/siteData'

function FiveStars({ className = 'size-5 fill-accent text-accent' }) {
  return (
    <div className="flex items-center gap-0.5" aria-label="Rated 5 out of 5">
      {[0, 1, 2, 3, 4].map((i) => (
        <Star key={i} className={className} />
      ))}
    </div>
  )
}

const BACKING_SPECS = [
  {
    id: 'iron-on',
    label: 'Iron-On',
    badge: 'Most Popular',
    summary: 'Heat-activated adhesive melts cleanly into cotton, denim, and canvas in ~30 seconds.',
    bestFor: 'Jackets, hoodies, totes & casual caps',
  },
  {
    id: 'velcro',
    label: 'Velcro',
    badge: 'Tactical',
    summary: 'Stitched hook-and-loop backing lets crews swap patches across vests, packs, and hats.',
    bestFor: 'Tactical gear, morale patches & uniforms',
  },
  {
    id: 'sew-on',
    label: 'Sew-On',
    badge: 'Permanent',
    summary: 'Clean unbacked twill or canvas ready for commercial industrial stitching.',
    bestFor: 'Heavy workwear, leather & fire gear',
  },
  {
    id: 'merrowed',
    label: 'Merrowed Edge',
    badge: 'Border',
    summary: 'Thick raised overlock stitch wraps circles, ovals, squares, and classic shields.',
    bestFor: 'Classic geometric & crest patches',
  },
  {
    id: 'hot-cut',
    label: 'Laser Hot-Cut',
    badge: 'Border',
    summary: 'Precision heat-sealed flat edge follows intricate die-cut silhouettes cleanly.',
    bestFor: 'Custom shapes, mascots & sharp corners',
  },
]

const ESTIMATOR_TYPES = [
  { id: 'embroidered', label: 'Embroidered', minQty: 10 },
  { id: 'woven', label: 'Woven', minQty: 10 },
  { id: 'pvc', label: 'PVC', minQty: 50 },
  { id: 'printed', label: 'Printed', minQty: 10 },
  { id: 'leather', label: 'Leather', minQty: 25 },
]

export default function HomePage() {
  const featuredPost = BLOG_POSTS[0]
  const secondaryPosts = BLOG_POSTS.slice(1)
  const [activeSpecId, setActiveSpecId] = useState('iron-on')
  const [estType, setEstType] = useState('embroidered')
  const [estSize, setEstSize] = useState(3)
  const [estQty, setEstQty] = useState(100)

  const activeSpec = BACKING_SPECS.find((s) => s.id === activeSpecId) || BACKING_SPECS[0]
  const activeTypeMeta = ESTIMATOR_TYPES.find((t) => t.id === estType) || ESTIMATOR_TYPES[0]
  const effectiveQty = Math.max(activeTypeMeta.minQty, estQty)
  const estUnitPrice = lookupUnitPrice({
    patchType: estType,
    coverage: 'moderate',
    sizeInches: estSize,
    qty: effectiveQty,
  })
  const estTotal = (estUnitPrice * effectiveQty).toFixed(2)

  return (
    <main id="content" className="relative overflow-x-clip">
      {/* SECTION 1: Hero Banner + BUILD YOUR PERFECT PATCH 6-Card Grid */}
      <div className="relative isolate -mt-[calc(6rem+var(--below-main-nav-height,2.5rem))] overflow-x-clip pt-[calc(6rem+var(--below-main-nav-height,2.5rem))] pb-14">
        {/* Background photo + subtle blur + teal gradient overlay */}
        <img
          src={ASSETS.wallOPatches}
          alt=""
          aria-hidden="true"
          className="absolute inset-0 -z-20 size-full scale-[1.03] object-cover object-center blur-[2.5px]"
        />
        <div
          aria-hidden="true"
          className="absolute inset-0 -z-10 bg-linear-to-b from-primary-950/65 via-primary-900/55 to-primary-700/75 dark:from-primary-950/75 dark:via-primary-950/65 dark:to-primary-950/90"
        />

        <div className="mx-auto max-w-7xl px-4 pt-6 sm:px-6 lg:pt-10">
          {/* 2-Column Hero Grid (Image first + centered copy + full-width CTAs on mobile) */}
          <div className="grid grid-cols-1 items-center gap-7 lg:grid-cols-12 lg:gap-6">
            <div className="order-2 text-center lg:order-1 lg:col-span-6 lg:text-left">
              <h1 className="m-0 font-heading text-[clamp(2.75rem,4.5vw,4.25rem)] leading-[0.94] font-bold tracking-[-0.01em] text-white drop-shadow-[0_2px_10px_rgb(0_0_0/0.35)]">
                <MaskedText as="span" text="Custom patches." delay={40} wordStep={55} immediate className="block" />
                <MaskedText as="span" text="Built to outlast." delay={140} wordStep={55} immediate className="block" />
                <RevealBlock as="span" variant="fade-up" delay={240} immediate className="hero-deadline-underline mt-1 text-accent">
                  Proofed before you pay.
                </RevealBlock>
              </h1>

              <RevealBlock
                as="p"
                variant="blur-up"
                delay={320}
                immediate
                className="mx-auto mt-7 max-w-lg text-lg leading-relaxed text-white/95 sm:text-xl lg:mx-0"
              >
                Factory-direct embroidered, woven, PVC, and leather patches for uniforms, merch drops, and field gear—with free artwork revisions.
              </RevealBlock>

              <RevealBlock
                variant="scale-up"
                delay={400}
                immediate
                className="mt-7 flex flex-col items-stretch gap-3.5 sm:flex-row sm:flex-wrap sm:items-center sm:justify-center lg:justify-start"
              >
                <Link
                  to="/make-your-own-patches"
                  className="hero-cta inline-flex min-h-14 w-full items-center justify-center gap-2 rounded-md bg-accent px-6 font-heading text-xl font-bold text-white no-underline shadow-lg transition-colors hover:bg-accent-600 sm:w-auto"
                >
                  Create Your Patches
                  <ArrowRight className="hero-cta-arrow size-5" />
                </Link>

                <Link
                  to="/rush-patches"
                  className="hero-cta-rush inline-flex min-h-14 w-full items-center justify-center gap-2.5 rounded-md bg-white px-6 font-heading text-xl font-bold text-primary-900 no-underline shadow-lg transition-colors hover:bg-primary-50 sm:w-auto"
                >
                  <Zap className="hero-cta-bolt size-5 fill-accent text-accent" />
                  Need them fast?
                </Link>
              </RevealBlock>
            </div>

            <div className="order-1 lg:order-2 lg:col-span-6">
              <div className="drop-shadow-[0_22px_24px_rgba(0,0,0,0.45)]">
                <img
                  src={ASSETS.miscPatchStyles}
                  alt="A custom cluster of five Patch4Ever patches: a round navy-and-orange mountain compass, a lightning bolt and pine flame, an olive-and-gold tactical crest, a hexagonal leather bear patch, and a burgundy campout oval."
                  title="Custom Patch4Ever Patch Styles"
                  className="mx-auto h-auto w-full max-w-[340px] sm:max-w-md lg:max-w-[40rem]"
                />
              </div>
            </div>
          </div>

          {/* Rule-flanked Divider Heading */}
          <h2 className="mt-10 flex items-center gap-4 font-heading text-base font-medium tracking-[0.14em] whitespace-nowrap text-white uppercase sm:gap-6 sm:text-xl sm:tracking-[0.2em] lg:text-2xl before:h-px before:flex-1 before:bg-white/40 after:h-px after:flex-1 after:bg-white/40">
            SELECT YOUR PATCH CONSTRUCTION
          </h2>

          {/* 6 Stitched Patch Type Cards (3x2 compact grid on mobile, 6-col on desktop) */}
          <div className="mt-8 grid grid-cols-3 gap-x-4 gap-y-9 lg:grid-cols-6 lg:gap-6">
            {PATCH_TYPES.map((type) => (
              <Link key={type.id} to={type.href} className="patch-type-link group">
                <div
                  className="patch-type-patch mx-auto aspect-square w-full max-w-[186px] !p-2 sm:!p-3"
                  style={{ transform: `rotate(${type.tilt})` }}
                >
                  <img
                    src={type.image}
                    alt={`${type.name} patches`}
                    className="size-full rounded-lg object-cover sm:rounded-xl"
                  />
                  <span className="patch-type-tag !px-2 !text-[11px] sm:!px-2.5 sm:!text-[13px]">As low as {type.fromPrice}</span>
                </div>
                <span className="mt-4 block font-heading text-lg font-bold tracking-tight text-white sm:mt-5 sm:text-2xl">
                  {type.name}
                </span>
              </Link>
            ))}
          </div>
        </div>
      </div>

      {/* SECTION 2: Value Proposition Trust Strip */}
      <section className="relative z-10 bg-neutral-50 shadow-md dark:bg-neutral-800">
        <ul className="mx-auto flex w-fit max-w-7xl flex-col items-start justify-center gap-x-8 gap-y-2.5 px-4 py-4 font-heading text-base font-bold text-primary-600 sm:w-auto sm:flex-row sm:flex-wrap sm:items-center sm:py-3 sm:text-lg xl:gap-x-10 2xl:text-xl dark:text-white">
          {VALUE_PROPS.map((label) => (
            <li key={label} className="flex items-center gap-2.5 whitespace-nowrap">
              <Star className="size-5 shrink-0 fill-accent-600 text-accent-600 dark:fill-accent-400 dark:text-accent-400" />
              <span>{label}</span>
            </li>
          ))}
        </ul>
      </section>

      {/* SECTION 2B: Trusted by Top Organizations (Moved up for immediate social proof) */}
      <section className="overflow-hidden border-b border-primary-100 bg-white py-12 shadow-sm dark:border-neutral-800 dark:bg-neutral-800/50">
        <div className="mx-auto max-w-4xl px-4 text-center sm:px-6">
          <MaskedText
            as="h2"
            text="Trusted by Crews, Brands & Organizations"
            delay={0}
            wordStep={50}
            className="font-heading text-3xl leading-tight font-bold text-balance text-primary md:text-4xl dark:text-accent"
          />
          <RevealBlock as="p" variant="fade-up" delay={140} className="mt-2 text-sm text-neutral-600 sm:text-base dark:text-neutral-300">
            From emergency responders and outdoor outfitters to national teams and merch studios.
          </RevealBlock>
        </div>

        <div className="marquee-wrapper mt-8 overflow-hidden py-2">
          <div className="marquee-track">
            {[...TRUSTED_CLIENTS, ...TRUSTED_CLIENTS].map((client, idx) => (
              <div
                key={`${client.name}-${idx}`}
                className="client-patch"
                style={{ transform: `rotate(${client.tilt})` }}
              >
                <span className="client-patch-stitch" aria-hidden="true" />
                <img
                  src={client.src}
                  alt={client.name}
                  className="max-h-20 w-auto max-w-[10.5rem] object-contain"
                />
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* SECTION 3: Welcome to Patch4Ever + Choose Your Patch Type + Backing & Border Explorer */}
      <section className="mx-auto max-w-7xl px-4 pb-16 pt-12 sm:px-6">
        <div className="grid grid-cols-1 items-start gap-12 lg:grid-cols-12">
          {/* Left Column — Editorial Masked Rise + Stitched Accent Showcase */}
          <div className="lg:col-span-6">
            <MaskedText
              as="h2"
              text="Welcome to Patch4Ever"
              delay={0}
              wordStep={55}
              className="m-0 font-heading text-5xl leading-none font-black text-primary-700 md:text-6xl dark:text-primary-300"
            />
            <MaskedText
              as="p"
              text="Precision-crafted custom patches"
              delay={180}
              wordStep={45}
              className="mt-2 font-heading text-3xl font-bold text-primary-600 dark:text-primary-400"
            />

            <div className="mt-6 space-y-4 text-base leading-relaxed text-neutral-700 dark:text-neutral-200">
              <RevealBlock as="p" variant="blur-up" delay={260}>
                We manufacture custom patches built for real-world wear—whether you’re outfitting fire and police units, workwear fleets, sports rosters, or retail headwear. Choose from{' '}
                <Link to="/embroidered-patches" className="stitched-inline-link font-semibold text-primary-700 hover:text-primary-600 dark:text-primary-300 dark:hover:text-primary-200">
                  custom embroidered patches
                </Link>
                ,{' '}
                <Link to="/iron-on-patches" className="stitched-inline-link font-semibold text-primary-700 hover:text-primary-600 dark:text-primary-300 dark:hover:text-primary-200">
                  iron-on patches
                </Link>
                , woven, molded PVC, dye-sublimated printed, and laser-engraved leather. Put them anywhere from{' '}
                <Link to="/jacket-patches" className="stitched-inline-link font-semibold text-primary-700 hover:text-primary-600 dark:text-primary-300 dark:hover:text-primary-200">
                  custom jacket patches
                </Link>{' '}
                to{' '}
                <Link to="/velcro-patches" className="stitched-inline-link font-semibold text-primary-700 hover:text-primary-600 dark:text-primary-300 dark:hover:text-primary-200">
                  removable Velcro patches
                </Link>{' '}
                that swap cleanly between uniforms and packs.
              </RevealBlock>
              <RevealBlock as="p" variant="blur-up" delay={360}>
                Every order begins with a complimentary digital proof and unlimited revisions—you pay only after you sign off. Minimums start at 10 pieces, with free continental US shipping.
              </RevealBlock>
            </div>

            <RevealBlock
              as="div"
              variant="stitch-line"
              delay={440}
              aria-hidden="true"
              className="mt-7 border-t border-dashed border-primary-200 dark:border-primary-800"
            />

            <RevealBlock variant="scale-up" delay={500} className="pt-6">
              <p className="mb-4 font-heading text-xl font-bold text-primary-800 dark:text-white">
                Send us your design and get a free proof.
              </p>
              <SplitPillCTA />
            </RevealBlock>
          </div>

          {/* Right Column */}
          <div className="space-y-8 lg:col-span-6">
            {/* CHOOSE YOUR PATCH TYPE Card */}
            <div className="stitched-card rounded-3xl bg-white p-6 shadow-md sm:p-7 dark:bg-neutral-800">
              <h3 className="font-heading text-xl font-bold text-primary-800 uppercase dark:text-primary-200">
                CHOOSE YOUR PATCH TYPE
              </h3>

              <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-3">
                {[PATCH_TYPES[0], PATCH_TYPES[1], PATCH_TYPES[2], PATCH_TYPES[3], PATCH_TYPES[5], PATCH_TYPES[4]].map(
                  (type) => (
                    <Link
                      key={type.id}
                      to={type.href}
                      className="group flex items-center gap-3 rounded-2xl p-1.5 no-underline transition-colors hover:bg-primary-50 dark:hover:bg-white/5"
                    >
                      <img
                        src={type.image}
                        alt={type.name}
                        className="size-12 shrink-0 rounded-xl bg-white object-cover shadow-xs ring-1 ring-neutral-900/10 sm:size-14"
                      />
                      <div>
                        <span className="block font-heading text-base font-bold leading-tight text-primary-800 group-hover:text-primary-600 dark:text-white">
                          {type.name}
                        </span>
                        <span className="block text-xs text-neutral-500 dark:text-neutral-400">
                          from {type.fromPrice}
                        </span>
                      </div>
                    </Link>
                  ),
                )}
              </div>

              <div className="mt-5 flex flex-wrap items-center gap-2 border-t border-dashed border-primary-100 pt-4 text-sm text-neutral-600 dark:border-primary-800 dark:text-neutral-300">
                <span>Starting prices are for bulk orders.</span>
                <Link
                  to="/pricing"
                  className="font-semibold text-primary-700 underline decoration-primary-300 underline-offset-4 hover:decoration-primary-600 dark:text-primary-300"
                >
                  Compare all prices
                </Link>
              </div>
            </div>

            {/* Interactive Backing & Border Quick-Compare */}
            <div className="stitched-card rounded-3xl bg-white p-6 shadow-md sm:p-7 dark:bg-neutral-800">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="font-heading text-xl font-bold text-primary-800 uppercase dark:text-primary-200">
                  COMPARE BACKINGS &amp; BORDERS
                </h3>
                <span className="rounded-full bg-accent/15 px-2.5 py-0.5 font-heading text-xs font-bold text-accent-700 uppercase dark:text-accent-300">
                  {activeSpec.badge}
                </span>
              </div>

              <div className="mt-4 flex flex-wrap gap-2" role="tablist" aria-label="Patch backing and border options">
                {BACKING_SPECS.map((spec) => {
                  const selected = spec.id === activeSpec.id
                  return (
                    <button
                      key={spec.id}
                      type="button"
                      role="tab"
                      aria-selected={selected}
                      onClick={() => setActiveSpecId(spec.id)}
                      className={`cursor-pointer rounded-full px-3.5 py-1.5 font-heading text-xs font-bold uppercase tracking-wide transition ${
                        selected
                          ? 'bg-primary-700 text-white shadow-sm dark:bg-accent'
                          : 'bg-neutral-100 text-neutral-700 hover:bg-primary-50 dark:bg-neutral-700 dark:text-neutral-200'
                      }`}
                    >
                      {spec.label}
                    </button>
                  )
                })}
              </div>

              <div className="mt-4 rounded-2xl border border-dashed border-primary-200 bg-primary-50/60 p-4 dark:border-primary-800 dark:bg-neutral-900/60">
                <p className="text-sm leading-relaxed text-neutral-800 dark:text-neutral-100">{activeSpec.summary}</p>
                <p className="mt-2 text-xs font-semibold text-primary-700 dark:text-primary-300">
                  Best for: <span className="text-neutral-700 dark:text-neutral-200">{activeSpec.bestFor}</span>
                </p>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* SECTION 4: Patched Hats Promo Band */}
      <aside className="hats-promo">
        <div className="hats-promo-band">
          <div className="mx-auto grid max-w-6xl grid-cols-1 items-center gap-12 px-4 sm:px-6 lg:grid-cols-12">
            <div className="relative -mt-28 lg:col-span-6 lg:-my-12">
              <img
                src={ASSETS.hatHero}
                alt="Three distinct styles of custom patched hats: a rust-terracotta 5-panel performance rope cap with a circular lighthouse compass patch, a charcoal wool-blend flat-brim snapback with a hexagonal leather mountain bear patch, and a burgundy corduroy dad cap with an oval pine tree and campfire patch."
                className="hats-promo-photo mx-auto h-auto w-full max-w-xl"
              />
              <div className="hats-promo-stamp">
                <span className="block font-heading text-[11px] font-bold tracking-wider text-primary-700 uppercase">
                  HATS FROM
                </span>
                <span className="block font-heading text-3xl leading-none font-black text-primary-800">
                  $20
                </span>
              </div>
            </div>

            <div className="text-center lg:col-span-6 lg:text-left">
              <MaskedText
                as="h2"
                text="YOUR PATCH. YOUR HATS. ONE ORDER."
                delay={0}
                wordStep={48}
                className="font-heading text-5xl leading-[0.95] font-black text-balance text-white uppercase md:text-6xl"
              />
              <RevealBlock as="p" variant="blur-up" delay={200} className="mx-auto mt-5 max-w-lg text-lg leading-relaxed text-primary-50 lg:mx-0">
                Add caps and trucker hats to the same cart as your patches. Pick a style, a color and how many you need, and check out once.
              </RevealBlock>
              <RevealBlock variant="scale-up" delay={300}>
                <Link
                  to="/hat-patches#patched-hats-heading"
                  className="mt-8 inline-flex min-h-12 items-center gap-2 rounded-full border-2 border-white/30 bg-accent px-8 py-2.5 font-heading text-xl font-bold text-white uppercase no-underline shadow-lg transition hover:bg-accent-600"
                >
                  SHOP HATS →
                </Link>
              </RevealBlock>
            </div>
          </div>
        </div>
      </aside>

      {/* SECTION 5: We Make Custom Patches for Every Purpose + FIND YOUR PATCH STYLE */}
      <section className="mx-auto max-w-7xl px-4 pb-12 pt-16 sm:px-6">
        <div className="mx-auto max-w-4xl text-center">
          <MaskedText
            as="h2"
            text="Engineered for Uniforms, Brands & Crews"
            delay={0}
            wordStep={40}
            className="m-0 font-heading text-4xl leading-tight font-bold text-balance text-primary md:text-5xl dark:text-accent"
          />
          <RevealBlock as="p" variant="blur-up" delay={180} className="mt-4 text-base leading-relaxed text-neutral-700 sm:text-lg dark:text-neutral-300">
            Whether you need rugged uniform insignia, retail-ready headwear emblems, or limited-run event keepsakes, Patch4Ever pairs durable materials with artist-checked digital proofs.
          </RevealBlock>
        </div>

        <div className="mt-12 grid grid-cols-1 items-start gap-12 lg:grid-cols-12">
          {/* Left 4 Purpose Feature Blocks */}
          <div className="space-y-8 lg:col-span-6">
            {PURPOSES.map((item, idx) => (
              <RevealBlock key={item.title} variant="fade-up" delay={idx * 80} className="flex items-start gap-5">
                <div className="grid size-16 shrink-0 place-items-center rounded-2xl border-2 border-dashed border-primary-300 bg-primary-50 text-primary-700 shadow-sm dark:border-primary-700 dark:bg-primary-900/50 dark:text-accent-400">
                  <StyleIcon name={item.icon} className="size-7" />
                </div>
                <div>
                  <h3 className="font-heading text-2xl leading-tight font-bold text-primary-700 dark:text-primary-300">
                    {item.title}
                  </h3>
                  <p className="mt-2 text-base leading-relaxed text-neutral-700 dark:text-neutral-300">
                    {item.body}
                  </p>
                </div>
              </RevealBlock>
            ))}
          </div>

          {/* Right FIND YOUR PATCH STYLE Card */}
          <div className="lg:col-span-6">
            <div className="stitched-card rounded-3xl bg-white p-6 shadow-md sm:p-8 dark:bg-neutral-800">
              <h3 className="font-heading text-2xl font-bold text-primary-800 uppercase dark:text-primary-200">
                FIND YOUR PATCH STYLE
              </h3>

              <div className="mt-5 grid grid-cols-1 gap-x-6 gap-y-1.5 sm:grid-cols-2">
                {ALL_PATCH_STYLES_ALPHA.map((style) => (
                  <Link
                    key={style.href}
                    to={style.href}
                    className="group -mx-2 flex items-center gap-3 rounded-xl px-2 py-1.5 font-semibold text-neutral-900 no-underline transition hover:bg-primary-50 dark:text-neutral-100 dark:hover:bg-white/5"
                  >
                    <span className="grid size-8 shrink-0 place-items-center rounded-full bg-primary-50 text-primary-700 transition group-hover:bg-primary-600 group-hover:text-white dark:bg-primary-900 dark:text-primary-200">
                      <StyleIcon name={style.icon} className="size-4" />
                    </span>
                    <span className="text-sm sm:text-[15px]">{style.name}</span>
                  </Link>
                ))}
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* SECTION 6: Ordering Custom Patches is as easy as 1-2-3! */}
      <section className="bg-white py-20 shadow-sm md:py-24 dark:bg-neutral-800/50">
        <div className="mx-auto max-w-7xl px-4 sm:px-6">
          <div className="mx-auto max-w-3xl text-center">
            <MaskedText
              as="h2"
              text="From Sketch to Stitch in Three Clear Steps"
              delay={0}
              wordStep={40}
              className="m-0 font-heading text-4xl leading-tight font-bold text-balance text-primary md:text-5xl dark:text-accent"
            />
            <RevealBlock as="p" variant="blur-up" delay={180} className="mt-4 text-base leading-relaxed text-neutral-700 sm:text-lg dark:text-neutral-300">
              No complicated tooling forms or guesswork. Send your artwork, approve your digital proof, and we handle production and delivery.
            </RevealBlock>
          </div>

          <div className="ordering-steps mt-14 grid grid-cols-1 gap-10 md:grid-cols-3">
            {PROCESS_STEPS.map((step, idx) => (
              <RevealBlock key={step.num} variant="fade-up" delay={idx * 100} className="relative z-10 flex flex-col">
                <Link to={step.num === 3 ? '/order' : '/quote'} className="group block no-underline">
                  <div className="mobile-straight relative" style={{ transform: `rotate(${step.tilt})` }}>
                    <span className="absolute -left-3 -top-4 z-20 grid size-11 place-items-center rounded-full bg-accent font-heading text-2xl font-black text-white shadow-md ring-4 ring-white transition-transform group-hover:scale-110 dark:ring-neutral-900">
                      {step.num}
                    </span>
                    <img
                      src={step.image}
                      alt={step.alt}
                      className="aspect-[16/10] w-full rounded-2xl bg-neutral-900 object-cover shadow-[0_2px_4px_rgba(0,0,0,0.08),0_20px_36px_-18px_rgba(0,0,0,0.45)] ring-4 ring-white transition-transform group-hover:scale-[1.01] dark:ring-neutral-800"
                    />
                  </div>
                  <h3 className="mt-7 font-heading text-2xl leading-tight font-bold text-primary-700 group-hover:text-accent-600 dark:text-white dark:group-hover:text-accent-300">
                    <span className="block">{step.headingPrefix}</span>
                    <span>{step.title}</span>
                  </h3>
                </Link>
                <p className="mt-2.5 text-base leading-relaxed text-neutral-700 dark:text-neutral-300">
                  {step.body}
                </p>
              </RevealBlock>
            ))}
          </div>

          <div className="mt-14 text-center">
            <p className="mb-4 font-heading text-xl font-bold text-neutral-900 dark:text-white">
              Start with step one today.
            </p>
            <SplitPillCTA />
          </div>
        </div>
      </section>

      {/* SECTION 7: 100% Quality Guarantee Full-Width Teal Banner */}
      <aside className="guarantee-banner-bg overflow-x-clip border-y-4 border-primary-800 py-12 text-white md:py-14">
        <div className="mx-auto grid max-w-6xl grid-cols-1 items-center gap-10 px-4 sm:px-6 md:grid-cols-12">
          <RevealBlock variant="blur-up" delay={40} className="text-center md:col-span-8 md:text-left">
            <h2 className="font-heading text-3xl leading-tight font-bold text-balance drop-shadow-md md:text-4xl">
              Backed by Our Studio Artists and{' '}
              <span className="text-accent">100% Quality Replacement Guarantee</span>
            </h2>
            <p className="mt-3 text-base text-primary-50">
              If you have questions, feel free to contact us via our contact form, email us, or call us toll-free.
            </p>
            <div className="mt-6 flex flex-col items-center gap-3 sm:flex-row sm:flex-wrap sm:justify-center md:justify-start">
              <a
                href={CONTACT.phoneHref}
                className="inline-flex items-center gap-2 rounded-full bg-accent px-6 py-2.5 font-heading text-lg font-semibold tracking-wide text-white no-underline shadow-md transition hover:bg-accent-600"
              >
                <Phone className="hidden size-4 md:inline-block" />
                {CONTACT.phone}
              </a>
              <a
                href={`mailto:${CONTACT.email}`}
                className="inline-flex items-center gap-2 rounded-full border border-white/35 bg-white/10 px-6 py-2.5 font-heading text-lg font-semibold tracking-wide text-white no-underline transition hover:bg-white/20"
              >
                <Mail className="hidden size-4 md:inline-block" />
                {CONTACT.email}
              </a>
              <Link
                to="/contact"
                className="inline-flex items-center gap-2 rounded-full border border-white/35 bg-white/10 px-6 py-2.5 font-heading text-lg font-semibold tracking-wide text-white no-underline transition hover:bg-white/20"
              >
                Contact form
              </Link>
            </div>
          </RevealBlock>

          <div className="md:col-span-4">
            <img
              src={ASSETS.lowPricesWhite}
              alt="Low Prices Guaranteed Every Day"
              title="At Patch4Ever.com we always guarantee the lowest price"
              className="guarantee-badge mx-auto w-52 drop-shadow-xl md:w-64"
            />
          </div>
        </div>
      </aside>

      {/* SECTION 8: Why Choose Patch4Ever.com? */}
      <section className="mx-auto max-w-6xl px-4 py-16 sm:px-6">
        <MaskedText
          as="h2"
          text="Why Teams Choose Patch4Ever"
          delay={0}
          wordStep={50}
          className="m-0 text-center font-heading text-4xl leading-tight font-bold text-balance text-primary md:text-5xl dark:text-accent"
        />

        <div className="mt-12 space-y-16">
          {WHY_CHOOSE_ROWS.map((row, idx) => {
            const isEven = idx % 2 === 1
            return (
              <div
                key={row.title}
                className="grid grid-cols-1 items-center gap-8 md:grid-cols-12 md:gap-12"
              >
                <div className={`md:col-span-5 ${isEven ? 'md:order-2' : ''}`}>
                  <img
                    src={row.image}
                    alt={row.alt}
                    style={{ transform: `rotate(${isEven ? '3deg' : '-3deg'})` }}
                    className="mobile-straight mx-auto w-64 rounded-2xl bg-white p-2 shadow-[0_2px_4px_rgba(0,0,0,0.08),0_20px_36px_-18px_rgba(0,0,0,0.45)] md:w-full max-w-[330px] dark:bg-neutral-800"
                  />
                </div>
                <RevealBlock variant="blur-up" delay={100} className={`md:col-span-7 ${isEven ? 'md:order-1' : ''}`}>
                  <h3 className="font-heading text-3xl leading-tight font-bold text-primary-700 dark:text-primary-300">
                    {row.title}
                  </h3>
                  <div className="mt-4 space-y-3 text-base leading-relaxed text-neutral-700 dark:text-neutral-300">
                    {row.paragraphs.map((p, i) => (
                      <p key={i}>{p}</p>
                    ))}
                  </div>
                </RevealBlock>
              </div>
            )
          })}
        </div>
      </section>

      {/* SECTION 9: What Our Customers Say (Trustpilot Grid) */}
      <section className="mx-auto max-w-7xl px-4 py-16 sm:px-6 md:py-20">
        <div className="text-left md:text-center">
          <MaskedText
            as="h2"
            text="Verified Feedback From Crews & Creators"
            delay={0}
            wordStep={50}
            className="font-heading text-4xl leading-tight font-bold text-balance text-primary md:text-5xl dark:text-accent"
          />
          <RevealBlock as="p" variant="fade-up" delay={160} className="mt-2 text-base text-neutral-600 dark:text-neutral-300">
            Real feedback from firehouses, outdoor brands, and custom apparel teams.
          </RevealBlock>
        </div>

        <div className="mt-10 grid grid-cols-1 gap-6 md:grid-cols-2 lg:grid-cols-3">
          {REVIEWS.map((review, idx) => (
            <RevealBlock
              key={review.author}
              as="article"
              variant="fade-up"
              delay={(idx % 3) * 80}
              className="stitched-card flex flex-col justify-between rounded-2xl bg-white p-7 shadow-md dark:bg-neutral-800"
            >
              <div>
                <FiveStars className="size-4 fill-accent text-accent" />
                <p className="mt-4 text-base leading-relaxed text-neutral-700 dark:text-neutral-200">
                  {review.quote}
                </p>
              </div>
              <div className="mt-5 flex items-center justify-between gap-3">
                <p className="font-heading text-base font-bold text-primary-800 dark:text-white">
                  {review.author}
                </p>
                <span className="rounded-full bg-primary-50 px-3 py-1 text-xs font-semibold text-primary-800 dark:bg-primary-900 dark:text-primary-200">
                  Verified Order
                </span>
              </div>
            </RevealBlock>
          ))}
        </div>

        <div className="mt-10 text-center">
          <Link
            to="/reviews"
            className="inline-flex min-h-12 items-center gap-2 rounded-full bg-primary-700 px-7 py-3 font-heading text-lg font-bold text-white uppercase no-underline shadow-md transition hover:bg-primary-800"
          >
            READ MORE CUSTOMER REVIEWS →
          </Link>
        </div>
      </section>

      {/* SECTION 10: CRAFTED FOR CREWS, CLUBS & BRANDS + Interactive Hang-Tag Price Estimator */}
      <section className="relative isolate overflow-clip bg-primary-800 py-20 text-white md:py-24 dark:bg-primary-950">
        <div className="mx-auto grid max-w-6xl grid-cols-1 items-center gap-12 px-4 sm:px-6 lg:grid-cols-12">
          <RevealBlock variant="blur-up" delay={40} className="lg:col-span-6">
            <h2 className="font-heading text-4xl leading-[1.02] font-black tracking-tight text-balance uppercase sm:text-5xl">
              CRAFTED FOR CREWS, CLUBS &amp; <span className="text-accent">BRANDS</span>
            </h2>
            <p className="mt-4 max-w-xl text-base leading-relaxed text-primary-100 sm:text-lg">
              Every order is drawn by our artists, proofed before production, and backed by a replacement guarantee. Estimate your unit price on the right.
            </p>

            <div className="mt-8 grid grid-cols-1 gap-6 sm:grid-cols-2">
              {[
                {
                  title: 'Free artwork & proofs',
                  desc: 'Our artists draw your patch and revise it free until you approve it.',
                },
                {
                  title: 'Zero setup fees',
                  desc: 'Transparent tier pricing with no hidden digitizing charges.',
                },
                {
                  title: 'Free US shipping',
                  desc: 'Complimentary ground shipping on continental US orders.',
                },
                {
                  title: '100% quality guarantee',
                  desc: 'Free replacement if any patch arrives with a production defect.',
                },
              ].map((feat) => (
                <div key={feat.title} className="flex items-start gap-3">
                  <span className="mt-0.5 grid size-5 shrink-0 place-items-center rounded-full bg-accent text-white">
                    <Check className="size-3.5 stroke-[3]" />
                  </span>
                  <div>
                    <h3 className="font-heading text-lg font-bold text-white">{feat.title}</h3>
                    <p className="mt-0.5 text-sm leading-relaxed text-primary-100/90">{feat.desc}</p>
                  </div>
                </div>
              ))}
            </div>

            <div className="mt-9 flex flex-wrap items-center gap-5">
              <Link
                to="/quote"
                className="inline-flex min-h-12 items-center gap-2 rounded-full bg-accent px-7 py-3 font-heading text-lg font-black tracking-wide text-white uppercase no-underline shadow-lg transition hover:bg-accent-600"
              >
                GET A FREE PROOF
              </Link>
              <div className="flex items-center gap-2.5">
                <FiveStars className="size-4 fill-amber-400 text-amber-400" />
                <span className="text-sm font-semibold text-white">4.9/5 Customer Rating</span>
              </div>
            </div>
          </RevealBlock>

          {/* Right Interactive Hang-Tag Price Estimator */}
          <div className="lg:col-span-6">
            <div className="hang-tag-card mx-auto max-w-lg rounded-3xl bg-white px-7 pb-8 pt-9 text-neutral-800 shadow-2xl dark:bg-neutral-800 dark:text-neutral-100">
              <div
                aria-hidden="true"
                className="mx-auto mb-4 size-4 rounded-full bg-primary-800 shadow-inner dark:bg-primary-950"
              />

              <div className="border-b border-neutral-100 pb-5 text-center dark:border-neutral-700">
                <p className="font-heading text-xs font-bold tracking-widest text-primary-700 uppercase dark:text-primary-300">
                  LIVE PATCH ESTIMATE · {activeTypeMeta.label.toUpperCase()}
                </p>
                <p className="mt-1 font-heading text-5xl leading-none font-black text-primary-800 sm:text-6xl dark:text-white">
                  ${estUnitPrice.toFixed(2)}
                  <span className="ml-1.5 text-base font-bold text-neutral-500 dark:text-neutral-400">/ patch</span>
                </p>
                <p className="mt-2 text-xs font-semibold text-neutral-600 dark:text-neutral-300">
                  {effectiveQty} pcs at {estSize.toFixed(2)}&quot; ≈ <strong className="text-primary-800 dark:text-white">${estTotal}</strong> total
                </p>
              </div>

              <div className="mt-5 space-y-4">
                <div>
                  <label className="mb-1.5 block font-heading text-xs font-bold tracking-wider text-accent-600 uppercase dark:text-accent-400">
                    Patch Type
                  </label>
                  <div className="flex flex-wrap gap-1.5">
                    {ESTIMATOR_TYPES.map((t) => (
                      <button
                        key={t.id}
                        type="button"
                        onClick={() => setEstType(t.id)}
                        className={`cursor-pointer rounded-lg px-3 py-1.5 font-heading text-xs font-bold uppercase transition ${
                          estType === t.id
                            ? 'bg-primary-700 text-white dark:bg-accent'
                            : 'bg-neutral-100 text-neutral-700 hover:bg-primary-50 dark:bg-neutral-700 dark:text-neutral-200'
                        }`}
                      >
                        {t.label}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-4">
                  <div>
                    <label htmlFor="est-size" className="mb-1.5 block font-heading text-xs font-bold tracking-wider text-accent-600 uppercase dark:text-accent-400">
                      Average Size
                    </label>
                    <select
                      id="est-size"
                      value={estSize}
                      onChange={(e) => setEstSize(Number(e.target.value))}
                      className="w-full rounded-xl border border-neutral-200 bg-neutral-50 px-3 py-2 text-sm font-bold text-neutral-900 dark:border-neutral-600 dark:bg-neutral-700 dark:text-white"
                    >
                      {[2, 2.5, 3, 3.5, 4, 5].map((s) => (
                        <option key={s} value={s}>
                          {s.toFixed(2)}&quot;
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label htmlFor="est-qty" className="mb-1.5 block font-heading text-xs font-bold tracking-wider text-accent-600 uppercase dark:text-accent-400">
                      Quantity
                    </label>
                    <select
                      id="est-qty"
                      value={effectiveQty}
                      onChange={(e) => setEstQty(Number(e.target.value))}
                      className="w-full rounded-xl border border-neutral-200 bg-neutral-50 px-3 py-2 text-sm font-bold text-neutral-900 dark:border-neutral-600 dark:bg-neutral-700 dark:text-white"
                    >
                      {[10, 25, 50, 100, 250, 500, 1000]
                        .filter((q) => q >= activeTypeMeta.minQty)
                        .map((q) => (
                          <option key={q} value={q}>
                            {q} patches
                          </option>
                        ))}
                    </select>
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
                  <Link
                    to="/order"
                    className="inline-flex flex-1 items-center justify-center gap-2 rounded-full bg-accent px-5 py-2.5 font-heading text-sm font-black tracking-wide text-white uppercase no-underline shadow transition hover:bg-accent-600"
                  >
                    Order at This Price →
                  </Link>
                  <Link
                    to="/pricing"
                    className="text-xs font-bold text-primary-700 underline underline-offset-4 hover:text-primary-900 dark:text-primary-300"
                  >
                    Full Price Matrix
                  </Link>
                </div>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* SECTION 12: HOW TO IRON ON A PATCH Video Banner */}
      <aside className="relative isolate flex min-h-[380px] items-end overflow-clip bg-primary-950 text-white sm:min-h-[320px] sm:items-center">
        <img
          src={ASSETS.bumperIronOn}
          alt="An embroidered mountain patch on a denim jacket beside an iron, a pressing cloth, and spools of thread"
          className="absolute inset-0 -z-20 size-full object-cover object-center sm:object-right"
        />
        <div
          aria-hidden="true"
          className="absolute inset-0 -z-10 bg-linear-to-t from-primary-950 via-primary-950/75 to-primary-950/15 sm:bg-linear-to-r sm:from-primary-950 sm:via-primary-950/90 sm:to-primary-950/20"
        />
        <div className="mx-auto w-full max-w-6xl px-4 pb-10 pt-24 sm:px-6 sm:py-14">
          <MaskedText
            as="h2"
            text="HOW TO IRON ON A PATCH"
            delay={0}
            wordStep={45}
            className="font-heading text-[30px] leading-tight font-black tracking-tight text-white uppercase sm:text-5xl"
          />
          <RevealBlock as="p" variant="blur-up" delay={180} className="mt-2 max-w-lg text-base text-primary-100 sm:text-lg">
            Prep, place, press — the whole process in about three minutes.
          </RevealBlock>
          <RevealBlock variant="scale-up" delay={260} className="mt-6 flex flex-wrap items-center gap-4">
            <Link
              to="/how-to-iron-on-patches"
              className="inline-flex min-h-12 items-center gap-3 rounded-full bg-accent px-7 py-2.5 font-heading text-lg font-bold tracking-wide text-white uppercase no-underline shadow-lg transition hover:bg-accent-600"
            >
              <Play className="size-4 fill-current" />
              WATCH THE VIDEO <span className="text-sm font-normal opacity-90">3:02</span>
            </Link>
          </RevealBlock>
        </div>
      </aside>

      {/* SECTION 13: The Latest Posts From Our Blog */}
      <aside className="mx-auto max-w-6xl px-4 py-16 sm:px-6 lg:py-24">
        <div className="flex flex-wrap items-baseline justify-between gap-4">
          <MaskedText
            as="h2"
            text="The Latest Posts From Our Blog"
            delay={0}
            wordStep={40}
            className="font-heading text-4xl font-bold text-primary-800 dark:text-white"
          />
          <Link
            to="/blog/"
            className="font-heading text-base font-bold tracking-wider text-accent-600 uppercase no-underline hover:text-accent-700 dark:text-accent-400"
          >
            ALL ARTICLES →
          </Link>
        </div>

        {/* Featured Post */}
        <article className="mt-8 grid grid-cols-1 items-center gap-8 md:grid-cols-12">
          <Link to={featuredPost.href} className="block md:col-span-7">
            <img
              src={featuredPost.image}
              alt={featuredPost.title}
              className="aspect-[16/9] w-full rounded-2xl bg-white object-cover p-1.5 shadow-lg ring-1 ring-black/5 dark:bg-neutral-800"
            />
          </Link>
          <div className="md:col-span-5">
            <p className="text-sm font-semibold text-primary-700 dark:text-primary-300">
              {featuredPost.date} · {featuredPost.author}
            </p>
            <h3 className="mt-2 font-heading text-3xl leading-tight font-bold text-neutral-900 dark:text-white">
              <Link to={featuredPost.href} className="no-underline hover:text-primary-700 dark:hover:text-primary-300">
                {featuredPost.title}
              </Link>
            </h3>
            <p className="mt-3 text-base leading-relaxed text-neutral-600 dark:text-neutral-300">
              {featuredPost.excerpt}
            </p>
            <Link
              to={featuredPost.href}
              className="mt-4 inline-flex items-center gap-1.5 font-heading text-sm font-bold tracking-wider text-accent-600 uppercase no-underline hover:text-accent-700 dark:text-accent-400"
            >
              READ ARTICLE →
            </Link>
          </div>
        </article>

        {/* Secondary Posts */}
        <div className="mt-12 grid grid-cols-1 gap-8 border-t border-dashed border-primary-200 pt-10 md:grid-cols-2 dark:border-primary-800">
          {secondaryPosts.map((post) => (
            <article key={post.slug} className="flex items-start gap-5">
              <Link to={post.href} className="shrink-0">
                <img
                  src={post.image}
                  alt={post.title}
                  className="h-28 w-44 rounded-xl bg-white object-cover p-1 shadow-md sm:w-52 dark:bg-neutral-800"
                />
              </Link>
              <div>
                <p className="text-xs font-semibold text-primary-700 dark:text-primary-300">{post.date}</p>
                <h3 className="mt-1 font-heading text-xl leading-snug font-bold text-neutral-900 dark:text-white">
                  <Link to={post.href} className="no-underline hover:text-primary-700 dark:hover:text-primary-300">
                    {post.title}
                  </Link>
                </h3>
                <Link
                  to={post.href}
                  className="mt-2 inline-flex items-center gap-1 font-heading text-xs font-bold tracking-wider text-accent-600 uppercase no-underline hover:text-accent-700 dark:text-accent-400"
                >
                  READ ARTICLE →
                </Link>
              </div>
            </article>
          ))}
        </div>
      </aside>
    </main>
  )
}
