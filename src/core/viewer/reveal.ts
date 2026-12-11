import { PAGE_GAP } from './layout'
import { revealScroll } from './search'

/** A box in content coordinates (CSS pixels of the scrolled content). */
export interface Box {
  left: number
  top: number
  right: number
  bottom: number
}

/** The scroll viewport: its scroll position and size. */
export interface View {
  top: number
  left: number
  width: number
  height: number
}

/**
 * Something to keep in view. `page`: a whole page, which counts as shown
 * while any of it is; otherwise the box must be inside the view (or, where
 * it is larger than the view, overlap it).
 */
export interface RevealBox {
  box: Box
  page: boolean
}

/** Whether `[a0, a1]` is shown in `[v0, v0 + size]`. */
function axisShown(a0: number, a1: number, v0: number, size: number, partly: boolean): boolean {
  const overlaps = a1 >= v0 && a0 <= v0 + size
  if (partly || a1 - a0 > size) return overlaps
  return a0 >= v0 && a1 <= v0 + size
}

export function boxShown(t: RevealBox, view: View): boolean {
  return (
    axisShown(t.box.top, t.box.bottom, view.top, view.height, t.page) &&
    axisShown(t.box.left, t.box.right, view.left, view.width, t.page)
  )
}

/**
 * The target to scroll to: null when any of `targets` is already shown (the
 * view stays), otherwise the one nearest to the view's centre.
 */
export function pickReveal(targets: readonly RevealBox[], view: View): RevealBox | null {
  if (targets.length === 0 || targets.some((t) => boxShown(t, view))) return null
  const cx = view.left + view.width / 2
  const cy = view.top + view.height / 2
  const dist = (b: Box) => Math.hypot((b.left + b.right) / 2 - cx, (b.top + b.bottom) / 2 - cy)
  return targets.reduce((best, t) => (dist(t.box) < dist(best.box) ? t : best))
}

/**
 * Scroll position showing `t` (an axis it is already shown on keeps its
 * position), within [0, max]: a page scrolls to its top edge (as goToPage),
 * a box to about a third down and centred across (as a search hit).
 */
export function revealPosition(t: RevealBox, view: View, max: { top: number; left: number }): { top: number; left: number } {
  const clamp = (v: number, hi: number) => Math.min(Math.max(0, hi), Math.max(0, v))
  const shownY = axisShown(t.box.top, t.box.bottom, view.top, view.height, t.page)
  const shownX = axisShown(t.box.left, t.box.right, view.left, view.width, t.page)
  if (!t.page) {
    const pos = revealScroll(t.box, view)
    return {
      top: shownY ? view.top : clamp(pos.top, max.top),
      left: shownX ? view.left : clamp(pos.left, max.left),
    }
  }
  return {
    top: shownY ? view.top : clamp(t.box.top - PAGE_GAP, max.top),
    left: shownX ? view.left : clamp((t.box.left + t.box.right) / 2 - view.width / 2, max.left),
  }
}
