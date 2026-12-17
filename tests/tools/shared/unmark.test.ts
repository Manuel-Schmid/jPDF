// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { UNMARK_COLOR, listenForUnmark, unmarkCommand, type TextMarkupKind } from '../../../src/tools/shared/unmark'
import { createMarkerHandler } from '../../../src/tools/marker'
import type { ToolContext } from '../../../src/core/registry/tools'
import type { Annotation, Point, Quad, TextLineAnnotation } from '../../../src/core/session/model'
import type { Command } from '../../../src/core/session/history.svelte'
import { AnnotationStore } from '../../../src/core/session/store.svelte'
import { registerTextLayer } from '../../../src/core/viewer/textLayers'

/**
 * Text layers without layout: each span carries its client rect, its
 * characters are equally wide. caretRangeFromPoint and Range.getClientRects
 * are stubbed from those rects. Page box: client y maps to PDF y = 1000 - y.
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
  cleanup.push(registerTextLayer(el, { page, toPdf: (x: number, y: number): Point => [x, 1000 - y] }))
  return el
}

const rectOf = (span: Element) => (span as HTMLElement).dataset.rect!.split(',').map(Number)

/** Upright quad in PDF space from client x1..x2, y top..bottom. */
const quad = (x1: number, x2: number, top: number, bottom: number): Quad => [
  x1, 1000 - top, x2, 1000 - top, x1, 1000 - bottom, x2, 1000 - bottom,
]

let cleanup: (() => void)[] = []
let frames: FrameRequestCallback[] = []
const runFrames = () => {
  const pending = frames
  frames = []
  pending.forEach((f) => f(0))
}
const originalGetClientRects = Range.prototype.getClientRects

beforeEach(() => {
  // The context-menu guard after a drag expires on a timer: run it out between tests.
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
  frames = []
  vi.stubGlobal('requestAnimationFrame', (f: FrameRequestCallback) => frames.push(f))
  vi.stubGlobal('cancelAnimationFrame', (id: number) => {
    frames[id - 1] = () => {}
  })
  ;(document as unknown as { caretRangeFromPoint: (x: number, y: number) => Range | null }).caretRangeFromPoint = (
    x,
    y,
  ) => {
    for (const span of document.querySelectorAll<HTMLElement>('span[data-rect]')) {
      const [l, t, r, b] = rectOf(span)
      if (x < l || x > r || y < t || y > b) continue
      const text = span.firstChild!
      const n = text.textContent!.length
      const range = document.createRange()
      range.setStart(text, Math.round(((x - l) / (r - l)) * n))
      return range
    }
    return null
  }
  Range.prototype.getClientRects = function (this: Range) {
    const span = this.startContainer.parentElement
    if (!span?.dataset.rect || this.collapsed || this.startContainer !== this.endContainer) return [] as unknown as DOMRectList
    const [l, t, r, b] = rectOf(span)
    const w = (r - l) / this.startContainer.textContent!.length
    const left = l + this.startOffset * w
    const right = l + this.endOffset * w
    return [{ left, top: t, right, bottom: b, width: right - left, height: b - t }] as unknown as DOMRectList
  }
})

afterEach(() => {
  vi.runAllTimers()
  vi.useRealTimers()
  Range.prototype.getClientRects = originalGetClientRects
  delete (document as unknown as { caretRangeFromPoint?: unknown }).caretRangeFromPoint
  cleanup.forEach((f) => f())
  cleanup = []
  document.body.replaceChildren()
  vi.unstubAllGlobals()
})

function setup(kind: () => TextMarkupKind | null, existing: Annotation[]) {
  const store = new AnnotationStore()
  existing.forEach((a) => store.add(a))
  const executed: Command[] = []
  const previews: Annotation[][] = []
  const ctx = {
    execute: (c: Command) => {
      executed.push(c)
      c.do(store)
    },
    pagePreviews: { set: (list: readonly Annotation[]) => previews.push([...list]) },
    session: { store },
  } as unknown as ToolContext
  const listener = listenForUnmark(ctx, kind)
  cleanup.push(listener.stop)
  return { store, executed, previews, listener }
}

const base = { page: 0, sourceRef: null, modifiedAt: 'old', author: 'A' }
const underline = (id: string, quads: Quad[]): TextLineAnnotation => ({ ...base, id, kind: 'underline', quads, color: [1, 0, 0] })

const ev = (type: string, target: EventTarget, x: number, y: number, init: MouseEventInit = {}) =>
  target.dispatchEvent(new MouseEvent(type, { clientX: x, clientY: y, bubbles: true, cancelable: true, ...init }))
const down = (target: Element, x: number, y: number) => ev('pointerdown', target, x, y, { button: 2, buttons: 2 })
const move = (x: number, y: number, buttons = 2) => ev('pointermove', window, x, y, { buttons })
const up = (x: number, y: number) => ev('pointerup', window, x, y, { button: 2 })
/** The context menu that follows a right release; true when nothing cancelled it. */
const contextMenu = (target: Element) => ev('contextmenu', target, 0, 0, { button: 2 })

describe('right-button unmark drag', () => {
  // "Hello world": 11 characters, 10px each, from x=0.
  const spans = [{ text: 'Hello world', rect: [0, 100, 110, 110] as [number, number, number, number] }]

  it('tints the dragged-over text blue, then cuts it out of the marked text on release', () => {
    const el = layer(0, spans)
    const span = el.firstElementChild!
    const { store, executed, previews } = setup(() => 'underline', [underline('u', [quad(0, 110, 100, 110)])])
    const pageListener = vi.fn()
    span.addEventListener('contextmenu', pageListener)

    down(span, 20, 105)
    move(50, 105)
    expect(previews).toHaveLength(0)
    runFrames()
    expect(previews).toEqual([
      [expect.objectContaining({ kind: 'highlight', page: 0, color: UNMARK_COLOR, quads: [quad(20, 50, 100, 110)] })],
    ])
    up(50, 105)

    expect(previews.at(-1)).toEqual([])
    expect(executed).toHaveLength(1)
    // A cut in the middle: the part before stays 'u', the part after is a new underline.
    expect((store.get('u') as TextLineAnnotation).quads).toEqual([quad(0, 20, 100, 110)])
    expect(store.byPage(0).map((a) => (a as TextLineAnnotation).quads)).toEqual([[quad(0, 20, 100, 110)], [quad(50, 110, 100, 110)]])
    expect(store.get('u')!.modifiedAt).not.toBe('old')
    // The release's context menu neither shows nor opens the page menu.
    expect(contextMenu(span)).toBe(false)
    expect(pageListener).not.toHaveBeenCalled()
    // Only that one: the next right click opens the page menu again.
    expect(contextMenu(span)).toBe(true)

    executed[0].undo(store)
    expect(store.byPage(0).map((a) => (a as TextLineAnnotation).quads)).toEqual([[quad(0, 110, 100, 110)]])
  })

  it('a drag from right to left works the same, and removes fully covered markup', () => {
    const el = layer(0, spans)
    const span = el.firstElementChild!
    const { store } = setup(() => 'underline', [underline('u', [quad(20, 50, 100, 110)])])
    down(span, 60, 105)
    move(10, 105)
    up(10, 105)
    expect(store.get('u')).toBeUndefined()
  })

  it('a right click without a drag changes nothing and leaves the page menu alone', () => {
    const el = layer(0, spans)
    const span = el.firstElementChild!
    const { executed, previews } = setup(() => 'underline', [underline('u', [quad(0, 110, 100, 110)])])
    down(span, 20, 105)
    move(22, 105)
    up(22, 105)
    runFrames()
    expect(executed).toHaveLength(0)
    expect(previews).toHaveLength(0)
    expect(contextMenu(span)).toBe(true)
  })

  it("leaves a pen's side button (also button 2) to the eraser", () => {
    const el = layer(0, spans)
    const span = el.firstElementChild!
    const { executed, previews } = setup(() => 'underline', [underline('u', [quad(0, 110, 100, 110)])])
    const e = new MouseEvent('pointerdown', { clientX: 20, clientY: 105, button: 2, buttons: 2, bubbles: true, cancelable: true })
    Object.defineProperty(e, 'pointerType', { value: 'pen' })
    span.dispatchEvent(e)
    move(80, 105)
    runFrames()
    up(80, 105)
    expect(previews).toHaveLength(0)
    expect(executed).toHaveLength(0)
  })

  /** A pen press: the side button (2) or the eraser end (5, buttons bit 32). */
  const penDown = (target: Element, x: number, button: 2 | 5) => {
    const e = new MouseEvent('pointerdown', { clientX: x, clientY: 105, button, buttons: button === 5 ? 32 : 2, bubbles: true, cancelable: true })
    Object.defineProperty(e, 'pointerType', { value: 'pen' })
    target.dispatchEvent(e)
    return e as unknown as PointerEvent
  }

  it('a pen drag started through start (Eraser on text: unmark) cuts the text out, with the eraser end', () => {
    const el = layer(0, spans)
    const span = el.firstElementChild!
    const { store, executed, listener } = setup(() => 'underline', [underline('u', [quad(0, 110, 100, 110)])])
    expect(listener.start(penDown(span, 20, 5))).toBe(true)
    move(50, 105, 32)
    up(50, 105)
    expect(executed).toHaveLength(1)
    expect((store.get('u') as TextLineAnnotation).quads).toEqual([quad(0, 20, 100, 110)])
  })

  it('a pen drag ends when its button is let go, and a side-button tap opens no page menu', () => {
    const el = layer(0, spans)
    const span = el.firstElementChild!
    const { executed, listener } = setup(() => 'underline', [underline('u', [quad(0, 110, 100, 110)])])
    // The eraser end let go while the tip still touches: the drag ends there.
    listener.start(penDown(span, 20, 5))
    move(50, 105, 32)
    move(80, 105, 1)
    expect(executed).toHaveLength(1)
    // A side-button tap without a drag: nothing changes and no menu opens.
    listener.start(penDown(span, 20, 2))
    up(20, 105)
    expect(executed).toHaveLength(1)
    expect(contextMenu(span)).toBe(false)
  })

  it('start refuses presses off text and tools that make no markup now', () => {
    const el = layer(0, spans)
    const other = document.createElement('div')
    document.body.append(other)
    let kind: TextMarkupKind | null = 'underline'
    const { listener } = setup(() => kind, [])
    expect(listener.start(penDown(other, 20, 5))).toBe(false)
    kind = null
    expect(listener.start(penDown(el.firstElementChild!, 20, 5))).toBe(false)
  })

  it("unmarks only the active tool's kind", () => {
    const el = layer(0, spans)
    const strike: TextLineAnnotation = { ...underline('s', [quad(0, 110, 100, 110)]), kind: 'strikeout' }
    const { store, executed } = setup(() => 'underline', [strike])
    down(el.firstElementChild!, 20, 105)
    move(80, 105)
    up(80, 105)
    expect(executed).toHaveLength(0)
    expect(store.get('s')).toEqual(strike)
  })

  it('ignores presses outside text layers and tools that do not unmark', () => {
    const el = layer(0, spans)
    const outside = document.createElement('div')
    document.body.append(outside)
    const off = setup(() => null, [underline('u', [quad(0, 110, 100, 110)])])
    down(el.firstElementChild!, 20, 105)
    move(80, 105)
    up(80, 105)
    expect(off.executed).toHaveLength(0)
    cleanup.pop()!()

    const on = setup(() => 'underline', [underline('u', [quad(0, 110, 100, 110)])])
    down(outside, 20, 105)
    move(80, 105)
    up(80, 105)
    expect(on.executed).toHaveLength(0)
  })

  it('the marker unmarks highlights in text mode only (freehand mode erases instead)', () => {
    const el = layer(0, spans)
    const span = el.firstElementChild!
    const store = new AnnotationStore()
    const hl = { ...base, id: 'h', kind: 'highlight' as const, quads: [quad(0, 110, 100, 110)], color: [1, 1, 0] as [number, number, number], opacity: 0.4 }
    store.add(hl)
    const executed: Command[] = []
    const ctx = {
      execute: (c: Command) => executed.push(c),
      preview: { set: () => {} },
      pagePreviews: { set: () => {} },
      session: { store },
    } as unknown as ToolContext
    let mode: 'text' | 'freehand' = 'freehand'
    const handler = createMarkerHandler(ctx, () => ({ mode, color: [1, 1, 0], opacity: 0.4, width: 14 }))
    cleanup.push(() => handler.onDeactivate!())

    down(span, 20, 105)
    move(80, 105)
    up(80, 105)
    expect(executed).toHaveLength(0)

    mode = 'text'
    down(span, 20, 105)
    move(80, 105)
    up(80, 105)
    expect(executed).toHaveLength(1)
  })
})

// The space where the style changes (bold to regular) is often only a gap
// between two text items, where the browser reports no caret.
describe('unmarking up to and including the space beside a word', () => {
  type Span = { text: string; rect: [number, number, number, number] }
  const words: Span[] = [
    { text: 'exist', rect: [0, 100, 50, 110] },
    { text: 'among', rect: [64, 100, 114, 110] },
    { text: 'below', rect: [0, 120, 50, 130] },
  ]
  const withSpaceItem: Span[] = [words[0], { text: ' ', rect: [50, 100, 64, 110] }, words[1]]

  beforeEach(() => {
    vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
      const [left, top, right, bottom] = (this as HTMLElement).dataset.rect ? rectOf(this) : [0, 0, 600, 800]
      return { left, top, right, bottom, width: right - left, height: bottom - top } as DOMRect
    })
  })
  afterEach(() => vi.restoreAllMocks())

  /** What an unmark drag from x1 to x2 leaves of an underline over "exist among". */
  function dragLeaves(spans: Span[], x1: number, x2: number): Quad[][] {
    const el = layer(0, spans)
    const { store } = setup(() => 'underline', [underline('u', [quad(0, 114, 100, 110)])])
    const span = [...el.children].find((s) => x1 >= rectOf(s)[0] && x1 <= rectOf(s)[2])
    down(span ?? el, x1, 105)
    move(x2, 105)
    up(x2, 105)
    return store.byPage(0).map((a) => (a as TextLineAnnotation).quads)
  }

  it('right to left: the space goes once the pointer is past its middle', () => {
    expect(dragLeaves(words, 114, 55)).toEqual([[quad(0, 50, 100, 110)]])
  })

  it('right to left: the space stays while the pointer is nearer to the erased word', () => {
    expect(dragLeaves(words, 114, 60)).toEqual([[quad(0, 64, 100, 110)]])
  })

  it('left to right: the space goes once the pointer is past its middle', () => {
    expect(dragLeaves(words, 0, 60)).toEqual([[quad(64, 114, 100, 110)]])
  })

  it('left to right: the space stays while the pointer is nearer to the erased word', () => {
    expect(dragLeaves(words, 0, 55)).toEqual([[quad(50, 114, 100, 110)]])
  })

  it('a press in the space erases from there', () => {
    expect(dragLeaves(words, 52, 114)).toEqual([[quad(0, 50, 100, 110)]])
  })

  it('works the same where the space is a text item of its own', () => {
    expect(dragLeaves(withSpaceItem, 114, 52)).toEqual([[quad(0, 50, 100, 110)]])
    document.body.replaceChildren()
    expect(dragLeaves(withSpaceItem, 114, 62)).toEqual([[quad(0, 64, 100, 110)]])
  })
})

describe('unmarkCommand', () => {
  it('a cut in the middle leaves two annotations, so erasing one keeps the other; one undo restores it', () => {
    const store = new AnnotationStore()
    // "one two three": unmark "two".
    const u = underline('u', [quad(0, 130, 100, 110)])
    store.add(u)
    const cmd = unmarkCommand(store, 'underline', [{ page: 0, quads: [quad(40, 80, 100, 110)] }], 'now')!
    cmd.do(store)
    const [left, right] = store.byPage(0) as TextLineAnnotation[]
    expect(left.id).toBe('u')
    expect(left.quads).toEqual([quad(0, 40, 100, 110)])
    expect(right.quads).toEqual([quad(80, 130, 100, 110)])
    expect(right).toMatchObject({ kind: 'underline', color: u.color, author: u.author, sourceRef: null, modifiedAt: 'now' })
    // Erasing "one" deletes only that piece.
    store.remove('u')
    expect(store.byPage(0).map((a) => a.id)).toEqual([right.id])
    store.add(left)
    cmd.undo(store)
    expect(store.byPage(0)).toEqual([u])
  })

  it('is null when the cut touches no markup of that kind', () => {
    const store = new AnnotationStore()
    store.add(underline('u', [quad(0, 110, 100, 110)]))
    expect(unmarkCommand(store, 'underline', [{ page: 0, quads: [quad(0, 50, 300, 310)] }])).toBeNull()
    expect(unmarkCommand(store, 'highlight', [{ page: 0, quads: [quad(0, 50, 100, 110)] }])).toBeNull()
  })

  it('updates trimmed and deletes emptied annotations in one undo step', () => {
    const store = new AnnotationStore()
    store.add(underline('a', [quad(0, 110, 100, 110)]))
    store.add(underline('b', [quad(0, 40, 120, 130)]))
    const cmd = unmarkCommand(store, 'underline', [{ page: 0, quads: [quad(60, 110, 100, 110), quad(0, 40, 120, 130)] }], 'now')!
    cmd.do(store)
    expect(store.get('a')).toMatchObject({ quads: [quad(0, 60, 100, 110)], modifiedAt: 'now' })
    expect(store.get('b')).toBeUndefined()
    cmd.undo(store)
    expect(store.byPage(0).map((x) => x.id)).toEqual(['a', 'b'])
    expect((store.get('a') as TextLineAnnotation).quads).toEqual([quad(0, 110, 100, 110)])
  })
})

describe('unmarkCommand on text boxes', () => {
  it("cuts only the markup of the text it was dragged over (a box's, or the page's)", () => {
    const store = new AnnotationStore()
    const page = underline('page', [quad(0, 130, 100, 110)])
    const linked = { ...underline('linked', [quad(0, 130, 100, 110)]), hostId: 'box' }
    store.load([page, linked])
    unmarkCommand(store, 'underline', [{ page: 0, quads: [quad(0, 130, 100, 110)], hostId: 'box' }], 'now')!.do(store)
    expect(store.byPage(0).map((a) => a.id)).toEqual(['page'])
    unmarkCommand(store, 'underline', [{ page: 0, quads: [quad(0, 130, 100, 110)] }], 'now')!.do(store)
    expect(store.byPage(0)).toEqual([])
  })
})
