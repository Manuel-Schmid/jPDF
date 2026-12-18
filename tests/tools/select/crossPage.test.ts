import { describe, expect, it } from 'vitest'
import type { PageViewport } from 'pdfjs-dist'
import '../../../src/annotations'
import { dragAcrossPages, type CrossPageDrag, type PageFrame } from '../../../src/tools/select/crossPage'
import { annotationKinds } from '../../../src/core/registry/annotationKinds'
import type { Annotation, FreeTextAnnotation, ImageAnnotation, InkAnnotation, Point, Rect } from '../../../src/core/session/model'

/** A w x 100 pt page at scale 2: screen = (2x, 2(100 - y)). */
function vpOf(w: number): PageViewport {
  return {
    scale: 2,
    rotation: 0,
    width: w * 2,
    height: 200,
    convertToViewportPoint: (x: number, y: number) => [x * 2, (100 - y) * 2],
    convertToPdfPoint: (x: number, y: number) => [x / 2, 100 - y / 2],
  } as unknown as PageViewport
}

// Three pages stacked 16px apart: screen 400 x 200 each.
const frames: PageFrame[] = [
  { vp: vpOf(200), origin: [0, 0] },
  { vp: vpOf(200), origin: [0, 216] },
  { vp: vpOf(200), origin: [0, 432] },
]
const frameOf = (fs: (PageFrame | null)[]) => (p: number) => fs[p] ?? null

function image(rect: Rect, page = 0): ImageAnnotation {
  return {
    id: 'img', kind: 'image', page, rect, image: { width: 1, height: 1, png: '' },
    sourceRef: null, modifiedAt: '2026-01-01T00:00:00Z', author: 'A',
  }
}

const rectOf = (a: Annotation) => (a as ImageAnnotation).rect

/** Drags `a` from client point `from` to `to` (the anchor is page-local). */
function drag(a: Annotation, from: Point, to: Point, fs: (PageFrame | null)[] = frames) {
  const o = fs[a.page]!.origin
  return dragAcrossPages({ base: a, anchor: [from[0] - o[0], from[1] - o[1]] }, to, frameOf(fs))
}

describe('dragAcrossPages', () => {
  it('moves within the page and cuts off the overflow', () => {
    // Screen 140..180 on page 0; 30px down overflows by 10px.
    const r = drag(image([20, 10, 40, 30]), [60, 160], [60, 190])
    expect(r.annotation.page).toBe(0)
    expect(rectOf(r.annotation)).toEqual([20, -5, 40, 15])
  })

  it('exactly half out does not snap', () => {
    const r = drag(image([20, 10, 40, 30]), [60, 160], [60, 200])
    expect(r.annotation.page).toBe(0)
    expect(rectOf(r.annotation)).toEqual([20, -10, 40, 10])
  })

  it('snaps to the top of the next page once more than half is out', () => {
    const r = drag(image([20, 10, 40, 30]), [60, 160], [60, 201])
    expect(r.annotation.page).toBe(1)
    expect(rectOf(r.annotation)).toEqual([20, 80, 40, 100])
    // Page-local on page 1.
    expect(r.drag.anchor).toEqual([60, -15])
    expect(r.drag.base).toEqual(r.annotation)
  })

  it('follows the pointer after the snap', () => {
    const first = drag(image([20, 10, 40, 30]), [60, 160], [60, 201])
    const r = dragAcrossPages(first.drag, [60, 211], frameOf(frames))
    expect(r.annotation.page).toBe(1)
    expect(rectOf(r.annotation)).toEqual([20, 75, 40, 95])
  })

  it('snaps up to the bottom of the previous page', () => {
    // Screen 20..60 on page 1; 41px up overflows the top by 21px.
    const r = drag(image([20, 70, 40, 90], 1), [60, 256], [60, 215])
    expect(r.annotation.page).toBe(0)
    expect(rectOf(r.annotation)).toEqual([20, 0, 40, 20])
  })

  it('chains across pages', () => {
    // Natural client top 440 lies 8px into page 2.
    const r = drag(image([20, 10, 40, 30]), [60, 160], [60, 460])
    expect(r.annotation.page).toBe(2)
    expect(rectOf(r.annotation)).toEqual([20, 76, 40, 96])
  })

  it('missing neighbour clamps at half', () => {
    const r = drag(image([20, 10, 40, 30]), [60, 160], [60, -40])
    expect(r.annotation.page).toBe(0)
    expect(rectOf(r.annotation)).toEqual([20, 90, 40, 110])
    // A lookup that answers for page -1 is never asked.
    const any = dragAcrossPages({ base: image([20, 10, 40, 30]), anchor: [60, 160] }, [60, -40], (p) => frames[Math.max(p, 0)])
    expect(any.annotation.page).toBe(0)
    const unmounted = drag(image([20, 10, 40, 30]), [60, 160], [60, 300], [frames[0], null])
    expect(unmounted.annotation.page).toBe(0)
    expect(rectOf(unmounted.annotation)).toEqual([20, -10, 40, 10])
  })

  it('keeps horizontal moves on the page', () => {
    const r = drag(image([20, 10, 40, 30]), [60, 160], [600, 160])
    expect(rectOf(r.annotation)).toEqual([180, 10, 200, 30])
  })

  it('clamps x onto a narrower page', () => {
    const narrow = [frames[0], { vp: vpOf(100), origin: [100, 216] as Point }]
    const r = drag(image([180, 10, 200, 30]), [380, 160], [380, 201], narrow)
    expect(r.annotation.page).toBe(1)
    expect(rectOf(r.annotation)).toEqual([80, 80, 100, 100])
  })

  it('does not ping-pong', () => {
    // 60pt tall (120px) on 100pt pages.
    const first = drag(image([20, 0, 40, 60]), [60, 120], [60, 181])
    expect(first.annotation.page).toBe(1)
    const again = dragAcrossPages(first.drag, [60, 181], frameOf(frames))
    expect(again.annotation.page).toBe(1)
    expect(rectOf(again.annotation)).toEqual(rectOf(first.annotation))
  })

  it('keeps following the pointer while the pages scroll under it', () => {
    const first = drag(image([20, 10, 40, 30]), [60, 160], [60, 170])
    // The view scrolls 10px down: every page moves up, the pointer stays.
    const scrolled = frames.map((f) => ({ ...f, origin: [f.origin[0], f.origin[1] - 10] as Point }))
    const r = dragAcrossPages(first.drag, [60, 170], frameOf(scrolled))
    expect(rectOf(r.annotation)).toEqual([20, 0, 40, 20])
    const snapped = drag(image([20, 10, 40, 30]), [60, 160], [60, 201])
    const after = dragAcrossPages(snapped.drag, [60, 201], frameOf(scrolled))
    expect(after.annotation.page).toBe(1)
    expect(rectOf(after.annotation)).toEqual([20, 75, 40, 95])
  })

  it('returns the drag unchanged when its page is not mounted', () => {
    const d: CrossPageDrag = { base: image([20, 10, 40, 30], 5), anchor: [0, 0] }
    const r = dragAcrossPages(d, [10, 10], frameOf(frames))
    expect(r.annotation).toBe(d.base)
    expect(r.drag).toBe(d)
  })
})

/**
 * A viewport as pdf.js builds it (PageViewport's transform) for a w x h pt
 * page with `/Rotate` `rotation`, at scale 2.
 */
function rotatedVp(w: number, h: number, rotation: 0 | 90 | 180 | 270): PageViewport {
  const s = 2
  const [A, B, C, D] = { 0: [1, 0, 0, -1], 90: [0, 1, 1, 0], 180: [-1, 0, 0, 1], 270: [0, -1, -1, 0] }[rotation]
  const cx = w / 2
  const cy = h / 2
  const quarter = A === 0
  const ox = (quarter ? cy : cx) * s
  const oy = (quarter ? cx : cy) * s
  const t = [A * s, B * s, C * s, D * s, ox - A * s * cx - C * s * cy, oy - B * s * cx - D * s * cy]
  const det = t[0] * t[3] - t[1] * t[2]
  return {
    scale: s,
    rotation,
    width: (quarter ? h : w) * s,
    height: (quarter ? w : h) * s,
    convertToViewportPoint: (x: number, y: number) => [t[0] * x + t[2] * y + t[4], t[1] * x + t[3] * y + t[5]],
    convertToPdfPoint: (x: number, y: number) => [
      (t[3] * (x - t[4]) - t[2] * (y - t[5])) / det,
      (-t[1] * (x - t[4]) + t[0] * (y - t[5])) / det,
    ],
  } as unknown as PageViewport
}

describe('dragAcrossPages onto a page of another rotation', () => {
  // A 200 x 100 pt page, then the same page turned right: screen 400 x 200, then 200 x 400.
  const turnedFrames: PageFrame[] = [
    { vp: rotatedVp(200, 100, 0), origin: [0, 0] },
    { vp: rotatedVp(200, 100, 90), origin: [0, 216] },
  ]
  /** The annotation's points on screen (page-local), for ink. */
  const screenStrokes = (a: Annotation, vp: PageViewport) =>
    (a as InkAnnotation).strokes.map((st) => st.map(([x, y]) => vp.convertToViewportPoint(x, y)))
  /** The direction (unit steps, screen) of each segment of each stroke. */
  const directions = (a: Annotation, vp: PageViewport) =>
    screenStrokes(a, vp).flatMap((st) =>
      st.slice(1).map((p, i) => [Math.sign(Math.round(p[0] - st[i][0])), Math.sign(Math.round(p[1] - st[i][1]))]),
    )
  const sizeOf = (r: Rect) => [r[2] - r[0], r[3] - r[1]]
  const screenSize = (a: Annotation, vp: PageViewport) => {
    const r = annotationKinds.get(a.kind).bounds(a)
    const [x1, y1] = vp.convertToViewportPoint(r[0], r[1])
    const [x2, y2] = vp.convertToViewportPoint(r[2], r[3])
    return [Math.abs(x2 - x1), Math.abs(y2 - y1)].map((v) => Math.round(v * 1000) / 1000)
  }

  // A "Γ": right along the top, then down at the right end.
  const gamma: InkAnnotation = {
    id: 'ink', kind: 'ink', page: 0, sourceRef: null, modifiedAt: '2026-01-01T00:00:00Z', author: 'A',
    strokes: [[[10, 80], [50, 80], [50, 60]]], color: [0, 0, 0], width: 2, opacity: 1, blend: 'normal', role: 'pen',
  }

  it('an ink stroke keeps its look on the turned page, and its wide box', () => {
    const before = directions(gamma, turnedFrames[0].vp)
    expect(before).toEqual([[1, 0], [0, 1]])
    // Screen box 120..200 x 40..80 on page 0: dragging 140px down puts it more than half past the bottom.
    const r = drag(gamma, [60, 60], [60, 240], turnedFrames)
    expect(r.annotation.page).toBe(1)
    expect(directions(r.annotation, turnedFrames[1].vp)).toEqual(before)
    expect(screenSize(r.annotation, turnedFrames[1].vp)).toEqual(screenSize(gamma, turnedFrames[0].vp))
    // The re-based drag holds the turned stroke: moving on within page 1 keeps it.
    const on = dragAcrossPages(r.drag, [70, 260], frameOf(turnedFrames))
    expect(directions(on.annotation, turnedFrames[1].vp)).toEqual(before)
  })

  it('dragged back onto the unturned page, the stroke has its original shape again', () => {
    const there = drag(gamma, [60, 60], [60, 240], turnedFrames).annotation
    const back = drag(there, [20, 216 + 5], [20, 0], turnedFrames).annotation
    expect(back.page).toBe(0)
    const shape = (a: Annotation) => {
      const st = (a as InkAnnotation).strokes[0]
      return st.map(([x, y]) => [x - st[0][0], y - st[0][1]])
    }
    shape(back).forEach((p, i) => p.forEach((v, j) => expect(v).toBeCloseTo(shape(gamma)[i][j])))
  })

  it('a text box stays upright with the same screen size and lines', () => {
    const box: FreeTextAnnotation = {
      id: 'tb', kind: 'freetext', page: 0, sourceRef: null, modifiedAt: '2026-01-01T00:00:00Z', author: 'A',
      rect: [10, 60, 70, 80], text: 'Hello there', lines: ['Hello there'], fontSize: 12,
      textColor: [0, 0, 0], background: null, align: 'left',
    }
    const r = drag(box, [60, 60], [60, 240], turnedFrames)
    const a = r.annotation as FreeTextAnnotation
    expect(a.page).toBe(1)
    expect(screenSize(a, turnedFrames[1].vp)).toEqual([120, 40])
    // Width and height swap in PDF space; the text and its own turn stay.
    expect(sizeOf(a.rect)).toEqual([20, 60])
    expect(a.lines).toEqual(box.lines)
    expect(a.rotation).toBeUndefined()
  })

  it('between pages of the same rotation nothing is turned', () => {
    const same: PageFrame[] = [turnedFrames[1], { vp: rotatedVp(200, 100, 90), origin: [0, 632] }]
    const ink = { ...gamma, page: 0 }
    const before = directions(ink, same[0].vp)
    const r = drag(ink, [100, 300], [100, 700], same)
    expect(r.annotation.page).toBe(1)
    expect(directions(r.annotation, same[1].vp)).toEqual(before)
    // Only moved: every point by the same shift.
    const st = (r.annotation as InkAnnotation).strokes[0]
    const [dx, dy] = [st[0][0] - 10, st[0][1] - 80]
    expect(st).toEqual(gamma.strokes[0].map(([x, y]) => [x + dx, y + dy]))
  })
})
