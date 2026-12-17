import type { Point } from '../session/model'

/*
 * Smoothing of freehand strokes, in two stages. All distances are in screen px,
 * so a stroke smooths alike at every zoom level.
 *
 * 1. Pointer positions come in whole device pixels and with hand jitter. Each
 *    point becomes a weighted average of the points close to it, which removes
 *    the small kinks this leaves in the line.
 * 2. Pen digitizers add slow waves to slanted lines (about 5 px deep, one per
 *    40 px). Where the line runs nearly straight, points are averaged over a
 *    stretch that long. The stretch fades out where the line really bends, so
 *    letters and corners keep their shape.
 */

/** Points closer than this to the last kept one are dropped. */
const MIN_DIST_PX = 0.5
/** Stage 2: the distance between the samples. */
const FAR_STEP_PX = 3
/** Stage 2 also stops where the way to a sample is this much longer than the straight line to it (the line turns). */
const MAX_DETOUR_PX = 1
/** A turn this sharp (cosine of 60°) between two segments at least this long is a corner and stays put. */
const CORNER_COS = 0.5
const CORNER_LEG_PX = 4

/**
 * How strongly a stroke is smoothed. All in screen px.
 *
 * - `near`, `nearShift`: stage 1's reach along the stroke, each way, and the
 *   furthest it may move a point.
 * - `far`: stage 2's reach along the stroke, each way; 0 turns stage 2 off.
 * - `maxBend`: stage 2 stops where the middle of its two samples is this far
 *   from the point (the line curves).
 */
export interface SmoothingProfile {
  near: number
  nearShift: number
  far: number
  maxBend: number
}

/** The pen smoothing levels (Settings → Pen and touch); `normal` is the default. */
export const PEN_SMOOTHING = ['off', 'light', 'normal', 'strong'] as const
export type PenSmoothing = (typeof PEN_SMOOTHING)[number]

/**
 * The profile of each level that smooths. Light keeps only stage 1 (jitter
 * and pixel steps); Strong reaches further in both stages, with the same
 * corner and turn checks, so letters keep their shape.
 */
export const SMOOTHING_PROFILES: Record<Exclude<PenSmoothing, 'off'>, SmoothingProfile> = {
  light: { near: 5, nearShift: 0.6, far: 0, maxBend: 5 },
  normal: { near: 5, nearShift: 0.6, far: 40, maxBend: 5 },
  strong: { near: 6, nearShift: 0.8, far: 60, maxBend: 6 },
}

/** The profile of a level; null for Off. */
export function smoothingProfile(level: PenSmoothing): SmoothingProfile | null {
  return level === 'off' ? null : SMOOTHING_PROFILES[level]
}

/** The smoothed stroke: its points, and for each the index of the recorded point it comes from. */
export interface SmoothedStroke {
  points: Point[]
  indices: number[]
}

export interface StrokeSmoother {
  /** The smoothed stroke as recorded so far. */
  read(): SmoothedStroke
}

/** Points with each one's distance along the stroke. */
class Track {
  readonly pts: Point[] = []
  readonly arc: number[] = []

  push(p: Point) {
    const n = this.pts.length
    const last = this.pts[n - 1]
    this.arc.push(last ? this.arc[n - 1] + Math.hypot(p[0] - last[0], p[1] - last[1]) : 0)
    this.pts.push(p)
  }

  truncate(n: number) {
    this.pts.length = n
    this.arc.length = n
  }

  /** How far the stroke goes on after point `i`. */
  after(i: number): number {
    return this.arc[this.arc.length - 1] - this.arc[i]
  }
}

/** Whether point `i` is a sharp corner between distant points (`px`: one screen px in PDF units). */
function isCorner({ pts, arc }: Track, i: number, px: number): boolean {
  const before = arc[i] - arc[i - 1]
  const after = arc[i + 1] - arc[i]
  if (Math.min(before, after) < CORNER_LEG_PX * px) return false
  const [a, p, b] = [pts[i - 1], pts[i], pts[i + 1]]
  const dot = (p[0] - a[0]) * (b[0] - p[0]) + (p[1] - a[1]) * (b[1] - p[1])
  return dot <= CORNER_COS * before * after
}

/** Stage 1 for point `i`. */
function smoothNear(t: Track, i: number, px: number, profile: SmoothingProfile): Point {
  const { pts, arc } = t
  const p = pts[i]
  if (i === 0 || i === pts.length - 1 || isCorner(t, i, px)) return p
  // Neighbours in pairs, so a straight line stays straight. The nearest pair
  // always counts: a fast stroke has only few, distant points.
  const reach = profile.near * px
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
  const most = profile.nearShift * px
  const f = shift > most ? most / shift : 1
  return [p[0] + dx * f, p[1] + dy * f]
}

/** Stage 2 for point `i` of the stage 1 result. */
function smoothFar(t: Track, i: number, px: number, profile: SmoothingProfile): Point {
  const { pts, arc } = t
  const p = pts[i]
  if (profile.far === 0 || i === 0 || i === pts.length - 1 || isCorner(t, i, px)) return p
  const step = FAR_STEP_PX * px
  const bend = profile.maxBend * px
  const detour = MAX_DETOUR_PX * px
  // Equally far both ways, so less and less towards the ends, which stay put.
  const reach = Math.min(profile.far * px, arc[i], t.after(i))
  let weight = 1
  let dx = 0
  let dy = 0
  let fade = 1
  let j = i
  let k = i
  for (let d = Math.min(step, reach); d <= reach && d > 0; d += step) {
    // The points at distance d along the stroke, between the recorded ones.
    while (j > 1 && arc[j - 1] > arc[i] - d) j--
    while (k < pts.length - 2 && arc[k + 1] < arc[i] + d) k++
    const u = Math.min(1, Math.max(0, (arc[i] - d - arc[j - 1]) / (arc[j] - arc[j - 1])))
    const v = Math.min(1, Math.max(0, (arc[i] + d - arc[k]) / (arc[k + 1] - arc[k])))
    const ax = pts[j - 1][0] + u * (pts[j][0] - pts[j - 1][0]) - p[0]
    const ay = pts[j - 1][1] + u * (pts[j][1] - pts[j - 1][1]) - p[1]
    const bx = pts[k][0] + v * (pts[k + 1][0] - pts[k][0]) - p[0]
    const by = pts[k][1] + v * (pts[k + 1][1] - pts[k][1]) - p[1]
    const mx = (ax + bx) / 2
    const my = (ay + by) / 2
    const longer = d - Math.min(Math.hypot(ax, ay), Math.hypot(bx, by))
    fade = Math.min(fade, 1 - (mx * mx + my * my) / (bend * bend), 1 - (longer / detour) ** 2)
    if (fade <= 0) break
    const w = fade * (1 - d / (reach + step))
    dx += 2 * w * mx
    dy += 2 * w * my
    weight += 2 * w
  }
  return [p[0] + dx / weight, p[1] + dy / weight]
}

/**
 * Smooths the stroke recorded in `raw`, which may keep growing between reads
 * (`scale` converts PDF units to screen px) with `profile` (default: Normal,
 * which the laser pointer always uses). A read only computes the points
 * added since the last one and the few before them that those still affect, so
 * the live preview of a long stroke stays cheap.
 */
export function createStrokeSmoother(
  raw: readonly Point[],
  scale: number,
  profile: SmoothingProfile = SMOOTHING_PROFILES.normal,
): StrokeSmoother {
  const px = 1 / scale
  const kept = new Track()
  const indices: number[] = []
  /** Results of the two stages that later points can no longer change. */
  const near = new Track()
  const far: Point[] = []
  let seen = 0

  return {
    read() {
      for (; seen < raw.length; seen++) {
        const last = kept.pts[kept.pts.length - 1]
        const p = raw[seen]
        if (last && Math.hypot(p[0] - last[0], p[1] - last[1]) < MIN_DIST_PX * px) continue
        kept.push(p)
        indices.push(seen)
      }
      while (
        near.pts.length < kept.pts.length - 1 &&
        kept.after(near.pts.length) > profile.near * px
      )
        near.push(smoothNear(kept, near.pts.length, px, profile))
      while (far.length < near.pts.length - 1 && near.after(far.length) > profile.far * px)
        far.push(smoothFar(near, far.length, px, profile))

      // What later points can still change is computed for this read only.
      const keptCount = kept.pts.length
      const nearCount = near.pts.length
      // The stroke always reaches the pointer, even within the minimum distance.
      const end = raw[raw.length - 1]
      const last = kept.pts[keptCount - 1]
      if (end && (end[0] !== last[0] || end[1] !== last[1])) {
        kept.push(end)
        indices.push(raw.length - 1)
      }
      for (let i = nearCount; i < kept.pts.length; i++) near.push(smoothNear(kept, i, px, profile))
      const points = far.slice()
      for (let i = far.length; i < near.pts.length; i++)
        points.push(smoothFar(near, i, px, profile))
      const result = { points, indices: indices.slice() }
      near.truncate(nearCount)
      kept.truncate(keptCount)
      indices.length = keptCount
      return result
    },
  }
}
