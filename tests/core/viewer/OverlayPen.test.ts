// @vitest-environment jsdom
import { fireEvent, render } from '@testing-library/svelte'
import type { PageViewport } from 'pdfjs-dist'
import { tick } from 'svelte'
import { afterEach, describe, expect, it, vi } from 'vitest'
import '../../../src/annotations'
import type { PagePointerEvent, ToolHandler } from '../../../src/core/registry/tools'
import { AnnotationStore } from '../../../src/core/session/store.svelte'
import type { ShapeAnnotation } from '../../../src/core/session/model'
import { ROTATE_CURSOR } from '../../../src/tools/select/handles'
import Overlay, { cancelTouchGestures, touchMovesSelection } from '../../../src/core/viewer/Overlay.svelte'
import { registerTextLayer } from '../../../src/core/viewer/textLayers'
import { pointerInput } from '../../../src/core/viewer/pointerInput.svelte'

// Page 100pt tall at scale 2.
const vp = {
  scale: 2,
  rotation: 0,
  width: 200,
  height: 200,
  convertToViewportPoint: (x: number, y: number) => [x * 2, (100 - y) * 2],
  convertToPdfPoint: (x: number, y: number) => [x / 2, 100 - y / 2],
} as unknown as PageViewport

function spy() {
  const events: [string, PagePointerEvent][] = []
  const handler: ToolHandler = {
    onPointerDown: (e) => void events.push(['down', e]),
    onPointerMove: (e) => void events.push(['move', e]),
    onPointerUp: (e) => void events.push(['up', e]),
    onPointerCancel: (e) => void events.push(['cancel', e]),
  }
  return { handler, events, kinds: () => events.map(([k]) => k) }
}

function mount(props: Record<string, unknown>) {
  const r = render(Overlay, { props: { pageNumber: 1, scale: 2, store: new AnnotationStore(), viewport: vp, cursor: 'copy', ...props } })
  const svg = r.container.querySelector('svg')!
  const page = svg.parentElement!
  svg.getBoundingClientRect = () => ({ left: 0, top: 0, width: 200, height: 200, right: 200, bottom: 200, x: 0, y: 0 }) as DOMRect
  const captured = new Set<number>()
  svg.setPointerCapture = vi.fn((id: number) => void captured.add(id))
  svg.releasePointerCapture = vi.fn((id: number) => void captured.delete(id))
  svg.hasPointerCapture = (id: number) => captured.has(id)
  // Stand-in for the text layer under the overlay.
  const text = document.createElement('div')
  page.append(text)
  return { ...r, svg, page, text }
}

/** The pen's eraser end: button 5 on down, buttons bit 32 while down. */
const eraserEnd = (over: Record<string, unknown> = {}) => ({
  pointerType: 'pen', button: 5, buttons: 32, pointerId: 7, clientX: 20, clientY: 20, ...over,
})
const touch = (over: Record<string, unknown> = {}) => ({
  pointerType: 'touch', button: 0, buttons: 1, pointerId: 3, clientX: 40, clientY: 40, ...over,
})
const mouse = (over: Record<string, unknown> = {}) => ({
  pointerType: 'mouse', button: 0, buttons: 1, pointerId: 1, clientX: 40, clientY: 40, ...over,
})

/** A pen hovering over the window (any element: listened to on window). */
function penHover(type = 'pointermove', over: Record<string, unknown> = {}) {
  document.body.dispatchEvent(new PointerEvent(type, { pointerType: 'pen', pointerId: 9, buttons: 0, bubbles: true, ...over }))
}

afterEach(() => vi.restoreAllMocks())

/** The side button like the right mouse button (no longer the default). */
const AUTO = { side: 'auto', end: 'eraser' } as const

describe('Overlay: pointer kind', () => {
  it('notes whether a pen or a mouse moved last (for the tool cursor); touch does not change it', () => {
    mount({})
    penHover()
    expect(pointerInput.stylus).toBe(true)
    document.body.dispatchEvent(new PointerEvent('pointermove', { ...touch(), bubbles: true }))
    expect(pointerInput.stylus).toBe(true)
    document.body.dispatchEvent(new PointerEvent('pointermove', { ...mouse({ buttons: 0 }), bubbles: true }))
    expect(pointerInput.stylus).toBe(false)
  })

  it('keeps the stylus when Windows sends mouse events where the pen lifted', () => {
    mount({})
    penHover('pointermove', { clientX: 20, clientY: 20 })
    penHover('pointerout', { clientX: 20, clientY: 20 })
    for (const type of ['pointerover', 'pointermove', 'pointerdown', 'pointerup'])
      document.body.dispatchEvent(new PointerEvent(type, { ...mouse({ buttons: 0, clientX: 20, clientY: 20 }), bubbles: true }))
    expect(pointerInput.stylus).toBe(true)
    document.body.dispatchEvent(new PointerEvent('pointermove', { ...mouse({ buttons: 0, clientX: 60, clientY: 20 }), bubbles: true }))
    expect(pointerInput.stylus).toBe(false)
  })
})

describe('Overlay: pen eraser end', () => {
  it('erases with the pen eraser, whatever the tool, not reaching the tool or the right-button eraser', async () => {
    const tool = spy()
    const eraser = spy()
    const penEraser = spy()
    const { svg, page } = mount({ tool: tool.handler, eraser: eraser.handler, penEraser: penEraser.handler, eraserCursor: 'cell' })
    const down = new PointerEvent('pointerdown', { ...eraserEnd(), bubbles: true, cancelable: true })
    page.dispatchEvent(down)
    expect(down.defaultPrevented).toBe(true)
    expect(svg.setPointerCapture).toHaveBeenCalledWith(7)
    await tick()
    expect(svg.style.cursor).toBe('cell')
    await fireEvent.pointerMove(svg, eraserEnd({ button: -1, clientX: 40 }))
    await fireEvent.pointerUp(svg, eraserEnd({ buttons: 0, clientX: 40 }))
    expect(penEraser.kinds()).toEqual(['down', 'move', 'up'])
    expect(penEraser.events[0][1].pdf).toEqual([10, 90])
    expect(tool.events).toEqual([])
    expect(eraser.events).toEqual([])
    expect(svg.style.cursor).toBe('copy')
  })

  it('works without a tool and without the right-button eraser (e.g. select or hand)', async () => {
    const penEraser = spy()
    const { svg } = mount({ tool: null, eraser: null, penEraser: penEraser.handler })
    await fireEvent.pointerDown(svg, eraserEnd())
    await fireEvent.pointerUp(svg, eraserEnd({ buttons: 0 }))
    expect(penEraser.kinds()).toEqual(['down', 'up'])
  })

  it('without a pen eraser the eraser end does nothing', async () => {
    const tool = spy()
    const { svg } = mount({ tool: tool.handler })
    await fireEvent.pointerDown(svg, eraserEnd())
    await fireEvent.pointerUp(svg, eraserEnd({ buttons: 0 }))
    expect(tool.events).toEqual([])
  })

  it('on Auto, the barrel button still acts as the right button (temporary eraser)', async () => {
    const eraser = spy()
    const penEraser = spy()
    const { svg } = mount({ tool: null, eraser: eraser.handler, penEraser: penEraser.handler, penButtons: AUTO })
    await fireEvent.pointerDown(svg, { pointerType: 'pen', button: 2, buttons: 2, pointerId: 7, clientX: 20, clientY: 20 })
    await fireEvent.pointerUp(svg, { pointerType: 'pen', button: 2, buttons: 0, pointerId: 7, clientX: 20, clientY: 20 })
    expect(eraser.kinds()).toEqual(['down', 'up'])
    expect(penEraser.events).toEqual([])
  })
  describe('with a text-selecting tool (marker text mode, underline, strike-out) and the side button on Auto', () => {
    const textTool = (): ToolHandler => ({ textSelection: () => ({ color: null }) })
    const side = (over: Record<string, unknown> = {}) => ({ pointerType: 'pen', button: 2, buttons: 2, pointerId: 7, clientX: 20, clientY: 20, ...over })

    it('the barrel button erases with the pen eraser, on the text too, and opens no page menu', async () => {
      const onpagemenu = vi.fn()
      const penEraser = spy()
      const { svg, page, text } = mount({ tool: textTool(), eraser: null, penEraser: penEraser.handler, penButtons: AUTO, onpagemenu })
      const unregister = registerTextLayer(text, { page: 0, toPdf: (x, y) => [x, y] })
      const bubbled = vi.fn()
      page.addEventListener('pointerdown', bubbled)
      await fireEvent.pointerDown(text, side())
      expect(bubbled).not.toHaveBeenCalled()
      await fireEvent.pointerMove(svg, side({ button: -1, clientX: 40 }))
      await fireEvent.pointerUp(svg, side({ buttons: 0, clientX: 40 }))
      expect(penEraser.kinds()).toEqual(['down', 'move', 'up'])
      await fireEvent.contextMenu(text, { clientX: 40, clientY: 20 })
      expect(onpagemenu).not.toHaveBeenCalled()
      unregister()
    })

    it('letting go of the barrel button with the tip still down ends the erase', async () => {
      const penEraser = spy()
      const { svg } = mount({ tool: textTool(), eraser: null, penEraser: penEraser.handler, penButtons: AUTO })
      await fireEvent.pointerDown(svg, side())
      await fireEvent.pointerMove(svg, side({ button: -1, buttons: 1, clientX: 40 }))
      expect(penEraser.kinds()).toEqual(['down', 'up'])
      // The barrel button's release brings a context menu: swallowed.
      expect(await fireEvent.contextMenu(svg, { clientX: 40, clientY: 20 })).toBe(false)
    })

    it('the mouse right button still unmarks on the text and opens the page menu on a click', async () => {
      const onpagemenu = vi.fn()
      const penEraser = spy()
      const { text } = mount({ tool: textTool(), eraser: null, penEraser: penEraser.handler, onpagemenu })
      const unregister = registerTextLayer(text, { page: 0, toPdf: (x, y) => [x, y] })
      await fireEvent.pointerDown(text, { button: 2, buttons: 2, pointerId: 1, clientX: 20, clientY: 20 })
      await fireEvent.pointerUp(text, { button: 2, buttons: 0, pointerId: 1, clientX: 20, clientY: 20 })
      expect(penEraser.events).toEqual([])
      await fireEvent.contextMenu(text, { clientX: 20, clientY: 20 })
      expect(onpagemenu).toHaveBeenCalledOnce()
      unregister()
    })
  })
})

describe('Overlay: pen buttons mapped in Settings', () => {
  const side = (over: Record<string, unknown> = {}) => ({ pointerType: 'pen', button: 2, buttons: 2, pointerId: 7, clientX: 20, clientY: 20, ...over })

  it('a button mapped to Lasso lassoes with the pen lasso, whatever the tool, with the lasso cursor', async () => {
    const tool = spy()
    const eraser = spy()
    const penEraser = spy()
    const penLasso = spy()
    const { svg, page } = mount({
      tool: tool.handler, eraser: eraser.handler, penEraser: penEraser.handler, penLasso: penLasso.handler,
      penButtons: { side: 'lasso', end: 'lasso' },
    })
    const down = new PointerEvent('pointerdown', { ...side(), bubbles: true, cancelable: true })
    page.dispatchEvent(down)
    expect(down.defaultPrevented).toBe(true)
    await tick()
    expect(svg.style.cursor).toBe('crosshair')
    await fireEvent.pointerMove(svg, side({ button: -1, clientX: 40 }))
    await fireEvent.pointerUp(svg, side({ buttons: 0, clientX: 40 }))
    // The eraser end too.
    await fireEvent.pointerDown(svg, eraserEnd())
    await fireEvent.pointerUp(svg, eraserEnd({ buttons: 0 }))
    expect(penLasso.kinds()).toEqual(['down', 'move', 'up', 'down', 'up'])
    expect(tool.events).toEqual([])
    expect(eraser.events).toEqual([])
    expect(penEraser.events).toEqual([])
    expect(svg.style.cursor).toBe('copy')
  })

  it('letting go of a side button mapped to Lasso with the tip still down ends the lasso, and no menu opens', async () => {
    const onpagemenu = vi.fn()
    const penLasso = spy()
    const { svg } = mount({ tool: null, penLasso: penLasso.handler, penButtons: { side: 'lasso', end: 'eraser' }, onpagemenu })
    await fireEvent.pointerDown(svg, side())
    await fireEvent.pointerMove(svg, side({ button: -1, buttons: 1, clientX: 40 }))
    expect(penLasso.kinds()).toEqual(['down', 'up'])
    expect(await fireEvent.contextMenu(svg, { clientX: 40, clientY: 20 })).toBe(false)
    expect(onpagemenu).not.toHaveBeenCalled()
  })

  it('a side button mapped to Eraser erases with the pen eraser with every tool, also those that open the page menu', async () => {
    const onpagemenu = vi.fn()
    const penEraser = spy()
    const { svg } = mount({ tool: spy().handler, eraser: null, penEraser: penEraser.handler, penButtons: { side: 'eraser', end: 'eraser' }, onpagemenu })
    await fireEvent.pointerDown(svg, side())
    await fireEvent.pointerUp(svg, side({ buttons: 0 }))
    expect(penEraser.kinds()).toEqual(['down', 'up'])
    await fireEvent.contextMenu(svg, { clientX: 20, clientY: 20 })
    expect(onpagemenu).not.toHaveBeenCalled()
  })

  it('a button mapped to Nothing does nothing: no tool, no eraser, no page menu', async () => {
    const onpagemenu = vi.fn()
    const tool = spy()
    const eraser = spy()
    const penEraser = spy()
    const { svg, page } = mount({
      tool: tool.handler, eraser: eraser.handler, penEraser: penEraser.handler, penButtons: { side: 'none', end: 'none' }, onpagemenu,
    })
    const bubbled = vi.fn()
    page.addEventListener('pointerdown', bubbled)
    await fireEvent.pointerDown(svg, side())
    await fireEvent.pointerUp(svg, side({ buttons: 0 }))
    await fireEvent.contextMenu(svg, { clientX: 20, clientY: 20 })
    await fireEvent.pointerDown(svg, eraserEnd({ button: 0 }))
    await fireEvent.pointerUp(svg, eraserEnd({ buttons: 0 }))
    expect(bubbled).not.toHaveBeenCalled()
    expect(tool.events).toEqual([])
    expect(eraser.events).toEqual([])
    expect(penEraser.events).toEqual([])
    expect(onpagemenu).not.toHaveBeenCalled()
  })

  it('the mouse right button is unaffected by the pen mapping', async () => {
    const eraser = spy()
    const penLasso = spy()
    const { svg } = mount({ tool: null, eraser: eraser.handler, penLasso: penLasso.handler, penButtons: { side: 'lasso', end: 'lasso' } })
    await fireEvent.pointerDown(svg, mouse({ button: 2, buttons: 2 }))
    await fireEvent.pointerUp(svg, mouse({ button: 2, buttons: 0 }))
    expect(eraser.kinds()).toEqual(['down', 'up'])
    expect(penLasso.events).toEqual([])
  })

  it('a press with the active tool reports itself (to drop the pen lasso selection); a pen-button press does not', async () => {
    const ontoolpress = vi.fn()
    const tool = spy()
    const { svg } = mount({ tool: tool.handler, penLasso: spy().handler, penButtons: { side: 'lasso', end: 'eraser' }, ontoolpress })
    await fireEvent.pointerDown(svg, side())
    await fireEvent.pointerUp(svg, side({ buttons: 0 }))
    expect(ontoolpress).not.toHaveBeenCalled()
    await fireEvent.pointerDown(svg, mouse())
    expect(ontoolpress).toHaveBeenCalledOnce()
    expect(tool.kinds()).toEqual(['down'])
  })
})

describe('Overlay: the pen lasso selection', () => {
  // Screen box [20, 40, 60, 80]; the rotate handle sits above it at (40, 18) (the bar goes below).
  const square: ShapeAnnotation = {
    id: 's', page: 0, sourceRef: null, modifiedAt: 't', author: 'A', kind: 'shape', shape: 'rect',
    rect: [10, 60, 30, 80], border: null, fill: { color: [0, 1, 0], opacity: 1 },
  }
  function mountGroup(props: Record<string, unknown> = {}) {
    const store = new AnnotationStore()
    store.load([square])
    const tool = spy()
    const penLasso = spy()
    const ontoolpress = vi.fn()
    const r = mount({ store, tool: tool.handler, penLasso: penLasso.handler, penGroup: true, selection: ['s'], ontoolpress, ...props })
    return { ...r, tool, penLasso, ontoolpress }
  }
  const on = { clientX: 40, clientY: 60 }
  const off = { clientX: 150, clientY: 150 }
  const pen = (over: Record<string, unknown> = {}) => ({ pointerType: 'pen', button: 0, buttons: 1, pointerId: 9, ...on, ...over })

  it('a finger on it moves it with the pen lasso: no scrolling, the tool neither used nor dropped', async () => {
    const { svg, page, tool, penLasso, ontoolpress } = mountGroup()
    const down = new PointerEvent('pointerdown', { ...touch(on), bubbles: true, cancelable: true })
    page.dispatchEvent(down)
    expect(down.defaultPrevented).toBe(true)
    expect(touchMovesSelection()).toBe(true)
    expect(svg.setPointerCapture).toHaveBeenCalledWith(3)
    await fireEvent.pointerMove(svg, touch({ clientX: 50, clientY: 60 }))
    await fireEvent.pointerUp(svg, touch({ buttons: 0, clientX: 50, clientY: 60 }))
    expect(penLasso.kinds()).toEqual(['down', 'move', 'up'])
    expect(penLasso.events[0][1].pdf).toEqual([20, 70])
    expect(tool.events).toEqual([])
    expect(ontoolpress).not.toHaveBeenCalled()
    expect(touchMovesSelection()).toBe(false)
  })

  it('also with finger drawing on; a finger elsewhere still goes to the tool', async () => {
    const { svg, tool, penLasso, ontoolpress } = mountGroup({ drawWithFinger: true })
    await fireEvent.pointerDown(svg, touch(on))
    await fireEvent.pointerUp(svg, touch({ buttons: 0, ...on }))
    expect(penLasso.kinds()).toEqual(['down', 'up'])
    expect(tool.events).toEqual([])
    await fireEvent.pointerDown(svg, touch({ pointerId: 4, ...off }))
    expect(tool.kinds()).toEqual(['down'])
    expect(ontoolpress).toHaveBeenCalledOnce()
    expect(touchMovesSelection()).toBe(false)
  })

  it('a finger on its rotate handle turns it with the pen lasso', async () => {
    const { svg, penLasso } = mountGroup()
    await fireEvent.pointerDown(svg, touch({ clientX: 40, clientY: 18 }))
    expect(penLasso.kinds()).toEqual(['down'])
  })

  it('a finger on a resize handle, also just outside the box, goes to the pen lasso', async () => {
    const { svg, penLasso } = mountGroup()
    await fireEvent.pointerDown(svg, touch({ clientX: 64, clientY: 84 }))
    expect(penLasso.kinds()).toEqual(['down'])
  })

  it('shows the resize cursor over a resize handle and while resizing', async () => {
    const { svg, rerender } = mountGroup({ penButtons: { side: 'lasso', end: 'eraser' } })
    const at = { clientX: 60, clientY: 80 }
    await fireEvent.pointerMove(svg, pen({ button: -1, buttons: 0, ...at }))
    expect(svg.style.cursor).toBe('nwse-resize')
    await fireEvent.pointerDown(svg, pen(at))
    await rerender({ hidden: new Set(['s']), previews: [{ ...square, rect: [10, 50, 40, 80] }] })
    expect(svg.style.cursor).toBe('nwse-resize')
  })

  it('the pen tip on it moves it too; outside it the tip draws with the tool', async () => {
    const { svg, page, tool, penLasso, ontoolpress } = mountGroup()
    const down = new PointerEvent('pointerdown', { ...pen(), bubbles: true, cancelable: true })
    page.dispatchEvent(down)
    expect(down.defaultPrevented).toBe(true)
    // Only a finger keeps the viewer from scrolling.
    expect(touchMovesSelection()).toBe(false)
    await fireEvent.pointerMove(svg, pen({ clientX: 50 }))
    await fireEvent.pointerUp(svg, pen({ buttons: 0, clientX: 50 }))
    expect(penLasso.kinds()).toEqual(['down', 'move', 'up'])
    expect(tool.events).toEqual([])
    expect(ontoolpress).not.toHaveBeenCalled()
    await fireEvent.pointerDown(svg, pen(off))
    expect(tool.kinds()).toEqual(['down'])
    expect(ontoolpress).toHaveBeenCalledOnce()
  })

  it("the mouse on it goes to the tool; so does the pen's eraser end", async () => {
    const penEraser = spy()
    const { svg, tool, penLasso } = mountGroup({ penEraser: penEraser.handler })
    await fireEvent.pointerDown(svg, mouse(on))
    await fireEvent.pointerUp(svg, mouse({ buttons: 0, ...on }))
    expect(tool.kinds()).toEqual(['down', 'up'])
    // An eraser end some drivers report as button 0 with buttons bit 32.
    await fireEvent.pointerDown(svg, eraserEnd({ button: 0, ...on }))
    expect(penLasso.events).toEqual([])
    expect(penEraser.kinds()).toEqual(['down'])
  })

  it("a finger on a selection that is not the pen lasso's is not taken", async () => {
    const { svg, penLasso } = mountGroup({ penGroup: false })
    await fireEvent.pointerDown(svg, touch(on))
    expect(penLasso.events).toEqual([])
  })

  it('a pinch cancels the move; a palm (pen in range) does not start one', async () => {
    const { svg, penLasso } = mountGroup()
    await fireEvent.pointerDown(svg, touch(on))
    await fireEvent.pointerMove(svg, touch({ clientX: 50, clientY: 60 }))
    cancelTouchGestures()
    expect(penLasso.kinds()).toEqual(['down', 'move', 'cancel'])
    expect(touchMovesSelection()).toBe(false)
    penHover('pointerover')
    await fireEvent.pointerDown(svg, touch({ pointerId: 4, ...on }))
    expect(penLasso.kinds()).toEqual(['down', 'move', 'cancel'])
  })

  it('hovering it with the pen shows the move cursor (rotate on the handle); elsewhere and with the mouse the tool cursor', async () => {
    const { svg } = mountGroup()
    const hover = (over: Record<string, unknown>) => fireEvent.pointerMove(svg, pen({ button: -1, buttons: 0, ...over }))
    await hover({})
    expect(svg.style.cursor).toBe('move')
    await hover({ clientX: 40, clientY: 18 })
    expect(svg.style.cursor).toBe(ROTATE_CURSOR)
    await hover(off)
    expect(svg.style.cursor).toBe('copy')
    await fireEvent.pointerMove(svg, mouse({ buttons: 0, ...on }))
    expect(svg.style.cursor).toBe('copy')
  })

  it("over a selection that is not the pen lasso's (the lasso tool's), only with the lasso button held: move cursor", async () => {
    const lasso = { ...spy().handler, groupSelection: true }
    const { svg } = mountGroup({ tool: lasso, penGroup: false, penButtons: { side: 'lasso', end: 'eraser' } })
    const hover = (over: Record<string, unknown>) => fireEvent.pointerMove(svg, pen({ button: -1, buttons: 0, ...over }))
    await hover({})
    expect(svg.style.cursor).toBe('copy')
    await hover({ buttons: 2 })
    expect(svg.style.cursor).toBe('move')
    await hover({ buttons: 2, clientX: 40, clientY: 18 })
    expect(svg.style.cursor).toBe(ROTATE_CURSOR)
    await hover({ buttons: 2, ...off })
    expect(svg.style.cursor).toBe('copy')
    // The eraser end is mapped to Eraser here.
    await hover({ buttons: 32 })
    expect(svg.style.cursor).toBe('copy')
  })

  it('while the pen lasso moves it, the cursor is the move cursor instead of the lasso crosshair', async () => {
    const { svg, rerender } = mountGroup({ penButtons: { side: 'lasso', end: 'eraser' } })
    await fireEvent.pointerDown(svg, pen({ button: 2, buttons: 2 }))
    expect(svg.style.cursor).toBe('crosshair')
    // The pen lasso hides what it moves (drawn as previews).
    await rerender({ hidden: new Set(['s']), previews: [{ ...square, rect: [15, 60, 35, 80] }] })
    expect(svg.style.cursor).toBe('move')
  })
})

describe('Overlay: draw with finger', () => {
  it('by default, touch does not reach the tool while pen and mouse do', async () => {
    const tool = spy()
    const { svg } = mount({ tool: tool.handler })
    await fireEvent.pointerDown(svg, touch())
    await fireEvent.pointerUp(svg, touch({ buttons: 0 }))
    expect(tool.events).toEqual([])
    await fireEvent.pointerDown(svg, { pointerType: 'pen', button: 0, buttons: 1, pointerId: 9, clientX: 20, clientY: 20 })
    await fireEvent.pointerUp(svg, { pointerType: 'pen', button: 0, buttons: 0, pointerId: 9, clientX: 20, clientY: 20 })
    await fireEvent.pointerDown(svg, mouse())
    await fireEvent.pointerUp(svg, mouse({ buttons: 0 }))
    expect(tool.kinds()).toEqual(['down', 'up', 'down', 'up'])
  })

  it('when enabled, touch reaches the tool and cancelTouchGestures cancels an active touch stroke', async () => {
    const tool = spy()
    const { svg } = mount({ tool: tool.handler, drawWithFinger: true })
    await fireEvent.pointerDown(svg, touch())
    await fireEvent.pointerMove(svg, touch({ clientX: 60 }))
    cancelTouchGestures()
    expect(tool.kinds()).toEqual(['down', 'move', 'cancel'])
    expect(svg.releasePointerCapture).toHaveBeenCalledWith(3)
  })
})

describe('Overlay: palm rejection', () => {
  it('without a pen, touch reaches the tool when drawWithFinger is enabled', async () => {
    const tool = spy()
    const { svg } = mount({ tool: tool.handler, drawWithFinger: true })
    await fireEvent.pointerDown(svg, touch())
    await fireEvent.pointerUp(svg, touch({ buttons: 0 }))
    expect(tool.kinds()).toEqual(['down', 'up'])
  })

  it('ignores touch while a pen is in range; the pen and the mouse still work', async () => {
    const tool = spy()
    const { svg } = mount({ tool: tool.handler, drawWithFinger: true })
    penHover('pointerover')
    await fireEvent.pointerDown(svg, touch())
    await fireEvent.pointerMove(svg, touch({ clientX: 60 }))
    await fireEvent.pointerUp(svg, touch({ buttons: 0 }))
    expect(tool.events).toEqual([])
    await fireEvent.pointerDown(svg, { pointerType: 'pen', button: 0, buttons: 1, pointerId: 9, clientX: 20, clientY: 20 })
    await fireEvent.pointerUp(svg, { pointerType: 'pen', button: 0, buttons: 0, pointerId: 9, clientX: 20, clientY: 20 })
    await fireEvent.pointerDown(svg, mouse())
    await fireEvent.pointerUp(svg, mouse({ buttons: 0 }))
    expect(tool.kinds()).toEqual(['down', 'up', 'down', 'up'])
  })

  it('accepts touch again once the pen leaves the window (out of hover range)', async () => {
    const tool = spy()
    const { svg } = mount({ tool: tool.handler, drawWithFinger: true })
    penHover()
    penHover('pointerout', { relatedTarget: null })
    await fireEvent.pointerDown(svg, touch())
    expect(tool.kinds()).toEqual(['down'])
  })

  it('moving between elements is not leaving range', async () => {
    const tool = spy()
    const { svg } = mount({ tool: tool.handler, drawWithFinger: true })
    penHover()
    penHover('pointerout', { relatedTarget: svg })
    await fireEvent.pointerDown(svg, touch())
    expect(tool.events).toEqual([])
  })

  it('accepts touch again when the pen has sent nothing for a second (missed out event)', async () => {
    const tool = spy()
    const { svg } = mount({ tool: tool.handler, drawWithFinger: true })
    const now = vi.spyOn(performance, 'now').mockReturnValue(1000)
    penHover()
    now.mockReturnValue(1900)
    await fireEvent.pointerDown(svg, touch())
    expect(tool.events).toEqual([])
    now.mockReturnValue(2100)
    await fireEvent.pointerDown(svg, touch({ pointerId: 4 }))
    expect(tool.kinds()).toEqual(['down'])
  })

  it('cancels a touch gesture in progress when a pen comes in range (the palm landed first)', async () => {
    const tool = spy()
    const { svg } = mount({ tool: tool.handler, drawWithFinger: true })
    await fireEvent.pointerDown(svg, touch())
    await fireEvent.pointerMove(svg, touch({ clientX: 60 }))
    penHover('pointerover')
    expect(tool.kinds()).toEqual(['down', 'move', 'cancel'])
    expect(svg.releasePointerCapture).toHaveBeenCalledWith(3)
    // The pen can draw right away.
    await fireEvent.pointerDown(svg, { pointerType: 'pen', button: 0, buttons: 1, pointerId: 9, clientX: 20, clientY: 20 })
    expect(tool.kinds()).toEqual(['down', 'move', 'cancel', 'down'])
  })

  it('a pen coming in range does not cancel a mouse gesture', async () => {
    const tool = spy()
    const { svg } = mount({ tool: tool.handler, drawWithFinger: true })
    await fireEvent.pointerDown(svg, mouse())
    penHover('pointerover')
    await fireEvent.pointerUp(svg, mouse({ buttons: 0 }))
    expect(tool.kinds()).toEqual(['down', 'up'])
  })

  it('keeps palm rejection active while a pen is pressed down even past the hover timeout', async () => {
    const tool = spy()
    const { svg } = mount({ tool: tool.handler, drawWithFinger: true })
    const now = vi.spyOn(performance, 'now').mockReturnValue(1000)
    penHover('pointerdown', { button: 0, buttons: 1 })
    // Past the 1s hover timeout while still pressed: palm is still rejected.
    now.mockReturnValue(3000)
    await fireEvent.pointerDown(svg, touch())
    expect(tool.events).toEqual([])
    // Once lifted, palm rejection stays for the timeout window and then releases.
    penHover('pointerup', { button: 0, buttons: 0 })
    now.mockReturnValue(4500)
    await fireEvent.pointerDown(svg, touch({ pointerId: 5 }))
    expect(tool.kinds()).toEqual(['down'])
  })
})
