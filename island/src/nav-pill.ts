/** Wide selected pill for the bottom tab bar: tab width + 16px, clamped inside the bar. */

export const NAV_PILL_EXTRA = 16

export type NavPillBox = {
  left: number
  width: number
  top: number
  height: number
}

function offsetLeftWithin(el: HTMLElement, ancestor: HTMLElement) {
  let left = 0
  let node: HTMLElement | null = el
  while (node && node !== ancestor) {
    left += node.offsetLeft
    node = node.offsetParent as HTMLElement | null
  }
  return left
}

function offsetTopWithin(el: HTMLElement, ancestor: HTMLElement) {
  let top = 0
  let node: HTMLElement | null = el
  while (node && node !== ancestor) {
    top += node.offsetTop
    node = node.offsetParent as HTMLElement | null
  }
  return top
}

/** Pill box in the bar's offset coordinates, centered on the tab and clamped to the bar's inner edges. */
export function liquidNavPillBox(bar: HTMLElement, tab: HTMLElement): NavPillBox {
  const tabLeft = offsetLeftWithin(tab, bar)
  const tabWidth = tab.offsetWidth
  const tabTop = offsetTopWithin(tab, bar)
  const tabHeight = tab.offsetHeight
  let width = tabWidth + NAV_PILL_EXTRA
  let left = tabLeft + tabWidth / 2 - width / 2
  const minLeft = 0
  const maxRight = bar.clientWidth
  if (width > maxRight - minLeft) {
    width = Math.max(0, maxRight - minLeft)
    left = minLeft
  } else {
    if (left < minLeft) left = minLeft
    if (left + width > maxRight) left = maxRight - width
  }
  return { left, width, top: tabTop, height: tabHeight }
}

export function layoutLiquidNavPill(bar: HTMLElement) {
  if (!bar.classList.contains('liquid-nav-tabs')) return null
  const highlight = bar.querySelector<HTMLElement>('[data-glass-highlight]')
  const tab = highlight?.parentElement
  if (!highlight || !tab) return null
  const box = liquidNavPillBox(bar, tab)
  const tabLeft = offsetLeftWithin(tab, bar)
  highlight.style.position = 'absolute'
  highlight.style.top = '0px'
  highlight.style.bottom = '0px'
  highlight.style.height = 'auto'
  highlight.style.right = 'auto'
  highlight.style.left = `${box.left - tabLeft}px`
  highlight.style.width = `${box.width}px`
  highlight.style.borderRadius = '9999px'
  return box
}
