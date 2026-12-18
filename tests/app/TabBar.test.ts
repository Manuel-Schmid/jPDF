// @vitest-environment jsdom
import { fireEvent, render } from '@testing-library/svelte'
import { tick } from 'svelte'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({ openRecentFile: vi.fn(async () => {}) }))
vi.mock('../../src/app/fileOpening', () => ({ openRecentFile: h.openRecentFile }))

import { fullscreen } from '../../src/app/fullscreen.svelte'
import TabBar from '../../src/app/TabBar.svelte'
import { recentMenu, registerRecentFilesCommand } from '../../src/app/recentMenu.svelte'
import { tabs } from '../../src/app/tabs.svelte'
import { commands } from '../../src/core/registry/commands'
import { keybindings } from '../../src/core/registry/keybindings'
import type { DocumentSession } from '../../src/core/session/session.svelte'
import { settings } from '../../src/core/settings/settings.svelte'

const session = (path: string) => ({ id: path, path, fileName: path.slice(3), dirty: false }) as unknown as DocumentSession
const press = () => keybindings.handle(new KeyboardEvent('keydown', { key: 'O', ctrlKey: true, shiftKey: true }))

describe('TabBar recent files', () => {
  let dispose: () => void
  beforeEach(() => {
    dispose = registerRecentFilesCommand()
    h.openRecentFile.mockClear()
    settings.data.recent = ['a', 'b', 'c'].map((n) => ({ path: `C:\\${n}.pdf`, openedAt: Date.now() }))
    tabs.sessions = [session('C:\\a.pdf')]
    tabs.activeId = 'C:\\a.pdf'
  })
  afterEach(() => {
    dispose()
    recentMenu.open = false
    tabs.sessions = []
    tabs.activeId = null
    settings.data.recent = []
    fullscreen.active = false
  })

  async function openMenu() {
    const r = render(TabBar)
    const button = r.getByRole('button', { name: 'Recent files' })
    await fireEvent.click(button)
    return { ...r, button, menu: () => r.queryByRole('dialog', { name: 'Recent files' }) }
  }
  const files = (menu: HTMLElement | null) => [...menu!.querySelectorAll<HTMLElement>('.file')].map((f) => f.title)

  it('lists the recent files that are not open', async () => {
    const { menu } = await openMenu()
    expect(files(menu())).toEqual(['C:\\b.pdf', 'C:\\c.pdf'])
  })

  it('opens several in a row: the menu stays open and its rows stay in place', async () => {
    const { menu } = await openMenu()
    const row = (path: string) => [...menu()!.querySelectorAll<HTMLElement>('.file')].find((f) => f.title === path)!
    await fireEvent.click(row('C:\\c.pdf'))
    expect(h.openRecentFile).toHaveBeenLastCalledWith('C:\\c.pdf', expect.any(Function))
    // What opening does: a new tab, and the file moves to the front of the list.
    tabs.sessions.push(session('C:\\c.pdf'))
    settings.data.recent = [settings.data.recent[2], settings.data.recent[0], settings.data.recent[1]]
    await tick()
    expect(files(menu())).toEqual(['C:\\b.pdf', 'C:\\c.pdf'])
    expect(row('C:\\c.pdf').textContent).toContain('Open')
    await fireEvent.click(row('C:\\b.pdf'))
    expect(h.openRecentFile).toHaveBeenCalledTimes(2)
  })

  it('drops a file that left the list (removed or not found), and says when none is left', async () => {
    const { menu, getByText } = await openMenu()
    settings.data.recent = settings.data.recent.slice(0, 2)
    await tick()
    expect(files(menu())).toEqual(['C:\\b.pdf'])
    settings.data.recent = []
    await tick()
    expect(getByText('No other recent files')).toBeTruthy()
  })

  it('Escape, a press outside and the button close it', async () => {
    const { menu, button } = await openMenu()
    await fireEvent.keyDown(window, { key: 'Escape' })
    expect(menu()).toBeNull()
    await fireEvent.click(button)
    await fireEvent.pointerDown(document.body)
    expect(menu()).toBeNull()
    await fireEvent.click(button)
    await fireEvent.pointerDown(button)
    await fireEvent.click(button)
    expect(menu()).toBeNull()
  })

  it('Escape in a right-click menu closes only that one', async () => {
    const { menu, queryByRole } = await openMenu()
    await fireEvent.contextMenu(menu()!.querySelector('.file')!)
    expect(queryByRole('menuitem', { name: 'Remove from list' })).toBeTruthy()
    await fireEvent.keyDown(window, { key: 'Escape' })
    expect(queryByRole('menuitem')).toBeNull()
    expect(menu()).toBeTruthy()
  })

  it('Ctrl+Shift+O toggles it, with and without tabs, but not in fullscreen (the tab bar is hidden)', async () => {
    tabs.sessions = []
    const { queryByRole } = render(TabBar)
    expect(press()).toBe(true)
    await tick()
    expect(queryByRole('dialog', { name: 'Recent files' })).toBeTruthy()
    press()
    await tick()
    expect(queryByRole('dialog', { name: 'Recent files' })).toBeNull()
    fullscreen.active = true
    expect(press()).toBe(false)
  })

  it('entering fullscreen closes it, so it does not swallow Escape unseen', async () => {
    const { menu } = await openMenu()
    fullscreen.active = true
    await tick()
    expect(menu()).toBeNull()
  })

  it('arrow keys move between the files', async () => {
    const { menu } = await openMenu()
    const [first, second] = menu()!.querySelectorAll<HTMLElement>('.file')
    expect(document.activeElement).toBe(first)
    await fireEvent.keyDown(first, { key: 'ArrowDown' })
    expect(document.activeElement).toBe(second)
    await fireEvent.keyDown(second, { key: 'ArrowDown' })
    expect(document.activeElement).toBe(first)
  })

  it('offers New PDF at the top of the menu, executes file.new and closes the menu', async () => {
    const run = vi.fn()
    const unreg = commands.register({ id: 'file.new', title: 'New PDF', run })
    try {
      const { getByRole, menu } = await openMenu()
      await fireEvent.click(getByRole('button', { name: /New PDF/ }))
      expect(run).toHaveBeenCalledOnce()
      expect(menu()).toBeNull()
    } finally {
      unreg()
    }
  })
})

describe('TabBar reorder by drag', () => {
  beforeEach(() => {
    tabs.sessions = ['a', 'b', 'c'].map((n) => session(`C:\\${n}.pdf`))
    tabs.activeId = 'C:\\c.pdf'
  })
  afterEach(() => {
    tabs.sessions = []
    tabs.activeId = null
  })

  /** Renders the strip with the tabs laid out 100px wide side by side (jsdom has no layout). */
  function mount() {
    const r = render(TabBar)
    const tabEls = r.getAllByRole('tab')
    tabEls.forEach((t, i) => {
      t.getBoundingClientRect = () =>
        ({ left: i * 100, right: i * 100 + 100, top: 0, bottom: 40, width: 100, height: 40, x: i * 100, y: 0 }) as DOMRect
    })
    return { ...r, tabEls }
  }
  const order = () => tabs.sessions.map((s) => s.fileName)
  const shifts = (els: HTMLElement[]) => els.map((t) => Number(t.style.transform.match(/-?[\d.]+/)?.[0] ?? 0))

  it('drag past the threshold reorders, like the toolbar, and does not count as a click', async () => {
    const { tabEls } = mount()
    await fireEvent.pointerDown(tabEls[0], { button: 0, clientX: 50, clientY: 20, pointerId: 1 })
    // Within the threshold: nothing moves yet.
    await fireEvent.pointerMove(tabEls[0], { clientX: 53, clientY: 20, pointerId: 1 })
    expect(shifts(tabEls)).toEqual([0, 0, 0])
    // Follows the pointer; b snaps aside once a's centre passes b's.
    await fireEvent.pointerMove(tabEls[0], { clientX: 160, clientY: 20, pointerId: 1 })
    expect(shifts(tabEls)).toEqual([110, -100, 0])
    expect(tabEls[0].classList.contains('dragging')).toBe(true)
    expect(tabEls[1].classList.contains('animated')).toBe(true)
    // Held at the last slot: it can't leave the strip.
    await fireEvent.pointerMove(tabEls[0], { clientX: 900, clientY: 20, pointerId: 1 })
    expect(shifts(tabEls)).toEqual([200, -100, -100])
    await fireEvent.pointerUp(tabEls[0], { clientX: 900, clientY: 20, pointerId: 1 })
    await fireEvent.click(tabEls[0])
    await tick()
    expect(order()).toEqual(['b.pdf', 'c.pdf', 'a.pdf'])
    // The click after the drag is ignored: the active tab stays.
    expect(tabs.activeId).toBe('C:\\c.pdf')
  })

  it('follows the strip scrolling under the pointer during a drag (edge auto-scroll, wheel)', async () => {
    const { tabEls, container } = mount()
    const strip = container.querySelector<HTMLElement>('.strip')!
    let scroll = 0
    Object.defineProperty(strip, 'scrollLeft', { configurable: true, get: () => scroll, set: (v) => (scroll = v) })
    await fireEvent.pointerDown(tabEls[0], { button: 0, clientX: 50, clientY: 20, pointerId: 1 })
    await fireEvent.pointerMove(tabEls[0], { clientX: 60, clientY: 20, pointerId: 1 })
    expect(shifts(tabEls)).toEqual([10, 0, 0])
    // The strip scrolls 150px with the pointer held still: the tab now covers
    // more than half of b, which makes room.
    scroll = 150
    await fireEvent.scroll(strip)
    expect(shifts(tabEls)).toEqual([160, -100, 0])
    await fireEvent.pointerUp(tabEls[0], { clientX: 60, clientY: 20, pointerId: 1 })
    expect(order()).toEqual(['b.pdf', 'a.pdf', 'c.pdf'])
  })

  it('a plain click still activates the tab', async () => {
    const { tabEls } = mount()
    await fireEvent.pointerDown(tabEls[0], { button: 0, clientX: 50, clientY: 20, pointerId: 1 })
    await fireEvent.pointerUp(tabEls[0], { clientX: 51, clientY: 20, pointerId: 1 })
    await fireEvent.click(tabEls[0])
    expect(tabs.activeId).toBe('C:\\a.pdf')
    expect(order()).toEqual(['a.pdf', 'b.pdf', 'c.pdf'])
  })

  it('Escape cancels a drag: no reorder, no click, and Escape does not reach the app', async () => {
    vi.useFakeTimers()
    const reachedApp = vi.fn()
    window.addEventListener('keydown', reachedApp)
    try {
      const { tabEls } = mount()
      await fireEvent.pointerDown(tabEls[1], { button: 0, clientX: 150, clientY: 20, pointerId: 1 })
      await fireEvent.pointerMove(tabEls[1], { clientX: 40, clientY: 20, pointerId: 1 })
      expect(shifts(tabEls)).toEqual([100, -100, 0]) // held at the first slot
      await fireEvent.keyDown(document.body, { key: 'Escape' })
      expect(reachedApp).not.toHaveBeenCalled()
      // Offsets reset, still animated so the tabs slide back.
      expect(shifts(tabEls)).toEqual([0, 0, 0])
      expect(tabEls[0].classList.contains('animated')).toBe(true)
      await fireEvent.pointerUp(tabEls[1], { clientX: 40, clientY: 20, pointerId: 1 })
      await fireEvent.click(tabEls[1])
      vi.runAllTimers()
      await tick()
      expect(tabEls[0].classList.contains('animated')).toBe(false)
      expect(order()).toEqual(['a.pdf', 'b.pdf', 'c.pdf'])
      expect(tabs.activeId).toBe('C:\\c.pdf')
      // With no drag, Escape passes through again.
      await fireEvent.keyDown(document.body, { key: 'Escape' })
      expect(reachedApp).toHaveBeenCalledOnce()
    } finally {
      window.removeEventListener('keydown', reachedApp)
      vi.useRealTimers()
    }
  })

  it('a cancelled pointer does not reorder', async () => {
    const { tabEls } = mount()
    await fireEvent.pointerDown(tabEls[0], { button: 0, clientX: 50, clientY: 20, pointerId: 1 })
    await fireEvent.pointerMove(tabEls[0], { clientX: 250, clientY: 20, pointerId: 1 })
    await fireEvent.pointerCancel(tabEls[0], { clientX: 250, clientY: 20, pointerId: 1 })
    await fireEvent.pointerUp(tabEls[0], { clientX: 250, clientY: 20, pointerId: 1 })
    expect(order()).toEqual(['a.pdf', 'b.pdf', 'c.pdf'])
  })

  it('a press on the close button never starts a drag', async () => {
    const { tabEls } = mount()
    const close = tabEls[0].querySelector<HTMLElement>('.close')!
    await fireEvent.pointerDown(close, { button: 0, clientX: 90, clientY: 20, pointerId: 1 })
    await fireEvent.pointerMove(tabEls[0], { clientX: 250, clientY: 20, pointerId: 1 })
    expect(shifts(tabEls)).toEqual([0, 0, 0])
    await fireEvent.pointerUp(tabEls[0], { clientX: 250, clientY: 20, pointerId: 1 })
    expect(order()).toEqual(['a.pdf', 'b.pdf', 'c.pdf'])
  })

  it('a finger swipe scrolls the strip instead of reordering', async () => {
    const { tabEls, container } = mount()
    const strip = container.querySelector<HTMLElement>('.strip')!
    strip.scrollLeft = 0
    await fireEvent.pointerDown(tabEls[1], { button: 0, clientX: 150, clientY: 20, pointerId: 2, pointerType: 'touch' })
    await fireEvent.pointerMove(tabEls[1], { clientX: 100, clientY: 20, pointerId: 2, pointerType: 'touch' })
    expect(shifts(tabEls)).toEqual([0, 0, 0])
    await fireEvent.pointerUp(tabEls[1], { clientX: 100, clientY: 20, pointerId: 2, pointerType: 'touch' })
    await fireEvent.click(tabEls[1])
    expect(order()).toEqual(['a.pdf', 'b.pdf', 'c.pdf'])
    // The swipe is not a click on the tab it started on.
    expect(tabs.activeId).toBe('C:\\c.pdf')
  })
})
