// @vitest-environment jsdom
import { fireEvent, render } from '@testing-library/svelte'
import type { PageViewport } from 'pdfjs-dist'
import { describe, expect, it, vi } from 'vitest'
import type { PagePointerEvent, ToolHandler } from '../../../src/core/registry/tools'
import { AnnotationStore } from '../../../src/core/session/store.svelte'
import Overlay from '../../../src/core/viewer/Overlay.svelte'

// Page 100pt tall at scale 2.
const vp = {
  scale: 2,
  width: 200,
  height: 200,
  convertToViewportPoint: (x: number, y: number) => [x * 2, (100 - y) * 2],
  convertToPdfPoint: (x: number, y: number) => [x / 2, 100 - y / 2],
} as unknown as PageViewport

function mount(tool: ToolHandler | null, rect = { left: 10, top: 20, width: 200, height: 200 }) {
  const r = render(Overlay, { props: { pageNumber: 3, scale: 2, store: new AnnotationStore(), viewport: vp, tool, cursor: 'crosshair' } })
  const svg = r.container.querySelector('svg')!
  svg.getBoundingClientRect = () => ({ ...rect, right: rect.left + rect.width, bottom: rect.top + rect.height, x: rect.left, y: rect.top }) as DOMRect
  const captured = new Set<number>()
  svg.setPointerCapture = vi.fn((id: number) => void captured.add(id))
  svg.releasePointerCapture = vi.fn((id: number) => void captured.delete(id))
  svg.hasPointerCapture = (id: number) => captured.has(id)
  return { ...r, svg }
}

function spyTool() {
  const events: [string, PagePointerEvent][] = []
  const tool: ToolHandler = {
    onPointerDown: (e) => void events.push(['down', e]),
    onPointerMove: (e) => void events.push(['move', e]),
    onPointerUp: (e) => void events.push(['up', e]),
    onPointerCancel: (e) => void events.push(['cancel', e]),
  }
  return { tool, events }
}

describe('Overlay pointer routing', () => {
  it('is click-through without a tool', () => {
    const { svg } = mount(null)
    expect(svg.classList.contains('interactive')).toBe(false)
  })

  it('forwards down/move/up with page, pdf and screen coordinates', async () => {
    const { tool, events } = spyTool()
    const { svg } = mount(tool)
    expect(svg.classList.contains('interactive')).toBe(true)
    expect(svg.style.cursor).toBe('crosshair')

    await fireEvent.pointerDown(svg, { button: 0, clientX: 30, clientY: 60, pointerId: 7 })
    expect(svg.setPointerCapture).toHaveBeenCalledWith(7)
    await fireEvent.pointerMove(svg, { clientX: 50, clientY: 60, pointerId: 7 })
    await fireEvent.pointerUp(svg, { clientX: 50, clientY: 80, pointerId: 7 })

    expect(events.map(([k]) => k)).toEqual(['down', 'move', 'up'])
    const [, down] = events[0]
    expect(down.page).toBe(2)
    expect(down.screen).toEqual([20, 40])
    expect(down.pdf).toEqual([10, 80])
    expect(down.vp).toBe(vp)
    expect(down.native.pointerId).toBe(7)
    expect(events[2][1].pdf).toEqual([20, 70])
  })

  it('ignores moves without a captured pointer and non-primary buttons', async () => {
    const { tool, events } = spyTool()
    const { svg } = mount(tool)
    await fireEvent.pointerMove(svg, { clientX: 50, clientY: 60, pointerId: 1 })
    await fireEvent.pointerDown(svg, { button: 2, clientX: 50, clientY: 60, pointerId: 1 })
    await fireEvent.pointerUp(svg, { clientX: 50, clientY: 60, pointerId: 1 })
    expect(events).toEqual([])
  })

  it('maps through a CSS-scaled box (zoom preview) to viewport units', async () => {
    const { tool, events } = spyTool()
    // Box shown at half size: 100 CSS px for a 200-unit viewport.
    const { svg } = mount(tool, { left: 0, top: 0, width: 100, height: 100 })
    await fireEvent.pointerDown(svg, { button: 0, clientX: 10, clientY: 10, pointerId: 1 })
    expect(events[0][1].screen).toEqual([10, 10])
    expect(events[0][1].pdf).toEqual([10, 90])
  })

  it('pointercancel cancels the gesture instead of committing it', async () => {
    const { tool, events } = spyTool()
    const { svg } = mount(tool)
    await fireEvent.pointerDown(svg, { button: 0, clientX: 30, clientY: 60, pointerId: 2 })
    await fireEvent.pointerCancel(svg, { clientX: 30, clientY: 60, pointerId: 2 })
    await fireEvent.pointerMove(svg, { clientX: 40, clientY: 60, pointerId: 2 })
    expect(events.map(([k]) => k)).toEqual(['down', 'cancel'])
    expect(events[1][1].page).toBe(2)
  })

  it('lost capture cancels, but not after pointerup', async () => {
    const { tool, events } = spyTool()
    const { svg } = mount(tool)
    await fireEvent.pointerDown(svg, { button: 0, clientX: 30, clientY: 60, pointerId: 3 })
    await fireEvent(svg, new PointerEvent('lostpointercapture', { pointerId: 3 }))
    expect(events.map(([k]) => k)).toEqual(['down', 'cancel'])

    await fireEvent.pointerDown(svg, { button: 0, clientX: 30, clientY: 60, pointerId: 4 })
    await fireEvent.pointerUp(svg, { clientX: 30, clientY: 60, pointerId: 4 })
    await fireEvent(svg, new PointerEvent('lostpointercapture', { pointerId: 4 }))
    expect(events.map(([k]) => k)).toEqual(['down', 'cancel', 'down', 'up'])
  })

  it('unmounting mid-gesture cancels it with the last position and releases capture', async () => {
    const { tool, events } = spyTool()
    const { svg, unmount } = mount(tool)
    await fireEvent.pointerDown(svg, { button: 0, clientX: 30, clientY: 60, pointerId: 5 })
    await fireEvent.pointerMove(svg, { clientX: 50, clientY: 60, pointerId: 5 })
    unmount()
    expect(events.map(([k]) => k)).toEqual(['down', 'move', 'cancel'])
    expect(events[2][1].screen).toEqual([40, 40])
    expect(svg.releasePointerCapture).toHaveBeenCalledWith(5)
  })

  it('a tool switch mid-gesture drops the gesture so the next press works', async () => {
    const a = spyTool()
    const b = spyTool()
    const { svg, rerender } = mount(a.tool)
    await fireEvent.pointerDown(svg, { button: 0, clientX: 30, clientY: 60, pointerId: 6 })
    await rerender({ tool: b.tool })
    // Dropped right away, not only on the next event.
    expect(svg.releasePointerCapture).toHaveBeenCalledWith(6)
    await fireEvent.pointerMove(svg, { clientX: 40, clientY: 60, pointerId: 6 })
    await fireEvent.pointerUp(svg, { clientX: 40, clientY: 60, pointerId: 6 })
    expect(a.events.map(([k]) => k)).toEqual(['down'])
    expect(b.events).toEqual([])
    await fireEvent.pointerDown(svg, { button: 0, clientX: 30, clientY: 60, pointerId: 7 })
    expect(b.events.map(([k]) => k)).toEqual(['down'])
  })

  it('registers its page frame (viewport and client origin) while mounted', () => {
    const frames = new Map()
    const r = render(Overlay, { props: { pageNumber: 3, scale: 2, store: new AnnotationStore(), viewport: vp, frames } })
    const svg = r.container.querySelector('svg')!
    svg.getBoundingClientRect = () => ({ left: 10, top: 20, width: 200, height: 200, right: 210, bottom: 220, x: 10, y: 20 }) as DOMRect
    expect(frames.get(2)!()).toEqual({ vp, origin: [10, 20] })
    r.unmount()
    expect(frames.has(2)).toBe(false)
  })

  it('re-sends the last pointer position as a move after a scroll when rescrollMoves is set', async () => {
    for (const rescrollMoves of [true, false]) {
      const { tool, events } = spyTool()
      const rect = { left: 10, top: 20, width: 200, height: 200 }
      const r = render(Overlay, { props: { pageNumber: 1, scale: 2, store: new AnnotationStore(), viewport: vp, tool, rescrollMoves } })
      const svg = r.container.querySelector('svg')!
      svg.getBoundingClientRect = () => ({ ...rect, right: rect.left + rect.width, bottom: rect.top + rect.height, x: rect.left, y: rect.top }) as DOMRect
      svg.setPointerCapture = vi.fn()
      await fireEvent.pointerDown(svg, { button: 0, clientX: 30, clientY: 60, pointerId: 1 })
      await fireEvent.pointerMove(svg, { clientX: 30, clientY: 80, pointerId: 1 })
      rect.top = -30
      await fireEvent.scroll(window)
      const moves = events.filter(([k]) => k === 'move')
      if (rescrollMoves) {
        expect(moves).toHaveLength(2)
        expect(moves[1][1].screen).toEqual([20, 110])
        expect(moves[1][1].native.clientY).toBe(80)
      } else {
        expect(moves).toHaveLength(1)
      }
      r.unmount()
    }
  })
})
