import type { RGB } from '../../core/session/model'
import { rgbToHex } from '../../ui/color'

/** Diameter range (CSS px) of the stylus tip dot: thin pens stay tiny, thick ones never get bulky. */
export const DOT_MIN = 5
export const DOT_MAX = 12

/** The tip dot's diameter for a pen `width` (pt): a size cue only, clamped to DOT_MIN..DOT_MAX, in half pixels. */
export function dotDiameter(width: number): number {
  const d = Math.min(DOT_MAX, Math.max(DOT_MIN, 4 + width))
  return Math.round(d * 2) / 2
}

let memo: { key: string; css: string } | null = null

/**
 * The pen's cursor for a stylus: a dot in the ink colour, centred on the hot
 * spot, ringed by a dark hairline and a white halo so it shows on white
 * pages and dark slides alike, with black or white ink. Memoised on colour
 * and diameter, so it is rebuilt only when those change.
 */
export function penDotCursor(color: RGB, width: number): string {
  const hex = rgbToHex(color)
  const r = dotDiameter(width) / 2
  const key = `${hex} ${r}`
  if (memo?.key === key) return memo.css
  const svg =
    '<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24">' +
    `<circle cx="12" cy="12" r="${r + 2}" fill="white"/>` +
    `<circle cx="12" cy="12" r="${r + 1}" fill="black"/>` +
    `<circle cx="12" cy="12" r="${r}" fill="${hex}"/></svg>`
  const css = `url("data:image/svg+xml,${encodeURIComponent(svg)}") 12 12, crosshair`
  memo = { key, css }
  return css
}
