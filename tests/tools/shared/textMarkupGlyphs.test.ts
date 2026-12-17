// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { markupFromSelection } from '../../../src/tools/shared/textMarkup'
import type { TextLayerPage } from '../../../src/core/viewer/textLayers'
import type { Point, Quad } from '../../../src/core/session/model'
import type { ScreenRect } from '../../../src/core/geometry/quads'
import { cutQuadGroups } from '../../../src/core/geometry/merge'

/**
 * Text layer spans with a fake substitute-font layout: each character of a
 * span is 10 client px wide from the span's left edge (data-left), on the
 * line y = 100..120. Client (x, y) maps to PDF (x, 1000 - y).
 */
function span(text: string, left: number): HTMLSpanElement {
  const s = document.createElement('span')
  s.textContent = text
  s.dataset.left = String(left)
  return s
}

const original = Range.prototype.getClientRects
/** Client px per character and per line (zoom): 10 and 20 at 100%. */
let zoom = 1

beforeEach(() => {
  zoom = 1
  Range.prototype.getClientRects = function (this: Range) {
    const left = Number(this.startContainer.parentElement?.dataset.left ?? 0)
    if (this.collapsed) return [] as unknown as DOMRectList
    const l = left + this.startOffset * 10 * zoom
    const r = left + this.endOffset * 10 * zoom
    const top = 100 * zoom, bottom = 120 * zoom
    return [
      { left: l, top, right: r, bottom, width: r - l, height: bottom - top },
    ] as unknown as DOMRectList
  }
})

afterEach(() => {
  Range.prototype.getClientRects = original
  document.body.replaceChildren()
})

function rangeOver(node: Node, start: number, end: number, endNode: Node = node) {
  const r = document.createRange()
  r.setStart(node, start)
  r.setEnd(endNode, end)
  return r
}

/** The quads' horizontal extent in PDF space. */
function xExtent(quads: Quad[]): [number, number] {
  const xs = quads.flatMap((q) => [q[0], q[2], q[4], q[6]])
  return [Math.min(...xs), Math.max(...xs)]
}

function mark(range: Range, layer: Element, info: TextLayerPage): Quad[] {
  const out = markupFromSelection(
    { rangeCount: 1, getRangeAt: () => range },
    (page, quads) => ({ page, quads }) as never,
    [[layer, info]],
  )
  return (out[0] as unknown as { quads: Quad[] }).quads
}

const toPdf = (x: number, y: number): Point => [x, 1000 - y]
const toClient = (x: number, y: number): Point => [x, 1000 - y]

describe('text markup on the real glyph positions', () => {
  it('moves the start and end of a selection inside a span onto its glyphs', () => {
    const el = document.createElement('div')
    const s = span('Rezept für', 0)
    el.append(s)
    document.body.append(el)
    // The real glyphs of "für" (chars 7..10) run from x = 80 to x = 112.
    const info: TextLayerPage = {
      page: 0,
      toPdf,
      toClient,
      textEdges: (node, start, end) =>
        node === s.firstChild && start === 7 && end === 10
          ? [
              [80, 900],
              [112, 900],
            ]
          : null,
    }
    expect(xExtent(mark(rangeOver(s.firstChild!, 7, 10), el, info))).toEqual([80, 112])
  })

  it('keeps the layout rect where the glyphs are unknown', () => {
    const el = document.createElement('div')
    const s = span('Rezept für', 0)
    el.append(s)
    document.body.append(el)
    const info: TextLayerPage = { page: 0, toPdf, toClient, textEdges: () => null }
    expect(xExtent(mark(rangeOver(s.firstChild!, 7, 10), el, info))).toEqual([70, 100])
  })

  it('leaves out blank pieces before the first selected character', () => {
    const el = document.createElement('div')
    const space = span(' ', 0)
    const word = span('Hefe', 20)
    el.append(space, word)
    document.body.append(el)
    const info: TextLayerPage = { page: 0, toPdf }
    expect(xExtent(mark(rangeOver(space.firstChild!, 0, 4, word.firstChild!), el, info))).toEqual([
      20, 60,
    ])
  })

  it('moves top and bottom instead for text running down the screen', () => {
    const el = document.createElement('div')
    const s = span('abc', 0)
    el.append(s)
    document.body.append(el)
    const info: TextLayerPage = {
      page: 0,
      toPdf,
      toClient,
      textEdges: () => [
        [5, 895],
        [5, 885],
      ],
    }
    const quads = mark(rangeOver(s.firstChild!, 0, 3), el, info)
    const ys = quads.flatMap((q) => [q[1], q[3], q[5], q[7]])
    expect([Math.min(...ys), Math.max(...ys)]).toEqual([885, 895])
  })

  // Issue #234: pdf.js makes a separate text item (span, then <br>) at each
  // style change, and the word space between two items is only a gap, not
  // a character the selection covers.
  it.each([1, 2])('marks a line split at style changes as one stripe at zoom %d', (z) => {
    zoom = z
    const el = document.createElement('div')
    const a = span('weder', 0)
    const b = span('vollständig statt', 56 * z)
    const c = span('gar nicht.', 232 * z)
    el.append(a, document.createElement('br'), b, document.createElement('br'), c)
    document.body.append(el)
    // Client (x, y) maps to PDF (x / z, 1000 - y / z); the real glyphs end a
    // little before each layout box, so the gaps are ~8 pt wide.
    const info: TextLayerPage = {
      page: 0,
      toPdf: (x, y) => [x / z, 1000 - y / z],
      toClient: (x, y) => [x * z, (1000 - y) * z],
      textEdges: (node, start, end) => {
        const left = Number(node.parentElement?.dataset.left) / z
        return [
          [left + start * 10, 900],
          [left + end * 10 - 2, 900],
        ]
      },
    }
    const quads = mark(rangeOver(a.firstChild!, 0, 10, c.firstChild!), el, info)
    expect(quads).toHaveLength(1)
    expect(xExtent(quads)).toEqual([0, 330])
  })
})

// Issue #363: the space between two words (a character, or only a gap
// between two text items) can be marked and unmarked on its own, e.g. to
// split one highlight over two sentences into two.
describe('text markup of only the space between words', () => {
  const marks = (range: Range, layer: Element, info: TextLayerPage) =>
    markupFromSelection(
      { rangeCount: 1, getRangeAt: () => range },
      (page, quads) => ({ page, quads }) as never,
      [[layer, info]],
    )

  it('covers a space character from the letter before it to the letter after it', () => {
    const el = document.createElement('div')
    const s = span('Ende. Neu', 0)
    el.append(s)
    document.body.append(el)
    expect(xExtent(mark(rangeOver(s.firstChild!, 5, 6), el, { page: 0, toPdf }))).toEqual([50, 60])
  })

  it('covers the gap between two text items, where there is no space character', () => {
    const el = document.createElement('div')
    const a = span('Ende.', 0)
    const b = span('Neu', 64)
    el.append(a, document.createElement('br'), b)
    document.body.append(el)
    expect(xExtent(mark(rangeOver(a.firstChild!, 5, 0, b.firstChild!), el, { page: 0, toPdf }))).toEqual([50, 64])
  })

  it('runs between the real glyphs of the letters beside it', () => {
    const el = document.createElement('div')
    const s = span('Ende. Neu', 0)
    el.append(s)
    document.body.append(el)
    // The real "." ends at x = 46, the real "N" starts at x = 58.
    const info: TextLayerPage = {
      page: 0,
      toPdf,
      toClient,
      textEdges: (_, start) => (start === 4 ? [[42, 900], [46, 900]] : start === 6 ? [[58, 900], [66, 900]] : null),
    }
    expect(xExtent(mark(rangeOver(s.firstChild!, 5, 6), el, info))).toEqual([46, 58])
  })

  it('marks nothing for blanks at the end of a line', () => {
    const el = document.createElement('div')
    const s = span('Ende. ', 0)
    el.append(s)
    document.body.append(el)
    expect(marks(rangeOver(s.firstChild!, 5, 6), el, { page: 0, toPdf })).toEqual([])
  })

  it('marks nothing between letters on different lines', () => {
    const el = document.createElement('div')
    const a = span('Ende. ', 0)
    const b = span('Neu', 0)
    el.append(a, b)
    document.body.append(el)
    // Every text node of the fake layout is on y = 100..120: put b's line lower.
    const layout = Range.prototype.getClientRects
    Range.prototype.getClientRects = function (this: Range) {
      const rects = layout.call(this) as unknown as ScreenRect[]
      if (this.startContainer !== b.firstChild) return rects as unknown as DOMRectList
      return rects.map((r) => ({ ...r, top: r.top + 30, bottom: r.bottom + 30 })) as unknown as DOMRectList
    }
    expect(marks(rangeOver(a.firstChild!, 5, 0, b.firstChild!), el, { page: 0, toPdf })).toEqual([])
  })

  it('unmarking it splits a highlight over both words in two', () => {
    const el = document.createElement('div')
    const s = span('Ende. Neu', 0)
    el.append(s)
    document.body.append(el)
    const info: TextLayerPage = { page: 0, toPdf }
    const highlight = mark(rangeOver(s.firstChild!, 0, 9), el, info)
    const groups = cutQuadGroups(highlight, mark(rangeOver(s.firstChild!, 5, 6), el, info))
    expect(groups.map(xExtent)).toEqual([
      [0, 50],
      [60, 90],
    ])
  })
})

describe('a selection that starts or ends on the gap beside a word', () => {
  function exist() {
    const el = document.createElement('div')
    const a = span('exist', 0)
    const b = span('among', 58)
    el.append(a, document.createElement('br'), b)
    document.body.append(el)
    return { el, a: a.firstChild!, b: b.firstChild! }
  }
  const info: TextLayerPage = { page: 0, toPdf }
  const unmark = (range: Range, el: Element) =>
    xExtent(
      (
        markupFromSelection(
          { rangeCount: 1, getRangeAt: () => range },
          (page, quads) => ({ page, quads }) as never,
          [[el, info]],
          { spaces: true },
        )[0] as unknown as { quads: Quad[] }
      ).quads,
    )

  it('marks only the word', () => {
    const { el, a, b } = exist()
    expect(xExtent(mark(rangeOver(a, 5, 5, b), el, info))).toEqual([58, 108])
    expect(xExtent(mark(rangeOver(a, 0, 0, b), el, info))).toEqual([0, 50])
  })

  it('unmarks (spaces) the word and the gap', () => {
    const { el, a, b } = exist()
    expect(unmark(rangeOver(a, 5, 5, b), el)).toEqual([50, 108])
    expect(unmark(rangeOver(a, 0, 0, b), el)).toEqual([0, 58])
  })

  // The real glyphs: each character 10 pt wide from its span's left, ending 2 pt short of its box.
  const glyphs: TextLayerPage = {
    page: 0,
    toPdf,
    toClient,
    textEdges: (node, start, end) => {
      const text = node.data
      while (start < end && /\s/.test(text[start])) start++
      while (end > start && /\s/.test(text[end - 1])) end--
      const left = Number(node.parentElement?.dataset.left)
      return start < end ? [[left + start * 10, 900], [left + end * 10 - 2, 900]] : null
    },
  }
  const unmarkOn = (range: Range, el: Element) =>
    xExtent(
      (
        markupFromSelection(
          { rangeCount: 1, getRangeAt: () => range },
          (page, quads) => ({ page, quads }) as never,
          [[el, glyphs]],
          { spaces: true },
        )[0] as unknown as { quads: Quad[] }
      ).quads,
    )

  it('unmarks (spaces) the space inside a text item, on the real glyphs', () => {
    const el = document.createElement('div')
    const s = span('Assignment 3: Spark', 0)
    el.append(s)
    document.body.append(el)
    // From the space before "3" to the end, and from the start to the space after "Assignment".
    expect(unmarkOn(rangeOver(s.firstChild!, 10, 19), el)).toEqual([98, 188])
    expect(unmarkOn(rangeOver(s.firstChild!, 0, 11), el)).toEqual([0, 110])
    // Stopping right after the space, or right before it: the space stays.
    expect(unmarkOn(rangeOver(s.firstChild!, 11, 19), el)).toEqual([110, 188])
    expect(unmarkOn(rangeOver(s.firstChild!, 0, 10), el)).toEqual([0, 98])
  })

  it('unmarks (spaces) no gap the selection stops short of', () => {
    const { el, a, b } = exist()
    expect(unmark(rangeOver(b, 0, 5), el)).toEqual([58, 108])
    expect(unmark(rangeOver(a, 0, 5), el)).toEqual([0, 50])
  })
})

describe('text markup on a layer of text boxes', () => {
  it('makes one annotation per box, linked to it (hostId), with unique ids', () => {
    const el = document.createElement('div')
    const boxes = ['b1', 'b2'].map((id, i) => {
      const b = document.createElement('div')
      b.dataset.boxId = id
      b.append(span('Hello', i * 100))
      el.append(b)
      return b
    })
    document.body.append(el)
    const info: TextLayerPage = { page: 3, toPdf, freeText: true }
    const range = rangeOver(boxes[0].firstChild!.firstChild!, 0, 5, boxes[1].firstChild!.firstChild!)
    const out = markupFromSelection(
      { rangeCount: 1, getRangeAt: () => range },
      (page, quads) => ({ id: `p${page}`, page, quads }) as never,
      [[el, info]],
    ) as unknown as { id: string; page: number; hostId: string; quads: Quad[] }[]
    expect(out.map((m) => [m.id, m.page, m.hostId])).toEqual([['p3', 3, 'b1'], ['p3-b2', 3, 'b2']])
    expect(xExtent(out[0].quads)).toEqual([0, 50])
    expect(xExtent(out[1].quads)).toEqual([100, 150])
  })

  it('links nothing on a page text layer', () => {
    const el = document.createElement('div')
    const s = span('Hello', 0)
    el.append(s)
    document.body.append(el)
    const out = markupFromSelection(
      { rangeCount: 1, getRangeAt: () => rangeOver(s.firstChild!, 0, 5) },
      (page, quads) => ({ page, quads }) as never,
      [[el, { page: 0, toPdf }]],
    )
    expect(out[0]).not.toHaveProperty('hostId')
  })
})
