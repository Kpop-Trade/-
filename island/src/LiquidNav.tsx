import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
  type TouchEvent as ReactTouchEvent,
} from 'react'
import { GlassStyles, GlassTabs } from './components/liquid-glass'
import { layoutLiquidNavPill } from './nav-pill'

export type LiquidNavTab = 'home' | 'search' | 'collections' | 'binder' | 'mypage'

const TAB_TO_LEGACY: Record<LiquidNavTab, string> = {
  home: 'home',
  search: 'search',
  collections: 'collections',
  binder: 'binder',
  mypage: 'mypage',
}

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

function IconSearch({ filled = false }: { filled?: boolean }) {
  if (filled) {
    return (
      <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
        <path fillRule="evenodd" d="M10.8 3.2a7.6 7.6 0 015.98 12.28l3.86 3.86a1.15 1.15 0 01-1.62 1.62l-3.86-3.86A7.6 7.6 0 1110.8 3.2zm0 2.3a5.3 5.3 0 100 10.6 5.3 5.3 0 000-10.6z" />
      </svg>
    )
  }
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.95" aria-hidden="true">
      <circle cx="10.8" cy="10.8" r="6.8" />
      <path strokeLinecap="round" d="m16 16 4.2 4.2" />
    </svg>
  )
}

function IconCollection({ filled = false }: { filled?: boolean }) {
  if (filled) {
    return (
      <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
        <path fillRule="evenodd" d="M5.5 3.2h13.2A1.8 1.8 0 0120.5 5v14a1.8 1.8 0 01-1.8 1.8H5.5A1.8 1.8 0 013.7 19V5a1.8 1.8 0 011.8-1.8zM8 8.1a.9.9 0 000 1.8h8a.9.9 0 100-1.8H8zm0 3.6a.9.9 0 000 1.8h8a.9.9 0 100-1.8H8zm0 3.6a.9.9 0 000 1.8h5a.9.9 0 100-1.8H8z" />
      </svg>
    )
  }
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.95" aria-hidden="true">
      <path strokeLinecap="round" strokeLinejoin="round" d="M4 5.5A1.5 1.5 0 015.5 4H20v16H5.5A1.5 1.5 0 014 18.5z" />
      <path strokeLinecap="round" d="M8 8h8M8 12h8M8 16h5" />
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

function TabFace({ icon, text }: { icon: ReactNode; text: string }) {
  return (
    <span className="liquid-nav-item-label">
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
    openSearchPage?: () => void
    closeDetailModal?: () => void
    closeSearchPage?: () => void
    closeHomeSearch?: () => void
  }
  if (tab === 'search') {
    ;['closeDetailModal', 'closeSearchPage', 'closeHomeSearch'].forEach((name) => {
      const fn = w[name as keyof typeof w]
      if (typeof fn === 'function') (fn as () => void)()
    })
    w.openSearchPage?.()
    return
  }
  w.switchTab?.(TAB_TO_LEGACY[tab])
}

function legacyToTab(name: string | null | undefined): LiquidNavTab {
  const n = String(name || 'home')
  if (n === 'search' || n === 'autogo' || n === 'likes') return 'search'
  if (n === 'collections' || n === 'post' || n === 'collection') return 'collections'
  if (n === 'binder') return 'binder'
  if (n === 'mypage') return 'mypage'
  if (n === 'mycards') return 'collections'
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
  const pendingNavRef = useRef<LiquidNavTab | null>(null)

  const options = useMemo(
    () =>
      [
        { value: 'home' as const, label: <TabFace icon={<IconHome filled={tab === 'home'} />} text="ホーム" />, 'aria-label': 'ホーム' },
        { value: 'search' as const, label: <TabFace icon={<IconSearch filled={tab === 'search'} />} text="探す" />, 'aria-label': '探す' },
        {
          value: 'collections' as const,
          label: <TabFace icon={<IconCollection filled={tab === 'collections'} />} text="コレクション" />,
          'aria-label': 'コレクション',
        },
        { value: 'binder' as const, label: <TabFace icon={<IconBinder filled={tab === 'binder'} />} text="バインダー" />, 'aria-label': 'バインダー' },
        { value: 'mypage' as const, label: <TabFace icon={<IconMyPage filled={tab === 'mypage'} />} text="マイページ" />, 'aria-label': 'マイページ' },
      ] as const,
    [tab],
  )

  useEffect(() => {
    applyDockBg()
    document.body.classList.add('has-liquid-nav')
    document.getElementById('kpop-bottom-nav')?.classList.add('liquid-nav-replaced')
    document.documentElement.classList.toggle('dark', document.documentElement.classList.contains('is-dark-nav'))

    const onSetTab = (event: Event) => {
      const detail = (event as CustomEvent<string>).detail
      const next = legacyToTab(detail)
      setTab(next)
      setCompact(false)
      requestAnimationFrame(applyDockBg)
    }
    window.addEventListener('liquid-nav-set-tab', onSetTab as EventListener)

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
    layoutLiquidNavPill(bar)
    const ro = new ResizeObserver(() => layoutLiquidNavPill(bar))
    ro.observe(bar)
    return () => ro.disconnect()
  }, [tab, dark])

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
          size="lg"
          /* Dark: elevated dark pill (not near-white). GlassLens uses RGB only. */
          highlightClassName={dark ? 'bg-white/15' : 'bg-black/[0.065]'}
          className="liquid-nav-tabs"
        />
      </div>
    </div>
  )
}
