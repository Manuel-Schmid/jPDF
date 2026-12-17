/** How long (ms) a finger rests before its long-press opens the context menu. */
export const LONG_PRESS_MS = 450
/** Travel (CSS px) after which a held finger is moving (panning), not long-pressing. */
export const LONG_PRESS_SLOP_PX = 6
/** After a long-press, how long (ms) past the lift a trailing click or native menu is swallowed. */
const AFTERMATH_MS = 400

/**
 * Where a finger long-press is left alone: text fields keep the WebView's
 * own (select, caret), and `[data-finger-draws]` marks a page where one finger
 * draws with the active tool (see Overlay), so holding it still never
 * interrupts a stroke.
 */
const SKIP =
  'textarea, input, [contenteditable]:not([contenteditable="false"]), [data-finger-draws]'

/**
 * Where a pen tip held still long-presses like a finger (the toolbar's tool
 * buttons). Everywhere else the pen draws, selects or right-clicks with its
 * barrel button, so a held tip is left alone.
 */
export const PEN_LONG_PRESS = '[data-pen-long-press]'

/** The `contextmenu` events sent by the recognizer (see isTouchMenu). */
const synthetic = new WeakSet<Event>()

/**
 * Whether a `contextmenu` event comes from a long-press: one of
 * trackLongPress (a finger, or a pen tip in PEN_LONG_PRESS), or a native one
 * the WebView sent for a touch.
 */
export function isTouchMenu(e: Event): boolean {
  return synthetic.has(e) || (e as Partial<PointerEvent>).pointerType === 'touch'
}

/** Like isTouchMenu, but also a native menu for a pen (Windows' press-and-hold). */
export function isHoldMenu(e: Event): boolean {
  return isTouchMenu(e) || (e as Partial<PointerEvent>).pointerType === 'pen'
}

export interface LongPressOptions {
  /** Whether a pen is in range (palm rejection): no long-press then. */
  penNear?: () => boolean
}

/**
 * Finger long-press opens context menus: a single finger held still for
 * LONG_PRESS_MS sends a `contextmenu` event (at the finger, to the element it
 * pressed), so every right-click menu of the app opens by touch through its
 * usual handler. Pages take touch input themselves (`touch-action: none`),
 * where the WebView's own long-press does not reliably fire.
 *
 * The press is dropped when the finger moves more than LONG_PRESS_SLOP_PX
 * (it pans), lifts, is cancelled, a second finger comes down (a pinch), or a
 * pen comes in range. Once the menu is sent, the WebView's own `contextmenu`
 * for the same touch and the click its lift may cause are swallowed, so the
 * menu neither opens twice nor closes at once. A native touch menu that comes
 * first wins: the timer stops. One timer per resting finger; nothing runs
 * for mouse input, nor for a pen outside PEN_LONG_PRESS, where its tip
 * long-presses the same way (and a native pen press-and-hold menu counts as
 * the WebView's own). Returns the disposer.
 */
export function trackLongPress(target: Window, opts: LongPressOptions = {}): () => void {
  /** Fingers on the screen. */
  const fingers = new Set<number>()
  /** The press being timed. */
  let pending: {
    id: number
    x: number
    y: number
    startX: number
    startY: number
    el: Element
    pointerType: string
    timer: ReturnType<typeof setTimeout>
  } | null = null
  /** The finger whose long-press opened a menu, until it lifts. */
  let fired: number | null = null
  /** Until when (performance.now) the lift's click and a late native menu are swallowed. */
  let afterUntil = -Infinity

  function cancel() {
    if (!pending) return
    clearTimeout(pending.timer)
    pending = null
  }

  function fire() {
    const p = pending
    pending = null
    // A finger's press is a resting palm once a pen comes in range.
    if (!p || (p.pointerType === 'touch' && opts.penNear?.())) return
    const el = p.el.isConnected ? p.el : target.document.elementFromPoint(p.x, p.y)
    if (!el) return
    fired = p.id
    const menu = new PointerEvent('contextmenu', {
      bubbles: true,
      cancelable: true,
      composed: true,
      clientX: p.x,
      clientY: p.y,
      pointerId: p.id,
      pointerType: p.pointerType,
      isPrimary: true,
    })
    synthetic.add(menu)
    el.dispatchEvent(menu)
  }

  /** Starts timing a press on `el` (an element not in SKIP). */
  function start(e: PointerEvent, el: Element) {
    pending = {
      id: e.pointerId,
      x: e.clientX,
      y: e.clientY,
      startX: e.clientX,
      startY: e.clientY,
      el,
      pointerType: e.pointerType,
      timer: setTimeout(fire, LONG_PRESS_MS),
    }
  }

  const onDown = (e: PointerEvent) => {
    if (e.pointerType === 'pen') {
      cancel()
      // The tip only (button 0): the barrel button and the eraser keep their own behaviour.
      const el = e.target
      if (e.button === 0 && el instanceof Element && el.closest(PEN_LONG_PRESS) && !el.closest(SKIP)) start(e, el)
      return
    }
    if (e.pointerType !== 'touch') return
    // The primary touch is the first finger down: no other is on the screen
    // (also forgets one whose lift was missed).
    if (e.isPrimary) fingers.clear()
    fingers.add(e.pointerId)
    // A second finger: a pinch (or two-finger scroll), never a menu.
    if (fingers.size > 1 || !e.isPrimary) return cancel()
    cancel()
    if (opts.penNear?.()) return
    const el = e.target
    if (!(el instanceof Element) || el.closest(SKIP)) return
    start(e, el)
  }

  const onMove = (e: PointerEvent) => {
    if (!pending) return
    if (e.pointerId !== pending.id) {
      // A pen in range (hovering): the touch is a resting palm.
      if (e.pointerType === 'pen') cancel()
      return
    }
    if (Math.hypot(e.clientX - pending.startX, e.clientY - pending.startY) > LONG_PRESS_SLOP_PX)
      return cancel()
    pending.x = e.clientX
    pending.y = e.clientY
  }

  const onUp = (e: PointerEvent) => {
    if (e.pointerType !== 'touch' && e.pointerType !== 'pen') return
    fingers.delete(e.pointerId)
    if (pending?.id === e.pointerId) cancel()
    if (fired === e.pointerId) {
      fired = null
      afterUntil = performance.now() + AFTERMATH_MS
    }
  }

  const swallowing = () => fired !== null || performance.now() < afterUntil

  const onContextMenu = (e: Event) => {
    if (synthetic.has(e)) return
    if (pending && isHoldMenu(e)) {
      // The WebView's own long-press came first: that one opens the menu.
      cancel()
      return
    }
    if (swallowing() && isHoldMenu(e)) {
      e.preventDefault()
      e.stopImmediatePropagation()
    }
  }

  const onClick = (e: MouseEvent) => {
    if (!swallowing()) return
    // Only the click the lift itself causes.
    afterUntil = -Infinity
    e.preventDefault()
    e.stopImmediatePropagation()
  }

  target.addEventListener('pointerdown', onDown, true)
  target.addEventListener('pointermove', onMove, true)
  target.addEventListener('pointerup', onUp, true)
  target.addEventListener('pointercancel', onUp, true)
  target.addEventListener('contextmenu', onContextMenu, true)
  target.addEventListener('click', onClick, true)
  return () => {
    cancel()
    target.removeEventListener('pointerdown', onDown, true)
    target.removeEventListener('pointermove', onMove, true)
    target.removeEventListener('pointerup', onUp, true)
    target.removeEventListener('pointercancel', onUp, true)
    target.removeEventListener('contextmenu', onContextMenu, true)
    target.removeEventListener('click', onClick, true)
  }
}
