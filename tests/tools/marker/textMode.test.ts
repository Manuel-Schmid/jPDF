// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createMarkerHandler } from '../../../src/tools/marker'
import { NO_TEXT_HINT_MS, NO_TEXT_MESSAGE } from '../../../src/tools/marker/textMode'
import type { MarkerSettings } from '../../../src/tools/marker/settings'
import type { PagePointerEvent, ToolContext } from '../../../src/core/registry/tools'
import type { Annotation, HighlightAnnotation, Point } from '../../../src/core/session/model'
import type { Command } from '../../../src/core/session/history.svelte'
import { AnnotationStore } from '../../../src/core/session/store.svelte'
import { registerTextLayer } from '../../../src/core/viewer/textLayers'
import { settings as appSettings } from '../../../src/core/settings/settings.svelte'
import { toasts } from '../../../src/ui/toasts.svelte'
import { DARK_OPACITY_FACTOR } from '../../../src/tools/marker/background'
import { fakeCanvas } from './fakeCanvas'

const textSettings: MarkerSettings = { mode: 'text', color: [0.094, 1, 1], opacity: 0.4, width: 14 }

/**
 * A text layer whose spans carry their client rect in data attributes; the
 * Range.getClientRects stub returns the rect of the text node's span.
 */
function layer(page: number, spans: { text: string; rect: [number, number, number, number] }[]) {
  const el = document.createElement('div')
  for (const s of spans) {
    const span = document.createElement('span')
    span.textContent = s.text
    span.dataset.rect = s.rect.join(',')
    el.append(span)
  }
  document.body.append(el)
  // Page box: client y=top maps to PDF y = 1000 - y; x unchanged.
  const toPdf = (x: number, y: number): Point => [x, 1000 - y]
  const unregister = registerTextLayer(el, { page, toPdf })
  return { el, unregister }
}

function setup(s: MarkerSettings = textSettings) {
  const executed: Command[] = []
  const previews: HighlightAnnotation[][] = []
  const ctx = {
    execute: (c: Command) => executed.push(c),
    pagePreviews: { set: (list: readonly HighlightAnnotation[]) => previews.push([...list]) },
    preview: { set: () => {} },
    session: { store: new AnnotationStore() },
  } as unknown as ToolContext
  const handler = createMarkerHandler(ctx, () => s)
  const committed = () => {
    const added: Annotation[] = []
    executed[0].do({ add: (a: Annotation) => added.push(a) } as never)
    return added
  }
  return { executed, handler, committed, previews }
}

function select(start: Node, startOffset: number, end: Node, endOffset: number) {
  const range = document.createRange()
  range.setStart(start, startOffset)
  range.setEnd(end, endOffset)
  const sel = window.getSelection()!
  sel.removeAllRanges()
  sel.addRange(range)
  return sel
}

/** The pointerdown that starts a gesture, on `target`. */
const pointerDown = (target: Element) =>
  target.dispatchEvent(new MouseEvent('pointerdown', { button: 0, bubbles: true }))
const pointerUp = () => window.dispatchEvent(new MouseEvent('pointerup', { button: 0 }))

let cleanup: (() => void)[] = []
const originalGetClientRects = Range.prototype.getClientRects

beforeEach(() => {
  Range.prototype.getClientRects = function (this: Range) {
    const span = this.startContainer.parentElement
    if (!span?.dataset.rect || this.collapsed) return [] as unknown as DOMRectList
    const [left, top, right, bottom] = span.dataset.rect.split(',').map(Number)
    return [{ left, top, right, bottom, width: right - left, height: bottom - top }] as unknown as DOMRectList
  }
})

afterEach(() => {
  Range.prototype.getClientRects = originalGetClientRects
  cleanup.forEach((f) => f())
  cleanup = []
  window.getSelection()?.removeAllRanges()
  document.body.replaceChildren()
  vi.restoreAllMocks()
})

describe('marker text mode', () => {
  /** Puts the layer in a page element whose rendered canvas has the given grey. */
  function onPage(el: Element, gray: number) {
    const page = document.createElement('div')
    page.append(fakeCanvas(() => gray).canvas, el)
    document.body.append(page)
  }

  it('on a dark page: normal blend at reduced opacity', () => {
    const a = layer(0, [{ text: 'Light text', rect: [10, 100, 90, 110] }])
    onPage(a.el, 20)
    cleanup.push(a.unregister)
    const { handler, committed } = setup()
    cleanup.push(() => handler.onDeactivate!())
    pointerDown(a.el.firstChild as Element)
    select(a.el.firstChild!.firstChild!, 0, a.el.firstChild!.firstChild!, 5)
    pointerUp()
    const [h] = committed() as HighlightAnnotation[]
    expect(h.blend).toBe('normal')
    expect(h.opacity).toBeCloseTo(0.4 * DARK_OPACITY_FACTOR)
  })

  it('on a white page: multiply as before (no blend written)', () => {
    const a = layer(0, [{ text: 'Dark text', rect: [10, 100, 90, 110] }])
    onPage(a.el, 255)
    cleanup.push(a.unregister)
    const { handler, committed } = setup()
    cleanup.push(() => handler.onDeactivate!())
    pointerDown(a.el.firstChild as Element)
    select(a.el.firstChild!.firstChild!, 0, a.el.firstChild!.firstChild!, 5)
    pointerUp()
    const [h] = committed() as HighlightAnnotation[]
    expect(h).not.toHaveProperty('blend')
    expect(h.opacity).toBe(0.4)
  })

  it('See-through look: normal blend at reduced opacity on a white page, without reading the canvas', () => {
    const a = layer(0, [{ text: 'Dark text', rect: [10, 100, 90, 110] }])
    const page = document.createElement('div')
    const { canvas, reads } = fakeCanvas(() => 255)
    page.append(canvas, a.el)
    document.body.append(page)
    cleanup.push(a.unregister)
    appSettings.data.preferences.markerLook = 'seeThrough'
    cleanup.push(() => (appSettings.data.preferences.markerLook = 'highlighter'))
    const { handler, committed } = setup()
    cleanup.push(() => handler.onDeactivate!())
    pointerDown(a.el.firstChild as Element)
    select(a.el.firstChild!.firstChild!, 0, a.el.firstChild!.firstChild!, 5)
    pointerUp()
    const [h] = committed() as HighlightAnnotation[]
    expect(h.blend).toBe('normal')
    expect(h.opacity).toBeCloseTo(0.4 * DARK_OPACITY_FACTOR)
    expect(reads.count).toBe(0)
  })

  it('large bold text on light paper: multiply (glyph stems are not a dark background)', () => {
    // A 40 px heading line: dark stems 10 client px wide every 25 (40% ink),
    // placed so the line's sample points fall on stems.
    const a = layer(0, [{ text: 'Lernziele heute', rect: [5, 0, 405, 40] }])
    const page = document.createElement('div')
    page.append(fakeCanvas((x) => (x % 50 < 20 ? 30 : 230)).canvas, a.el)
    document.body.append(page)
    cleanup.push(a.unregister)
    const { handler, committed } = setup()
    cleanup.push(() => handler.onDeactivate!())
    pointerDown(a.el.firstChild as Element)
    select(a.el.firstChild!.firstChild!, 0, a.el.firstChild!.firstChild!, 9)
    pointerUp()
    const [h] = committed() as HighlightAnnotation[]
    expect(h).not.toHaveProperty('blend')
    expect(h.opacity).toBe(0.4)
  })

  it('a selection across two pages commits one command with one highlight per page', () => {
    const a = layer(0, [
      { text: 'Hello ', rect: [10, 100, 50, 110] },
      { text: 'world', rect: [52, 100, 90, 110] },
      { text: 'second line', rect: [10, 120, 80, 130] },
    ])
    const b = layer(1, [{ text: 'next page', rect: [20, 400, 70, 412] }])
    cleanup.push(a.unregister, b.unregister)
    const { executed, handler, committed } = setup()
    cleanup.push(() => handler.onDeactivate!())

    pointerDown(a.el.firstChild as Element)
    const sel = select(a.el.firstChild!.firstChild!, 0, b.el.firstChild!.firstChild!, 4)
    pointerUp()

    expect(executed).toHaveLength(1)
    const added = committed() as HighlightAnnotation[]
    expect(added).toHaveLength(2)
    expect(added[0]).toMatchObject({
      kind: 'highlight',
      page: 0,
      sourceRef: null,
      color: [0.094, 1, 1],
      opacity: 0.4,
      author: appSettings.data.author,
      quads: [
        [10, 900, 90, 900, 10, 890, 90, 890], // "Hello " + "world" merged
        [10, 880, 80, 880, 10, 870, 80, 870],
      ],
    })
    expect(added[1]).toMatchObject({ page: 1, quads: [[20, 600, 70, 600, 20, 588, 70, 588]] })
    expect(added[0].id).not.toBe(added[1].id)
    expect(sel.rangeCount).toBe(0)
  })

  it('ignores collapsed selections and selections outside text layers', () => {
    const a = layer(0, [{ text: 'Hello', rect: [10, 100, 50, 110] }])
    cleanup.push(a.unregister)
    const outside = document.createElement('p')
    outside.textContent = 'toolbar label'
    document.body.append(outside)
    const { executed, handler } = setup()
    cleanup.push(() => handler.onDeactivate!())

    select(a.el.firstChild!.firstChild!, 2, a.el.firstChild!.firstChild!, 2)
    pointerUp()
    select(outside.firstChild!, 0, outside.firstChild!, 5)
    pointerUp()
    expect(executed).toHaveLength(0)
  })

  it('ignores a selection whose gesture did not start in a text layer (Ctrl+A, then a toolbar click)', () => {
    const a = layer(0, [{ text: 'Hello', rect: [10, 100, 50, 110] }])
    cleanup.push(a.unregister)
    const toolbar = document.createElement('button')
    document.body.append(toolbar)
    const { executed, handler } = setup()
    cleanup.push(() => handler.onDeactivate!())

    select(a.el.firstChild!.firstChild!, 0, a.el.firstChild!.firstChild!, 5)
    pointerDown(toolbar)
    pointerUp()
    expect(executed).toHaveLength(0)

    // The flag is per gesture: a later pointerup without a text pointerdown still commits nothing.
    pointerUp()
    expect(executed).toHaveLength(0)
  })

  it('a right-button gesture (temporary eraser) never commits a highlight', () => {
    const a = layer(0, [{ text: 'Hello', rect: [10, 100, 50, 110] }])
    cleanup.push(a.unregister)
    const { executed, handler } = setup()
    cleanup.push(() => handler.onDeactivate!())

    a.el.firstChild!.dispatchEvent(new MouseEvent('pointerdown', { button: 2, bubbles: true }))
    select(a.el.firstChild!.firstChild!, 0, a.el.firstChild!.firstChild!, 5)
    window.dispatchEvent(new MouseEvent('pointerup', { button: 2 }))
    expect(executed).toHaveLength(0)
  })

  it('does nothing in freehand mode or after deactivation', () => {
    const a = layer(0, [{ text: 'Hello', rect: [10, 100, 50, 110] }])
    cleanup.push(a.unregister)
    const free = setup({ ...textSettings, mode: 'freehand' })
    pointerDown(a.el.firstChild as Element)
    select(a.el.firstChild!.firstChild!, 0, a.el.firstChild!.firstChild!, 5)
    pointerUp()
    expect(free.executed).toHaveLength(0)
    free.handler.onDeactivate!()

    const text = setup()
    text.handler.onDeactivate!()
    pointerUp()
    expect(text.executed).toHaveLength(0)
  })

  it('selects text natively only in text mode, without drawing the selection (the highlight is previewed instead)', () => {
    const t = setup()
    const f = setup({ ...textSettings, mode: 'freehand' })
    cleanup.push(() => t.handler.onDeactivate!(), () => f.handler.onDeactivate!())
    expect(t.handler.textSelection!()).toEqual({ color: null })
    expect(f.handler.textSelection!()).toBeNull()
  })
})

describe('marker text mode preview', () => {
  let frames: FrameRequestCallback[] = []
  const runFrames = () => frames.splice(0).forEach((f) => f(0))
  beforeEach(() => {
    frames = []
    vi.stubGlobal('requestAnimationFrame', (f: FrameRequestCallback) => frames.push(f))
    vi.stubGlobal('cancelAnimationFrame', () => (frames = []))
  })
  afterEach(() => vi.unstubAllGlobals())

  /** "Light text" on a page whose canvas has the given grey, and a drag over its first `end` characters. */
  function page(gray: number) {
    const a = layer(0, [{ text: 'Light text', rect: [10, 100, 90, 110] }])
    const el = document.createElement('div')
    const { canvas, reads } = fakeCanvas(() => gray)
    el.append(canvas, a.el)
    document.body.append(el)
    cleanup.push(a.unregister)
    const span = a.el.firstElementChild!
    span.getBoundingClientRect = () => ({ left: 10, top: 100, right: 90, bottom: 110 }) as DOMRect
    const dragTo = (end: number) => {
      select(span.firstChild!, 0, span.firstChild!, end)
      document.dispatchEvent(new Event('selectionchange'))
      runFrames()
    }
    return { span, reads, dragTo }
  }

  it.each([20, 255])('shows the highlight as it is committed (page grey %d), and clears it on release', (gray) => {
    const { span, dragTo } = page(gray)
    const { handler, previews, committed } = setup()
    cleanup.push(() => handler.onDeactivate!())
    pointerDown(span)
    dragTo(5)
    const [shown] = previews.at(-1)!
    pointerUp()
    expect(previews.at(-1)).toEqual([])
    const [h] = committed() as HighlightAnnotation[]
    expect(shown).toEqual({ ...h, id: 'preview-0', modifiedAt: shown.modifiedAt })
  })

  it('reads the page background once per drag, not every frame', () => {
    const { span, reads, dragTo } = page(255)
    const { handler } = setup()
    cleanup.push(() => handler.onDeactivate!())
    pointerDown(span)
    dragTo(2)
    const first = reads.count
    expect(first).toBeGreaterThan(0)
    dragTo(4)
    dragTo(6)
    expect(reads.count).toBe(first)
  })

  it('previews nothing in freehand mode', () => {
    const { span, dragTo } = page(255)
    const { handler, previews } = setup({ ...textSettings, mode: 'freehand' })
    cleanup.push(() => handler.onDeactivate!())
    pointerDown(span)
    dragTo(5)
    expect(previews.flat()).toEqual([])
  })
})

describe('marker text mode on a page without text', () => {
  function ev(pdf: Point): PagePointerEvent {
    return { page: 2, pdf, screen: pdf, vp: { scale: 1 } as never, native: {} as PointerEvent, toPdf: (x, y) => [x, y] }
  }
  // The hint's throttle is module state: start every test well past the last hint.
  let clock = 0
  beforeEach(() => {
    vi.useFakeTimers()
    clock += 10 * NO_TEXT_HINT_MS
    vi.setSystemTime(clock)
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  it('without SmartMark draws nothing and shows the hint', () => {
    const show = vi.spyOn(toasts, 'show').mockReturnValue(0)
    const { executed, previews, handler } = setup()
    cleanup.push(() => handler.onDeactivate!())

    handler.onPointerDown!(ev([0, 0]))
    handler.onPointerMove!(ev([5, 5]))
    handler.onPointerUp!(ev([10, 0]))
    expect(executed).toEqual([])
    expect(previews.flat()).toEqual([])
    expect(show).toHaveBeenCalledExactlyOnceWith(NO_TEXT_MESSAGE)
  })

  it('throttles the hint: once per interval however often it is pressed', () => {
    const show = vi.spyOn(toasts, 'show').mockReturnValue(0)
    const { handler } = setup()
    cleanup.push(() => handler.onDeactivate!())
    const press = () => {
      handler.onPointerDown!(ev([0, 0]))
      handler.onPointerUp!(ev([0, 0]))
    }

    press()
    press()
    vi.advanceTimersByTime(NO_TEXT_HINT_MS - 1)
    press()
    expect(show).toHaveBeenCalledOnce()
    vi.advanceTimersByTime(1)
    press()
    expect(show).toHaveBeenCalledTimes(2)
  })

  it('with SmartMark draws freehand silently', () => {
    const show = vi.spyOn(toasts, 'show').mockReturnValue(0)
    const { executed, handler, committed } = setup({ ...textSettings, smartMark: true })
    cleanup.push(() => handler.onDeactivate!())

    handler.onPointerDown!(ev([0, 0]))
    handler.onPointerMove!(ev([5, 5]))
    handler.onPointerUp!(ev([10, 0]))
    expect(executed).toHaveLength(1)
    expect(committed()[0]).toMatchObject({ kind: 'ink', role: 'marker', blend: 'multiply', page: 2 })
    expect(show).not.toHaveBeenCalled()
  })

  it('freehand mode draws and never shows the hint', () => {
    const show = vi.spyOn(toasts, 'show').mockReturnValue(0)
    const { executed, handler } = setup({ ...textSettings, mode: 'freehand' })
    cleanup.push(() => handler.onDeactivate!())
    handler.onPointerDown!(ev([0, 0]))
    handler.onPointerMove!(ev([5, 5]))
    handler.onPointerUp!(ev([10, 0]))
    expect(executed).toHaveLength(1)
    expect(show).not.toHaveBeenCalled()
  })
})

describe('marker SmartMark (text mode): per press on a page with text', () => {
  const smart: MarkerSettings = { ...textSettings, smartMark: true }

  /** "Hello" in a page wrapper beside an overlay stand-in (like PageView). */
  function page() {
    const wrap = document.createElement('div')
    document.body.append(wrap)
    const a = layer(0, [{ text: 'Hello', rect: [10, 100, 60, 110] }])
    cleanup.push(a.unregister)
    const overlay = document.createElement('div')
    wrap.append(a.el, overlay)
    return overlay
  }
  /** A press-shaped event on the overlay at client (x, y); PDF y = 1000 - y as in layer(). */
  function at(overlay: Element, x: number, y: number): PagePointerEvent {
    const native = { target: overlay, clientX: x, clientY: y, pointerType: 'mouse' } as unknown as PointerEvent
    const toPdf = (cx: number, cy: number): Point => [cx, 1000 - cy]
    return { page: 0, pdf: toPdf(x, y), screen: [x, y], vp: { scale: 1 } as never, native, toPdf }
  }

  beforeEach(() => {
    vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
      const [left, top, right, bottom] = (this as HTMLElement).dataset?.rect?.split(',').map(Number) ?? [0, 0, 0, 0]
      return { left, top, right, bottom, width: right - left, height: bottom - top, x: left, y: top } as DOMRect
    })
  })
  it('lets input through near text only; not at all in freehand mode or with SmartMark off', () => {
    const overlay = page()
    const text = setup(smart)
    const free = setup({ ...smart, mode: 'freehand' })
    const off = setup()
    cleanup.push(() => off.handler.onDeactivate!())
    cleanup.push(() => text.handler.onDeactivate!(), () => free.handler.onDeactivate!())
    expect(text.handler.passThroughAt!(at(overlay, 30, 105))).toBe(true)
    expect(text.handler.passThroughAt!(at(overlay, 30, 150))).toBe(false)
    expect(free.handler.passThroughAt).toBeUndefined()
    // SmartMark off: the overlay lets everything through to the text, as before.
    expect(off.handler.passThroughAt).toBeUndefined()
  })

  it('a press in blank space draws a marker stroke without the no-text hint', () => {
    const show = vi.spyOn(toasts, 'show').mockReturnValue(0)
    const overlay = page()
    const { executed, handler, committed } = setup(smart)
    cleanup.push(() => handler.onDeactivate!())
    handler.onPointerDown!(at(overlay, 30, 150))
    handler.onPointerMove!(at(overlay, 40, 160))
    handler.onPointerUp!(at(overlay, 50, 150))
    expect(executed).toHaveLength(1)
    expect(committed()[0]).toMatchObject({ kind: 'ink', role: 'marker', page: 0 })
    expect(show).not.toHaveBeenCalled()
  })

  it('a press near text the overlay took draws nothing (the text drag takes it)', () => {
    const overlay = page()
    const { executed, handler } = setup(smart)
    cleanup.push(() => handler.onDeactivate!())
    handler.onPointerDown!(at(overlay, 30, 105))
    handler.onPointerMove!(at(overlay, 50, 105))
    handler.onPointerUp!(at(overlay, 55, 105))
    expect(executed).toHaveLength(0)
  })

  it('a click in blank space that never moves leaves no dot', () => {
    const overlay = page()
    const { executed, handler } = setup(smart)
    cleanup.push(() => handler.onDeactivate!())
    handler.onPointerDown!(at(overlay, 30, 150))
    handler.onPointerMove!(at(overlay, 31, 151))
    handler.onPointerUp!(at(overlay, 31, 151))
    expect(executed).toHaveLength(0)
  })
})

describe('marker text mode: pen re-marking with the same colour (#356)', () => {
  function pointer(type: string, pointerType: string) {
    const e = new MouseEvent(type, { button: 0, bubbles: true })
    Object.defineProperty(e, 'pointerType', { value: pointerType })
    Object.defineProperty(e, 'pointerId', { value: 7 })
    return e
  }
  const highlight = (x1: number, x2: number): HighlightAnnotation => ({
    id: 'old', page: 0, sourceRef: null, modifiedAt: 'old', author: 'A', kind: 'highlight',
    quads: [[x1, 900, x2, 900, x1, 890, x2, 890]], color: textSettings.color, opacity: textSettings.opacity,
  })

  function run(pointerType: string, fromGap = false) {
    const a = layer(0, [
      { text: 'one', rect: [10, 100, 30, 110] },
      { text: 'two', rect: [40, 100, 60, 110] },
    ])
    const page = document.createElement('div')
    page.append(fakeCanvas(() => 255).canvas, a.el)
    document.body.append(page)
    cleanup.push(a.unregister)
    const store = new AnnotationStore()
    store.add(highlight(10, 60))
    const ctx = {
      execute: (c: Command) => c.do(store),
      pagePreviews: { set: () => {} },
      preview: { set: () => {} },
      session: { store },
    } as unknown as ToolContext
    const handler = createMarkerHandler(ctx, () => textSettings)
    cleanup.push(() => handler.onDeactivate!())
    const two = a.el.children[1]
    two.dispatchEvent(pointer('pointerdown', pointerType))
    if (fromGap) select(a.el.children[0].firstChild!, 3, two.firstChild!, 3)
    else select(two.firstChild!, 0, two.firstChild!, 3)
    window.dispatchEvent(pointer('pointerup', pointerType))
    return store.byPage(0) as HighlightAnnotation[]
  }

  it('a pen over text all highlighted in that colour and opacity unhighlights it', () => {
    expect(run('pen').map((h) => h.quads)).toEqual([[[10, 900, 40, 900, 10, 890, 40, 890]]])
  })

  it('unhighlights the space beside the word too when the pen drag reached it', () => {
    expect(run('pen', true).map((h) => h.quads)).toEqual([[[10, 900, 30, 900, 10, 890, 30, 890]]])
  })

  it('a mouse drag over it leaves the highlight as it is', () => {
    expect(run('mouse').map((h) => h.quads)).toEqual([highlight(10, 60).quads])
  })
})
