import { describe, expect, it } from 'vitest'
import { createEraserHandler, eraserSettingsOf, eraserTool, type EraserMode } from '../../../src/tools/eraser'
import { annotationKinds } from '../../../src/core/registry/annotationKinds'
import { inkKind } from '../../../src/annotations/ink'
import type { PagePointerEvent, ToolContext } from '../../../src/core/registry/tools'
import type { Command } from '../../../src/core/session/history.svelte'
import type { Annotation, InkAnnotation, Point } from '../../../src/core/session/model'
import type { ToolInstance } from '../../../src/core/settings/settings.svelte'

annotationKinds.register(inkKind)
// shape = hit anywhere with x >= 200.
annotationKinds.register({ kind: 'shape', hitTest: (_a: Annotation, p: Point) => p[0] >= 200 } as never)

const ink = (id: string, strokes: Point[][], extra: Partial<InkAnnotation> = {}): InkAnnotation => ({
  id, kind: 'ink', page: 0, sourceRef: null, modifiedAt: 'old', author: '',
  strokes, color: [0, 0, 0], width: 1, opacity: 1, blend: 'normal', role: 'pen', ...extra,
})

/** A horizontal stroke at height y from x=0 to 100, a point every 10 pt. */
const row = (y: number): Point[] => Array.from({ length: 11 }, (_, i) => [i * 10, y] as Point)

function setup(annos: Annotation[], mode: EraserMode = 'partial', diameter = 12) {
  let store = annos.slice()
  const executed: Command[] = []
  let hidden: string[] = []
  let previews: readonly Annotation[] = []
  const ctx = {
    session: { store: { byPage: (p: number) => store.filter((a) => a.page === p) } },
    execute: (c: Command) => executed.push(c),
    hidden: { get ids() { return new Set(hidden) }, set: (ids: Iterable<string>) => { hidden = [...ids] } },
    pagePreviews: { set: (l: readonly Annotation[]) => { previews = l } },
  } as unknown as ToolContext
  // Scale 1: the eraser radius is 6 pt by default.
  const ev = (x: number, y: number, scale = 1): PagePointerEvent => ({
    page: 0, pdf: [x, y], screen: [0, 0], vp: { scale } as never, native: {} as PointerEvent, toPdf: (a, b) => [a, b],
  })
  // A store the commands run against, mirroring the list.
  const s = {
    byPage: (p: number) => store.filter((a) => a.page === p),
    get: (id: string) => store.find((a) => a.id === id),
    remove: (id: string) => { store = store.filter((a) => a.id !== id) },
    add: (a: Annotation, i?: number) => { store.splice(i ?? store.length, 0, a) },
    update: (id: string, a: Annotation) => { store = store.map((x) => (x.id === id ? a : x)) },
  }
  return {
    handler: createEraserHandler(ctx, 'all', () => ({ mode, diameter })),
    executed, ev, s,
    hidden: () => hidden, previews: () => previews, store: () => store,
  }
}

describe('partial eraser', () => {
  it('previews the cut without touching the store, then splits the stroke in one step on up', () => {
    const a = ink('a', [row(10)])
    const t = setup([a])
    t.handler.onPointerDown!(t.ev(50, 30))
    t.handler.onPointerMove!(t.ev(50, 10)) // straight down onto the stroke
    expect(t.hidden()).toEqual(['a'])
    expect(t.previews()).toHaveLength(1)
    expect((t.previews()[0] as InkAnnotation).strokes).toHaveLength(2)
    expect(t.store()[0]).toBe(a)
    expect(t.executed).toHaveLength(0)

    t.handler.onPointerUp!(t.ev(50, 10))
    expect(t.hidden()).toEqual([])
    expect(t.previews()).toEqual([])
    expect(t.executed).toHaveLength(1)
    t.executed[0].do(t.s as never)
    const [left, right] = t.store() as InkAnnotation[]
    expect(left.id).toBe('a')
    // Cut 6 pt (eraser) + 0.5 pt (half the width) either side of x=50.
    expect(left.strokes[0].at(-1)![0]).toBeCloseTo(43.5)
    expect(right.strokes[0][0][0]).toBeCloseTo(56.5)
    expect(left.modifiedAt).not.toBe('old')
    t.executed[0].undo(t.s as never)
    expect(t.store()).toEqual([a])
    expect(t.store()[0]).toBe(a)
  })

  it('deletes a stroke erased completely, and still erases other kinds whole', () => {
    const dot = ink('d', [[[5, 5], [8, 5]]])
    const shape = { id: 's', kind: 'shape', page: 0 } as Annotation
    const t = setup([dot, shape])
    t.handler.onPointerDown!(t.ev(6, 5))
    t.handler.onPointerMove!(t.ev(250, 5))
    expect(t.hidden().sort()).toEqual(['d', 's'])
    expect(t.previews()).toEqual([])
    t.handler.onPointerUp!(t.ev(250, 5))
    t.executed[0].do(t.s as never)
    expect(t.store()).toEqual([])
    t.executed[0].undo(t.s as never)
    expect(t.store().map((a) => a.id)).toEqual(['d', 's'])
  })

  it('drops specks shorter than the eraser', () => {
    // Erasing at x=10 trims the left end: [0..3.5] is left, shorter than 6 pt.
    const t = setup([ink('a', [row(0)])])
    t.handler.onPointerDown!(t.ev(10, 0))
    t.handler.onPointerUp!(t.ev(10, 0))
    t.executed[0].do(t.s as never)
    const strokes = (t.store()[0] as InkAnnotation).strokes
    expect(strokes).toHaveLength(1)
    expect(strokes[0][0][0]).toBeCloseTo(16.5)
  })

  it('splits pressures with the strokes', () => {
    const t = setup([ink('a', [row(0)], { pressure: [row(0).map(() => 0.5)] })])
    t.handler.onPointerDown!(t.ev(50, 0))
    t.handler.onPointerUp!(t.ev(50, 0))
    t.executed[0].do(t.s as never)
    const parts = t.store() as InkAnnotation[]
    expect(parts).toHaveLength(2)
    for (const a of parts) expect(a.pressure!.map((p) => p.length)).toEqual(a.strokes.map((s) => s.length))
  })

  it('in whole-stroke mode erases the annotation whole', () => {
    const t = setup([ink('a', [row(10)])], 'stroke')
    t.handler.onPointerDown!(t.ev(50, 10))
    t.handler.onPointerUp!(t.ev(50, 10))
    t.executed[0].do(t.s as never)
    expect(t.store()).toEqual([])
  })

  it('misses leave no command', () => {
    const t = setup([ink('a', [row(10)])])
    t.handler.onPointerDown!(t.ev(50, 50))
    t.handler.onPointerUp!(t.ev(50, 50))
    expect(t.executed).toEqual([])
  })
})

describe('partial eraser: parts of a cut drawing', () => {
  /** Erases at each of `at` in one drag-free press per point, then applies it; the page's annotations after. */
  const erase = (annos: Annotation[], ...at: Point[]) => {
    const t = setup(annos)
    for (const [x, y] of at) {
      t.handler.onPointerDown!(t.ev(x, y))
      t.handler.onPointerUp!(t.ev(x, y))
      t.executed.at(-1)!.do(t.s as never)
    }
    return { ...t, page: t.store() as InkAnnotation[] }
  }

  it('become elements of their own, right above the original, saved as new ones', () => {
    const t = erase([ink('a', [row(10)], { sourceRef: '5 0' }), ink('top', [row(90)])], [50, 10])
    expect(t.page.map((a) => a.strokes.length)).toEqual([1, 1, 1])
    expect([t.page[0].id, t.page[2].id]).toEqual(['a', 'top'])
    expect(t.page[1].id).not.toBe('a')
    expect(t.page.map((a) => a.sourceRef)).toEqual(['5 0', null, null])
    // Undo and redo are one step and bring back the same elements.
    t.executed[0].undo(t.s as never)
    expect(t.store().map((a) => a.id)).toEqual(['a', 'top'])
    t.executed[0].do(t.s as never)
    expect(t.store().map((a) => a.id)).toEqual(t.page.map((a) => a.id))
  })

  it('stay one element while they touch (a loop cut open), so overlaps are not darkened', () => {
    const loop: Point[] = [[0, 0], [100, 0], [100, 100], [0, 100], [0, 0]]
    const t = erase([ink('a', [loop])], [50, 100])
    expect(t.page).toHaveLength(1)
    expect(t.page[0].strokes).toHaveLength(2)
  })

  it('leave the other strokes of the drawing together, also when one is only trimmed', () => {
    const word = ink('a', [row(10), row(50), row(90)])
    expect(erase([word], [0, 10]).page).toHaveLength(1)
    const t = erase([word], [50, 10])
    expect(t.page.map((a) => a.strokes.length)).toEqual([2, 1, 1])
  })

  it('separates marker strokes that were one mark only because they touched', () => {
    const corner = ink('a', [row(0), [[100, 0], [100, 100]]], { role: 'marker' })
    const t = erase([corner], [100, 0])
    expect(t.page.map((a) => a.strokes.length)).toEqual([1, 1])
  })
})

describe('partial eraser diameter', () => {
  /** Where a stroke along y=10 is cut by a click at x=50: the facing ends of the two pieces. */
  const gap = (diameter: number, scale = 1) => {
    const t = setup([ink('a', [row(10)])], 'partial', diameter)
    t.handler.onPointerDown!(t.ev(50, 10, scale))
    const [left, right] = (t.previews()[0] as InkAnnotation).strokes
    return [left.at(-1)![0], right[0][0]]
  }

  it('cuts exactly the circle (the round caps, half the stroke width, end at its edge)', () => {
    expect(gap(12)).toEqual([43.5, 56.5])
    expect(gap(30)).toEqual([34.5, 65.5])
  })

  it('is in screen pixels: zoomed in, it cuts less of the page', () => {
    expect(gap(30, 2)).toEqual([42, 58])
  })

  it('a large eraser leaves the short ends outside its circle', () => {
    const t = setup([ink('a', [row(10)])], 'partial', 30)
    t.handler.onPointerDown!(t.ev(25, 10)) // x = 0 to 9.5 is outside
    expect((t.previews()[0] as InkAnnotation).strokes).toHaveLength(2)
  })

  it('a fast drag leaves nothing between its positions that the circle passed over', () => {
    // Just inside the circle's edge; the drag is one 60 pt jump.
    const t = setup([ink('a', [row(24.5)])], 'partial', 30)
    t.handler.onPointerDown!(t.ev(20, 10))
    t.handler.onPointerMove!(t.ev(80, 10))
    expect((t.previews()[0] as InkAnnotation).strokes).toHaveLength(2)
  })

  it('does not change the reach of the whole-stroke eraser', () => {
    const t = setup([ink('a', [row(10)])], 'stroke', 30)
    t.handler.onPointerDown!(t.ev(50, 22))
    expect(t.hidden()).toEqual([])
  })
})

describe('eraser settings', () => {
  it('defaults to whole strokes', () => {
    expect(eraserTool.defaultSettings).toEqual({ mode: 'stroke', diameter: 12 })
  })

  it('are read from the toolbar eraser for the right-button and pen erasers', () => {
    const inst = (type: string, settings: unknown): ToolInstance => ({ instanceId: type, type, settings })
    expect(eraserSettingsOf([inst('pen', { mode: 'stroke' }), inst('eraser', { mode: 'partial', diameter: 20 })])).toEqual({ mode: 'partial', diameter: 20 })
    // Older saved settings.
    expect(eraserSettingsOf([inst('eraser', {})])).toEqual({ mode: 'stroke', diameter: 12 })
    expect(eraserSettingsOf([inst('eraser', { mode: 'partial' })])).toEqual({ mode: 'partial', diameter: 12 })
    expect(eraserSettingsOf([])).toEqual({ mode: 'stroke', diameter: 12 })
  })
})
