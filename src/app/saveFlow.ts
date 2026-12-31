import { save as saveDialog } from '@tauri-apps/plugin-dialog'
import { isAppError, readDocument, removeBlankPdf, savePdf, writeTempCopy, type AppErrorCode } from '../core/ipc/api'
import { commands as defaultCommands, type CommandRegistry } from '../core/registry/commands'
import { keybindings as defaultKeybindings, type KeybindingRegistry } from '../core/registry/keybindings'
import { bindShortcut } from '../core/registry/shortcuts'
import { addAnnotations, compositeCommand, deleteAnnotations, restackPages, updateAnnotation } from '../core/session/commands'
import { setBookmarks, type PageBookmarks } from '../core/session/bookmarks'
import { setExplanations, type PageExplanations } from '../core/session/explanations'
import type { Command } from '../core/session/history.svelte'
import type { Annotation } from '../core/session/model'
import { keptPages } from '../core/session/pages'
import type { DocumentSession } from '../core/session/session.svelte'
import type { DeletedRef, PageOrder } from '../core/session/store.svelte'
import { DEFAULT_AUTHOR, settings } from '../core/settings/settings.svelte'
import { confirmAction } from '../ui/ConfirmDialog.svelte'
import { confirmReplaceAdded } from '../ui/confirmReplace'
import { toasts } from '../ui/toasts.svelte'
import { askToSave, askToSaveAll } from './ConfirmClose.svelte'
import { recovery } from './recovery.svelte'
import { tabs } from './tabs.svelte'

const PDF_FILTER = [{ name: 'PDF', extensions: ['pdf'] }]

/** Saves of one session run one after another. */
const inFlight = new WeakMap<DocumentSession, Promise<unknown>>()
/** Every save still running, also of sessions whose tab is closed, with the name of its file. */
const running = new Map<Promise<unknown>, string>()

/** How long a close waits for a running save before a toast says what it waits for. */
export const SAVE_WAIT_NOTICE_MS = 600
/** How long a close waits for a running save before the user is asked whether to go on waiting. */
export const SAVE_WAIT_LIMIT_MS = 15_000

/**
 * Waits for `saves` (still running; `names`: their files) before something
 * closes, however they end. A wait longer than a moment shows a toast saying
 * what it waits for; after SAVE_WAIT_LIMIT_MS the user is asked whether to
 * keep waiting (another period) or to cancel closing, so a hanging save
 * (network drive, OneDrive) never makes closing look as if it did nothing.
 * True once the saves have settled, false when the user cancelled.
 */
async function waitForSaves(saves: readonly Promise<unknown>[], names: readonly string[]): Promise<boolean> {
  if (saves.length === 0) return true
  const files = [...new Set(names)]
  const what = files.length === 1 ? files[0] : `${files.length} files`
  let settled = false
  const done = Promise.allSettled(saves).then(() => {
    settled = true
  })
  let toast: number | null = null
  const notice = () => {
    toast ??= toasts.show(`Waiting for ${what} to finish saving…`, 'info', undefined, { sticky: true })
  }
  const hideNotice = () => {
    if (toast !== null) toasts.dismiss(toast)
    toast = null
  }
  const noticeTimer = setTimeout(notice, SAVE_WAIT_NOTICE_MS)
  try {
    for (;;) {
      let limit: ReturnType<typeof setTimeout> | undefined
      await Promise.race([done, new Promise<void>((r) => (limit = setTimeout(r, SAVE_WAIT_LIMIT_MS)))])
      clearTimeout(limit)
      if (settled) return true
      hideNotice()
      // The question goes away by itself when the save ends while it is open.
      const question = new AbortController()
      const keepWaiting = await Promise.race([
        confirmAction(`Saving ${what} has not finished yet. Keep waiting, or cancel closing?`, 'Keep waiting', question.signal),
        done.then(() => true),
      ])
      question.abort()
      if (settled) return true
      if (!keepWaiting) return false
      notice()
    }
  } finally {
    clearTimeout(noticeTimer)
    hideNotice()
  }
}

/**
 * Waits for the save of `s` in flight, if any, however it ends (see
 * waitForSaves; false when the user stopped waiting). `dirty` only clears
 * when a save has finished, so closing waits before it asks.
 */
function saveSettled(s: DocumentSession): Promise<boolean> {
  return savesOfSettled([s])
}

/** As saveSettled, for the saves in flight of all of `sessions` at once. */
function savesOfSettled(sessions: readonly DocumentSession[]): Promise<boolean> {
  const saving = sessions.filter((s) => inFlight.has(s))
  return waitForSaves(
    saving.map((s) => inFlight.get(s)!),
    saving.map((s) => s.fileName),
  )
}

/**
 * Waits until no save is running (before the window is destroyed: a write
 * cut off there is lost and can leave its temp file next to the PDF). As
 * waitForSaves: false when the user stopped waiting (the window stays).
 */
export async function savesSettled(): Promise<boolean> {
  while (running.size > 0) {
    if (!(await waitForSaves([...running.keys()], [...running.values()]))) return false
  }
  return true
}

function withAuthor(a: Annotation): Annotation {
  return a.author ? a : { ...a, author: DEFAULT_AUTHOR }
}

function samePath(a: string, b: string): boolean {
  return a.toLowerCase() === b.toLowerCase()
}

/** Failed saves another name or folder helps with, and what is wrong with the file. */
const SAVE_AS_HELPS: Partial<Record<AppErrorCode, string>> = {
  Locked: 'is locked by another program',
  ReadOnly: 'is read-only',
  NotFound: 'was moved or deleted',
}

/** The error toast of a session's last failed save: over once a save works. */
const saveErrors = new WeakMap<DocumentSession, number>()

function clearSaveError(s: DocumentSession): void {
  const id = saveErrors.get(s)
  if (id !== undefined) toasts.dismiss(id)
  saveErrors.delete(s)
}

function showSaveError(s: DocumentSession, e: unknown): void {
  clearSaveError(s)
  const why = isAppError(e) && SAVE_AS_HELPS[e.code]
  if (why) {
    saveErrors.set(s, toasts.show(`Could not save: ${s.fileName} ${why}`, 'error', {
      label: 'Save As…',
      run: () => void saveSessionAs(s),
    }))
    return
  }
  const detail = isAppError(e) ? e.message : e instanceof Error ? e.message : String(e)
  saveErrors.set(s, toasts.show(`Could not save ${s.fileName}: ${detail}`, 'error'))
}

/** A session whose reload failed after a page save: saving it again would corrupt the file. */
function refuseBroken(s: DocumentSession): boolean {
  if (!s.broken) return false
  toasts.show(`${s.fileName} cannot be saved: it no longer matches the file. Close and reopen it.`, 'error')
  return true
}

/**
 * The annotation changes a save of `s` writes into its file: changed
 * annotations (with an author), deletions of annotations no longer present,
 * and the z-orders of reordered pages. Printing writes the same (printFlow).
 *
 * An annotation a page operation only moved is left out while its page
 * entry keeps the file page object that lists it (keptPages): its object
 * stays as it is, appearance stream and all. It moved with its page, so
 * that entry is its own file page's.
 */
export function pendingChanges(s: DocumentSession): {
  upserts: Annotation[]
  deletes: DeletedRef[]
  orders: PageOrder[]
} {
  const { store } = s
  const present = new Set(store.all().map((a) => a.sourceRef).filter((r) => r !== null))
  const kept = keptPages(s.pages)
  const untouched = (a: Annotation) => a.sourceRef !== null && store.onlyMoved(a.id) && kept.has(a.page)
  return {
    upserts: store.changedSince().filter((a) => !untouched(a)).map(withAuthor),
    deletes: store.deletedRefs().filter((d) => !present.has(d.sourceRef)),
    orders: store.pageOrders(),
  }
}

/** Writes `s` to `target`; `chosen`: the user picked it in Save As (it may be the session's own path). */
async function writeSession(s: DocumentSession, target: string, chosen: boolean): Promise<boolean> {
  if (refuseBroken(s)) return false
  const { store, history } = s
  const { upserts, deletes, orders } = pendingChanges(s)
  const before = new Map(store.all().map((a) => [a.id, a]))
  const savedState = history.stateId
  const pages = s.pages
  const planning = s.pagePlan()
  // Sent only when the file or the session has explanations (see explanationsToSave).
  const explanations = s.explanationsToSave()
  const explanationsAtStart = s.explanations
  // Likewise for bookmarks (see bookmarksToSave).
  const bookmarks = s.bookmarksToSave()
  const bookmarksAtStart = s.bookmarks

  let refs: Record<string, string>
  let plan: Awaited<typeof planning> = null
  try {
    plan = planning && (await planning)
    ;({ refs } = await (bookmarks
      ? savePdf(s.path, target, upserts, deletes, plan ?? undefined, orders, explanations, bookmarks)
      : explanations
      ? savePdf(s.path, target, upserts, deletes, plan ?? undefined, orders, explanations)
      : plan || orders.length > 0
        ? savePdf(s.path, target, upserts, deletes, plan ?? undefined, orders)
        : savePdf(s.path, target, upserts, deletes)))
  } catch (e) {
    // The file is gone: Save As still writes the document from what is open.
    if (isAppError(e) && e.code === 'NotFound' && chosen) return saveFromMemory(s, target)
    console.error(`Failed to save ${s.path} to ${target}`, e)
    showSaveError(s, e)
    return false
  }

  clearSaveError(s)
  // Flattened annotations are now page content: pdf.js must draw the saved
  // pages, and the annotations leave the session, so reload as after a page change.
  s.markExplanationsSaved(explanations)
  s.markBookmarksSaved(bookmarks)
  if (plan || upserts.some((a) => a.flattened)) {
    if (!samePath(target, s.path)) s.setPath(target)
    await reloadSaved(s, before, pages, explanationsAtStart, bookmarksAtStart)
    return true
  }

  // Edits made while the file was being written are not in it: keep them
  // pending. Deletions need nothing (the store keeps refs of removed ids).
  const changedDuring = store.all().filter((a) => before.get(a.id) !== a).map((a) => a.id)

  store.markSaved(
    refs,
    deletes.map((d) => d.sourceRef),
    orders,
  )
  // The pdf.js document still holds the old bytes; new refs are not in them,
  // but keep every ref this document has known suppressed.
  s.suppress(Object.values(refs))
  if (!samePath(target, s.path)) s.setPath(target)
  for (const id of changedDuring) store.update(id, store.get(id)!)
  // The file now matches the history position the save started from.
  history.markClean(savedState)
  return true
}

/** `a` without what the reader does not give or a load may change. */
function comparable(a: Annotation): string {
  const rest: Record<string, unknown> = { ...a, sourceRef: null, page: 0, lines: null }
  return JSON.stringify(Object.keys(rest).sort().map((k) => [k, rest[k]]))
}

/**
 * Save As for a session whose file is gone (moved, deleted, its drive
 * unplugged): saves from the bytes it was loaded from, which pdf.js still
 * holds. Those may be older than the file was (saves since then are not in
 * them), so everything that differs from them is written, not only the
 * unsaved changes. Afterwards the session is reloaded from the new file.
 */
async function saveFromMemory(s: DocumentSession, target: string): Promise<boolean> {
  let temp: string | null = null
  try {
    temp = await writeTempCopy(await s.doc.getData())
    const file = await readDocument(temp)
    // One state, taken in one go: edits made from here on are carried over the reload.
    const pages = s.pages
    const planning = s.pagePlan()
    const { explanations, bookmarks } = s
    const all = s.store.all()
    const before = new Map(all.map((a) => [a.id, a]))
    const inFile = new Map(file.annotations.map((a) => [a.id, a]))
    const kept = keptPages(pages)
    const untouched = (a: Annotation) => {
      const old = inFile.get(a.id)
      const entry = pages[a.page]
      const samePage = entry?.kind === 'source' && entry.source === old?.page && kept.has(a.page)
      return old !== undefined && samePage && comparable(old) === comparable(a)
    }
    const refOf = (id: string) => inFile.get(id)?.sourceRef ?? null
    const upserts = all.filter((a) => !untouched(a)).map((a) => withAuthor({ ...a, sourceRef: refOf(a.id) }))
    const deletes = file.annotations.flatMap((a) => (a.sourceRef && !before.has(a.id) ? [{ id: a.id, sourceRef: a.sourceRef }] : []))
    const orders = [...new Set(all.map((a) => a.page))].map((page) => ({
      page,
      annotations: s.store.byPage(page).map((a) => ({ id: a.id, sourceRef: refOf(a.id) })),
    }))
    const known = s.explanationsKnown
    const plan = planning && (await planning)
    await savePdf(
      temp, target, upserts, deletes, plan ?? undefined, orders, known ? explanations : undefined, known ? bookmarks : undefined,
    )
    clearSaveError(s)
    s.setPath(target)
    await reloadSaved(s, before, pages, explanations, bookmarks)
    return true
  } catch (e) {
    console.error(`Failed to save ${s.path} to ${target} from memory`, e)
    showSaveError(s, e)
    return false
  } finally {
    if (temp) void removeBlankPdf(temp).catch(() => {})
  }
}

/**
 * The pages whose annotations are stacked differently than in `before` (all
 * annotations, in z-order), with their order now. Annotations added on top or
 * removed since do not count, nor do flattened ones (gone after the save).
 */
function restackedSince(before: ReadonlyMap<string, Annotation>, s: DocumentSession): Map<number, string[]> {
  const out = new Map<number, string[]>()
  s.pages.forEach((_, page) => {
    const now = s.store.byPage(page).filter((a) => !a.flattened).map((a) => a.id)
    const here = new Set(now)
    const old = [...before.values()].filter((a) => a.page === page && here.has(a.id)).map((a) => a.id)
    const known = new Set(old)
    const expected = [...old, ...now.filter((id) => !known.has(id))]
    if (expected.some((id, i) => id !== now[i])) out.set(page, now)
  })
  return out
}

/**
 * After a save that changed pages: reloads the session from the saved file
 * (fresh history), trying twice. Annotation edits made since the save
 * started (`before`, `pages`: the state it wrote) are carried over as one
 * undoable step; after a page operation in that time they cannot be placed
 * and are dropped (with a warning). If the file cannot be reloaded the
 * session is marked broken: it no longer matches its file and must not save.
 */
async function reloadSaved(
  s: DocumentSession,
  before: Map<string, Annotation>,
  pages: DocumentSession['pages'],
  explanations: PageExplanations,
  bookmarks: PageBookmarks,
): Promise<void> {
  const { store, history } = s
  let loaded: Awaited<ReturnType<DocumentSession['loadSaved']>>
  try {
    loaded = await s.loadSaved().catch((e: unknown) => {
      console.error(`Failed to reload ${s.path}, retrying`, e)
      return s.loadSaved()
    })
  } catch (e) {
    console.error(`Failed to reload ${s.path}`, e)
    s.broken = true
    toasts.show(`${s.fileName} was saved but could not be reloaded. Close and reopen it.`, 'error')
    return
  }
  // Right before switching: everything done while saving and loading counts.
  const changed = store.all().filter((a) => before.get(a.id) !== a)
  const removed = [...before.keys()].filter((id) => !store.get(id))
  const restacked = restackedSince(before, s)
  const pagesChanged = s.pages !== pages
  const liveExplanations = s.explanations
  const liveBookmarks = s.bookmarks
  s.applyReload(loaded)
  // A page operation since the save started is not in the file: the edits
  // made then cannot be placed on the reloaded pages (the page change itself
  // is gone too), so they are dropped, and the user is told.
  if (pagesChanged) {
    toasts.show('Changes made while saving were not kept', 'warning')
    return
  }
  // Explanations edited meanwhile (pages unchanged, so the slots still line up).
  const explanationEdits = new Map(
    liveExplanations.flatMap((e, i) => (e !== explanations[i] && e !== s.explanations[i] ? [[i, e] as const] : [])),
  )
  // Bookmarks toggled meanwhile, the same way.
  const bookmarkEdits = new Map(
    liveBookmarks.flatMap((b, i) => (b !== bookmarks[i] && b !== s.bookmarks[i] ? [[i, b] as const] : [])),
  )
  if (changed.length === 0 && removed.length === 0 && restacked.size === 0 && explanationEdits.size === 0 && bookmarkEdits.size === 0) return
  const parts: Command[] = []
  if (explanationEdits.size) parts.push(setExplanations(s, explanationEdits))
  if (bookmarkEdits.size) parts.push(setBookmarks(s, bookmarkEdits, 'Bookmark page'))
  const gone = removed.flatMap((id) => store.get(id) ?? [])
  if (gone.length) parts.push(deleteAnnotations(gone))
  for (const a of changed) {
    const reloaded = store.get(a.id)
    parts.push(reloaded ? updateAnnotation(reloaded, a) : addAnnotations([a]))
  }
  if (restacked.size) parts.push(restackPages(restacked))
  history.execute(compositeCommand('Edit annotation', parts))
}

/**
 * Commits a pending edit (see DocumentSession.commitPendingEdit), then
 * writes the session's annotation changes as an incremental update of its
 * current file to `targetPath` (default: the current file). On success the
 * session is clean and points at `targetPath`; returns false on error (an
 * error toast is shown and the session stays dirty).
 */
export function saveSession(s: DocumentSession, targetPath?: string): Promise<boolean> {
  if (!targetPath && s.untitled) return saveSessionAs(s)
  // An open text box is part of what the user sees: save it too.
  s.commitPendingEdit()
  const prev = inFlight.get(s)
  const write = () => writeSession(s, targetPath ?? s.path, targetPath !== undefined)
  // Start right away when idle so the written state is the state at the call.
  const run = prev ? prev.then(write, write) : write()
  inFlight.set(s, run)
  running.set(run, s.fileName)
  recovery.saving(s, run)
  run
    .finally(() => {
      running.delete(run)
      if (inFlight.get(s) === run) inFlight.delete(s)
    })
    .catch(() => {})
  return run
}

/**
 * Asks for a target file and saves there; false if cancelled, refused or
 * failed. A typed name whose added ".pdf" names an existing file asks to
 * replace it (the dialog only asked about the name as typed). Refuses (error
 * toast, nothing written) a temporary file and a file open in another tab.
 * The saved file goes first in the recent files, as if it had been opened.
 */
export async function saveSessionAs(s: DocumentSession): Promise<boolean> {
  s.commitPendingEdit()
  if (refuseBroken(s)) return false
  const picked = await saveDialog({
    defaultPath: s.untitled ? `${s.fileName}.pdf` : s.path,
    filters: PDF_FILTER,
  })
  if (!picked) return false
  let target = picked
  if (!target.toLowerCase().endsWith('.pdf')) {
    target += '.pdf'
    if (!(await confirmReplaceAdded(target))) return false
  }
  // An untitled tab's temp file is deleted when that tab closes or the app
  // exits: saving there would lose the save.
  if ([s, ...tabs.sessions].some((x) => x.untitled && samePath(target, x.path))) {
    toasts.show('Could not save: that is a temporary file. Choose another name or folder.', 'error')
    return false
  }
  const other = tabs.findByPath(target)
  if (other && other.id !== s.id) {
    toasts.show('This file is open in another tab — close it first', 'error')
    return false
  }
  const saved = await saveSession(s, target)
  if (saved) settings.addRecentFile(target)
  return saved
}

/**
 * Asks Save / Don't save / Cancel for a dirty session, after a save of it
 * that is still running. True if the session may close (not dirty, saved, or
 * discarded), false on Cancel, a failed save, or when the user stopped
 * waiting for the running save (see waitForSaves).
 */
export async function confirmAndClose(s: DocumentSession): Promise<boolean> {
  s.commitPendingEdit()
  // What a running save writes is not unsaved: ask only about what it leaves.
  if (!(await saveSettled(s))) return false
  // Broken: what was saved is on disk; what is shown can no longer be saved.
  if (!s.dirty || s.broken) return true
  // Show the document the question is about.
  if (tabs.sessions.some((x) => x.id === s.id)) tabs.activeId = s.id
  const choice = await askToSave(s.fileName)
  if (choice === 'cancel') return false
  if (choice === 'discard') return true
  // A save that succeeds may still leave edits made meanwhile unsaved.
  return (await (s.untitled ? saveSessionAs(s) : saveSession(s))) && !s.dirty
}

/**
 * Asks once whether `sessions` may close (quitting, closing several tabs),
 * after their saves that are still running.
 * With one unsaved session this is confirmAndClose; with several, one
 * dialog lists them all: Save all saves each (saveAll), Don't save discards
 * them all, Cancel keeps everything. True if all may close.
 */
export async function confirmCloseAll(sessions: readonly DocumentSession[]): Promise<boolean> {
  for (const s of sessions) s.commitPendingEdit()
  // Saves still running first (see confirmAndClose).
  if (!(await savesOfSettled(sessions))) return false
  // Broken: nothing more can be saved (see confirmAndClose).
  const unsaved = sessions.filter((s) => s.dirty && !s.broken)
  if (unsaved.length === 0) return true
  if (unsaved.length === 1) return confirmAndClose(unsaved[0])
  const choice = await askToSaveAll(unsaved.map((s) => s.fileName))
  if (choice === 'cancel') return false
  if (choice === 'discard') return true
  return saveAll(unsaved)
}

/**
 * Saves every session in `sessions` with unsaved changes, one after another
 * (an untitled one asks where, its tab shown first). A failed or cancelled
 * save leaves that one unsaved (with its error toast) and the others are
 * still saved; the first one left unsaved is then shown. True when none is
 * left unsaved.
 */
export async function saveAll(sessions: readonly DocumentSession[]): Promise<boolean> {
  let left: DocumentSession | null = null
  const show = (s: DocumentSession) => {
    if (tabs.sessions.some((x) => x.id === s.id)) tabs.activeId = s.id
  }
  for (const s of sessions) {
    s.commitPendingEdit()
    if (!s.dirty) continue
    if (s.untitled) show(s)
    // A save that succeeds may still leave edits made meanwhile unsaved.
    const saved = (await (s.untitled ? saveSessionAs(s) : saveSession(s))) && !s.dirty
    if (!saved) left ??= s
  }
  if (left) show(left)
  return left === null
}

/**
 * Save as the user means it (Ctrl+S, the status bar, the tab menu): commits
 * an open edit, then writes only if that left anything unsaved (or for an
 * untitled tab, asks where to save it). True when nothing is left unsaved.
 */
export async function saveChanges(s: DocumentSession): Promise<boolean> {
  s.commitPendingEdit()
  if (s.untitled) return saveSessionAs(s)
  return !s.dirty || (await saveSession(s))
}

/** Registers `file.save` (Ctrl+S), `file.saveAs` (Ctrl+Shift+S) and `file.saveAll` (Ctrl+Alt+S). */
export function registerSaveCommands(
  active: () => DocumentSession | null,
  commands: CommandRegistry = defaultCommands,
  keybindings: KeybindingRegistry = defaultKeybindings,
): () => void {
  const enabled = () => active() !== null
  const disposers = [
    commands.register({
      id: 'file.save',
      title: 'Save',
      enabled,
      run: async () => {
        const s = active()
        if (s) await saveChanges(s)
      },
    }),
    bindShortcut(keybindings, 'file.save'),
    commands.register({
      id: 'file.saveAs',
      title: 'Save As…',
      enabled,
      run: async () => {
        const s = active()
        if (s) await saveSessionAs(s)
      },
    }),
    bindShortcut(keybindings, 'file.saveAs'),
    commands.register({
      id: 'file.saveAll',
      title: 'Save all',
      enabled: () => tabs.sessions.some((s) => s.hasChanges),
      run: async () => {
        await saveAll(tabs.sessions)
      },
    }),
    bindShortcut(keybindings, 'file.saveAll'),
  ]
  return () => disposers.forEach((d) => d())
}
