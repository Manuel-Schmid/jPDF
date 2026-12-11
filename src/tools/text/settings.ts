import type { RGB, TextAlign } from '../../core/session/model'

/** Font size range of text boxes, in pt. Small enough for dense forms and footnotes. */
export const FONT_SIZE_MIN = 6
export const FONT_SIZE_MAX = 72

/**
 * The font size one step smaller (-1) or bigger (+1): the next whole point
 * (12.5 goes to 12 or 13), within FONT_SIZE_MIN..FONT_SIZE_MAX. A size
 * already at or past the limit in that direction stays as it is: a box made
 * elsewhere may be bigger than the maximum (or smaller than the minimum),
 * and a step never goes the other way (100 pt bigger stays 100, smaller is 99).
 */
export function steppedFontSize(size: number, direction: -1 | 1): number {
  if (direction > 0) return size >= FONT_SIZE_MAX ? size : Math.min(FONT_SIZE_MAX, Math.floor(size) + 1)
  return size <= FONT_SIZE_MIN ? size : Math.max(FONT_SIZE_MIN, Math.ceil(size) - 1)
}

export interface TextSettings {
  textColor: RGB
  fontSize: number
  background: { color: RGB; opacity: number } | null
  /** Absent in settings saved before alignment existed: left. */
  align?: TextAlign
  /** Absent in settings saved before bold and italic existed: regular. */
  bold?: boolean
  italic?: boolean
}

/** Background colour picked when switching from Transparent to Colour. */
export const DEFAULT_BACKGROUND: { color: RGB; opacity: number } = { color: [1, 1, 1], opacity: 1 }
