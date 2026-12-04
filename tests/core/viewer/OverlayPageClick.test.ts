// @vitest-environment jsdom
import { fireEvent, render } from '@testing-library/svelte'
import type { PageViewport } from 'pdfjs-dist'
import { describe, expect, it, vi } from 'vitest'
import type { ToolHandler } from '../../../src/core/registry/tools'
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

function mount(tool: ToolHandler | null = {}) {
  const onpageclick = vi.fn()
  const r = render(Overlay, {
    props: {
      pageNumber: 3,
      scale: 2,
      store: new AnnotationStore(),
      viewport: vp,
      tool,
      onpageclick,
    },
  })
  const svg = r.container.querySelector('svg')!
  svg.getBoundingClientRect = () =>
    ({ left: 0, top: 0, width: 200, height: 200, right: 200, bottom: 200, x: 0, y: 0 }) as DOMRect
  svg.setPointerCapture = vi.fn()
  svg.releasePointerCapture = vi.fn()
  svg.hasPointerCapture = () => false
  // Something else on the page (the text layer), reached when the overlay passes input through.
  const text = document.createElement('span')
  r.container.appendChild(text)
  return { svg, text, onpageclick, container: r.container }
}

describe('Overlay onpageclick', () => {
  it('reports a stationary left click with its page (0-based) and PDF point', async () => {
    const { svg, onpageclick } = mount()
    await fireEvent.pointerDown(svg, { button: 0, clientX: 30, clientY: 60, pointerId: 1 })
    await fireEvent.pointerUp(svg, { button: 0, clientX: 31, clientY: 61, pointerId: 1 })
    expect(onpageclick).toHaveBeenCalledOnce()
    const [page, at] = onpageclick.mock.calls[0]
    expect(page).toBe(2)
    expect(at.pdf).toEqual([15.5, 69.5])
    expect(at.vp).toBe(vp)
  })

  it('also reports a click that went to the text layer, without a tool', async () => {
    const { text, onpageclick } = mount(null)
    await fireEvent.pointerDown(text, { button: 0, clientX: 30, clientY: 60, pointerId: 1 })
    await fireEvent.pointerUp(text, { button: 0, clientX: 30, clientY: 60, pointerId: 1 })
    expect(onpageclick).toHaveBeenCalledOnce()
  })

  it('ignores drags, right clicks, cancelled presses and other pointers', async () => {
    const { svg, onpageclick } = mount()
    await fireEvent.pointerDown(svg, { button: 0, clientX: 30, clientY: 60, pointerId: 1 })
    await fireEvent.pointerUp(svg, { button: 0, clientX: 40, clientY: 60, pointerId: 1 })
    await fireEvent.pointerDown(svg, {
      button: 2,
      buttons: 2,
      clientX: 30,
      clientY: 60,
      pointerId: 2,
    })
    await fireEvent.pointerUp(svg, { button: 2, clientX: 30, clientY: 60, pointerId: 2 })
    await fireEvent.pointerDown(svg, { button: 0, clientX: 30, clientY: 60, pointerId: 3 })
    await fireEvent.pointerCancel(svg, { clientX: 30, clientY: 60, pointerId: 3 })
    await fireEvent.pointerUp(svg, { button: 0, clientX: 30, clientY: 60, pointerId: 3 })
    await fireEvent.pointerDown(svg, { button: 0, clientX: 30, clientY: 60, pointerId: 4 })
    await fireEvent.pointerUp(svg, { button: 0, clientX: 30, clientY: 60, pointerId: 5 })
    expect(onpageclick).not.toHaveBeenCalled()
  })

  it('ignores clicks in a text box editor', async () => {
    const { container, onpageclick } = mount()
    const editor = document.createElement('textarea')
    container.appendChild(editor)
    await fireEvent.pointerDown(editor, { button: 0, clientX: 30, clientY: 60, pointerId: 1 })
    await fireEvent.pointerUp(editor, { button: 0, clientX: 30, clientY: 60, pointerId: 1 })
    expect(onpageclick).not.toHaveBeenCalled()
  })
})
