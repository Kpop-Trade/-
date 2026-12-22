import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
  type TouchEvent as ReactTouchEvent,
} from 'react'
import { GlassStyles, GlassTabs } from './components/liquid-glass'
import { layoutLiquidNavPill } from './nav-pill'

export type LiquidNavTab = 'home' | 'shop' | 'binder' | 'cart' | 'mypage'

const TAB_TO_LEGACY: Record<LiquidNavTab, string> = {
  home: 'home',
  shop: 'shop',
  binder: 'binder',
  cart: 'cart',
  mypage: 'mypage',
}

const CART_KEY = 'mybias_go_cart_official'

function IconHome({ filled = false }: { filled?: boolean }) {
  if (filled) {
    return (
      <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
        <path d="M11.3 3.2a1 1 0 011.4 0l8 7.1A1 1 0 0120 12h-1v7.2A1.8 1.8 0 0117.2 21h-3.1v-5.2h-4.2V21H6.8A1.8 1.8 0 015 19.2V12H4a1 1 0 01-.7-1.7l8-7.1z" />
      </svg>
    )
  }
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.95" aria-hidden="true">
      <path strokeLinecap="round" strokeLinejoin="round" d="M3.5 10.5 12 3.5l8.5 7V20a1.5 1.5 0 01-1.5 1.5H5A1.5 1.5 0 013.5 20z" />
      <path strokeLinecap="round" strokeLinejoin="round" d="M9.5 21.5v-7h5v7" />
    </svg>
  )
}

function IconShop({ filled = false }: { filled?: boolean }) {
  return (
    <svg viewBox="0 0 24 24" fill={filled ? 'currentColor' : 'none'} stroke="currentColor" strokeWidth="1.95" aria-hidden="true">
      <path strokeLinecap="round" strokeLinejoin="round" d="M5 8h14l1 13H4L5 8Z" />
      <path strokeLinecap="round" d="M9 8V6a3 3 0 0 1 6 0v2" />
    </svg>
  )
}

function IconCart({ filled = false }: { filled?: boolean }) {
  if (filled) {
    return (
      <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
        <path fillRule="evenodd" d="M2.2 3.4a1 1 0 011-1H5a1 1 0 01.98.8L6.4 6H20a1 1 0 01.97 1.24l-1.6 6.4A2 2 0 0117.43 15H8.2l.3 1.2a1 1 0 00.97.8H18a1 1 0 110 2H9.47a3 3 0 01-2.9-2.24L4.2 5.4H3.2a1 1 0 01-1-1zm6.3 14.1a1.4 1.4 0 100 2.8 1.4 1.4 0 000-2.8zm8.2 0a1.4 1.4 0 100 2.8 1.4 1.4 0 000-2.8z" />
      </svg>
    )
  }
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.95" aria-hidden="true">
      <path strokeLinecap="round" strokeLinejoin="round" d="M3 4h2.2l1.2 11.2a1.6 1.6 0 001.6 1.4H17a1.6 1.6 0 001.56-1.25L20.2 8H6.2" />
      <circle cx="9" cy="20" r="1.25" fill="currentColor" stroke="none" />
      <circle cx="17" cy="20" r="1.25" fill="currentColor" stroke="none" />
    </svg>
  )
}

function IconBinder({ filled = false }: { filled?: boolean }) {
  if (filled) {
    return (
      <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
        <path fillRule="evenodd" d="M6.4 2.2H19a1.3 1.3 0 011.3 1.3v17a1.3 1.3 0 01-1.3 1.3H6.4A2.7 2.7 0 013.7 19.1V4.9A2.7 2.7 0 016.4 2.2zm1.7 5.1a.85.85 0 000 1.7h7.2a.85.85 0 100-1.7H8.1zm0 3.6a.85.85 0 000 1.7h7.2a.85.85 0 100-1.7H8.1z" />
      </svg>
    )
  }
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.95" aria-hidden="true">
      <path strokeLinecap="round" strokeLinejoin="round" d="M4 19.5A2.5 2.5 0 016.5 17H20" />
      <path strokeLinecap="round" strokeLinejoin="round" d="M6.5 2H20v20H6.5A2.5 2.5 0 014 19.5v-15A2.5 2.5 0 016.5 2z" />
      <path strokeLinecap="round" d="M8 7h8M8 11h8" />
    </svg>
  )
}

function IconMyPage({ filled = false }: { filled?: boolean }) {
  if (filled) {
    return (
      <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
        <path d="M12 3.4a4.3 4.3 0 110 8.6 4.3 4.3 0 010-8.6zM5.2 20.2c.5-3.5 3.3-5.8 6.8-5.8s6.3 2.3 6.8 5.8a1 1 0 01-1 1.1H6.2a1 1 0 01-1-1.1z" />
      </svg>
    )
  }
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.95" aria-hidden="true">
      <path strokeLinecap="round" strokeLinejoin="round" d="M16 7a4 4 0 11-8 0 4 4 0 018 0zM12 14a7 7 0 00-7 7h14a7 7 0 00-7-7z" />
    </svg>
  )
}

function TabFace({ icon, text, active }: { icon: ReactNode; text: string; active: boolean }) {
  return (
    <span className="liquid-nav-item-label" data-icon-active={active ? '' : undefined}>
      {icon}
      <span>{text}</span>
    </span>
  )
}

function resolveDockBg(): string {
  const root = document.documentElement
  if (root.classList.contains('is-dark-nav')) {
    const darkPage =
      document.querySelector<HTMLElement>('#collections-section.is-dark-page:not(.hidden)') ||
      document.querySelector<HTMLElement>('#mycards-section.is-dark-page:not(.hidden)') ||
      document.querySelector<HTMLElement>('#binder-hub-cards-panel.is-dark-page') ||
      document.querySelector<HTMLElement>('#user-profile-modal.is-dark-page.profile-visible')
    if (darkPage) {
      const bg = getComputedStyle(darkPage).backgroundColor
      if (bg && bg !== 'rgba(0, 0, 0, 0)' && bg !== 'transparent') return bg
    }
    const fromVar = getComputedStyle(root).getPropertyValue('--app-bg').trim()
    if (fromVar) return fromVar
    return getComputedStyle(document.body).backgroundColor || '#09090b'
  }
  const light = getComputedStyle(document.body).backgroundColor
  if (light && light !== 'rgba(0, 0, 0, 0)' && light !== 'transparent') return light
  return getComputedStyle(root).backgroundColor || '#ffffff'
}

function applyDockBg() {
  document.documentElement.style.setProperty('--nav-dock-bg', resolveDockBg())
}

function navigate(tab: LiquidNavTab) {
  const w = window as Window & {
    switchTab?: (tab: string) => void
  }
  w.switchTab?.(TAB_TO_LEGACY[tab])
}

function readStoredCartCount() {
  const live = (window as Window & { __goCartDetail?: { count?: number } }).__goCartDetail
  if (live && Number.isFinite(Number(live.count))) return Math.max(0, Math.floor(Number(live.count)))
  try {
    const raw = JSON.parse(localStorage.getItem(CART_KEY) || 'null') as { items?: Array<{ qty?: number }> } | null
    const items = Array.isArray(raw?.items) ? raw.items : []
    return items.reduce((sum, item) => sum + Math.max(0, Math.min(20, Math.floor(Number(item?.qty) || 0))), 0)
  } catch {
    return 0
  }
}

function legacyToTab(name: string | null | undefined): LiquidNavTab | null {
  const n = String(name || 'home')
  if (n === 'post') return null
  if (n === 'shop' || n === 'autogo') return 'shop'
  if (n === 'search' || n === 'likes') return 'home'
  if (n === 'cart') return 'cart'
  if (n === 'binder' || n === 'collections' || n === 'collection' || n === 'mycards') return 'binder'
  if (n === 'mypage') return 'mypage'
  return 'home'
}

function isXWebView() {
  const root = document.documentElement
  if (root.classList.contains('is-x-webview')) return true
  if (/Twitter|TwitterAndroid|X\/|X-iOS/i.test(navigator.userAgent || '')) {
    root.classList.add('is-x-webview')
    return true
  }
  return false
}

export function LiquidNav({ initialTab = 'home' }: { initialTab?: LiquidNavTab }) {
  const [tab, setTab] = useState<LiquidNavTab>(initialTab)
  const [compact, setCompact] = useState(false)
  const [pressing, setPressing] = useState(false)
  const [dark, setDark] = useState(() => document.documentElement.classList.contains('is-dark-nav'))
  const [cartCount, setCartCount] = useState(() => readStoredCartCount())
  const pendingNavRef = useRef<LiquidNavTab | null>(null)

  const cartIcon = (filled: boolean) => (
    <span className="liquid-nav-cart-icon">
      <IconCart filled={filled} />
      <b className="liquid-nav-cart-badge" hidden={cartCount < 1}>{cartCount > 99 ? '99+' : cartCount}</b>
    </span>
  )
  const options = [
    { value: 'home' as const, label: <TabFace icon={<IconHome />} text="ホーム" active={false} />, 'aria-label': 'ホーム' },
    { value: 'shop' as const, label: <TabFace icon={<IconShop />} text="Shop" active={false} />, 'aria-label': 'Shop' },
    {
      value: 'cart' as const,
      label: <TabFace icon={cartIcon(false)} text="カート" active={false} />,
      'aria-label': cartCount > 0 ? `カート ${cartCount}点` : 'カート',
    },
    { value: 'binder' as const, label: <TabFace icon={<IconBinder />} text="バインダー" active={false} />, 'aria-label': 'バインダー' },
    { value: 'mypage' as const, label: <TabFace icon={<IconMyPage />} text="マイページ" active={false} />, 'aria-label': 'マイページ' },
  ]
  const selectedOverlay = (
    <div className="liquid-nav-selected-overlay" aria-hidden="true">
      <div><TabFace icon={<IconHome filled />} text="ホーム" active /></div>
      <div><TabFace icon={<IconShop filled />} text="Shop" active /></div>
      <div><TabFace icon={cartIcon(true)} text="カート" active /></div>
      <div><TabFace icon={<IconBinder filled />} text="バインダー" active /></div>
      <div><TabFace icon={<IconMyPage filled />} text="マイページ" active /></div>
    </div>
  )

  useEffect(() => {
    applyDockBg()
    document.body.classList.add('has-liquid-nav')
    document.getElementById('kpop-bottom-nav')?.classList.add('liquid-nav-replaced')
    document.documentElement.classList.toggle('dark', document.documentElement.classList.contains('is-dark-nav'))

    const onSetTab = (event: Event) => {
      const detail = (event as CustomEvent<string>).detail
      const next = legacyToTab(detail)
      if (!next) return
      setTab(next)
      setCompact(false)
      requestAnimationFrame(applyDockBg)
    }
    window.addEventListener('liquid-nav-set-tab', onSetTab as EventListener)
    const onCart = () => setCartCount(readStoredCartCount())
    window.addEventListener('go-cart-changed', onCart)
    window.addEventListener('storage', onCart)
    onCart()

    const mo = new MutationObserver(() => {
      const nextDark = document.documentElement.classList.contains('is-dark-nav')
      setDark(nextDark)
      document.documentElement.classList.toggle('dark', nextDark)
      applyDockBg()
    })
    mo.observe(document.documentElement, { attributes: true, attributeFilter: ['class', 'style'] })

    let lastY = Math.max(0, window.scrollY || window.pageYOffset || 0)
    const onScroll = () => {
      if (isXWebView()) {
        setCompact(false)
        return
      }
      const y = window.scrollY || window.pageYOffset || 0
      if (y < 0) return
      const dy = y - lastY
      if (y <= 16 || dy <= -10) setCompact(false)
      else if (dy >= 20) setCompact(true)
      lastY = y
    }
    if (!isXWebView()) {
      window.addEventListener('scroll', onScroll, { passive: true })
    }

    return () => {
      window.removeEventListener('liquid-nav-set-tab', onSetTab as EventListener)
      window.removeEventListener('go-cart-changed', onCart)
      window.removeEventListener('storage', onCart)
      window.removeEventListener('scroll', onScroll)
      mo.disconnect()
      document.body.classList.remove('has-liquid-nav')
      document.getElementById('kpop-bottom-nav')?.classList.remove('liquid-nav-replaced')
    }
  }, [])

  /* Keep pressing true across tab drag until the finger/mouse is fully released. */
  useEffect(() => {
    if (!pressing) return
    const end = () => setPressing(false)
    window.addEventListener('pointerup', end)
    window.addEventListener('pointercancel', end)
    window.addEventListener('touchend', end, { passive: true })
    window.addEventListener('touchcancel', end, { passive: true })
    return () => {
      window.removeEventListener('pointerup', end)
      window.removeEventListener('pointercancel', end)
      window.removeEventListener('touchend', end)
      window.removeEventListener('touchcancel', end)
    }
  }, [pressing])

  useLayoutEffect(() => {
    const bar = document.querySelector<HTMLElement>('.liquid-nav-tabs')
    if (!bar) return
    const syncPill = () => {
      const box = layoutLiquidNavPill(bar)
      if (!box || bar.hasAttribute('data-glass-moving')) return
      bar.style.setProperty('--nav-lens-x', `${box.left + box.width / 2}px`)
      bar.style.setProperty('--nav-lens-y', `${box.top + box.height / 2}px`)
      bar.style.setProperty('--nav-lens-w', `${box.width}px`)
      bar.style.setProperty('--nav-lens-h', `${box.height}px`)
    }
    syncPill()
    const ro = new ResizeObserver(syncPill)
    ro.observe(bar)
    return () => ro.disconnect()
  }, [])

  const onPressStart = (event: ReactPointerEvent | ReactTouchEvent) => {
    if ('button' in event && event.button > 0) return
    setPressing(true)
    setCompact(false)
  }

  return (
    <div className="liquid-nav-shell" data-liquid-nav="" data-theme={dark ? 'dark' : 'light'}>
      <GlassStyles />
      <div className="liquid-nav-dock-bg" aria-hidden="true" />
      <div
        className={`liquid-nav-float${compact ? ' is-compact' : ''}${pressing ? ' is-pressing' : ''}`}
        data-pressing={pressing ? 'true' : undefined}
        onPointerDown={onPressStart}
        onTouchStart={onPressStart}
      >
        <GlassTabs
          aria-label="メインメニュー"
          value={tab}
          onValueChange={(next) => {
            if (next !== tab) {
              (window as Window & { triggerHaptic?: () => void }).triggerHaptic?.()
            }
            setTab(next)
            setCompact(false)
            pendingNavRef.current = next
            // Paint the pill first. Page work waits until the next frame so iOS
            // can finish the tab switch before binder rendering starts.
            requestAnimationFrame(() => {
              if (pendingNavRef.current !== next) return
              navigate(next)
              requestAnimationFrame(applyDockBg)
            })
          }}
          options={[...options]}
          overlay={selectedOverlay}
          size="lg"
          /* Dark: elevated dark pill (not near-white). GlassLens uses RGB only. */
          highlightClassName={dark ? 'bg-white/15' : 'bg-black/[0.065]'}
          className="liquid-nav-tabs"
        />
      </div>
    </div>
  )
}
