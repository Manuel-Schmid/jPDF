import type { DeletedRef, PageOrder } from '../session/store.svelte'
import { invoke } from '@tauri-apps/api/core'
import type { Annotation, Explanation } from '../session/model'
import type { PageSpec } from '../session/pages'
import type { WindowState } from '../settings/settings.svelte'

export type AppErrorCode =
  | 'NotFound'
  | 'Locked'
  | 'ReadOnly'
  | 'Encrypted'
  | 'InvalidPdf'
  | 'Io'
  | 'AiCli'

export interface AppError {
  code: AppErrorCode
  message: string
}

const CODES: readonly string[] = ['NotFound', 'Locked', 'ReadOnly', 'Encrypted', 'InvalidPdf', 'Io', 'AiCli']

export function isAppError(e: unknown): e is AppError {
  if (typeof e !== 'object' || e === null) return false
  const o = e as Record<string, unknown>
  return typeof o.code === 'string' && CODES.includes(o.code) && typeof o.message === 'string'
}

export function openPdf(path: string): Promise<ArrayBuffer> {
  return invoke<ArrayBuffer>('open_pdf', { path })
}

/** Creates a minimal empty one-page A4 PDF in a temp file and returns its path. */
export function createBlankPdf(): Promise<string> {
  return invoke<string>('create_blank_pdf')
}

/**
 * Removes a temp PDF created by `createBlankPdf`: one this run made, or one a
 * crashed run left (only a `juliepdf-new-*.pdf` in the temp folder).
 */
export function removeBlankPdf(path: string): Promise<void> {
  return invoke<void>('remove_blank_pdf', { path })
}

/**
 * Deletes the temp PDFs of untitled tabs that a crashed run left behind,
 * except those named in `keep` (the paths recovery snapshots refer to) and
 * this run's own. Returns how many were deleted.
 */
export function sweepBlankPdfs(keep: string[]): Promise<number> {
  return invoke<number>('sweep_blank_pdfs', { keep })
}

/**
 * Writes a document's bytes to a temp file and returns its path, to save the
 * document from when its own file is gone. Remove it with removeBlankPdf.
 */
export function writeTempCopy(bytes: Uint8Array): Promise<string> {
  return invoke<string>('write_temp_copy', bytes)
}

/**
 * Keeps a snapshot of the file at `path` in the backend for pasting its
 * pages into other documents (see pageSources); returns its id.
 */
export function snapshotPageSource(path: string): Promise<string> {
  return invoke<string>('snapshot_page_source', { path })
}

/** The bytes of a page source snapshot (see snapshotPageSource). */
export function pageSourceBytes(file: string): Promise<ArrayBuffer> {
  return invoke<ArrayBuffer>('page_source_bytes', { file })
}

/** What the app reads from a file: its managed annotations and one explanation slot per page. */
export interface DocumentData {
  annotations: Annotation[]
  explanations: (Explanation | null)[]
  /** One flag per page: whether it is bookmarked. */
  bookmarks: boolean[]
}

export function readDocument(path: string): Promise<DocumentData> {
  return invoke<DocumentData>('read_document', { path })
}

/**
 * Writes `upserts`/`deletes` as an incremental update of `sourcePath` to
 * `targetPath`; `refs` maps annotation id -> sourceRef. With `pages` the
 * saved document has exactly those pages in that order (annotation `page`
 * indexes the plan); without, the pages stay as they are. `orders` are the
 * z-orders to write into the `/Annots` of reordered pages (page indexes as
 * for annotations). With `explanations` (one slot per saved page) each
 * page's explanation is set or removed to match; without, they stay as they are.
 * `bookmarks` (one flag per saved page) does the same for page bookmarks.
 */
export function savePdf(
  sourcePath: string,
  targetPath: string,
  upserts: Annotation[],
  deletes: DeletedRef[],
  pages?: PageSpec[],
  orders?: PageOrder[],
  explanations?: readonly (Explanation | null)[],
  bookmarks?: readonly boolean[],
): Promise<{ refs: Record<string, string> }> {
  return invoke<{ refs: Record<string, string> }>('save_pdf', {
    sourcePath, targetPath, upserts, deletes, pages: pages ?? null, orders: orders ?? [],
    explanations: explanations ?? null, bookmarks: bookmarks ?? null,
  })
}

/**
 * Merges the PDFs at `paths`, in order, into a new file at `targetPath`
 * (written atomically). Errors name the file that could not be read.
 */
export function mergePdfs(paths: string[], targetPath: string): Promise<void> {
  return invoke<void>('merge_pdfs', { paths, targetPath })
}

/**
 * Writes a copy of `sourcePath` without annotations (links and form fields
 * stay) to `targetPath`. `flattened` (pending flattened annotations) are
 * burned into the pages first; with `pages` the copy has exactly those pages
 * and `flattened` index them, as in `savePdf`. The source is never changed.
 */
export function exportWithoutAnnotations(
  sourcePath: string,
  targetPath: string,
  flattened: Annotation[],
  pages?: PageSpec[],
): Promise<void> {
  return invoke<void>('export_without_annotations', { sourcePath, targetPath, flattened, pages: pages ?? null })
}

/**
 * The bytes a `savePdf` of `sourcePath` with these changes would write, for
 * printing (#68): built in memory, nothing is written and the file stays as
 * it is.
 */
export function printCopy(
  sourcePath: string,
  upserts: Annotation[],
  deletes: DeletedRef[],
  pages?: PageSpec[],
  orders?: PageOrder[],
): Promise<ArrayBuffer> {
  return invoke<ArrayBuffer>('print_copy', {
    sourcePath, upserts, deletes, pages: pages ?? null, orders: orders ?? [],
  })
}

/** Whether a file exists at `path` (true when that cannot be determined). */
export function pathExists(path: string): Promise<boolean> {
  return invoke<boolean>('path_exists', { path })
}

export function getLaunchFiles(): Promise<string[]> {
  return invoke<string[]>('get_launch_files')
}

export function loadSettings(): Promise<unknown | null> {
  return invoke<unknown | null>('load_settings')
}

export function saveSettings(value: unknown): Promise<void> {
  return invoke<void>('save_settings', { value })
}

/** Writes a toolbar code (and a trailing newline) to a `.jpdftoolbar` file (#243). */
export function writeToolbarFile(path: string, code: string): Promise<void> {
  return invoke<void>('write_toolbar_file', { path, code })
}

/** A toolbar file's text; null when it is too big or not text, so it can't hold a code. */
export function readToolbarFile(path: string): Promise<string | null> {
  return invoke<string | null>('read_toolbar_file', { path })
}

/**
 * How the window is left now, to save on close (while fullscreen: as it was
 * before fullscreen). Null when the backend cannot read it.
 */
export function getWindowState(): Promise<WindowState | null> {
  return invoke<WindowState | null>('window_state')
}

/** Size and modification time (ms since the epoch) of a file. */
export interface FileStamp {
  size: number
  modified: number
}

/** A crash recovery snapshot found on disk; `snapshot` is whatever was written. */
export interface RecoveredSnapshot {
  id: string
  snapshot: unknown
}

/** The file's size and modification time; null when it is missing or unreadable. */
export function fileStamp(path: string): Promise<FileStamp | null> {
  return invoke<FileStamp | null>('file_stamp', { path })
}

/**
 * Writes tab `id`'s recovery snapshot (atomically), after writing `images`
 * (key -> base64 PNG) next to it. Images written earlier are kept.
 */
export function writeRecovery(id: string, snapshot: unknown, images: Record<string, string>): Promise<void> {
  return invoke<void>('write_recovery', { id, snapshot, images })
}

export function listRecovery(): Promise<RecoveredSnapshot[]> {
  return invoke<RecoveredSnapshot[]>('list_recovery')
}

/** An image written with `writeRecovery` (base64 PNG); null when missing. */
export function readRecoveryImage(id: string, key: string): Promise<string | null> {
  return invoke<string | null>('read_recovery_image', { id, key })
}

/** Removes tab `id`'s snapshot and images (nothing to remove is fine). */
export function deleteRecovery(id: string): Promise<void> {
  return invoke<void>('delete_recovery', { id })
}

/**
 * Opens a web link (http, https or mailto) in the system's default browser
 * or mail app. Anything else is refused with an `Io` error.
 */
export function openUrl(url: string): Promise<void> {
  return invoke<void>('open_url', { url })
}

/** Shows the file at `path` (a full path) selected in Explorer or Finder; never opens it. */
export function revealFile(path: string): Promise<void> {
  return invoke<void>('reveal_file', { path })
}
