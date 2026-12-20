import { createRoot, type Root } from 'react-dom/client'
import { BinderHubChrome } from './BinderHubChrome'
import { LiquidConfirm, type LiquidConfirmOptions } from './LiquidConfirm'
import { LiquidNav, type LiquidNavTab } from './LiquidNav'
import './index.css'

type NavRoot = Root & { _liquidKind?: string }

const roots = new WeakMap<Element, NavRoot>()

function ensureRoot(el: Element): NavRoot {
  let root = roots.get(el)
  if (!root) {
    root = createRoot(el) as NavRoot
    roots.set(el, root)
  }
  return root
}

function mountNav(el: Element | null = document.getElementById('liquid-nav-root')) {
  if (!el) return false
  const initial = legacyTabName((window as Window & { currentPageTab?: string }).currentPageTab)
  ensureRoot(el).render(<LiquidNav initialTab={initial} />)
  return true
}

function mountBinderHubChrome(el: Element | null = document.getElementById('binder-hub-glass-root')) {
  if (!el) return false
  ensureRoot(el).render(<BinderHubChrome />)
  return true
}

function mountConfirm(
  targetOrOptions?: string | LiquidConfirmOptions | HTMLElement | null,
  maybeOptions?: LiquidConfirmOptions,
) {
  let host: Element | null = document.getElementById('liquid-confirm-root')
  let options: LiquidConfirmOptions = {}

  if (typeof targetOrOptions === 'string') {
    options = { ...(maybeOptions || {}), targetButtonId: targetOrOptions }
  } else if (targetOrOptions && typeof targetOrOptions === 'object' && 'nodeType' in targetOrOptions) {
    host = targetOrOptions as Element
    options = maybeOptions || {}
  } else if (targetOrOptions && typeof targetOrOptions === 'object') {
    options = targetOrOptions as LiquidConfirmOptions
    if (options.targetButtonId) {
      const button = document.getElementById(options.targetButtonId)
      if (button) {
        let slot = button.parentElement?.querySelector('.liquid-confirm-slot') as HTMLElement | null
        if (!slot) {
          slot = document.createElement('div')
          slot.className = 'liquid-confirm-slot'
          slot.id = slot.id || `liquid-confirm-${options.targetButtonId}`
          button.insertAdjacentElement('afterend', slot)
        }
        host = slot
      }
    }
  }

  if (!host) {
    host = document.getElementById('liquid-confirm-root')
  }
  if (!host) return false
  ensureRoot(host).render(<LiquidConfirm {...options} />)
  return true
}

function legacyTabName(name: string | null | undefined): LiquidNavTab {
  const n = String(name || 'home')
  if (n === 'shop' || n === 'autogo') return 'shop'
  if (n === 'search' || n === 'likes') return 'home'
  if (n === 'cart') return 'cart'
  if (n === 'binder' || n === 'collections' || n === 'collection' || n === 'mycards') return 'binder'
  if (n === 'mypage') return 'mypage'
  return 'home'
}

function setLiquidNavTab(tabName: string) {
  window.dispatchEvent(new CustomEvent('liquid-nav-set-tab', { detail: tabName }))
}

function resetLiquidConfirm() {
  window.dispatchEvent(new Event('liquid-confirm-reset'))
}

function completeLiquidConfirm() {
  window.dispatchEvent(new Event('liquid-confirm-complete'))
}

function setLiquidConfirmDisabled(disabled: boolean) {
  window.dispatchEvent(new CustomEvent('liquid-confirm-disabled', { detail: !!disabled }))
}

const api = {
  mountLiquidNav: mountNav,
  mountLiquidConfirm: mountConfirm,
  mountBinderHubChrome,
  setLiquidNavTab,
  resetLiquidConfirm,
  completeLiquidConfirm,
  setLiquidConfirmDisabled,
}

Object.assign(window, api)

declare global {
  interface Window {
    mountLiquidNav: typeof mountNav
    mountLiquidConfirm: typeof mountConfirm
    mountBinderHubChrome: typeof mountBinderHubChrome
    setLiquidNavTab: typeof setLiquidNavTab
    resetLiquidConfirm: typeof resetLiquidConfirm
    completeLiquidConfirm: typeof completeLiquidConfirm
    setLiquidConfirmDisabled: typeof setLiquidConfirmDisabled
  }
}

function boot() {
  mountNav()
  mountBinderHubChrome()
  if (document.getElementById('liquid-confirm-root')) {
    mountConfirm()
  }
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', boot, { once: true })
} else {
  boot()
}

export { mountNav as mountLiquidNav, mountConfirm as mountLiquidConfirm, mountBinderHubChrome, setLiquidNavTab, resetLiquidConfirm }
