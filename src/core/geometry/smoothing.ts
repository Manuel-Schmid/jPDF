import type { Point } from '../session/model'

/*
 * Smoothing of freehand strokes. Pointer positions come in whole pixels and
 * with hand jitter; without smoothing both end up as small kinks in the line.
 * Each point becomes a weighted average of the points around it. All distances
 * are in screen px, so a stroke smooths alike at every zoom level.
 */

/** Points closer than this to the last kept one are dropped. */
const MIN_DIST_PX = 0.5
/** How far along the stroke, each way, points count towards the average. */
const REACH_PX = 8
/** The furthest a point may move, so tips and small letters keep their shape. */
const MAX_SHIFT_PX = 1
/** A turn this sharp (cosine of 60°) between two segments at least this long is a corner and stays put. */
const CORNER_COS = 0.5
const CORNER_LEG_PX = 4

/** The smoothed stroke: its points, and for each the index of the recorded point it comes from. */
export interface SmoothedStroke {
  points: Point[]
  indices: number[]
}

export interface StrokeSmoother {
  /** The smoothed stroke as recorded so far. */
  read(): SmoothedStroke
}

/** Point `i` of `pts` smoothed; `arc` is each point's distance along the stroke, `px` one screen px in PDF units. */
function smoothAt(pts: Point[], arc: number[], i: number, px: number): Point {
  const p = pts[i]
  if (i === 0 || i === pts.length - 1) return p
  const a = pts[i - 1]
  const b = pts[i + 1]
  const before = arc[i] - arc[i - 1]
  const after = arc[i + 1] - arc[i]
  if (Math.min(before, after) >= CORNER_LEG_PX * px) {
    const dot = (p[0] - a[0]) * (b[0] - p[0]) + (p[1] - a[1]) * (b[1] - p[1])
    if (dot <= CORNER_COS * before * after) return p
  }
  // Neighbours in pairs, so a straight line stays straight. The nearest pair
  // always counts: a fast stroke has only few, distant points.
  const reach = REACH_PX * px
  let weight = 1
  let dx = 0
  let dy = 0
  for (let k = 1; i - k >= 0 && i + k < pts.length; k++) {
    const back = arc[i] - arc[i - k]
    const ahead = arc[i + k] - arc[i]
    if (k > 1 && Math.max(back, ahead) > reach) break
    const w = Math.max(1 - (back + ahead) / (2 * reach), k === 1 ? 0.5 : 0)
    dx += w * (pts[i - k][0] + pts[i + k][0] - 2 * p[0])
    dy += w * (pts[i - k][1] + pts[i + k][1] - 2 * p[1])
    weight += 2 * w
  }
  dx /= weight
  dy /= weight
  const shift = Math.hypot(dx, dy)
  const f = shift > MAX_SHIFT_PX * px ? (MAX_SHIFT_PX * px) / shift : 1
  return [p[0] + dx * f, p[1] + dy * f]
}

/**
 * Smooths the stroke recorded in `raw`, which may keep growing between reads
 * (`scale` converts PDF units to screen px). A read only computes the points
 * added since the last one and the few before them that those still affect, so
 * the live preview of a long stroke stays cheap.
 */
export function createStrokeSmoother(raw: readonly Point[], scale: number): StrokeSmoother {
  const px = 1 / scale
  const pts: Point[] = []
  const arc: number[] = []
  const indices: number[] = []
  /** Smoothed points that later ones can no longer change. */
  const settled: Point[] = []
  let seen = 0

  function keep(i: number) {
    const last = pts[pts.length - 1]
    const d = last ? Math.hypot(raw[i][0] - last[0], raw[i][1] - last[1]) : 0
    arc.push(last ? arc[arc.length - 1] + d : 0)
    pts.push(raw[i])
    indices.push(i)
  }

  return {
    read() {
      for (; seen < raw.length; seen++) {
        const last = pts[pts.length - 1]
        const p = raw[seen]
        if (!last || Math.hypot(p[0] - last[0], p[1] - last[1]) >= MIN_DIST_PX * px) keep(seen)
      }
      while (settled.length < pts.length - 1 && arc[arc.length - 1] - arc[settled.length] > REACH_PX * px)
        settled.push(smoothAt(pts, arc, settled.length, px))

      // The stroke always reaches the pointer, even within the minimum distance.
      const end = raw.length - 1
      const last = pts[pts.length - 1]
      const extra = end >= 0 && (raw[end][0] !== last[0] || raw[end][1] !== last[1])
      if (extra) keep(end)
      const points = settled.slice()
      for (let i = settled.length; i < pts.length; i++) points.push(smoothAt(pts, arc, i, px))
      const out = { points, indices: indices.slice() }
      if (extra) {
        pts.pop()
        arc.pop()
        indices.pop()
      }
      return out
    },
  }
}
