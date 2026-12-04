import type { InkAnnotation, Point } from '../session/model'

/*
 * Pressure-sensitive strokes. A PDF /Ink annotation has one line width, so a
 * stroke whose width varies is drawn (and saved, see appearance.rs, which
 * mirrors this file) as filled outlines around the same midpoint-quadratic
 * centre line as `smoothPath`. Runs of pieces that bend gently get one offset
 * outline: the left edge forward, a round cap, the right edge back, a round
 * cap. A piece too sharp for that (its inner offset would loop back on itself,
 * leaving a notch, or its outer offset would spike) is drawn as convex tangent
 * capsules instead, adaptively subdivided along the curve. Every outline and
 * capsule runs clockwise, so all of an annotation's are filled together with
 * the nonzero rule: overlaps are not darkened twice and leave no holes.
 * Capsules cost far more path data than an outline, so they are kept to the
 * few pieces that need them.
 */

/** Width factor at pressure 0 and its growth up to pressure 1: medium pressure (0.5) draws the set width. */
const MIN_FACTOR = 0.4
const FACTOR_RANGE = 1.2

/** Stroke width (pt) at `pressure` (0..1, clamped) for the set `width`. */
export function pressureWidth(width: number, pressure: number): number {
  const p = Math.min(1, Math.max(0, pressure))
  return width * (MIN_FACTOR + FACTOR_RANGE * p)
}

/** Widest point of `a` (pt): its `width` without pressure. */
export function maxInkWidth(a: InkAnnotation): number {
  if (!a.pressure) return a.width
  let max = 0
  for (const ps of a.pressure) for (const p of ps) max = Math.max(max, pressureWidth(a.width, p))
  return max || a.width
}

/** Per-point widths of stroke `i` of `a` (the set width where its pressure is missing or does not match). */
export function strokeWidths(a: InkAnnotation, i: number): number[] {
  const s = a.strokes[i]
  const ps = a.pressure?.[i]
  if (!ps || ps.length !== s.length) return s.map(() => a.width)
  return ps.map((p) => pressureWidth(a.width, p))
}

/** Pressure smoothed by a 3-point moving average (pen pressure is noisy); keeps the ends. */
export function smoothPressure(ps: number[]): number[] {
  if (ps.length < 3) return ps.slice()
  return ps.map((p, i) => (i === 0 || i === ps.length - 1 ? p : (ps[i - 1] + p + ps[i + 1]) / 3))
}

/** One drawing operation of an outline, in PDF user space. */
export type OutlineOp = { op: 'M' | 'L'; p: Point } | { op: 'C'; c1: Point; c2: Point; p: Point } | { op: 'Z' }

/** Bézier factor of a quarter circle (as the Rust appearances). */
const KAPPA = 0.5523

/** Centre-line curve flatness tolerance (pt) and subdivision cap for pressure capsules. */
const FLATNESS_PT = 0.05
const MAX_SUBDIV_DEPTH = 5
/** Cosine of half the sharpest turn (~90°) a piece's offset outline is used for; sharper turns get capsules. */
const MIN_COS_HALF = 0.7
/** Share of each control leg the offset control legs must keep: shorter means the offset nearly loops (a notch). */
const MIN_LEG_SHARE = 0.25

const add = (a: Point, b: Point, k = 1): Point => [a[0] + b[0] * k, a[1] + b[1] * k]
const sub = (a: Point, b: Point): Point => [a[0] - b[0], a[1] - b[1]]
const mid = (a: Point, b: Point): Point => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2]
const neg = (v: Point): Point => [-v[0], -v[1]]
const dot = (a: Point, b: Point): number => a[0] * b[0] + a[1] * b[1]
/** Left normal of a unit direction (PDF space, y up). */
const left = (t: Point): Point => [-t[1], t[0]]

function unit(v: Point): Point | null {
  const len = Math.hypot(v[0], v[1])
  return len > 1e-9 ? [v[0] / len, v[1] / len] : null
}

/** A piece of the centre line: a line (no `c`) or a quadratic, with the widths at its ends and control point. */
interface Piece {
  a: Point
  b: Point
  c?: Point
  wa: number
  wb: number
  wc: number
  /** Unit tangents at a and b. */
  ta: Point
  tb: Point
}

/** The centre line of `smoothPath` as pieces, zero-length ones dropped. */
function pieces(s: Point[], w: number[]): Piece[] {
  const n = s.length
  const out: Piece[] = []
  const push = (a: Point, b: Point, wa: number, wb: number, c?: Point, wc = (wa + wb) / 2) => {
    const chord = unit(sub(b, a))
    const ta = (c && unit(sub(c, a))) || chord
    const tb = (c && unit(sub(b, c))) || chord
    if (!ta || !tb) return
    out.push({ a, b, c, wa, wb, wc, ta, tb })
  }
  if (n === 2) {
    push(s[0], s[1], w[0], w[1])
    return out
  }
  let cur = s[0]
  let wcur = w[0]
  for (let i = 1; i < n - 1; i++) {
    const end = mid(s[i], s[i + 1])
    const wend = (w[i] + w[i + 1]) / 2
    push(cur, end, wcur, wend, s[i], w[i])
    cur = end
    wcur = wend
  }
  push(cur, s[n - 1], wcur, w[n - 1])
  return out
}

/** Quadratic a-c-b as a cubic's control points. */
function cubic(a: Point, c: Point, b: Point): [Point, Point] {
  return [add(a, sub(c, a), 2 / 3), add(b, sub(c, b), 2 / 3)]
}

/** Quarter circle around `c` (radius r) from c + r·u to c + r·v (v ⟂ u). */
function quarter(c: Point, r: number, u: Point, v: Point): OutlineOp {
  return { op: 'C', c1: add(add(c, u, r), v, KAPPA * r), c2: add(add(c, v, r), u, KAPPA * r), p: add(c, v, r) }
}

/** Full circle (clockwise, as the stroke outlines). */
function circle(c: Point, r: number): OutlineOp[] {
  if (r <= 0) return []
  const dirs: Point[] = [[1, 0], [0, -1], [-1, 0], [0, 1]]
  return [{ op: 'M', p: add(c, dirs[0], r) }, ...dirs.map((u, i) => quarter(c, r, u, dirs[(i + 1) % 4])), { op: 'Z' }]
}

/**
 * Clockwise circular arc cubics around `c` (radius `r`) from `fromDir` to `toDir`
 * over `sweep` radians (0 < sweep < 2π), passing through `bisector` at the midpoint.
 */
function clockwiseArc(out: OutlineOp[], c: Point, r: number, fromDir: Point, toDir: Point, bisector: Point, sweep: number) {
  // Always split into an even number of steps so the exact bisector is hit with zero trig drift.
  const halfSteps = Math.max(1, Math.ceil(sweep / Math.PI - 1e-9))
  const steps = halfSteps * 2
  const step = sweep / steps
  const k = (4 / 3) * Math.tan(step / 4) * r
  const cosS = Math.cos(step)
  const sinS = Math.sin(step)
  let d0 = fromDir
  for (let i = 0; i < steps; i++) {
    const d1: Point =
      i === steps - 1
        ? toDir
        : i + 1 === halfSteps
          ? bisector
          : [d0[0] * cosS + d0[1] * sinS, -d0[0] * sinS + d0[1] * cosS]
    const p0 = add(c, d0, r)
    const p3 = add(c, d1, r)
    out.push({
      op: 'C',
      c1: [p0[0] + k * d0[1], p0[1] - k * d0[0]],
      c2: [p3[0] - k * d1[1], p3[1] + k * d1[0]],
      p: p3,
    })
    d0 = d1
  }
}

/** One closed clockwise convex tangent capsule between `(pa, ra)` and `(pb, rb)`. */
function capsule(out: OutlineOp[], pa: Point, ra: number, pb: Point, rb: number) {
  const vx = pb[0] - pa[0]
  const vy = pb[1] - pa[1]
  const d = Math.hypot(vx, vy)
  if (d <= 1e-9 || Math.abs(ra - rb) >= d) {
    out.push(...(ra >= rb ? circle(pa, ra) : circle(pb, rb)))
    return
  }
  const u: Point = [vx / d, vy / d]
  const n = left(u)
  const sinA = (ra - rb) / d
  const cosA = Math.sqrt(Math.max(0, 1 - sinA * sinA))
  const nL: Point = [u[0] * sinA + n[0] * cosA, u[1] * sinA + n[1] * cosA]
  const nR: Point = [u[0] * sinA - n[0] * cosA, u[1] * sinA - n[1] * cosA]
  const aL = add(pa, nL, ra)
  const bL = add(pb, nL, rb)
  const aR = add(pa, nR, ra)
  const sweepEnd = 2 * Math.acos(Math.max(-1, Math.min(1, sinA)))
  const sweepStart = 2 * Math.PI - sweepEnd
  out.push({ op: 'M', p: aL }, { op: 'L', p: bL })
  if (rb > 0) clockwiseArc(out, pb, rb, nL, nR, u, sweepEnd)
  out.push({ op: 'L', p: aR })
  if (ra > 0) clockwiseArc(out, pa, ra, nR, nL, [-u[0], -u[1]], sweepStart)
  out.push({ op: 'Z' })
}

/** Adaptively subdivide quadratic `(a, c, b)` into tangent capsules within `FLATNESS_PT`. */
function subdivideQuadratic(
  out: OutlineOp[],
  a: Point,
  wa: number,
  c: Point,
  wc: number,
  b: Point,
  wb: number,
  depth: number,
) {
  const err = 0.25 * Math.hypot(a[0] - 2 * c[0] + b[0], a[1] - 2 * c[1] + b[1])
  if (depth >= MAX_SUBDIV_DEPTH || err <= FLATNESS_PT) {
    capsule(out, a, wa / 2, b, wb / 2)
    return
  }
  const ab = mid(a, c)
  const cb = mid(c, b)
  const m = mid(ab, cb)
  const wab = (wa + wc) / 2
  const wcb = (wc + wb) / 2
  const wm = (wab + wcb) / 2
  subdivideQuadratic(out, a, wa, ab, wab, m, wm, depth + 1)
  subdivideQuadratic(out, m, wm, cb, wcb, b, wb, depth + 1)
}

/**
 * The offset of `piece` by half its width to the left (side 1) or right
 * (side -1). A quadratic's offset control point is where the offset control
 * legs meet (clamped at sharp turns, which `offsetFits` sends to capsules).
 */
function offset(pc: Piece, side: 1 | -1): { a: Point; b: Point; c?: Point } {
  const na = left(pc.ta)
  const nb = left(pc.tb)
  const a = add(pc.a, na, (side * pc.wa) / 2)
  const b = add(pc.b, nb, (side * pc.wb) / 2)
  if (!pc.c) return { a, b }
  const nm = unit(add(na, nb)) ?? na
  const cosHalf = Math.max(0.25, dot(nm, na))
  return { a, b, c: add(pc.c, nm, (side * pc.wc) / 2 / cosHalf) }
}

/**
 * Whether `piece` can be drawn by the offset outline: it turns by at most
 * ~90°, both offset curves keep their control legs pointing forward (a leg
 * that shrinks to nothing or reverses makes the inner edge loop back, which
 * the nonzero fill punches out as a white notch), and its width does not
 * change faster than it moves (one end circle swallowing the other).
 */
function offsetFits(pc: Piece): boolean {
  if (Math.abs(pc.wa - pc.wb) / 2 >= Math.hypot(pc.b[0] - pc.a[0], pc.b[1] - pc.a[1])) return false
  if (!pc.c) return true
  const na = left(pc.ta)
  const nm = unit(add(na, left(pc.tb)))
  if (!nm || dot(nm, na) < MIN_COS_HALF) return false
  const legA = dot(sub(pc.c, pc.a), pc.ta)
  const legB = dot(sub(pc.b, pc.c), pc.tb)
  for (const side of [1, -1] as const) {
    const o = offset(pc, side)
    if (dot(sub(o.c!, o.a), pc.ta) < MIN_LEG_SHARE * legA) return false
    if (dot(sub(o.b, o.c!), pc.tb) < MIN_LEG_SHARE * legB) return false
  }
  return true
}

/** One offset outline (clockwise) around a run of consecutive pieces that all `offsetFits`. */
function runOutline(ops: OutlineOp[], ps: Piece[]) {
  const lefts = ps.map((pc) => offset(pc, 1))
  const rights = ps.map((pc) => offset(pc, -1))
  const lineTo = (p: Point) => {
    const last = ops[ops.length - 1]
    if (last && last.op !== 'Z' && Math.hypot(last.p[0] - p[0], last.p[1] - p[1]) < 1e-9) return
    ops.push({ op: 'L', p })
  }
  ops.push({ op: 'M', p: lefts[0].a })
  for (const l of lefts) {
    lineTo(l.a)
    if (l.c) {
      const [c1, c2] = cubic(l.a, l.c, l.b)
      ops.push({ op: 'C', c1, c2, p: l.b })
    } else {
      lineTo(l.b)
    }
  }
  const last = ps[ps.length - 1]
  const nEnd = left(last.tb)
  lineTo(add(last.b, nEnd, last.wb / 2))
  ops.push(quarter(last.b, last.wb / 2, nEnd, last.tb), quarter(last.b, last.wb / 2, last.tb, neg(nEnd)))
  for (let i = rights.length - 1; i >= 0; i--) {
    const r = rights[i]
    lineTo(r.b)
    if (r.c) {
      const [c1, c2] = cubic(r.b, r.c, r.a)
      ops.push({ op: 'C', c1, c2, p: r.a })
    } else {
      lineTo(r.a)
    }
  }
  const first = ps[0]
  const nStart = left(first.ta)
  lineTo(add(first.a, nStart, -first.wa / 2))
  ops.push(
    quarter(first.a, first.wa / 2, neg(nStart), neg(first.ta)),
    quarter(first.a, first.wa / 2, neg(first.ta), nStart),
    { op: 'Z' },
  )
}

/**
 * Outline of one stroke with per-point widths `w` (same length as `s`); empty
 * for an empty stroke. Consecutive pieces that `offsetFits` share one offset
 * outline; the others become capsules. The round caps where a run meets
 * capsules coincide with the capsules' end circles, so the fill has no seam.
 */
export function strokeOutline(s: Point[], w: number[]): OutlineOp[] {
  if (s.length === 0) return []
  const ps = s.length === 1 ? [] : pieces(s, w)
  if (ps.length === 0) return circle(s[0], Math.max(...w.slice(0, s.length)) / 2)
  const ops: OutlineOp[] = []
  let run: Piece[] = []
  for (const pc of ps) {
    if (offsetFits(pc)) {
      run.push(pc)
      continue
    }
    if (run.length) runOutline(ops, run)
    run = []
    if (pc.c) subdivideQuadratic(ops, pc.a, pc.wa, pc.c, pc.wc, pc.b, pc.wb, 0)
    else capsule(ops, pc.a, pc.wa / 2, pc.b, pc.wb / 2)
  }
  if (run.length) runOutline(ops, run)
  return ops
}

/** Outlines of every stroke of `a` (PDF space); compute once per annotation, map per zoom with `outlinePath`. */
export function inkOutlines(a: InkAnnotation): OutlineOp[] {
  return a.strokes.flatMap((s, i) => strokeOutline(s, strokeWidths(a, i)))
}

const fmt = (n: number): string => String(Math.round(n * 1000) / 1000)

/** SVG path data for `ops`, each point mapped by `toScreen` (an affine map, so curves map exactly). */
export function outlinePath(ops: OutlineOp[], toScreen: (p: Point) => Point): string {
  const pt = (p: Point) => {
    const [x, y] = toScreen(p)
    return `${fmt(x)} ${fmt(y)}`
  }
  return ops
    .map((o) => (o.op === 'Z' ? 'Z' : o.op === 'C' ? `C${pt(o.c1)} ${pt(o.c2)} ${pt(o.p)}` : `${o.op}${pt(o.p)}`))
    .join(' ')
}

/**
 * Ramer–Douglas–Peucker over position and width: a point is kept when it lies
 * further than `tolerance` from the chord, or its half width differs by more
 * than `tolerance` from the width interpolated along the chord, so a change of
 * pressure on a straight line survives. Returns the kept indices, in order.
 */
export function simplifyWithWidths(points: Point[], widths: number[], tolerance: number): number[] {
  const n = points.length
  if (n < 3) return points.map((_, i) => i)
  const keep = new Array<boolean>(n).fill(false)
  keep[0] = keep[n - 1] = true
  const stack: [number, number][] = [[0, n - 1]]
  while (stack.length) {
    const [lo, hi] = stack.pop()!
    const a = points[lo]
    const b = points[hi]
    const dx = b[0] - a[0]
    const dy = b[1] - a[1]
    const len2 = dx * dx + dy * dy
    let max = -1
    let idx = -1
    for (let i = lo + 1; i < hi; i++) {
      const p = points[i]
      const t = len2 === 0 ? 0 : Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / len2))
      const dist = Math.hypot(p[0] - (a[0] + t * dx), p[1] - (a[1] + t * dy))
      const dw = Math.abs(widths[i] - (widths[lo] + (widths[hi] - widths[lo]) * t)) / 2
      const d = Math.max(dist, dw)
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
  const out: number[] = []
  keep.forEach((k, i) => k && out.push(i))
  return out
}

/** Indices of the points kept when those closer than `minDist` to the previously kept one are dropped; first and last always kept. */
export function dedupeIndices(points: Point[], minDist: number): number[] {
  if (points.length < 2) return points.map((_, i) => i)
  const out = [0]
  for (let i = 1; i < points.length - 1; i++) {
    const last = points[out[out.length - 1]]
    if (Math.hypot(points[i][0] - last[0], points[i][1] - last[1]) >= minDist) out.push(i)
  }
  const end = points.length - 1
  const last = points[out[out.length - 1]]
  if (points[end][0] !== last[0] || points[end][1] !== last[1] || out.length === 1) out.push(end)
  return out
}
