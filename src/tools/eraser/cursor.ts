/*
 * Both cursors are 32x32: browsers show the fallback instead of a larger one
 * near the window's edge. A white outline around the dark one keeps them
 * visible on white pages and dark slides alike.
 */
const SIZE = 32
const C = SIZE / 2

const cssCursor = (content: string, x: number, y: number) => {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${SIZE}" height="${SIZE}" viewBox="0 0 ${SIZE} ${SIZE}">${content}</svg>`
  return `url("data:image/svg+xml,${encodeURIComponent(svg)}") ${x} ${y}, crosshair`
}

/** Lucide's eraser (the tool's icon) without its baseline, the part of it that rubs, and the line between them. */
const BODY =
  'M12.834 21H8a2 2 0 0 1-1.42-.587l-3.994-3.999a2 2 0 0 1 0-2.828l10-10a2 2 0 0 1 2.829 0l5.999 6a2 2 0 0 1 0 2.828z'
const TIP = 'M5.082 11.09l8.828 8.828L12.834 21H8a2 2 0 0 1-1.42-.587l-3.994-3.999a2 2 0 0 1 0-2.828z'
const EDGE = 'M5.082 11.09l8.828 8.828'

/** Whole-stroke eraser: a dot where it erases, with an eraser beside it. */
export const STROKE_CURSOR = cssCursor(
  '<circle cx="7" cy="25" r="4.5" fill="white"/><circle cx="7" cy="25" r="3" fill="#111"/>' +
    '<g transform="translate(11 3) scale(.8)" stroke-linejoin="round" stroke-linecap="round">' +
    `<path d="${BODY}" fill="white" stroke="white" stroke-width="4.3"/>` +
    `<path d="${TIP}" fill="#F48FB1"/>` +
    `<path d="${BODY}${EDGE}" fill="none" stroke="#111" stroke-width="1.9"/></g>`,
  7,
  25,
)

let memo: { diameter: number; css: string } | null = null

/**
 * Partial eraser: a circle whose dark line ends where the erased area does
 * (`diameter` in CSS px). Memoised, so it is rebuilt only when that changes.
 */
export function circleCursor(diameter: number): string {
  if (memo?.diameter === diameter) return memo.css
  const r = diameter / 2
  const ring = (radius: number, color: string) => `<circle cx="${C}" cy="${C}" r="${radius}" stroke="${color}" fill="none"/>`
  const css = cssCursor(ring(r + 0.5, 'white') + ring(r - 0.5, 'black'), C, C)
  memo = { diameter, css }
  return css
}
