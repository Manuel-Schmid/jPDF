import { describe, expect, it, vi } from 'vitest'
import { createErasePages } from '../../../src/tools/eraser/pages'
import { createEraserHandler, type EraserMode } from '../../../src/tools/eraser'
import { annotationKinds } from '../../../src/core/registry/annotationKinds'
import { inkKind } from '../../../src/annotations/ink'
import type { PageFrame, PagePointerEvent, ToolContext } from '../../../src/core/registry/tools'
import type { Command } from '../../../src/core/session/history.svelte'
import type { Annotation, InkAnnotation, Point } from '../../../src/core/session/model'

annotationKinds.register(inkKind)

/** A 100 × 200 pt page at scale 1, PDF y up. */
const vp = {
  scale: 1,
  viewBox: [0, 0, 100, 200],
  convertToViewportPoint: (x: number, y: number) => [x, 200 - y],
  convertToPdfPoint: (x: number, y: number) => [x, 200 - y],
} as never

/** Pages stacked with a 10 px gap: page n's top-left corner is at client y = 210 n (with the home page at 0). */
const frames = (count: number, shift = 0) =>
  vi.fn((page: number): PageFrame | null => (page < count ? { vp, origin: [0, 210 * page + shift] } : null))

describe('createErasePages', () => {
  it('stays on the home page, looking up no other page, while the circle is inside it', () => {
    const frameOf = frames(3)
    const pages = createErasePages(0, vp, frameOf)
    expect(pages.under([50, 100], 6, [0, 0])).toEqual([{ page: 0, p: [50, 100], radius: 6, scale: 1 }])
    expect(frameOf).not.toHaveBeenCalled()
  })

  it('erases on both pages when the circle straddles the gap', () => {
    const pages = createErasePages(0, vp, frames(3))
    // 5 px below the home page: 5 px above page 1 (y = 205 in its PDF space).
    const spots = pages.under([50, -5], 6, [0, 0])
    expect(spots.map((s) => s.page)).toEqual([0, 1])
    expect(spots[1].p).toEqual([50, 205])
  })

  it('erases nowhere in the middle of a wide gap', () => {
    const pages = createErasePages(0, vp, frames(1))
    expect(pages.under([50, -50], 6, [0, 0])).toEqual([])
  })

  it('follows the pointer from page to page, mapped through the frames', () => {
    const pages = createErasePages(0, vp, frames(3))
    expect(pages.under([50, -20], 6, [0, 0])).toEqual([{ page: 1, p: [50, 190], radius: 6, scale: 1 }])
    // Two pages down: page 2 is looked at once the pointer is on page 1.
    expect(pages.under([50, -230], 6, [0, 0])).toEqual([{ page: 2, p: [50, 190], radius: 6, scale: 1 }])
    // And back up again.
    expect(pages.under([50, 100], 6, [0, 0]).map((s) => s.page)).toEqual([0])
  })

  it('keeps the mapping while scrolling (frames are cached relative to the home page)', () => {
    const pages = createErasePages(0, vp, frames(2))
    pages.under([50, -20], 6, [0, 0])
    // Scrolled by 300 px: the home page's origin moved, the frames are not looked up again.
    expect(pages.under([50, -20], 6, [0, -300])).toEqual([{ page: 1, p: [50, 190], radius: 6, scale: 1 }])
  })

  it('works from a later home page onto the one above', () => {
    // Home is page 1 at client y 0; page 0 is above it.
    const pages = createErasePages(1, vp, (page) => (page <= 1 ? { vp, origin: [0, 210 * (page - 1)] } : null))
    // 20 px above the home page: 10 px above page 0's bottom edge.
    expect(pages.under([50, 220], 6, [0, 0])).toEqual([{ page: 0, p: [50, 10], radius: 6, scale: 1 }])
  })
})

const ink = (id: string, page: number, y: number): InkAnnotation => ({
  id, kind: 'ink', page, sourceRef: null, modifiedAt: 'old', author: '',
  strokes: [Array.from({ length: 11 }, (_, i) => [i * 10, y] as Point)],
  color: [0, 0, 0], width: 1, opacity: 1, blend: 'normal', role: 'pen',
})

function setup(annos: Annotation[], mode: EraserMode) {
  let store = annos.slice()
  const executed: Command[] = []
  let hidden: string[] = []
  const ctx = {
    session: { store: { byPage: (p: number) => store.filter((a) => a.page === p) } },
    execute: (c: Command) => executed.push(c),
    hidden: { get ids() { return new Set(hidden) }, set: (ids: Iterable<string>) => { hidden = [...ids] } },
    pagePreviews: { set: () => {} },
    pages: { frame: frames(2) },
  } as unknown as ToolContext
  // Events stay on the home page (pointer capture), in its coordinates; its origin is at client (0, 0).
  const ev = (x: number, y: number): PagePointerEvent => ({
    page: 0, pdf: [x, y], screen: [x, 200 - y], vp,
    native: { clientX: x, clientY: 200 - y } as PointerEvent, toPdf: (a, b) => [a, 200 - b],
  })
  const s = {
    byPage: (p: number) => store.filter((a) => a.page === p),
    get: (id: string) => store.find((a) => a.id === id),
    remove: (id: string) => { store = store.filter((a) => a.id !== id) },
    add: (a: Annotation, i?: number) => { store.splice(i ?? store.length, 0, a) },
    update: (id: string, a: Annotation) => { store = store.map((x) => (x.id === id ? a : x)) },
  }
  return {
    handler: createEraserHandler(ctx, 'all', () => ({ mode, diameter: 12 })),
    executed, ev, s, hidden: () => hidden, store: () => store,
  }
}

describe('eraser across pages', () => {
  it('erases whole strokes on both pages in one drag, as one undo step', () => {
    const a = ink('a', 0, 20)
    const b = ink('b', 1, 180) // 20 pt below page 1's top edge
    const t = setup([a, b], 'stroke')
    t.handler.onPointerDown!(t.ev(50, 30))
    t.handler.onPointerMove!(t.ev(50, -40)) // down across the gap, 30 pt into page 1
    expect(t.hidden()).toEqual(['a', 'b'])
    t.handler.onPointerUp!(t.ev(50, -40))
    expect(t.executed).toHaveLength(1)
    t.executed[0].do(t.s as never)
    expect(t.store()).toEqual([])
    t.executed[0].undo(t.s as never)
    expect(t.store()).toHaveLength(2)
    expect(t.store()).toEqual(expect.arrayContaining([a, b]))
  })

  it('cuts strokes on both pages with the partial eraser', () => {
    const t = setup([ink('a', 0, 20), ink('b', 1, 180)], 'partial')
    t.handler.onPointerDown!(t.ev(50, 30))
    t.handler.onPointerMove!(t.ev(50, -40))
    t.handler.onPointerUp!(t.ev(50, -40))
    expect(t.executed).toHaveLength(1)
    t.executed[0].do(t.s as never)
    // Each stroke was cut in two: the left part keeps its id, the right one is new, on the same page.
    expect(t.store().map((x) => x.page).sort()).toEqual([0, 0, 1, 1])
    expect(t.store().filter((x) => x.id === 'a' || x.id === 'b')).toHaveLength(2)
  })

  it('erases on the next page when only the circle reaches over the gap', () => {
    const b = ink('b', 1, 198) // 2 pt below page 1's top edge
    const t = setup([b], 'stroke')
    // The pointer stays on the home page, 1 pt above its bottom edge: 13 px from the stroke, the circle (6) misses.
    t.handler.onPointerDown!(t.ev(50, 1))
    t.handler.onPointerUp!(t.ev(50, 1))
    expect(t.executed).toHaveLength(0)
    // 5 pt below the bottom edge: 7 px from the stroke, still outside the circle…
    t.handler.onPointerDown!(t.ev(50, -5))
    t.handler.onPointerUp!(t.ev(50, -5))
    expect(t.executed).toHaveLength(0)
    // …and 7 pt below: 5 px from it, inside.
    t.handler.onPointerDown!(t.ev(50, -7))
    t.handler.onPointerUp!(t.ev(50, -7))
    expect(t.executed).toHaveLength(1)
  })
})
