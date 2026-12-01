import { AnnotationMode, OPS, type PDFPageProxy } from 'pdfjs-dist'
import type { Point } from '../session/model'
import type { TextContent } from './textContent'

/**
 * Where the page's glyphs really are, from pdf.js's operator list.
 *
 * The text layer draws each text item in a substitute browser font, stretched
 * to the item's width, so a selection's edges inside an item follow the
 * substitute font's letter widths, not the PDF's: a highlight that starts or
 * ends mid-item comes out too wide or too short (most visibly on big
 * headings). The operator list has every glyph's advance width, so the
 * glyphs can be placed exactly as pdf.js draws them on the canvas.
 */

/** One drawn glyph: its text and the start and end of its advance on the baseline (PDF user space). */
export interface Glyph {
  text: string
  x0: number
  y0: number
  x1: number
  y1: number
}

/** What the walk needs of a font (pdf.js's font object in commonObjs). */
export interface GlyphFont {
  fontMatrix?: ArrayLike<number>
  vertical?: boolean
}

type Matrix = [number, number, number, number, number, number]

const IDENTITY: Matrix = [1, 0, 0, 1, 0, 0]

/** m · n (n applied first), as canvas `transform` composes. */
function multiply(m: Matrix, n: ArrayLike<number>): Matrix {
  return [
    m[0] * n[0] + m[2] * n[1],
    m[1] * n[0] + m[3] * n[1],
    m[0] * n[2] + m[2] * n[3],
    m[1] * n[2] + m[3] * n[3],
    m[0] * n[4] + m[2] * n[5] + m[4],
    m[1] * n[4] + m[3] * n[5] + m[5],
  ]
}

function apply(m: Matrix, x: number, y: number): Point {
  return [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]]
}

interface TextState {
  ctm: Matrix
  tm: Matrix
  x: number
  y: number
  lineX: number
  lineY: number
  font: GlyphFont | undefined
  fontSize: number
  fontDirection: number
  charSpacing: number
  wordSpacing: number
  hScale: number
  leading: number
  rise: number
}

interface OpGlyph {
  unicode?: string
  width?: number
  isSpace?: boolean
}

/**
 * The glyphs drawn by an operator list (`fnArray`/`argsArray` as pdf.js's
 * getOperatorList returns them, `ops` its OPS table), in drawing order,
 * placed as pdf.js's canvas does (CanvasGraphics.showText): the text matrix,
 * position, rise and horizontal scale, the current transform (save/restore,
 * cm, form XObjects), the font size and matrix, TJ adjustments and
 * character/word spacing. Glyphs of vertical fonts are left out (their text
 * layer spans are left as they are).
 */
export function glyphsFromOperators(
  fnArray: ArrayLike<number>,
  argsArray: ArrayLike<unknown>,
  ops: Record<string, number>,
  fontOf: (name: string) => GlyphFont | undefined,
): Glyph[] {
  const out: Glyph[] = []
  const stack: TextState[] = []
  let s: TextState = {
    ctm: IDENTITY,
    tm: IDENTITY,
    x: 0,
    y: 0,
    lineX: 0,
    lineY: 0,
    font: undefined,
    fontSize: 0,
    fontDirection: 1,
    charSpacing: 0,
    wordSpacing: 0,
    hScale: 1,
    leading: 0,
    rise: 0,
  }
  const moveText = (x: number, y: number) => {
    s.x = s.lineX += x
    s.y = s.lineY += y
  }

  for (let i = 0; i < fnArray.length; i++) {
    const fn = fnArray[i]
    const args = (argsArray[i] ?? []) as unknown[]
    switch (fn) {
      case ops.save:
        stack.push({ ...s })
        break
      case ops.restore:
        s = stack.pop() ?? s
        break
      case ops.transform:
        s.ctm = multiply(s.ctm, args as number[])
        break
      case ops.paintFormXObjectBegin:
        stack.push({ ...s })
        if (args[0]) s.ctm = multiply(s.ctm, args[0] as ArrayLike<number>)
        break
      case ops.paintFormXObjectEnd:
        s = stack.pop() ?? s
        break
      case ops.beginText:
        s.tm = IDENTITY
        s.x = s.y = s.lineX = s.lineY = 0
        break
      case ops.setTextMatrix: {
        // pdf.js 5+ passes one Float32Array, older versions six numbers.
        const m = (args.length === 1 ? args[0] : args) as ArrayLike<number>
        s.tm = [m[0], m[1], m[2], m[3], m[4], m[5]]
        s.x = s.y = s.lineX = s.lineY = 0
        break
      }
      case ops.moveText:
        moveText(args[0] as number, args[1] as number)
        break
      case ops.setLeadingMoveText:
        s.leading = args[1] as number
        moveText(args[0] as number, args[1] as number)
        break
      case ops.nextLine:
        moveText(0, s.leading)
        break
      case ops.setLeading:
        s.leading = -(args[0] as number)
        break
      case ops.setCharSpacing:
        s.charSpacing = args[0] as number
        break
      case ops.setWordSpacing:
        s.wordSpacing = args[0] as number
        break
      case ops.setHScale:
        s.hScale = (args[0] as number) / 100
        break
      case ops.setTextRise:
        s.rise = args[0] as number
        break
      case ops.setFont: {
        const size = args[1] as number
        s.font = fontOf(args[0] as string)
        s.fontSize = Math.abs(size)
        s.fontDirection = size < 0 ? -1 : 1
        break
      }
      case ops.showText:
        showText(s, args[0] as (OpGlyph | number)[], out)
        break
    }
  }
  return out
}

function showText(s: TextState, glyphs: (OpGlyph | number)[] | undefined, out: Glyph[]) {
  if (!glyphs || s.fontSize === 0 || s.font?.vertical) return
  const scale = s.fontSize * (s.font?.fontMatrix?.[0] ?? 0.001)
  const hs = s.hScale * s.fontDirection
  // Text line space → user space: ctm · Tm · translate(x, y + rise) · scale(hs, 1).
  const m = multiply(multiply(s.ctm, s.tm), [hs, 0, 0, 1, s.x, s.y + s.rise])
  let x = 0
  for (const g of glyphs) {
    if (typeof g === 'number') {
      x -= (g * s.fontSize) / 1000
      continue
    }
    const w = (g.width ?? 0) * scale
    if (g.unicode) {
      const [x0, y0] = apply(m, x, 0)
      const [x1, y1] = apply(m, x + w, 0)
      out.push({ text: g.unicode, x0, y0, x1, y1 })
    }
    x += w + ((g.isSpace ? s.wordSpacing : 0) + s.charSpacing) * s.fontDirection
  }
  s.x += x * hs
}

/** What the mapping needs of a pdf.js text item. */
export interface GlyphTextItem {
  str: string
  dir?: string
  width: number
  transform: number[]
}

/**
 * Per text item, the advance box of each of its characters on the baseline:
 * 4 numbers per character (x0, y0, x1, y1 in PDF user space), NaN for a
 * character no glyph was found for (spaces pdf.js added, characters of
 * right-to-left items, which pdf.js reorders).
 */
export type CharBoxes = (Float64Array | null)[]

/** How far ahead (in glyphs) the next character's glyph is looked for. */
const LOOKAHEAD = 400

const isBlank = (c: string) => /\s/.test(c)

/**
 * Finds each item's characters among `glyphs` (both in content order, as
 * pdf.js builds text items from the same text-showing operators). A glyph
 * matches when its text (or, for ligatures and other compatibility
 * characters pdf.js normalizes, its NFKC form) is the item's next
 * characters and it lies on the item's baseline within its width. Glyphs the
 * text content left out (whitespace, a glyph drawn twice over itself for
 * fake bold) are skipped. A glyph of several characters (a ligature) is split
 * evenly between them.
 */
export function charBoxes(items: readonly GlyphTextItem[], glyphs: readonly Glyph[]): CharBoxes {
  const raw = glyphs.map((g) => g.text.replace(/\s/g, ''))
  const nfkc = raw.map((t) => t.normalize('NFKC'))
  let next = 0
  return items.map((item) => {
    const str = item.str
    if (item.dir === 'rtl' || str.trim() === '') return null
    const t = item.transform
    const height = Math.hypot(t[2], t[3])
    const len = Math.hypot(t[0], t[1])
    if (!(height > 0) || !(len > 0)) return null
    const dx = t[0] / len, dy = t[1] / len
    const slack = height
    const onItem = (g: Glyph) => {
      const px = g.x0 - t[4], py = g.y0 - t[5]
      const along = px * dx + py * dy
      const across = py * dx - px * dy
      return along >= -slack && along <= item.width + slack && Math.abs(across) <= height * 0.6
    }
    const boxes = new Float64Array(str.length * 4).fill(NaN)
    let g = next
    let found = false
    for (let c = 0; c < str.length; ) {
      if (isBlank(str[c])) {
        c++
        continue
      }
      let hit = -1
      let text = ''
      for (let j = g; j < glyphs.length && j < g + LOOKAHEAD; j++) {
        for (const candidate of [raw[j], nfkc[j]]) {
          if (candidate && str.startsWith(candidate, c) && onItem(glyphs[j])) {
            hit = j
            text = candidate
            break
          }
        }
        if (hit >= 0) break
      }
      if (hit < 0) {
        c++
        continue
      }
      const { x0, y0, x1, y1 } = glyphs[hit]
      const n = text.length
      for (let k = 0; k < n; k++) {
        const o = (c + k) * 4
        boxes[o] = x0 + ((x1 - x0) * k) / n
        boxes[o + 1] = y0 + ((y1 - y0) * k) / n
        boxes[o + 2] = x0 + ((x1 - x0) * (k + 1)) / n
        boxes[o + 3] = y0 + ((y1 - y0) * (k + 1)) / n
      }
      c += n
      g = hit + 1
      found = true
    }
    if (!found) return null
    next = g
    return boxes
  })
}

/**
 * The start of the first and the end of the last non-blank character of
 * `str.slice(start, end)` (PDF user space), or null when the range is blank
 * or either character has no glyph.
 */
export function rangeEdges(str: string, boxes: Float64Array | null, start: number, end: number): [Point, Point] | null {
  if (!boxes) return null
  let a = start
  while (a < end && isBlank(str[a])) a++
  let b = end - 1
  while (b >= a && isBlank(str[b])) b--
  if (b < a) return null
  const first: Point = [boxes[a * 4], boxes[a * 4 + 1]]
  const last: Point = [boxes[b * 4 + 2], boxes[b * 4 + 3]]
  if (![...first, ...last].every(Number.isFinite)) return null
  return [first, last]
}

/** The text items with a string, in the order the text layer makes a span for each. */
export function textItems(content: TextContent): GlyphTextItem[] {
  return content.items.filter((i) => 'str' in i) as GlyphTextItem[]
}

/** How long (ms) a font may take to arrive before its glyphs are placed with the default font matrix. */
const FONT_WAIT_MS = 2000

/**
 * The glyphs of a page, from its operator list without annotations (the text
 * layer has only the page's own text), once the fonts it uses are loaded.
 */
export async function pageGlyphs(page: PDFPageProxy): Promise<Glyph[]> {
  const list = await page.getOperatorList({ annotationMode: AnnotationMode.DISABLE })
  const ops = OPS as unknown as Record<string, number>
  const names = new Set<string>()
  for (let i = 0; i < list.fnArray.length; i++) {
    if (list.fnArray[i] === ops.setFont) names.add((list.argsArray[i] as unknown[])[0] as string)
  }
  const fonts = new Map<string, GlyphFont>()
  await Promise.all(
    [...names].map(
      (name) =>
        new Promise<void>((resolve) => {
          setTimeout(resolve, FONT_WAIT_MS)
          try {
            page.commonObjs.get(name, (font: GlyphFont) => {
              fonts.set(name, font)
              resolve()
            })
          } catch {
            resolve()
          }
        }),
    ),
  )
  return glyphsFromOperators(list.fnArray, list.argsArray, ops, (name) => fonts.get(name))
}

const cache = new WeakMap<PDFPageProxy, Promise<CharBoxes>>()

/**
 * The character boxes of a page's text items (`items`, from its cached text
 * content), worked out once per page: the text layer is rebuilt at every
 * zoom, its page stays the same. Failed attempts are retried next time.
 */
export function pageCharBoxes(page: PDFPageProxy, items: readonly GlyphTextItem[]): Promise<CharBoxes> {
  let p = cache.get(page)
  if (!p) {
    p = pageGlyphs(page).then((glyphs) => charBoxes(items, glyphs))
    cache.set(page, p)
    p.catch(() => cache.delete(page))
  }
  return p
}
