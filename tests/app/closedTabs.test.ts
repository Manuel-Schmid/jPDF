import { describe, expect, it } from 'vitest'
import { ClosedTabs } from '../../src/app/closedTabs'
import type { DocumentSession } from '../../src/core/session/session.svelte'
import type { DocumentView } from '../../src/core/settings/viewMemory'

function fake(path: string, view: DocumentView | null = null, untitled = false): DocumentSession {
  return { path, untitled, currentView: () => view } as unknown as DocumentSession
}

describe('ClosedTabs', () => {
  it('gives back the closed tabs most recent first, with their place in the strip and their view', () => {
    const c = new ClosedTabs()
    const view = { page: 3, offset: 0.25, scale: 1.5 }
    c.remember(fake('C:\\a.pdf', view), 2)
    c.remember(fake('C:\\b.pdf'), 0)
    expect(c.size).toBe(2)
    expect(c.take()).toEqual({ path: 'C:\\b.pdf', index: 0, view: null })
    expect(c.take()).toEqual({ path: 'C:\\a.pdf', index: 2, view })
    expect(c.take()).toBeUndefined()
  })

  it('does not remember untitled tabs', () => {
    const c = new ClosedTabs()
    c.remember(fake('C:\\temp\\blank.pdf', null, true), 0)
    expect(c.size).toBe(0)
  })

  it('keeps only the last few, and a file closed again only once', () => {
    const c = new ClosedTabs(3)
    for (const p of ['a', 'b', 'c', 'd']) c.remember(fake(`C:\\${p}.pdf`), 0)
    c.remember(fake('c:\\C.PDF'), 1)
    expect([c.take(), c.take(), c.take()].map((t) => t?.path)).toEqual(['c:\\C.PDF', 'C:\\d.pdf', 'C:\\b.pdf'])
    expect(c.take()).toBeUndefined()
  })
})
