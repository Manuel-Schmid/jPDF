// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { SETTLE_MS } from '../../../src/core/viewer/gpuReset.svelte'
import { requestThumbnail, thumbnailCache } from '../../../src/core/viewer/thumbnails'
import { fakeRenderDoc } from './fakeDoc'

let getContext: ReturnType<typeof vi.fn>
let n = 0

beforeEach(() => {
  // jsdom has no 2D context: one that names its canvas is enough here.
  getContext = vi.fn(function (this: HTMLCanvasElement) {
    return { canvas: this }
  })
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(getContext as never)
})
afterEach(() => vi.restoreAllMocks())

describe('thumbnail renders', () => {
  it('render on a software canvas, though documents are opened for GPU canvases (#358)', async () => {
    const { doc, renders } = fakeRenderDoc(1)
    const req = requestThumbnail(doc as never, `t${++n}`, 0, true, 128)
    await vi.waitFor(() => expect(renders).toHaveLength(1))
    const page = await doc.getPage(1)
    const params = page.render.mock.calls[0][0] as unknown as { canvas: unknown; canvasContext: { canvas: HTMLCanvasElement } }
    expect(params.canvas).toBeNull()
    expect(getContext).toHaveBeenCalledWith('2d', { alpha: false, willReadFrequently: true })
    renders[0].finish()
    expect(await req.promise).toBe(params.canvasContext.canvas)
  })

  it('are all dropped after a GPU reset', async () => {
    const id = `t${++n}`
    const { doc, renders } = fakeRenderDoc(1)
    const req = requestThumbnail(doc as never, id, 0, true, 128)
    await vi.waitFor(() => expect(renders).toHaveLength(1))
    renders[0].finish()
    const canvas = await req.promise
    expect(thumbnailCache.size).toBeGreaterThan(0)
    canvas.dispatchEvent(new Event('contextlost'))
    await vi.waitFor(() => expect(thumbnailCache.size).toBe(0), { timeout: SETTLE_MS * 4 })
    // Asked again, it renders anew.
    requestThumbnail(doc as never, id, 0, true, 128)
    await vi.waitFor(() => expect(renders).toHaveLength(2))
    renders[1].finish()
  })

  it('are not cached when their canvas was lost while they rendered', async () => {
    const { doc, renders } = fakeRenderDoc(1)
    const setSpy = vi.spyOn(thumbnailCache, 'set')
    const req = requestThumbnail(doc as never, `t${++n}`, 0, true, 128)
    await vi.waitFor(() => expect(renders).toHaveLength(1))
    const page = await doc.getPage(1)
    const { canvasContext } = page.render.mock.calls[0][0] as unknown as { canvasContext: { canvas: HTMLCanvasElement } }
    canvasContext.canvas.dispatchEvent(new Event('contextlost'))
    renders[0].finish()
    await req.promise
    expect(setSpy).not.toHaveBeenCalled()
    await new Promise((r) => setTimeout(r, SETTLE_MS + 10))
  })
})
