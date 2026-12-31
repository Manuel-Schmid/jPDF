import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({
  savePdf: vi.fn(),
  askToSave: vi.fn(),
  askToSaveAll: vi.fn(),
  saveDialog: vi.fn(),
  pathExists: vi.fn(),
  confirmAction: vi.fn(),
  readDocument: vi.fn(),
  writeTempCopy: vi.fn(async () => 'C:\\temp\\copy.pdf'),
  removeBlankPdf: vi.fn(async () => {}),
}))
vi.mock('../../src/core/ipc/api', async (orig) => ({
  ...(await orig<typeof import('../../src/core/ipc/api')>()),
  savePdf: h.savePdf,
  pathExists: h.pathExists,
  readDocument: h.readDocument,
  writeTempCopy: h.writeTempCopy,
  removeBlankPdf: h.removeBlankPdf,
}))
vi.mock('../../src/app/ConfirmClose.svelte', () => ({ askToSave: h.askToSave, askToSaveAll: h.askToSaveAll }))
vi.mock('@tauri-apps/plugin-dialog', () => ({ save: h.saveDialog }))
vi.mock('../../src/ui/ConfirmDialog.svelte', () => ({ confirmAction: h.confirmAction }))

import {
  confirmAndClose,
  confirmCloseAll,
  pendingChanges,
  registerSaveCommands,
  saveAll,
  saveChanges,
  saveSession,
  saveSessionAs,
  savesSettled,
  SAVE_WAIT_LIMIT_MS,
  SAVE_WAIT_NOTICE_MS,
} from '../../src/app/saveFlow'
import { commands } from '../../src/core/registry/commands'
import { addAnnotations, deleteAnnotations, flattenAnnotations, reorderAnnotations, updateAnnotation } from '../../src/core/session/commands'
import { History } from '../../src/core/session/history.svelte'
import type { Explanation, InkAnnotation } from '../../src/core/session/model'
import { deletePage, insertBlankPage, movePages } from '../../src/core/session/pageCommands'
import { identityPages, type PageEntry, type PageSpec } from '../../src/core/session/pages'
import type { DocumentSession } from '../../src/core/session/session.svelte'
import { AnnotationStore } from '../../src/core/session/store.svelte'
import { tabs } from '../../src/app/tabs.svelte'
import { toasts } from '../../src/ui/toasts.svelte'
import { settings } from '../../src/core/settings/settings.svelte'

function ink(id: string, sourceRef: string | null = null, author = 'JuliePDF'): InkAnnotation {
  return {
    kind: 'ink', id, page: 0, sourceRef, modifiedAt: '2026-11-18T10:00:00Z', author,
    strokes: [[[0, 0], [10, 10]]], color: [1, 0, 0], width: 2, opacity: 1, blend: 'normal', role: 'pen',
  }
}

let sessionCount = 0

function fakeSession(path = 'C:\\docs\\a.pdf', loaded: InkAnnotation[] = [], untitled?: { title: string }) {
  const store = new AnnotationStore()
  store.load(loaded)
  const history = new History(store)
  const s = {
    id: `session-${++sessionCount}`,
    path,
    fileName: untitled?.title ?? path.split('\\').pop()!,
    untitled: !!untitled,
    store,
    history,
    get dirty() {
      return history.isDirty
    },
    get hasChanges() {
      return history.isDirty || s.pendingEdit !== null
    },
    setPath: vi.fn((p: string) => {
      s.untitled = false
      s.path = p
      s.fileName = p.split('\\').pop()!
    }),
    suppress: vi.fn(),
    /** Page plan to save (null: pages unchanged), see DocumentSession.pagePlan. */
    plan: null as PageSpec[] | null,
    pagePlan: vi.fn((): Promise<PageSpec[]> | null => (s.plan ? Promise.resolve(s.plan) : null)),
    /** The page list (identity only matters: page operations replace it). */
    pages: [] as PageEntry[],
    /** Set when the session no longer matches its file and must not save. */
    broken: false,
    /** Explanation slots; `toSave` is what explanationsToSave() returns. */
    explanations: [] as (Explanation | null)[],
    toSave: undefined as (Explanation | null)[] | undefined,
    explanationsToSave: vi.fn(() => s.toSave),
    markExplanationsSaved: vi.fn(),
    /** Bookmark flags; `bookmarksToSend` is what bookmarksToSave() returns. */
    bookmarks: [] as boolean[],
    bookmarksToSend: undefined as boolean[] | undefined,
    bookmarksToSave: vi.fn(() => s.bookmarksToSend),
    markBookmarksSaved: vi.fn(),
    /** What loadSaved() reads from the saved file. */
    reloaded: [] as InkAnnotation[],
    loadSaved: vi.fn(async () => ({ annotations: s.reloaded })),
    applyReload: vi.fn((loaded: { annotations: InkAnnotation[] }) => {
      store.load(loaded.annotations)
      history.reset()
    }),
    pendingEdit: null as (() => void) | null,
    commitPendingEdit() {
      const commit = s.pendingEdit
      s.pendingEdit = null
      commit?.()
    },
  }
  return s as typeof s & DocumentSession
}

function deferred<T>() {
  let resolve!: (v: T) => void
  const promise = new Promise<T>((r) => (resolve = r))
  return { promise, resolve }
}

beforeEach(() => {
  h.savePdf.mockReset()
  h.askToSave.mockReset()
  h.askToSaveAll.mockReset()
  h.saveDialog.mockReset()
  h.pathExists.mockReset()
  h.pathExists.mockResolvedValue(false)
  h.confirmAction.mockReset()
  vi.spyOn(console, 'error').mockImplementation(() => {})
})
afterEach(() => {
  for (const t of [...toasts.items]) toasts.dismiss(t.id)
  tabs.sessions = []
  tabs.activeId = null
  vi.restoreAllMocks()
})

describe('saveSession', () => {
  it('sends changedSince as upserts and deletedSourceRefs as deletes', async () => {
    const s = fakeSession('C:\\docs\\a.pdf', [ink('old1', '10R'), ink('old2', '12R')])
    s.history.execute(deleteAnnotations([s.store.get('old1')!]))
    s.history.execute(addAnnotations([ink('new')]))
    h.savePdf.mockResolvedValue({ refs: { new: '20R' } })
    expect(await saveSession(s)).toBe(true)
    expect(h.savePdf).toHaveBeenCalledWith('C:\\docs\\a.pdf', 'C:\\docs\\a.pdf', [ink('new')], [{ id: 'old1', sourceRef: '10R' }])
  })

  it('sends the z-order of reordered pages; the save clears it', async () => {
    const s = fakeSession(undefined, [ink('a', '10R'), ink('b', '11R')])
    s.history.execute(reorderAnnotations([s.store.get('a')!], 'front'))
    expect(s.dirty).toBe(true)
    h.savePdf.mockResolvedValue({ refs: {} })
    expect(await saveSession(s)).toBe(true)
    const order = [{ page: 0, annotations: [{ id: 'b', sourceRef: '11R' }, { id: 'a', sourceRef: '10R' }] }]
    expect(h.savePdf).toHaveBeenCalledWith('C:\\docs\\a.pdf', 'C:\\docs\\a.pdf', [], [], undefined, order)
    expect(s.dirty).toBe(false)
    expect(s.store.pageOrders()).toEqual([])
  })

  it('on success calls markSaved(refs) and markClean', async () => {
    const s = fakeSession()
    s.history.execute(addAnnotations([ink('new')]))
    const markSaved = vi.spyOn(s.store, 'markSaved')
    const markClean = vi.spyOn(s.history, 'markClean')
    h.savePdf.mockResolvedValue({ refs: { new: '20R' } })
    await saveSession(s)
    expect(markSaved).toHaveBeenCalledWith({ new: '20R' }, [], [])
    expect(markClean).toHaveBeenCalled()
    expect(s.dirty).toBe(false)
    expect(s.store.get('new')!.sourceRef).toBe('20R')
    expect(s.suppress).toHaveBeenCalledWith(['20R'])
  })

  it('on Locked shows error toast with Save As action and keeps dirty', async () => {
    const s = fakeSession()
    s.history.execute(addAnnotations([ink('new')]))
    h.savePdf.mockRejectedValue({ code: 'Locked', message: 'C:\\docs\\a.pdf: denied' })
    expect(await saveSession(s)).toBe(false)
    expect(s.dirty).toBe(true)
    expect(toasts.items).toHaveLength(1)
    expect(toasts.items[0].kind).toBe('error')
    expect(toasts.items[0].action?.label).toBe('Save As…')
    expect(s.store.changedSince().map((a) => a.id)).toEqual(['new'])
  })

  it('on other errors shows the message without an action and keeps dirty', async () => {
    const s = fakeSession()
    s.history.execute(addAnnotations([ink('new')]))
    h.savePdf.mockRejectedValue({ code: 'InvalidPdf', message: 'unsupported annotation kind' })
    expect(await saveSession(s)).toBe(false)
    expect(s.dirty).toBe(true)
    expect(toasts.items[0].message).toContain('unsupported annotation kind')
    expect(toasts.items[0].action).toBeUndefined()
  })

  it('sends author "JuliePDF" when an annotation has none', async () => {
    const s = fakeSession()
    s.history.execute(addAnnotations([ink('new', null, '')]))
    h.savePdf.mockResolvedValue({ refs: {} })
    await saveSession(s)
    expect(h.savePdf.mock.calls[0][2][0].author).toBe('JuliePDF')
  })

  it('to another path writes from the current path and points the session at the target', async () => {
    const s = fakeSession('C:\\docs\\a.pdf')
    h.savePdf.mockResolvedValue({ refs: {} })
    expect(await saveSession(s, 'D:\\out\\b.pdf')).toBe(true)
    expect(h.savePdf).toHaveBeenCalledWith('C:\\docs\\a.pdf', 'D:\\out\\b.pdf', [], [])
    expect(s.path).toBe('D:\\out\\b.pdf')
    expect(s.fileName).toBe('b.pdf')
  })

  it('keeps edits made while the save is in flight dirty and saves them next time', async () => {
    const s = fakeSession('C:\\docs\\a.pdf', [ink('old', '10R')])
    s.history.execute(addAnnotations([ink('a')]))
    const first = deferred<{ refs: Record<string, string> }>()
    h.savePdf.mockReturnValueOnce(first.promise)
    const saving = saveSession(s)
    s.history.execute(addAnnotations([ink('b')]))
    s.history.execute(updateAnnotation(s.store.get('a')!, { ...ink('a'), width: 5 }))
    s.history.execute(deleteAnnotations([s.store.get('old')!]))
    first.resolve({ refs: { a: '20R' } })
    expect(await saving).toBe(true)
    expect(s.dirty).toBe(true)

    h.savePdf.mockResolvedValueOnce({ refs: { b: '21R' } })
    await saveSession(s)
    const [, , upserts, deletes] = h.savePdf.mock.calls[1]
    expect(upserts.map((a: InkAnnotation) => [a.id, a.sourceRef, a.width])).toEqual([
      ['a', '20R', 5],
      ['b', null, 2],
    ])
    expect(deletes).toEqual([{ id: 'old', sourceRef: '10R' }])
    expect(s.dirty).toBe(false)
  })

  it('a second save waits for the one in flight', async () => {
    const s = fakeSession()
    s.history.execute(addAnnotations([ink('a')]))
    const first = deferred<{ refs: Record<string, string> }>()
    h.savePdf.mockReturnValueOnce(first.promise).mockResolvedValueOnce({ refs: {} })
    const one = saveSession(s)
    const two = saveSession(s, 'C:\\docs\\copy.pdf')
    await Promise.resolve()
    expect(h.savePdf).toHaveBeenCalledTimes(1)
    first.resolve({ refs: { a: '20R' } })
    expect(await Promise.all([one, two])).toEqual([true, true])
    expect(h.savePdf.mock.calls[1].slice(0, 3)).toEqual(['C:\\docs\\a.pdf', 'C:\\docs\\copy.pdf', []])
  })
})

describe('saving explanations', () => {
  const ex = (text: string): Explanation => ({ text, model: 'm', createdAt: 't' })

  it('sends no explanations when neither the file nor the session has any', async () => {
    const s = fakeSession()
    s.history.execute(addAnnotations([ink('a')]))
    h.savePdf.mockResolvedValue({ refs: {} })
    await saveSession(s)
    expect(h.savePdf.mock.calls[0]).toHaveLength(4)
    expect(s.markExplanationsSaved).toHaveBeenCalledWith(undefined)
  })

  it('sends the slots (without a plan) and records them as saved', async () => {
    const s = fakeSession()
    s.toSave = [ex('a'), null]
    h.savePdf.mockResolvedValue({ refs: {} })
    expect(await saveSession(s)).toBe(true)
    expect(h.savePdf).toHaveBeenCalledWith(s.path, s.path, [], [], undefined, [], s.toSave)
    expect(s.markExplanationsSaved).toHaveBeenCalledWith(s.toSave)
    expect(s.loadSaved).not.toHaveBeenCalled()
  })

  it('sends them together with a page plan', async () => {
    const s = fakeSession()
    s.plan = [{ kind: 'source', index: 1, rotate: 0 }]
    s.toSave = [ex('b')]
    h.savePdf.mockResolvedValue({ refs: {} })
    await saveSession(s)
    expect(h.savePdf.mock.calls[0].slice(4)).toEqual([s.plan, [], s.toSave])
  })

  it('keeps explanations edited while a page save reloads the file', async () => {
    const s = fakeSession()
    s.plan = [{ kind: 'source', index: 0, rotate: 0 }]
    s.explanations = [null]
    s.toSave = s.explanations
    const write = deferred<{ refs: Record<string, string> }>()
    h.savePdf.mockReturnValueOnce(write.promise)
    s.applyReload.mockImplementation(() => {
      s.store.load([])
      s.history.reset()
      s.explanations = [null]
    })
    const saving = saveSession(s)
    await vi.waitFor(() => expect(h.savePdf).toHaveBeenCalled())
    s.explanations = [ex('typed while saving')]
    write.resolve({ refs: {} })
    await saving
    expect(s.explanations[0]?.text).toBe('typed while saving')
    expect(s.history.canUndo).toBe(true)
  })
})

describe('saving bookmarks', () => {
  it('sends none when neither the file nor the session has any', async () => {
    const s = fakeSession()
    s.history.execute(addAnnotations([ink('a')]))
    h.savePdf.mockResolvedValue({ refs: {} })
    await saveSession(s)
    expect(h.savePdf.mock.calls[0]).toHaveLength(4)
    expect(s.markBookmarksSaved).toHaveBeenCalledWith(undefined)
  })

  it('sends the flags (with or without explanations) and records them as saved', async () => {
    const s = fakeSession()
    s.bookmarksToSend = [true, false]
    h.savePdf.mockResolvedValue({ refs: {} })
    expect(await saveSession(s)).toBe(true)
    expect(h.savePdf).toHaveBeenCalledWith(s.path, s.path, [], [], undefined, [], undefined, s.bookmarksToSend)
    expect(s.markBookmarksSaved).toHaveBeenCalledWith(s.bookmarksToSend)
    const t = fakeSession()
    t.toSave = [null, null]
    t.bookmarksToSend = [false, true]
    h.savePdf.mockClear()
    await saveSession(t)
    expect(h.savePdf.mock.calls[0].slice(6)).toEqual([t.toSave, t.bookmarksToSend])
  })

  it('keeps bookmarks toggled while a page save reloads the file', async () => {
    const s = fakeSession()
    s.plan = [{ kind: 'source', index: 0, rotate: 0 }]
    s.bookmarks = [false]
    s.bookmarksToSend = s.bookmarks
    const write = deferred<{ refs: Record<string, string> }>()
    h.savePdf.mockReturnValueOnce(write.promise)
    s.applyReload.mockImplementation(() => {
      s.store.load([])
      s.history.reset()
      s.bookmarks = [false]
    })
    const saving = saveSession(s)
    await vi.waitFor(() => expect(h.savePdf).toHaveBeenCalled())
    s.bookmarks = [true]
    write.resolve({ refs: {} })
    await saving
    expect(s.bookmarks).toEqual([true])
    expect(s.history.canUndo).toBe(true)
  })
})

describe('pendingChanges after page operations', () => {
  /** Saved: a on page 0, b on page 1, c on page 2. */
  function threePages() {
    const s = fakeSession('C:\\docs\\a.pdf', [
      ink('a', '10R'), { ...ink('b', '11R'), page: 1 }, { ...ink('c', '12R'), page: 2 },
    ])
    s.pages = identityPages(3)
    return s
  }

  it('leaves out saved annotations that only moved with their kept page', () => {
    const s = threePages()
    s.history.execute(deletePage(s, 0)!)
    const { upserts, deletes } = pendingChanges(s)
    expect(upserts).toEqual([])
    expect(deletes).toEqual([{ id: 'a', sourceRef: '10R' }])
    s.history.execute(insertBlankPage(s, -1, { width: 10, height: 10, rotate: 0 }))
    expect(pendingChanges(s).upserts).toEqual([])
  })

  it('leaves out saved annotations on moved pages', () => {
    const s = threePages()
    s.history.execute(movePages(s, [0], 3)!)
    s.history.execute(movePages(s, [0, 2], 1)!)
    expect(s.store.all().map((a) => `${a.id}@${a.page}`).sort()).toEqual(['a@1', 'b@0', 'c@2'])
    expect(pendingChanges(s).upserts).toEqual([])
  })

  it('still sends moved annotations that were edited or never saved', () => {
    const s = threePages()
    s.history.execute(addAnnotations([{ ...ink('new'), page: 2 }]))
    s.history.execute(deletePage(s, 0)!)
    s.history.execute(updateAnnotation(s.store.get('c')!, { ...s.store.get('c')!, width: 7 }))
    expect(pendingChanges(s).upserts.map((a) => `${a.id}@${a.page}`)).toEqual(['c@1', 'new@1'])
  })

  it('sends a moved annotation whose page is saved as a copy (an earlier entry keeps the file page)', () => {
    const s = threePages()
    // [page 0 (copy, first), page 0 (with a), …]: the writer keeps the object for the first.
    s.store.remapPages((p) => p + 1)
    s.pages = [{ kind: 'source', source: 0, rotate: 0 }, ...identityPages(3)]
    expect(pendingChanges(s).upserts.map((a) => `${a.id}@${a.page}`)).toEqual(['a@1'])
  })
})

describe('saving page changes', () => {
  const plan: PageSpec[] = [{ kind: 'source', index: 0, rotate: 90 }, { kind: 'blank', width: 10, height: 20, rotate: 0 }]

  it('sends no page plan and keeps the history when the pages are unchanged', async () => {
    const s = fakeSession()
    s.history.execute(addAnnotations([ink('a')]))
    h.savePdf.mockResolvedValue({ refs: { a: '20R' } })
    await saveSession(s)
    expect(h.savePdf.mock.calls[0]).toHaveLength(4)
    expect(s.loadSaved).not.toHaveBeenCalled()
    expect(s.history.canUndo).toBe(true)
  })

  it('sends the page plan, then reloads from the saved file with an empty history', async () => {
    const s = fakeSession('C:\\docs\\a.pdf', [ink('old', '10R')])
    s.history.execute(addAnnotations([ink('a')]))
    s.plan = plan
    s.reloaded = [ink('old', '30R'), ink('a', '31R')]
    h.savePdf.mockResolvedValue({ refs: { a: '20R' } })
    expect(await saveSession(s)).toBe(true)
    expect(h.savePdf).toHaveBeenCalledWith('C:\\docs\\a.pdf', 'C:\\docs\\a.pdf', [ink('a')], [], plan, [])
    expect(s.applyReload).toHaveBeenCalledOnce()
    expect(s.store.get('a')!.sourceRef).toBe('31R')
    expect(s.history.canUndo).toBe(false)
    expect(s.history.canRedo).toBe(false)
    expect(s.dirty).toBe(false)
  })

  it('Save As with page changes reloads from the new file', async () => {
    const s = fakeSession('C:\\docs\\a.pdf')
    s.plan = plan
    h.savePdf.mockResolvedValue({ refs: {} })
    s.loadSaved.mockImplementation(async () => {
      expect(s.path).toBe('D:\\out\\b.pdf')
      return { annotations: [] }
    })
    expect(await saveSession(s, 'D:\\out\\b.pdf')).toBe(true)
    expect(s.applyReload).toHaveBeenCalledOnce()
  })

  it('keeps annotation edits made while saving (dirty, undoable) across the reload', async () => {
    const s = fakeSession('C:\\docs\\a.pdf', [ink('old', '10R'), ink('gone', '11R')])
    s.plan = plan
    s.reloaded = [ink('old', '30R'), ink('gone', '31R')]
    const first = deferred<{ refs: Record<string, string> }>()
    h.savePdf.mockReturnValueOnce(first.promise)
    const saving = saveSession(s)
    s.history.execute(addAnnotations([ink('b')]))
    s.history.execute(updateAnnotation(s.store.get('old')!, { ...ink('old', '10R'), width: 7 }))
    s.history.execute(deleteAnnotations([s.store.get('gone')!]))
    first.resolve({ refs: {} })
    expect(await saving).toBe(true)
    expect(s.store.all().map((a) => [a.id, a.sourceRef, (a as InkAnnotation).width])).toEqual([
      ['old', '30R', 7],
      ['b', null, 2],
    ])
    expect(s.dirty).toBe(true)
    s.history.undo()
    expect(s.store.all().map((a) => a.id)).toEqual(['old', 'gone'])
    expect(s.history.canUndo).toBe(false)
  })

  it('keeps edits made while the saved file is being loaded', async () => {
    const s = fakeSession('C:\\docs\\a.pdf', [ink('old', '10R')])
    s.plan = plan
    const load = deferred<{ annotations: InkAnnotation[] }>()
    s.loadSaved.mockReturnValueOnce(load.promise)
    h.savePdf.mockResolvedValue({ refs: {} })
    const saving = saveSession(s)
    await vi.waitFor(() => expect(s.loadSaved).toHaveBeenCalled())
    s.history.execute(addAnnotations([ink('late')]))
    load.resolve({ annotations: [ink('old', '30R')] })
    expect(await saving).toBe(true)
    expect(s.store.all().map((a) => a.id)).toEqual(['old', 'late'])
    expect(s.dirty).toBe(true)
  })

  it('drops edits with a warning when a page operation happened while loading', async () => {
    const s = fakeSession('C:\\docs\\a.pdf', [ink('old', '10R')])
    s.plan = plan
    const load = deferred<{ annotations: InkAnnotation[] }>()
    s.loadSaved.mockReturnValueOnce(load.promise)
    h.savePdf.mockResolvedValue({ refs: {} })
    const saving = saveSession(s)
    await vi.waitFor(() => expect(s.loadSaved).toHaveBeenCalled())
    s.history.execute(addAnnotations([ink('late')]))
    s.pages = []
    load.resolve({ annotations: [ink('old', '30R')] })
    expect(await saving).toBe(true)
    expect(s.store.all().map((a) => a.id)).toEqual(['old'])
    expect(toasts.items.at(-1)?.message).toBe('Changes made while saving were not kept')
  })

  it('warns when a page operation alone was made while loading', async () => {
    const s = fakeSession('C:\docs\a.pdf', [ink('old', '10R')])
    s.plan = plan
    const load = deferred<{ annotations: InkAnnotation[] }>()
    s.loadSaved.mockReturnValueOnce(load.promise)
    h.savePdf.mockResolvedValue({ refs: {} })
    const saving = saveSession(s)
    await vi.waitFor(() => expect(s.loadSaved).toHaveBeenCalled())
    s.pages = []
    load.resolve({ annotations: [ink('old', '30R')] })
    expect(await saving).toBe(true)
    expect(toasts.items.at(-1)?.message).toBe('Changes made while saving were not kept')
  })

  it('retries a failed reload once', async () => {
    const s = fakeSession('C:\\docs\\a.pdf', [ink('old', '10R')])
    s.plan = plan
    h.savePdf.mockResolvedValue({ refs: {} })
    s.loadSaved.mockRejectedValueOnce(new Error('busy'))
    s.reloaded = [ink('old', '30R')]
    expect(await saveSession(s)).toBe(true)
    expect(s.loadSaved).toHaveBeenCalledTimes(2)
    expect(s.broken).toBe(false)
    expect(s.store.get('old')!.sourceRef).toBe('30R')
  })

  it('after a reload that keeps failing the session cannot save and closes without asking', async () => {
    const s = fakeSession('C:\\docs\\a.pdf', [ink('old', '10R')])
    s.history.execute(addAnnotations([ink('a')]))
    s.plan = plan
    h.savePdf.mockResolvedValue({ refs: {} })
    s.loadSaved.mockRejectedValue(new Error('gone'))
    expect(await saveSession(s)).toBe(true)
    expect(s.loadSaved).toHaveBeenCalledTimes(2)
    expect(s.applyReload).not.toHaveBeenCalled()
    expect(s.broken).toBe(true)
    expect(toasts.items.at(-1)).toMatchObject({ kind: 'error' })
    expect(toasts.items.at(-1)?.message).toContain('could not be reloaded')
    h.savePdf.mockClear()
    expect(await saveSession(s)).toBe(false)
    expect(h.savePdf).not.toHaveBeenCalled()
    expect(toasts.items.at(-1)?.message).toContain('Close and reopen')
    h.saveDialog.mockResolvedValue('D:\\out\\b.pdf')
    expect(await saveSessionAs(s)).toBe(false)
    expect(h.saveDialog).not.toHaveBeenCalled()
    expect(h.savePdf).not.toHaveBeenCalled()
    expect(await confirmAndClose(s)).toBe(true)
    expect(h.askToSave).not.toHaveBeenCalled()
  })
})

describe('restacking while a page change is saved', () => {
  it('keeps the new order after the reload, as an undoable step', async () => {
    const s = fakeSession('C:\\docs\\a.pdf', [ink('a', '10R'), ink('b', '11R'), ink('c', '12R')])
    s.pages = identityPages(1)
    s.plan = [{ kind: 'source', index: 0, rotate: 90 }]
    s.reloaded = [ink('a', '10R'), ink('b', '11R'), ink('c', '12R')]
    const write = deferred<{ refs: Record<string, string> }>()
    h.savePdf.mockReturnValue(write.promise)
    const saving = saveSession(s)
    s.history.execute(reorderAnnotations([s.store.get('a')!], 'front'))
    write.resolve({ refs: {} })
    expect(await saving).toBe(true)
    const order = () => s.store.byPage(0).map((a) => a.id)
    expect(order()).toEqual(['b', 'c', 'a'])
    expect(s.dirty).toBe(true)
    s.history.undo()
    expect(order()).toEqual(['a', 'b', 'c'])
  })

  it('adds no step when nothing was restacked', async () => {
    const s = fakeSession('C:\\docs\\a.pdf', [ink('a', '10R'), { ...ink('b', '11R'), flattened: true }])
    s.pages = identityPages(1)
    s.plan = [{ kind: 'source', index: 0, rotate: 90 }]
    s.reloaded = [ink('a', '10R')]
    h.savePdf.mockResolvedValue({ refs: {} })
    expect(await saveSession(s)).toBe(true)
    expect(s.dirty).toBe(false)
  })
})

describe('saving a document whose file is gone', () => {
  const missing = { code: 'NotFound', message: 'a.pdf' }
  function goneSession() {
    // Loaded with old, edited and removed; `added` was saved since then, so only its later file had it.
    const s = fakeSession('C:\\docs\\a.pdf', [ink('old', '10R'), ink('edited', '11R'), ink('added', '30R')])
    s.pages = identityPages(1)
    Object.assign(s, { doc: { getData: async () => new Uint8Array([1]) }, explanationsKnown: true })
    s.store.update('edited', { ...ink('edited', '11R'), width: 9 })
    h.readDocument.mockResolvedValue({
      annotations: [ink('old', '10R'), ink('edited', '11R'), ink('removed', '12R')], explanations: [null], bookmarks: [false],
    })
    s.history.execute(addAnnotations([ink('new')]))
    return s
  }

  it('Save says so and offers Save As', async () => {
    h.savePdf.mockRejectedValue(missing)
    expect(await saveSession(goneSession())).toBe(false)
    expect(toasts.items.at(-1)?.message).toBe('Could not save: a.pdf was moved or deleted')
    expect(toasts.items.at(-1)?.action?.label).toBe('Save As…')
    expect(h.writeTempCopy).not.toHaveBeenCalled()
  })

  it('the message about a failed save goes once a save works', async () => {
    const s = fakeSession('C:\\docs\\a.pdf', [])
    s.history.execute(addAnnotations([ink('new')]))
    h.savePdf.mockRejectedValueOnce({ code: 'Locked', message: 'a.pdf' }).mockResolvedValueOnce({ refs: {} })
    expect(await saveSession(s)).toBe(false)
    expect(toasts.items).toHaveLength(1)
    expect(await saveSession(s)).toBe(true)
    expect(toasts.items).toHaveLength(0)
  })

  it.each(['C:\\docs\\b.pdf', 'C:\\docs\\a.pdf'])('Save As %s writes everything that differs from the loaded bytes', async (target) => {
    const s = goneSession()
    h.savePdf.mockRejectedValueOnce(missing).mockResolvedValueOnce({ refs: {} })
    expect(await saveSession(s, target)).toBe(true)
    const [source, to, upserts, deletes, , orders] = h.savePdf.mock.calls[1]
    expect([source, to]).toEqual(['C:\\temp\\copy.pdf', target])
    expect(upserts.map((a: InkAnnotation) => [a.id, a.sourceRef])).toEqual([['edited', '11R'], ['added', null], ['new', null]])
    expect(deletes).toEqual([{ id: 'removed', sourceRef: '12R' }])
    expect(orders[0].annotations.map((a: { id: string }) => a.id)).toEqual(['old', 'edited', 'added', 'new'])
    expect(s.path).toBe(target)
    expect(h.removeBlankPdf).toHaveBeenCalledWith('C:\\temp\\copy.pdf')
  })
})

describe('sourceRefs across undo and saves', () => {
  it('add, edit, save, undo, save: the upsert keeps the saved ref (no duplicate)', async () => {
    const s = fakeSession()
    s.history.execute(addAnnotations([ink('a')]))
    s.history.execute(updateAnnotation(s.store.get('a')!, { ...ink('a'), width: 5 }))
    h.savePdf.mockResolvedValueOnce({ refs: { a: '20R' } })
    await saveSession(s)
    s.history.undo()
    expect(s.store.get('a')!.sourceRef).toBe('20R')
    h.savePdf.mockResolvedValueOnce({ refs: { a: '20R' } })
    await saveSession(s)
    const [, , upserts, deletes] = h.savePdf.mock.calls[1]
    expect(upserts.map((a: InkAnnotation) => [a.id, a.sourceRef, a.width])).toEqual([['a', '20R', 2]])
    expect(deletes).toEqual([])
  })

  it('load, delete, save, undo, save: re-added as a new object, 10R not deleted again', async () => {
    const s = fakeSession('C:\\docs\\a.pdf', [ink('old', '10R')])
    s.history.execute(deleteAnnotations([s.store.get('old')!]))
    h.savePdf.mockResolvedValueOnce({ refs: {} })
    await saveSession(s)
    expect(h.savePdf.mock.calls[0][3]).toEqual([{ id: 'old', sourceRef: '10R' }])
    s.history.undo()
    expect(s.store.get('old')!.sourceRef).toBeNull()
    h.savePdf.mockResolvedValueOnce({ refs: { old: '30R' } })
    await saveSession(s)
    const [, , upserts, deletes] = h.savePdf.mock.calls[1]
    expect(upserts.map((a: InkAnnotation) => [a.id, a.sourceRef])).toEqual([['old', null]])
    expect(deletes).toEqual([])
    expect(s.store.get('old')!.sourceRef).toBe('30R')
  })

  it('undo during an in-flight save still ends with correct refs', async () => {
    const s = fakeSession('C:\\docs\\a.pdf', [ink('old', '10R')])
    s.history.execute(addAnnotations([ink('a')]))
    s.history.execute(deleteAnnotations([s.store.get('old')!]))
    const first = deferred<{ refs: Record<string, string> }>()
    h.savePdf.mockReturnValueOnce(first.promise)
    const saving = saveSession(s)
    expect(h.savePdf.mock.calls[0].slice(2)).toEqual([[ink('a')], [{ id: 'old', sourceRef: '10R' }]])
    s.history.undo() // re-adds old (its file object is being deleted)
    s.history.undo() // removes a (its file object is being written)
    first.resolve({ refs: { a: '20R' } })
    expect(await saving).toBe(true)
    expect(s.dirty).toBe(true)
    expect(s.store.get('old')!.sourceRef).toBeNull()

    h.savePdf.mockResolvedValueOnce({ refs: { old: '31R' } })
    await saveSession(s)
    const [, , upserts, deletes] = h.savePdf.mock.calls[1]
    expect(upserts.map((a: InkAnnotation) => [a.id, a.sourceRef])).toEqual([['old', null]])
    expect(deletes).toEqual([{ id: 'a', sourceRef: '20R' }])
    expect(s.dirty).toBe(false)
  })

  it('a failed save does not block the saves queued behind it', async () => {
    const s = fakeSession()
    s.history.execute(addAnnotations([ink('a')]))
    let fail!: (e: unknown) => void
    h.savePdf
      .mockReturnValueOnce(new Promise((_, reject) => (fail = reject)))
      .mockResolvedValueOnce({ refs: { a: '20R' } })
    const one = saveSession(s)
    const two = saveSession(s)
    fail({ code: 'Io', message: 'disk full' })
    expect(await one).toBe(false)
    expect(await two).toBe(true)
    expect(s.dirty).toBe(false)
  })
})

describe('saveSessionAs', () => {
  it('asks for a .pdf target named like the current file and saves there', async () => {
    const s = fakeSession('C:\\docs\\a.pdf')
    h.saveDialog.mockResolvedValue('D:\\out\\b.pdf')
    h.savePdf.mockResolvedValue({ refs: {} })
    expect(await saveSessionAs(s)).toBe(true)
    expect(h.saveDialog).toHaveBeenCalledWith({
      defaultPath: 'C:\\docs\\a.pdf',
      filters: [{ name: 'PDF', extensions: ['pdf'] }],
    })
    expect(s.path).toBe('D:\\out\\b.pdf')
  })

  it('puts the saved file first in the recent files; not when the save fails or is cancelled', async () => {
    const add = vi.spyOn(settings, 'addRecentFile').mockImplementation(() => {})
    try {
      const s = fakeSession('C:\\docs\\a.pdf')
      h.saveDialog.mockResolvedValueOnce(null)
      expect(await saveSessionAs(s)).toBe(false)
      h.saveDialog.mockResolvedValue('D:\\out\\b.pdf')
      h.savePdf.mockRejectedValueOnce(new Error('disk full'))
      vi.spyOn(console, 'error').mockImplementationOnce(() => {})
      expect(await saveSessionAs(s)).toBe(false)
      expect(add).not.toHaveBeenCalled()
      h.savePdf.mockResolvedValue({ refs: {} })
      expect(await saveSessionAs(s)).toBe(true)
      expect(add).toHaveBeenCalledExactlyOnceWith('D:\\out\\b.pdf')
    } finally {
      add.mockRestore()
    }
  })

  it('an untitled tab saved for the first time goes into the recent files', async () => {
    const add = vi.spyOn(settings, 'addRecentFile').mockImplementation(() => {})
    try {
      const s = fakeSession('C:\\temp\\blank.pdf', [], { title: 'Untitled' })
      h.saveDialog.mockResolvedValue('D:\\out\\new.pdf')
      h.savePdf.mockResolvedValue({ refs: {} })
      expect(await saveChanges(s)).toBe(true)
      expect(add).toHaveBeenCalledExactlyOnceWith('D:\\out\\new.pdf')
    } finally {
      add.mockRestore()
    }
  })

  it('refuses a target that is open in another tab', async () => {
    const s = fakeSession('C:\\docs\\a.pdf')
    const other = fakeSession('D:\\out\\b.pdf')
    tabs.sessions = [s, other]
    h.saveDialog.mockResolvedValue('d:\\OUT\\B.pdf')
    expect(await saveSessionAs(s)).toBe(false)
    expect(h.savePdf).not.toHaveBeenCalled()
    expect(toasts.items.map((t) => [t.kind, t.message])).toEqual([
      ['error', 'This file is open in another tab — close it first'],
    ])
    expect(s.path).toBe('C:\\docs\\a.pdf')
  })

  it('may save over its own file', async () => {
    const s = fakeSession('C:\\docs\\a.pdf')
    tabs.sessions = [s]
    h.saveDialog.mockResolvedValue('C:\\docs\\a.pdf')
    h.savePdf.mockResolvedValue({ refs: {} })
    expect(await saveSessionAs(s)).toBe(true)
  })

  it('appends .pdf to a typed name and saves when that file does not exist', async () => {
    const s = fakeSession('C:\\docs\\a.pdf')
    h.saveDialog.mockResolvedValue('D:\\out\\b')
    h.savePdf.mockResolvedValue({ refs: {} })
    expect(await saveSessionAs(s)).toBe(true)
    expect(h.pathExists).toHaveBeenCalledWith('D:\\out\\b.pdf')
    expect(h.savePdf).toHaveBeenCalledWith('C:\\docs\\a.pdf', 'D:\\out\\b.pdf', [], [])
  })

  it('asks before replacing the file the appended .pdf names, and Replace saves there', async () => {
    const s = fakeSession('C:\\docs\\a.pdf')
    h.saveDialog.mockResolvedValue('D:\\out\\b')
    h.pathExists.mockResolvedValue(true)
    h.confirmAction.mockResolvedValue(true)
    h.savePdf.mockResolvedValue({ refs: {} })
    expect(await saveSessionAs(s)).toBe(true)
    expect(h.confirmAction).toHaveBeenCalledWith('b.pdf already exists. Replace it?', 'Replace')
    expect(h.savePdf).toHaveBeenCalledWith('C:\\docs\\a.pdf', 'D:\\out\\b.pdf', [], [])
  })

  it('writes nothing when replacing the appended .pdf name is cancelled', async () => {
    const s = fakeSession('C:\\docs\\a.pdf')
    h.saveDialog.mockResolvedValue('D:\\out\\b')
    h.pathExists.mockResolvedValue(true)
    h.confirmAction.mockResolvedValue(false)
    expect(await saveSessionAs(s)).toBe(false)
    expect(h.savePdf).not.toHaveBeenCalled()
    expect(toasts.items).toHaveLength(0)
    expect(s.path).toBe('C:\\docs\\a.pdf')
  })

  it('still refuses the appended .pdf name after Replace when it is open in another tab', async () => {
    const s = fakeSession('C:\\docs\\a.pdf')
    const other = fakeSession('D:\\out\\b.pdf')
    tabs.sessions = [s, other]
    h.saveDialog.mockResolvedValue('D:\\out\\b')
    h.pathExists.mockResolvedValue(true)
    h.confirmAction.mockResolvedValue(true)
    expect(await saveSessionAs(s)).toBe(false)
    expect(h.savePdf).not.toHaveBeenCalled()
    expect(toasts.items.map((t) => t.message)).toEqual(['This file is open in another tab — close it first'])
  })

  it('does not ask when the appended .pdf name is free', async () => {
    const s = fakeSession('C:\\docs\\a.pdf')
    h.saveDialog.mockResolvedValue('D:\\out\\b')
    h.pathExists.mockResolvedValue(false)
    h.savePdf.mockResolvedValue({ refs: {} })
    expect(await saveSessionAs(s)).toBe(true)
    expect(h.confirmAction).not.toHaveBeenCalled()
  })

  it('does not second-guess a .pdf path the dialog returned', async () => {
    const s = fakeSession('C:\\docs\\a.pdf')
    h.saveDialog.mockResolvedValue('D:\\out\\b.pdf')
    h.pathExists.mockResolvedValue(true)
    h.savePdf.mockResolvedValue({ refs: {} })
    expect(await saveSessionAs(s)).toBe(true)
    expect(h.pathExists).not.toHaveBeenCalled()
  })

  it('does nothing when the dialog is cancelled', async () => {
    const s = fakeSession()
    h.saveDialog.mockResolvedValue(null)
    expect(await saveSessionAs(s)).toBe(false)
    expect(h.savePdf).not.toHaveBeenCalled()
  })
})

describe('confirmAndClose', () => {
  it('returns true without prompting when not dirty', async () => {
    const s = fakeSession()
    expect(await confirmAndClose(s)).toBe(true)
    expect(h.askToSave).not.toHaveBeenCalled()
  })

  it('Save keeps the tab when edits made during the save are still unsaved', async () => {
    const s = fakeSession()
    s.history.execute(addAnnotations([ink('a')]))
    h.askToSave.mockResolvedValue('save')
    const write = deferred<{ refs: Record<string, string> }>()
    h.savePdf.mockReturnValueOnce(write.promise)
    const closing = confirmAndClose(s)
    await vi.waitFor(() => expect(h.savePdf).toHaveBeenCalled())
    s.history.execute(addAnnotations([ink('b')]))
    write.resolve({ refs: { a: '20R' } })
    expect(await closing).toBe(false)
  })

  it('Save saves and closes; a failed save keeps the tab', async () => {
    const s = fakeSession()
    s.history.execute(addAnnotations([ink('new')]))
    h.askToSave.mockResolvedValue('save')
    h.savePdf.mockRejectedValueOnce({ code: 'Io', message: 'disk full' })
    expect(await confirmAndClose(s)).toBe(false)
    h.savePdf.mockResolvedValueOnce({ refs: { new: '20R' } })
    expect(await confirmAndClose(s)).toBe(true)
    expect(h.askToSave).toHaveBeenCalledWith('a.pdf')
    expect(s.dirty).toBe(false)
  })

  it("Don't save closes without saving; Cancel keeps the tab", async () => {
    const s = fakeSession()
    s.history.execute(addAnnotations([ink('new')]))
    h.askToSave.mockResolvedValueOnce('discard')
    expect(await confirmAndClose(s)).toBe(true)
    h.askToSave.mockResolvedValueOnce('cancel')
    expect(await confirmAndClose(s)).toBe(false)
    expect(h.savePdf).not.toHaveBeenCalled()
  })
})

describe('closing while a save is running', () => {
  it('waits for the save and closes without asking about what it writes', async () => {
    const s = fakeSession()
    s.history.execute(addAnnotations([ink('a')]))
    const write = deferred<{ refs: Record<string, string> }>()
    h.savePdf.mockReturnValueOnce(write.promise)
    void saveSession(s)
    let closed: boolean | null = null
    const closing = confirmAndClose(s).then((ok) => (closed = ok))
    await new Promise((r) => setTimeout(r, 0))
    expect(closed).toBeNull()
    write.resolve({ refs: { a: '20R' } })
    await closing
    expect(closed).toBe(true)
    expect(h.askToSave).not.toHaveBeenCalled()
    expect(h.savePdf).toHaveBeenCalledTimes(1)
  })

  it('asks once the save has finished when it failed or left edits unsaved', async () => {
    const failing = fakeSession('C:\\failing.pdf')
    failing.history.execute(addAnnotations([ink('a')]))
    h.savePdf.mockRejectedValueOnce({ code: 'Io', message: 'disk full' })
    void saveSession(failing)
    h.askToSave.mockResolvedValue('cancel')
    expect(await confirmAndClose(failing)).toBe(false)
    expect(h.askToSave).toHaveBeenCalledWith('failing.pdf')

    const edited = fakeSession('C:\\edited.pdf')
    edited.history.execute(addAnnotations([ink('b')]))
    const write = deferred<{ refs: Record<string, string> }>()
    h.savePdf.mockReturnValueOnce(write.promise)
    void saveSession(edited)
    const closing = confirmAndClose(edited)
    edited.history.execute(addAnnotations([ink('c')]))
    write.resolve({ refs: { b: '20R' } })
    expect(await closing).toBe(false)
    expect(h.askToSave).toHaveBeenLastCalledWith('edited.pdf')
  })

  it('closing several tabs (or quitting) waits for all their saves', async () => {
    const a = fakeSession('C:\\a.pdf')
    const b = fakeSession('C:\\b.pdf')
    const writes = [a, b].map((s) => {
      s.history.execute(addAnnotations([ink(`ink-${s.id}`)]))
      const write = deferred<{ refs: Record<string, string> }>()
      h.savePdf.mockReturnValueOnce(write.promise)
      void saveSession(s)
      return write
    })
    let closed: boolean | null = null
    const closing = confirmCloseAll([a, b]).then((ok) => (closed = ok))
    writes[0].resolve({ refs: {} })
    await new Promise((r) => setTimeout(r, 0))
    expect(closed).toBeNull()
    writes[1].resolve({ refs: {} })
    await closing
    expect(closed).toBe(true)
    expect(h.askToSave).not.toHaveBeenCalled()
    expect(h.askToSaveAll).not.toHaveBeenCalled()
  })

  describe('a save that takes long', () => {
    beforeEach(() => {
      vi.useFakeTimers()
      h.confirmAction.mockReset()
    })
    afterEach(() => {
      vi.useRealTimers()
    })

    function slowSave(path: string) {
      const s = fakeSession(path)
      s.history.execute(addAnnotations([ink(`ink-${s.id}`)]))
      const write = deferred<{ refs: Record<string, string> }>()
      h.savePdf.mockReturnValueOnce(write.promise)
      void saveSession(s)
      return { s, write }
    }
    const waitingToast = () => toasts.items.find((t) => t.message.includes('to finish saving'))

    it('shows what closing waits for after a moment, and hides it when the save ends', async () => {
      const { s, write } = slowSave('C:\\slow.pdf')
      const closing = confirmAndClose(s)
      await vi.advanceTimersByTimeAsync(SAVE_WAIT_NOTICE_MS - 100)
      expect(waitingToast()).toBeUndefined()
      await vi.advanceTimersByTimeAsync(200)
      expect(waitingToast()?.message).toBe('Waiting for slow.pdf to finish saving…')
      // Sticky: still there long after an ordinary toast would have gone.
      await vi.advanceTimersByTimeAsync(10_000)
      expect(waitingToast()).toBeDefined()
      write.resolve({ refs: {} })
      expect(await closing).toBe(true)
      expect(waitingToast()).toBeUndefined()
      expect(h.confirmAction).not.toHaveBeenCalled()
    })

    it('a quick save shows nothing', async () => {
      const { s, write } = slowSave('C:\\quick.pdf')
      const closing = confirmAndClose(s)
      await vi.advanceTimersByTimeAsync(100)
      write.resolve({ refs: {} })
      expect(await closing).toBe(true)
      await vi.advanceTimersByTimeAsync(SAVE_WAIT_NOTICE_MS)
      expect(waitingToast()).toBeUndefined()
    })

    it('after the time limit asks whether to keep waiting; Cancel keeps the tab open', async () => {
      const { s, write } = slowSave('C:\\hanging.pdf')
      h.confirmAction.mockResolvedValueOnce(false)
      const closing = confirmAndClose(s)
      await vi.advanceTimersByTimeAsync(SAVE_WAIT_LIMIT_MS)
      expect(await closing).toBe(false)
      expect(h.confirmAction).toHaveBeenCalledWith(
        'Saving hanging.pdf has not finished yet. Keep waiting, or cancel closing?',
        'Keep waiting',
        expect.any(AbortSignal),
      )
      expect(waitingToast()).toBeUndefined()
      expect(h.askToSave).not.toHaveBeenCalled()
      write.resolve({ refs: {} })
    })

    it('Keep waiting waits another period; the question closes itself when the save ends', async () => {
      const { s, write } = slowSave('C:\\hanging.pdf')
      h.confirmAction.mockResolvedValueOnce(true)
      let signal: AbortSignal | undefined
      h.confirmAction.mockImplementationOnce((_m: string, _l: string, sig: AbortSignal) => {
        signal = sig
        return new Promise(() => {})
      })
      let closed: boolean | null = null
      const closing = confirmAndClose(s).then((ok) => (closed = ok))
      await vi.advanceTimersByTimeAsync(SAVE_WAIT_LIMIT_MS)
      expect(h.confirmAction).toHaveBeenCalledTimes(1)
      expect(waitingToast()).toBeDefined()
      await vi.advanceTimersByTimeAsync(SAVE_WAIT_LIMIT_MS)
      expect(h.confirmAction).toHaveBeenCalledTimes(2)
      expect(closed).toBeNull()
      write.resolve({ refs: {} })
      await closing
      expect(closed).toBe(true)
      expect(signal?.aborted).toBe(true)
    })

    it('closing several tabs and quitting name what they wait for, and quitting can be cancelled', async () => {
      const a = slowSave('C:\\a.pdf')
      const b = slowSave('C:\\b.pdf')
      const closing = confirmCloseAll([a.s, b.s])
      await vi.advanceTimersByTimeAsync(SAVE_WAIT_NOTICE_MS)
      expect(waitingToast()?.message).toBe('Waiting for 2 files to finish saving…')
      h.confirmAction.mockResolvedValueOnce(false)
      await vi.advanceTimersByTimeAsync(SAVE_WAIT_LIMIT_MS)
      expect(await closing).toBe(false)

      h.confirmAction.mockResolvedValueOnce(false)
      const quitting = savesSettled()
      await vi.advanceTimersByTimeAsync(SAVE_WAIT_LIMIT_MS)
      expect(await quitting).toBe(false)
      a.write.resolve({ refs: {} })
      b.write.resolve({ refs: {} })
      await vi.advanceTimersByTimeAsync(0)
      expect(await savesSettled()).toBe(true)
    })
  })

  it('savesSettled waits for every running write, whatever tab it belongs to', async () => {
    await savesSettled()
    const s = fakeSession()
    s.history.execute(addAnnotations([ink('a')]))
    const write = deferred<{ refs: Record<string, string> }>()
    h.savePdf.mockReturnValueOnce(write.promise)
    void saveSession(s)
    let settled = false
    const waiting = savesSettled().then(() => (settled = true))
    await new Promise((r) => setTimeout(r, 0))
    expect(settled).toBe(false)
    write.resolve({ refs: { a: '20R' } })
    await waiting
    expect(settled).toBe(true)
  })
})

describe('close prompt', () => {
  it('activates the session before asking to save it', async () => {
    const a = fakeSession('C:\\a.pdf')
    const b = fakeSession('C:\\b.pdf')
    tabs.sessions = [a, b]
    tabs.activeId = a.id
    b.history.execute(addAnnotations([ink('x')]))
    let activeWhenAsked: string | null = null
    h.askToSave.mockImplementation(async () => {
      activeWhenAsked = tabs.activeId
      return 'cancel'
    })
    expect(await confirmCloseAll([a, b])).toBe(false)
    expect(activeWhenAsked).toBe(b.id)
  })
})

describe('confirmCloseAll', () => {
  /** Sessions at C:\<name>.pdf, each with an unsaved ink annotation. */
  function dirty(...names: string[]) {
    return names.map((n) => {
      const s = fakeSession(`C:\\${n}.pdf`)
      s.history.execute(addAnnotations([ink(`ink-${n}`)]))
      return s
    })
  }

  it('closes clean sessions without asking', async () => {
    expect(await confirmCloseAll([fakeSession('C:\\a.pdf'), fakeSession('C:\\b.pdf')])).toBe(true)
    expect(h.askToSave).not.toHaveBeenCalled()
    expect(h.askToSaveAll).not.toHaveBeenCalled()
  })

  it('asks the one-file question when only one session is unsaved', async () => {
    const [a] = dirty('a')
    h.askToSave.mockResolvedValue('discard')
    expect(await confirmCloseAll([fakeSession('C:\\b.pdf'), a])).toBe(true)
    expect(h.askToSave.mock.calls).toEqual([['a.pdf']])
    expect(h.askToSaveAll).not.toHaveBeenCalled()
  })

  it('asks once for several unsaved sessions, naming them all', async () => {
    const [a, c, d] = dirty('a', 'c', 'd')
    h.askToSaveAll.mockResolvedValue('cancel')
    expect(await confirmCloseAll([a, fakeSession('C:\\b.pdf'), c, d])).toBe(false)
    expect(h.askToSaveAll.mock.calls).toEqual([[['a.pdf', 'c.pdf', 'd.pdf']]])
    expect(h.askToSave).not.toHaveBeenCalled()
    expect(h.savePdf).not.toHaveBeenCalled()
    expect([a, c, d].every((s) => s.dirty)).toBe(true)
  })

  it("Don't save lets them all close without saving", async () => {
    const list = dirty('a', 'b')
    h.askToSaveAll.mockResolvedValue('discard')
    expect(await confirmCloseAll(list)).toBe(true)
    expect(h.savePdf).not.toHaveBeenCalled()
  })

  it('Save all saves each one and lets them close', async () => {
    const [a, b] = dirty('a', 'b')
    h.askToSaveAll.mockResolvedValue('save')
    h.savePdf.mockResolvedValue({ refs: {} })
    expect(await confirmCloseAll([a, b])).toBe(true)
    expect(h.savePdf.mock.calls.map((c) => c[1])).toEqual(['C:\\a.pdf', 'C:\\b.pdf'])
    expect(a.dirty || b.dirty).toBe(false)
  })

  it('a failed save in Save all keeps them open, that one unsaved and shown, with an error toast', async () => {
    const [a, b, c] = dirty('a', 'b', 'c')
    tabs.sessions = [a, b, c]
    tabs.activeId = c.id
    h.askToSaveAll.mockResolvedValue('save')
    h.savePdf
      .mockResolvedValueOnce({ refs: {} })
      .mockRejectedValueOnce({ code: 'Io', message: 'disk full' })
      .mockResolvedValueOnce({ refs: {} })
    expect(await confirmCloseAll([a, b, c])).toBe(false)
    // The others are still saved.
    expect([a.dirty, b.dirty, c.dirty]).toEqual([false, true, false])
    expect(tabs.activeId).toBe(b.id)
    expect(toasts.items.map((t) => [t.kind, t.message])).toEqual([['error', 'Could not save b.pdf: disk full']])
  })

  it('a broken session is not asked about', async () => {
    const [a, b] = dirty('a', 'b')
    b.broken = true
    h.askToSave.mockResolvedValue('cancel')
    expect(await confirmCloseAll([a, b])).toBe(false)
    expect(h.askToSave.mock.calls).toEqual([['a.pdf']])
  })

  it('counts an open text box as unsaved', async () => {
    const [a] = dirty('a')
    const b = fakeSession('C:\\b.pdf')
    b.pendingEdit = () => b.history.execute(addAnnotations([ink('typed')]))
    h.askToSaveAll.mockResolvedValue('cancel')
    expect(await confirmCloseAll([a, b])).toBe(false)
    expect(h.askToSaveAll.mock.calls).toEqual([[['a.pdf', 'b.pdf']]])
  })
})

describe('saveAll', () => {
  it('skips clean sessions and asks where to save an untitled one, showing its tab first', async () => {
    const clean = fakeSession('C:\\clean.pdf')
    const named = fakeSession('C:\\named.pdf')
    named.history.execute(addAnnotations([ink('n')]))
    const untitled = fakeSession('C:\\temp\\u.pdf', [], { title: 'Untitled' })
    untitled.history.execute(addAnnotations([ink('u')]))
    tabs.sessions = [clean, named, untitled]
    tabs.activeId = clean.id
    let activeWhenAsked: string | null = null
    h.saveDialog.mockImplementation(async () => {
      activeWhenAsked = tabs.activeId
      return 'C:\\docs\\new.pdf'
    })
    h.savePdf.mockResolvedValue({ refs: {} })
    expect(await saveAll(tabs.sessions)).toBe(true)
    expect(h.savePdf.mock.calls.map((c) => c[1])).toEqual(['C:\\named.pdf', 'C:\\docs\\new.pdf'])
    expect(activeWhenAsked).toBe(untitled.id)
    expect(untitled.path).toBe('C:\\docs\\new.pdf')
  })

  it('a cancelled Save As leaves that one unsaved and returns false', async () => {
    const untitled = fakeSession('C:\\temp\\u.pdf', [], { title: 'Untitled' })
    untitled.history.execute(addAnnotations([ink('u')]))
    const named = fakeSession('C:\\named.pdf')
    named.history.execute(addAnnotations([ink('n')]))
    h.saveDialog.mockResolvedValue(null)
    h.savePdf.mockResolvedValue({ refs: {} })
    expect(await saveAll([untitled, named])).toBe(false)
    expect([untitled.dirty, named.dirty]).toEqual([true, false])
  })

  it('file.saveAll (Ctrl+Alt+S) saves every open tab with changes', async () => {
    const a = fakeSession('C:\\a.pdf')
    const b = fakeSession('C:\\b.pdf')
    b.history.execute(addAnnotations([ink('x')]))
    tabs.sessions = [a, b]
    h.savePdf.mockResolvedValue({ refs: {} })
    const dispose = registerSaveCommands(() => a)
    try {
      expect(commands.canExecute('file.saveAll')).toBe(true)
      await commands.execute('file.saveAll')
      expect(b.dirty).toBe(false)
      expect(commands.canExecute('file.saveAll')).toBe(false)
    } finally {
      dispose()
    }
    expect(h.savePdf).toHaveBeenCalledOnce()
  })
})

describe('pending edit (open text box)', () => {
  /** A pending edit that adds `id` when committed, as the text tool does. */
  function withPendingAdd(s: ReturnType<typeof fakeSession>, id: string) {
    const commit = vi.fn(() => s.history.execute(addAnnotations([ink(id)])))
    s.pendingEdit = commit
    return commit
  }

  it('saveSession commits the pending edit before writing it', async () => {
    const s = fakeSession()
    const commit = withPendingAdd(s, 'typed')
    h.savePdf.mockResolvedValue({ refs: { typed: '30R' } })
    expect(await saveSession(s)).toBe(true)
    expect(commit).toHaveBeenCalledOnce()
    expect(s.pendingEdit).toBeNull()
    expect(h.savePdf).toHaveBeenCalledWith(s.path, s.path, [ink('typed')], [])
    expect(s.dirty).toBe(false)
  })

  it('Ctrl+S (file.save) on a clean session with an open text box saves the box', async () => {
    const s = fakeSession()
    withPendingAdd(s, 'typed')
    h.savePdf.mockResolvedValue({ refs: { typed: '30R' } })
    const dispose = registerSaveCommands(() => s)
    try {
      await commands.execute('file.save')
    } finally {
      dispose()
    }
    expect(h.savePdf).toHaveBeenCalledOnce()
    expect(s.dirty).toBe(false)
  })

  it('confirmAndClose commits the pending edit before deciding whether to ask', async () => {
    const s = fakeSession()
    withPendingAdd(s, 'typed')
    h.askToSave.mockResolvedValueOnce('discard')
    expect(await confirmAndClose(s)).toBe(true)
    expect(h.askToSave).toHaveBeenCalledWith('a.pdf')
  })

  it('saveChanges (status bar, tab menu) saves an open text box on a clean session', async () => {
    const s = fakeSession()
    withPendingAdd(s, 'typed')
    h.savePdf.mockResolvedValue({ refs: { typed: '30R' } })
    expect(await saveChanges(s)).toBe(true)
    expect(h.savePdf).toHaveBeenCalledOnce()
    expect(s.dirty).toBe(false)
  })

  it('saveChanges writes nothing when there is nothing to save', async () => {
    const s = fakeSession()
    s.pendingEdit = vi.fn() // an empty text box: committing adds nothing
    expect(await saveChanges(s)).toBe(true)
    expect(h.savePdf).not.toHaveBeenCalled()
  })

  it('saveSessionAs commits before asking for the target', async () => {
    const s = fakeSession()
    const commit = withPendingAdd(s, 'typed')
    h.saveDialog.mockResolvedValue(null)
    expect(await saveSessionAs(s)).toBe(false)
    expect(commit).toHaveBeenCalledOnce()
  })
})

describe('saveSession with flattened annotations', () => {
  it('sends them flattened, then reloads: they are page content now', async () => {
    const s = fakeSession('C:\docs\a.pdf', [ink('a', '10R'), ink('keep', '11R')])
    s.history.execute(flattenAnnotations([s.store.get('a')!], 't'))
    s.reloaded = [ink('keep', '11R')]
    h.savePdf.mockResolvedValue({ refs: {} })
    expect(await saveSession(s)).toBe(true)
    const [, , upserts, deletes, pages] = h.savePdf.mock.calls[0]
    expect(upserts).toEqual([{ ...ink('a', '10R'), flattened: true, modifiedAt: 't' }])
    expect(deletes).toEqual([])
    expect(pages).toBeUndefined()
    expect(s.applyReload).toHaveBeenCalledOnce()
    expect(s.store.all().map((a) => a.id)).toEqual(['keep'])
    expect(s.dirty).toBe(false)
  })

  it('keeps an annotation flattened while saving flattened (and dirty) after the reload', async () => {
    const s = fakeSession('C:\docs\a.pdf', [ink('a', '10R'), ink('b', '11R')])
    s.history.execute(flattenAnnotations([s.store.get('a')!], 't'))
    s.reloaded = [ink('b', '31R')]
    const first = deferred<{ refs: Record<string, string> }>()
    h.savePdf.mockReturnValueOnce(first.promise)
    const saving = saveSession(s)
    s.history.execute(flattenAnnotations([s.store.get('b')!], 't'))
    first.resolve({ refs: {} })
    expect(await saving).toBe(true)
    expect(s.store.all().map((a) => [a.id, a.flattened])).toEqual([['b', true]])
    expect(s.dirty).toBe(true)
  })
})

describe('untitled sessions in saveFlow', () => {
  it('saveChanges on an untitled session runs Save As defaulting to <title>.pdf', async () => {
    const s = fakeSession('C:\\temp\\juliepdf-new-1.pdf', [], { title: 'Untitled' })
    h.saveDialog.mockResolvedValue('C:\\docs\\notes.pdf')
    h.savePdf.mockResolvedValue({ refs: {} })
    expect(await saveChanges(s)).toBe(true)
    expect(h.saveDialog).toHaveBeenCalledWith(expect.objectContaining({ defaultPath: 'Untitled.pdf' }))
    expect(h.savePdf.mock.calls[0][0]).toBe('C:\\temp\\juliepdf-new-1.pdf')
    expect(h.savePdf.mock.calls[0][1]).toBe('C:\\docs\\notes.pdf')
    expect(s.untitled).toBe(false)
    expect(s.fileName).toBe('notes.pdf')
  })

  it('confirmAndClose closes an untouched untitled tab silently, and uses Save As when edited', async () => {
    const untouched = fakeSession('C:\\temp\\blank1.pdf', [], { title: 'Untitled' })
    expect(await confirmAndClose(untouched)).toBe(true)
    expect(h.askToSave).not.toHaveBeenCalled()

    const edited = fakeSession('C:\\temp\\blank2.pdf', [], { title: 'Untitled 2' })
    edited.history.execute(addAnnotations([ink('a')]))
    h.askToSave.mockResolvedValueOnce('save')
    h.saveDialog.mockResolvedValueOnce('C:\\docs\\sketch.pdf')
    h.savePdf.mockResolvedValueOnce({ refs: { a: '10R' } })
    expect(await confirmAndClose(edited)).toBe(true)
    expect(h.askToSave).toHaveBeenCalledWith('Untitled 2')
    expect(h.saveDialog).toHaveBeenCalledWith(expect.objectContaining({ defaultPath: 'Untitled 2.pdf' }))
    expect(edited.dirty).toBe(false)
  })

  it("refuses to save onto an untitled tab's temp file, its own or another tab's", async () => {
    const s = fakeSession('C:\\temp\\juliepdf-new-1.pdf', [ink('a')], { title: 'Untitled' })
    const other = fakeSession('C:\\temp\\juliepdf-new-2.pdf', [], { title: 'Untitled 2' })
    tabs.sessions = [s, other]
    for (const picked of ['c:\\TEMP\\juliepdf-new-1.pdf', 'C:\\temp\\juliepdf-new-2.pdf']) {
      h.saveDialog.mockResolvedValueOnce(picked)
      expect(await saveSessionAs(s)).toBe(false)
    }
    expect(h.savePdf).not.toHaveBeenCalled()
    expect(toasts.items.map((t) => t.kind)).toEqual(['error', 'error'])
    expect(s.untitled).toBe(true)
  })
})
