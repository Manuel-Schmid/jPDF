// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs'
import {
  charBoxes,
  pageGlyphs,
  rangeEdges,
  textItems,
  type Glyph,
  type GlyphTextItem,
} from '../../../src/core/viewer/glyphs'
import type { TextContent } from '../../../src/core/viewer/textContent'

/** A one-page PDF with `content` as its content stream and Helvetica (WinAnsi) as /F1. */
function pdfWith(content: string): Uint8Array {
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 600 800] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>',
    `<< /Length ${content.length} >>\nstream\n${content}\nendstream`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>',
  ]
  let out = '%PDF-1.4\n'
  const offsets: number[] = []
  objects.forEach((o, i) => {
    offsets.push(out.length)
    out += `${i + 1} 0 obj\n${o}\nendobj\n`
  })
  const xref = out.length
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`
  for (const o of offsets) out += `${String(o).padStart(10, '0')} 00000 n \n`
  out += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`
  return Uint8Array.from(out, (c) => c.charCodeAt(0))
}

async function load(content: string) {
  const task = getDocument({
    data: pdfWith(content),
    isEvalSupported: false,
    useSystemFonts: false,
  })
  const doc = await task.promise
  const page = await doc.getPage(1)
  const text = (await page.getTextContent()) as unknown as TextContent
  const items = textItems(text)
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const glyphs = await pageGlyphs(page as any)
  return { items, glyphs, boxes: charBoxes(items, glyphs), close: () => task.destroy() }
}

/** The edges of the first occurrence of `word` in the items. */
function edgesOf(items: GlyphTextItem[], boxes: ReturnType<typeof charBoxes>, word: string) {
  const k = items.findIndex((i) => i.str.includes(word))
  expect(k).toBeGreaterThanOrEqual(0)
  const start = items[k].str.indexOf(word)
  return rangeEdges(items[k].str, boxes[k], start, start + word.length)
}

// Helvetica advance widths (1000 units per em).
const W: Record<string, number> = {
  R: 722,
  e: 556,
  z: 500,
  p: 556,
  t: 278,
  ' ': 278,
  f: 278,
  ü: 556,
  r: 333,
  A: 667,
  B: 667,
  C: 722,
}
const advance = (s: string) => [...s].reduce((sum, c) => sum + W[c], 0) / 1000

describe('glyph positions from the operator list', () => {
  it('places a word in the middle of a text item at its real glyphs', async () => {
    const { items, boxes, close } = await load(
      'BT /F1 40 Tf 1 0 0 1 50 700 Tm (Rezept f\\374r) Tj ET',
    )
    try {
      const edges = edgesOf(items, boxes, 'für')!
      expect(edges[0][0]).toBeCloseTo(50 + 40 * advance('Rezept '), 3)
      expect(edges[1][0]).toBeCloseTo(50 + 40 * advance('Rezept für'), 3)
      expect(edges[0][1]).toBeCloseTo(700, 3)
      const whole = edgesOf(items, boxes, 'Rezept')!
      expect(whole[0][0]).toBeCloseTo(50, 3)
      expect(whole[1][0]).toBeCloseTo(50 + 40 * advance('Rezept'), 3)
    } finally {
      await close()
    }
  })

  it('follows cm, character spacing, horizontal scaling and TJ adjustments', async () => {
    const { items, boxes, close } = await load(
      'q 2 0 0 2 0 0 cm BT /F1 10 Tf 3 Tc 80 Tz 25 300 Td [(AB) -500 (C)] TJ ET Q',
    )
    try {
      // Text space: A at 0, B at 6.67 + 3, C after B, its spacing and the 5-unit TJ gap.
      const b = edgesOf(items, boxes, 'B')!
      expect(b[0][0]).toBeCloseTo(2 * (25 + 0.8 * (6.67 + 3)), 3)
      const c = edgesOf(items, boxes, 'C')!
      const cStart = 6.67 + 3 + 6.67 + 3 + 5
      expect(c[0][0]).toBeCloseTo(2 * (25 + 0.8 * cStart), 3)
      expect(c[1][0]).toBeCloseTo(2 * (25 + 0.8 * (cStart + 7.22)), 3)
      expect(c[0][1]).toBeCloseTo(600, 3)
    } finally {
      await close()
    }
  })
})

const glyph = (text: string, x0: number, x1: number, y = 0): Glyph => ({
  text,
  x0,
  y0: y,
  x1,
  y1: y,
})
const item = (
  str: string,
  x: number,
  width: number,
  extra: Partial<GlyphTextItem> = {},
): GlyphTextItem => ({
  str,
  width,
  transform: [10, 0, 0, 10, x, 0],
  ...extra,
})

describe('charBoxes', () => {
  it('splits a ligature glyph evenly between the characters pdf.js normalizes it to', () => {
    const boxes = charBoxes([item('fit', 0, 30)], [glyph('ﬁ', 0, 20), glyph('t', 20, 30)])
    expect(rangeEdges('fit', boxes[0], 1, 2)).toEqual([
      [10, 0],
      [20, 0],
    ])
  })

  it('skips a glyph drawn twice over itself (fake bold) and whitespace glyphs', () => {
    const glyphs = [
      glyph('a', 0, 10),
      glyph('a', 0.5, 10.5),
      glyph(' ', 10, 13),
      glyph('b', 13, 23),
    ]
    const boxes = charBoxes([item('a b', 0, 23)], glyphs)
    expect(rangeEdges('a b', boxes[0], 2, 3)).toEqual([
      [13, 0],
      [23, 0],
    ])
    expect(rangeEdges('a b', boxes[0], 0, 3)).toEqual([
      [0, 0],
      [23, 0],
    ])
  })

  it('maps each item to its own glyphs in order, never to a glyph off its baseline', () => {
    const glyphs = [glyph('x', 0, 10), glyph('x', 0, 10, 50)]
    const items = [item('x', 0, 10, { transform: [10, 0, 0, 10, 0, 50] })]
    expect(rangeEdges('x', charBoxes(items, glyphs)[0], 0, 1)).toEqual([
      [0, 50],
      [10, 50],
    ])
  })

  it('leaves right-to-left items and characters without a glyph unmapped', () => {
    const boxes = charBoxes(
      [item('ab', 0, 20, { dir: 'rtl' }), item('cd', 0, 20)],
      [glyph('c', 0, 10)],
    )
    expect(boxes[0]).toBeNull()
    expect(rangeEdges('cd', boxes[1], 0, 1)).toEqual([
      [0, 0],
      [10, 0],
    ])
    expect(rangeEdges('cd', boxes[1], 0, 2)).toBeNull()
  })

  it('ignores leading and trailing blanks of the range', () => {
    const boxes = charBoxes([item(' ab ', 0, 30)], [glyph('a', 5, 15), glyph('b', 15, 25)])
    expect(rangeEdges(' ab ', boxes[0], 0, 4)).toEqual([
      [5, 0],
      [25, 0],
    ])
    expect(rangeEdges(' ab ', boxes[0], 3, 4)).toBeNull()
  })
})
