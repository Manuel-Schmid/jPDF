// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createMarkerHandler, markerTool, straightLine } from '../../../src/tools/marker'
import { createFreehandHandler } from '../../../src/tools/marker/freehand'
import type { PagePointerEvent, ToolContext } from '../../../src/core/registry/tools'
import type { Annotation, InkAnnotation, Point } from '../../../src/core/session/model'
import type { Command } from '../../../src/core/session/history.svelte'
import { AnnotationStore } from '../../../src/core/session/store.svelte'
import { settings as appSettings } from '../../../src/core/settings/settings.svelte'
import { DARK_OPACITY_FACTOR } from '../../../src/tools/marker/background'
import { fakeCanvas } from './fakeCanvas'

function ev(pdf: Point, native: Partial<PointerEvent> = {}): PagePointerEvent {
  return {
    page: 1,
    pdf,
    screen: [0, 0],
    vp: { scale: 1 } as never,
    native: native as PointerEvent,
    toPdf: (x, y) => [x / 10, y / 10],
  }
}

function setup(make: typeof createFreehandHandler = createFreehandHandler) {
  const executed: Command[] = []
  const previews: (Annotation | null)[] = []
  const added: Annotation[] = []
  const ctx = {
    execute: (c: Command) => executed.push(c),
    preview: { set: (a: Annotation | null) => previews.push(a) },
    session: { store: new AnnotationStore() },
  } as unknown as ToolContext
  const handler = make(ctx, () => ({ mode: 'freehand', color: [1, 0.9, 0], opacity: 0.4, width: 14, holdStraight: true }))
  const committed = () => {
    executed[0].do({ add: (a: Annotation) => added.push(a) } as never)
    return added as InkAnnotation[]
  }
  return { executed, previews, handler, committed }
}

describe('straightLine', () => {
  it('returns exactly two points', () => {
    expect(straightLine([1, 2], [30, 40])).toEqual([[1, 2], [30, 40]])
  })
})

describe('marker freehand handler', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  it('default settings match the toolbar default', () => {
    expect(markerTool.defaultSettings).toEqual({ mode: 'text', color: [1, 0.922, 0.231], opacity: 1, width: 12, holdStraight: true, smartMark: false })
  })

  describe('on a dark page', () => {
    const original = document.elementsFromPoint
    afterEach(() => {
      document.elementsFromPoint = original
      document.body.replaceChildren()
    })
    /** A page element under every point whose canvas is dark left of client x = `edge`. */
    function page(edge = Infinity) {
      const el = document.createElement('div')
      el.append(fakeCanvas((x) => (x / 2 < edge ? 20 : 255)).canvas)
      document.body.append(el)
      document.elementsFromPoint = () => [el]
    }
    const at = (x: number, y: number) => ({ clientX: x, clientY: y })

    it('previews and commits normal blend at reduced opacity from the first point', () => {
      page()
      const { previews, handler, committed } = setup()
      handler.onPointerDown!(ev([0, 0], at(50, 50)))
      vi.runAllTimers()
      const preview = previews.find((p) => p) as InkAnnotation
      expect(preview.blend).toBe('normal')
      expect(preview.opacity).toBeCloseTo(0.4 * DARK_OPACITY_FACTOR)
      handler.onPointerMove!(ev([5, 0], at(100, 50)))
      handler.onPointerUp!(ev([10, 0], at(150, 50)))
      const [ink] = committed()
      expect(ink.blend).toBe('normal')
      expect(ink.opacity).toBeCloseTo(0.4 * DARK_OPACITY_FACTOR)
    })

    it('a stroke from a dark into a light area stays one annotation, styled by its larger part', () => {
      // Mostly dark: see-through.
      page(250)
      let s = setup()
      s.handler.onPointerDown!(ev([0, 0], at(50, 50)))
      for (let x = 60; x <= 300; x += 20) s.handler.onPointerMove!(ev([x / 10, 0], at(x, 50)))
      s.handler.onPointerUp!(ev([30, 0], at(300, 50)))
      expect(s.executed).toHaveLength(1)
      expect(s.committed()).toHaveLength(1)
      expect(s.committed()[0].blend).toBe('normal')
      // Mostly light: the highlighter (leans towards light), even though it started dark.
      document.body.replaceChildren()
      page(120)
      s = setup()
      s.handler.onPointerDown!(ev([0, 0], at(50, 50)))
      for (let x = 60; x <= 300; x += 20) s.handler.onPointerMove!(ev([x / 10, 0], at(x, 50)))
      s.handler.onPointerUp!(ev([30, 0], at(300, 50)))
      expect(s.committed()).toHaveLength(1)
      expect(s.committed()[0]).toMatchObject({ blend: 'multiply', opacity: 0.4 })
    })

    it('a wide stroke along large bold text on light paper keeps multiply', () => {
      // Dark stems 10 client px wide every 25 (40% ink), light paper between.
      const el = document.createElement('div')
      el.append(fakeCanvas((x) => (x % 50 < 20 ? 30 : 230)).canvas)
      document.body.append(el)
      document.elementsFromPoint = () => [el]
      // Width 14 at zoom 3: a 42 px band, as wide as the heading's line.
      const zoomed = (pdf: Point, x: number) => ({ ...ev(pdf, at(x, 20)), vp: { scale: 3 } as never })
      const { handler, committed } = setup()
      // Every point on a stem centre (client x 105 + 25i).
      handler.onPointerDown!(zoomed([0, 0], 105))
      for (let x = 130; x <= 280; x += 25) handler.onPointerMove!(zoomed([x / 10, 0], x))
      handler.onPointerUp!(zoomed([30, 0], 305))
      expect(committed()[0]).toMatchObject({ blend: 'multiply', opacity: 0.4 })
    })

    it('See-through look: normal blend at reduced opacity on a white page, without reading the canvas', () => {
      const el = document.createElement('div')
      const { canvas, reads } = fakeCanvas(() => 255)
      el.append(canvas)
      document.body.append(el)
      document.elementsFromPoint = () => [el]
      appSettings.data.preferences.markerLook = 'seeThrough'
      try {
        const { previews, handler, committed } = setup()
        handler.onPointerDown!(ev([0, 0], at(50, 50)))
        vi.runAllTimers()
        expect(previews.find((p) => p)).toMatchObject({ blend: 'normal' })
        handler.onPointerMove!(ev([5, 0], at(100, 50)))
        handler.onPointerUp!(ev([10, 0], at(150, 50)))
        const [ink] = committed()
        expect(ink.blend).toBe('normal')
        expect(ink.opacity).toBeCloseTo(0.4 * DARK_OPACITY_FACTOR)
        expect(reads.count).toBe(0)
      } finally {
        appSettings.data.preferences.markerLook = 'highlighter'
      }
    })

    it('a white page keeps multiply at the set opacity', () => {
      page(-1)
      const { handler, committed } = setup()
      handler.onPointerDown!(ev([0, 0], at(50, 50)))
      handler.onPointerMove!(ev([5, 0], at(100, 50)))
      handler.onPointerUp!(ev([10, 0], at(150, 50)))
      expect(committed()[0]).toMatchObject({ blend: 'multiply', opacity: 0.4 })
    })
  })

  it('commits ink with role marker and blend multiply', () => {
    const { executed, handler, committed } = setup()
    handler.onPointerDown!(ev([0, 0]))
    handler.onPointerMove!(ev([5, 5]))
    handler.onPointerMove!(ev([10, 0]))
    handler.onPointerUp!(ev([10, 0]))
    expect(executed).toHaveLength(1)
    expect(committed()[0]).toMatchObject({
      kind: 'ink',
      role: 'marker',
      blend: 'multiply',
      color: [1, 0.9, 0],
      width: 14,
      opacity: 0.4,
      page: 1,
      sourceRef: null,
      author: appSettings.data.author,
    })
  })

  it('Shift during the drag yields a 2-point stroke and straight preview', () => {
    const { previews, handler, committed } = setup()
    handler.onPointerDown!(ev([0, 0]))
    handler.onPointerMove!(ev([5, 5]))
    handler.onPointerMove!(ev([8, 20], { shiftKey: true }))
    vi.advanceTimersByTime(50)
    expect((previews.at(-1) as InkAnnotation).strokes[0]).toEqual([[0, 0], [8, 20]])
    handler.onPointerMove!(ev([10, 3])) // shift released, still straight
    handler.onPointerUp!(ev([12, 4]))
    expect(committed()[0].strokes).toEqual([[[0, 0], [12, 4]]])
  })

  it('Shift only on pointer up also straightens', () => {
    const { handler, committed } = setup()
    handler.onPointerDown!(ev([0, 0]))
    handler.onPointerMove!(ev([5, 5]))
    handler.onPointerMove!(ev([6, 9]))
    handler.onPointerUp!(ev([10, 10], { shiftKey: true }))
    expect(committed()[0].strokes).toEqual([[[0, 0], [10, 10]]])
  })

  it('cancel and deactivate discard the stroke', () => {
    for (const end of ['onPointerCancel', 'onDeactivate'] as const) {
      const { executed, previews, handler } = setup(createMarkerHandler)
      handler.onPointerDown!(ev([0, 0]))
      handler.onPointerMove!(ev([5, 5]))
      handler[end]!(ev([9, 9]))
      vi.advanceTimersByTime(50)
      expect(executed).toHaveLength(0)
      expect(previews.at(-1)).toBeNull()
    }
  })

  it('marker handler in freehand mode draws freehand', () => {
    const { handler, committed } = setup(createMarkerHandler)
    handler.onPointerDown!(ev([0, 0]))
    handler.onPointerMove!(ev([5, 5]))
    handler.onPointerUp!(ev([10, 0]))
    expect(committed()[0]).toMatchObject({ role: 'marker', blend: 'multiply' })
  })
})
