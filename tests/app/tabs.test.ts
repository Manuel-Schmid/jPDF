import { describe, expect, it, vi } from 'vitest'
import { generationRuns } from '../../src/ai/runs.svelte'
import { TabsStore } from '../../src/app/tabs.svelte'
import type { DocumentSession } from '../../src/core/session/session.svelte'

let n = 0
function fake(path: string): DocumentSession {
  return { id: `s${++n}`, path, dispose: vi.fn(async () => {}) } as unknown as DocumentSession
}

describe('TabsStore', () => {
  it('add activates new session', () => {
    const t = new TabsStore()
    const a = fake('C:\\a.pdf')
    const b = fake('C:\\b.pdf')
    t.add(a)
    expect(t.activeId).toBe(a.id)
    t.add(b)
    expect(t.activeId).toBe(b.id)
    expect(t.active?.id).toBe(b.id)
    expect(t.sessions).toHaveLength(2)
  })

  it('add can insert at an index without taking the focus (a tab reopened in the background)', () => {
    const t = new TabsStore()
    const a = fake('C:\a.pdf')
    const b = fake('C:\b.pdf')
    const c = fake('C:\c.pdf')
    expect(t.add(b, null, false)).toBe(true)
    // The first tab becomes active even in the background: something must be.
    expect(t.activeId).toBe(b.id)
    t.add(a, 0, false)
    t.add(c, 9, false)
    expect(t.sessions.map((s) => s.path)).toEqual(['C:\a.pdf', 'C:\b.pdf', 'C:\c.pdf'])
    expect(t.activeId).toBe(b.id)
    const dup = fake('c:\A.PDF')
    expect(t.add(dup, null, false)).toBe(false)
    expect(t.activeId).toBe(b.id)
    expect(dup.dispose).toHaveBeenCalled()
  })

  it('move puts a tab at an index of the strip and keeps the active tab', () => {
    const t = new TabsStore()
    const [a, b, c] = [fake('C:\\a.pdf'), fake('C:\\b.pdf'), fake('C:\\c.pdf')]
    t.add(a)
    t.add(b)
    t.add(c)
    const order = () => t.sessions.map((s) => s.path.slice(3, 4))
    expect(t.move(a.id, 2)).toBe(true)
    expect(order()).toEqual(['b', 'c', 'a'])
    expect(t.move(a.id, 0)).toBe(true)
    expect(order()).toEqual(['a', 'b', 'c'])
    // Clamped to the strip.
    expect(t.move(b.id, 9)).toBe(true)
    expect(order()).toEqual(['a', 'c', 'b'])
    expect(t.move(b.id, -3)).toBe(true)
    expect(order()).toEqual(['b', 'a', 'c'])
    // Already there, or not a tab: nothing changes.
    expect(t.move(b.id, 0)).toBe(false)
    expect(t.move('nope', 1)).toBe(false)
    expect(order()).toEqual(['b', 'a', 'c'])
    expect(t.activeId).toBe(c.id)
  })

  it('add same path twice activates existing, keeps one tab', () => {
    const t = new TabsStore()
    const a = fake('C:\\a.pdf')
    const b = fake('C:\\b.pdf')
    const dup = fake('c:\\A.PDF')
    t.add(a)
    t.add(b)
    t.add(dup)
    expect(t.sessions).toHaveLength(2)
    expect(t.activeId).toBe(a.id)
  })

  it('add disposes a rejected duplicate session', () => {
    const t = new TabsStore()
    const a = fake('C:\\a.pdf')
    const dup = fake('c:\\A.PDF')
    t.add(a)
    t.add(dup)
    expect(dup.dispose).toHaveBeenCalledOnce()
    expect(a.dispose).not.toHaveBeenCalled()
  })

  it('findByPath matches case-insensitively', () => {
    const t = new TabsStore()
    const a = fake('C:\\docs\\a.pdf')
    t.add(a)
    expect(t.findByPath('c:\\DOCS\\A.PDF')?.id).toBe(a.id)
    expect(t.findByPath('C:\\other.pdf')).toBeUndefined()
  })

  it('close active activates right neighbour, else left', async () => {
    const t = new TabsStore()
    const [a, b, c] = [fake('a'), fake('b'), fake('c')]
    t.add(a)
    t.add(b)
    t.add(c)
    t.activeId = b.id
    await t.close(b.id)
    expect(t.activeId).toBe(c.id)
    await t.close(c.id)
    expect(t.activeId).toBe(a.id)
  })

  it('close inactive keeps the active tab', async () => {
    const t = new TabsStore()
    const [a, b] = [fake('a'), fake('b')]
    t.add(a)
    t.add(b)
    await t.close(a.id)
    expect(t.activeId).toBe(b.id)
  })

  it('close last leaves activeId null and calls dispose', async () => {
    const t = new TabsStore()
    const a = fake('a')
    t.add(a)
    await t.close(a.id)
    expect(t.activeId).toBeNull()
    expect(t.active).toBeNull()
    expect(a.dispose).toHaveBeenCalledOnce()
  })

  it('close asks the close guard and keeps the tab when it refuses', async () => {
    const guard = vi.fn(async () => false)
    const t = new TabsStore(guard)
    const a = fake('a')
    t.add(a)
    expect(await t.close(a.id)).toBe(false)
    expect(guard).toHaveBeenCalledWith(t.sessions[0])
    expect(t.sessions).toHaveLength(1)
    expect(t.activeId).toBe(a.id)
    expect(a.dispose).not.toHaveBeenCalled()
    guard.mockResolvedValueOnce(true)
    expect(await t.close(a.id)).toBe(true)
    expect(t.sessions).toHaveLength(0)
  })

  it('close runs onClose for a closing tab before disposing it, never for one that stays', async () => {
    const guard = vi.fn(async () => false)
    const onClose = vi.fn((s: DocumentSession) => expect(s.dispose).not.toHaveBeenCalled())
    const t = new TabsStore(guard, onClose)
    const a = fake('a')
    t.add(a)
    await t.close(a.id)
    expect(onClose).not.toHaveBeenCalled()
    guard.mockResolvedValueOnce(true)
    await t.close(a.id)
    expect(onClose).toHaveBeenCalledExactlyOnceWith(a, 0)
    expect(a.dispose).toHaveBeenCalled()
  })

  it('onClose gets the index the closing tab had in the strip', async () => {
    const onClose = vi.fn()
    const t = new TabsStore(async () => true, onClose)
    const [a, b, c] = [fake('C:\\a.pdf'), fake('C:\\b.pdf'), fake('C:\\c.pdf')]
    t.add(a)
    t.add(b)
    t.add(c)
    await t.close(b.id)
    expect(onClose).toHaveBeenLastCalledWith(b, 1)
    await t.closeMany([a.id, c.id])
    expect(onClose.mock.calls.slice(1)).toEqual([[a, 0], [c, 0]])
  })

  it('closing a tab stops its explanation generation and forgets it', async () => {
    const t = new TabsStore()
    const [a, b] = [fake('a'), fake('b')]
    t.add(a)
    t.add(b)
    const [ca, cb] = [new AbortController(), new AbortController()]
    generationRuns.update(a.id, { status: 'running', controller: ca })
    generationRuns.update(b.id, { status: 'running', controller: cb })
    await t.close(a.id)
    expect(ca.signal.aborted).toBe(true)
    expect(generationRuns.get(a.id)).toBeUndefined()
    // Other tabs keep generating.
    expect(cb.signal.aborted).toBe(false)
    expect(generationRuns.isActive(b.id)).toBe(true)
    generationRuns.clear(b.id)
  })

  it('a tab that stays open keeps its generation', async () => {
    const t = new TabsStore(async () => false)
    const a = fake('a')
    t.add(a)
    const c = new AbortController()
    generationRuns.update(a.id, { status: 'running', controller: c })
    await t.close(a.id)
    expect(c.signal.aborted).toBe(false)
    expect(generationRuns.isActive(a.id)).toBe(true)
    generationRuns.clear(a.id)
  })

  it('next/prev wrap around', () => {
    const t = new TabsStore()
    const [a, b, c] = [fake('a'), fake('b'), fake('c')]
    t.add(a)
    t.add(b)
    t.add(c)
    t.next()
    expect(t.activeId).toBe(a.id)
    t.prev()
    expect(t.activeId).toBe(c.id)
    t.prev()
    expect(t.activeId).toBe(b.id)
  })

  it('next/prev do nothing without tabs', () => {
    const t = new TabsStore()
    t.next()
    t.prev()
    expect(t.activeId).toBeNull()
  })

  describe('closing several tabs (tab menu)', () => {
    function four(guard?: (s: DocumentSession) => Promise<boolean>) {
      const t = new TabsStore(guard)
      const list = [fake('a'), fake('b'), fake('c'), fake('d')]
      for (const s of list) t.add(s)
      return { t, ids: list.map((s) => s.id) }
    }

    it('closeTargets picks the others, the ones to the left / right, or all, in strip order', () => {
      const { t, ids } = four()
      const [a, b, c, d] = ids
      expect(t.closeTargets(b, 'others')).toEqual([a, c, d])
      expect(t.closeTargets(b, 'left')).toEqual([a])
      expect(t.closeTargets(b, 'right')).toEqual([c, d])
      expect(t.closeTargets(b, 'all')).toEqual(ids)
    })

    it('closeTargets is empty at the edges and with a single tab', () => {
      const { t, ids } = four()
      expect(t.closeTargets(ids[0], 'left')).toEqual([])
      expect(t.closeTargets(ids[3], 'right')).toEqual([])
      const one = new TabsStore()
      const a = fake('a')
      one.add(a)
      expect(one.closeTargets(a.id, 'others')).toEqual([])
      expect(one.closeTargets(a.id, 'all')).toEqual([a.id])
      expect(one.closeTargets('missing', 'others')).toEqual([])
    })

    it('closeMany closes every tab and leaves the right-clicked one active', async () => {
      const { t, ids } = four()
      t.activeId = ids[3]
      expect(await t.closeMany(t.closeTargets(ids[1], 'others'))).toBe(true)
      expect(t.sessions.map((s) => s.id)).toEqual([ids[1]])
      expect(t.activeId).toBe(ids[1])
    })

    it('closeMany asks the close-many guard once for every tab, and closes them all', async () => {
      const many = vi.fn(async () => true)
      const t = new TabsStore(undefined, undefined, many)
      const list = [fake('a'), fake('b'), fake('c')]
      for (const s of list) t.add(s)
      expect(await t.closeMany([list[0].id, 'missing', list[2].id])).toBe(true)
      expect(many.mock.calls.map(([l]) => l.map((s) => s.path))).toEqual([['a', 'c']])
      expect(t.sessions.map((s) => s.path)).toEqual(['b'])
    })

    it('closeMany keeps every tab when the guard refuses (Cancel)', async () => {
      const t = new TabsStore(undefined, undefined, async () => false)
      const list = [fake('a'), fake('b')]
      for (const s of list) t.add(s)
      expect(await t.closeMany(list.map((s) => s.id))).toBe(false)
      expect(t.sessions).toHaveLength(2)
      expect(list[0].dispose).not.toHaveBeenCalled()
    })

    it('closeMany by default asks each tab in turn and, at a refusal, keeps them all', async () => {
      const guard = vi.fn(async (s: DocumentSession) => s.path !== 'c')
      const { t, ids } = four(guard)
      expect(await t.closeMany(t.closeTargets(ids[0], 'right'))).toBe(false)
      // c refused, d never asked, and b (allowed) is kept too.
      expect(guard.mock.calls.map(([s]) => s.path)).toEqual(['b', 'c'])
      expect(t.sessions.map((s) => s.path)).toEqual(['a', 'b', 'c', 'd'])
    })

    it('closeMany does not ask the single-tab guard again after the batch prompt', async () => {
      const guard = vi.fn(async () => false)
      const t = new TabsStore(guard, undefined, async () => true)
      const a = fake('a')
      t.add(a)
      expect(await t.closeMany([a.id])).toBe(true)
      expect(guard).not.toHaveBeenCalled()
      expect(t.sessions).toHaveLength(0)
    })

    it('closeMany skips tabs that are already gone', async () => {
      const { t, ids } = four()
      expect(await t.closeMany(['missing', ids[0]])).toBe(true)
      expect(t.sessions).toHaveLength(3)
    })
  })

  describe('untitled tabs', () => {
    function untitled(fileName: string, hasChanges = false, path = `C:\\temp\\${fileName}.pdf`): DocumentSession {
      return {
        id: `u-${++n}`,
        path,
        fileName,
        untitled: true,
        hasChanges,
        dispose: vi.fn(async () => {}),
      } as unknown as DocumentSession
    }

    it('findByPath ignores untitled temp paths', () => {
      const t = new TabsStore()
      const u = untitled('Untitled', false, 'C:\\temp\\blank.pdf')
      t.add(u)
      expect(t.findByPath('C:\\temp\\blank.pdf')).toBeUndefined()
    })

    it('findEmptyUntitled finds only an untouched untitled tab', () => {
      const t = new TabsStore()
      const edited = untitled('Untitled', true)
      t.add(edited)
      expect(t.findEmptyUntitled()).toBeUndefined()
      const blank = untitled('Untitled 2', false)
      t.add(blank)
      expect(t.findEmptyUntitled()?.id).toBe(blank.id)
    })

    it('nextUntitledTitle numbers untitled tabs starting at Untitled, then Untitled 2, 3, …', () => {
      const t = new TabsStore()
      expect(t.nextUntitledTitle()).toBe('Untitled')
      const u1 = untitled('Untitled', true)
      t.add(u1)
      expect(t.nextUntitledTitle()).toBe('Untitled 2')
      t.add(untitled('Untitled 2', true))
      expect(t.nextUntitledTitle()).toBe('Untitled 3')
    })
  })
})
