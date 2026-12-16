import type { ToolbarPosition } from '../core/settings/preferences'

/** How close (CSS px) to the toolbar's edge the pointer counts as at it; a finger needs more to hit. */
export const EDGE_PX = 4
export const TOUCH_EDGE_PX = 16
/**
 * While the toolbar shows, how far (CSS px) from its edge the pointer may be
 * without it hiding: the toolbar (52), the scrollbar beside it (10) and room
 * to miss it by.
 */
export const KEEP_PX = 100
/** How long the pointer rests at the edge before the toolbar shows: passing by, or going for the scrollbar, doesn't open it. */
export const REVEAL_MS = 250
/** How long the toolbar stays once the pointer left it, so a small slip doesn't close it. */
export const HIDE_MS = 400

/** Whether a point is within `reach` px of the window edge the toolbar sits at. */
export function atToolbarEdge(
  position: ToolbarPosition,
  x: number,
  y: number,
  width: number,
  height: number,
  reach = EDGE_PX,
): boolean {
  switch (position) {
    case 'left':
      return x < reach
    case 'right':
      return x >= width - reach
    case 'top':
      return y < reach
    case 'bottom':
      return y >= height - reach
  }
}

export interface RevealOptions {
  position: () => ToolbarPosition
  /** The toolbar's region; its popups are inside it, so they count as the toolbar. */
  region: () => HTMLElement | undefined
}

/**
 * Shows the toolbar over the page in fullscreen while it isn't pinned: the
 * mouse (or a hovering pen) rests at its edge, or a pen or finger taps there.
 * It hides again once the pointer leaves it, but not while one of its popups
 * is open (`busy`).
 *
 * It listens on the window instead of covering the edge with a strip: the
 * scrollbar can be at the same edge and must keep working. `start` only runs
 * in fullscreen, and a pointer move costs a comparison.
 */
export class FullscreenToolbar {
  revealed = $state(false)
  private isBusy = false
  private revealTimer: ReturnType<typeof setTimeout> | undefined
  private hideTimer: ReturnType<typeof setTimeout> | undefined
  /** Set by a press (a stroke, the scrollbar) until the pointer is away from the edge again. */
  private pressed = false
  /** Whether the pointer was last seen at (or, with the toolbar shown, near) its edge, and on which element. */
  private atEdge = false
  private over: Node | null = null
  private region: () => HTMLElement | undefined = () => undefined

  /** A popup of the toolbar is open, or one of its buttons is being dragged. */
  set busy(on: boolean) {
    this.isBusy = on
    if (on) this.cancelHide()
    else if (this.revealed && !this.onToolbar()) this.scheduleHide()
  }

  /** Shown until the pointer has been on it and left (right after unpinning, with the pointer on the pin). */
  reveal(): void {
    this.cancelReveal()
    this.cancelHide()
    this.revealed = true
  }

  hide(): void {
    this.cancelReveal()
    this.cancelHide()
    this.revealed = false
  }

  /** Follows the pointer until the returned function is called, which also hides the toolbar. */
  start({ position, region }: RevealOptions, target: Window = window): () => void {
    this.region = region
    this.pressed = false
    const near = (e: PointerEvent, reach = EDGE_PX) =>
      atToolbarEdge(position(), e.clientX, e.clientY, target.innerWidth, target.innerHeight, reach)

    const onMove = (e: PointerEvent) => {
      // A finger has no hover, and a pressed pointer is drawing or dragging.
      if (e.pointerType === 'touch' || e.buttons !== 0) return
      this.atEdge = near(e, this.revealed ? KEEP_PX : EDGE_PX)
      this.over = e.target as Node | null
      if (!this.atEdge) this.pressed = false
      if (this.revealed) {
        if (this.onToolbar()) this.cancelHide()
        else this.scheduleHide()
      } else if (!this.atEdge) this.cancelReveal()
      else if (!this.pressed && this.revealTimer === undefined) {
        this.revealTimer = setTimeout(() => {
          this.revealTimer = undefined
          if (!modalOpen(target)) this.reveal()
        }, REVEAL_MS)
      }
    }

    const onDown = (e: PointerEvent) => {
      this.cancelReveal()
      this.pressed = true
      const el = e.target as Element | null
      if (this.revealed) {
        this.over = el
        this.atEdge = near(e, KEEP_PX)
        // A press on the page puts it away at once (an open popup closes first,
        // then `busy` ends); one on the scrollbar beside it keeps it, however
        // far the drag strays.
        if (this.onToolbar()) this.cancelHide()
        else if (!this.isBusy) this.hide()
        return
      }
      if (e.pointerType === 'mouse' || !near(e, e.pointerType === 'touch' ? TOUCH_EDGE_PX : EDGE_PX) || modalOpen(target)) return
      // The tap opens the toolbar; it must not also draw on the page.
      if (el?.closest?.('.viewer-region')) e.stopPropagation()
      this.reveal()
    }

    // Off the window, e.g. onto a second screen. A pen or finger also "leaves" by lifting.
    const onLeave = (e: PointerEvent) => {
      if (e.pointerType !== 'mouse') return
      this.cancelReveal()
      this.pressed = false
      this.atEdge = false
      this.over = null
      if (this.revealed) this.scheduleHide()
    }

    const root = target.document.documentElement
    target.addEventListener('pointermove', onMove, { passive: true, capture: true })
    target.addEventListener('pointerdown', onDown, true)
    root.addEventListener('pointerleave', onLeave)
    return () => {
      target.removeEventListener('pointermove', onMove, true)
      target.removeEventListener('pointerdown', onDown, true)
      root.removeEventListener('pointerleave', onLeave)
      this.hide()
    }
  }

  private onToolbar(): boolean {
    return this.atEdge || !!(this.over && this.region()?.contains(this.over))
  }

  private scheduleHide(): void {
    if (this.isBusy || this.hideTimer !== undefined) return
    this.hideTimer = setTimeout(() => this.hide(), HIDE_MS)
  }

  private cancelReveal(): void {
    clearTimeout(this.revealTimer)
    this.revealTimer = undefined
  }

  private cancelHide(): void {
    clearTimeout(this.hideTimer)
    this.hideTimer = undefined
  }
}

const modalOpen = (w: Window) => !!w.document.querySelector('[aria-modal="true"]')

export const fullscreenToolbar = new FullscreenToolbar()
