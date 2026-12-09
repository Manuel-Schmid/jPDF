/**
 * Recovery from GPU resets. Page and thumbnail canvases are GPU canvases
 * (pdfEngine's `enableHWA`). When the GPU process crashes or the driver
 * resets, every one of them loses its pixels at once, and Chromium does not
 * reliably give their contexts back (large page canvases stayed lost for
 * good in WebView2 158), so waiting for `contextrestored` left pages white and
 * thumbnails black (#358).
 *
 * Instead, the first lost context starts a short wait for the GPU process to
 * come back; then the caches drop every render (`onGpuReset`) and `count`
 * goes up, which the views read in their render effects: they render again
 * into new canvases. Further losses during the wait are the same reset. A
 * GPU that keeps crashing is switched off by the browser after a few tries,
 * and the renders after that are software ones that stay.
 */

/** Wait after the first lost context: the GPU process restarts meanwhile, and every canvas reports in. */
export const SETTLE_MS = 250

let count = $state(0)
const handlers: (() => void)[] = []
let timer: ReturnType<typeof setTimeout> | null = null
const lost = new WeakSet<HTMLCanvasElement>()

export const gpuResets = {
  /** Bumped after each GPU reset: read it in an effect that renders into a canvas, to render again. */
  get count(): number {
    return count
  },
}

/** Runs `fn` after each GPU reset, before the views render again (caches drop their lost renders here). */
export function onGpuReset(fn: () => void): void {
  handlers.push(fn)
}

/** Reports a GPU reset when `canvas` loses its context. */
export function watchContextLoss(canvas: HTMLCanvasElement): void {
  canvas.addEventListener('contextlost', contextLost)
}

/**
 * Whether `canvas` (watched) lost its pixels. A render that was running
 * during a reset finishes into a blank canvas: it must not be cached.
 */
export function isLost(canvas: HTMLCanvasElement): boolean {
  return lost.has(canvas)
}

function contextLost(this: HTMLCanvasElement): void {
  lost.add(this)
  if (timer !== null) return
  timer = setTimeout(() => {
    timer = null
    for (const fn of handlers) fn()
    count++
  }, SETTLE_MS)
}
