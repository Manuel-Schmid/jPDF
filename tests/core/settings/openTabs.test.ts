import { describe, expect, it, vi } from 'vitest'
import {
  insertIndex,
  readOpenTabs,
  restoreTabs,
  shouldRestore,
  tabsToSave,
  type OpenTabs,
  type SavedTab,
  type TabToSave,
} from '../../../src/core/settings/openTabs'

const view = (page: number) => ({ page, offset: 0.25, scale: 1.5 })
const saved = (paths: string[], active = 0, afterUpdate?: string): OpenTabs => ({
  tabs: paths.map((path, i) => ({ path, view: view(i + 1) })),
  active,
  ...(afterUpdate ? { afterUpdate } : {}),
})

describe('readOpenTabs', () => {
  it('reads tabs, the active index and the update marker', () => {
    const v = { tabs: [{ path: 'a.pdf', view: view(3) }, { path: 'b.pdf', view: null }], active: 1, afterUpdate: '1.5.0' }
    expect(readOpenTabs(v)).toEqual(v)
  })

  it('is null when absent, malformed or empty', () => {
    for (const v of [undefined, null, 'x', {}, { tabs: 'x' }, { tabs: [] }, { tabs: [{ path: '' }, 3] }]) {
      expect(readOpenTabs(v)).toBeNull()
    }
  })

  it('drops malformed tabs and views, and falls back to the first tab for a bad active index', () => {
    const v = { tabs: [{ path: 'a.pdf', view: { page: 0, offset: 0, scale: 1 } }, { nope: 1 }, { path: 'b.pdf' }], active: 7, afterUpdate: 3 }
    expect(readOpenTabs(v)).toEqual({ tabs: [{ path: 'a.pdf', view: null }, { path: 'b.pdf', view: null }], active: 0 })
  })
})

describe('shouldRestore', () => {
  it('restores when the setting is on, or right after an update to the running version', () => {
    expect(shouldRestore(null, true, '1.5.0')).toBe(false)
    expect(shouldRestore(saved(['a.pdf']), true, '1.5.0')).toBe(true)
    expect(shouldRestore(saved(['a.pdf']), false, '1.5.0')).toBe(false)
    expect(shouldRestore(saved(['a.pdf'], 0, '1.5.0'), false, '1.5.0')).toBe(true)
  })

  it('ignores the update marker when another version runs (the update failed or was cancelled)', () => {
    expect(shouldRestore(saved(['a.pdf'], 0, '1.5.0'), false, '1.4.6')).toBe(false)
  })
})

describe('tabsToSave', () => {
  const tab = (id: string, path: string, current: ReturnType<typeof view> | null, initial: ReturnType<typeof view> | null = null): TabToSave => ({
    id,
    path,
    currentView: () => current,
    initialView: initial,
  })
  const tabs = [tab('s1', 'a.pdf', view(4)), tab('s2', 'b.pdf', null, view(9)), tab('s3', 'c.pdf', null)]

  it('saves the tabs in order with their views and the active one when the setting is on', () => {
    expect(tabsToSave(tabs, 's2', true, undefined, null)).toEqual({
      tabs: [{ path: 'a.pdf', view: view(4) }, { path: 'b.pdf', view: view(9) }, { path: 'c.pdf', view: null }],
      active: 1,
    })
  })

  it('saves nothing when the setting is off, unless quitting for an update', () => {
    expect(tabsToSave(tabs, 's1', false, undefined, null)).toBeNull()
    expect(tabsToSave(tabs, 's3', false, '1.5.0', null)).toEqual({ ...tabsToSave(tabs, 's3', true, undefined, null), afterUpdate: '1.5.0' })
  })

  it('saves nothing without tabs', () => {
    expect(tabsToSave([], null, true, '1.5.0', null)).toBeNull()
  })

  it('a plain quit keeps a pending reopen after an update', () => {
    const pending = saved(['x.pdf'], 0, '1.5.0')
    expect(tabsToSave(tabs, 's1', false, undefined, pending)).toBe(pending)
    expect(tabsToSave(tabs, 's1', true, undefined, pending)).toBe(pending)
    expect(tabsToSave(tabs, 's1', false, undefined, saved(['x.pdf']))).toBeNull()
  })

  it('leaves out untitled tabs; an untitled active tab hands over to the nearest kept tab before it, else after it', () => {
    const u = (id: string) => ({ ...tab(id, `C:\\temp\\${id}.pdf`, null), untitled: true })
    const mixed = [u('u1'), tab('s1', 'a.pdf', null), u('u2'), tab('s2', 'b.pdf', null), u('u3')]
    const paths = (o: OpenTabs | null) => o?.tabs.map((t) => t.path)
    expect(paths(tabsToSave(mixed, 's2', true, undefined, null))).toEqual(['a.pdf', 'b.pdf'])
    expect(tabsToSave(mixed, 's2', true, undefined, null)?.active).toBe(1)
    expect(tabsToSave(mixed, 'u2', true, undefined, null)?.active).toBe(0)
    expect(tabsToSave(mixed, 'u3', true, undefined, null)?.active).toBe(1)
    expect(tabsToSave(mixed, 'u1', true, undefined, null)?.active).toBe(0)
    expect(tabsToSave([u('u1')], 'u1', true, '1.5.0', null)).toBeNull()
  })
})

describe('insertIndex', () => {
  it('puts a tab after the last reopened one before it, else before the first after it, else at the end', () => {
    const placed = [{ path: 'b.pdf', order: 1 }, { path: 'd.pdf', order: 3 }]
    // `x.pdf` was opened from the command line meanwhile and stays last.
    const paths = ['b.pdf', 'd.pdf', 'x.pdf']
    expect(insertIndex(paths, placed, 0)).toBe(0)
    expect(insertIndex(paths, placed, 2)).toBe(1)
    expect(insertIndex(paths, placed, 4)).toBe(2)
    expect(insertIndex(['x.pdf'], [], 0)).toBe(1)
  })

  it('ignores reopened tabs that were closed meanwhile and compares paths case-insensitively', () => {
    expect(insertIndex(['B.PDF', 'x.pdf'], [{ path: 'a.pdf', order: 0 }, { path: 'b.pdf', order: 1 }], 2)).toBe(1)
  })
})

describe('restoreTabs', () => {
  /** A strip the fake `open` fills like TabsStore.add does. */
  function strip(fail: string[] = []) {
    const paths: string[] = []
    let active: string | null = null
    const order: string[] = []
    const open = vi.fn(async (tab: SavedTab, at: number | null, activate: boolean) => {
      order.push(tab.path)
      if (fail.includes(tab.path)) throw new Error('NotFound')
      if (paths.includes(tab.path)) return false
      paths.splice(at ?? paths.length, 0, tab.path)
      if (activate || active === null) active = tab.path
      return true
    })
    const failed = vi.fn()
    return { paths, open, failed, order, active: () => active, deps: { open, paths: () => paths, failed } }
  }

  it('opens the active tab first, then the others in order, each in its place, leaving the focus on the active one', async () => {
    const s = strip()
    const { firstShown, done } = restoreTabs(saved(['a.pdf', 'b.pdf', 'c.pdf', 'd.pdf'], 2), s.deps)
    await firstShown
    await done
    expect(s.order).toEqual(['c.pdf', 'a.pdf', 'b.pdf', 'd.pdf'])
    expect(s.paths).toEqual(['a.pdf', 'b.pdf', 'c.pdf', 'd.pdf'])
    expect(s.active()).toBe('c.pdf')
    expect(s.open.mock.calls.map((c) => c[2])).toEqual([true, false, false, false])
    expect(s.open.mock.calls[0][0]).toEqual({ path: 'c.pdf', view: view(3) })
    expect(s.failed).not.toHaveBeenCalled()
  })

  it('keeps a file opened meanwhile after the reopened tabs', async () => {
    const s = strip()
    const { firstShown, done } = restoreTabs(saved(['a.pdf', 'b.pdf', 'c.pdf'], 1), s.deps)
    await firstShown
    s.paths.push('x.pdf')
    await done
    expect(s.paths).toEqual(['a.pdf', 'b.pdf', 'c.pdf', 'x.pdf'])
  })

  it('skips files that cannot be opened and reports them once, together', async () => {
    const s = strip(['a.pdf', 'c.pdf'])
    const { firstShown, done } = restoreTabs(saved(['a.pdf', 'b.pdf', 'c.pdf'], 0), s.deps)
    await firstShown
    await done
    expect(s.paths).toEqual(['b.pdf'])
    expect(s.failed).toHaveBeenCalledTimes(1)
    expect(s.failed).toHaveBeenCalledWith(['a.pdf', 'c.pdf'])
  })
})
