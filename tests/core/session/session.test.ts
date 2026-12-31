import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  doc: null as unknown,
  annotations: [] as unknown[] | Error,
  explanations: [] as unknown[] | undefined,
  bookmarks: undefined as boolean[] | undefined,
  removeBlankPdf: vi.fn(async () => {}),
}))
vi.mock('../../../src/core/ipc/api', () => ({
  openPdf: vi.fn(async () => new ArrayBuffer(8)),
  readDocument: vi.fn(async () => {
    if (mocks.annotations instanceof Error) throw mocks.annotations
    return { annotations: mocks.annotations, explanations: mocks.explanations ?? [], bookmarks: mocks.bookmarks }
  }),
  removeBlankPdf: mocks.removeBlankPdf,
}))
vi.mock('../../../src/core/viewer/pdfEngine', () => ({ loadPdf: async () => mocks.doc }))

/** Fake doc; getPage(i) resolves with sizes[i-1], or waits on `gate` for pages > 1. */
function fakeDoc(sizes: { width: number; height: number }[], gate?: Promise<void>) {
  return {
    numPages: sizes.length,
    destroyed: false,
    getPage: vi.fn(async (i: number) => {
      if (i > 1 && gate) await gate
      return { getViewport: () => sizes[i - 1] }
    }),
    suppressAnnotations: vi.fn(),
    destroy: vi.fn(async () => {}),
  }
}
const uniform = Array.from({ length: 4 }, () => ({ width: 600, height: 800 }))

import { DocumentSession } from '../../../src/core/session/session.svelte'
import { openPdf } from '../../../src/core/ipc/api'
import { toasts } from '../../../src/ui/toasts.svelte'
import { renderCache } from '../../../src/core/viewer/renderCache'
import { FIT_MARGIN, PAGE_GAP, centredScroll, fitPageScale, pageLeft } from '../../../src/core/viewer/layout'
import { FLIP_ANIMATION_MS, FLIP_REPEAT_MS } from '../../../src/core/session/session.svelte'

// 4 pages of 600x800 pt. At scale 1: tops 16, 832, 1648, 2464; totalHeight 3280.
let s: DocumentSession
beforeEach(async () => {
  mocks.annotations = []
  mocks.doc = fakeDoc(uniform)
  s = await DocumentSession.open('C:/docs/a.pdf')
  await s.pageSizesLoaded
  s.setViewport(1000, 500)
})

describe('DocumentSession view state', () => {
  it('lays pages out at the current scale', () => {
    expect(s.layout.tops).toEqual([16, 832, 1648, 2464])
    s.zoomTo(2)
    expect(s.layout.tops[1]).toBe(16 + 1600 + 16)
  })

  it('fitWidth fits the widest page into the viewport', () => {
    s.fitWidth()
    expect(s.scale).toBeCloseTo((1000 - 2 * PAGE_GAP) / 600)
  })

  it('fitPage fits the current page whole and centres it, staying on that page', () => {
    s.goToPage(3)
    s.fitPage()
    const fit = (500 - 2 * FIT_MARGIN) / 800
    expect(s.scale).toBeCloseTo(fit)
    expect(s.currentPage).toBe(3)
    expect(s.scrollTop).toBeCloseTo(centredScroll(s.layout, 2, 1000, 500).top)
    // Fitted already: a second press changes nothing.
    const top = s.scrollTop
    s.fitPage()
    expect([s.scale, s.scrollTop, s.currentPage]).toEqual([fit, top, 3])
  })

  it('scrollBy moves the scroll position and never goes negative', () => {
    s.setScroll(100, 50)
    s.scrollBy(20, -30)
    expect([s.scrollTop, s.scrollLeft]).toEqual([70, 70])
    s.scrollBy(-500, -500)
    expect([s.scrollTop, s.scrollLeft]).toEqual([0, 0])
  })

  it('initView fits a portrait first page whole, at the top, once', () => {
    s.initView()
    expect(s.scale).toBeCloseTo((500 - 2 * PAGE_GAP) / 800)
    expect(s.scrollTop).toBe(0)
    expect(s.scrollLeft).toBe(0)
    s.zoomTo(1)
    s.initView()
    expect(s.scale).toBe(1)
  })

  it('currentView is null before initView, then gives the page, the fraction into it and the scale', () => {
    expect(s.currentView()).toBeNull()
    s.initView()
    s.zoomTo(2)
    // Page 3 at scale 2: top 16 + 2 * (1600 + 16) = 3248, height 1600.
    s.setScroll(3248 + 400, 0)
    expect(s.currentView()).toEqual({ page: 3, offset: 0.25, scale: 2 })
  })

  it('initView restores an initialView: same scale and position in the page, page centred', () => {
    s.initialView = { page: 3, offset: 0.25, scale: 2 }
    s.initView()
    expect(s.scale).toBe(2)
    expect(s.scrollTop).toBe(3248 + 400)
    expect(s.currentPage).toBe(3)
    const l = s.layout
    expect(s.scrollLeft).toBe(Math.max(0, pageLeft(l, 2, 1000) - (1000 - l.widths[2]) / 2))
    expect(s.currentView()).toEqual({ page: 3, offset: 0.25, scale: 2 })
  })

  it('initView ignores an initialView past the last page (the file changed) and fits the first page', () => {
    s.initialView = { page: 9, offset: 0, scale: 2 }
    s.initView()
    expect(s.scale).toBeCloseTo((500 - 2 * PAGE_GAP) / 800)
    expect(s.scrollTop).toBe(0)
  })

  it('initView clamps a restored position to the end of the document', () => {
    s.initialView = { page: 4, offset: 0.9, scale: 1 }
    s.initView()
    expect(s.scrollTop).toBe(s.layout.totalHeight - 500)
  })

  it('initView fits a landscape first page to the width', async () => {
    mocks.doc = fakeDoc(Array.from({ length: 2 }, () => ({ width: 800, height: 600 })))
    const session = await DocumentSession.open('C:/docs/wide.pdf')
    await session.pageSizesLoaded
    session.setViewport(1000, 500)
    session.initView()
    expect(session.scale).toBeCloseTo((1000 - 2 * PAGE_GAP) / 800)
  })

  it('zoomTo clamps the scale and keeps the anchor point fixed', () => {
    s.setScroll(900, 0) // y=900+250=1150 lies on page 2, 318 pt below its top
    s.zoomTo(2, { x: 500, y: 250 })
    expect(s.scale).toBe(2)
    expect(s.scrollTop).toBe(1632 + 318 * 2 - 250)
    s.zoomTo(100)
    expect(s.scale).toBe(8)
    s.zoomTo(0.001)
    expect(s.scale).toBe(0.1)
  })

  it('zoomTo defaults the anchor to the viewport centre', () => {
    s.setScroll(900, 0)
    s.zoomTo(2)
    expect(s.scrollTop).toBe(1632 + 318 * 2 - 250)
  })

  it('setScroll tracks currentPage at a third of the viewport', () => {
    expect(s.currentPage).toBe(1)
    s.setScroll(832 - 166, 0) // 666 + 166.7 = 832.7, past page 2's top
    expect(s.currentPage).toBe(2)
    s.setScroll(500, 0)
    expect(s.currentPage).toBe(1)
  })

  it('goToPage scrolls to the page top and sets currentPage', () => {
    s.goToPage(2)
    expect(s.scrollTop).toBe(832 - PAGE_GAP)
    expect(s.currentPage).toBe(2)
  })

  it('goToPage clamps to the last scroll position but still reports the requested page', () => {
    s.setViewport(1000, 1200)
    s.goToPage(4)
    expect(s.scrollTop).toBe(3280 - 1200)
    expect(s.currentPage).toBe(4)
    // The scroll event that echoes the programmatic scroll keeps the page.
    s.setScroll(3280 - 1200, 0)
    expect(s.currentPage).toBe(4)
    // A real user scroll recomputes it.
    s.setScroll(100, 0)
    expect(s.currentPage).toBe(1)
  })

  it('goToPage with an offset scrolls to that point below the page top (link destinations)', () => {
    s.goToPage(2, 100)
    expect(s.scrollTop).toBe(832 + 100 - PAGE_GAP)
    expect(s.currentPage).toBe(2)
  })

  it('goToPage clamps out-of-range page numbers', () => {
    s.goToPage(0)
    expect(s.currentPage).toBe(1)
    s.goToPage(99)
    expect(s.currentPage).toBe(4)
  })

  describe('flipPage', () => {
    // 600x800 pages in a 1000x500 view: they fit whole at (500 - 2 * FIT_MARGIN) / 800.
    const fit = (500 - 2 * FIT_MARGIN) / 800
    const centredTop = (i: number) => centredScroll(s.layout, i, 1000, 500).top

    it('first fits the current page when it is not fully visible, then moves on', () => {
      s.flipPage(1, 10_000)
      expect(s.scale).toBeCloseTo(fit)
      expect(s.currentPage).toBe(1)
      expect(s.scrollTop).toBeCloseTo(centredTop(0))
      // Zoomed out: the animation starts from the old view, scaled up again.
      expect(s.flipAnimation?.ms).toBe(FLIP_ANIMATION_MS)
      expect(s.flipAnimation!.a).toBeCloseTo(1 / fit)
      const before = s.scrollTop
      s.flipPage(1, 20_000)
      expect(s.currentPage).toBe(2)
      const top = centredTop(1)
      expect(s.scrollTop).toBeCloseTo(top)
      // Same zoom: the animation only slides the pages up from where they were.
      expect(s.flipAnimation).toEqual({ a: 1, x: 0, y: top - before, ms: FLIP_ANIMATION_MS })
      s.flipPage(-1, 30_000)
      expect(s.currentPage).toBe(1)
    })

    it('does nothing before the first or past the last page', () => {
      s.flipPage(1, 10_000)
      s.flipPage(-1, 20_000)
      expect(s.currentPage).toBe(1)
      expect(s.scrollTop).toBeCloseTo(centredTop(0))
      for (let t = 30_000; t < 80_000; t += 10_000) s.flipPage(1, t)
      expect(s.currentPage).toBe(4)
      const top = s.scrollTop
      s.flipPage(1, 90_000)
      expect([s.currentPage, s.scrollTop]).toEqual([4, top])
    })

    it('jumps without animation when flips follow each other quickly (held key)', () => {
      s.flipPage(1, 10_000)
      s.flipPage(1, 20_000)
      s.flipPage(1, 20_000 + FLIP_REPEAT_MS - 1)
      expect(s.currentPage).toBe(3)
      expect(s.flipAnimation).toBeNull()
    })

    it('refits the current page after the user scrolled part of it out of view', () => {
      s.flipPage(1, 10_000)
      s.flipPage(1, 20_000)
      s.setScroll(s.scrollTop + 100, 0)
      expect(s.currentPage).toBe(2)
      s.flipPage(1, 30_000)
      expect(s.currentPage).toBe(2)
      expect(s.scrollTop).toBeCloseTo(centredTop(1))
    })

    it('continues from the flipped-to page even where the top third of the view is above it', async () => {
      // Strips 800x100: fitted to the width they are much lower than a third of the view.
      mocks.doc = fakeDoc(Array.from({ length: 4 }, () => ({ width: 800, height: 100 })))
      const strips = await DocumentSession.open('C:/docs/strips.pdf')
      await strips.pageSizesLoaded
      strips.setViewport(1000, 500)
      // Page 1 is fully visible already: the first flip moves on.
      strips.flipPage(1, 10_000)
      expect(strips.currentPage).toBe(2)
      // The scroll event echoing the flip keeps the page.
      strips.setScroll(strips.scrollTop, strips.scrollLeft)
      expect(strips.currentPage).toBe(2)
      strips.flipPage(1, 30_000)
      expect(strips.currentPage).toBe(3)
      strips.flipPage(-1, 40_000)
      expect(strips.currentPage).toBe(2)
    })

    it('makes the page smaller to fit its explanation field', () => {
      s.noTextPages = new Set([s.pages[1]])
      s.flipPage(1, 10_000)
      s.flipPage(1, 20_000)
      expect(s.currentPage).toBe(2)
      expect(s.scale).toBeCloseTo(fitPageScale({ width: 600, height: 800 }, s.fieldExtras[1], 1000, 500))
      expect(s.scale).toBeLessThan(fit)
    })

    it('moves on from a fully visible page, fitting its neighbour', () => {
      s.zoomTo(0.25)
      s.setScroll(0, 0)
      s.flipPage(1, 10_000)
      expect(s.currentPage).toBe(2)
      expect(s.scale).toBeCloseTo(fit)
    })
  })

  it('dispose evicts the session from the render cache', async () => {
    const spy = vi.spyOn(renderCache, 'evictPrefix')
    await s.dispose()
    expect(spy).toHaveBeenCalledWith(`${s.id}:`)
  })
})

describe('DocumentSession jump history', () => {
  beforeEach(() => {
    s.initView()
  })

  it('Back returns to the exact place before goToPage (zoom and horizontal scroll included), Forward to the target', () => {
    s.zoomTo(2)
    s.setScroll(1000, 40)
    const before = s.currentView()
    s.goToPage(3, 50)
    const target = { view: s.currentView(), top: s.scrollTop }
    s.zoomTo(1)
    expect(s.goBack()).toBe(true)
    expect(s.currentView()).toEqual(before)
    expect([s.scrollTop, s.scrollLeft]).toEqual([1000, 40])
    expect(s.goForward()).toBe(true)
    expect(s.scale).toBe(1)
    expect(s.currentPage).toBe(3)
    expect(s.goForward()).toBe(false)
    expect(s.goBack()).toBe(true)
    expect(s.goBack()).toBe(false)
    expect(s.goForward()).toBe(true)
    expect(s.currentView()?.page).toBe(target.view?.page)
  })

  it('a new jump after going back clears Forward', () => {
    s.goToPage(3)
    s.goBack()
    s.goToPage(2)
    expect(s.goForward()).toBe(false)
    expect(s.goBack()).toBe(true)
    expect(s.currentPage).toBe(1)
  })

  it('records nothing for ordinary scrolling, zooming, a jump that stays put or page flips', () => {
    s.goToPage(1) // already there (initView left the top of the document)
    s.setScroll(700, 0)
    s.zoomTo(1.5)
    s.flipPage(1, 10_000)
    s.flipPage(1, 20_000)
    s.scrollToPage(4)
    expect(s.goBack()).toBe(false)
  })

  it('Back after page flips returns to before the last jump, not the last flip', () => {
    const start = s.currentView()
    s.goToPage(2)
    s.flipPage(1, 10_000)
    s.flipPage(1, 20_000)
    s.goBack()
    expect(s.currentView()).toEqual(start)
  })

  it('a remembered place past the last page goes to the last page (pages deleted since)', () => {
    s.goToPage(4)
    s.goToPage(1)
    s.deletePage(3)
    expect(s.goBack()).toBe(true)
    expect(s.currentPage).toBe(3)
  })
})

describe('DocumentSession lazy page sizes', () => {
  const mixed = [
    { width: 600, height: 800 },
    { width: 600, height: 1000 },
    { width: 800, height: 600 },
    { width: 600, height: 800 },
  ]

  it('open resolves after page 1 only, then fills real sizes in the background', async () => {
    let release!: () => void
    const doc = fakeDoc(mixed, new Promise<void>((r) => (release = r)))
    mocks.doc = doc
    const session = await DocumentSession.open('C:/docs/b.pdf')
    expect(doc.getPage.mock.calls.map((c) => c[0])).toEqual([1])
    expect(session.pageSizes).toEqual(Array.from({ length: 4 }, () => mixed[0]))
    release()
    await session.pageSizesLoaded
    expect(session.pageSizes).toEqual(mixed)
    expect(session.layout.tops).toEqual([16, 832, 1848, 2464])
  })

  it('keeps the current page anchored when sizes above it change', async () => {
    let release!: () => void
    mocks.doc = fakeDoc(mixed, new Promise<void>((r) => (release = r)))
    const session = await DocumentSession.open('C:/docs/c.pdf')
    session.setViewport(1000, 500)
    session.setScroll(1648 + 100, 0) // page 3, 100 px below its top
    expect(session.currentPage).toBe(3)
    release()
    await session.pageSizesLoaded
    expect(session.scrollTop).toBe(1848 + 100)
    expect(session.currentPage).toBe(3)
  })

  it('keeps the first page centred when a wider page loads after initView', async () => {
    let release!: () => void
    const sizes = [{ width: 600, height: 800 }, { width: 2400, height: 800 }]
    mocks.doc = fakeDoc(sizes, new Promise<void>((r) => (release = r)))
    const session = await DocumentSession.open('C:/docs/e.pdf')
    session.setViewport(1000, 500)
    session.initView()
    const pageCentre = () =>
      session.layout.widths[0] / 2 + pageLeft(session.layout, 0, 1000) - session.scrollLeft
    expect(pageCentre()).toBeCloseTo(500)
    release()
    await session.pageSizesLoaded
    expect(session.layout.maxWidth + 2 * PAGE_GAP).toBeGreaterThan(1000)
    expect(pageCentre()).toBeCloseTo(500)
  })

  it('stops filling once disposed', async () => {
    let release!: () => void
    mocks.doc = fakeDoc(mixed, new Promise<void>((r) => (release = r)))
    const session = await DocumentSession.open('C:/docs/d.pdf')
    await session.dispose()
    release()
    await session.pageSizesLoaded
    expect(session.pageSizes).toEqual(Array.from({ length: 4 }, () => mixed[0]))
  })
})

describe('DocumentSession.open annotations', () => {
  const ink = (id: string, sourceRef: string | null) => ({
    kind: 'ink', id, page: 0, sourceRef, modifiedAt: '2026-11-18T10:00:00Z', author: 'JuliePDF',
    strokes: [[[0, 0], [10, 10]]], color: [1, 0, 0], width: 2, opacity: 1, blend: 'normal', role: 'pen',
  })

  it('loads the file annotations into the store, clean', async () => {
    mocks.annotations = [ink('a', '10R'), ink('b', '12R')]
    mocks.doc = fakeDoc(uniform)
    const session = await DocumentSession.open('C:/docs/e.pdf')
    expect(session.store.all().map((a) => a.id)).toEqual(['a', 'b'])
    expect(session.dirty).toBe(false)
    expect(session.store.changedSince()).toEqual([])
  })

  it('suppresses the loaded sourceRefs in pdf.js', async () => {
    mocks.annotations = [ink('a', '10R'), ink('b', '12R3')]
    const doc = fakeDoc(uniform)
    mocks.doc = doc
    await DocumentSession.open('C:/docs/f.pdf')
    expect(doc.suppressAnnotations.mock.calls.flatMap((c) => [...(c[0] as Iterable<string>)])).toEqual(['10R', '12R3'])
  })

  it('opens without annotations when they cannot be read', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    mocks.annotations = new Error('InvalidPdf')
    mocks.doc = fakeDoc(uniform)
    const session = await DocumentSession.open('C:/docs/g.pdf')
    expect(session.store.all()).toEqual([])
    expect(error).toHaveBeenCalled()
    expect(toasts.items.at(-1)).toMatchObject({
      message: 'Annotations in this file could not be loaded',
      kind: 'warning',
    })
    error.mockRestore()
  })

  it('a file that cannot be opened at all gives no warning about its annotations', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    const show = vi.spyOn(toasts, 'show')
    mocks.annotations = new Error('NotFound')
    vi.mocked(openPdf).mockRejectedValueOnce(new Error('NotFound'))
    await expect(DocumentSession.open('C:/docs/gone.pdf')).rejects.toThrow('NotFound')
    await new Promise((r) => setTimeout(r, 0))
    expect(show).not.toHaveBeenCalled()
    show.mockRestore()
    error.mockRestore()
  })

  it('anchorView.resized resolves on a viewport size change only', async () => {
    const { resized } = s.anchorView()
    let done = false
    void resized.then(() => (done = true))
    s.setViewport(1000, 500)
    await Promise.resolve()
    expect(done).toBe(false)
    s.setViewport(1000, 900)
    await Promise.resolve()
    expect(done).toBe(true)
  })

  it('anchorView restores the page position after a resize clamped the scroll', () => {
    s.goToPage(4)
    const top = s.scrollTop // 2780: the bottom at viewport height 500
    const { restore } = s.anchorView()
    s.setViewport(1000, 900)
    s.setScroll(2380, 0) // the browser clamped it to the new maximum
    restore()
    expect(s.scrollTop).toBe(top)
  })

  it('anchorView skips the restore after the user scrolled', () => {
    s.goToPage(3)
    const { restore } = s.anchorView()
    s.setViewport(1000, 900)
    s.scrollBy(0, 300) // user scroll
    const moved = s.scrollTop
    restore()
    expect(s.scrollTop).toBe(moved)
  })

  it('anchorView is scale independent: a zoom in between keeps the same fraction of the page', () => {
    s.goToPage(3)
    s.scrollBy(0, 200) // 200 pt into the page area above the page top (16pt gap), at scale 1
    const before = (s.scrollTop - s.layout.tops[2]) / 800
    const { restore } = s.anchorView()
    s.zoomTo(2)
    s.setScroll(0, 0) // viewer moved elsewhere
    restore()
    expect((s.scrollTop - s.layout.tops[2]) / (800 * s.scale)).toBeCloseTo(before, 5)
    expect(s.currentPage).toBe(3)
  })

  it('wraps freetext lines on load to the box width on screen (page rotation aware)', async () => {
    const ft = (id: string, page: number, rect: number[]) => ({
      kind: 'freetext', id, page, sourceRef: '20R', modifiedAt: '', author: '', rect,
      text: 'aaa bbb\nccc', lines: [], fontSize: 10, textColor: [0, 0, 0], background: null,
    })
    // 'aaa bbb' is 36.14pt in Helvetica 10pt: fits a 48pt box (40pt text area), not a 30pt one.
    mocks.annotations = [ink('i', '10R'), ft('flat', 0, [0, 0, 48, 30]), ft('turned', 1, [0, 0, 48, 30])]
    const doc = fakeDoc(uniform)
    doc.getPage.mockImplementation(async (i: number) => ({ getViewport: () => uniform[i - 1], rotate: i === 2 ? 90 : 0 }))
    mocks.doc = doc
    const session = await DocumentSession.open('C:/docs/h.pdf')
    expect(session.store.get('flat')).toMatchObject({ lines: ['aaa bbb', 'ccc'] })
    // Rotate 90: the box is 30pt wide on screen (22pt text area).
    expect(session.store.get('turned')).toMatchObject({ lines: ['aaa', 'bbb', 'ccc'] })
    expect(session.store.get('i')).toEqual(ink('i', '10R'))
    expect(session.dirty).toBe(false)
  })

  it('wraps bold freetext with the bold widths on load', async () => {
    const ft = (id: string, bold: boolean) => ({
      kind: 'freetext', id, page: 0, sourceRef: '20R', modifiedAt: '', author: '', rect: [0, 0, 39.5, 30],
      text: 'aaa bbb', lines: [], fontSize: 10, textColor: [0, 0, 0], background: null, ...(bold && { bold }),
    })
    // A 36.5pt text area: 'aaa bbb' is 36.14pt in Helvetica 10pt, 37.79pt in Helvetica-Bold.
    mocks.annotations = [ft('regular', false), ft('bold', true)]
    const doc = fakeDoc(uniform)
    doc.getPage.mockImplementation(async (i: number) => ({ getViewport: () => uniform[i - 1], rotate: 0 }))
    mocks.doc = doc
    const session = await DocumentSession.open('C:/docs/b.pdf')
    expect(session.store.get('regular')).toMatchObject({ lines: ['aaa bbb'] })
    expect(session.store.get('bold')).toMatchObject({ lines: ['aaa', 'bbb'] })
  })

  it('commitPendingEdit runs the pending edit once', () => {
    const commit = vi.fn()
    s.pendingEdit = commit
    s.commitPendingEdit()
    s.commitPendingEdit()
    expect(commit).toHaveBeenCalledOnce()
    expect(s.pendingEdit).toBeNull()
  })

  it('setPath updates path and fileName', () => {
    s.setPath('D:\\out\\copy.pdf')
    expect(s.path).toBe('D:\\out\\copy.pdf')
    expect(s.fileName).toBe('copy.pdf')
  })
})

describe('DocumentSession page operations', () => {
  /** Pages 600x800 (unrotated); page 2 has /Rotate 90, so it shows 800x600. */
  function rotatedDoc() {
    const doc = fakeDoc(uniform)
    doc.getPage.mockImplementation(async (i: number) => {
      const rotate = i === 2 ? 90 : 0
      return {
        rotate,
        getViewport: ({ rotation = rotate }: { rotation?: number } = {}) =>
          rotation % 180 === 0 ? { width: 600, height: 800 } : { width: 800, height: 600 },
      }
    })
    return doc
  }

  async function open() {
    mocks.doc = rotatedDoc()
    const session = await DocumentSession.open('C:/docs/p.pdf')
    await session.pageSizesLoaded
    return session
  }

  it('starts with one unrotated entry per file page', async () => {
    const session = await open()
    expect(session.pages).toEqual([0, 1, 2, 3].map((source) => ({ kind: 'source', source, rotate: 0 })))
    expect(session.pageSizes[1]).toEqual({ width: 800, height: 600 })
  })

  it('rotating a page swaps its size, is undoable and makes the session dirty', async () => {
    const session = await open()
    await session.rotatePage(0, 90)
    expect(session.pages[0].rotate).toBe(90)
    expect(session.pageSizes[0]).toEqual({ width: 800, height: 600 })
    expect(session.dirty).toBe(true)
    expect(await session.pageRotation(0)).toBe(90)
    session.history.undo()
    expect(session.pageSizes[0]).toEqual({ width: 600, height: 800 })
    expect(session.dirty).toBe(false)
  })

  it('rotating keeps pasted images inside the page', async () => {
    const session = await open()
    session.store.add({
      id: 'im', page: 0, sourceRef: null, modifiedAt: '', author: '', kind: 'image',
      rect: [500, 700, 600, 720], image: { width: 5, height: 1, png: 'AA==' },
    })
    await session.rotatePage(0, 90)
    // Turned about its centre: [540, 660, 560, 760]; the 600 x 800 page holds it.
    expect(session.store.get('im')).toMatchObject({ rect: [540, 660, 560, 760] })
    session.history.undo()
    session.store.update('im', { ...session.store.get('im')!, rect: [0, 0, 100, 20] } as never)
    await session.rotatePage(0, 90)
    // [40, -40, 60, 60] is shifted up onto the page.
    expect(session.store.get('im')).toMatchObject({ rect: [40, 0, 60, 100] })
  })

  it('pageRotation adds the file rotation', async () => {
    const session = await open()
    await session.rotatePage(1, 90)
    expect(await session.pageRotation(1)).toBe(180)
  })

  it('an inserted empty page has the size and effective rotation of the page before it', async () => {
    const session = await open()
    await session.insertBlankPage(1)
    expect(session.pages[2]).toEqual({ kind: 'blank', width: 600, height: 800, rotate: 90 })
    expect(session.pageSizes).toHaveLength(5)
    expect(session.pageSizes[2]).toEqual({ width: 800, height: 600 })
  })

  it('duplicate and delete change the page count; the last page cannot be deleted', async () => {
    const session = await open()
    session.duplicatePage(3)
    expect(session.pageSizes).toHaveLength(5)
    for (let k = 0; k < 4; k++) session.deletePage(0)
    expect(session.pages).toHaveLength(1)
    expect(session.canDeletePage()).toBe(false)
    session.deletePage(0)
    expect(session.pages).toHaveLength(1)
  })

  it('commits a pending text edit before a page operation', async () => {
    const session = await open()
    const commit = vi.fn()
    session.pendingEdit = commit
    session.duplicatePage(0)
    expect(commit).toHaveBeenCalledOnce()
  })
})

describe('DocumentSession page plan and reload', () => {
  async function open() {
    mocks.annotations = []
    mocks.doc = fakeDoc(uniform)
    const session = await DocumentSession.open('C:/docs/r.pdf')
    await session.pageSizesLoaded
    session.setViewport(1000, 500)
    return session
  }

  it('pagePlan is null while the pages are the file order', async () => {
    const session = await open()
    expect(session.pagePlan()).toBeNull()
    session.duplicatePage(0)
    session.history.undo()
    expect(session.pagePlan()).toBeNull()
  })

  it('pagePlan lists the pages with absolute rotations', async () => {
    const session = await open()
    const doc = mocks.doc as ReturnType<typeof fakeDoc>
    doc.getPage.mockImplementation(async (i: number) => ({ getViewport: () => uniform[i - 1], rotate: i === 1 ? 90 : 0 }))
    session.duplicatePage(0)
    session.deletePage(3)
    expect(await session.pagePlan()).toEqual([
      { kind: 'source', index: 0, rotate: 90 },
      { kind: 'source', index: 0, rotate: 90 },
      { kind: 'source', index: 1, rotate: 0 },
      { kind: 'source', index: 3, rotate: 0 },
    ])
  })

  it('reload replaces doc, pages, annotations and history and keeps the view', async () => {
    const session = await open()
    session.duplicatePage(1)
    session.goToPage(3)
    const top = session.scrollTop
    const old = mocks.doc as ReturnType<typeof fakeDoc>
    const saved = fakeDoc(Array.from({ length: 5 }, () => uniform[0]))
    mocks.doc = saved
    mocks.annotations = [{
      kind: 'ink', id: 'x', page: 2, sourceRef: '40R', modifiedAt: '', author: '',
      strokes: [[[0, 0], [1, 1]]], color: [0, 0, 0], width: 1, opacity: 1, blend: 'normal', role: 'pen',
    }]
    const evict = vi.spyOn(renderCache, 'evictPrefix')
    await session.reload()
    expect(session.doc).toBe(saved)
    expect(old.destroy).toHaveBeenCalled()
    expect(evict).toHaveBeenCalledWith(`${session.id}:`)
    expect(session.pages).toHaveLength(5)
    expect(session.pagePlan()).toBeNull()
    expect(session.store.get('x')!.sourceRef).toBe('40R')
    expect(saved.suppressAnnotations).toHaveBeenCalled()
    expect(session.history.canUndo).toBe(false)
    expect(session.dirty).toBe(false)
    expect(session.scrollTop).toBe(top)
    expect(session.currentPage).toBe(3)
  })
})

describe('DocumentSession current page and page changes', () => {
  it('deleting the current last page clamps currentPage', async () => {
    mocks.doc = fakeDoc(uniform)
    const session = await DocumentSession.open('C:/docs/c1.pdf')
    await session.pageSizesLoaded
    session.setViewport(1000, 500)
    session.goToPage(4)
    session.deletePage(3)
    expect(session.currentPage).toBe(3)
    session.deletePage(2)
    session.deletePage(1)
    expect(session.currentPage).toBe(1)
  })

  it('late page sizes never make the scroll position NaN for an out-of-range current page', async () => {
    let release!: () => void
    mocks.doc = fakeDoc(
      [{ width: 600, height: 800 }, { width: 600, height: 1000 }, { width: 800, height: 600 }, { width: 600, height: 800 }],
      new Promise<void>((r) => (release = r)),
    )
    const session = await DocumentSession.open('C:/docs/c2.pdf')
    session.setViewport(1000, 500)
    session.currentPage = 9
    release()
    await session.pageSizesLoaded
    expect(Number.isNaN(session.scrollTop)).toBe(false)
  })
})

describe('DocumentSession explanations', () => {
  const ex = (text: string, model: string | null = 'm') => ({ text, model, createdAt: '2026-11-24T10:00:00Z' })

  async function openWith(explanations: unknown[] | undefined) {
    mocks.explanations = explanations
    mocks.doc = fakeDoc(uniform)
    const session = await DocumentSession.open('C:/docs/b.pdf')
    mocks.explanations = []
    return session
  }

  it('loads one slot per page from the file, clean, and saves nothing for a file without any', async () => {
    expect(s.explanations).toEqual([null, null, null, null])
    expect(s.explanationsToSave()).toBeUndefined()
    const t = await openWith([ex('one'), null, ex('three')])
    expect(t.explanations.map((e) => e?.text ?? null)).toEqual(['one', null, 'three', null])
    expect(t.dirty).toBe(false)
    expect(t.explanationsToSave()).toBe(t.explanations)
  })

  it('leaves the file explanations alone when they could not be read', async () => {
    mocks.annotations = new Error('damaged')
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const t = await openWith(undefined)
    t.addExplanation(0)
    expect(t.explanationsToSave()).toBeUndefined()
    vi.restoreAllMocks()
  })

  it('adding, editing and removing by hand are undo steps that mark the document unsaved', () => {
    s.addExplanation(1)
    expect(s.explanations[1]).toMatchObject({ text: '', model: null })
    expect(s.dirty).toBe(true)
    s.editExplanation(1, 'Written by hand')
    expect(s.explanations[1]?.text).toBe('Written by hand')
    s.editExplanation(1, 'Written by hand')
    s.removeExplanation(1)
    expect(s.explanations[1]).toBeNull()
    // Neither the file nor the session has one now: nothing to write.
    expect(s.explanationsToSave()).toBeUndefined()
    s.history.undo()
    expect(s.explanations[1]?.text).toBe('Written by hand')
    s.history.undo()
    s.history.undo()
    expect(s.explanations[1]).toBeNull()
    expect(s.dirty).toBe(false)
  })

  it('a streamed generation is one undo step while nothing else happens in between', () => {
    s.addGenerated(0, ex('a'))
    s.addGenerated(1, ex('b'))
    s.addGenerated(2, ex('c'))
    s.endGenerated()
    s.addGenerated(3, ex('d'))
    s.history.undo()
    expect(s.explanations.map((e) => e?.text ?? null)).toEqual(['a', 'b', 'c', null])
    s.history.undo()
    expect(s.explanations).toEqual([null, null, null, null])
  })

  it('an edit in the middle of a stream starts a new step for the rest', () => {
    s.addGenerated(0, ex('a'))
    s.addExplanation(3)
    s.addGenerated(1, ex('b'))
    s.history.undo()
    expect(s.explanations.map((e) => e?.text ?? null)).toEqual(['a', null, null, ''])
  })

  it('fields take room in the layout; collapsing and hiding shrink it without an undo step', () => {
    const plain = s.layout.tops[1]
    s.addExplanation(0)
    const open = s.layout.tops[1]
    expect(open).toBeGreaterThan(plain)
    s.toggleExplanation(0)
    expect(s.fieldStates[0]).toBe('collapsed')
    expect(s.layout.tops[1]).toBeLessThan(open)
    expect(s.layout.tops[1]).toBeGreaterThan(plain)
    s.explanationsHidden = true
    expect(s.layout.tops[1]).toBe(plain)
    expect(s.history.canUndo).toBe(true)
    s.history.undo()
    expect(s.history.canUndo).toBe(false)
  })

  it('shows the no-text note for pages a generation found no text on', () => {
    s.setNoTextPages([s.pages[2]])
    expect(s.fieldStates).toEqual(['none', 'none', 'note', 'none'])
  })

  it('explanations move with duplicated and deleted pages', () => {
    s.addGenerated(0, ex('a'))
    s.addGenerated(1, ex('b'))
    s.duplicatePage(0)
    expect(s.explanations.map((e) => e?.text ?? null)).toEqual(['a', 'a', 'b', null, null])
    s.deletePage(0)
    expect(s.explanations.map((e) => e?.text ?? null)).toEqual(['a', 'b', null, null])
  })

  it('a reload takes the saved file explanations as clean', async () => {
    s.addExplanation(0)
    s.editExplanation(0, 'kept')
    mocks.explanations = [ex('kept', null)]
    const loaded = await s.loadSaved()
    s.applyReload(loaded)
    expect(s.explanations.map((e) => e?.text ?? null)).toEqual(['kept', null, null, null])
    expect(s.dirty).toBe(false)
    expect(s.explanationsToSave()).toBe(s.explanations)
  })
})

describe('DocumentSession bookmarks', () => {
  async function openWith(bookmarks: boolean[] | undefined) {
    mocks.bookmarks = bookmarks
    mocks.doc = fakeDoc(uniform)
    const session = await DocumentSession.open('C:/docs/b.pdf')
    mocks.bookmarks = undefined
    return session
  }

  it('loads one flag per page from the file, clean; a file without any saves none', async () => {
    const none = await openWith(undefined)
    expect(none.bookmarks).toEqual([false, false, false, false])
    expect(none.bookmarksToSave()).toBeUndefined()
    const t = await openWith([false, true])
    expect(t.bookmarks).toEqual([false, true, false, false])
    expect(t.isBookmarked(1)).toBe(true)
    expect(t.dirty).toBe(false)
    expect(t.bookmarksToSave()).toBe(t.bookmarks)
  })

  it('toggling is an undo step that marks the document unsaved; several pages toggle together', async () => {
    const t = await openWith(undefined)
    t.toggleBookmarks([2])
    expect(t.bookmarks).toEqual([false, false, true, false])
    expect(t.dirty).toBe(true)
    expect(t.bookmarksToSave()).toBe(t.bookmarks)
    // Not all bookmarked: all get bookmarked; then all bookmarked: all are removed.
    t.toggleBookmarks([1, 2, 99])
    expect(t.bookmarks).toEqual([false, true, true, false])
    t.toggleBookmarks([1, 2])
    expect(t.bookmarks).toEqual([false, false, false, false])
    // Neither the file nor the session has one now: nothing to write.
    expect(t.bookmarksToSave()).toBeUndefined()
    t.history.undo()
    t.history.undo()
    t.history.undo()
    expect(t.bookmarks).toEqual([false, false, false, false])
    expect(t.dirty).toBe(false)
  })

  it('bookmarks move with duplicated and deleted pages', async () => {
    const t = await openWith([true, false, true])
    t.duplicatePage(0)
    expect(t.bookmarks).toEqual([true, true, false, true, false])
    t.deletePage(0)
    expect(t.bookmarks).toEqual([true, false, true, false])
  })

  it('leaves the file bookmarks alone when they could not be read', async () => {
    mocks.annotations = new Error('damaged')
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const t = await openWith(undefined)
    t.toggleBookmarks([0])
    expect(t.bookmarksToSave()).toBeUndefined()
    mocks.annotations = []
    vi.restoreAllMocks()
  })

  it('a reload takes the saved file bookmarks as clean, and markBookmarksSaved records what the file has', async () => {
    const t = await openWith(undefined)
    t.toggleBookmarks([3])
    t.markBookmarksSaved(t.bookmarksToSave())
    expect(t.bookmarksInFile).toBe(true)
    mocks.bookmarks = [false, false, false, true]
    t.applyReload(await t.loadSaved())
    mocks.bookmarks = undefined
    expect(t.bookmarks).toEqual([false, false, false, true])
    expect(t.dirty).toBe(false)
    expect(t.bookmarksToSave()).toBe(t.bookmarks)
  })
})

describe('explanation fields keep the view in place', () => {
  const ex = (text: string) => ({ text, model: 'm', createdAt: '2026-11-24T10:00:00Z' })
  beforeEach(async () => {
    // A document without explanations (earlier tests leave some in the mock).
    mocks.explanations = []
    s = await DocumentSession.open('C:/docs/a.pdf')
    await s.pageSizesLoaded
    s.setViewport(1000, 500)
  })
  // Scrolled 100 px into page 3 (index 2).
  const atPage3 = () => s.setScroll(s.layout.tops[2] + 100, 0)

  it('a streamed explanation above the view does not push the page away', () => {
    atPage3()
    const top = s.scrollTop
    s.addGenerated(0, ex('a'))
    expect(s.scrollTop).toBe(top + s.fieldExtras[0])
    expect(s.scrollTop - s.layout.tops[2]).toBe(100)
  })

  it('explanations at or below the page in view change nothing', () => {
    atPage3()
    const top = s.scrollTop
    s.addGenerated(2, ex('c'))
    s.addGenerated(3, ex('d'))
    expect(s.scrollTop).toBe(top)
  })

  it('notes, collapsing, hiding all and undo keep the page in view', () => {
    atPage3()
    const offset = () => s.scrollTop - s.layout.tops[2]
    s.setNoTextPages([s.pages[1]])
    expect(offset()).toBe(100)
    s.addGenerated(0, ex('a'))
    s.endGenerated()
    expect(offset()).toBe(100)
    s.toggleExplanation(0)
    expect(offset()).toBe(100)
    s.explanationsHidden = true
    expect(offset()).toBe(100)
    s.explanationsHidden = false
    s.history.undo()
    expect(offset()).toBe(100)
  })
})

describe('untitled sessions', () => {
  it('cleans up the temp file when setPath saves to a real path or dispose closes it', async () => {
    mocks.removeBlankPdf.mockClear()
    const a = await DocumentSession.open('C:/temp/juliepdf-new-1.pdf', { untitled: true, title: 'Untitled 2' })
    expect(a.untitled).toBe(true)
    expect(a.fileName).toBe('Untitled 2')
    a.setPath('C:/docs/saved.pdf')
    expect(a.untitled).toBe(false)
    expect(a.fileName).toBe('saved.pdf')
    expect(mocks.removeBlankPdf).toHaveBeenCalledExactlyOnceWith('C:/temp/juliepdf-new-1.pdf')
    await a.dispose()
    expect(mocks.removeBlankPdf).toHaveBeenCalledTimes(1)

    const b = await DocumentSession.open('C:/temp/juliepdf-new-2.pdf', { untitled: true })
    await b.dispose()
    expect(mocks.removeBlankPdf).toHaveBeenLastCalledWith('C:/temp/juliepdf-new-2.pdf')
  })
})

describe('page sizes of damaged and changed files', () => {
  it('one unreadable page does not keep the later pages from getting their size', async () => {
    const sizes = Array.from({ length: 40 }, (_, i) => ({ width: 600 + i, height: 800 }))
    const doc = fakeDoc(sizes)
    const read = doc.getPage.getMockImplementation()!
    doc.getPage.mockImplementation(async (i: number) => {
      if (i === 5) throw new Error('broken page')
      return read(i)
    })
    mocks.doc = doc
    const t = await DocumentSession.open('C:/docs/a.pdf')
    await t.pageSizesLoaded
    expect(t.pageSizes[4].width).toBe(600)
    expect(t.pageSizes[5].width).toBe(605)
    expect(t.pageSizes[39].width).toBe(639)
  })

  it('a reload reads the size of the first page again (it was turned while saving)', async () => {
    mocks.doc = fakeDoc([{ width: 600, height: 800 }])
    const t = await DocumentSession.open('C:/docs/a.pdf')
    await t.pageSizesLoaded
    const loaded = await t.loadSaved()
    t.pages = [{ kind: 'source', source: 0, rotate: 90 }]
    expect(t.pageSizes[0]).toEqual({ width: 800, height: 600 })
    t.applyReload(loaded)
    await vi.waitFor(() => expect(t.pageSizes[0]).toEqual({ width: 600, height: 800 }))
  })

  it('a page plan keeps pages pdf.js cannot read or does not show', async () => {
    const doc = fakeDoc([{ width: 600, height: 800 }, { width: 600, height: 800 }])
    const read = doc.getPage.getMockImplementation()!
    doc.getPage.mockImplementation(async (i: number) => {
      if (i === 2) throw new Error('broken page')
      return { ...(await read(i)), rotate: 90 }
    })
    mocks.doc = doc
    // The backend found four pages, one explanation slot each.
    mocks.explanations = [null, null, null, null]
    const t = await DocumentSession.open('C:/docs/a.pdf')
    mocks.explanations = []
    expect(t.pagePlan()).toBeNull()
    t.pages = [{ kind: 'source', source: 0, rotate: 90 }, { kind: 'source', source: 1, rotate: 0 }]
    expect(await t.pagePlan()).toEqual([
      { kind: 'source', index: 0, rotate: 180 }, { kind: 'kept', index: 1 }, { kind: 'kept', index: 2 }, { kind: 'kept', index: 3 },
    ])
  })
})
