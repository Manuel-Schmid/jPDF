// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushSync } from 'svelte'
import {
  buildSnapshot, parseSnapshot, recoveryCommand, RecoveryWriter, restoreRecovered, SNAPSHOT_DELAY_MS,
  type RecoverableSession, type RecoveryIpc, type RestoreDeps, type RecoverySnapshot,
} from '../../src/app/recovery.svelte'
import { addAnnotations, deleteAnnotations, reorderAnnotations, updateAnnotation } from '../../src/core/session/commands'
import { History } from '../../src/core/session/history.svelte'
import { deletePage, insertBlankPage, movePages, rotatePage } from '../../src/core/session/pageCommands'
import { pendingChanges } from '../../src/app/saveFlow'
// The annotation kinds (moving annotations onto a restored empty page).
import '../../src/annotations'
import type { Explanation, ImageAnnotation, InkAnnotation } from '../../src/core/session/model'
import { identityPages, type PageEntry } from '../../src/core/session/pages'
import { AnnotationStore } from '../../src/core/session/store.svelte'
import { toasts } from '../../src/ui/toasts.svelte'
import { TabsStore } from '../../src/app/tabs.svelte'
import type { DocumentSession } from '../../src/core/session/session.svelte'

function ink(id: string, sourceRef: string | null = null, page = 0): InkAnnotation {
  return {
    kind: 'ink', id, page, sourceRef, modifiedAt: '2026-11-18T10:00:00Z', author: 'JuliePDF',
    strokes: [[[0, 0], [10, 10]]], color: [1, 0, 0], width: 2, opacity: 1, blend: 'normal', role: 'pen',
  }
}

function image(id: string, png = 'iVBORw0KGgo='): ImageAnnotation {
  return {
    kind: 'image', id, page: 0, sourceRef: null, modifiedAt: '2026-11-18T10:00:00Z', author: 'JuliePDF',
    rect: [0, 0, 10, 10], image: { width: 1, height: 1, png },
  }
}

let count = 0

function fakeSession(loaded: InkAnnotation[] = [], path = 'C:\\docs\\a.pdf', numPages = 3) {
  const store = new AnnotationStore()
  store.load(loaded)
  const history = new History(store)
  const s = {
    id: `00000000-0000-0000-0000-${String(++count).padStart(12, '0')}`,
    path,
    store,
    history,
    get dirty() {
      return history.isDirty
    },
    broken: false,
    pages: identityPages(numPages) as PageEntry[],
    doc: { numPages },
    explanations: Array.from({ length: numPages }, () => null) as (Explanation | null)[],
    /** What explanationsToSave() returns (undefined: no explanations to keep). */
    toSave: undefined as (Explanation | null)[] | undefined,
    explanationsToSave() {
      return s.toSave
    },
    bookmarks: Array.from({ length: numPages }, () => false) as readonly boolean[],
    /** What bookmarksToSave() returns (undefined: no bookmarks to keep). */
    bookmarksToKeep: undefined as boolean[] | undefined,
    bookmarksToSave() {
      return s.bookmarksToKeep
    },
  }
  return s as typeof s & RecoverableSession
}

const STAMP = { size: 100, modified: 1_700_000_000_000 }

/** Timers run by hand: `run()` fires every pending timer once. */
function manualTimers() {
  let next = 1
  const pending = new Map<number, { fn: () => void; ms: number }>()
  return {
    pending,
    set: (fn: () => void, ms: number) => {
      const h = next++
      pending.set(h, { fn, ms })
      return h
    },
    clear: (h: unknown) => void pending.delete(h as number),
    run() {
      const due = [...pending.entries()]
      pending.clear()
      for (const [, t] of due) t.fn()
    },
  }
}

function fakeIpc() {
  return {
    fileStamp: vi.fn(async () => STAMP),
    writeRecovery: vi.fn(async () => {}),
    deleteRecovery: vi.fn(async () => {}),
  } satisfies RecoveryIpc
}

/** Lets queued promise chains (IPC mocks resolve at once) settle. */
const settle = () => new Promise((r) => setTimeout(r, 0))

beforeEach(() => {
  vi.spyOn(console, 'error').mockImplementation(() => {})
})
afterEach(() => {
  for (const t of [...toasts.items]) toasts.dismiss(t.id)
  vi.restoreAllMocks()
})

describe('buildSnapshot', () => {
  it('holds the changes against the file: upserts, deletes and page orders', () => {
    const s = fakeSession([ink('a', '10R'), ink('b', '11R'), ink('c', '12R')])
    s.history.execute(deleteAnnotations([s.store.get('a')!]))
    s.history.execute(addAnnotations([ink('new')]))
    s.history.execute(reorderAnnotations([s.store.get('b')!], 'front'))
    const { snapshot } = buildSnapshot(s, STAMP, new Map(), undefined, new Date('2026-11-21T10:00:00Z'))
    expect(snapshot).toEqual({
      version: 1,
      path: 'C:\\docs\\a.pdf',
      savedAt: '2026-11-21T10:00:00.000Z',
      file: STAMP,
      pagesChanged: false,
      upserts: [ink('new')],
      deletes: [{ id: 'a', sourceRef: '10R' }],
      orders: [{ page: 0, annotations: [{ id: 'c', sourceRef: '12R' }, { id: 'new', sourceRef: null }, { id: 'b', sourceRef: '11R' }] }],
      images: {},
    })
    expect(parseSnapshot(JSON.parse(JSON.stringify(snapshot)))).toEqual(snapshot)
  })

  it('writes each image once: later snapshots only refer to it', () => {
    const s = fakeSession()
    s.history.execute(addAnnotations([image('img')]))
    const first = buildSnapshot(s, STAMP, new Map(), () => 'key-1')
    expect(first.snapshot.upserts).toEqual([{ ...image('img'), image: { width: 1, height: 1, png: '' } }])
    expect(first.snapshot.images).toEqual({ img: 'key-1' })
    expect([...first.newImages]).toEqual([['img', { png: 'iVBORw0KGgo=', key: 'key-1' }]])

    // Moved: same image, nothing new to write.
    const moved = { ...s.store.get('img')!, rect: [5, 5, 15, 15] } as ImageAnnotation
    s.history.execute(updateAnnotation(s.store.get('img')!, moved))
    const second = buildSnapshot(s, STAMP, first.newImages, () => 'key-2')
    expect(second.newImages.size).toBe(0)
    expect(second.snapshot.images).toEqual({ img: 'key-1' })
  })

  it('records unsaved page operations with the page list, and the changes against the shown pages', () => {
    const s = fakeSession([ink('a', '10R', 1)])
    s.history.execute(addAnnotations([ink('new')]))
    s.history.execute(insertBlankPage(s, 0, { width: 100, height: 200, rotate: 0 }))
    const { snapshot } = buildSnapshot(s, STAMP, new Map())
    expect(snapshot).toMatchObject({
      pagesChanged: true,
      pages: [
        { kind: 'source', source: 0, rotate: 0 },
        { kind: 'blank', width: 100, height: 200, rotate: 0 },
        { kind: 'source', source: 1, rotate: 0 },
        { kind: 'source', source: 2, rotate: 0 },
      ],
      // The file annotation moved with its page: it is a change too.
      upserts: [ink('new'), ink('a', '10R', 2)],
    })
    expect(parseSnapshot(JSON.parse(JSON.stringify(snapshot)))).toEqual(snapshot)
  })

  it('parseSnapshot rejects other shapes and versions', () => {
    expect(parseSnapshot(null)).toBeNull()
    expect(parseSnapshot({ version: 2, path: 'a' })).toBeNull()
    expect(parseSnapshot({ version: 1, path: 'a', pagesChanged: false, upserts: [], deletes: [] })).toBeNull()
    const base = { version: 1, path: 'a', pagesChanged: true, upserts: [], deletes: [], orders: [], images: {} }
    expect(parseSnapshot({ ...base, pages: 'nope' })).toBeNull()
    expect(parseSnapshot({ ...base, pages: [{ kind: 'source', rotate: 0 }] })).toBeNull()
    expect(parseSnapshot({ ...base, pages: [{ kind: 'mystery', rotate: 0 }] })).toBeNull()
    expect(parseSnapshot({ ...base, pages: [{ kind: 'blank', width: 1, height: 2, rotate: 0 }] })).not.toBeNull()
  })
})

describe('RecoveryWriter', () => {
  it('writes once, SNAPSHOT_DELAY_MS after the first change; later changes ride along', async () => {
    const ipc = fakeIpc()
    const timers = manualTimers()
    const w = new RecoveryWriter(ipc, () => false, timers)
    const s = fakeSession()
    s.history.execute(addAnnotations([ink('a')]))
    w.changed(s)
    s.history.execute(addAnnotations([ink('b')]))
    w.changed(s)
    expect(timers.pending.size).toBe(1)
    expect([...timers.pending.values()][0].ms).toBe(SNAPSHOT_DELAY_MS)
    expect(ipc.writeRecovery).not.toHaveBeenCalled()
    timers.run()
    await settle()
    expect(ipc.fileStamp).toHaveBeenCalledWith('C:\\docs\\a.pdf')
    expect(ipc.writeRecovery).toHaveBeenCalledTimes(1)
    const [id, snap, images] = ipc.writeRecovery.mock.calls[0] as unknown as [string, RecoverySnapshot, object]
    expect(id).toBe(s.id)
    expect(snap.upserts.map((a) => a.id)).toEqual(['a', 'b'])
    expect(snap.file).toEqual(STAMP)
    expect(images).toEqual({})
  })

  it('waits while a pointer is down', async () => {
    const ipc = fakeIpc()
    const timers = manualTimers()
    let down = true
    const w = new RecoveryWriter(ipc, () => down, timers)
    const s = fakeSession()
    s.history.execute(addAnnotations([ink('a')]))
    w.changed(s)
    timers.run()
    await settle()
    expect(ipc.writeRecovery).not.toHaveBeenCalled()
    expect(timers.pending.size).toBe(1)
    down = false
    timers.run()
    await settle()
    expect(ipc.writeRecovery).toHaveBeenCalledTimes(1)
  })

  it('sends each image only with the first snapshot that has it', async () => {
    const ipc = fakeIpc()
    const timers = manualTimers()
    const w = new RecoveryWriter(ipc, () => false, timers)
    const s = fakeSession()
    s.history.execute(addAnnotations([image('img')]))
    await w.flush(s)
    s.history.execute(addAnnotations([ink('a')]))
    await w.flush(s)
    const sent = ipc.writeRecovery.mock.calls.map((c) => Object.values((c as unknown[])[2] as object))
    expect(sent).toEqual([['iVBORw0KGgo='], []])
  })

  it('deletes the snapshot once the tab is clean again, and when it is forgotten', async () => {
    const ipc = fakeIpc()
    const timers = manualTimers()
    const w = new RecoveryWriter(ipc, () => false, timers)
    const s = fakeSession()
    s.history.execute(addAnnotations([ink('a')]))
    await w.flush(s)
    s.history.undo()
    w.changed(s)
    timers.run()
    await settle()
    expect(ipc.deleteRecovery).toHaveBeenCalledWith(s.id)

    // Clean with nothing on disk: nothing is scheduled.
    w.changed(s)
    expect(timers.pending.size).toBe(0)

    s.history.redo()
    await w.flush(s)
    await w.forget(s)
    expect(ipc.deleteRecovery).toHaveBeenCalledTimes(2)
    // Forgotten without a snapshot on disk: nothing to delete.
    await w.forget(fakeSession())
    expect(ipc.deleteRecovery).toHaveBeenCalledTimes(2)
  })

  it('waits for a save, then reads the file stamp again and updates the snapshot', async () => {
    const ipc = fakeIpc()
    const timers = manualTimers()
    const w = new RecoveryWriter(ipc, () => false, timers)
    const s = fakeSession()
    s.history.execute(addAnnotations([ink('a')]))
    await w.flush(s)
    expect(ipc.fileStamp).toHaveBeenCalledTimes(1)

    let finish!: (ok: boolean) => void
    const run = new Promise<boolean>((r) => (finish = r))
    w.saving(s, run)
    s.history.execute(addAnnotations([ink('b')]))
    const pending = w.flush(s)
    await settle()
    expect(ipc.writeRecovery).toHaveBeenCalledTimes(1)
    // The save writes everything up to here; the session is clean afterwards.
    s.history.markClean()
    ipc.fileStamp.mockResolvedValue({ size: 120, modified: 2 })
    finish(true)
    await pending
    await settle()
    expect(ipc.writeRecovery).toHaveBeenCalledTimes(1)
    expect(ipc.deleteRecovery).toHaveBeenCalledWith(s.id)

    s.history.execute(addAnnotations([ink('c')]))
    await w.flush(s)
    expect(ipc.fileStamp).toHaveBeenCalledTimes(2)
    expect((ipc.writeRecovery.mock.calls[1] as unknown[])[1]).toMatchObject({ file: { size: 120, modified: 2 } })
  })

  it("writes no snapshot when the save of a tab closed meanwhile fails (Don't save)", async () => {
    const ipc = fakeIpc()
    const w = new RecoveryWriter(ipc, () => false, manualTimers())
    const s = fakeSession()
    s.history.execute(addAnnotations([ink('a')]))
    let fail!: (e: unknown) => void
    const run = new Promise<boolean>((_, reject) => (fail = reject))
    w.saving(s, run)
    await w.forget(s)
    fail(new Error('disk full'))
    await settle()
    // Still dirty, but closed: tracking it again would offer its changes back at the next start.
    expect(s.dirty).toBe(true)
    expect(ipc.writeRecovery).not.toHaveBeenCalled()
    expect(ipc.fileStamp).not.toHaveBeenCalled()
  })

  it('forgetAll deletes every snapshot (window closed after Save / Don\'t save)', async () => {
    const ipc = fakeIpc()
    const w = new RecoveryWriter(ipc, () => false, manualTimers())
    const a = fakeSession()
    const b = fakeSession()
    for (const s of [a, b]) {
      s.history.execute(addAnnotations([ink('x')]))
      await w.flush(s)
    }
    await w.forgetAll()
    expect(ipc.deleteRecovery.mock.calls.map((c) => (c as unknown[])[0]).sort()).toEqual([a.id, b.id].sort())
  })

  it('watch schedules on history changes and forgets tabs that leave the list', async () => {
    const ipc = fakeIpc()
    const timers = manualTimers()
    const w = new RecoveryWriter(ipc, () => false, timers)
    const s = fakeSession()
    // A reactive tab list (TabsStore.sessions is $state).
    const tabs = new TabsStore()
    tabs.sessions = [s as unknown as DocumentSession]
    const stop = w.watch(() => tabs.sessions as unknown as RecoverableSession[])
    flushSync()
    expect(timers.pending.size).toBe(0)
    s.history.execute(addAnnotations([ink('a')]))
    flushSync()
    expect(timers.pending.size).toBe(1)
    timers.run()
    await settle()
    expect(ipc.writeRecovery).toHaveBeenCalledTimes(1)
    tabs.sessions = []
    flushSync()
    await settle()
    expect(ipc.deleteRecovery).toHaveBeenCalledWith(s.id)
    stop()
  })

  it('snapshots edited untitled sessions with their title and skips fileStamp', async () => {
    const timers = manualTimers()
    const ipc = fakeIpc()
    const w = new RecoveryWriter(ipc, () => false, timers)
    const s = Object.assign(fakeSession([], 'C:\\temp\\juliepdf-new-1.pdf'), {
      untitled: true,
      fileName: 'Untitled 2',
    })
    s.history.execute(addAnnotations([ink('u1')]))
    w.changed(s)
    timers.run()
    await settle()
    expect(ipc.fileStamp).not.toHaveBeenCalled()
    expect(ipc.writeRecovery).toHaveBeenCalledOnce()
    const [, snap] = ipc.writeRecovery.mock.calls[0]
    expect(snap.untitled).toBe('Untitled 2')
    expect(snap.file).toBeNull()
  })
})

function snapshotOf(over: Partial<RecoverySnapshot>): RecoverySnapshot {
  return {
    version: 1, path: 'C:\\docs\\a.pdf', savedAt: '2026-11-21T10:00:00Z', file: STAMP, pagesChanged: false,
    upserts: [], deletes: [], orders: [], images: {}, ...over,
  }
}

describe('recoveryCommand', () => {
  it('matches file annotations by their object when the file is unchanged (ids are new on each load)', () => {
    const s = fakeSession([ink('fresh-1', '10R'), ink('fresh-2', '11R'), ink('fresh-3', '12R')])
    const snap = snapshotOf({
      upserts: [{ ...ink('old-1', '10R'), color: [0, 0, 1] }, ink('new')],
      deletes: [{ id: 'old-2', sourceRef: '11R' }],
      orders: [{ page: 0, annotations: [{ id: 'new', sourceRef: null }, { id: 'old-1', sourceRef: '10R' }, { id: 'old-3', sourceRef: '12R' }] }],
    })
    s.history.execute(recoveryCommand(s, snap, true)!)
    expect(s.dirty).toBe(true)
    expect(s.store.byPage(0).map((a) => a.id)).toEqual(['new', 'fresh-1', 'fresh-3'])
    expect((s.store.get('fresh-1') as InkAnnotation).color).toEqual([0, 0, 1])
    expect(s.store.deletedRefs()).toEqual([{ id: 'fresh-2', sourceRef: '11R' }])
    s.history.undo()
    expect(s.dirty).toBe(false)
    expect(s.store.byPage(0).map((a) => a.id)).toEqual(['fresh-1', 'fresh-2', 'fresh-3'])
  })

  it('matches by id only when the file changed, and skips z-orders', () => {
    const s = fakeSession([ink('nm-1', '20R'), ink('other', '10R')])
    const snap = snapshotOf({
      upserts: [{ ...ink('nm-1', '10R'), width: 5 }, { ...ink('gone', '11R') }],
      deletes: [{ id: 'nm-x', sourceRef: '10R' }],
      orders: [{ page: 0, annotations: [{ id: 'other', sourceRef: '10R' }, { id: 'nm-1', sourceRef: '10R' }] }],
    })
    s.history.execute(recoveryCommand(s, snap, false)!)
    expect((s.store.get('nm-1') as InkAnnotation).width).toBe(5)
    expect((s.store.get('other') as InkAnnotation).width).toBe(2)
    // Not in the file any more: restored as a new annotation.
    expect(s.store.get('gone')!.sourceRef).toBeNull()
    expect(s.store.deletedRefs()).toEqual([])
  })

  it('drops annotations on pages the file does not have; nothing left is null', () => {
    const s = fakeSession([], 'C:\\docs\\a.pdf', 2)
    expect(recoveryCommand(s, snapshotOf({ upserts: [ink('far', null, 5)] }), true)).toBeNull()
  })
})

describe('recovery of page changes', () => {
  /** The file's three annotations, one per page, with new ids as on every load. */
  const loaded = (prefix: string) => [ink(`${prefix}-a`, '10R', 0), ink(`${prefix}-b`, '11R', 1), ink(`${prefix}-c`, '12R', 2)]
  const pagesOf = (s: RecoverableSession) => Object.fromEntries(s.store.all().map((a) => [a.id, a.page]))

  it('puts back the page list and the annotations on it, as one undo step', () => {
    // Before the crash: an empty page after page 1, the last page deleted, page 1 turned, a stroke on the new page.
    const before = fakeSession(loaded('old'))
    before.history.execute(insertBlankPage(before, 0, { width: 100, height: 200, rotate: 0 }))
    before.history.execute(deletePage(before, 3)!)
    before.history.execute(rotatePage(before, 0, 90, 0))
    before.history.execute(addAnnotations([ink('new', null, 1)]))
    const snap = parseSnapshot(JSON.parse(JSON.stringify(buildSnapshot(before, STAMP, new Map()).snapshot)))!

    const s = fakeSession(loaded('fresh'))
    s.history.execute(recoveryCommand(s, snap, true)!)
    expect(s.pages).toEqual(before.pages)
    expect(pagesOf(s)).toEqual({ 'fresh-a': 0, new: 1, 'fresh-b': 2 })
    expect(s.store.deletedRefs()).toEqual([{ id: 'fresh-c', sourceRef: '12R' }])
    expect(s.explanations).toHaveLength(3)
    expect(s.dirty).toBe(true)

    s.history.undo()
    expect(s.pages).toEqual(identityPages(3))
    expect(pagesOf(s)).toEqual({ 'fresh-a': 0, 'fresh-b': 1, 'fresh-c': 2 })
    expect(s.explanations).toHaveLength(3)
    expect(s.dirty).toBe(false)
  })

  it('restored page changes leave the annotations they only moved untouched, so a save keeps their objects', () => {
    // Before the crash: an empty page in front, the first two pages swapped, then page b's annotation edited.
    const before = fakeSession(loaded('old'))
    before.history.execute(insertBlankPage(before, -1, { width: 100, height: 200, rotate: 0 }))
    before.history.execute(movePages(before, [2], 0)!)
    const edited = { ...before.store.get('old-b')!, color: [0, 0, 1] } as InkAnnotation
    before.history.execute(updateAnnotation(before.store.get('old-b')!, edited))
    const snap = parseSnapshot(JSON.parse(JSON.stringify(buildSnapshot(before, STAMP, new Map()).snapshot)))!
    expect(snap.upserts.map((a) => a.id).sort()).toEqual(['old-a', 'old-b', 'old-c'])

    const s = fakeSession(loaded('fresh'))
    s.history.execute(recoveryCommand(s, snap, true)!)
    expect(s.pages).toEqual(before.pages)
    expect(pagesOf(s)).toEqual(
      Object.fromEntries(Object.entries(pagesOf(before)).map(([id, p]) => [id.replace('old', 'fresh'), p])),
    )
    expect(s.store.onlyMoved('fresh-a')).toBe(true)
    expect(s.store.onlyMoved('fresh-c')).toBe(true)
    expect(s.store.onlyMoved('fresh-b')).toBe(false)
    // Only the edited one is written; the others keep their file objects.
    expect(pendingChanges(s as unknown as DocumentSession).upserts.map((a) => a.id)).toEqual(['fresh-b'])
    expect((s.store.get('fresh-b') as InkAnnotation).color).toEqual([0, 0, 1])

    s.history.undo()
    expect(s.pages).toEqual(identityPages(3))
    expect(pagesOf(s)).toEqual({ 'fresh-a': 0, 'fresh-b': 1, 'fresh-c': 2 })
    expect((s.store.get('fresh-b') as InkAnnotation).color).toEqual([1, 0, 0])
    expect(s.dirty).toBe(false)
  })

  it('keeps explanations with their pages', () => {
    const ex = (text: string): Explanation => ({ text, model: null, createdAt: 't' })
    const s = fakeSession([], 'C:\\docs\\a.pdf', 2)
    s.explanations = [ex('first'), ex('second')]
    const pages: PageEntry[] = [{ kind: 'source', source: 1, rotate: 0 }, { kind: 'blank', width: 1, height: 1, rotate: 0 }]
    // Without slots in the snapshot: taken from the file's pages.
    s.history.execute(recoveryCommand(s, snapshotOf({ pagesChanged: true, pages }), true)!)
    expect(s.explanations.map((e) => e?.text ?? null)).toEqual(['second', null])
    s.history.undo()
    // With slots: the snapshot's.
    s.history.execute(recoveryCommand(s, snapshotOf({ pagesChanged: true, pages, explanations: [null, ex('new')] }), true)!)
    expect(s.explanations.map((e) => e?.text ?? null)).toEqual([null, 'new'])
  })

  it('brings pages pasted from another file back as empty pages of their size, annotations moved onto them', () => {
    const s = fakeSession([], 'C:\\docs\\a.pdf', 1)
    const pasted: PageEntry = {
      kind: 'foreign', file: 'gone', source: 0, rotate: 0, fileRotate: 90, width: 200, height: 100, box: [10, 20, 110, 220],
    }
    const stroke = { ...ink('on-pasted', null, 1), strokes: [[[10, 20], [20, 30]]] } as InkAnnotation
    const snap = snapshotOf({ pagesChanged: true, pages: [{ kind: 'source', source: 0, rotate: 0 }, pasted], upserts: [stroke] })
    s.history.execute(recoveryCommand(s, snap, true)!)
    expect(s.pages[1]).toEqual({ kind: 'blank', width: 100, height: 200, rotate: 90 })
    expect((s.store.get('on-pasted') as InkAnnotation).strokes).toEqual([[[0, 0], [10, 10]]])
  })

  it('refuses a page list that does not fit the file or a changed file', () => {
    const s = fakeSession([], 'C:\\docs\\a.pdf', 2)
    const far = snapshotOf({ pagesChanged: true, pages: [{ kind: 'source', source: 5, rotate: 0 }] })
    expect(() => recoveryCommand(s, far, true)).toThrow()
    const ok = snapshotOf({ pagesChanged: true, pages: [{ kind: 'source', source: 1, rotate: 0 }] })
    expect(() => recoveryCommand(s, ok, false)).toThrow()
    expect(s.pages).toEqual(identityPages(2))
  })
})

describe('recovery of explanations', () => {
  const ex = (text: string): Explanation => ({ text, model: null, createdAt: 't' })

  it('snapshots the explanation slots only when there are explanations to keep', () => {
    const s = fakeSession([], 'C:\\docs\\a.pdf', 2)
    expect(buildSnapshot(s, null, new Map()).snapshot.explanations).toBeUndefined()
    s.toSave = [ex('hand edit'), null]
    expect(buildSnapshot(s, null, new Map()).snapshot.explanations).toEqual([ex('hand edit'), null])
  })

  it('restores the slots that differ as part of the undo step', () => {
    const s = fakeSession([], 'C:\\docs\\a.pdf', 2)
    s.explanations = [ex('same'), ex('old')]
    const snap = snapshotOf({ explanations: [ex('same'), ex('restored')] })
    s.history.execute(recoveryCommand(s, snap, true)!)
    expect(s.explanations.map((e) => e?.text)).toEqual(['same', 'restored'])
    s.history.undo()
    expect(s.explanations.map((e) => e?.text)).toEqual(['same', 'old'])
  })

  it('skips explanations when the page count no longer matches, and reads snapshots without them', () => {
    const s = fakeSession([], 'C:\\docs\\a.pdf', 3)
    expect(recoveryCommand(s, snapshotOf({ explanations: [ex('a')] }), true)).toBeNull()
    const old = { ...snapshotOf({}) } as Record<string, unknown>
    delete old.explanations
    expect(parseSnapshot(old)).not.toBeNull()
    expect(parseSnapshot({ ...old, explanations: 'nope' })).toBeNull()
  })
})

describe('recovery of bookmarks', () => {
  it('snapshots the flags only when there are bookmarks to keep', () => {
    const s = fakeSession([], 'C:\\docs\\a.pdf', 2)
    expect(buildSnapshot(s, null, new Map()).snapshot.bookmarks).toBeUndefined()
    s.bookmarksToKeep = [false, true]
    expect(buildSnapshot(s, null, new Map()).snapshot.bookmarks).toEqual([false, true])
  })

  it('restores the flags that differ as part of the undo step', () => {
    const s = fakeSession([], 'C:\\docs\\a.pdf', 3)
    s.bookmarks = [true, false, false]
    s.history.execute(recoveryCommand(s, snapshotOf({ bookmarks: [true, true, false] }), true)!)
    expect(s.bookmarks).toEqual([true, true, false])
    s.history.undo()
    expect(s.bookmarks).toEqual([true, false, false])
  })

  it('keeps bookmarks with restored pages: from the snapshot, or else from the file pages', () => {
    const s = fakeSession([], 'C:\\docs\\a.pdf', 2)
    s.bookmarks = [false, true]
    const pages: PageEntry[] = [{ kind: 'source', source: 1, rotate: 0 }, { kind: 'blank', width: 1, height: 1, rotate: 0 }]
    s.history.execute(recoveryCommand(s, snapshotOf({ pagesChanged: true, pages }), true)!)
    expect(s.bookmarks).toEqual([true, false])
    s.history.undo()
    expect(s.bookmarks).toEqual([false, true])
    s.history.execute(recoveryCommand(s, snapshotOf({ pagesChanged: true, pages, bookmarks: [false, true] }), true)!)
    expect(s.bookmarks).toEqual([false, true])
  })

  it('skips bookmarks when the page count no longer matches, and reads snapshots without them', () => {
    const s = fakeSession([], 'C:\\docs\\a.pdf', 3)
    expect(recoveryCommand(s, snapshotOf({ bookmarks: [true] }), true)).toBeNull()
    const old = { ...snapshotOf({}) } as Record<string, unknown>
    delete old.bookmarks
    expect(parseSnapshot(old)).not.toBeNull()
    expect(parseSnapshot({ ...old, bookmarks: 'nope' })).toBeNull()
  })
})

describe('restoreRecovered', () => {
  function deps(over: Partial<RestoreDeps> = {}) {
    const session = fakeSession([ink('fresh', '10R')])
    const d = {
      list: vi.fn(async () => [{ id: 'snap-1', snapshot: snapshotOf({ upserts: [ink('new')] }) }]),
      stamp: vi.fn(async () => STAMP),
      readImage: vi.fn(async () => 'cG5n'),
      remove: vi.fn(async () => {}),
      ask: vi.fn(async () => 'restore' as const),
      open: vi.fn(async () => session),
      flush: vi.fn(async () => {}),
      ...over,
    }
    return { d, session }
  }

  it('Restore opens the file, applies the changes unsaved, writes the new snapshot, then deletes the old one', async () => {
    const { d, session } = deps()
    await restoreRecovered(d)
    expect(d.ask).toHaveBeenCalledWith('a.pdf', false)
    expect(d.open).toHaveBeenCalledWith('C:\\docs\\a.pdf')
    expect(session.store.get('new')).toBeTruthy()
    expect(session.dirty).toBe(true)
    expect(d.flush).toHaveBeenCalledWith(session)
    expect(d.remove).toHaveBeenCalledWith('snap-1')
    expect(d.flush.mock.invocationCallOrder[0]).toBeLessThan(d.remove.mock.invocationCallOrder[0])
  })

  it('says when the file changed since', async () => {
    const { d } = deps({ stamp: vi.fn(async () => ({ size: 1, modified: 2 })) })
    await restoreRecovered(d)
    expect(d.ask).toHaveBeenCalledWith('a.pdf', true)
  })

  it('Discard deletes the snapshot; Later keeps it', async () => {
    const discard = deps({ ask: vi.fn(async () => 'discard' as const) })
    await restoreRecovered(discard.d)
    expect(discard.d.remove).toHaveBeenCalledWith('snap-1')
    expect(discard.d.open).not.toHaveBeenCalled()

    const later = deps({ ask: vi.fn(async () => 'later' as const) })
    await restoreRecovered(later.d)
    expect(later.d.remove).not.toHaveBeenCalled()
    expect(later.d.open).not.toHaveBeenCalled()
  })

  it('puts images back; an image whose file is lost is dropped', async () => {
    const snapshot = snapshotOf({
      upserts: [{ ...image('img'), image: { width: 1, height: 1, png: '' } }, { ...image('lost'), image: { width: 1, height: 1, png: '' } }],
      images: { img: 'k1', lost: 'k2' },
    })
    const { d, session } = deps({
      list: vi.fn(async () => [{ id: 'snap-1', snapshot }]),
      readImage: vi.fn(async (_id: string, key: string) => (key === 'k1' ? 'cG5n' : null)),
    })
    await restoreRecovered(d)
    expect((session.store.get('img') as ImageAnnotation).image.png).toBe('cG5n')
    expect(session.store.get('lost')).toBeUndefined()
  })

  it('reports a missing file or unsaved page changes and deletes the snapshot without asking', async () => {
    const missing = deps({ stamp: vi.fn(async () => null) })
    await restoreRecovered(missing.d)
    expect(missing.d.ask).not.toHaveBeenCalled()
    expect(missing.d.remove).toHaveBeenCalledWith('snap-1')
    expect(toasts.items.at(-1)?.message).toContain('a.pdf could not be restored: the file was not found')

    // Written by an older version: no page list.
    const old = deps({ list: vi.fn(async () => [{ id: 'snap-1', snapshot: snapshotOf({ pagesChanged: true }) }]) })
    await restoreRecovered(old.d)
    expect(old.d.ask).not.toHaveBeenCalled()
    expect(old.d.remove).toHaveBeenCalledWith('snap-1')
    expect(toasts.items.at(-1)?.message).toContain('could not be restored: they included page changes')

    // The file changed since: its pages may not be the ones the list refers to.
    const changed = deps({
      list: vi.fn(async () => [{ id: 'snap-1', snapshot: snapshotOf({ pagesChanged: true, pages: identityPages(1) }) }]),
      stamp: vi.fn(async () => ({ size: 1, modified: 2 })),
    })
    await restoreRecovered(changed.d)
    expect(changed.d.ask).not.toHaveBeenCalled()
    expect(changed.d.remove).toHaveBeenCalledWith('snap-1')
    expect(toasts.items.at(-1)?.message).toContain('the file changed since, and they included page changes')
  })

  it('restores page changes onto the unchanged file, even with no annotation changes', async () => {
    const pages: PageEntry[] = [{ kind: 'source', source: 0, rotate: 0 }, { kind: 'blank', width: 10, height: 20, rotate: 0 }]
    const { d, session } = deps({
      list: vi.fn(async () => [{ id: 'snap-1', snapshot: snapshotOf({ pagesChanged: true, pages }) }]),
    })
    await restoreRecovered(d)
    expect(d.ask).toHaveBeenCalledWith('a.pdf', false)
    expect(session.pages).toEqual(pages)
    expect(session.dirty).toBe(true)
    expect(d.remove).toHaveBeenCalledWith('snap-1')
  })

  it('says when pages pasted from other files come back empty', async () => {
    const pasted: PageEntry = {
      kind: 'foreign', file: 'gone', source: 0, rotate: 0, fileRotate: 0, width: 10, height: 20, box: [0, 0, 10, 20],
    }
    const { d, session } = deps({
      list: vi.fn(async () => [{ id: 'snap-1', snapshot: snapshotOf({ pagesChanged: true, pages: [...identityPages(3), pasted] }) }]),
    })
    await restoreRecovered(d)
    expect(session.pages[3]).toEqual({ kind: 'blank', width: 10, height: 20, rotate: 0 })
    expect(toasts.items.at(-1)?.message).toBe(
      'In a.pdf, a page pasted from another file is empty again: only the annotations on it could be restored',
    )
  })

  it('deletes unreadable snapshots and goes on with the next', async () => {
    const { d, session } = deps({
      list: vi.fn(async () => [
        { id: 'bad', snapshot: { version: 99 } },
        { id: 'good', snapshot: snapshotOf({ upserts: [ink('new')] }) },
      ]),
    })
    await restoreRecovered(d)
    expect(d.remove.mock.calls.map((c) => (c as unknown[])[0])).toEqual(['bad', 'good'])
    expect(session.store.get('new')).toBeTruthy()
  })

  it('restores an untitled snapshot into a fresh blank tab without stamping the temp path', async () => {
    const untitledSession = fakeSession([], 'C:\\temp\\fresh-blank.pdf', 1)
    const openUntitled = vi.fn(async () => untitledSession)
    const { d } = deps({
      list: vi.fn(async () => [
        {
          id: 'snap-untitled',
          snapshot: snapshotOf({ path: 'C:\\temp\\gone.pdf', untitled: 'Untitled 2', file: null, upserts: [ink('sketch')] }),
        },
      ]),
      openUntitled,
    })
    await restoreRecovered(d)
    expect(d.stamp).not.toHaveBeenCalled()
    expect(d.ask).toHaveBeenCalledWith('Untitled 2', false)
    expect(openUntitled).toHaveBeenCalledExactlyOnceWith('Untitled 2')
    expect(d.open).not.toHaveBeenCalled()
    expect(untitledSession.store.get('sketch')).toBeTruthy()
    expect(untitledSession.dirty).toBe(true)
    expect(d.flush).toHaveBeenCalledWith(untitledSession)
    expect(d.remove).toHaveBeenCalledWith('snap-untitled')
  })

  it('restores page changes of an untitled tab onto its fresh blank page', async () => {
    const untitledSession = fakeSession([], 'C:\\temp\\fresh-blank.pdf', 1)
    const removeTemp = vi.fn(async () => {})
    const pages: PageEntry[] = [
      { kind: 'source', source: 0, rotate: 90 },
      { kind: 'blank', width: 595, height: 842, rotate: 0 },
    ]
    const { d } = deps({
      list: vi.fn(async () => [
        {
          id: 'snap-untitled',
          snapshot: snapshotOf({
            path: 'C:\\temp\\gone.pdf', untitled: 'Untitled', file: null, pagesChanged: true, pages,
            upserts: [ink('on-added', null, 1)],
          }),
        },
      ]),
      openUntitled: vi.fn(async () => untitledSession),
      removeTemp,
    })
    await restoreRecovered(d)
    expect(d.stamp).not.toHaveBeenCalled()
    expect(d.ask).toHaveBeenCalledWith('Untitled', false)
    expect(untitledSession.pages).toEqual(pages)
    expect(untitledSession.store.get('on-added')?.page).toBe(1)
    expect(untitledSession.dirty).toBe(true)
    expect(d.remove).toHaveBeenCalledWith('snap-untitled')
    expect(removeTemp).toHaveBeenCalledWith('C:\\temp\\gone.pdf')
  })

  it('offers a snapshot that holds only explanations, and restores them', async () => {
    const ex: Explanation = { text: 'generated', model: null, createdAt: 't' }
    const { d, session } = deps({
      list: vi.fn(async () => [{ id: 'snap-1', snapshot: snapshotOf({ explanations: [null, ex, null] }) }]),
    })
    await restoreRecovered(d)
    expect(d.ask).toHaveBeenCalledWith('a.pdf', false)
    expect(session.explanations).toEqual([null, ex, null])
    expect(session.dirty).toBe(true)
    expect(d.flush).toHaveBeenCalledWith(session)
    expect(d.remove).toHaveBeenCalledWith('snap-1')
  })

  it('offers a snapshot that holds only bookmarks, and restores them', async () => {
    const { d, session } = deps({
      list: vi.fn(async () => [{ id: 'snap-1', snapshot: snapshotOf({ bookmarks: [false, false, true] }) }]),
    })
    await restoreRecovered(d)
    expect(d.ask).toHaveBeenCalledWith('a.pdf', false)
    expect(session.bookmarks).toEqual([false, false, true])
    expect(session.dirty).toBe(true)
    expect(d.remove).toHaveBeenCalledWith('snap-1')
  })

  it('deletes a snapshot with no changes at all without asking', async () => {
    const { d } = deps({ list: vi.fn(async () => [{ id: 'snap-1', snapshot: snapshotOf({}) }]) })
    await restoreRecovered(d)
    expect(d.ask).not.toHaveBeenCalled()
    expect(d.remove).toHaveBeenCalledWith('snap-1')
  })

  it('sweeps leftover temp files, keeping the ones the snapshots refer to; a failed sweep changes nothing', async () => {
    const sweepTemp = vi.fn(async () => {
      throw new Error('temp folder unreadable')
    })
    const { d, session } = deps({
      list: vi.fn(async () => [
        { id: 'untitled', snapshot: snapshotOf({ path: 'C:\\temp\\blank.pdf', untitled: 'Untitled', file: null, upserts: [ink('sketch')] }) },
        { id: 'broken', snapshot: { path: 'C:\\temp\\other.pdf' } },
        { id: 'real', snapshot: snapshotOf({ upserts: [ink('new')] }) },
      ]),
      ask: vi.fn().mockResolvedValueOnce('later').mockResolvedValueOnce('restore'),
      sweepTemp,
    })
    await restoreRecovered(d)
    expect(sweepTemp).toHaveBeenCalledExactlyOnceWith(['C:\\temp\\blank.pdf', 'C:\\temp\\other.pdf', 'C:\\docs\\a.pdf'])
    expect(session.store.get('new')).toBeTruthy()
  })

  it('does not sweep when the snapshots cannot be listed', async () => {
    const sweepTemp = vi.fn(async () => 0)
    const { d } = deps({ list: vi.fn(async () => Promise.reject(new Error('no folder'))), sweepTemp })
    await restoreRecovered(d)
    expect(sweepTemp).not.toHaveBeenCalled()
  })

  it("deletes the crashed run's temp file of an untitled snapshot once restored or discarded, never a real file", async () => {
    const removeTemp = vi.fn(async () => {})
    const untitledSnap = (id: string) => ({
      id,
      snapshot: snapshotOf({ path: `C:\\temp\\${id}.pdf`, untitled: 'Untitled', file: null, upserts: [ink('sketch')] }),
    })
    const { d } = deps({
      list: vi.fn(async () => [untitledSnap('restored'), untitledSnap('dropped'), { id: 'real', snapshot: snapshotOf({ upserts: [ink('n')] }) }]),
      ask: vi.fn().mockResolvedValueOnce('restore').mockResolvedValueOnce('discard').mockResolvedValueOnce('discard'),
      openUntitled: vi.fn(async () => fakeSession([], 'C:\\temp\\fresh.pdf', 1)),
      removeTemp,
    })
    await restoreRecovered(d)
    expect(removeTemp.mock.calls).toEqual([['C:\\temp\\restored.pdf'], ['C:\\temp\\dropped.pdf']])
  })
})
