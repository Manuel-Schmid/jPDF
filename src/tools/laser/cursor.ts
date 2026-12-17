import type { RGB } from '../../core/session/model'
import { rgbToHex } from '../../ui/color'

let memo: { hex: string; css: string } | null = null

/**
 * The laser's cursor, which is its dot: a bright core in the laser colour
 * inside a soft glow of it, with a white rim so it also shows on pages of
 * the same colour. 24x24 (well under the 32 px browsers always show), hot
 * spot in the middle. Memoised on the colour.
 */
export function laserCursor(color: RGB): string {
  const hex = rgbToHex(color)
  if (memo?.hex === hex) return memo.css
  const svg =
    '<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24">' +
    `<defs><radialGradient id="g"><stop offset="0.3" stop-color="${hex}" stop-opacity="0.6"/>` +
    `<stop offset="1" stop-color="${hex}" stop-opacity="0"/></radialGradient></defs>` +
    '<circle cx="12" cy="12" r="12" fill="url(#g)"/>' +
    '<circle cx="12" cy="12" r="5" fill="white"/>' +
    `<circle cx="12" cy="12" r="4" fill="${hex}"/></svg>`
  const css = `url("data:image/svg+xml,${encodeURIComponent(svg)}") 12 12, crosshair`
  memo = { hex, css }
  return css
}
