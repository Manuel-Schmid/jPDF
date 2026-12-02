import { listen } from '@tauri-apps/api/event'
import { getCurrentWebview } from '@tauri-apps/api/webview'
import { open as openDialog } from '@tauri-apps/plugin-dialog'
import { getLaunchFiles, isAppError } from '../core/ipc/api'
import { fileNameOf } from '../core/session/session.svelte'
import { toasts } from '../ui/toasts.svelte'
import { openErrorMessage } from './openErrors'

type OpenHandler = (path: string) => Promise<void>

let openHandler: OpenHandler | null = null

interface DropTarget {
  drop: (paths: string[]) => void
  accepts: (paths: readonly string[]) => string[]
  onDrag?: (active: boolean) => void
}

export interface DropTargetOptions {
  /** The dropped paths the target takes (default: the PDFs); the others open as usual. */
  accepts?: (paths: readonly string[]) => string[]
  /** True while files the target takes are dragged over the window, false when that drag ends. */
  onDrag?: (active: boolean) => void
}

/**
 * Targets that take dropped files instead of opening them (the merge page
 * lists PDFs, Settings → Toolbar loads a toolbar file); the newest one is
 * active.
 */
const dropTargets: DropTarget[] = []
/** Whether the drag over the window holds files the active target takes. */
let dragging = false

/**
 * Sends dropped files `target` takes to it until the returned function is
 * called. A newer target takes over; releasing it gives the drops back to
 * the one before.
 */
export function setDropTarget(drop: (paths: string[]) => void, options: DropTargetOptions = {}): () => void {
  const target: DropTarget = { drop, accepts: options.accepts ?? pdfPaths, onDrag: options.onDrag }
  endDrag()
  dropTargets.push(target)
  return () => {
    if (dropTargets.at(-1) === target) endDrag()
    const i = dropTargets.indexOf(target)
    if (i >= 0) dropTargets.splice(i, 1)
  }
}

function endDrag(): void {
  if (dragging) dropTargets.at(-1)?.onDrag?.(false)
  dragging = false
}

function onDragEnter(paths: readonly string[]): void {
  const target = dropTargets.at(-1)
  dragging = !!target && target.accepts(paths).length > 0
  if (dragging) target!.onDrag?.(true)
}

function onDrop(paths: readonly string[]): void {
  endDrag()
  const target = dropTargets.at(-1)
  if (!target) return void openFiles(paths)
  const taken = target.accepts(paths)
  if (taken.length > 0) target.drop(taken)
  const rest = paths.filter((p) => !taken.includes(p))
  if (rest.length > 0) void openFiles(rest)
}

export function pdfPaths(paths: readonly string[]): string[] {
  return paths.filter((p) => p.toLowerCase().endsWith('.pdf'))
}

/** Opens each PDF of `paths` in a tab (a failing file is reported and skipped). */
export async function openFiles(paths: readonly string[]): Promise<void> {
  const open = openHandler
  if (!open) return
  // One failing file must not stop the others.
  for (const p of pdfPaths(paths)) {
    try {
      await open(p)
    } catch (e) {
      console.error(`Failed to open ${p}`, e)
      toasts.show(openErrorMessage(e, p), 'error')
    }
  }
}

/**
 * Opens a file from the start page's recent list. A file that is gone is
 * dropped from the list (`forget`); any other failure is only reported (the
 * file may be locked for a moment).
 */
export async function openRecentFile(path: string, forget: (path: string) => void): Promise<void> {
  const open = openHandler
  if (!open) return
  try {
    await open(path)
  } catch (e) {
    console.error(`Failed to open ${path}`, e)
    if (isAppError(e) && e.code === 'NotFound') {
      forget(path)
      toasts.show(`${fileNameOf(path)} was not found and was removed from recent files`, 'warning')
    } else {
      toasts.show(openErrorMessage(e, path), 'error')
    }
  }
}

export async function pickAndOpen(): Promise<void> {
  const picked = await openDialog({
    multiple: true,
    filters: [{ name: 'PDF', extensions: ['pdf'] }],
  })
  if (!picked) return
  await openFiles(Array.isArray(picked) ? picked : [picked])
}

/**
 * Starts opening dropped files, launch files and files handed over later.
 * The launch files wait for `launchReady` (the first reopened tab at
 * startup), so they open after it and end up active.
 */
export function initFileOpening(open: OpenHandler, launchReady: Promise<unknown> = Promise.resolve()): () => void {
  openHandler = open
  let disposed = false
  const unlisteners: Array<() => void> = []
  const track = (p: Promise<() => void>) =>
    p.then((un) => (disposed ? un() : unlisteners.push(un)))

  track(
    getCurrentWebview().onDragDropEvent((e) => {
      if (e.payload.type === 'enter') onDragEnter(e.payload.paths)
      else if (e.payload.type === 'leave') endDrag()
      else if (e.payload.type === 'drop') onDrop(e.payload.paths)
    }),
  )
  // The launch files only once open-files is listened to: after they are
  // taken, files opened later (a second instance, Finder on macOS) arrive
  // only as that event. Not taken when disposed meanwhile, so they wait
  // for the next init.
  const listening = listen<string[]>('open-files', (e) => void openFiles(e.payload))
  track(listening)
  void listening.then(() => {
    if (!disposed) void Promise.all([getLaunchFiles(), launchReady]).then(([files]) => openFiles(files))
  })

  return () => {
    disposed = true
    unlisteners.forEach((un) => un())
    if (openHandler === open) openHandler = null
  }
}
