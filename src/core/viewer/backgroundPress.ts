import type { BackgroundGesture } from '../registry/tools'

/**
 * Sends presses on the viewer's background to `gesture` (see
 * ToolHandler.background): a left press of a mouse or pen whose target is
 * one of `background` (the scroll container and the boxes that hold the
 * pages, not a page or an explanation field), not on a scrollbar, and not
 * taken by space-panning (which prevents it). Fingers keep scrolling. The
 * pointer is captured on `el`, so the gesture's moves and release come here
 * wherever the pointer goes. Returns what stops listening (cancelling a
 * gesture in progress).
 */
export function trackBackgroundPresses(
  el: HTMLElement,
  background: () => readonly (Element | undefined)[],
  gesture: BackgroundGesture,
): () => void {
  let pointer: number | null = null

  const onScrollbar = (e: PointerEvent) => {
    const r = el.getBoundingClientRect()
    return e.clientX - r.left >= el.clientWidth || e.clientY - r.top >= el.clientHeight
  }

  function down(e: PointerEvent) {
    if (pointer !== null || e.button !== 0 || e.pointerType === 'touch' || e.defaultPrevented) return
    if (!background().includes(e.target as Element) || (e.target === el && onScrollbar(e))) return
    pointer = e.pointerId
    try {
      el.setPointerCapture(e.pointerId)
    } catch {
      // Pointer already gone; the gesture ends with the next up/cancel.
    }
    gesture.down(e)
  }

  function move(e: PointerEvent) {
    if (e.pointerId === pointer) gesture.move(e)
  }

  function up(e: PointerEvent) {
    if (e.pointerId !== pointer) return
    pointer = null
    gesture.up(e)
  }

  function cancel(e: PointerEvent) {
    if (e.pointerId !== pointer) return
    pointer = null
    gesture.cancel()
  }

  el.addEventListener('pointerdown', down)
  el.addEventListener('pointermove', move)
  el.addEventListener('pointerup', up)
  el.addEventListener('pointercancel', cancel)
  // Capture lost without an up (up clears `pointer` first, so this then does nothing).
  el.addEventListener('lostpointercapture', cancel)
  return () => {
    el.removeEventListener('pointerdown', down)
    el.removeEventListener('pointermove', move)
    el.removeEventListener('pointerup', up)
    el.removeEventListener('pointercancel', cancel)
    el.removeEventListener('lostpointercapture', cancel)
    if (pointer === null) return
    pointer = null
    gesture.cancel()
  }
}
