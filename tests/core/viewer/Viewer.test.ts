// @vitest-environment jsdom
import { fireEvent, render } from '@testing-library/svelte'
import { tick } from 'svelte'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fakeRenderDoc } from './fakeDoc'

const mocks = vi.hoisted(() => ({ doc: null as unknown, touchMovesSelection: false }))
vi.mock('../../../src/core/viewer/Overlay.svelte', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  touchMovesSelection: () => mocks.touchMovesSelection,
}))
vi.mock('../../../src/core/ipc/api', () => ({
  openPdf: async () => new ArrayBuffer(8),
  readDocument: async () => ({ annotations: [], explanations: [] }),
  removeBlankPdf: async () => {},
  loadSettings: async () => null,
  saveSettings: async () => {},
}))
vi.mock('../../../src/core/viewer/pdfEngine', () => ({ loadPdf: async () => mocks.doc }))

import { DocumentSession } from '../../../src/core/session/session.svelte'
import Viewer from '../../../src/core/viewer/Viewer.svelte'
import { renderCache } from '../../../src/core/viewer/renderCache'
import { settings } from '../../../src/core/settings/settings.svelte'
import { eraserCursor } from '../../../src/tools/eraser'

// jsdom has no layout: give elements a writable scroll position and a no-op ResizeObserver.
const scrollProps = ['scrollTop', 'scrollLeft'] as const
beforeEach(() => {
  for (const prop of scrollProps) {
    Object.defineProperty(HTMLElement.prototype, prop, {
      configurable: true,
      get(this: Record<string, number>) {
        return this[`_${prop}`] ?? 0
      },
      set(this: Record<string, number>, v: number) {
        this[`_${prop}`] = v
      },
    })
  }
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} })
})
afterEach(() => {
  for (const prop of scrollProps) delete (HTMLElement.prototype as unknown as Record<string, unknown>)[prop]
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

describe('Viewer', () => {
  it('a toolbar over the right edge narrows the scroll area, not the page layout', async () => {
    const size = (name: string, of: (el: HTMLElement) => number) =>
      vi.spyOn(HTMLElement.prototype, name as 'offsetWidth', 'get').mockImplementation(function (this: HTMLElement) {
        return of(this)
      })
    // The page area is 1000 wide; the viewer gives up 52 of it while covered, and 10 for its scrollbar.
    const viewerW = (el: HTMLElement) => (el.classList.contains('covered-right') ? 948 : 1000)
    size('offsetWidth', viewerW)
    for (const [prop, of] of [
      ['clientWidth', (el: HTMLElement) => (el.classList.contains('viewer') ? viewerW(el) - 10 : 1000)],
      ['clientHeight', () => 600],
    ] as const) {
      Object.defineProperty(HTMLElement.prototype, prop, { configurable: true, get(this: HTMLElement) { return of(this) } })
    }
    const { doc } = fakeRenderDoc(1)
    mocks.doc = doc
    const session = await DocumentSession.open('C:/docs/v.pdf')
    await session.pageSizesLoaded
    try {
      const r = render(Viewer, { props: { session } })
      await tick()
      expect(session.viewportW).toBe(990)
      await r.rerender({ covered: 'right' })
      expect(r.container.querySelector('.viewer')!.classList.contains('covered-right')).toBe(true)
      expect(session.viewportW).toBe(990)
    } finally {
      delete (HTMLElement.prototype as unknown as Record<string, unknown>).clientWidth
      delete (HTMLElement.prototype as unknown as Record<string, unknown>).clientHeight
      await session.dispose()
    }
  })

  it('a tool that works beside the pages (laser) gets background presses and shows its cursor there', async () => {
    const { doc } = fakeRenderDoc(1)
    mocks.doc = doc
    const session = await DocumentSession.open('C:/docs/v.pdf')
    await session.pageSizesLoaded
    const down = vi.fn()
    const background = { down, move: vi.fn(), up: vi.fn(), cancel: vi.fn() }
    try {
      const r = render(Viewer, { props: { session, tool: { ephemeral: true, background }, cursor: 'crosshair' } })
      await tick()
      const viewer = r.container.querySelector<HTMLElement>('.viewer')!
      expect(viewer.style.cursor).toBe('crosshair')
      // The laser layer is there while the tool is.
      expect(r.container.querySelector('svg.laser-trail')).not.toBeNull()
      viewer.setPointerCapture = () => {}
      const content = r.container.querySelector<HTMLElement>('.content')!
      content.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0, pointerId: 1, pointerType: 'mouse' }))
      expect(down).toHaveBeenCalledOnce()

      // Other tools: no cursor of theirs on the background, presses there go nowhere, no laser layer.
      await r.rerender({ tool: {}, cursor: 'crosshair' })
      expect(viewer.style.cursor).toBe('')
      expect(r.container.querySelector('svg.laser-trail')).toBeNull()
      content.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0, pointerId: 2, pointerType: 'mouse' }))
      expect(down).toHaveBeenCalledOnce()
    } finally {
      await session.dispose()
    }
  })

  it("erasing with the right button shows the cursor of the toolbar eraser's settings", async () => {
    const { doc } = fakeRenderDoc(1)
    mocks.doc = doc
    const page = await doc.getPage(1)
    const sized = page.getViewport
    const convertToPdfPoint = (x: number, y: number) => [x, y]
    page.getViewport = (o) => ({ ...sized(o), scale: o.scale, convertToPdfPoint })
    const session = await DocumentSession.open('C:/docs/v.pdf')
    await session.pageSizesLoaded
    const toolbar = settings.data.toolbar
    const partial = { mode: 'partial', diameter: 20 } as const
    settings.data.toolbar = [{ instanceId: 'e', type: 'eraser', settings: partial }]
    try {
      const { container } = render(Viewer, { props: { session, eraser: {} } })
      session.setViewport(800, 600)
      const svg = await vi.waitFor(() => {
        const el = container.querySelector<SVGSVGElement>('svg.overlay[viewBox]')
        expect(el).not.toBeNull()
        return el!
      })
      svg.setPointerCapture = () => {}
      await fireEvent.pointerDown(svg, { button: 2, buttons: 2, pointerId: 1 })
      expect(svg.style.cursor).toBe(eraserCursor(partial))
    } finally {
      settings.data.toolbar = toolbar
      await session.dispose()
    }
  })

  it('renders only pages in range and cancels renders of pages that leave it', async () => {
    const { doc, renders } = fakeRenderDoc(20)
    mocks.doc = doc
    const session = await DocumentSession.open('C:/docs/v.pdf')
    await session.pageSizesLoaded
    const setSpy = vi.spyOn(renderCache, 'set')
    const { container } = render(Viewer, { props: { session } })
    session.setViewport(800, 600)
    await tick()
    // Viewport 0–600 shows page 1; overscan adds page 2.
    await vi.waitFor(() => expect(renders.map((r) => r.page).sort()).toEqual([1, 2]))
    expect(container.querySelectorAll('.page')).toHaveLength(2)

    session.goToPage(10)
    await tick()
    expect(renders.filter((r) => r.page <= 2).every((r) => r.cancel.mock.calls.length === 1)).toBe(true)
    await vi.waitFor(() => expect(renders.map((r) => r.page)).toContain(10))
    const pages = [...container.querySelectorAll('.page')]
    expect(pages.length).toBeGreaterThan(0)
    expect(pages.length).toBeLessThanOrEqual(4)
    expect(setSpy).not.toHaveBeenCalled()
    await session.dispose()
  })

  it('animates a page flip with a transform on the pages and stops it on user input', async () => {
    const { doc } = fakeRenderDoc(5)
    mocks.doc = doc
    const session = await DocumentSession.open('C:/docs/v.pdf')
    await session.pageSizesLoaded
    const anims: { keyframes: Keyframe[]; cancel: ReturnType<typeof vi.fn> }[] = []
    Object.defineProperty(HTMLElement.prototype, 'animate', {
      configurable: true,
      value(keyframes: Keyframe[]) {
        const a = { keyframes, cancel: vi.fn(), onfinish: null }
        anims.push(a)
        return a
      },
    })
    try {
      const { container } = render(Viewer, { props: { session } })
      session.setViewport(800, 600)
      await tick()
      const viewer = container.querySelector('.viewer') as HTMLElement
      const pages = container.querySelector('.pages') as HTMLElement

      // The view jumps to the end at once; the pages animate from the old view.
      session.flipPage(1, 10_000)
      await tick()
      expect(viewer.scrollTop).toBe(session.scrollTop)
      expect(anims).toHaveLength(1)
      expect(anims[0].keyframes[0].transform).toMatch(/scale\((?!1\))/)
      expect(session.flipAnimation).toBeNull()
      session.flipPage(1, 20_000)
      await tick()
      expect(viewer.scrollTop).toBe(session.scrollTop)
      expect(anims).toHaveLength(2)
      expect(anims[0].cancel).toHaveBeenCalled()

      // A held key jumps: the running animation stops, no new one starts.
      session.flipPage(1, 20_050)
      await tick()
      expect(anims[1].cancel).toHaveBeenCalled()
      expect(anims).toHaveLength(2)

      // The wheel stops a running animation.
      session.flipPage(-1, 40_000)
      await tick()
      expect(anims).toHaveLength(3)
      pages.dispatchEvent(new WheelEvent('wheel', { deltaY: 10, bubbles: true }))
      expect(anims[2].cancel).toHaveBeenCalled()
    } finally {
      delete (HTMLElement.prototype as unknown as Record<string, unknown>).animate
      await session.dispose()
    }
  })

  it('keeps the page a cross-page drag started on mounted', async () => {
    const { doc } = fakeRenderDoc(20)
    mocks.doc = doc
    const session = await DocumentSession.open('C:/docs/v.pdf')
    await session.pageSizesLoaded
    const { container, rerender } = render(Viewer, { props: { session } })
    session.setViewport(800, 600)
    await tick()
    expect(container.querySelectorAll('.page')).toHaveLength(2)
    await rerender({ session, crossDrag: { page: 15 } })
    expect(container.querySelectorAll('.page')).toHaveLength(3)
    // The page the element is on now stays mounted too.
    await rerender({ session, crossDrag: { page: 15, at: 17 } })
    expect(container.querySelectorAll('.page')).toHaveLength(4)
    await rerender({ session, crossDrag: null })
    expect(container.querySelectorAll('.page')).toHaveLength(2)
    await session.dispose()
  })

  it('zooms on pinch and Ctrl + mouse wheel; Ctrl + two-finger scroll scrolls instead', async () => {
    const { doc } = fakeRenderDoc(5)
    mocks.doc = doc
    const session = await DocumentSession.open('C:/docs/v.pdf')
    await session.pageSizesLoaded
    const { container, unmount } = render(Viewer, { props: { session } })
    session.setViewport(800, 600)
    await tick()
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    try {
      const viewer = container.querySelector('.viewer')!
      const zoomSpy = vi.spyOn(session, 'zoomTo')
      const wheel = (deltaY = -10, deltaX = 0) => {
        const e = new WheelEvent('wheel', { ctrlKey: true, deltaY, deltaX, bubbles: true, cancelable: true })
        viewer.dispatchEvent(e)
        return e
      }

      // Pinch: WebView2 sets ctrlKey on the wheel event without Ctrl held.
      expect(wheel().defaultPrevented).toBe(true)
      vi.advanceTimersByTime(200)
      expect(zoomSpy).toHaveBeenCalledTimes(1)

      // Ctrl + two-finger scroll: cancelled (no UI zoom), scrolls as if Ctrl weren't held.
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Control', ctrlKey: true }))
      const top = viewer.scrollTop
      const left = viewer.scrollLeft
      expect(wheel(30, 12).defaultPrevented).toBe(true)
      expect(viewer.scrollTop).toBe(top + 30)
      expect(viewer.scrollLeft).toBe(left + 12)
      vi.advanceTimersByTime(200)
      expect(zoomSpy).toHaveBeenCalledTimes(1)

      // Ctrl + mouse wheel: a notch-sized delta still zooms.
      expect(wheel(-100).defaultPrevented).toBe(true)
      vi.advanceTimersByTime(200)
      expect(zoomSpy).toHaveBeenCalledTimes(2)

      window.dispatchEvent(new KeyboardEvent('keyup', { key: 'Control', ctrlKey: false }))
    } finally {
      vi.useRealTimers()
    }
    unmount()
    await session.dispose()
  })

  it('zooms on a macOS touchpad pinch (gesture events) around the pointer, committed when it ends', async () => {
    const { doc } = fakeRenderDoc(5)
    mocks.doc = doc
    const session = await DocumentSession.open('C:/docs/v.pdf')
    await session.pageSizesLoaded
    const { container, unmount } = render(Viewer, { props: { session } })
    session.setViewport(800, 600)
    await tick()
    const viewer = container.querySelector('.viewer')!
    const zoomSpy = vi.spyOn(session, 'zoomTo')
    const gesture = (type: string, scale: number) => {
      const e = new Event(type, { bubbles: true, cancelable: true })
      Object.assign(e, { scale, clientX: 200, clientY: 150 })
      viewer.dispatchEvent(e)
      return e
    }
    const before = session.scale

    expect(gesture('gesturestart', 1).defaultPrevented).toBe(true)
    gesture('gesturechange', 1.5)
    // A Ctrl+wheel during the gesture (should WebKit send both) doesn't zoom twice.
    const wheel = new WheelEvent('wheel', { ctrlKey: true, deltaY: -50, bubbles: true, cancelable: true })
    viewer.dispatchEvent(wheel)
    expect(wheel.defaultPrevented).toBe(true)
    gesture('gesturechange', 2)
    await tick()
    // Previewed, not committed, while the fingers are down.
    expect(zoomSpy).not.toHaveBeenCalled()
    expect(container.querySelector<HTMLElement>('.previewing')?.style.transform).toBe('scale(2)')

    gesture('gestureend', 2)
    expect(zoomSpy).toHaveBeenCalledOnce()
    expect(zoomSpy.mock.calls[0][0]).toBeCloseTo(before * 2)
    expect(zoomSpy.mock.calls[0][1]).toEqual({ x: 200, y: 150 })
    unmount()
    await session.dispose()
  })

  it('pinch-zooms and pans from a centred, unscrolled page without scrolling until the fingers lift', async () => {
    // A page narrower than the view: no horizontal scroll room at the start.
    const { doc } = fakeRenderDoc(1, { width: 300, height: 400 })
    mocks.doc = doc
    const session = await DocumentSession.open('C:/docs/v.pdf')
    await session.pageSizesLoaded
    const { container, unmount } = render(Viewer, { props: { session } })
    session.setViewport(800, 600)
    session.zoomTo(1)
    session.setScroll(0, 0)
    await tick()
    const viewer = container.querySelector('.viewer') as HTMLElement
    const pages = () => container.querySelector<HTMLElement>('.pages')!
    const finger = (id: number, x: number, y = 200) => ({ identifier: id, clientX: x, clientY: y })
    const dispatchTouch = (type: string, list: ReturnType<typeof finger>[]) => {
      const e = new Event(type, { bubbles: true, cancelable: true })
      Object.defineProperty(e, 'touches', { value: Object.assign([...list], { item: (i: number) => list[i] ?? null }) })
      viewer.dispatchEvent(e)
      return e
    }

    // Fingers 200 px apart around (400, 200); jsdom puts the viewer at (0, 0).
    expect(dispatchTouch('touchstart', [finger(1, 300), finger(2, 500)]).defaultPrevented).toBe(true)
    // Spread to 600 px (zoom 3) with the midpoint 100 px right: at zoom 3 the
    // document point under (400, 200) can move at most 66 px right (scroll 0).
    dispatchTouch('touchmove', [finger(1, 200), finger(2, 800)])
    await tick()
    expect(pages().style.transform).toBe('translate(66px, 0px) scale(3)')
    expect(pages().style.transformOrigin).toBe('400px 200px')
    // Back 50 px left of the start: inside the range, followed 1:1.
    dispatchTouch('touchmove', [finger(1, 50), finger(2, 650)])
    await tick()
    expect(pages().style.transform).toBe('translate(-50px, 0px) scale(3)')
    // Panning never scrolled the (old-sized) content.
    expect(viewer.scrollLeft).toBe(0)
    expect(viewer.scrollTop).toBe(0)

    dispatchTouch('touchend', [])
    await tick()
    expect(session.scale).toBe(3)
    // The point that was under (400, 200) ends under the fingers at (350, 200):
    // page 900 px wide at left 16, the point 450 px into it.
    expect(session.scrollLeft).toBeCloseTo(16 + 450 - 350)
    expect(viewer.scrollLeft).toBeCloseTo(116)
    expect(pages().style.transform).toBe('')
    unmount()
    await session.dispose()
  })

  it('touchPan scrolls for fingers when drawWithFinger is off, but ignores stylus and palm while pen is in range', async () => {
    const { doc } = fakeRenderDoc(5)
    mocks.doc = doc
    const session = await DocumentSession.open('C:/docs/v.pdf')
    await session.pageSizesLoaded
    const { container, unmount } = render(Viewer, { props: { session } })
    session.setViewport(800, 600)
    await tick()
    const viewer = container.querySelector('.viewer') as HTMLElement
    const zoomSpy = vi.spyOn(session, 'zoomTo')

    type TouchLike = { identifier: number; clientX: number; clientY: number; touchType?: string }
    const dispatchTouch = (type: string, list: TouchLike[]) => {
      const e = new Event(type, { bubbles: true, cancelable: true })
      const touchList = Object.assign([...list], { item: (i: number) => list[i] ?? null })
      Object.defineProperty(e, 'touches', { value: touchList })
      viewer.dispatchEvent(e)
      return e
    }
    const penEvent = (type: string, over: Record<string, unknown> = {}) => {
      document.body.dispatchEvent(new PointerEvent(type, { pointerType: 'pen', pointerId: 9, bubbles: true, ...over }))
    }

    // 1. Normal finger pan scrolls when no pen is in range.
    viewer.scrollTop = 100
    viewer.scrollLeft = 50
    dispatchTouch('touchstart', [{ identifier: 1, clientX: 200, clientY: 200, touchType: 'direct' }])
    expect(dispatchTouch('touchmove', [{ identifier: 1, clientX: 180, clientY: 160, touchType: 'direct' }]).defaultPrevented).toBe(true)
    expect(viewer.scrollLeft).toBe(70)
    expect(viewer.scrollTop).toBe(140)
    dispatchTouch('touchend', [])

    // 2. Stylus touchType never triggers touchPan.
    dispatchTouch('touchstart', [{ identifier: 2, clientX: 200, clientY: 200, touchType: 'stylus' }])
    expect(dispatchTouch('touchmove', [{ identifier: 2, clientX: 150, clientY: 120, touchType: 'stylus' }]).defaultPrevented).toBe(false)
    expect(viewer.scrollLeft).toBe(70)
    expect(viewer.scrollTop).toBe(140)
    dispatchTouch('touchend', [])

    // 3. While pen is in range, resting palm touches neither pan nor pinch.
    penEvent('pointerover')
    dispatchTouch('touchstart', [{ identifier: 3, clientX: 200, clientY: 200, touchType: 'direct' }])
    expect(dispatchTouch('touchmove', [{ identifier: 3, clientX: 150, clientY: 120, touchType: 'direct' }]).defaultPrevented).toBe(false)
    expect(viewer.scrollLeft).toBe(70)
    expect(viewer.scrollTop).toBe(140)
    expect(dispatchTouch('touchstart', [
      { identifier: 3, clientX: 150, clientY: 120, touchType: 'direct' },
      { identifier: 4, clientX: 250, clientY: 220, touchType: 'direct' },
    ]).defaultPrevented).toBe(false)
    dispatchTouch('touchend', [])
    expect(zoomSpy).not.toHaveBeenCalled()

    // 4. Pen leaving range re-enables finger pan; pen entering mid-pan cancels it.
    penEvent('pointerout', { relatedTarget: null })
    dispatchTouch('touchstart', [{ identifier: 5, clientX: 200, clientY: 200, touchType: 'direct' }])
    expect(dispatchTouch('touchmove', [{ identifier: 5, clientX: 190, clientY: 185, touchType: 'direct' }]).defaultPrevented).toBe(true)
    expect(viewer.scrollLeft).toBe(80)
    expect(viewer.scrollTop).toBe(155)
    penEvent('pointerdown', { button: 0, buttons: 1 })
    expect(dispatchTouch('touchmove', [{ identifier: 5, clientX: 150, clientY: 120, touchType: 'direct' }]).defaultPrevented).toBe(false)
    expect(viewer.scrollLeft).toBe(80)
    expect(viewer.scrollTop).toBe(155)
    dispatchTouch('touchend', [])
    penEvent('pointerup', { button: 0, buttons: 0 })
    penEvent('pointerout', { relatedTarget: null })

    // 5. A finger moving the pen lasso's selection (its pointerdown came first) does not pan.
    mocks.touchMovesSelection = true
    try {
      dispatchTouch('touchstart', [{ identifier: 6, clientX: 200, clientY: 200, touchType: 'direct' }])
      expect(dispatchTouch('touchmove', [{ identifier: 6, clientX: 150, clientY: 120, touchType: 'direct' }]).defaultPrevented).toBe(false)
      expect(viewer.scrollLeft).toBe(80)
      expect(viewer.scrollTop).toBe(155)
      dispatchTouch('touchend', [])
    } finally {
      mocks.touchMovesSelection = false
    }

    unmount()
    await session.dispose()
  })
})
