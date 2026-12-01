import { describe, expect, it } from 'vitest'
import { mergeLineRects, rectsToQuads, type ScreenRect } from '../../../src/core/geometry/quads'
import type { Point } from '../../../src/core/session/model'

const flip = (x: number, y: number): Point => [x, 800 - y]
const id = (x: number, y: number): Point => [x, y]
const r = (left: number, top: number, right: number, bottom: number): ScreenRect => ({ left, top, right, bottom })

describe('rectsToQuads', () => {
  it('rectsToQuads merges two rects on the same line into one quad', () => {
    // Second word: 2px lower centre, 3px gap.
    const quads = rectsToQuads([r(10, 100, 50, 110), r(53, 101, 90, 113)], id)
    expect(quads).toEqual([[10, 100, 90, 100, 10, 113, 90, 113]])
  })

  it('rectsToQuads keeps separate lines separate', () => {
    const quads = rectsToQuads([r(10, 100, 50, 110), r(10, 120, 50, 130)], id)
    expect(quads).toHaveLength(2)
    expect(quads[0]).toEqual([10, 100, 50, 100, 10, 110, 50, 110])
    expect(quads[1]).toEqual([10, 120, 50, 120, 10, 130, 50, 130])
  })

  it('rectsToQuads drops zero-size rects', () => {
    const quads = rectsToQuads([r(10, 100, 10, 110), r(10, 100, 50, 100.5), r(20, 200, 40, 210)], id)
    expect(quads).toEqual([[20, 200, 40, 200, 20, 210, 40, 210]])
  })

  it('accepts DOMRect-like rects whose edges are prototype getters (Range.getClientRects)', () => {
    class Rect {
      constructor(private x: number, private y: number, private w: number, private h: number) {}
      get left() { return this.x }
      get top() { return this.y }
      get right() { return this.x + this.w }
      get bottom() { return this.y + this.h }
    }
    const quads = rectsToQuads([new Rect(10, 100, 40, 10), new Rect(10, 120, 40, 10)], id)
    expect(quads).toEqual([
      [10, 100, 50, 100, 10, 110, 50, 110],
      [10, 120, 50, 120, 10, 130, 50, 130],
    ])
  })

  it('quad corner order is TL,TR,BL,BR in PDF space', () => {
    expect(rectsToQuads([r(10, 100, 50, 110)], flip)).toEqual([[10, 700, 50, 700, 10, 690, 50, 690]])
  })

  it('does not merge same-line rects further apart than a word space', () => {
    // Line height 10: a word space is at most 6px.
    expect(rectsToQuads([r(10, 100, 50, 110), r(57, 100, 90, 110)], id)).toHaveLength(2)
  })

  it('bridges a word space between same-line rects of similar height', () => {
    expect(rectsToQuads([r(10, 100, 50, 110), r(55, 100, 90, 110)], id)).toEqual([
      [10, 100, 90, 100, 10, 110, 90, 110],
    ])
  })

  it('bridges only 4px between rects of very different height (a heading beside small text)', () => {
    expect(rectsToQuads([r(10, 100, 50, 130), r(55, 110, 90, 120)], id, 10)).toHaveLength(2)
    expect(rectsToQuads([r(10, 100, 50, 130), r(53, 110, 90, 120)], id, 10)).toHaveLength(1)
  })

  // Issue #234: a line whose italic words are separate text items, with the
  // word space only a gap between them (no space character), as measured in
  // the text layer of the reported PDF.
  describe('a line split into text items at style changes', () => {
    const line = (z: number) => [
      r(120.3 * z, 149.8 * z, 504.3 * z, 167.4 * z), // "Intuitiv: … entweder"
      r(508.9 * z, 149.2 * z, 645 * z, 167.6 * z), // "vollständig statt oder" (italic matrix)
      r(649.5 * z, 149.2 * z, 709.3 * z, 167.6 * z), // "gar nicht."
    ]

    it.each([1, 2])('gives one quad at zoom %d', (z) => {
      const quads = rectsToQuads(line(z), id)
      expect(quads).toHaveLength(1)
      expect(quads[0][0]).toBeCloseTo(120.3 * z)
      expect(quads[0][2]).toBeCloseTo(709.3 * z)
    })

    it.each([1, 2])('keeps two columns of such lines apart at zoom %d', (z) => {
      // The same line in a second column, one gutter (2 line heights) to the right.
      const gutter = 2 * 17.6 * z
      const shift = 709.3 * z + gutter - 120.3 * z
      const second = line(z).map((x) => r(x.left + shift, x.top, x.right + shift, x.bottom))
      expect(rectsToQuads([...line(z), ...second], id)).toHaveLength(2)
    })
  })

  it('merges a chain of touching fragments given in any order', () => {
    const quads = rectsToQuads([r(60, 100, 90, 110), r(10, 100, 30, 110), r(30, 100, 60, 110)], id)
    expect(quads).toEqual([[10, 100, 90, 100, 10, 110, 90, 110]])
  })

  it('honours a custom line tolerance', () => {
    const rects = [r(10, 100, 50, 110), r(50, 105, 90, 115)] // centres 5px apart
    expect(rectsToQuads(rects, id)).toHaveLength(2)
    expect(rectsToQuads(rects, id, 6)).toHaveLength(1)
  })

  it('orders quads top to bottom', () => {
    const quads = rectsToQuads([r(10, 120, 50, 130), r(10, 100, 50, 110)], id)
    expect(quads.map((q) => q[1])).toEqual([100, 120])
  })

  it('mergeLineRects accepts a dynamic per-pair maxGap function', () => {
    const small = [r(10, 100, 50, 110), r(58, 100, 90, 110)] // height 10, gap 8
    const large = [r(10, 100, 50, 120), r(58, 100, 90, 120)] // height 20, gap 8
    const halfHeight = (a: ScreenRect, b: ScreenRect) => 0.5 * Math.min(a.bottom - a.top, b.bottom - b.top)
    expect(mergeLineRects(small, 2, halfHeight)).toHaveLength(2)
    expect(mergeLineRects(large, 2, halfHeight)).toEqual([r(10, 100, 90, 120)])
  })
})
