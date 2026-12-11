import { describe, expect, it, vi } from 'vitest'
import { findFileEntry, readFingerprint, withMovedEntry, type FileEntry } from '../../../src/core/settings/fileMemory'

type Entry = FileEntry & { n: number }
const entry = (path: string, n: number, fingerprint?: string): Entry => ({ path, n, ...(fingerprint && { fingerprint }) })

/** `exists` answering from a set of paths that still exist. */
const existing = (...paths: string[]) => vi.fn(async (p: string) => paths.includes(p))

describe('findFileEntry', () => {
  it('finds an entry by path, case-insensitively, without asking whether files exist', async () => {
    const exists = existing()
    const list = [entry('C:\\a.pdf', 1, 'f1')]
    expect(await findFileEntry(list, 'c:\\A.PDF', 'other', exists)).toEqual({ entry: list[0] })
    expect(exists).not.toHaveBeenCalled()
  })

  it('finds a moved file by its fingerprint when its old path is gone', async () => {
    const list = [entry('C:\\a.pdf', 1, 'f1'), entry('C:\\old\\b.pdf', 2, 'f2')]
    expect(await findFileEntry(list, 'D:\\new\\b.pdf', 'f2', existing('C:\\a.pdf'))).toEqual({
      entry: list[1],
      movedFrom: 'C:\\old\\b.pdf',
    })
  })

  it('leaves a copy fresh: the original with the same fingerprint still exists', async () => {
    const list = [entry('C:\\b.pdf', 1, 'f')]
    expect(await findFileEntry(list, 'C:\\b (1).pdf', 'f', existing('C:\\b.pdf'))).toBeUndefined()
  })

  it('takes the most recent entry whose file is gone, skipping originals that still exist', async () => {
    const list = [entry('C:\\copy.pdf', 1, 'f'), entry('C:\\gone1.pdf', 2, 'f'), entry('C:\\gone2.pdf', 3, 'f')]
    const exists = existing('C:\\copy.pdf')
    expect((await findFileEntry(list, 'C:\\new.pdf', 'f', exists))?.entry.n).toBe(2)
    // Stops at the first match.
    expect(exists.mock.calls.map(([p]) => p)).toEqual(['C:\\copy.pdf', 'C:\\gone1.pdf'])
  })

  it('finds nothing without a fingerprint, or for entries stored without one', async () => {
    const exists = existing()
    const list = [entry('C:\\a.pdf', 1)]
    expect(await findFileEntry(list, 'C:\\b.pdf', undefined, exists)).toBeUndefined()
    expect(await findFileEntry(list, 'C:\\b.pdf', 'f', exists)).toBeUndefined()
    expect(exists).not.toHaveBeenCalled()
  })

  it('assumes the old file still exists when that cannot be checked', async () => {
    const list = [entry('C:\\a.pdf', 1, 'f')]
    const failing = vi.fn(async () => Promise.reject(new Error('no access')))
    expect(await findFileEntry(list, 'C:\\b.pdf', 'f', failing)).toBeUndefined()
  })
})

describe('withMovedEntry', () => {
  it('moves the entry to the new path in its place and leaves the others alone', () => {
    const list = [entry('C:\\a.pdf', 1, 'f1'), entry('C:\\b.pdf', 2, 'f2'), entry('C:\\c.pdf', 3)]
    expect(withMovedEntry(list, 'c:\\B.PDF', 'D:\\b.pdf')).toEqual([
      list[0],
      entry('D:\\b.pdf', 2, 'f2'),
      list[2],
    ])
    expect(list[1].path).toBe('C:\\b.pdf')
  })
})

describe('readFingerprint', () => {
  it('keeps a non-empty string and drops anything else', () => {
    expect(readFingerprint('ab12')).toBe('ab12')
    for (const v of [undefined, null, '', 1, {}]) expect(readFingerprint(v)).toBeUndefined()
  })
})
