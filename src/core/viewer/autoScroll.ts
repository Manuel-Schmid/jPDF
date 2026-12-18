/**
 * Where dragging scrolls: the width (px) of the band at either edge, and the
 * scroll speed (px per frame) at the edge and beyond.
 */
export interface EdgeBand {
  band: number
  maxSpeed: number
}

/** The viewer's top/bottom edges (also used for text drags in a page). */
const VIEWER_EDGES: EdgeBand = { band: 48, maxSpeed: 24 }

/** Travel (px) towards the edge, from a drag start inside an edge band, that turns auto-scroll on. */
const ARM_TRAVEL_PX = 16

/**
 * Whether a drag that started at client y `startY` may auto-scroll with the
 * pointer at `pointerY`: once the pointer is outside the edge bands, or has
 * moved further towards the edge it started near (grabbing an element at the
 * window edge must not send the view racing at once). Works the same along x
 * (left/right for top/bottom).
 */
export function autoScrollArmed(
  startY: number,
  pointerY: number,
  top: number,
  bottom: number,
  edges: EdgeBand = VIEWER_EDGES,
): boolean {
  const speed = autoScrollSpeed(pointerY, top, bottom, edges)
  if (speed === 0) return true
  return (pointerY - startY) * Math.sign(speed) > ARM_TRAVEL_PX
}

/**
 * Auto-scroll speed for a pointer at client y `pointerY` in a view spanning
 * `top`..`bottom`: 0 outside the edge bands, growing linearly to the maximum
 * at the edge (negative = up). Works the same along x.
 */
export function autoScrollSpeed(
  pointerY: number,
  top: number,
  bottom: number,
  { band, maxSpeed }: EdgeBand = VIEWER_EDGES,
): number {
  const ramp = (into: number) => (Math.min(Math.max(into, 0), band) / band) * maxSpeed
  const down = ramp(pointerY - (bottom - band))
  if (down > 0) return down
  const up = ramp(top + band - pointerY)
  return up > 0 ? -up : 0
}
