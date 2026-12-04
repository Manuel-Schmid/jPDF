// @vitest-environment jsdom
import { render } from '@testing-library/svelte'
import { afterEach, describe, expect, it, vi } from 'vitest'
import SearchHighlights from '../../../src/core/viewer/SearchHighlights.svelte'
import type { PdfDoc } from '../../../src/core/viewer/pdfEngine'
import type { SearchHit } from '../../../src/core/viewer/search'
import { registerTextLayer } from '../../../src/core/viewer/textLayers'

function fakeDoc() {
  return {
    getPage: vi.fn(async () => ({
      rotate: 0,
      getViewport: ({ scale }: { scale: number }) => ({
        convertToViewportPoint: (x: number, y: number) => [x * scale, (100 - y) * scale],
      }),
    })),
  } as unknown as PdfDoc
}

describe('SearchHighlights', () => {
  it('draws each hit box in viewport coordinates, the current hit marked', async () => {
    const a: SearchHit = { page: 0, quads: [[0, 0, 10, 0, 10, 5, 0, 5]] }
    const b: SearchHit = { page: 0, quads: [[20, 0, 30, 0, 30, 5, 20, 5]] }
    const { container } = render(SearchHighlights, {
      props: { doc: fakeDoc(), pageNumber: 1, scale: 2, hits: [a, b], current: b },
    })
    await vi.waitFor(() => expect(container.querySelectorAll('polygon')).toHaveLength(2))
    const [pa, pb] = container.querySelectorAll('polygon')
    expect(pa.getAttribute('points')).toBe('0,200,20,200,20,190,0,190')
    expect(pa.classList.contains('current')).toBe(false)
    expect(pb.classList.contains('current')).toBe(true)
  })

  it('draws nothing on an empty page', async () => {
    const doc = fakeDoc()
    const { container } = render(SearchHighlights, {
      props: {
        doc,
        pageNumber: 1,
        entry: { kind: 'blank', width: 100, height: 100, rotate: 0 },
        scale: 1,
        hits: [{ page: 0, quads: [[0, 0, 1, 0, 1, 1, 0, 1]] }],
      },
    })
    await Promise.resolve()
    expect(container.querySelectorAll('polygon')).toHaveLength(0)
    expect(doc.getPage).not.toHaveBeenCalled()
  })
})

describe('SearchHighlights on the text layer', () => {
  const original = Range.prototype.getClientRects
  afterEach(() => {
    Range.prototype.getClientRects = original
    document.body.replaceChildren()
  })

  /** A page element with a text layer "as beans;" beside the search boxes (as in PageView). */
  function page() {
    Range.prototype.getClientRects = () =>
      [{ left: 30, top: 10, right: 80, bottom: 20 }] as unknown as DOMRectList
    const target = document.createElement('div')
    const layer = document.createElement('div')
    const span = document.createElement('span')
    span.textContent = 'as beans;'
    layer.append(span)
    target.append(layer)
    document.body.append(target)
    let loaded = () => {}
    const ready = new Promise<void>((r) => (loaded = r))
    const register = () =>
      registerTextLayer(layer, {
        page: 0,
        toPdf: (x, y) => [x, 100 - y],
        toClient: (x, y) => [x, 100 - y],
        prepareTextEdges: () => ready,
        textEdges: (_, from, to) => (from === 3 && to === 8 ? [[40, 85], [70, 85]] : null),
        textNode: (i) => (i === 0 ? (span.firstChild as Text) : null),
      })
    return { target, register, loaded: () => loaded() }
  }
  const hit: SearchHit = { page: 0, quads: [[0, 0, 10, 0, 10, 5, 0, 5]], parts: [{ item: 0, from: 3, to: 8 }] }
  const points = (el: Element) => el.querySelector('polygon')?.getAttribute('points')

  it('moves the boxes onto the letters, where a highlight of the text would be', async () => {
    const { target, register, loaded } = page()
    const unregister = register()
    render(SearchHighlights, { target, props: { doc: fakeDoc(), pageNumber: 1, scale: 1, hits: [{ ...hit }] } })
    // Estimated until the glyph positions are there.
    await vi.waitFor(() => expect(points(target)).toBe('0,100,10,100,10,95,0,95'))
    loaded()
    await vi.waitFor(() => expect(points(target)).toBe('40,10,70,10,70,20,40,20'))
    unregister()
  })

  it('does so too when the text layer comes later', async () => {
    const { target, register, loaded } = page()
    loaded()
    render(SearchHighlights, { target, props: { doc: fakeDoc(), pageNumber: 1, scale: 1, hits: [{ ...hit }] } })
    await vi.waitFor(() => expect(points(target)).toBe('0,100,10,100,10,95,0,95'))
    const unregister = register()
    await vi.waitFor(() => expect(points(target)).toBe('40,10,70,10,70,20,40,20'))
    unregister()
  })
})
