import { describe, expect, it } from 'vitest'
import type { PageViewport } from 'pdfjs-dist'
import '../../../src/annotations'
import { groupResize, resizeGroup, resizedFrame } from '../../../src/tools/lasso/resize'
import { groupBounds } from '../../../src/tools/lasso/geometry'
import { groupHandles } from '../../../src/tools/select/handles'
import type {
  Annotation, FreeTextAnnotation, HighlightAnnotation, ImageAnnotation, InkAnnotation, LineAnnotation, Rect, ShapeAnnotation,
} from '../../../src/core/session/model'

const base = { page: 0, sourceRef: null, modifiedAt: 't', author: 'A' }

function shape(id: string, rect: Rect, extra: Partial<ShapeAnnotation> = {}): ShapeAnnotation {
  return { ...base, id, kind: 'shape', shape: 'rect', rect, border: null, fill: { color: [0, 1, 0], opacity: 1 }, ...extra }
}
function text(id: string, rect: Rect, words = 'hi', extra: Partial<FreeTextAnnotation> = {}): FreeTextAnnotation {
  return {
    ...base, id, kind: 'freetext', rect, text: words, lines: [words], fontSize: 10, textColor: [0, 0, 0], background: null, align: 'left', ...extra,
  }
}
const ink = (id: string, points: [number, number][], width = 2): InkAnnotation => ({
  ...base, id, kind: 'ink', strokes: [points], color: [0, 0, 0], width, opacity: 1, blend: 'normal', role: 'pen',
})
const image = (id: string, rect: Rect): ImageAnnotation => ({ ...base, id, kind: 'image', rect, image: { width: 4, height: 2, png: 'AA==' } })
const mark = (id: string, hostId?: string): HighlightAnnotation => ({
  ...base, id, kind: 'highlight', quads: [[22, 28, 40, 28, 22, 22, 40, 22]], color: [1, 1, 0], opacity: 0.4, ...(hostId ? { hostId } : {}),
})

const close = (p: readonly number[], q: readonly number[]) => {
  expect(p).toHaveLength(q.length)
  p.forEach((v, i) => expect(v).toBeCloseTo(q[i], 6))
}
const rectOf = (a: Annotation) => (a as ShapeAnnotation).rect
const resize = (list: Annotation[], from: Rect, to: Rect, rotation = 0) => resizeGroup(list, from, to, rotation, 'now')

describe('groupHandles', () => {
  it('offers every handle for a group, a text box alone only its width, none with text markup', () => {
    expect(groupHandles([shape('a', [0, 0, 1, 1]), text('t', [0, 0, 40, 20])])).toHaveLength(8)
    expect(groupHandles([text('t', [0, 0, 40, 20])])).toEqual(['e', 'w'])
    expect(groupHandles([shape('a', [0, 0, 1, 1]), mark('m')])).toEqual([])
    expect(groupHandles([])).toEqual([])
  })
})

describe('resizeGroup', () => {
  it('scales sizes and gaps of shapes, images, ink and lines together', () => {
    const line: LineAnnotation = { ...base, id: 'l', kind: 'line', points: [[10, 10], [30, 20]], arrow: false, border: { color: [0, 0, 0], width: 2, opacity: 1 } }
    const r = resize([shape('a', [10, 10, 20, 20]), image('i', [30, 10, 50, 20]), ink('k', [[20, 20], [50, 30]]), line], [10, 10, 50, 30], [10, 10, 90, 50])
    close(rectOf(r[0]), [10, 10, 30, 30])
    close(rectOf(r[1]), [50, 10, 90, 30])
    expect((r[2] as InkAnnotation).strokes).toEqual([[[30, 30], [90, 50]]])
    expect((r[2] as InkAnnotation).width).toBe(2)
    expect((r[3] as LineAnnotation).points).toEqual([[10, 10], [50, 30]])
    expect(r.every((a) => a.modifiedAt === 'now')).toBe(true)
  })

  it('swaps the sides of a shape turned a quarter, keeping its turn', () => {
    // 20 x 10, turned: covers [15, 5, 25, 25].
    const r = resize([shape('a', [10, 10, 30, 20], { rotation: 90 }), shape('b', [35, 5, 45, 25])], [15, 5, 45, 25], [15, 5, 75, 25])
    expect((r[0] as ShapeAnnotation).rotation).toBe(90)
    close(groupBounds([r[0]])!, [15, 5, 35, 25])
    close(rectOf(r[1]), [55, 5, 75, 25])
  })

  it('scales an obliquely turned shape exactly when the aspect ratio is kept', () => {
    const a = shape('a', [10, 10, 30, 20], { rotation: 30 })
    const from = groupBounds([a])!
    const to: Rect = [from[0], from[1], from[0] + 2 * (from[2] - from[0]), from[1] + 2 * (from[3] - from[1])]
    const [r] = resize([a], from, to)
    close([rectOf(r)[2] - rectOf(r)[0], rectOf(r)[3] - rectOf(r)[1]], [40, 20])
    close(groupBounds([r])!, to)
  })

  it('a text box keeps its font size, widens and re-wraps', () => {
    const t = text('t', [10, 10, 70, 40], 'the quick brown fox')
    const r = resize([t, shape('s', [80, 10, 100, 40])], [10, 10, 100, 40], [10, 10, 190, 40])[0] as FreeTextAnnotation
    expect(r.fontSize).toBe(10)
    expect(r.rect[2] - r.rect[0]).toBeCloseTo(120)
    expect(r.rect[3]).toBeCloseTo(40)
    expect(r.lines).toEqual(['the quick brown fox'])
  })

  it('a vertical resize only moves text boxes, which stay within the group', () => {
    const list = [text('top', [10, 80, 50, 100]), text('low', [10, 10, 50, 30])]
    const [top, low] = resize(list, [10, 10, 50, 100], [10, 10, 50, 60]) as FreeTextAnnotation[]
    close(top.rect, [10, 40, 50, 60])
    close(low.rect, [10, 10, 50, 30])
    expect(top.lines).toEqual(['hi'])
  })

  it('reads the width of a text box along the screen on a turned page', () => {
    // Page /Rotate 90: the box's width runs along PDF y.
    const r = resize([text('t', [10, 10, 30, 70]), shape('s', [10, 80, 30, 100])], [10, 10, 30, 100], [10, 10, 30, 190], 90)[0]
    expect(rectOf(r)[3] - rectOf(r)[1]).toBeCloseTo(120)
  })

  it('moves the markup of a box that only moved, unlinks that of a re-wrapped one', () => {
    const list = [text('x', [20, 20, 60, 40]), shape('s', [20, 60, 60, 80]), mark('m', 'x')]
    const down = resize(list, [20, 20, 60, 80], [20, 0, 60, 80])[2] as HighlightAnnotation
    expect(down.hostId).toBe('x')
    close(down.quads[0], [22, 8, 40, 8, 22, 2, 40, 2])
    const wide = resize(list, [20, 20, 60, 80], [20, 20, 100, 80])[2] as HighlightAnnotation
    expect(wide).not.toHaveProperty('hostId')
    expect(wide.quads).toEqual(mark('m').quads)
  })

  it('leaves an axis without extent alone (a level line)', () => {
    const [r] = resize([ink('k', [[10, 20], [30, 20]])], [10, 20, 30, 20], [10, 5, 50, 20])
    expect((r as InkAnnotation).strokes).toEqual([[[10, 20], [50, 20]]])
  })
})

describe('resizedFrame', () => {
  // Page 200 x 100 pt at scale 2.
  const vp = {
    scale: 2, rotation: 0, width: 400, height: 200,
    convertToViewportPoint: (x: number, y: number) => [x * 2, (100 - y) * 2],
    convertToPdfPoint: (x: number, y: number) => [x / 2, 100 - y / 2],
  } as unknown as PageViewport

  it('moves the dragged edges only', () => {
    const g = groupResize([shape('a', [20, 20, 30, 30]), shape('b', [50, 20, 60, 30])], vp)
    close(g.from, [20, 20, 60, 30])
    close(resizedFrame(g, 'se', [120, 160], [140, 180], false, vp), [20, 10, 70, 30])
  })

  it('keeps the aspect ratio with Shift, and for any corner when an image is in the group', () => {
    const shapes = groupResize([shape('a', [20, 60, 30, 70]), shape('b', [50, 60, 60, 70])], vp)
    close(resizedFrame(shapes, 'se', [120, 80], [200, 80], true, vp), [20, 50, 100, 70])
    const mixed = groupResize([shape('a', [20, 60, 30, 70]), image('b', [50, 60, 60, 70])], vp)
    close(resizedFrame(mixed, 'se', [120, 80], [200, 80], false, vp), [20, 50, 100, 70])
    // An edge stretches.
    close(resizedFrame(mixed, 'e', [120, 70], [200, 70], true, vp), [20, 60, 100, 70])
  })

  it('never flips the group, and stops where its text boxes no longer fit', () => {
    const shapes = groupResize([shape('a', [20, 20, 30, 30]), shape('b', [50, 20, 60, 30])], vp)
    const s = resizedFrame(shapes, 'e', [120, 150], [0, 150], false, vp)
    close(s, [20, 20, 24, 30])
    const boxes = groupResize([text('t', [20, 20, 60, 40]), shape('b', [20, 50, 60, 80])], vp)
    const v = resizedFrame(boxes, 's', [80, 160], [80, 0], false, vp)
    expect(v[3] - v[1]).toBeCloseTo(20)
  })
})
