import {
  deleteRecovery, fileStamp, listRecovery, readRecoveryImage, writeRecovery, type FileStamp, type RecoveredSnapshot,
} from '../core/ipc/api'
import { addAnnotations, compositeCommand, deleteAnnotations, updateAnnotation } from '../core/session/commands'
import { normalizeRotation } from '../core/geometry/textLayout'
import { annotationKinds } from '../core/registry/annotationKinds'
import { bookmarkSlots, setBookmarks, type PageBookmarks } from '../core/session/bookmarks'
import { explanationSlots, setExplanations, type PageExplanations } from '../core/session/explanations'
import type { Command } from '../core/session/history.svelte'
import type { Annotation, Explanation } from '../core/session/model'
import { isIdentity, keptPages, type PageEntry } from '../core/session/pages'
import type { DocumentSession } from '../core/session/session.svelte'
import type { DeletedRef, PageOrder } from '../core/session/store.svelte'
import { toasts } from '../ui/toasts.svelte'
import { askToRestore } from './RestorePrompt.svelte'

/**
 * Crash recovery: while a tab is dirty, its unsaved annotation changes are
 * written to a recovery folder (see src-tauri/src/commands/recovery.rs),
 * never into the PDF; on the next start leftover snapshots are offered back.
 */

/** A snapshot is written this long after the first change it contains. */
export const SNAPSHOT_DELAY_MS = 30_000
/** While a pointer is down (mid-stroke, mid-drag) the write waits this long and tries again. */
const BUSY_RETRY_MS = 1_000

/**
 * The changes of one tab against its file, as written to `snapshot.json`.
 * Image annotations are written with an empty `png`; `images` maps their id
 * to the key of the image file written next to the snapshot.
 */
export interface RecoverySnapshot {
  version: 1
  path: string
  /** Set for an untitled tab: the tab title to reopen a fresh blank PDF with on restore. */
  untitled?: string
  /** When the snapshot was written (ISO). */
  savedAt: string
  /** The file the changes apply to, when it was last loaded or saved (null: unknown). */
  file: FileStamp | null
  /**
   * Unsaved page operations: annotation pages then index the shown pages
   * (`pages`), not the file's, so the page list must be restored first.
   */
  pagesChanged: boolean
  /**
   * The shown pages when `pagesChanged`. Absent in snapshots of older
   * versions, which could not restore page changes at all.
   */
  pages?: PageEntry[]
  upserts: Annotation[]
  deletes: DeletedRef[]
  orders: PageOrder[]
  images: Record<string, string>
  /**
   * The page explanations (one slot per page), when the file or the session
   * has any; absent in snapshots of older versions and when there are none.
   */
  explanations?: (Explanation | null)[]
  /** The page bookmarks (one flag per page), when the file or the session has any (see bookmarksToSave). */
  bookmarks?: boolean[]
}

/** The parts of a DocumentSession recovery uses. */
export type RecoverableSession = Pick<
  DocumentSession,
  'id' | 'path' | 'store' | 'history' | 'dirty' | 'broken' | 'pages' | 'explanations' | 'explanationsToSave' | 'bookmarks'
  | 'bookmarksToSave'
> & {
  doc: { numPages: number }
  untitled?: boolean
  fileName?: string
}

/** Image already written for a session: its PNG (same string = same image) and file key. */
interface WrittenImage { png: string; key: string }

/**
 * The snapshot of `s` and the images it needs that are not in `written` yet
 * (key -> base64). `written` is not changed; `newKey` names new image files.
 */
export function buildSnapshot(
  s: RecoverableSession,
  file: FileStamp | null,
  written: ReadonlyMap<string, WrittenImage>,
  newKey: () => string = () => crypto.randomUUID(),
  now = new Date(),
): { snapshot: RecoverySnapshot; newImages: Map<string, WrittenImage> } {
  const base = {
    version: 1 as const,
    path: s.path,
    ...(s.untitled ? { untitled: s.fileName || 'Untitled' } : {}),
    savedAt: now.toISOString(),
    file,
  }
  const newImages = new Map<string, WrittenImage>()
  // Page operations remap the annotations they move (they count as changed),
  // so with the page list the annotation changes below restore them too.
  const pagesChanged = !isIdentity(s.pages, s.doc.numPages)
  const images: Record<string, string> = {}
  const upserts = s.store.changedSince().map((a) => {
    if (a.kind !== 'image') return a
    const known = written.get(a.id)
    // Strings are compared by identity first: an unchanged image costs nothing.
    const entry = known && known.png === a.image.png ? known : { png: a.image.png, key: newKey() }
    if (entry !== known) newImages.set(a.id, entry)
    images[a.id] = entry.key
    return { ...a, image: { ...a.image, png: '' } }
  })
  const explanations = s.explanationsToSave()
  const bookmarks = s.bookmarksToSave()
  const snapshot: RecoverySnapshot = {
    ...base,
    pagesChanged,
    ...(pagesChanged ? { pages: s.pages.map((p) => ({ ...p })) } : {}),
    upserts,
    deletes: s.store.deletedRefs(),
    orders: s.store.pageOrders(),
    images,
    ...(explanations ? { explanations: [...explanations] } : {}),
    ...(bookmarks ? { bookmarks: [...bookmarks] } : {}),
  }
  return { snapshot, newImages }
}

export interface RecoveryIpc {
  fileStamp: typeof fileStamp
  writeRecovery: typeof writeRecovery
  deleteRecovery: typeof deleteRecovery
}

interface Timers {
  set(fn: () => void, ms: number): unknown
  clear(handle: unknown): void
}

interface Tracked {
  session: RecoverableSession
  timer: unknown
  /** Stamp of the file as last loaded or saved; undefined until first needed. */
  file: FileStamp | null | undefined
  images: Map<string, WrittenImage>
  /** Whether a snapshot may be on disk. */
  onDisk: boolean
  /** A save in flight: snapshots wait for it (its changes and stamp would not match). */
  saving: Promise<unknown> | null
  /** Writes and deletes of this session, one after another. */
  queue: Promise<void>
}

/**
 * Keeps each open tab's recovery snapshot up to date: schedules a write
 * SNAPSHOT_DELAY_MS after a change (later changes ride along), deletes the
 * snapshot once the tab is clean or closed. Writes happen off the drawing
 * path: never while a pointer is down, and only the changed annotations.
 */
export class RecoveryWriter {
  private tracked = new Map<string, Tracked>()

  constructor(
    private ipc: RecoveryIpc = { fileStamp, writeRecovery, deleteRecovery },
    /** Whether a gesture is in progress (see trackPointerDown); writes wait for it to end. */
    public busy: () => boolean = () => false,
    private timers: Timers = { set: (fn, ms) => setTimeout(fn, ms), clear: (h) => clearTimeout(h as number) },
  ) {}

  /** The history (or page list) of `s` changed: write or delete its snapshot soon. */
  changed(s: RecoverableSession): void {
    const t = this.track(s)
    if (t.timer !== null) return
    // Clean and nothing on disk: nothing to do.
    if (!s.dirty && !t.onDisk) return
    t.timer = this.timers.set(() => this.fire(t), SNAPSHOT_DELAY_MS)
  }

  /**
   * A save of `s` started: snapshots wait for it; afterwards the file's stamp
   * is read again and the snapshot brought up to date right away.
   */
  saving(s: RecoverableSession, run: Promise<unknown>): void {
    const t = this.track(s)
    t.saving = run
    const done = () => {
      if (t.saving !== run) return
      t.saving = null
      // Closed meanwhile (forget): its changes were saved or discarded, so a
      // save that ends now, even a failed one, must not bring a snapshot back.
      if (this.tracked.get(s.id) !== t) return
      t.file = undefined
      void this.flush(s)
    }
    run.then(done, done)
  }

  /** Writes (or deletes, when clean) the snapshot of `s` now. */
  flush(s: RecoverableSession): Promise<void> {
    const t = this.track(s)
    if (t.timer !== null) this.timers.clear(t.timer)
    t.timer = null
    return this.enqueue(t, () => this.write(t))
  }

  /** `s` was closed (saved or discarded): delete its snapshot. */
  forget(s: RecoverableSession): Promise<void> {
    const t = this.tracked.get(s.id)
    if (!t) return Promise.resolve()
    if (t.timer !== null) this.timers.clear(t.timer)
    this.tracked.delete(s.id)
    return this.enqueue(t, () => this.remove(t))
  }

  /** Every tab closed (window close after Save / Don't save): delete all snapshots. */
  async forgetAll(): Promise<void> {
    await Promise.all([...this.tracked.values()].map((t) => this.forget(t.session)))
  }

  /**
   * Follows `sessions()` reactively: history and page changes schedule
   * snapshots, tabs that leave the list are forgotten. Returns a stop function.
   */
  watch(sessions: () => readonly RecoverableSession[]): () => void {
    const seen = new Map<string, unknown>()
    return $effect.root(() => {
      $effect(() => {
        const list = sessions()
        const ids = new Set<string>()
        for (const s of list) {
          ids.add(s.id)
          // Reading both subscribes to them; pages is replaced on every page operation.
          const key = `${s.history.version}`
          const pages = s.pages
          const prev = seen.get(s.id) as { key: string; pages: unknown } | undefined
          seen.set(s.id, { key, pages })
          if (prev && (prev.key !== key || prev.pages !== pages)) this.changed(s)
          else if (!prev && s.dirty) this.changed(s)
        }
        for (const id of [...seen.keys()]) {
          if (ids.has(id)) continue
          seen.delete(id)
          const t = this.tracked.get(id)
          if (t) void this.forget(t.session)
        }
      })
    })
  }

  private track(s: RecoverableSession): Tracked {
    let t = this.tracked.get(s.id)
    if (!t) {
      t = { session: s, timer: null, file: undefined, images: new Map(), onDisk: false, saving: null, queue: Promise.resolve() }
      this.tracked.set(s.id, t)
    }
    return t
  }

  private fire(t: Tracked): void {
    t.timer = null
    if (this.tracked.get(t.session.id) !== t) return
    // Mid-stroke or mid-drag: try again shortly (the gesture's change is coming).
    if (this.busy()) {
      t.timer = this.timers.set(() => this.fire(t), BUSY_RETRY_MS)
      return
    }
    void this.enqueue(t, () => this.write(t))
  }

  private enqueue(t: Tracked, job: () => Promise<void>): Promise<void> {
    const run = t.queue.then(job).catch((e: unknown) => console.error(`Recovery snapshot of ${t.session.path} failed`, e))
    t.queue = run
    return run
  }

  private async write(t: Tracked): Promise<void> {
    if (t.saving) await t.saving.catch(() => {})
    if (this.tracked.get(t.session.id) !== t) return
    const s = t.session
    // Broken: the session no longer matches its file; its changes cannot be applied to it.
    if (!s.dirty || s.broken) return this.remove(t)
    if (s.untitled) t.file = null
    else if (t.file === undefined) t.file = await this.ipc.fileStamp(s.path).catch(() => null)
    const { snapshot, newImages } = buildSnapshot(s, t.file, t.images)
    const images: Record<string, string> = {}
    for (const { png, key } of newImages.values()) images[key] = png
    t.onDisk = true
    await this.ipc.writeRecovery(s.id, snapshot, images)
    for (const [id, entry] of newImages) t.images.set(id, entry)
  }

  private async remove(t: Tracked): Promise<void> {
    if (!t.onDisk) return
    await this.ipc.deleteRecovery(t.session.id)
    t.onDisk = false
    t.images.clear()
  }
}

/** Whether a pointer button is held anywhere in the window (a stroke or drag in progress). */
export function trackPointerDown(target: Window): { down: () => boolean; dispose: () => void } {
  const held = new Set<number>()
  const press = (e: PointerEvent) => held.add(e.pointerId)
  const release = (e: PointerEvent) => held.delete(e.pointerId)
  const opts = { capture: true, passive: true }
  target.addEventListener('pointerdown', press, opts)
  target.addEventListener('pointerup', release, opts)
  target.addEventListener('pointercancel', release, opts)
  // A release outside the window is never seen: losing focus ends the gesture.
  const clear = () => held.clear()
  target.addEventListener('blur', clear)
  return {
    down: () => held.size > 0,
    dispose: () => {
      target.removeEventListener('pointerdown', press, opts)
      target.removeEventListener('pointerup', release, opts)
      target.removeEventListener('pointercancel', release, opts)
      target.removeEventListener('blur', clear)
    },
  }
}

export const recovery = new RecoveryWriter()

/** A snapshot as read back, or null when it is not one this version can use. */
export function parseSnapshot(value: unknown): RecoverySnapshot | null {
  if (typeof value !== 'object' || value === null) return null
  const v = value as Partial<RecoverySnapshot>
  const ok =
    v.version === 1 &&
    typeof v.path === 'string' &&
    (v.untitled === undefined || (typeof v.untitled === 'string' && v.untitled.length > 0)) &&
    typeof v.pagesChanged === 'boolean' &&
    Array.isArray(v.upserts) &&
    Array.isArray(v.deletes) &&
    Array.isArray(v.orders) &&
    typeof v.images === 'object' &&
    v.images !== null &&
    (v.explanations === undefined || Array.isArray(v.explanations)) &&
    (v.bookmarks === undefined || Array.isArray(v.bookmarks)) &&
    (v.pages === undefined || (Array.isArray(v.pages) && v.pages.every(isPageEntry)))
  return ok ? (v as RecoverySnapshot) : null
}

const isNum = (x: unknown): x is number => typeof x === 'number' && Number.isFinite(x)

/** Whether `p` is a page entry as buildSnapshot writes them. */
function isPageEntry(p: unknown): p is PageEntry {
  if (typeof p !== 'object' || p === null) return false
  const e = p as Record<string, unknown>
  if (!isNum(e.rotate)) return false
  if (e.kind === 'source') return isNum(e.source)
  if (e.kind === 'blank') return isNum(e.width) && isNum(e.height)
  return (
    e.kind === 'foreign' &&
    isNum(e.fileRotate) &&
    Array.isArray(e.box) &&
    e.box.length === 4 &&
    e.box.every(isNum)
  )
}

function sameStamp(a: FileStamp | null, b: FileStamp | null): boolean {
  return a !== null && b !== null && a.size === b.size && a.modified === b.modified
}

/**
 * The snapshot's changes as one undo step on `s` (null when there is
 * nothing to apply). `exact`: the file is unchanged since the snapshot, so
 * annotations are matched by their file object (their ids may be new on
 * every load) and page z-orders are restored; otherwise they are matched by
 * id only (a saved `/NM`) and z-orders are skipped. Annotations on pages the
 * file no longer has are dropped.
 */
export function recoveryCommand(s: RecoverableSession, snap: RecoverySnapshot, exact: boolean): Command | null {
  const { store } = s
  const byRef = new Map<string, string>()
  if (exact) for (const a of store.all()) if (a.sourceRef) byRef.set(a.sourceRef, a.id)
  const idOf = (id: string, ref: string | null) => (ref && byRef.get(ref)) || id
  const parts: Command[] = []

  // Page changes first: the annotation changes index the restored pages.
  const restored = snap.pagesChanged ? restoredPages(s, snap, exact) : null
  if (restored) parts.push(restored.command)
  const pageCount = restored ? restored.pages.length : s.pages.length

  const gone = snap.deletes.flatMap((d) => store.get(idOf(d.id, d.sourceRef)) ?? [])
  if (gone.length) parts.push(deleteAnnotations(gone))

  // The file's annotations go with their pages, as the page operations moved
  // them (remapPages): one only moved is then no update, so a save keeps its
  // file object (pendingChanges), as it would have before the crash.
  const remap = restored ? fileRemap(s, restored.pages, new Set(gone.map((a) => a.id))) : null
  if (remap) {
    parts.push({
      label: 'Move annotations',
      do: (st) => st.remapPages((p) => remap.get(p) ?? p),
      undo: (st) => st.remapPages((p) => remap.inverse.get(p) ?? p),
    })
  }

  const added: Annotation[] = []
  for (const a of snap.upserts) {
    if (a.page < 0 || a.page >= pageCount) continue
    const shift = restored?.shifts.get(a.page)
    const moved = shift ? annotationKinds.get(a.kind).translate(a, shift[0], shift[1]) : a
    const next = { ...moved, id: idOf(a.id, a.sourceRef) }
    const loaded = store.get(next.id)
    // Where the remap above puts it.
    const current = loaded && remap ? { ...loaded, page: remap.get(loaded.page) ?? loaded.page } : loaded
    if (current && sameAnnotation(current, next)) continue
    if (current) parts.push(updateAnnotation(current, next))
    else added.push(next)
  }
  if (added.length) parts.push(addAnnotations(added))

  if (exact) {
    for (const o of snap.orders) {
      const after = o.annotations.map((x) => idOf(x.id, x.sourceRef))
      let before: string[] = []
      parts.push({
        label: 'Reorder',
        do: (st) => {
          before = st.byPage(o.page).map((a) => a.id)
          const same = before.length === after.length && after.every((id) => before.includes(id))
          if (same) st.reorder(o.page, after)
        },
        undo: (st) => {
          const now = st.byPage(o.page).map((a) => a.id)
          if (now.length === before.length && before.every((id) => now.includes(id))) st.reorder(o.page, before)
        },
      })
    }
  }
  // Explanations only when the page list still matches the snapshot's
  // (restored pages bring their explanations themselves).
  if (!restored && snap.explanations && snap.explanations.length === pageCount) {
    const changes = new Map<number, Explanation | null>()
    snap.explanations.forEach((e, i) => {
      if (JSON.stringify(e ?? null) !== JSON.stringify(s.explanations[i] ?? null)) changes.set(i, e ?? null)
    })
    if (changes.size) parts.push(setExplanations(s, changes, 'Restore explanations'))
  }
  // Bookmarks the same way.
  if (!restored && snap.bookmarks && snap.bookmarks.length === pageCount) {
    const flags = bookmarkSlots(snap.bookmarks, pageCount)
    const changes = new Map(flags.flatMap((b, i) => (b !== (s.bookmarks[i] === true) ? [[i, b] as const] : [])))
    if (changes.size) parts.push(setBookmarks(s, changes, 'Restore bookmarks'))
  }
  return parts.length ? compositeCommand('Restore unsaved changes', parts) : null
}

/**
 * Where restoring the page list `pages` puts the annotations of each file
 * page that has any (file page → index; pages that stay in place are left
 * out, `inverse` maps back): to the entry that keeps the file page object (keptPages), so
 * the saved file still lists them there. Null when nothing moves, or when the
 * annotations left after `gone` cannot all move (two pages onto one).
 */
function fileRemap(
  s: RecoverableSession,
  pages: readonly PageEntry[],
  gone: ReadonlySet<string>,
): (Map<number, number> & { inverse: Map<number, number> }) | null {
  const used = new Set(s.store.all().filter((a) => !gone.has(a.id)).map((a) => a.page))
  const to = new Map<number, number>()
  for (const i of keptPages(pages)) {
    const p = pages[i]
    if (p.kind === 'source' && p.source !== i && used.has(p.source)) to.set(p.source, i)
  }
  if (to.size === 0) return null
  if (new Set([...used].map((p) => to.get(p) ?? p)).size !== used.size) return null
  return Object.assign(to, { inverse: new Map([...to].map(([p, i]) => [i, p])) })
}

/**
 * Whether two annotations have the same fields, nested ones compared by
 * value (a snapshot's annotations come from JSON, the store's from the file).
 */
function sameAnnotation(a: Annotation, b: Annotation): boolean {
  return sameValue(a, b)
}

function sameValue(x: unknown, y: unknown): boolean {
  if (x === y) return true
  if (typeof x !== 'object' || typeof y !== 'object' || x === null || y === null) return false
  if (Array.isArray(x) !== Array.isArray(y)) return false
  const a = x as Record<string, unknown>
  const b = y as Record<string, unknown>
  // Absent and undefined are the same (JSON drops undefined fields).
  const keys = new Set([...Object.keys(a), ...Object.keys(b)].filter((k) => a[k] !== undefined || b[k] !== undefined))
  return [...keys].every((k) => sameValue(a[k], b[k]))
}

/**
 * Whether the page list of `snap` can be put back: it indexes the file's
 * pages as they were, so only onto the same file (`exact`), and only from
 * snapshots that have it (older versions wrote none).
 */
export function canRestorePages(snap: RecoverySnapshot, exact: boolean): boolean {
  return !snap.pagesChanged || (exact && !!snap.pages && snap.pages.length > 0)
}

/** How many pages of `snap` were pasted from other files (they come back empty). */
export function foreignPageCount(snap: RecoverySnapshot): number {
  return snap.pagesChanged ? (snap.pages ?? []).filter((p) => p.kind === 'foreign').length : 0
}

/**
 * The page list of `snap` as an undo step on `s` (with the explanation slots
 * that go with it). Pages pasted from another file come back as empty pages
 * of their size: the pasted file was only kept in memory (see pageSources).
 * Their annotations then move by `shifts` (page index → offset), from the
 * page's own box to the empty page's box at the origin. Throws when the
 * snapshot does not fit the file (see canRestorePages).
 */
function restoredPages(
  s: RecoverableSession,
  snap: RecoverySnapshot,
  exact: boolean,
): { command: Command; pages: PageEntry[]; shifts: Map<number, [number, number]> } {
  const numPages = s.doc.numPages
  if (!canRestorePages(snap, exact) || !snap.pages) throw new Error('The page changes cannot be restored')
  const shifts = new Map<number, [number, number]>()
  const pages = snap.pages.map((p, i): PageEntry => {
    if (p.kind === 'source') {
      if (!Number.isInteger(p.source) || p.source < 0 || p.source >= numPages) {
        throw new Error(`Page ${p.source + 1} is not in the file`)
      }
      return { kind: 'source', source: p.source, rotate: p.rotate }
    }
    if (p.kind === 'blank') return { kind: 'blank', width: p.width, height: p.height, rotate: p.rotate }
    const [x1, y1, x2, y2] = p.box
    if (x1 !== 0 || y1 !== 0) shifts.set(i, [-x1, -y1])
    return { kind: 'blank', width: x2 - x1, height: y2 - y1, rotate: normalizeRotation(p.fileRotate + p.rotate) }
  })
  const fileSlots = s.explanations
  const explanations: PageExplanations =
    snap.explanations && snap.explanations.length === pages.length
      ? explanationSlots(snap.explanations, pages.length)
      : pages.map((p) => (p.kind === 'source' ? (fileSlots[p.source] ?? null) : null))
  const fileFlags = s.bookmarks
  const bookmarks: PageBookmarks =
    snap.bookmarks && snap.bookmarks.length === pages.length
      ? bookmarkSlots(snap.bookmarks, pages.length)
      : pages.map((p) => p.kind === 'source' && fileFlags[p.source] === true)
  let before: { pages: PageEntry[]; explanations: PageExplanations; bookmarks: PageBookmarks } | null = null
  const command: Command = {
    label: 'Restore pages',
    do: () => {
      before = { pages: s.pages, explanations: s.explanations, bookmarks: s.bookmarks }
      s.pages = pages
      s.explanations = explanations
      s.bookmarks = bookmarks
    },
    undo: () => {
      if (!before) return
      s.pages = before.pages
      s.explanations = before.explanations
      s.bookmarks = before.bookmarks
    },
  }
  return { command, pages, shifts }
}

/** Puts the images (stored next to the snapshot) back into its image annotations; drops those whose image is lost. */
async function withImages(
  id: string,
  snap: RecoverySnapshot,
  read: typeof readRecoveryImage,
): Promise<RecoverySnapshot> {
  const upserts = await Promise.all(
    snap.upserts.map(async (a): Promise<Annotation | null> => {
      if (a.kind !== 'image') return a
      const key = snap.images[a.id]
      const png = key ? await read(id, key).catch(() => null) : null
      return png ? { ...a, image: { ...a.image, png } } : null
    }),
  )
  return { ...snap, upserts: upserts.filter((a) => a !== null) }
}

export interface RestoreDeps {
  list: typeof listRecovery
  stamp: typeof fileStamp
  readImage: typeof readRecoveryImage
  remove: typeof deleteRecovery
  ask: typeof askToRestore
  /** Opens the file in a tab (or finds its open tab). */
  open: (path: string) => Promise<RecoverableSession>
  /** Opens a fresh untitled tab with `title` (when restoring an unsaved new PDF). */
  openUntitled?: (title: string) => Promise<RecoverableSession>
  /** Writes the restored tab's own snapshot at once (before the old one is deleted). */
  flush: (s: RecoverableSession) => Promise<void>
  /** Deletes the blank temp file of a crashed run's untitled tab (once its snapshot is restored or dropped). */
  removeTemp?: (path: string) => Promise<void>
  /**
   * Deletes the blank temp files crashed runs left that no snapshot refers
   * to (`keep`: the paths the snapshots found name).
   */
  sweepTemp?: (keep: string[]) => Promise<unknown>
}

function fileNameOf(path: string): string {
  return path.split(/[\\/]/).pop() || path
}

/**
 * At start: offers each leftover snapshot back, one after another. Restore
 * opens the file and applies the changes as an unsaved undo step; Discard
 * deletes the snapshot; Later (Escape) keeps it for the next start.
 */
export async function restoreRecovered(deps: RestoreDeps): Promise<void> {
  let found: RecoveredSnapshot[]
  try {
    found = await deps.list()
  } catch (e) {
    console.error('Could not read crash recovery snapshots', e)
    return
  }
  // An untitled tab without edits had no snapshot: after a crash only this
  // deletes its temp file. In the background; the prompts below don't wait.
  const keep = found.flatMap(({ snapshot }) => {
    const path = (snapshot as { path?: unknown } | null)?.path
    return typeof path === 'string' ? [path] : []
  })
  void Promise.resolve(deps.sweepTemp?.(keep)).catch((e: unknown) => console.error('Could not clean up temp files', e))
  for (const { id, snapshot } of found) {
    try {
      await restoreOne(id, snapshot, deps)
    } catch (e) {
      console.error(`Could not restore recovery snapshot ${id}`, e)
      toasts.show('Unsaved changes from the last session could not be restored', 'error')
    }
  }
}

async function restoreOne(id: string, value: unknown, deps: RestoreDeps): Promise<void> {
  const snap = parseSnapshot(value)
  if (!snap) {
    await deps.remove(id)
    return
  }
  // An untitled tab's blank temp file outlived the crash: the snapshot was all that used it.
  const done = async () => {
    await deps.remove(id)
    if (snap.untitled) await deps.removeTemp?.(snap.path).catch(() => {})
  }
  const name = snap.untitled ?? fileNameOf(snap.path)
  let exact = true
  if (!snap.untitled) {
    const now = await deps.stamp(snap.path).catch(() => null)
    if (now === null) {
      toasts.show(`Unsaved changes to ${name} could not be restored: the file was not found`, 'warning')
      await done()
      return
    }
    exact = sameStamp(snap.file, now)
  }
  // Page changes index the file's pages as they were: only onto the same
  // file (an untitled tab reopens as the same blank page, so it always is).
  if (!canRestorePages(snap, exact)) {
    const why = snap.pages ? 'the file changed since, and they included page changes' : 'they included page changes'
    toasts.show(`Unsaved changes to ${name} could not be restored: ${why}`, 'warning')
    await done()
    return
  }
  // Explanations and bookmarks are in a snapshot only when there are some to
  // keep; whether they differ from the file's shows once it is open.
  const empty =
    !snap.pagesChanged &&
    snap.upserts.length === 0 &&
    snap.deletes.length === 0 &&
    snap.orders.length === 0 &&
    !snap.explanations &&
    !snap.bookmarks
  if (empty) {
    await done()
    return
  }
  const choice = await deps.ask(name, !exact)
  if (choice === 'later') return
  if (choice === 'discard') {
    await done()
    return
  }
  const full = await withImages(id, snap, deps.readImage)
  const s = snap.untitled
    ? await (deps.openUntitled?.(name) ?? Promise.reject(new Error('Cannot restore untitled session')))
    : await deps.open(snap.path)
  const cmd = recoveryCommand(s, full, exact)
  if (cmd) {
    s.history.execute(cmd)
    await deps.flush(s)
  }
  const emptied = foreignPageCount(full)
  if (cmd && emptied > 0) {
    const what =
      emptied === 1
        ? 'a page pasted from another file is empty again: only the annotations on it'
        : `${emptied} pages pasted from other files are empty again: only the annotations on them`
    toasts.show(`In ${name}, ${what} could be restored`, 'warning')
  }
  await done()
}
