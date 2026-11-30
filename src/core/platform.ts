/**
 * The platform the app runs on, for the few places that look or behave
 * differently on macOS (title bar, the ⌘ key). Read once from the
 * webview's user agent: synchronous, no IPC, and it can't change while the
 * app runs. WebView2 on Windows reports "Windows NT", WKWebView on macOS
 * "Macintosh".
 */

/** Whether `userAgent` is a Mac's. */
export function isMacUserAgent(userAgent: string): boolean {
  return /Macintosh|Mac OS X/.test(userAgent)
}

export const isMac = typeof navigator !== 'undefined' && isMacUserAgent(navigator.userAgent)

/**
 * Whether the app's main modifier is held: ⌘ on macOS, Ctrl elsewhere. It is
 * what the shortcut catalog writes as `Ctrl`, so components with their own
 * key handlers use it instead of reading `ctrlKey` / `metaKey` themselves.
 */
export function primaryModifier(e: KeyboardEvent | MouseEvent): boolean {
  return isMac ? e.metaKey : e.ctrlKey
}

/**
 * Whether a press is a plain primary click: the left button, except a
 * Ctrl-click with the mouse or touchpad on macOS, which means right-click
 * there (a `contextmenu` event follows). Pen and touch presses are taken as
 * they come. Code that acts on a left press uses this, so a Mac right-click
 * never also draws, selects or drags.
 */
export function isPrimaryPress(e: MouseEvent, mac = isMac): boolean {
  if (e.button !== 0) return false
  const type = (e as Partial<PointerEvent>).pointerType
  const pointing = type !== 'pen' && type !== 'touch'
  return !(mac && pointing && e.ctrlKey)
}
