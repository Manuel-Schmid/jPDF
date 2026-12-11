// @vitest-environment jsdom
import { fireEvent, render } from '@testing-library/svelte'
import { tick } from 'svelte'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { DocumentSession } from '../../../src/core/session/session.svelte'
import { sidebarState } from '../../../src/core/viewer/sidebarState.svelte'
import ThumbnailSidebar from '../../../src/core/viewer/ThumbnailSidebar.svelte'
import { thumbnailLayout, tileBox } from '../../../src/core/viewer/thumbnailList'

vi.mock('@tauri-apps/plugin-dialog', () => ({ confirm: vi.fn(), message: vi.fn() }))

const A4 = { width: 595, height: 842 }

const fit = (page: number) => [page, { name: 'Fit' }]
const OUTLINE = [
  { title: 'Intro', dest: fit(0), items: [] },
  { title: 'Basics', dest: fit(2), items: [{ title: 'Details', dest: fit(3), items: [] }] },
]

function fakeSession(n: number, currentPage = 1, outline: unknown[] = [], bookmarks: number[] = []) {
  return {
    id: 's1',
    currentPage,
    pageSizes: Array.from({ length: n }, () => A4),
    pages: Array.from({ length: n }, (_, i) => ({ kind: 'source', source: i, rotate: 0 })),
    store: { byPage: () => [] },
    // Thumbnails never finish rendering here; the test is about the list.
    doc: { destroyed: false, getPage: () => new Promise(() => {}), getOutline: vi.fn(async () => outline) },
    scale: 1,
    scrollTop: 0,
    viewportH: 600,
    layout: { tops: Array.from({ length: n }, (_, i) => 16 + i * 858) },
    goToPage: vi.fn(),
    bookmarks: Array.from({ length: n }, (_, i) => bookmarks.includes(i)),
    toggleBookmarks: vi.fn(),
  } as unknown as DocumentSession
}

let restore: () => void
beforeEach(() => {
  // jsdom has no layout: give the scroller a 600 px tall view.
  const desc = Object.getOwnPropertyDescriptor(Element.prototype, 'clientHeight')!
  Object.defineProperty(Element.prototype, 'clientHeight', { configurable: true, get: () => 600 })
  restore = () => Object.defineProperty(Element.prototype, 'clientHeight', desc)
})
afterEach(() => restore())

describe('ThumbnailSidebar', () => {
  it('mounts only the tiles in view of a long document', () => {
    const { getAllByRole } = render(ThumbnailSidebar, { props: { session: fakeSession(500), side: 'left' } })
    const tiles = getAllByRole('button', { name: /^Page \d+$/ })
    expect(tiles.length).toBeGreaterThan(2)
    expect(tiles.length).toBeLessThan(15)
    expect(tiles[0].getAttribute('aria-label')).toBe('Page 1')
  })

  it('marks the current page and goes to a clicked one', async () => {
    const s = fakeSession(5, 2)
    const { getByRole } = render(ThumbnailSidebar, { props: { session: s, side: 'right' } })
    expect(getByRole('button', { name: 'Page 2' }).getAttribute('aria-current')).toBe('page')
    expect(getByRole('button', { name: 'Page 1' }).hasAttribute('aria-current')).toBe(false)
    await fireEvent.click(getByRole('button', { name: 'Page 4' }))
    expect(s.goToPage).toHaveBeenCalledWith(4)
  })

  it('scrolls the current page into view on opening', () => {
    const { container, getByRole } = render(ThumbnailSidebar, { props: { session: fakeSession(300, 200), side: 'left' } })
    const scroller = container.querySelector('.scroller') as HTMLElement
    const l = thumbnailLayout(fakeSession(300).pageSizes)
    expect(scroller.scrollTop).toBeCloseTo(l.tops[199] + l.heights[199] / 2 - 300)
    expect(getByRole('button', { name: 'Page 200' }).getAttribute('aria-current')).toBe('page')
  })

  it('scrolls on Ctrl + scroll (Ctrl held) but leaves a pinch alone', () => {
    const { container } = render(ThumbnailSidebar, { props: { session: fakeSession(300), side: 'left' } })
    const scroller = container.querySelector('.scroller') as HTMLElement
    const wheel = (deltaY: number, deltaMode = 0) => {
      const e = new WheelEvent('wheel', { ctrlKey: true, deltaY, deltaMode, bubbles: true, cancelable: true })
      scroller.dispatchEvent(e)
      return e
    }

    // Pinch: ctrlKey set without Ctrl held; left to pageZoomGuard.
    expect(wheel(-10).defaultPrevented).toBe(false)
    expect(scroller.scrollTop).toBe(0)

    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Control', ctrlKey: true }))
    // Two-finger touchpad scroll and a mouse wheel notch both scroll.
    expect(wheel(30).defaultPrevented).toBe(true)
    expect(scroller.scrollTop).toBe(30)
    expect(wheel(100).defaultPrevented).toBe(true)
    expect(scroller.scrollTop).toBe(130)
    // Line-mode deltas are converted to pixels.
    wheel(2, 1)
    expect(scroller.scrollTop).toBe(162)
    window.dispatchEvent(new KeyboardEvent('keyup', { key: 'Control', ctrlKey: false }))
  })

  it('resizes from the edge facing the pages: live while dragged, saved on release', async () => {
    const onresize = vi.fn()
    const { getByRole } = render(ThumbnailSidebar, { props: { session: fakeSession(5), side: 'left', width: 160, onresize } })
    const handle = getByRole('separator', { name: 'Resize page thumbnails' })
    handle.setPointerCapture = () => {}
    await fireEvent.pointerDown(handle, { button: 0, clientX: 160, pointerId: 1 })
    await fireEvent.pointerMove(handle, { clientX: 200, pointerId: 1 })
    expect(onresize).toHaveBeenLastCalledWith(200, false)
    // Clamped to the widest the sidebar may get.
    await fireEvent.pointerMove(handle, { clientX: 900, pointerId: 1 })
    expect(onresize).toHaveBeenLastCalledWith(360, false)
    await fireEvent.pointerUp(handle, { clientX: 900, pointerId: 1 })
    // The width as given by the parent (still 160 here) is the one saved.
    expect(onresize).toHaveBeenLastCalledWith(160, true)
  })

  it('widens leftwards when on the right, resets on double-click and steps with arrow keys', async () => {
    const onresize = vi.fn()
    const { getByRole } = render(ThumbnailSidebar, { props: { session: fakeSession(5), side: 'right', width: 200, onresize } })
    const handle = getByRole('separator')
    handle.setPointerCapture = () => {}
    await fireEvent.pointerDown(handle, { button: 0, clientX: 500, pointerId: 1 })
    await fireEvent.pointerMove(handle, { clientX: 460, pointerId: 1 })
    expect(onresize).toHaveBeenLastCalledWith(240, false)
    await fireEvent.pointerUp(handle, { pointerId: 1 })
    await fireEvent.dblClick(handle)
    expect(onresize).toHaveBeenLastCalledWith(160, true)
    await fireEvent.keyDown(handle, { key: 'ArrowLeft' })
    expect(onresize).toHaveBeenLastCalledWith(216, true)
  })

  it('keeps the page at the top in place as the width changes', async () => {
    // The current page (1) is out of view: resizing must not jump back to it.
    const s = fakeSession(300)
    const { container, rerender } = render(ThumbnailSidebar, { props: { session: s, side: 'left', width: 160 } })
    const scroller = container.querySelector('.scroller') as HTMLElement
    const narrow = thumbnailLayout(s.pageSizes, tileBox(160))
    scroller.scrollTop = narrow.tops[100] + 10
    await fireEvent.scroll(scroller)

    await rerender({ width: 272 })
    const wide = thumbnailLayout(s.pageSizes, tileBox(272))
    const k = (wide.heights[100] + 4) / (narrow.heights[100] + 4)
    expect(scroller.scrollTop).toBeCloseTo(wide.tops[100] + 10 * k)
    expect(container.querySelector('[aria-label="Page 101"]')).not.toBeNull()

    await rerender({ width: 160 })
    expect(scroller.scrollTop).toBeCloseTo(narrow.tops[100] + 10)
  })

  it('lays the tiles out for the width it is given', () => {
    const { getByRole } = render(ThumbnailSidebar, { props: { session: fakeSession(3), side: 'left', width: 272, renderWidth: 160 } })
    const page = getByRole('button', { name: 'Page 1' }).querySelector('.page') as HTMLElement
    // Box 224: an A4 preview 224 x 317, whatever width its bitmap is rendered for.
    expect([page.style.width, page.style.height]).toEqual(['224px', '317px'])
  })

  it('has no resize handle without onresize', () => {
    const { queryByRole } = render(ThumbnailSidebar, { props: { session: fakeSession(3), side: 'left' } })
    expect(queryByRole('separator')).toBeNull()
  })

  describe('contents', () => {
    it('has no tabs for a document without an outline', async () => {
      const s = fakeSession(3)
      const { queryByRole } = render(ThumbnailSidebar, { props: { session: s, side: 'left' } })
      await vi.waitFor(() => expect(s.doc.getOutline).toHaveBeenCalled())
      await tick()
      expect(queryByRole('tablist')).toBeNull()
    })

    it('shows the chapters in place of the thumbnails, folding open and closed', async () => {
      const s = fakeSession(5, 1, OUTLINE)
      const { findByRole, getByRole, queryByRole } = render(ThumbnailSidebar, { props: { session: s, side: 'left' } })
      await fireEvent.click(await findByRole('tab', { name: 'Contents' }))
      expect(queryByRole('button', { name: 'Page 1' })).toBeNull()
      expect(queryByRole('button', { name: 'Details' })).toBeNull()
      await fireEvent.click(getByRole('button', { name: 'Unfold Basics' }))
      expect(getByRole('button', { name: 'Details' })).not.toBeNull()
      await fireEvent.click(getByRole('button', { name: 'Fold Basics' }))
      expect(queryByRole('button', { name: 'Details' })).toBeNull()
      await fireEvent.click(getByRole('tab', { name: 'Pages' }))
      expect(getByRole('button', { name: 'Page 1' })).not.toBeNull()
    })

    it('goes to a clicked chapter and marks the one being read', async () => {
      const s = fakeSession(5, 1, OUTLINE)
      const { findByRole, getByRole } = render(ThumbnailSidebar, { props: { session: s, side: 'left' } })
      await fireEvent.click(await findByRole('tab', { name: 'Contents' }))
      await vi.waitFor(() => expect(getByRole('button', { name: 'Intro' }).getAttribute('aria-current')).toBe('true'))
      await fireEvent.click(getByRole('button', { name: 'Basics' }))
      await vi.waitFor(() => expect(s.goToPage).toHaveBeenCalledWith(3))
      // The clicked chapter is marked even where the page could not scroll to the top.
      await vi.waitFor(() => expect(getByRole('button', { name: 'Basics' }).getAttribute('aria-current')).toBe('true'))
    })

    it('goes to the next slide of a chapter whose first page was removed, and greys out chapters with none left', async () => {
      const slides = [
        { title: 'Slide 1: Intro', dest: fit(0), items: [] },
        { title: 'Slide 2: Topic', dest: fit(8), items: [] },
        { title: 'Slide 3: Topic', dest: fit(1), items: [] },
        { title: 'Slide 4: Removed', dest: fit(9), items: [] },
      ]
      const s = fakeSession(3, 1, slides)
      const { findByRole, getByRole } = render(ThumbnailSidebar, { props: { session: s, side: 'left' } })
      await fireEvent.click(await findByRole('tab', { name: 'Contents' }))
      await vi.waitFor(() => expect(getByRole('button', { name: 'Removed' }).getAttribute('aria-disabled')).toBe('true'))
      expect(getByRole('button', { name: 'Topic' }).hasAttribute('aria-disabled')).toBe(false)
      await fireEvent.click(getByRole('button', { name: 'Topic' }))
      await vi.waitFor(() => expect(s.goToPage).toHaveBeenCalledWith(2))
    })

    it('mounts only the chapters in view of a long outline, and remembers the tab', async () => {
      const s = fakeSession(5, 1, Array.from({ length: 3000 }, (_, i) => ({ title: `Chapter ${i}`, dest: fit(0), items: [] })))
      const first = render(ThumbnailSidebar, { props: { session: s, side: 'left' } })
      await fireEvent.click(await first.findByRole('tab', { name: 'Contents' }))
      expect(first.getAllByRole('button').length).toBeLessThan(60)
      first.unmount()
      const again = render(ThumbnailSidebar, { props: { session: s, side: 'left' } })
      expect(again.getByRole('tab', { name: 'Contents' }).getAttribute('aria-selected')).toBe('true')
      expect(s.doc.getOutline).toHaveBeenCalledTimes(1)
    })
  })
})

describe('ThumbnailSidebar bookmarks', () => {
  it('toggles a page bookmark from its thumbnail without going to the page', async () => {
    const s = fakeSession(5, 1, [], [1])
    const { getByRole } = render(ThumbnailSidebar, { props: { session: s, side: 'left' } })
    const marked = getByRole('button', { name: 'Remove bookmark from page 2' })
    expect(marked.getAttribute('aria-pressed')).toBe('true')
    await fireEvent.click(getByRole('button', { name: 'Bookmark page 3' }))
    expect(s.toggleBookmarks).toHaveBeenCalledWith([2])
    expect(s.goToPage).not.toHaveBeenCalled()
  })

  it('has no tabs without bookmarks or an outline', async () => {
    const { queryByRole } = render(ThumbnailSidebar, { props: { session: fakeSession(5), side: 'left' } })
    await tick()
    expect(queryByRole('tablist')).toBeNull()
  })

  it('has a Bookmarks tab with bookmarks, listing just those pages; clicking one goes there', async () => {
    const s = fakeSession(6, 1, [], [1, 4])
    const { getByRole, getAllByRole } = render(ThumbnailSidebar, { props: { session: s, side: 'left' } })
    // An icon tab, named by its tooltip, with the number of bookmarks.
    const tab = getByRole('tab', { name: 'Bookmarks' })
    expect(tab.title).toBe('Bookmarks')
    expect(tab.textContent?.trim()).toBe('2')
    await fireEvent.click(tab)
    expect(getAllByRole('button', { name: /^Page \d+$/ }).map((b) => b.getAttribute('aria-label'))).toEqual([
      'Page 2',
      'Page 5',
    ])
    await fireEvent.click(getByRole('button', { name: 'Page 5' }))
    expect(s.goToPage).toHaveBeenCalledWith(5)
  })

  it('keeps the open Bookmarks tab with a hint once no page is bookmarked', async () => {
    const s = fakeSession(3)
    sidebarState(s).tab = 'bookmarks'
    const { getByRole, getByText, queryAllByRole } = render(ThumbnailSidebar, { props: { session: s, side: 'left' } })
    expect(getByRole('tab', { name: 'Bookmarks' }).getAttribute('aria-selected')).toBe('true')
    expect(getByText(/No bookmarks yet/)).toBeTruthy()
    expect(queryAllByRole('button', { name: /^Page \d+$/ })).toHaveLength(0)
  })
})
