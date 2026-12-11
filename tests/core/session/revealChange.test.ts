import type { PageViewport } from 'pdfjs-dist'
import { describe, expect, it, vi } from 'vitest'
import { annotationKinds } from '../../../src/core/registry/annotationKinds'
import type { ChangeTarget } from '../../../src/core/session/history.svelte'
import type { Annotation, Rect } from '../../../src/core/session/model'
import { identityPages, type PageEntry } from '../../../src/core/session/pages'
import { revealChange, type RevealHost, type ViewportOf } from '../../../src/core/session/revealChange'
import { computeLayout, PAGE_GAP } from '../../../src/core/viewer/layout'
import type { PdfDoc } from '../../../src/core/viewer/pdfEngine'

// Bounds of a test annotation: its `rect`.
annotationKinds.register({ kind: 'square', bounds: (a) => (a as unknown as { rect: Rect }).rect } as never)

const W = 600, H = 800

/** 10 pages of 600×800 pt at scale 1; viewport 800×600 at `top`. */
function host(top = 0, left = 100) {
  const pages: PageEntry[] = identityPages(10)
  const h = {
    doc: {} as PdfDoc,
    pages,
    layout: computeLayout(pages.map(() => ({ width: W, height: H })), 1, pages.map((_, i) => (i === 4 ? 200 : 0))),
    scale: 1,
    scrollTop: top,
    scrollLeft: left,
    viewportW: 800,
    viewportH: 600,
    setScroll: vi.fn((t: number, l: number) => {
      h.scrollTop = t
      h.scrollLeft = l
    }),
  } satisfies RevealHost
  return h
}

/** A page viewport without rotation: y flipped. */
const flat = (scale: number) =>
  ({ convertToViewportPoint: (x: number, y: number) => [x * scale, (H - y) * scale] }) as unknown as PageViewport
const viewportOf: ViewportOf = async (_doc, _entry, scale) => flat(scale)

const square = (page: number, rect: Rect): ChangeTarget => ({
  kind: 'annotation',
  annotation: { id: 'x', page, kind: 'square', rect } as unknown as Annotation,
})

/** Content top of page `i` in host()'s layout. */
const topOf = (i: number) => host().layout.tops[i]

describe('revealChange', () => {
  it('scrolls to an annotation on an off-screen page (a third down, zoom unchanged)', async () => {
    const h = host()
    await revealChange(h, [square(6, [100, 700, 200, 750])], () => true, viewportOf)
    // Top of the box: 800 - 750 = 50 below the page top.
    expect(h.setScroll).toHaveBeenCalledWith(topOf(6) + 50 - 200, 100)
    expect(h.scale).toBe(1)
  })

  it('stays put when the annotation is on screen', async () => {
    const h = host()
    await revealChange(h, [square(0, [100, 700, 200, 750])], () => true, viewportOf)
    expect(h.setScroll).not.toHaveBeenCalled()
  })

  it('zoomed in on the same page: scrolls to an annotation outside the view', async () => {
    const h = host(0, 0)
    h.viewportW = 300
    h.viewportH = 200
    await revealChange(h, [square(0, [500, 700, 590, 750])], () => true, viewportOf)
    const [top, left] = h.setScroll.mock.calls[0]
    expect(top).toBe(0)
    expect(left).toBeGreaterThan(0)
  })

  it('a multi-page step stays put if one target is shown, else goes to the nearest', async () => {
    const h = host()
    await revealChange(h, [square(8, [0, 0, 10, 10]), square(0, [100, 700, 200, 750])], () => true, viewportOf)
    expect(h.setScroll).not.toHaveBeenCalled()
    await revealChange(h, [square(8, [0, 790, 10, 800]), square(3, [0, 790, 10, 800])], () => true, viewportOf)
    expect(h.setScroll).toHaveBeenCalledWith(topOf(3) - 200, 100)
  })

  it('pages: to the top edge of an off-screen page (clamped to the list), synchronously', () => {
    const h = host()
    void revealChange(h, [{ kind: 'page', page: 7 }])
    expect(h.setScroll).toHaveBeenCalledWith(topOf(7) - PAGE_GAP, 100)
    void revealChange(h, [{ kind: 'page', page: 99 }])
    expect(h.setScroll).toHaveBeenLastCalledWith(topOf(9) - PAGE_GAP, 100)
    h.setScroll.mockClear()
    void revealChange(h, [{ kind: 'page', page: 9 }])
    expect(h.setScroll).not.toHaveBeenCalled()
  })

  it('explanations: to the field below the page', () => {
    const h = host()
    void revealChange(h, [{ kind: 'explanation', page: 4 }])
    expect(h.setScroll).toHaveBeenCalledWith(topOf(4) + H - 200, 100)
  })

  it('drops a reveal superseded by another, or after a scroll, zoom or tab switch', async () => {
    const pending: (() => void)[] = []
    const slow: ViewportOf = (_d, _e, scale) => new Promise((r) => pending.push(() => r(flat(scale))))
    const far = [square(8, [0, 0, 10, 10])]

    let h = host()
    const first = revealChange(h, far, () => true, slow)
    const second = revealChange(h, [{ kind: 'page', page: 0 }])
    pending.splice(0).forEach((f) => f())
    await Promise.all([first, second])
    expect(h.setScroll).not.toHaveBeenCalled()

    for (const disturb of [
      (x: ReturnType<typeof host>) => (x.scrollTop = 50),
      (x: ReturnType<typeof host>) => (x.scale = 2),
    ]) {
      h = host()
      const p = revealChange(h, far, () => true, slow)
      disturb(h)
      pending.splice(0).forEach((f) => f())
      await p
      expect(h.setScroll).not.toHaveBeenCalled()
    }

    h = host()
    let current = true
    const p = revealChange(h, far, () => current, slow)
    current = false
    pending.splice(0).forEach((f) => f())
    await p
    expect(h.setScroll).not.toHaveBeenCalled()
  })

  it('falls back to the page when its viewport cannot be had', async () => {
    const h = host()
    await revealChange(h, [square(6, [0, 0, 10, 10])], () => true, async () => Promise.reject(new Error('gone')))
    expect(h.setScroll).toHaveBeenCalledWith(topOf(6) - PAGE_GAP, 100)
  })
})
