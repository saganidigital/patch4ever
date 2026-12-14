import { Suspense, lazy, useEffect, useState } from 'react'
import { BrowserRouter, Route, Routes, useLocation } from 'react-router-dom'
import Header from './components/Header'
import Footer from './components/Footer'
import CartDrawer from './components/CartDrawer'
import VideoModal from './components/VideoModal'
import HomePage from './pages/HomePage'
import QuotePage from './pages/QuotePage'
import PricingPage from './pages/PricingPage'
import OrderPage from './pages/OrderPage'
import CatalogPage from './pages/CatalogPage'
import PolicyPage from './pages/PolicyPage'
import { lookupUnitPrice } from './data/pricingData'

const AdminPage = lazy(() => import('./pages/AdminPage'))

export function extractHashElementId(hash) {
  if (typeof hash !== 'string' || hash.length <= 1) return ''
  const raw = hash.startsWith('#') ? hash.slice(1) : hash
  if (!raw) return ''
  try {
    return decodeURIComponent(raw)
  } catch {
    return raw
  }
}

export function ScrollToTop() {
  const { pathname, hash } = useLocation()
  useEffect(() => {
    try {
      const id = extractHashElementId(hash)
      const target = id ? document.getElementById(id) : null
      if (target) {
        target.scrollIntoView({ behavior: 'smooth' })
        return
      }
      window.scrollTo({ top: 0 })
    } catch {
      // Ignore malformed hash fragments or unavailable window in non-DOM contexts
    }
  }, [pathname, hash])
  return null
}

function recomputeCartItem(item, rawQty) {
  const parsedMin = Number(item?.minQty)
  const minQty = Number.isFinite(parsedMin) && parsedMin >= 1 ? Math.round(parsedMin) : 10
  const parsedQty = Number(rawQty)
  const qty = Math.max(minQty, Number.isFinite(parsedQty) ? Math.round(parsedQty) : minQty)

  if (!item?.patchType) {
    const baseRate = Number(item?.baseUnitPrice ?? item?.unitPrice ?? 0)
    const unitPrice = Number((Number.isFinite(baseRate) ? baseRate : 0).toFixed(2))
    return {
      ...item,
      minQty,
      qty,
      baseUnitPrice: unitPrice,
      unitPrice,
      totalPrice: Number((unitPrice * qty).toFixed(2)),
    }
  }

  const baseUnit = lookupUnitPrice({
    patchType: item.patchType,
    coverage: item.coverage || 'minimum',
    pvcStyle: item.pvcStyle,
    leatherVariant: item.leatherVariant,
    sizeInches: Number(item.sizeInches) || 3,
    qty,
  })
  const extras = Number(item.extrasPerPatch) || 0
  const rushFee = item.rush ? Number(item.rushFeePerPatch ?? 0.45) || 0 : 0
  const unitPrice = Number((baseUnit + extras + rushFee).toFixed(2))

  return {
    ...item,
    minQty,
    qty,
    unitPrice,
    totalPrice: Number((unitPrice * qty).toFixed(2)),
  }
}

function AdminLoadingFallback() {
  return (
    <div className="flex min-h-screen items-center justify-center bg-neutral-950 px-4 text-sm font-bold tracking-wider text-neutral-300 uppercase">
      Loading Admin Portal...
    </div>
  )
}

export function AppShell() {
  const { pathname } = useLocation()
  const isAdmin = pathname.startsWith('/admin')
  const [darkMode, setDarkMode] = useState(() => {
    try {
      return document.documentElement.classList.contains('dark')
    } catch {
      return false
    }
  })
  const [cart, setCart] = useState([])
  const [cartOpen, setCartOpen] = useState(false)
  const [activeVideo, setActiveVideo] = useState(null)

  const toggleDark = () => {
    setDarkMode((prev) => {
      const next = !prev
      document.documentElement.classList.toggle('dark', next)
      try {
        localStorage.setItem('p4e-theme', next ? 'dark' : 'light')
      } catch {
        // ignore storage errors
      }
      return next
    })
  }

  const handleAddToCart = (item) => {
    setCart((prev) => {
      const existing = prev.find((p) => p.id === item.id)
      if (existing) {
        return prev.map((p) =>
          p.id === item.id
            ? recomputeCartItem({ ...p, ...item }, p.qty + (Number(item.qty) || 0))
            : p,
        )
      }
      return [...prev, recomputeCartItem(item, item.qty)]
    })
    setCartOpen(true)
  }

  const handleUpdateQty = (id, newQty) => {
    setCart((prev) =>
      prev.map((p) => (p.id === id ? recomputeCartItem(p, newQty) : p)),
    )
  }

  const handleRemoveItem = (id) => {
    setCart((prev) => prev.filter((p) => p.id !== id))
  }

  const handleClearCart = () => {
    setCart([])
  }

  const cartCount = cart.reduce((sum, item) => sum + item.qty, 0)

  return (
    <div className="flex min-h-screen flex-col">
      <ScrollToTop />
      {!isAdmin && (
        <Header
          darkMode={darkMode}
          onToggleDark={toggleDark}
          cartCount={cartCount}
          onOpenCart={() => setCartOpen(true)}
        />
      )}

      <div className="flex-1">
        <Routes>
          <Route path="/" element={<HomePage onOpenVideo={setActiveVideo} />} />
          <Route
            path="/make-your-own-patches"
            element={<OrderPage onAddToCart={handleAddToCart} onClearCart={handleClearCart} />}
          />
          <Route
            path="/order"
            element={<OrderPage onAddToCart={handleAddToCart} onClearCart={handleClearCart} />}
          />
          <Route path="/quote" element={<QuotePage onClearCart={handleClearCart} />} />
          <Route path="/pricing" element={<PricingPage onAddToCart={handleAddToCart} />} />
          <Route path="/policies/privacy-policy" element={<PolicyPage mode="privacy" />} />
          <Route path="/policies/terms-and-conditions" element={<PolicyPage mode="terms" />} />
          <Route
            path="/admin"
            element={
              <Suspense fallback={<AdminLoadingFallback />}>
                <AdminPage />
              </Suspense>
            }
          />
          <Route
            path="/admin/login"
            element={
              <Suspense fallback={<AdminLoadingFallback />}>
                <AdminPage />
              </Suspense>
            }
          />
          <Route
            path="/admin/*"
            element={
              <Suspense fallback={<AdminLoadingFallback />}>
                <AdminPage />
              </Suspense>
            }
          />
          <Route path="*" element={<CatalogPage onAddToCart={handleAddToCart} />} />
        </Routes>
      </div>

      {!isAdmin && <Footer />}

      <CartDrawer
        open={cartOpen}
        onClose={() => setCartOpen(false)}
        items={cart}
        onUpdateQty={handleUpdateQty}
        onRemove={handleRemoveItem}
        onClearCart={handleClearCart}
      />

      <VideoModal video={activeVideo} onClose={() => setActiveVideo(null)} />
    </div>
  )
}

export default function App() {
  return (
    <BrowserRouter>
      <AppShell />
    </BrowserRouter>
  )
}
