// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Point } from '../../../src/core/session/model'
import { createStrokeSmoother } from '../../../src/core/geometry/smoothing'
import { CORE_PX, GLOW_PX, pathData, TrailLayer } from '../../../src/core/viewer/laserTrail'

function layer(left = 100, top = 50) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
  let offset = { left, top }
  svg.getBoundingClientRect = () => ({ left: offset.left, top: offset.top }) as DOMRect
  document.body.append(svg)
  // Frames run when the test says so.
  let pending: (() => void)[] = []
  const requestFrame = (cb: () => void) => {
    pending.push(cb)
    return () => (pending = pending.filter((c) => c !== cb))
  }
  const frame = () => {
    const run = pending
    pending = []
    run.forEach((cb) => cb())
  }
  return {
    svg,
    trail: new TrailLayer(svg, 1000, requestFrame),
    frame,
    pending: () => pending.length,
    scrollTo: (l: number, t: number) => (offset = { left: l, top: t }),
  }
}

const d = (svg: SVGSVGElement) => svg.querySelector('path')!.getAttribute('d')

/** The path the pen's smoother makes of `points` (layer px). */
const smoothed = (points: Point[]) => pathData(createStrokeSmoother(points, 1).read().points)

beforeEach(() => vi.useFakeTimers())
afterEach(() => {
  vi.useRealTimers()
  document.body.replaceChildren()
})

describe('pathData', () => {
  it('draws a single point as a dot and rounds to tenths', () => {
    expect(pathData([])).toBe('')
    expect(pathData([[1.04, 2]])).toBe('M1 2l0 0')
    expect(pathData([[0, 0], [10.06, 5]])).toBe('M0 0L10.1 5')
  })
})

describe('TrailLayer', () => {
  it('draws a stroke as a glow and a core, relative to the layer; a press alone is a dot', () => {
    const { svg, trail } = layer()
    trail.start([110, 60], [1, 0, 0])
    const paths = svg.querySelectorAll('g.laser-stroke path')
    expect(paths).toHaveLength(2)
    expect([...paths].map((p) => p.getAttribute('stroke-width'))).toEqual([String(GLOW_PX), String(CORE_PX)])
    expect(paths[1].getAttribute('stroke')).toBe('#ff0000')
    expect(paths[1].getAttribute('d')).toBe('M10 10l0 0')
  })

  it('smooths the stroke like the pen and redraws it once per frame', () => {
    const { svg, trail, frame, pending } = layer(0, 0)
    // A jittery line: whole-pixel steps with a 1 px wobble.
    const points: Point[] = Array.from({ length: 40 }, (_, i) => [i * 3, 20 + (i % 2)])
    const s = trail.start(points[0], [1, 0, 0])
    s.extend(points.slice(1, 20))
    s.extend(points.slice(20))
    // Moves only record points: one frame is pending, nothing redrawn yet.
    expect(pending()).toBe(1)
    expect(d(svg)).toBe('M0 20l0 0')
    frame()
    expect(d(svg)).toBe(smoothed(points))
    expect(d(svg)).not.toBe(pathData(points))
    const paths = svg.querySelectorAll('path')
    expect(paths[0].getAttribute('d')).toBe(paths[1].getAttribute('d'))
  })

  it('keeps the stroke on the page while it scrolls', () => {
    const { trail, frame, scrollTo, svg } = layer(0, 0)
    const s = trail.start([10, 10], [1, 0, 0])
    // The document scrolled 40 px up: the same screen point lies 40 px further down the layer.
    scrollTo(0, -40)
    s.extend([[10, 10]])
    frame()
    expect(d(svg)).toBe(smoothed([[10, 10], [10, 50]]))
  })

  it('draws the last points when it ends, then fades and removes the stroke', () => {
    const { svg, trail, pending } = layer(0, 0)
    const s = trail.start([0, 0], [1, 0, 0])
    s.extend([[30, 0]])
    const g = svg.querySelector('g')!
    expect(g.classList.contains('fading')).toBe(false)
    s.end()
    s.end()
    // Drawn at once, without waiting for the frame.
    expect(pending()).toBe(0)
    expect(d(svg)).toBe(smoothed([[0, 0], [30, 0]]))
    expect(g.classList.contains('fading')).toBe(true)
    s.extend([[50, 50]])
    expect(pending()).toBe(0)
    vi.advanceTimersByTime(999)
    expect(svg.contains(g)).toBe(true)
    vi.advanceTimersByTime(1)
    expect(svg.childNodes).toHaveLength(0)
  })

  it('clears every stroke and pending frame at once', () => {
    const { svg, trail, pending } = layer()
    trail.start([0, 0], [1, 0, 0]).end()
    trail.start([5, 5], [0, 1, 0]).extend([[9, 9]])
    expect(pending()).toBe(1)
    trail.clear()
    expect(svg.childNodes).toHaveLength(0)
    expect(pending()).toBe(0)
    expect(vi.getTimerCount()).toBe(0)
  })
})
