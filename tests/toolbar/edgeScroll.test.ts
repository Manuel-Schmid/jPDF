import { describe, expect, it } from 'vitest'
import { edgeScroll, scrollShift, type ScrollStrip } from '../../src/toolbar/edgeScroll'

/** A strip 400px wide at x 100..500 (or tall at y 100..500) that can scroll 0..max. */
function fakeStrip(max = 300) {
  let left = 0
  let top = 0
  const clamp = (v: number) => Math.max(0, Math.min(max, v))
  return {
    getBoundingClientRect: () => ({ left: 100, right: 500, top: 100, bottom: 500 }) as DOMRect,
    clientWidth: 400,
    clientHeight: 400,
    scrollWidth: 400 + max,
    scrollHeight: 400 + max,
    get scrollLeft() { return left },
    set scrollLeft(v) { left = clamp(v) },
    get scrollTop() { return top },
    set scrollTop(v) { top = clamp(v) },
  } as ScrollStrip
}

/** A manual animation frame queue. */
function frames() {
  const queue = new Map<number, () => void>()
  let next = 1
  return {
    raf: (cb: () => void) => (queue.set(next, cb), next++),
    caf: (id: number) => void queue.delete(id),
    pending: () => queue.size,
    run(n = 1) {
      for (let i = 0; i < n; i++) {
        const [[id, cb]] = [...queue]
        queue.delete(id)
        cb()
      }
    },
  }
}

describe('edgeScroll', () => {
  it('scrolls towards the end the pointer is near, faster nearer the edge, and stops outside the bands', () => {
    const strip = fakeStrip()
    const f = frames()
    const s = edgeScroll(strip, false, 300, f.raf, f.caf)
    s.move(300)
    expect(f.pending()).toBe(0)
    s.move(484) // halfway into the 32px band at the right end
    f.run(2)
    expect(strip.scrollLeft).toBe(12)
    s.move(520) // past the edge: full speed
    f.run()
    expect(strip.scrollLeft).toBe(24)
    s.move(300)
    f.run()
    expect(f.pending()).toBe(0)
    expect(strip.scrollLeft).toBe(24)
    // And back towards the start.
    s.move(100)
    f.run()
    expect(strip.scrollLeft).toBe(12)
  })

  it('rests at the scroll limit until the pointer moves again', () => {
    const strip = fakeStrip(20)
    const f = frames()
    const s = edgeScroll(strip, false, 300, f.raf, f.caf)
    s.move(500)
    f.run(3)
    expect(strip.scrollLeft).toBe(20)
    expect(f.pending()).toBe(0)
  })

  it('does not scroll at once for an item grabbed at an end', () => {
    const strip = fakeStrip()
    const f = frames()
    const s = edgeScroll(strip, false, 490, f.raf, f.caf)
    s.move(495)
    expect(f.pending()).toBe(0)
    s.move(510) // 20px further out: armed
    f.run()
    expect(strip.scrollLeft).toBe(12)
  })

  it('runs along y for a vertical strip, and stop cancels the loop', () => {
    const strip = fakeStrip()
    const f = frames()
    const s = edgeScroll(strip, true, 300, f.raf, f.caf)
    s.move(500)
    f.run()
    expect(strip.scrollTop).toBe(12)
    expect(strip.scrollLeft).toBe(0)
    s.stop()
    expect(f.pending()).toBe(0)
  })
})

describe('edgeScroll without overflow', () => {
  it('never scrolls a strip whose items all fit', () => {
    const f = frames()
    const s = edgeScroll(fakeStrip(0), false, 300, f.raf, f.caf)
    s.move(520)
    expect(f.pending()).toBe(0)
  })
})

describe('scrollShift', () => {
  it('is how far the strip scrolled since the drag measured it', () => {
    const strip = fakeStrip()
    strip.scrollLeft = 50
    expect(scrollShift(strip, false, 20)).toBe(30)
    strip.scrollTop = 10
    expect(scrollShift(strip, true, 40)).toBe(-30)
  })
})
