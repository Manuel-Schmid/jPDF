import type { Point } from '../session/model'

const fmt = (n: number): string => String(Math.round(n * 1000) / 1000)
const pt = (p: Point): string => `${fmt(p[0])} ${fmt(p[1])}`

/**
 * SVG path data for a smoothed stroke, midpoint-quadratic scheme (shared with
 * the Rust exporter): `M p0`, then for i in 1..n-2 `Q p_i mid(p_i, p_i+1)`,
 * then `L p_last`. One point gives a zero-length segment (drawn as a dot with
 * round caps); two points a straight line.
 */
export function smoothPath(points: Point[], toScreen: (p: Point) => Point): string {
  if (points.length === 0) return ''
  const s = points.map(toScreen)
  const n = s.length
  if (n === 1) return `M${pt(s[0])} L${pt(s[0])}`
  let d = `M${pt(s[0])}`
  for (let i = 1; i < n - 1; i++) {
    const mid: Point = [(s[i][0] + s[i + 1][0]) / 2, (s[i][1] + s[i + 1][1]) / 2]
    d += ` Q${pt(s[i])} ${pt(mid)}`
  }
  return `${d} L${pt(s[n - 1])}`
}

function distToSegment(p: Point, a: Point, b: Point): number {
  const dx = b[0] - a[0]
  const dy = b[1] - a[1]
  const len2 = dx * dx + dy * dy
  const t =
    len2 === 0 ? 0 : Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / len2))
  return Math.hypot(p[0] - (a[0] + t * dx), p[1] - (a[1] + t * dy))
}

/** Ramer–Douglas–Peucker; keeps both endpoints. Iterative, so long strokes cannot overflow the stack. */
export function simplify(points: Point[], tolerance: number): Point[] {
  const n = points.length
  if (n < 3) return points.slice()
  const keep = new Array<boolean>(n).fill(false)
  keep[0] = keep[n - 1] = true
  const stack: [number, number][] = [[0, n - 1]]
  while (stack.length) {
    const [lo, hi] = stack.pop()!
    let max = -1
    let idx = -1
    for (let i = lo + 1; i < hi; i++) {
      const d = distToSegment(points[i], points[lo], points[hi])
      if (d > max) {
        max = d
        idx = i
      }
    }
    if (idx >= 0 && max > tolerance) {
      keep[idx] = true
      stack.push([lo, idx], [idx, hi])
    }
  }
  return points.filter((_, i) => keep[i])
}

/** A turn at least this sharp (cosine of 60° between the directions in and out) is a corner. */
const CORNER_TURN_COS = 0.5

/**
 * A simplified stroke with an extra point on each leg of every sharp corner,
 * close to it, so the drawn line reaches the corner. `smoothPath` passes
 * through the midpoints between points, not the points: with long straight
 * legs it would cut a corner by up to a quarter of a leg (a few px), most at
 * a turn straight back. Where the cut is more than `tolerance`, the new
 * points lie on the legs, as close as keeps it within half of that. `values` (one per point, e.g. pressure) get theirs
 * interpolated along the leg too.
 */
export function keepCorners(
  points: Point[],
  tolerance: number,
  values: number[] | null = null,
): { points: Point[]; values: number[] | null } {
  const n = points.length
  if (n < 3) return { points: points.slice(), values: values && values.slice() }
  const out: Point[] = [points[0]]
  const vals: number[] | null = values && [values[0]]
  const at = (i: number, j: number, f: number) => {
    const [p, q] = [points[i], points[j]]
    out.push([p[0] + (q[0] - p[0]) * f, p[1] + (q[1] - p[1]) * f])
    vals?.push(values![i] + (values![j] - values![i]) * f)
  }
  for (let i = 1; i < n - 1; i++) {
    const [a, c, b] = [points[i - 1], points[i], points[i + 1]]
    const la = Math.hypot(a[0] - c[0], a[1] - c[1])
    const lb = Math.hypot(b[0] - c[0], b[1] - c[1])
    if (la > 0 && lb > 0) {
      // Unit vectors from the corner along both legs.
      const ua: Point = [(a[0] - c[0]) / la, (a[1] - c[1]) / la]
      const ub: Point = [(b[0] - c[0]) / lb, (b[1] - c[1]) / lb]
      const turn = -(ua[0] * ub[0] + ua[1] * ub[1])
      // Where the drawn curve passes the corner: an eighth of the two legs added up.
      const cut = Math.hypot(la * ua[0] + lb * ub[0], la * ua[1] + lb * ub[1]) / 8
      if (turn <= CORNER_TURN_COS && cut > tolerance) {
        // With both new points `d` away the cut is d·|ua + ub| / 8.
        const d = Math.min(
          (4 * tolerance) / Math.hypot(ua[0] + ub[0], ua[1] + ub[1]),
          la / 2,
          lb / 2,
        )
        at(i, i - 1, d / la)
        out.push(c)
        vals?.push(values![i])
        at(i, i + 1, d / lb)
        continue
      }
    }
    out.push(c)
    vals?.push(values![i])
  }
  out.push(points[n - 1])
  vals?.push(values![n - 1])
  return { points: out, values: vals }
}
