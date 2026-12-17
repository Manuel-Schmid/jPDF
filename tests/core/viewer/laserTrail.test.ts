// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { CORE_PX, GLOW_PX, TrailLayer } from '../../../src/core/viewer/laserTrail'

function layer(left = 100, top = 50) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
  let offset = { left, top }
  svg.getBoundingClientRect = () => ({ left: offset.left, top: offset.top }) as DOMRect
  document.body.append(svg)
  return { svg, trail: new TrailLayer(svg, 1000), scrollTo: (l: number, t: number) => (offset = { left: l, top: t }) }
}

beforeEach(() => vi.useFakeTimers())
afterEach(() => {
  vi.useRealTimers()
  document.body.replaceChildren()
})

describe('TrailLayer', () => {
  it('draws a stroke as a glow and a core, relative to the layer', () => {
    const { svg, trail } = layer()
    const s = trail.start([110, 60], [1, 0, 0])
    const paths = svg.querySelectorAll('g.laser-stroke path')
    expect(paths).toHaveLength(2)
    expect([...paths].map((p) => p.getAttribute('stroke-width'))).toEqual([String(GLOW_PX), String(CORE_PX)])
    expect(paths[1].getAttribute('stroke')).toBe('#ff0000')
    // A press alone shows a dot.
    expect(paths[1].getAttribute('d')).toBe('M10 10l0 0')
    s.extend([[120, 70], [130.04, 80]])
    expect(paths[0].getAttribute('d')).toBe('M10 10l0 0L20 20L30 30')
    expect(paths[1].getAttribute('d')).toBe(paths[0].getAttribute('d'))
  })

  it('keeps the stroke on the page while it scrolls', () => {
    const { svg, trail, scrollTo } = layer(0, 0)
    const s = trail.start([10, 10], [1, 0, 0])
    // The document scrolled 40 px up: the same screen point lies 40 px further down the layer.
    scrollTo(0, -40)
    s.extend([[10, 10]])
    expect(svg.querySelector('path')!.getAttribute('d')).toBe('M10 10l0 0L10 50')
  })

  it('fades a stroke once it ends and removes it afterwards', () => {
    const { svg, trail } = layer()
    const s = trail.start([0, 0], [1, 0, 0])
    const g = svg.querySelector('g')!
    expect(g.classList.contains('fading')).toBe(false)
    s.end()
    s.end()
    expect(g.classList.contains('fading')).toBe(true)
    s.extend([[5, 5]])
    expect(svg.querySelector('path')!.getAttribute('d')).not.toContain('L')
    vi.advanceTimersByTime(999)
    expect(svg.contains(g)).toBe(true)
    vi.advanceTimersByTime(1)
    expect(svg.childNodes).toHaveLength(0)
  })

  it('clears every stroke at once', () => {
    const { svg, trail } = layer()
    trail.start([0, 0], [1, 0, 0]).end()
    trail.start([5, 5], [0, 1, 0])
    trail.clear()
    expect(svg.childNodes).toHaveLength(0)
    expect(vi.getTimerCount()).toBe(0)
  })
})
