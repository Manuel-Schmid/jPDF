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
