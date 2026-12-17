import { describe, expect, it } from 'vitest'
import { keepCorners, simplify, smoothPath } from '../../../src/core/geometry/stroke'
import type { Point } from '../../../src/core/session/model'

const id = (p: Point): Point => p

describe('smoothPath', () => {
  it('uses midpoint quadratics for 3+ points', () => {
    expect(smoothPath([[0, 0], [10, 0], [20, 10]], id)).toBe('M0 0 Q10 0 15 5 L20 10')
  })
  it('two points produce M/L', () => {
    expect(smoothPath([[0, 0], [10, 5]], id)).toBe('M0 0 L10 5')
  })
  it('single point produces a zero-length segment', () => {
    expect(smoothPath([[5, 5]], id)).toBe('M5 5 L5 5')
  })
  it('applies the screen transform', () => {
    expect(smoothPath([[0, 0], [10, 5]], ([x, y]) => [x * 2, 100 - y])).toBe('M0 100 L20 95')
  })
})

describe('simplify', () => {
  it('removes collinear middle point', () => {
    expect(simplify([[0, 0], [5, 0], [10, 0]], 0.1)).toEqual([[0, 0], [10, 0]])
  })
  it('keeps corner', () => {
    const corner: Point[] = [[0, 0], [10, 0], [10, 10]]
    expect(simplify(corner, 0.1)).toEqual(corner)
  })
})

describe('keepCorners', () => {
  /** Where the line `smoothPath` draws passes point `i`: the middle of its quadratic. */
  const drawnAt = (pts: Point[], i: number): Point => {
    const [a, c, b] = [pts[i - 1], pts[i], pts[i + 1]]
    return [(a[0] + 2 * c[0] + b[0]) / 8 + c[0] / 2, (a[1] + 2 * c[1] + b[1]) / 8 + c[1] / 2]
  }
  const dist = (a: Point, b: Point) => Math.hypot(a[0] - b[0], a[1] - b[1])

  it('without it, a sharp corner between long legs is drawn a few px short', () => {
    const v: Point[] = [[0, 0], [10, 20], [20, 0]]
    expect(dist(drawnAt(v, 1), v[1])).toBeGreaterThan(4)
  })

  it.each([
    ['a V', [[0, 0], [10, 20], [20, 0]]],
    ['a right angle', [[0, 0], [30, 0], [30, 30]]],
    ['a checkmark', [[0, 10], [5, 16], [25, 0]]],
  ] as [string, Point[]][])('draws %s up to its corner (within half the tolerance)', (_, pts) => {
    const out = keepCorners(pts, 0.35).points
    expect(out).toHaveLength(5)
    expect(out[2]).toEqual(pts[1])
    expect(dist(drawnAt(out, 2), pts[1])).toBeLessThanOrEqual(0.35 / 2 + 1e-9)
  })

  it('adds the points on the legs, close to the corner', () => {
    const out = keepCorners([[0, 0], [10, 20], [20, 0]], 0.35).points
    for (const p of [out[1], out[3]]) {
      expect(dist(p, [10, 20])).toBeLessThan(2)
      // On the line through the corner and the end (y = 2x or y = 40 - 2x).
      expect(Math.min(Math.abs(p[1] - 2 * p[0]), Math.abs(p[1] - (40 - 2 * p[0])))).toBeLessThan(1e-9)
    }
  })

  it('leaves gentle bends, arcs, short legs, ends and short strokes alone', () => {
    const gentle: Point[] = [[0, 0], [20, 0], [40, 10]]
    expect(keepCorners(gentle, 0.35).points).toEqual(gentle)
    const arc = simplify(
      Array.from({ length: 91 }, (_, i): Point => [100 * Math.cos((i * Math.PI) / 180), 100 * Math.sin((i * Math.PI) / 180)]),
      0.35,
    )
    expect(keepCorners(arc, 0.35).points).toEqual(arc)
    // A tiny zigzag whose cut is already within the tolerance.
    const tiny: Point[] = [[0, 0], [0.5, 1], [1, 0]]
    expect(keepCorners(tiny, 0.35).points).toEqual(tiny)
    const two: Point[] = [[0, 0], [5, 5]]
    expect(keepCorners(two, 0.35).points).toEqual(two)
  })

  it('a turn straight back, the deepest cut, is drawn up to its tip too', () => {
    const back: Point[] = [[0, 0], [20, 0], [0, 0.5]]
    expect(dist(drawnAt(back, 1), back[1])).toBeGreaterThan(4)
    const out = keepCorners(back, 0.35).points
    expect(dist(drawnAt(out, 2), back[1])).toBeLessThanOrEqual(0.35 / 2 + 1e-9)
  })

  it('interpolates per-point values (pressure) for the new points', () => {
    const { points, values } = keepCorners([[0, 0], [10, 20], [20, 0]], 0.35, [0.2, 0.6, 1])
    expect(values).toHaveLength(points.length)
    expect(values![2]).toBe(0.6)
    expect(values![1]).toBeGreaterThan(0.2)
    expect(values![1]).toBeLessThan(0.6)
    expect(values![3]).toBeGreaterThan(0.6)
    expect(values![3]).toBeLessThan(1)
    expect(keepCorners([[0, 0], [10, 20], [20, 0]], 0.35).values).toBeNull()
  })
})
