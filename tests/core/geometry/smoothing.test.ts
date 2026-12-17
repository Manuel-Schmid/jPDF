import { describe, expect, it } from 'vitest'
import {
  createStrokeSmoother,
  SMOOTHING_PROFILES,
  smoothingProfile,
  type SmoothingProfile,
} from '../../../src/core/geometry/smoothing'
import { simplify } from '../../../src/core/geometry/stroke'
import type { Point } from '../../../src/core/session/model'

const smooth = (pts: Point[], scale = 1, profile?: SmoothingProfile) => createStrokeSmoother(pts, scale, profile).read().points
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

describe('smoothing levels', () => {
  /** A slanted line with a pen digitizer's slow waves (5 px deep, one per 40 px), on whole pixels. */
  const wavy: Point[] = []
  for (let x = 0; x <= 400; x += 2) wavy.push([x, Math.round(x / 3 + 2.5 * Math.sin((2 * Math.PI * x) / 40))])
  /** How far the middle of the line strays from the straight line it follows. */
  const stray = (pts: Point[]) =>
    Math.max(...pts.filter(([x]) => x > 80 && x < 320).map(([x, y]) => Math.abs(y - x / 3)))

  const levels = [SMOOTHING_PROFILES.light, SMOOTHING_PROFILES.normal, SMOOTHING_PROFILES.strong]

  it('Off has no profile; Normal is the default', () => {
    expect(smoothingProfile('off')).toBeNull()
    expect(smoothingProfile('normal')).toBe(SMOOTHING_PROFILES.normal)
    expect(createStrokeSmoother(wavy, 1).read()).toEqual(createStrokeSmoother(wavy, 1, SMOOTHING_PROFILES.normal).read())
  })

  it('each level flattens the waves more than the one before', () => {
    const [light, normal, strong] = levels.map((p) => stray(smooth(wavy, 1, p)))
    expect(light).toBeLessThan(stray(wavy))
    expect(normal).toBeLessThan(light - 1)
    expect(strong).toBeLessThan(normal)
  })

  it('Light only takes out the small steps: it moves no point more than its limit', () => {
    const out = smooth(wavy, 1, SMOOTHING_PROFILES.light)
    out.forEach((p, i) => expect(dist(p, wavy[i])).toBeLessThanOrEqual(SMOOTHING_PROFILES.light.nearShift + 1e-9))
  })

  it.each(levels.map((p, i) => [['light', 'normal', 'strong'][i], p] as const))('%s keeps a sharp corner and the ends', (_, profile) => {
    const corner: Point[] = [[0, 0], [10, 10], [20, 0]]
    expect(smooth(corner, 1, profile)).toEqual(corner)
    const out = smooth(wavy, 1, profile)
    expect(out[0]).toEqual(wavy[0])
    expect(out.at(-1)).toEqual(wavy.at(-1))
  })

  it('Strong still keeps small loops, as in handwriting, close to their size', () => {
    const loop = Array.from({ length: 61 }, (_, i): Point => {
      const t = (4 * Math.PI * i) / 60
      return [8 * Math.cos(t), 8 * Math.sin(t)]
    })
    const radii = smooth(loop, 1, SMOOTHING_PROFILES.strong).map(([x, y]) => Math.hypot(x, y))
    expect(Math.min(...radii)).toBeGreaterThan(6)
  })

  it('Strong reads alike while the stroke grows', () => {
    const raw: Point[] = []
    const live = createStrokeSmoother(raw, 1, SMOOTHING_PROFILES.strong)
    for (const p of wavy) {
      raw.push(p)
      live.read()
    }
    expect(live.read()).toEqual(createStrokeSmoother(wavy, 1, SMOOTHING_PROFILES.strong).read())
  })
})
