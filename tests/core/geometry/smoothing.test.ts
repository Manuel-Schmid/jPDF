import { describe, expect, it } from 'vitest'
import { createStrokeSmoother } from '../../../src/core/geometry/smoothing'
import { simplify } from '../../../src/core/geometry/stroke'
import type { Point } from '../../../src/core/session/model'

const smooth = (pts: Point[], scale = 1) => createStrokeSmoother(pts, scale).read().points
const dist = (a: Point, b: Point) => Math.hypot(a[0] - b[0], a[1] - b[1])
const rounded = (pts: Point[]): Point[] => pts.map(([x, y]) => [Math.round(x), Math.round(y)])

/** How often the line changes between bending left and right. */
function bendChanges(pts: Point[]): number {
  let changes = 0
  let last = 0
  for (let i = 1; i < pts.length - 1; i++) {
    const [a, b, c] = [pts[i - 1], pts[i], pts[i + 1]]
    const turn = Math.sign((b[0] - a[0]) * (c[1] - b[1]) - (b[1] - a[1]) * (c[0] - b[0]))
    if (turn !== 0 && last !== 0 && turn !== last) changes++
    if (turn !== 0) last = turn
  }
  return changes
}

/** A quarter circle of radius 200 px, one point every `step` px, on whole pixels. */
const arc = (step: number): Point[] => {
  const n = Math.round((Math.PI * 100) / step)
  return rounded(
    Array.from({ length: n + 1 }, (_, i) => {
      const t = ((Math.PI / 2) * i) / n
      return [200 * Math.cos(t), 200 * Math.sin(t)]
    }),
  )
}

describe('createStrokeSmoother', () => {
  it.each([1, 6])('removes the pixel steps of a curve with a point every %i px', (step) => {
    const raw = arc(step)
    const before = bendChanges(simplify(raw, 0.35))
    const after = bendChanges(simplify(smooth(raw), 0.35))
    expect(before).toBeGreaterThan(8)
    expect(after).toBeLessThanOrEqual(before / 4)
  })

  it('keeps the end points', () => {
    const raw = arc(3)
    const out = smooth(raw)
    expect(out[0]).toEqual(raw[0])
    expect(out.at(-1)).toEqual(raw.at(-1))
  })

  it('keeps a sharp corner between distant points exactly', () => {
    const corner: Point[] = [[0, 0], [10, 10], [20, 0]]
    expect(smooth(corner)).toEqual(corner)
  })

  it.each([1, 4, 12])('flattens the slow waves a pen digitizer adds to a straight line (a point every %i px)', (step) => {
    // Measured on a real pen: about 5 px deep, one wave per 40 px.
    const raw: Point[] = []
    for (let x = 0; x <= 400; x += step) raw.push([x, Math.round(2.5 * Math.sin((2 * Math.PI * x) / 40))])
    const depth = (pts: Point[]) => {
      const ys = pts.filter(([x]) => x > 60 && x < 340).map(([, y]) => y)
      return Math.max(...ys) - Math.min(...ys)
    }
    expect(depth(raw)).toBeGreaterThanOrEqual(4)
    expect(depth(smooth(raw))).toBeLessThan(1.3)
  })

  it('keeps small loops, as in handwriting, close to their size', () => {
    const loop = Array.from({ length: 61 }, (_, i): Point => {
      const t = (4 * Math.PI * i) / 60
      return [8 * Math.cos(t), 8 * Math.sin(t)]
    })
    const radii = smooth(loop).map(([x, y]) => Math.hypot(x, y))
    expect(Math.min(...radii)).toBeGreaterThan(6.5)
  })

  it('keeps the tip of a slow zigzag within 3 px', () => {
    const up = Array.from({ length: 31 }, (_, i): Point => [i / 3, i])
    const down = Array.from({ length: 30 }, (_, i): Point => [10 + (i + 1) / 3, 29 - i])
    const tip = Math.max(...smooth([...up, ...down]).map(([, y]) => y))
    expect(tip).toBeGreaterThan(27)
  })

  it('works in screen pixels: the same drawing zoomed in gives the same shape', () => {
    const raw = arc(3)
    const zoomed = smooth(raw.map(([x, y]): Point => [x / 4, y / 4]), 4)
    smooth(raw).forEach((p, i) => expect(dist(p, [zoomed[i][0] * 4, zoomed[i][1] * 4])).toBeLessThan(1e-6))
  })

  it('drops points closer than half a pixel and reports which it kept', () => {
    const { points, indices } = createStrokeSmoother([[0, 0], [0.2, 0], [5, 0], [5.1, 0]], 1).read()
    expect(indices).toEqual([0, 2, 3])
    expect(points).toHaveLength(3)
  })

  it('a press without moving stays one point', () => {
    expect(smooth([[4, 4]])).toEqual([[4, 4]])
    expect(smooth([[4, 4], [4, 4]])).toEqual([[4, 4]])
  })

  it('reading while the stroke grows gives the same result as reading it once', () => {
    const all = [...arc(1), ...arc(7).map(([x, y]): Point => [x - 200, y + 150])]
    const raw: Point[] = []
    const live = createStrokeSmoother(raw, 1)
    for (const p of all) {
      raw.push(p)
      live.read()
    }
    expect(live.read()).toEqual(createStrokeSmoother(all, 1).read())
  })

  it('a result already read does not change when the stroke grows', () => {
    const raw = arc(2)
    const live = createStrokeSmoother(raw, 1)
    const first = live.read()
    const copy = structuredClone(first)
    raw.push([-20, 200], [-40, 190])
    live.read()
    expect(first).toEqual(copy)
  })
})
