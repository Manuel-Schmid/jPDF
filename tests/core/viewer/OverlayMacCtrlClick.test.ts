// @vitest-environment jsdom
import { fireEvent, render } from '@testing-library/svelte'
import type { PageViewport } from 'pdfjs-dist'
import { describe, expect, it, vi } from 'vitest'

// The whole file runs as on a Mac, where Ctrl-click means right-click.
vi.mock('../../../src/core/platform', async (importOriginal) => {
  const real = await importOriginal<typeof import('../../../src/core/platform')>()
  return { ...real, isMac: true, isPrimaryPress: (e: MouseEvent) => real.isPrimaryPress(e, true) }
})

import type { ToolHandler } from '../../../src/core/registry/tools'
import { AnnotationStore } from '../../../src/core/session/store.svelte'
import Overlay from '../../../src/core/viewer/Overlay.svelte'

const vp = {
  scale: 2,
  width: 200,
  height: 200,
  convertToViewportPoint: (x: number, y: number) => [x * 2, (100 - y) * 2],
  convertToPdfPoint: (x: number, y: number) => [x / 2, 100 - y / 2],
} as unknown as PageViewport

function mount() {
  const downs: string[] = []
  const tool: ToolHandler = { onPointerDown: () => void downs.push('down') }
  const r = render(Overlay, { props: { pageNumber: 1, scale: 2, store: new AnnotationStore(), viewport: vp, tool, cursor: 'crosshair' } })
  const svg = r.container.querySelector('svg')!
  svg.getBoundingClientRect = () => ({ left: 0, top: 0, width: 200, height: 200, right: 200, bottom: 200, x: 0, y: 0 }) as DOMRect
  svg.setPointerCapture = vi.fn()
  svg.releasePointerCapture = vi.fn()
  svg.hasPointerCapture = () => false
  return { svg, downs }
}

describe('Overlay on macOS', () => {
  it('a Ctrl-click with the mouse does not start the tool (the context menu follows)', async () => {
    const { svg, downs } = mount()
    await fireEvent.pointerDown(svg, { button: 0, ctrlKey: true, pointerType: 'mouse', clientX: 30, clientY: 60, pointerId: 1 })
    expect(downs).toEqual([])
    expect(svg.setPointerCapture).not.toHaveBeenCalled()
  })

  it('a plain click, or a pen press with Ctrl, still starts it', async () => {
    const { svg, downs } = mount()
    await fireEvent.pointerDown(svg, { button: 0, pointerType: 'mouse', clientX: 30, clientY: 60, pointerId: 2 })
    await fireEvent.pointerUp(svg, { clientX: 30, clientY: 60, pointerId: 2 })
    await fireEvent.pointerDown(svg, { button: 0, ctrlKey: true, pointerType: 'pen', clientX: 30, clientY: 60, pointerId: 3 })
    expect(downs).toEqual(['down', 'down'])
  })
})
