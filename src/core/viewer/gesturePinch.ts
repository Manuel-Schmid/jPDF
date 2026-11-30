/**
 * Touchpad pinch on macOS. WKWebView doesn't report it as Ctrl+wheel the way
 * WebView2 does; it sends Safari's gesture events (`gesturestart`,
 * `gesturechange`, `gestureend`), whose `scale` is relative to the start of
 * the gesture. WKWebView's own pinch magnification is off (wry never turns
 * on `allowsMagnification`), which is what makes WebKit hand the gesture to
 * the page; cancelling the events keeps it from doing anything else with it.
 * WebView2 never sends these events, so on Windows this stays idle.
 */

/** The fields of Safari's GestureEvent used here (not in the DOM typings). */
interface GestureEventLike extends Event {
  scale: number
  clientX: number
  clientY: number
}

export interface GesturePinchHandlers {
  /** A pinch began with the pointer at this client position. */
  start(clientX: number, clientY: number): void
  /** The pinch zoomed by `factor` since the previous call. */
  change(factor: number): void
  end(): void
}

const TYPES = ['gesturestart', 'gesturechange', 'gestureend'] as const

/** Calls `handlers` for each touchpad pinch on `target`. Returns the disposer. */
export function trackGesturePinch(target: EventTarget, handlers: GesturePinchHandlers): () => void {
  /** The scale at the last change; null when no pinch is running. */
  let last: number | null = null
  const onEvent = (e: Event) => {
    e.preventDefault()
    const g = e as GestureEventLike
    if (e.type === 'gesturestart') {
      last = 1
      handlers.start(g.clientX, g.clientY)
    } else if (last === null) {
      // A change or end without a start (it began outside `target`): not ours.
    } else if (e.type === 'gesturechange') {
      // A malformed scale would turn the zoom into NaN or 0.
      if (!(g.scale > 0) || !Number.isFinite(g.scale)) return
      handlers.change(g.scale / last)
      last = g.scale
    } else {
      last = null
      handlers.end()
    }
  }
  for (const type of TYPES) target.addEventListener(type, onEvent, { passive: false })
  return () => {
    for (const type of TYPES) target.removeEventListener(type, onEvent)
  }
}
