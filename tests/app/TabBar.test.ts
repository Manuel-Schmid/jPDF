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
