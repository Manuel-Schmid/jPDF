import type { RGB } from '../../core/session/model'

export interface LaserSettings {
  color: RGB
  /** Dragging draws a trail that fades away; false: only the dot (the cursor) points. */
  trail: boolean
}

/** Bright colours that show on white pages and dark slides, on a projector too. */
export const LASER_COLORS: RGB[] = [
  [1, 0.13, 0.13],
  [0.1, 0.85, 0.2],
  [0.15, 0.55, 1],
  [1, 0.75, 0],
  [0.95, 0.2, 0.85],
]

export const LASER_DEFAULTS: LaserSettings = { color: LASER_COLORS[0], trail: true }

/** Stored settings with what is missing filled in. */
export function laserSettings(s: Partial<LaserSettings> | null | undefined): LaserSettings {
  const c = s?.color
  const color = Array.isArray(c) && c.length === 3 && c.every((v) => typeof v === 'number') ? c : LASER_DEFAULTS.color
  return { color, trail: s?.trail !== false }
}
