// @vitest-environment jsdom
import { render } from '@testing-library/svelte'
import type { PageViewport } from 'pdfjs-dist'
import { afterEach, describe, expect, it, vi } from 'vitest'
import '../../../src/annotations'
import type { PagePointerEvent, ToolHandler } from '../../../src/core/registry/tools'
import { AnnotationStore } from '../../../src/core/session/store.svelte'
import Overlay from '../../../src/core/viewer/Overlay.svelte'
import { LONG_PRESS_MS, trackLongPress } from '../../../src/ui/longPress'

// Page 100pt tall at scale 2.
const vp = {
  scale: 2,
  rotation: 0,
  width: 200,
  height: 200,
  convertToViewportPoint: (x: number, y: number) => [x * 2, (100 - y) * 2],
  convertToPdfPoint: (x: number, y: number) => [x / 2, 100 - y / 2],
} as unknown as PageViewport

const eraser: ToolHandler = {}

function mount(props: Record<string, unknown>) {
  const r = render(Overlay, {
    props: { pageNumber: 1, scale: 2, store: new AnnotationStore(), viewport: vp, ...props },
  })
  const svg = r.container.querySelector('svg')!
  const page = svg.parentElement!
  svg.getBoundingClientRect = () =>
    ({ left: 0, top: 0, width: 200, height: 200, right: 200, bottom: 200, x: 0, y: 0 }) as DOMRect
  svg.setPointerCapture = vi.fn()
  svg.releasePointerCapture = vi.fn()
  svg.hasPointerCapture = () => false
  const text = document.createElement('div')
  page.append(text)
  return { svg, page, text }
}

const touch = (type: string, over: Record<string, unknown> = {}) =>
  new PointerEvent(type, {
    pointerType: 'touch',
    pointerId: 1,
    isPrimary: true,
    button: 0,
    buttons: 1,
    clientX: 20,
    clientY: 40,
    bubbles: true,
    cancelable: true,
    ...over,
  })

let dispose: (() => void) | null = null
afterEach(() => {
  dispose?.()
  dispose = null
  vi.useRealTimers()
})

/** Holds a finger on `el` until the long-press fires. */
function longPress(el: Element) {
  vi.useFakeTimers()
  dispose = trackLongPress(window)
  el.dispatchEvent(touch('pointerdown'))
  vi.advanceTimersByTime(LONG_PRESS_MS)
  el.dispatchEvent(touch('pointerup', { buttons: 0 }))
}

describe('Overlay: finger long-press opens the page menu', () => {
  it.each(['pen', 'shape', 'eraser'])(
    'opens it with a drawing tool (%s) active, finger drawing off',
    () => {
      const onpagemenu = vi.fn()
      const { text } = mount({ tool: {}, eraser, drawWithFinger: false, onpagemenu })
      longPress(text)
      expect(onpagemenu).toHaveBeenCalledWith(0, 20, 40, { pdf: [10, 80], vp, onSelection: false })
    },
  )

  it('lets the tool select what is under the finger first (selection actions)', () => {
    const order: string[] = []
    const onContextMenu = vi.fn((e: PagePointerEvent) => {
      order.push(`tool on page ${e.page}`)
      return true
    })
    const onpagemenu = vi.fn(
      (...args: unknown[]) =>
        void order.push(`menu ${(args[3] as { onSelection: boolean }).onSelection}`),
    )
    const { text } = mount({ tool: { onContextMenu }, eraser, onpagemenu })
    longPress(text)
    expect(order).toEqual(['tool on page 0', 'menu true'])
  })

  it('a mouse right-click with a drawing tool still opens no menu (it erases)', () => {
    const onpagemenu = vi.fn()
    const { page } = mount({ tool: {}, eraser, onpagemenu })
    page.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }))
    expect(onpagemenu).not.toHaveBeenCalled()
  })

  it('with finger drawing on and a drawing tool, a held finger keeps drawing: no menu', () => {
    const onpagemenu = vi.fn()
    const events: string[] = []
    const tool: ToolHandler = {
      onPointerDown: () => void events.push('down'),
      onPointerCancel: () => void events.push('cancel'),
    }
    const { svg, page } = mount({ tool, eraser, drawWithFinger: true, onpagemenu })
    expect(page.hasAttribute('data-finger-draws')).toBe(true)
    longPress(svg)
    expect(onpagemenu).not.toHaveBeenCalled()
    expect(events).toEqual(['down'])
    // A native touch menu does not interrupt it either.
    page.dispatchEvent(touch('contextmenu'))
    expect(onpagemenu).not.toHaveBeenCalled()
  })

  it('with finger drawing on and a non-drawing tool, the finger gesture is dropped and the menu opens', () => {
    const onpagemenu = vi.fn()
    const events: string[] = []
    const tool: ToolHandler = {
      onPointerDown: () => void events.push('down'),
      onPointerUp: () => void events.push('up'),
      onPointerCancel: () => void events.push('cancel'),
    }
    const { svg, page } = mount({ tool, eraser: null, drawWithFinger: true, onpagemenu })
    expect(page.hasAttribute('data-finger-draws')).toBe(false)
    longPress(svg)
    expect(events).toEqual(['down', 'cancel'])
    expect(onpagemenu).toHaveBeenCalledOnce()
  })
})
