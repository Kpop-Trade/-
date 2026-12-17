import { useEffect, useRef, useState, type ReactNode } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { GlassActionButton } from './components/liquid-glass/glass-action-button'
import { GlassLayer } from './components/liquid-glass/glass-layer'
import { GlassButton } from './components/liquid-glass/glass-button'
import { GlassSlideToConfirm } from './components/liquid-glass/glass-slide-to-confirm'
import { GlassTabs, type GlassTabOption } from './components/liquid-glass/glass-tabs'
import './App.css'

type VanillaWindow = Window & {
  openPostTypeSheet?: () => unknown
  submitPost?: () => unknown
  confirmExchangeApply?: () => unknown
  submitPurchaseWithPaymentLink?: (event?: Event) => unknown
  switchTab?: (tab: string) => void
  openDmModal?: () => void
}

const roots = new Map<Element, Root>()

function mountAfter(original: Element, key: string, className: string, render: (host: HTMLElement) => ReactNode) {
  if (original.getAttribute(`data-glass-mounted-${key}`) === 'true') return
  const host = document.createElement('div')
  host.className = `glass-ui glass-ui-mount ${className}`
  original.setAttribute(`data-glass-mounted-${key}`, 'true')
  original.insertAdjacentElement('afterend', host)
  original.classList.add('glass-ui-original-hidden')
  const root = createRoot(host)
  roots.set(host, root)
  root.render(<>{render(host)}</>)
}

function NavIcon({ name }: { name: string }) {
  const paths: Record<string, ReactNode> = {
    home: <path d="M10 20v-6h4v6h5v-8h3L12 3 2 12h3v8z" />,
    search: <><circle cx="10.8" cy="10.8" r="6.8" /><path d="m16 16 4.2 4.2" /></>,
    collection: <><path d="M4 5.5A1.5 1.5 0 0 1 5.5 4H20v16H5.5A1.5 1.5 0 0 1 4 18.5z" /><path d="M8 8h8M8 12h8M8 16h5" /></>,
    binder: <><path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20" /><path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z" /><path d="M8 7h8M8 11h8" /></>,
    dm: <><rect x="3" y="5" width="18" height="14" rx="2" /><path d="m3 7 9 6 9-6" /></>,
  }
  return <svg viewBox="0 0 24 24" fill={name === 'home' ? 'currentColor' : 'none'} stroke="currentColor" strokeWidth="2.35" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{paths[name]}</svg>
}

function BottomNav() {
  type NavValue = 'home' | 'autogo' | 'collections' | 'binder' | 'dm'
  const options: readonly GlassTabOption<NavValue>[] = [
    { value: 'home', label: <><NavIcon name="home" /><span>マーケット</span></>, 'aria-label': 'マーケット' },
    { value: 'autogo', label: <><NavIcon name="search" /><span>探す</span></>, 'aria-label': '探す' },
    { value: 'collections', label: <><NavIcon name="collection" /><span>コレクション</span></>, 'aria-label': 'コレクション' },
    { value: 'binder', label: <><NavIcon name="binder" /><span>バインダー</span></>, 'aria-label': 'バインダー' },
    { value: 'dm', label: <><NavIcon name="dm" /><span>DM</span></>, 'aria-label': 'DM' },
  ]
  const [value, setValue] = useState<NavValue | null>('home')

  useEffect(() => {
    const scrim = document.createElement('div')
    scrim.className = 'glass-ui glass-bottom-scrim'
    scrim.setAttribute('aria-hidden', 'true')
    document.body.appendChild(scrim)
    return () => scrim.remove()
  }, [])

  useEffect(() => {
    const nav = document.getElementById('kpop-bottom-nav')
    if (!nav) return
    const read = () => {
      if (document.getElementById('x-dm-overlay')?.style.display === 'flex') {
        setValue('dm')
        return
      }
      if (!document.getElementById('search-page')?.classList.contains('hidden')) {
        setValue('autogo')
        return
      }
      const active = nav.querySelector(':scope > .kpop-nav-btn.kpop-only-active') as HTMLElement | null
      const id = active?.id || nav.querySelector(':scope > [aria-current="page"]')?.id
      const next: NavValue | null =
        id === 'nav-home' ? 'home' :
        id === 'nav-autogo' ? 'autogo' :
        id === 'nav-post' ? 'collections' :
        id === 'nav-binder' ? 'binder' :
        id === 'nav-mypage' ? null :
        'home'
      setValue(next)
    }
    read()
    const observer = new MutationObserver(read)
    observer.observe(nav, { attributes: true, subtree: true, attributeFilter: ['class', 'aria-current'] })
    const search = document.getElementById('search-page')
    if (search) observer.observe(search, { attributes: true, attributeFilter: ['class'] })
    window.addEventListener('dm-visibility-change', read)
    return () => { observer.disconnect(); window.removeEventListener('dm-visibility-change', read) }
  }, [])

  return (
    <div className="glass-bottom-shell">
      <div className="glass-bottom-fallback" aria-hidden="true" />
      <GlassLayer
        material="clear"
        tint={0.42}
        blur={28}
        swell={false}
        pull={false}
        optics={{
          tintColor: 'rgb(72, 72, 78)',
          saturation: 1.45,
          frostMix: 1,
          frostEdge: 1.15,
          borderColor: 'rgba(255,255,255,0.55)',
          borderAlpha: 0.42,
          borderWidth: 1,
          outlineColor: 'rgba(0,0,0,0.55)',
          outlineAlpha: 0.4,
          outlineWidth: 1,
        }}
      />
      <GlassTabs
        aria-label="メインメニュー"
        value={value}
        onValueChange={(next) => {
          setValue(next)
          const ids: Record<Exclude<NavValue, 'dm'>, string> = {
            home: 'nav-home', autogo: 'nav-autogo', collections: 'nav-post',
            binder: 'nav-binder',
          }
          if (next === 'dm') {
            if ((window as VanillaWindow).openDmModal) (window as VanillaWindow).openDmModal?.()
            else console.error('DM is not initialized')
            if (document.getElementById('x-dm-overlay')?.style.display !== 'flex') setValue(value)
          } else {
            document.getElementById(ids[next])?.click()
          }
        }}
        options={options}
        size="lg"
        className="glass-bottom-tabs"
        highlightClassName="glass-bottom-pill bg-black/90"
      />
    </div>
  )
}

function MirroredButton({ original, social = false }: { original: HTMLButtonElement; social?: boolean }) {
  const [state, setState] = useState({ disabled: original.disabled, text: original.textContent?.trim() || '出品する' })
  useEffect(() => {
    const sync = () => setState({ disabled: original.disabled, text: social ? 'ポストする' : original.textContent?.trim() || '出品する' })
    sync()
    const observer = new MutationObserver(sync)
    observer.observe(original, { attributes: true, childList: true, characterData: true, subtree: true })
    return () => observer.disconnect()
  }, [original, social])
  return <GlassButton material="tinted" size={social ? 'sm' : 'md'} disabled={state.disabled}
    className={`glass-submit-button w-full rounded-full ${social ? 'bg-[#ec4899]' : 'bg-[#111827]'} text-white`}
    onClick={() => original.click()}>{state.text}</GlassButton>
}

function MirroredSlider({ original, label }: { original: HTMLButtonElement; label: string }) {
  const [disabled, setDisabled] = useState(original.disabled)
  useEffect(() => {
    const observer = new MutationObserver(() => setDisabled(original.disabled))
    observer.observe(original, { attributes: true, attributeFilter: ['disabled'] })
    setDisabled(original.disabled)
    return () => observer.disconnect()
  }, [original])
  return <GlassSlideToConfirm disabled={disabled} resetAfter={1200} threshold={0.82} hint size="md"
    fillClassName="bg-[#7c3aed] text-white" onConfirm={() => { if (!original.disabled) original.click() }}>
    {label}
  </GlassSlideToConfirm>
}

function PurchaseConfirmation({ original }: { original: HTMLButtonElement }) {
  const [visible, setVisible] = useState(false)
  useEffect(() => {
    const sync = () => {
      const active = original.textContent?.trim() === '購入を確定'
      original.classList.toggle('glass-ui-original-hidden', active)
      setVisible(active)
    }
    const observer = new MutationObserver(sync)
    observer.observe(original, { childList: true, characterData: true, subtree: true })
    sync()
    return () => { observer.disconnect(); original.classList.remove('glass-ui-original-hidden') }
  }, [original])
  return visible ? <MirroredSlider original={original} label="購入確定へスライド" /> : null
}

function mountIntegrations() {
  const nav = document.getElementById('kpop-bottom-nav')
  if (nav && !nav.querySelector('[data-glass-bottom-host]')) {
    const host = document.createElement('div')
    host.setAttribute('data-glass-bottom-host', '')
    host.className = 'glass-ui glass-bottom-nav-host'
    nav.appendChild(host)
    const root = createRoot(host)
    roots.set(host, root)
    root.render(<BottomNav />)
  }

  const sellFab = document.getElementById('sell-fab')
  if (sellFab) {
    mountAfter(sellFab, 'action-fab', 'glass-fab-mount', () => (
      <GlassActionButton
        aria-label="出品・募集を作成"
        icon={<span className="text-[22px] leading-none">＋</span>}
        material="tinted"
        size="lg"
        resetAfter={300}
        className="glass-plus-fab !h-14 !w-14 !rounded-full !p-0 bg-[#ec4899] text-white"
        onAction={() => (window as VanillaWindow).openPostTypeSheet?.()}
      >
        <span className="sr-only">出品・募集を作成</span>
      </GlassActionButton>
    ))
  }

  document.querySelectorAll<HTMLElement>('.social-feed-compose-fab').forEach((fab) => {
    mountAfter(fab, 'social-fab', 'glass-social-fab-mount', () => (
      <GlassActionButton
        aria-label="新規ポストを作成"
        icon={<span className="text-[22px] leading-none">＋</span>}
        material="tinted"
        size="lg"
        resetAfter={300}
        className="glass-plus-fab !h-14 !w-14 !rounded-full !p-0 bg-[#ec4899] text-white"
        onAction={() => fab.click()}
      >
        <span className="sr-only">新規ポストを作成</span>
      </GlassActionButton>
    ))
  })

  const postSubmit = document.querySelector<HTMLButtonElement>('#post-submit-btn')
  if (postSubmit) {
    mountAfter(postSubmit, 'post-submit', 'glass-inline-mount glass-post-submit-mount', () => (
      <MirroredButton original={postSubmit} />
    ))
  }

  document.querySelectorAll<HTMLButtonElement>('.social-feed-publish').forEach((button) => {
    mountAfter(button, 'social-publish', 'glass-inline-mount glass-social-publish-mount', () => (
      <MirroredButton original={button} social />
    ))
  })

  const purchaseSubmit = document.querySelector<HTMLButtonElement>('#purchase-payment-link-submit')
  if (purchaseSubmit) {
    mountAfter(purchaseSubmit, 'purchase-slide', 'glass-slide-mount glass-purchase-slide-mount', () => (
      <MirroredSlider original={purchaseSubmit} label="購入確定へスライド" />
    ))
  }

  const exchangeSubmit = document.querySelector<HTMLButtonElement>('#exchange-apply-submit')
  if (exchangeSubmit) {
    mountAfter(exchangeSubmit, 'exchange-slide', 'glass-slide-mount glass-exchange-slide-mount', () => (
      <MirroredSlider original={exchangeSubmit} label="交換申込へスライド" />
    ))
  }

  const confirmYes = document.querySelector<HTMLButtonElement>('#app-confirm-yes')
  if (confirmYes && !confirmYes.hasAttribute('data-glass-confirm-mounted')) {
    const host = document.createElement('div')
    host.className = 'glass-ui glass-ui-mount glass-slide-mount glass-confirm-slide-mount'
    confirmYes.setAttribute('data-glass-confirm-mounted', '')
    confirmYes.insertAdjacentElement('afterend', host)
    const root = createRoot(host)
    roots.set(host, root)
    root.render(<PurchaseConfirmation original={confirmYes} />)
  }
}

function App() {
  const mounted = useRef(false)
  useEffect(() => {
    if (mounted.current) return
    mounted.current = true
    mountIntegrations()
    document.documentElement.classList.add('glass-ui-ready')
    const observer = new MutationObserver(() => {
      for (const [host, root] of roots) {
        if (!host.isConnected) { root.unmount(); roots.delete(host) }
      }
      mountIntegrations()
    })
    observer.observe(document.body, { childList: true, subtree: true })
    return () => observer.disconnect()
  }, [])
  return null
}

export default App
