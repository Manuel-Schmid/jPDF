import { describe, expect, it, vi } from 'vitest'
import { tabMenuItems } from '../../src/app/tabMenu'
import { TabsStore } from '../../src/app/tabs.svelte'
import type { DocumentSession } from '../../src/core/session/session.svelte'
import type { MenuItem } from '../../src/ui/ContextMenu.svelte'

let n = 0
function fake(path: string): DocumentSession {
  return { id: `m${++n}`, path, dispose: vi.fn(async () => {}) } as unknown as DocumentSession
}

function store(...paths: string[]) {
  const t = new TabsStore()
  const list = paths.map(fake)
  for (const s of list) t.add(s)
  return { t, ids: list.map((s) => s.id) }
}

const reveal = () => ({ folder: 'Explorer', reveal: vi.fn() })
const item = (items: MenuItem[], label: string) => items.find((i) => i.label === label)!
const disabled = (items: MenuItem[]) => items.filter((i) => i.disabled).map((i) => i.label)
/** Lets the closeMany started by an item's run() finish. */
const settle = () => new Promise((r) => setTimeout(r, 0))

describe('tabMenuItems', () => {
  it('lists the close entries, then Reveal after a separator, labelled with the platform', () => {
    const { t, ids } = store('a', 'b')
    const items = tabMenuItems(t, ids[0], { folder: 'Finder', reveal: vi.fn() })
    expect(items.map((i) => i.label)).toEqual([
      'Close',
      'Close others',
      'Close tabs to the left',
      'Close tabs to the right',
      'Close all',
      'Reveal in Finder',
    ])
    expect(item(items, 'Reveal in Finder').separatorBefore).toBe(true)
  })

  it('with print, lists Print… before Reveal and prints the right-clicked tab', () => {
    const { t, ids } = store('a', 'b')
    t.activeId = ids[0]
    const print = vi.fn()
    const items = tabMenuItems(t, ids[1], { folder: 'Explorer', reveal: vi.fn(), print })
    expect(items.slice(-2).map((i) => [i.label, !!i.separatorBefore])).toEqual([
      ['Print…', true],
      ['Reveal in Explorer', false],
    ])
    item(items, 'Print…').run()
    expect(print).toHaveBeenCalledWith(t.sessions[1])
  })

  it('with save and saveAs, lists them first in the file group, for the right-clicked tab', () => {
    const { t, ids } = store('a', 'b')
    t.activeId = ids[0]
    const target = t.sessions[1] as { hasChanges?: boolean }
    target.hasChanges = true
    const save = vi.fn()
    const saveAs = vi.fn()
    const items = tabMenuItems(t, ids[1], {
      folder: 'Explorer',
      reveal: vi.fn(),
      save,
      saveAs,
      print: vi.fn(),
    })
    expect(items.slice(-4).map((i) => [i.label, !!i.separatorBefore])).toEqual([
      ['Save', true],
      ['Save as…', false],
      ['Print…', false],
      ['Reveal in Explorer', false],
    ])
    expect(disabled(items)).toEqual(['Close tabs to the right'])
    item(items, 'Save').run()
    item(items, 'Save as…').run()
    expect(save).toHaveBeenCalledWith(t.sessions[1])
    expect(saveAs).toHaveBeenCalledWith(t.sessions[1])
  })

  it('with saveAll, lists Save all after Save as…, enabled while any tab has changes', () => {
    const { t, ids } = store('a', 'b')
    const saveAll = vi.fn()
    const menu = () => tabMenuItems(t, ids[0], { folder: 'Explorer', reveal: vi.fn(), saveAs: vi.fn(), saveAll })
    expect(menu().slice(-3).map((i) => i.label)).toEqual(['Save as…', 'Save all', 'Reveal in Explorer'])
    expect(item(menu(), 'Save all').disabled).toBe(true)
    // Another tab's changes count too.
    ;(t.sessions[1] as { hasChanges?: boolean }).hasChanges = true
    const items = menu()
    expect(item(items, 'Save all').disabled).toBe(false)
    item(items, 'Save all').run()
    expect(saveAll).toHaveBeenCalledOnce()
  })

  it('disables Save when the tab has nothing to save', () => {
    const { t, ids } = store('a')
    const items = tabMenuItems(t, ids[0], {
      folder: 'Explorer',
      reveal: vi.fn(),
      save: vi.fn(),
      saveAs: vi.fn(),
    })
    expect(item(items, 'Save').disabled).toBe(true)
    expect(item(items, 'Save as…').disabled).toBe(false)
  })

  it('disables the entries that would close nothing', () => {
    const { t, ids } = store('a', 'b', 'c')
    expect(disabled(tabMenuItems(t, ids[0], reveal()))).toEqual(['Close tabs to the left'])
    expect(disabled(tabMenuItems(t, ids[1], reveal()))).toEqual([])
    expect(disabled(tabMenuItems(t, ids[2], reveal()))).toEqual(['Close tabs to the right'])
    const one = store('only')
    expect(disabled(tabMenuItems(one.t, one.ids[0], reveal()))).toEqual([
      'Close others',
      'Close tabs to the left',
      'Close tabs to the right',
    ])
  })

  it('acts on the right-clicked tab, not the active one', async () => {
    const { t, ids } = store('a', 'b', 'c', 'd')
    t.activeId = ids[0]
    item(tabMenuItems(t, ids[2], reveal()), 'Close tabs to the right').run()
    await settle()
    expect(t.sessions.map((s) => s.path)).toEqual(['a', 'b', 'c'])
    item(tabMenuItems(t, ids[2], reveal()), 'Close tabs to the left').run()
    await settle()
    expect(t.sessions.map((s) => s.path)).toEqual(['c'])
  })

  it('Close closes that tab; Close others and Close all close the rest', async () => {
    const { t, ids } = store('a', 'b', 'c')
    item(tabMenuItems(t, ids[1], reveal()), 'Close').run()
    await settle()
    expect(t.sessions.map((s) => s.path)).toEqual(['a', 'c'])
    item(tabMenuItems(t, ids[0], reveal()), 'Close others').run()
    await settle()
    expect(t.sessions.map((s) => s.path)).toEqual(['a'])
    item(tabMenuItems(t, ids[0], reveal()), 'Close all').run()
    await settle()
    expect(t.sessions).toEqual([])
  })

  it("reveals the tab's file", () => {
    const { t, ids } = store('C:\\docs\\a.pdf', 'C:\\docs\\b.pdf')
    const r = reveal()
    item(tabMenuItems(t, ids[1], r), 'Reveal in Explorer').run()
    expect(r.reveal).toHaveBeenCalledExactlyOnceWith('C:\\docs\\b.pdf')
  })

  it('enables Save and disables Reveal in Explorer for untitled tabs', () => {
    const t = new TabsStore()
    const u = { id: 'u1', path: 'C:\\temp\\new.pdf', untitled: true, hasChanges: false, dispose: vi.fn(async () => {}) } as unknown as DocumentSession
    t.add(u)
    const items = tabMenuItems(t, u.id, { folder: 'Explorer', reveal: vi.fn(), save: vi.fn(), saveAs: vi.fn() })
    expect(item(items, 'Save').disabled).toBe(false)
    expect(item(items, 'Save as…').disabled).toBe(false)
    expect(item(items, 'Reveal in Explorer').disabled).toBe(true)
  })
})
