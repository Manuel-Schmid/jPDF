import type { RGB } from '../core/session/model'

const HEX = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i

function channel(v: number): string {
  const n = Math.round(Math.min(1, Math.max(0, v)) * 255)
  return n.toString(16).padStart(2, '0')
}

/** RGB (0..1) → `#rrggbb` (lower case). */
export function rgbToHex([r, g, b]: RGB): string {
  return `#${channel(r)}${channel(g)}${channel(b)}`
}

/** `#rrggbb` → RGB (0..1, rounded to 3 decimals), or null if malformed. */
export function hexToRgb(hex: string): RGB | null {
  const m = HEX.exec(hex.trim())
  if (!m) return null
  const c = (s: string) => Math.round((parseInt(s, 16) / 255) * 1000) / 1000
  return [c(m[1]), c(m[2]), c(m[3])]
}

/**
 * A typed or pasted hex code → RGB, or null if it is not one: `#` optional,
 * 6 digits or 3 (`#f80` = `#ff8800`), any case, surrounding spaces ignored.
 */
export function parseHex(text: string): RGB | null {
  const m = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(text.trim())
  if (!m) return null
  const d = m[1].length === 3 ? [...m[1]].map((c) => c + c).join('') : m[1]
  return hexToRgb(`#${d}`)
}

/** Whether a colour is very dark (luma below 0.2). */
export function isDark([r, g, b]: RGB): boolean {
  return 0.2126 * r + 0.7152 * g + 0.0722 * b < 0.2
}

/** WCAG relative luminance of an sRGB colour (0..1 channels). */
function luminance([r, g, b]: RGB): number {
  const lin = (c: number) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b)
}

/** The dark theme's toolbar strip (--bg-deep in tokens.css). */
export const TOOLBAR_STRIP: RGB = [9 / 255, 11 / 255, 16 / 255]
/** The same strip in the light theme. */
export const TOOLBAR_STRIP_LIGHT: RGB = [246 / 255, 247 / 255, 249 / 255]

/** Contrast a tool icon's colour gets on the dark toolbar strip. */
const ICON_CONTRAST = 4.5

/**
 * `color` as tool icons show it on the dark toolbar strip: one that is hard to
 * see there is mixed with just enough white to reach `ICON_CONTRAST` (black
 * turns grey, navy a lighter blue); any other is returned as is.
 */
export function liftForToolbar(color: RGB): RGB {
  const target = ICON_CONTRAST * (luminance(TOOLBAR_STRIP) + 0.05) - 0.05
  if (luminance(color) >= target) return color
  const mix = (t: number): RGB => [
    color[0] + (1 - color[0]) * t,
    color[1] + (1 - color[1]) * t,
    color[2] + (1 - color[2]) * t,
  ]
  let lo = 0
  let hi = 1
  for (let i = 0; i < 10; i++) {
    const mid = (lo + hi) / 2
    if (luminance(mix(mid)) < target) lo = mid
    else hi = mid
  }
  return mix(hi)
}

/** Contrast a thin line in a tool icon gets on the light toolbar strip: low, so yellow stays yellow. */
const LIGHT_ICON_CONTRAST = 1.8

/** The same for the light theme's strip: one too bright to see there is mixed with black. */
export function sinkForToolbar(color: RGB): RGB {
  const target = (luminance(TOOLBAR_STRIP_LIGHT) + 0.05) / LIGHT_ICON_CONTRAST - 0.05
  if (luminance(color) <= target) return color
  const mix = (t: number): RGB => [color[0] * t, color[1] * t, color[2] * t]
  let lo = 0
  let hi = 1
  for (let i = 0; i < 10; i++) {
    const mid = (lo + hi) / 2
    if (luminance(mix(mid)) > target) hi = mid
    else lo = mid
  }
  return mix(lo)
}

/** `color` as CSS, or `adjusted` while the theme's `variable` is 1. */
function themed(color: RGB, adjusted: RGB, variable: string): string {
  const channels = color.map((c, i) => {
    const from = Math.round(c * 255)
    return `calc(${from} + ${Math.round(adjusted[i] * 255) - from} * var(${variable}))`
  })
  return `rgb(${channels.join(', ')})`
}

/**
 * CSS colour for an area filled in a tool icon: `liftForToolbar` in the dark
 * theme, the exact colour in the light one. The theme's --icon-lift (1 or 0)
 * picks between them, so switching themes re-renders no icon.
 */
export function iconFill(color: RGB): string {
  const lifted = liftForToolbar(color)
  return lifted === color ? rgbToHex(color) : themed(color, lifted, '--icon-lift')
}

/**
 * CSS colour for the lines of a tool icon: as `iconFill`, and
 * `sinkForToolbar` in the light theme, where thin bright lines vanish. No
 * colour needs both.
 */
export function iconColor(color: RGB): string {
  const sunk = sinkForToolbar(color)
  return sunk === color ? iconFill(color) : themed(color, sunk, '--icon-sink')
}

/**
 * Whether dark ink reads better than light ink on `color` drawn at `opacity`
 * over `backdrop` (browsers blend in sRGB): compares the contrast against
 * black and white.
 */
export function prefersDarkInk(color: RGB, opacity: number, backdrop: RGB): boolean {
  const mix = (i: number) => backdrop[i] + (color[i] - backdrop[i]) * opacity
  const l = luminance([mix(0), mix(1), mix(2)])
  return (l + 0.05) / 0.05 > 1.05 / (l + 0.05)
}
