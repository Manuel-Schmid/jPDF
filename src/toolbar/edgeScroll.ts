import { autoScrollArmed, autoScrollSpeed, type EdgeBand } from '../core/viewer/autoScroll'

/**
 * Edge bands of a reorder strip (the toolbar, the tab bar): narrower and
 * slower than the viewer's, as the strips are small and their items few.
 */
export const STRIP_EDGES: EdgeBand = { band: 32, maxSpeed: 12 }

/** The scrolling element of a strip; only these members are used (and faked in tests). */
export type ScrollStrip = Pick<
  HTMLElement,
  'getBoundingClientRect' | 'scrollLeft' | 'scrollTop' | 'scrollWidth' | 'clientWidth' | 'scrollHeight' | 'clientHeight'
>

export interface EdgeScroll {
  /** The pointer's client coordinate along the strip's axis has changed. */
  move(pointer: number): void
  /** Ends the drag's auto-scroll (drop, cancel, Escape). */
  stop(): void
}

/**
 * Auto-scrolls `strip` along its axis while a reorder drag's pointer is near
 * either end, faster nearer the edge, as the viewer does for its pages.
 * `start` is where the drag began (along the axis): grabbing an item that
 * already sits at an end does not scroll until the pointer heads further that
 * way (autoScrollArmed). The strip's rect is measured once; one animation
 * frame loop runs only while the pointer is in a band and the strip can still
 * scroll that way, and nothing runs when the strip does not overflow. The
 * drag itself follows the scrolling through the strip's scroll events (see
 * scrollShift).
 */
export function edgeScroll(
  strip: ScrollStrip,
  vertical: boolean,
  start: number,
  raf: (cb: () => void) => number = requestAnimationFrame,
  caf: (id: number) => void = cancelAnimationFrame,
): EdgeScroll {
  const r = strip.getBoundingClientRect()
  const lo = vertical ? r.top : r.left
  const hi = vertical ? r.bottom : r.right
  let pointer = start
  let armed = false
  let frame = 0

  const overflows = vertical ? strip.scrollHeight > strip.clientHeight : strip.scrollWidth > strip.clientWidth
  const speed = () => (armed && overflows ? autoScrollSpeed(pointer, lo, hi, STRIP_EDGES) : 0)
  const step = () => {
    frame = 0
    const v = speed()
    if (v === 0) return
    const before = vertical ? strip.scrollTop : strip.scrollLeft
    if (vertical) strip.scrollTop = before + v
    else strip.scrollLeft = before + v
    // At the scroll limit: rest until the pointer moves again.
    if ((vertical ? strip.scrollTop : strip.scrollLeft) === before) return
    frame = raf(step)
  }

  return {
    move(p) {
      pointer = p
      armed ||= autoScrollArmed(start, p, lo, hi, STRIP_EDGES)
      if (!frame && speed() !== 0) frame = raf(step)
    },
    stop() {
      if (frame) caf(frame)
      frame = 0
    },
  }
}

/**
 * How far (px) the strip's content has scrolled since the drag measured its
 * items: added to the pointer's client coordinate, it gives the pointer in the
 * coordinates of those measurements, so the slot maths of reorder.ts keeps
 * working without measuring again. (Items' transforms are relative to their
 * own laid-out place, which scrolls along, so offsets need no change.)
 */
export function scrollShift(strip: ScrollStrip, vertical: boolean, scrollAtStart: number): number {
  return (vertical ? strip.scrollTop : strip.scrollLeft) - scrollAtStart
}
