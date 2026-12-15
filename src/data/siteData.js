import { ASSETS } from './assets'

export const CONTACT = {
  email: 'sales@patch4ever.com',
  phone: '1 800-555-0194',
  phoneHref: 'tel:+1-800-555-0194',
  hours: 'Monday – Friday 9am–6pm EST',
  address: 'Austin, TX · Nationwide US Shipping',
}

export const PATCH_TYPES = [
  {
    id: 'embroidered',
    name: 'Embroidered',
    fullName: 'Embroidered patches',
    fromPrice: '$0.47',
    badge: 'Most Popular',
    badgeTone: 'accent',
    href: '/embroidered-patches',
    image: ASSETS.typeEmbroidered,
    tilt: '-3deg',
    turnaround: '14–22 days',
    minQty: 10,
    tagline: 'Classic raised thread texture for uniforms, jackets, clubs & hats.',
    description:
      'Built with heavy-duty twill backing, crisp merrowed or hot-cut edges, and up to 7 thread colors included at no extra charge.',
  },
  {
    id: 'woven',
    name: 'Woven',
    fullName: 'Woven patches',
    fromPrice: '$0.67',
    badge: null,
    href: '/woven-patches',
    image: ASSETS.typeWoven,
    tilt: '2deg',
    turnaround: '4–6 weeks',
    minQty: 10,
    tagline: 'Ultra-fine threads capture small text and intricate details cleanly.',
    description:
      'Flat, tight weave using thinner threads than embroidery—ideal when your logo has small lettering, thin lines, or photorealistic gradients.',
  },
  {
    id: 'pvc',
    name: 'PVC',
    fullName: 'PVC patches',
    fromPrice: '$0.93',
    badge: null,
    href: '/pvc-patches',
    image: ASSETS.typePvc,
    tilt: '-2deg',
    turnaround: '3–5 weeks',
    minQty: 50,
    tagline: 'Waterproof, weatherproof 2D & 3D molded rubber built for tactical gear.',
    description:
      'Molded flexible PVC that resists rain, mud, UV, and abrasion. Available in sharp 2D layered relief or sculpted 3D contours.',
  },
  {
    id: 'printed',
    name: 'Printed',
    fullName: 'Printed patches',
    fromPrice: '$1.26',
    badge: null,
    href: '/printed-patches',
    image: ASSETS.typePrinted,
    tilt: '2.5deg',
    turnaround: '3–5 weeks',
    minQty: 10,
    tagline: 'Full-color dye sublimation for gradients, photos, and unlimited colors.',
    description:
      'High-resolution dye-sublimated prints framed with an authentic merrowed border so photographic artwork stays sharp without losing the patch look.',
  },
  {
    id: 'name',
    name: 'Name',
    fullName: 'Name patches',
    fromPrice: '$1.85',
    badge: null,
    href: '/name-patches',
    image: ASSETS.typeName,
    tilt: '-2.5deg',
    turnaround: '2–3 weeks',
    minQty: 10,
    tagline: 'Clean embroidered name tags for workwear, mechanics, and uniforms.',
    description:
      'Customizable shapes and thread colors with sew-on, iron-on, or Velcro hook-and-loop backings for easy crew rotation.',
  },
  {
    id: 'leather',
    name: 'Leather',
    fullName: 'Leather patches',
    fromPrice: '$0.75',
    badge: 'New',
    badgeTone: 'primary',
    href: '/leather-patches',
    image: ASSETS.typeLeather,
    tilt: '2.5deg',
    turnaround: '2–3 weeks',
    minQty: 25,
    tagline: 'Laser-engraved, debossed, or UV-printed genuine & faux leather for hats.',
    description:
      'Rugged, retail-ready patches favored for caps, beanies, denim, and outdoor apparel in genuine hide or waterproof vegan faux leather.',
  },
]

export const STYLE_CATEGORIES = [
  {
    heading: 'Sports & Teams',
    items: [
      { name: 'Baseball Patches', href: '/baseball-patches', desc: 'Customize baseball gear with team-inspired designs.', icon: 'circle-dot' },
      { name: 'Football Patches', href: '/football-patches', desc: 'Celebrate football with custom patches for gear and apparel.', icon: 'trophy' },
      { name: 'Hockey Patches', href: '/hockey-patches', desc: 'Show loyalty with custom hockey patches for uniforms.', icon: 'swords' },
      { name: 'Soccer Patches', href: '/soccer-patches', desc: 'Embrace the game with custom soccer patches for jerseys.', icon: 'goal' },
      { name: 'Sports Patches', href: '/sports-patches', desc: 'Show team spirit with customized designs for sports gear.', icon: 'medal' },
    ],
  },
  {
    heading: 'Service & Tactical',
    items: [
      { name: 'Airsoft Patches', href: '/airsoft-patches', desc: 'Enhance your gear with custom designs for team spirit and style', icon: 'crosshair' },
      { name: 'Fire Department Patches', href: '/fire-department-patches', desc: 'Honor firefighters with custom patches for uniforms and gear.', icon: 'flame' },
      { name: 'Military Patches', href: '/military-patches', desc: 'Show pride and honor service with custom emblems and insignias.', icon: 'shield' },
      { name: 'Morale Patches', href: '/morale-patches', desc: 'Boost team spirit with inspirational and motivational designs.', icon: 'thumbs-up' },
      { name: 'Police Patches', href: '/police-patches', desc: 'Represent law enforcement with custom-designed authority patches.', icon: 'badge-check' },
      { name: 'Tactical Patches', href: '/tactical-patches', desc: 'Enhance gear with military-inspired emblems.', icon: 'compass' },
    ],
  },
  {
    heading: 'Clubs & Fun',
    items: [
      { name: 'Award Patches', href: '/award-patches', desc: 'Recognize school, company and club milestones.', icon: 'award' },
      { name: 'Band Patches', href: '/band-patches', desc: 'Customize your merch with band-inspired designs.', icon: 'music' },
      { name: 'Funny Patches', href: '/funny-patches', desc: 'Add humor to your attire with creative and witty designs.', icon: 'smile' },
      { name: 'Motorcycle Patches', href: '/motorcycle-patches', desc: 'Ride in style with custom biker emblems for jackets and gear.', icon: 'bike' },
      { name: 'Scout Patches', href: '/scout-patches', desc: 'Celebrate achievements with custom scouting badges.', icon: 'tent' },
    ],
  },
  {
    heading: 'Garments & Backings',
    items: [
      { name: 'Hat Patches', href: '/hat-patches', desc: 'Perfect for branding, team spirit, and personal expression.', icon: 'hard-hat' },
      { name: 'Iron-On Patches', href: '/iron-on-patches', desc: 'Easily apply to any fabric with an iron for quick customization.', icon: 'sparkles' },
      { name: 'Jacket Patches', href: '/jacket-patches', desc: 'Perfect for personal expression and team spirit', icon: 'shirt' },
      { name: 'Velcro Patches', href: '/velcro-patches', desc: 'Easily attach and remove custom patches with Velcro backing.', icon: 'layers' },
    ],
  },
]

export const ALL_PATCH_STYLES_ALPHA = [
  { name: 'Airsoft Patches', href: '/airsoft-patches', icon: 'crosshair' },
  { name: 'Award Patches', href: '/award-patches', icon: 'award' },
  { name: 'Band Patches', href: '/band-patches', icon: 'music' },
  { name: 'Baseball Patches', href: '/baseball-patches', icon: 'circle-dot' },
  { name: 'Fire Department Patches', href: '/fire-department-patches', icon: 'flame' },
  { name: 'Football Patches', href: '/football-patches', icon: 'trophy' },
  { name: 'Funny Patches', href: '/funny-patches', icon: 'smile' },
  { name: 'Hat Patches', href: '/hat-patches', icon: 'hard-hat' },
  { name: 'Hockey Patches', href: '/hockey-patches', icon: 'swords' },
  { name: 'Iron-On Patches', href: '/iron-on-patches', icon: 'sparkles' },
  { name: 'Jacket Patches', href: '/jacket-patches', icon: 'shirt' },
  { name: 'Military Patches', href: '/military-patches', icon: 'shield' },
  { name: 'Morale Patches', href: '/morale-patches', icon: 'thumbs-up' },
  { name: 'Motorcycle Patches', href: '/motorcycle-patches', icon: 'bike' },
  { name: 'Police Patches', href: '/police-patches', icon: 'badge-check' },
  { name: 'Scout Patches', href: '/scout-patches', icon: 'tent' },
  { name: 'Soccer Patches', href: '/soccer-patches', icon: 'goal' },
  { name: 'Sports Patches', href: '/sports-patches', icon: 'medal' },
  { name: 'Tactical Patches', href: '/tactical-patches', icon: 'compass' },
  { name: 'Velcro Patches', href: '/velcro-patches', icon: 'layers' },
]

export const EXPLORE_LINKS = [
  { name: 'Guide', href: '/custom-patches-guide' },
  { name: 'Gallery', href: '/gallery' },
  { name: 'How to Iron On Patches', href: '/how-to-iron-on-patches' },
  { name: 'Patch University', href: '/patch-university' },
  { name: 'FAQ', href: '/faq' },
  { name: 'Blog', href: '/blog/' },
  { name: 'About Us', href: '/about' },
]

export const VALUE_PROPS = [
  'Free Artwork & Unlimited Revisions',
  'Zero Setup Fees on Standard Orders',
  'Fast Turnaround & Rush Options',
  'Custom Backings, Borders & Shapes',
  'Dedicated US-Based Patch Specialists',
]

export const PURPOSES = [
  {
    title: 'Uniforms & Crew Gear',
    icon: 'shield',
    body: 'Outfitting a firehouse, security team, mechanic shop, or athletic roster? Our patches hold up to industrial laundering, daily wear, and tough field conditions while keeping your crew unified.',
  },
  {
    title: 'Brands, Startups & Nonprofits',
    icon: 'award',
    body: 'Turn hats, jackets, and tote bags into retail-ready merchandise. From small-batch employee apparel to event giveaways and donor rewards, crisp patches elevate your brand presence.',
  },
  {
    title: 'Clubs, Creators & Personal Gear',
    icon: 'sparkles',
    body: 'Customize denim jackets, range bags, backpacks, and club vests with artwork that stands out. Order as few as 10 patches to bring a personal project or limited drop to life.',
  },
  {
    title: 'Events, Races & Commemorations',
    icon: 'tent',
    body: 'Give attendees something they will actually keep. Custom embroidered and PVC patches make memorable keepsakes for campouts, charity rides, tournaments, and milestone gatherings.',
  },
]

export const PROCESS_STEPS = [
  {
    num: 1,
    headingPrefix: 'Step 1:',
    title: 'Share Your Artwork or Idea',
    image: ASSETS.step1Napkin,
    alt: 'A designer sketching The Crew patch logo on a digital drawing tablet surrounded by sketchbooks and sample patches',
    tilt: '-1.5deg',
    body: 'Upload a finished logo, a rough napkin sketch, or just describe your concept. Our production artists format your artwork for stitch, weave, or molded PVC at no cost.',
  },
  {
    num: 2,
    headingPrefix: 'Step 2:',
    title: 'Review Your Digital Proof',
    image: ASSETS.step2Proof,
    alt: 'A customer reviewing a digital Ironclad Guild patch proof on a tablet with Approve and Request Changes options',
    tilt: '1.2deg',
    body: 'We send a detailed digital proof showing exact dimensions, thread or Pantone colors, and border style. Request as many tweaks as you like—nothing goes to production until you sign off.',
  },
  {
    num: 3,
    headingPrefix: 'Step 3:',
    title: 'Production & Doorstep Delivery',
    image: ASSETS.step3Patch,
    alt: 'Hands opening a shipped box filled with finished embroidered Redwood Farms tractor patches',
    tilt: '-1.2deg',
    body: 'Once your proof is approved, we stitch, inspect, and ship your order free anywhere in the continental US—backed by our 100% quality replacement guarantee.',
  },
]

export const WHY_CHOOSE_ROWS = [
  {
    title: 'Transparent, Factory-Direct Pricing',
    image: ASSETS.bestPrice,
    alt: 'Embroidered and leather-textured Best Price patch tag',
    paragraphs: [
      'Avoid unexpected costs for artwork and digitising when ordering personalised patches. Patch4Ever offers transparent pricing grouped from a minimum order of 10.',
      'Whether you require a limited number of patches for a community group – or hundreds (or even thousands) of identical patches for a country wide organisation – each order benefits from the same superior quality high stitch density and rigorous checks.',
      'Prior to submitting your design, use our online price calculators to determine how much each patch will cost.',
    ],
  },
  {
    title: 'Artist-Guided Design From Sketch to Stitch',
    image: ASSETS.designProcess,
    alt: 'A design transformation image showing a sketch transitioning into a full-color patch.',
    paragraphs: [
      'No need to supply professionally produced vectors. Simply email us a PNG, PDF, old patch image or even a hand sketched design – we take care of the rest.',
      'Our designers adjust and enhance designs to ensure that fine detail remains clear to view and colours stand out when printed.',
      'All amendment stages are provided at no cost – until you are happy with how your on-screen sample appears.',
    ],
  },
  {
    title: 'Built-To-Order Backings, Borders & Shapes',
    image: ASSETS.variety1,
    alt: 'A studio stack of custom embroidered, woven, and chenille patches showing different shapes, borders, and backings.',
    paragraphs: [
      'Different finishing options are required for each item. Select either traditional merrowed seams (for round and shaped patches) or precise laser cut edges (for bespoke die cut shapes).',
      'Attach your patches using self adhesive, strong canvas for sewing on, or easy to apply velcro (for military style) to change patches rapidly on both clothing and equipment bags.',
      'For specialist materials such as reflective and luminous threads together with 3D puffed patches – we can design these specifically for your sample check.',
    ],
  },
]

export const REVIEWS = [
  {
    quote: '“The stitch density on our firehouse sleeve patches is unreal. Colors matched our department crest on the first proof.”',
    author: 'Capt. Marcus H. · Station 14',
    url: '/reviews',
  },
  {
    quote: '“Sent a rough pencil sketch and got back a clean digital proof the same afternoon. Delivered three days ahead of our event.”',
    author: 'Elena R. · Trailhead Outdoor Co.',
    url: '/reviews',
  },
  {
    quote: '“Ordered 150 Velcro-backed morale patches and 50 rope hats together. Having both in one cart saved us a ton of time.”',
    author: 'Devon K. · Apex Tactical',
    url: '/reviews',
  },
  {
    quote: '“We switched our brewery merch to leatherette patches on corduroy caps and they sold out in two weekends.”',
    author: 'Samira T. · Copper Kettle Brewing',
    url: '/reviews',
  },
  {
    quote: '“Zero setup fees, clear tier pricing, and the hot-cut edges came out razor sharp on our custom die-cut logo.”',
    author: 'Jordan P. · Metro Cycling Club',
    url: '/reviews',
  },
  {
    quote: '“Super responsive art team. They adjusted our tiny border lettering twice for free so it stitched cleanly.”',
    author: 'Rachel M. · Northwood Youth Athletics',
    url: '/reviews',
  },
]

export const TRUSTED_CLIENTS = [
  { name: 'Fire & EMS Crews', src: '/assets/sectors/fire-ems.svg', tilt: '-2deg' },
  { name: 'Outdoor Outfitters', src: '/assets/sectors/outdoor.svg', tilt: '1.8deg' },
  { name: 'Youth & Pro Athletics', src: '/assets/sectors/athletics.svg', tilt: '-1.5deg' },
  { name: 'Tactical & Security', src: '/assets/sectors/tactical.svg', tilt: '2.2deg' },
  { name: 'Craft Breweries', src: '/assets/sectors/brewery.svg', tilt: '-2deg' },
  { name: 'Moto & Cycling Clubs', src: '/assets/sectors/moto-clubs.svg', tilt: '1.5deg' },
  { name: 'Camps & Scouting', src: '/assets/sectors/camps.svg', tilt: '-1.8deg' },
  { name: 'Workwear Fleets', src: '/assets/sectors/workwear.svg', tilt: '2deg' },
  { name: 'Law Enforcement', src: '/assets/sectors/law-enforcement.svg', tilt: '-2.2deg' },
  { name: 'Music & Merch Drops', src: '/assets/sectors/music-merch.svg', tilt: '1.6deg' },
]

export const BLOG_POSTS = [
  {
    slug: 'velcro-iron-on-or-sew-on-choosing-the-best-patch-backing',
    href: '/blog/velcro-iron-on-or-sew-on-choosing-the-best-patch-backing',
    date: 'Nov 18, 2026',
    author: 'Patch4Ever Studio',
    title: 'Velcro, Iron-On, or Sew-On? Choosing the Best Patch Backing',
    excerpt:
      'Match your backing to the garment and wash cycle—from heat-seal iron-on for jackets to hook-and-loop Velcro for tactical packs.',
    image: ASSETS.blogQr,
    featured: true,
  },
  {
    slug: 'merrowed-vs-hot-cut-borders-for-custom-patches',
    href: '/blog/merrowed-vs-hot-cut-borders-for-custom-patches',
    date: 'Nov 2, 2026',
    title: 'Merrowed vs. Hot-Cut Borders: Which Edge Fits Your Shape?',
    excerpt: 'See when a thick stitched merrowed edge shines and when laser hot-cut edges keep sharp die-cut corners crisp.',
    image: ASSETS.blogMinimal,
    featured: false,
  },
  {
    slug: 'patch-sizing-guide-hats-jackets-and-bags',
    href: '/blog/patch-sizing-guide-hats-jackets-and-bags',
    date: 'Oct 14, 2026',
    title: 'Patch Sizing Guide: Hats, Jacket Chests, Sleeves & Back Panels',
    excerpt: 'Practical inch-by-inch dimensions so your emblem fits trucker caps, left-chest polos, and outerwear without crowding.',
    image: ASSETS.blogDirect,
    featured: false,
  },
]

export const FOOTER_LINKS = {
  additional: [
    { label: 'Blog', href: '/blog/' },
    { label: 'Gallery', href: '/gallery' },
    { label: 'Options', href: '/options' },
    { label: 'Free Quote', href: '/quote' },
    { label: 'How To Iron On A Patch', href: '/how-to-iron-on-patches' },
    { label: 'Customer Stories', href: '/customer-stories' },
    { label: 'Customer Reviews', href: '/reviews' },
  ],
  about: [
    { label: 'About Us', href: '/about' },
    { label: 'Contact Us', href: '/contact' },
  ],
  help: [
    { label: 'FAQs', href: '/faq' },
    { label: 'Guide', href: '/custom-patches-guide' },
    { label: 'Patch University', href: '/patch-university' },
    { label: 'Pricing', href: '/pricing' },
    { label: 'Pay Online', href: '/payment-form' },
    { label: 'Start an Order', href: '/order' },
    { label: 'Sitemap', href: '/sitemap' },
  ],
}
