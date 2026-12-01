import type { Point } from '../../core/session/model'
import type { ScreenRect } from '../../core/geometry/quads'

/**
 * Dark-background detection for the marker's Highlighter look: multiply
 * blending makes a bright stripe on white paper but nearly vanishes on a dark
 * page (colour × dark ≈ dark), so marks made on a dark background are drawn
 * normal-blended at reduced opacity instead (the See-through look, which
 * Settings → Colours can also pick for every mark, without detection).
 *
 * Detection leans towards light: a wrong "dark" washes a mark out on a light
 * page and is written into the PDF, a wrong "light" only leaves a faint mark
 * on a dark one. So a mark counts as dark only when most of the background
 * under it is clearly dark.
 *
 * Reads the page's rendered `<canvas>`: the PDF's own pixels, before the CSS
 * filter of dark page colours (a white page shown dark stays multiply). Only a
 * few tiny patches are read, once per mark (pointerdown / commit), never while
 * drawing or rendering.
 */

/**
 * A pixel whose luminance (0..1) is below this counts as dark. Mid tones
 * (grey bands, coloured boxes) stay above it: multiply still shows on them.
 */
export const DARK_LUMINANCE = 0.3
/**
 * Share of dark pixels, pooled over every patch read, from which a mark
 * counts as made on a dark background: clearly most of it. Glyph ink of dark
 * text (even bold headings) covers well under half of a patch sized to the
 * line, so light pages stay multiply; light text on a dark slide leaves most
 * pixels dark. A mark across a dark-to-light boundary goes by its larger part.
 */
export const DARK_SHARE = 0.6
/** Pixels less opaque than this are skipped: a canvas that lost its pixels reads transparent black, not dark. */
const MIN_ALPHA = 128
/** Opacity factor for marks on a dark background (normal blend over light text). */
export const DARK_OPACITY_FACTOR = 0.4
/** Most patches read per mark. */
export const MAX_SAMPLES = 16
/**
 * Smallest patch edge (CSS px; canvas px follow the render scale): its median
 * is the background unless glyph ink covers most of the patch. Body text.
 */
export const PATCH_CSS_PX = 6
/**
 * Patch edge per CSS px of line height (see patchForHeight): large or bold
 * text has stems wider than PATCH_CSS_PX, so a fixed patch on a stem reads
 * the ink, not the paper (a heading on light paper then counted as dark).
 * A patch over half the line spans stems and the gaps between them.
 */
export const PATCH_PER_LINE = 0.6
/** Largest patch edge (CSS px). */
export const MAX_PATCH_CSS_PX = 32
/** Most pixels read along a patch edge: larger patches are read with a stride. */
const MAX_PATCH_STEPS = 24

/** Relative luminance of 8-bit sRGB values (Rec. 709 weights), 0..1. */
export const luminance = (r: number, g: number, b: number): number =>
  (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255

/** Dark and counted (opaque) pixels of a patch, or of several patches together. */
export interface PixelCount {
  dark: number
  total: number
}

/**
 * Counts the opaque pixels of RGBA data and the dark ones among them; with
 * `width` and `step` > 1, every `step`-th pixel in each direction of a
 * `width`-pixel-wide image. Adds to `into` when given.
 */
export function countDark(
  rgba: ArrayLike<number>,
  width = 0,
  step = 1,
  into: PixelCount = { dark: 0, total: 0 },
): PixelCount {
  const add = (i: number) => {
    if (rgba[i + 3] < MIN_ALPHA) return
    into.total++
    if (luminance(rgba[i], rgba[i + 1], rgba[i + 2]) < DARK_LUMINANCE) into.dark++
  }
  if (step <= 1 || width <= 0) {
    for (let i = 0; i + 3 < rgba.length; i += 4) add(i)
  } else {
    const height = Math.floor(rgba.length / 4 / width)
    for (let y = 0; y < height; y += step) for (let x = 0; x < width; x += step) add((y * width + x) * 4)
  }
  return into
}

/** Whether pixels counted so make a dark background: most of them dark (none counted: no). */
export function isDarkBackground({ dark, total }: PixelCount): boolean {
  return total > 0 && dark / total >= DARK_SHARE
}

/** At most `max` items, evenly spread over `items` (first and last kept). */
export function spread<T>(items: readonly T[], max: number): T[] {
  if (items.length <= max) return items.slice()
  if (max <= 1) return items.slice(0, max)
  const out: T[] = []
  for (let i = 0; i < max; i++) out.push(items[Math.round((i * (items.length - 1)) / (max - 1))])
  return out
}

/** Patch edge (CSS px) for text `height` CSS px high: PATCH_PER_LINE of it, within PATCH_CSS_PX..MAX_PATCH_CSS_PX. */
export function patchForHeight(height: number): number {
  if (!Number.isFinite(height)) return PATCH_CSS_PX
  return Math.min(MAX_PATCH_CSS_PX, Math.max(PATCH_CSS_PX, Math.round(height * PATCH_PER_LINE)))
}

/** Patch edge (CSS px) for marking text in these line boxes: by their median height (mixed sizes: the usual one). */
export function patchFor(rects: readonly ScreenRect[]): number {
  const heights = rects.map((r) => r.bottom - r.top).filter((h) => h > 0).sort((a, b) => a - b)
  return heights.length === 0 ? PATCH_CSS_PX : patchForHeight(heights[heights.length >> 1])
}

/** How far above and below a line box (per line height) rectSamples reads the leading. */
const LEADING = 0.3

/**
 * Sample points (client px) for text line boxes: inside each box (background
 * between glyphs, upper part and middle) and just above and below it, in the
 * leading between lines, where there is no ink at all.
 */
export function rectSamples(rects: readonly ScreenRect[]): Point[] {
  const out: Point[] = []
  for (const r of rects) {
    const w = r.right - r.left
    const h = r.bottom - r.top
    if (w <= 0 || h <= 0) continue
    const mid = r.left + w / 2
    out.push([mid, r.top - LEADING * h])
    for (const v of [0.2, 0.5])
      for (const u of [0.25, 0.75]) out.push([r.left + u * w, r.top + v * h])
    out.push([mid, r.bottom + LEADING * h])
  }
  return out
}

/**
 * Sample points (client px) for a stroke of width `r * 2`: each point and
 * the band's upper and lower edge beside it, where there is more background
 * than on the text a marker runs along.
 */
export function bandSamples(points: readonly Point[], r: number): Point[] {
  const d = r * 0.8
  return points.flatMap(([x, y]): Point[] => [
    [x, y - d],
    [x, y],
    [x, y + d],
  ])
}

/** The rendered canvas of a page element (its direct child), if any. */
export function canvasOf(page: Element | null | undefined): HTMLCanvasElement | null {
  const c = page?.querySelector(':scope > canvas')
  return c instanceof HTMLCanvasElement ? c : null
}

/** The rendered canvas of the page under client point (x, y), if any. */
export function pageCanvasAt(x: number, y: number): HTMLCanvasElement | null {
  if (
    typeof document.elementsFromPoint !== 'function' ||
    !Number.isFinite(x) ||
    !Number.isFinite(y)
  )
    return null
  for (const el of document.elementsFromPoint(x, y)) {
    if (el instanceof HTMLCanvasElement && el.parentElement && canvasOf(el.parentElement) === el)
      return el
    const c = canvasOf(el)
    if (c) return c
  }
  return null
}

/**
 * Whether `canvas` is dark under the client points (at most MAX_SAMPLES of
 * them, a `patchCss` CSS px square each: see patchFor for text), judged on
 * all their pixels together. Null when nothing could be read: no canvas or 2D
 * context, every point off the canvas, or only transparent pixels.
 */
export function sampleDark(
  canvas: HTMLCanvasElement | null,
  points: readonly Point[],
  patchCss = PATCH_CSS_PX,
): boolean | null {
  if (!canvas || canvas.width === 0 || canvas.height === 0) return null
  const box = canvas.getBoundingClientRect()
  if (box.width <= 0 || box.height <= 0) return null
  let ctx: CanvasRenderingContext2D | null = null
  try {
    ctx = canvas.getContext('2d')
  } catch {
    return null
  }
  if (!ctx) return null
  const sx = canvas.width / box.width
  const sy = canvas.height / box.height
  const css = Math.min(MAX_PATCH_CSS_PX, Math.max(PATCH_CSS_PX, patchCss))
  // Canvas px follow the render scale: at least 3, at most what a 3× render gives.
  const size = Math.min(MAX_PATCH_CSS_PX * 3, Math.max(3, Math.round(css * sx)), canvas.width, canvas.height)
  const half = size >> 1
  // A large patch is read with a stride: at most MAX_PATCH_STEPS² pixels each.
  const step = Math.ceil(size / MAX_PATCH_STEPS)
  const count: PixelCount = { dark: 0, total: 0 }
  for (const [cx, cy] of spread(points, MAX_SAMPLES)) {
    const x = Math.floor((cx - box.left) * sx)
    const y = Math.floor((cy - box.top) * sy)
    if (x < 0 || y < 0 || x >= canvas.width || y >= canvas.height) continue
    const px = Math.min(Math.max(0, x - half), canvas.width - size)
    const py = Math.min(Math.max(0, y - half), canvas.height - size)
    try {
      countDark(ctx.getImageData(px, py, size, size).data, size, step, count)
    } catch {
      return null
    }
  }
  return count.total === 0 ? null : isDarkBackground(count)
}

/**
 * Blend and opacity of a mark with set `opacity`: see-through (on a dark
 * background, or with the See-through look) or the highlighter's multiply.
 */
export function markStyle(
  seeThrough: boolean,
  opacity: number,
): { blend: 'normal' | 'multiply'; opacity: number } {
  return seeThrough
    ? { blend: 'normal', opacity: opacity * DARK_OPACITY_FACTOR }
    : { blend: 'multiply', opacity }
}
