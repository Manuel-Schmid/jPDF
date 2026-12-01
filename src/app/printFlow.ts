/**
 * Printing the open document with its annotations (Ctrl+P, #68).
 *
 * The backend builds the document as a save would write it, unsaved changes
 * included, in memory only: the file is never touched. pdf.js draws each page
 * of that copy with the print intent, so annotations print as their
 * appearance streams (as in any other viewer) and those without the print
 * flag are left out. The pages go into a print-only element and the webview's
 * own print dialog opens: WebView2's on Windows (printer, pages, copies, and
 * the system dialog), the native print panel on macOS. No print engine is
 * bundled, and nothing runs until the user prints.
 */
import { invoke } from '@tauri-apps/api/core'
import { AnnotationMode } from 'pdfjs-dist'
import { isAppError, printCopy } from '../core/ipc/api'
import { commands as defaultCommands, type CommandRegistry } from '../core/registry/commands'
import { keybindings as defaultKeybindings, type KeybindingRegistry } from '../core/registry/keybindings'
import { bindShortcut } from '../core/registry/shortcuts'
import type { DocumentSession } from '../core/session/session.svelte'
import { loadPdf } from '../core/viewer/pdfEngine'
import { toasts } from '../ui/toasts.svelte'
import { pendingChanges } from './saveFlow'

/** One page drawn for print: an image URL and the page's size in points (as rotated). */
export interface PrintPage {
  url: string
  width: number
  height: number
}

/** What printing needs from outside; replaced in tests. */
export interface PrintDeps {
  /** The document with `s`'s unsaved changes, as a save would write it. */
  copy(s: DocumentSession): Promise<ArrayBuffer>
  /** Draws every page of a PDF for print. */
  draw(bytes: ArrayBuffer): Promise<PrintPage[]>
  /** Opens the print dialog (the print-only element is in place). */
  print(): Promise<void>
  release(url: string): void
}

/**
 * Print resolution. 200 dpi keeps text crisp on paper while a page stays a
 * few hundred kB; pages beyond MAX_PIXELS (posters, plans) get less.
 */
const PRINT_DPI = 200
const MAX_PIXELS = 16_000_000
const JPEG_QUALITY = 0.92

/** The id of the element that holds the pages while printing. */
export const PRINT_ROOT_ID = 'print-pages'

async function copyOf(s: DocumentSession): Promise<ArrayBuffer> {
  const { upserts, deletes, orders } = pendingChanges(s)
  const plan = await s.pagePlan()
  return printCopy(s.path, upserts, deletes, plan ?? undefined, orders)
}

function toBlob(canvas: HTMLCanvasElement): Promise<Blob> {
  return new Promise((resolve, reject) =>
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('Could not encode a page'))), 'image/jpeg', JPEG_QUALITY),
  )
}

/** The scale (pixels per point) a `width` x `height` pt page is drawn at. */
export function printScale(width: number, height: number): number {
  const scale = PRINT_DPI / 72
  return Math.min(scale, Math.sqrt(MAX_PIXELS / Math.max(1, width * height)))
}

/** Draws the pages one at a time, so only one page's pixels are held at once. */
async function drawPages(bytes: ArrayBuffer): Promise<PrintPage[]> {
  const doc = await loadPdf(bytes)
  const pages: PrintPage[] = []
  try {
    for (let i = 1; i <= doc.numPages; i++) {
      const page = await doc.getPage(i)
      const unit = page.getViewport({ scale: 1 })
      const viewport = page.getViewport({ scale: printScale(unit.width, unit.height) })
      const canvas = document.createElement('canvas')
      canvas.width = Math.max(1, Math.round(viewport.width))
      canvas.height = Math.max(1, Math.round(viewport.height))
      try {
        await page.render({ canvas, viewport, intent: 'print', annotationMode: AnnotationMode.ENABLE }).promise
        const blob = await toBlob(canvas)
        pages.push({ url: URL.createObjectURL(blob), width: unit.width, height: unit.height })
      } finally {
        canvas.width = 0
        canvas.height = 0
        page.cleanup()
      }
    }
  } catch (e) {
    pages.forEach((p) => URL.revokeObjectURL(p.url))
    throw e
  } finally {
    void doc.destroy()
  }
  return pages
}

export const defaultPrintDeps: PrintDeps = {
  copy: copyOf,
  draw: drawPages,
  print: () => invoke<void>('print_window'),
  release: (url) => URL.revokeObjectURL(url),
}

/** Rounds a size in points for CSS (and to tell page sizes apart). */
const pt = (n: number) => `${Math.round(n * 100) / 100}pt`

/**
 * The print-only element for `pages`: one image per sheet, each sheet the
 * page's own size and orientation (a named `@page` per size), the app hidden
 * while printing and the element hidden on screen. Where the printer's paper
 * differs, the image is fitted on the sheet.
 */
export function printRoot(pages: readonly PrintPage[], doc: Document = document): HTMLElement {
  const root = doc.createElement('div')
  root.id = PRINT_ROOT_ID
  root.setAttribute('aria-hidden', 'true')
  const names = new Map<string, string>()
  const nameOf = (p: PrintPage) => {
    const key = `${pt(p.width)} ${pt(p.height)}`
    let name = names.get(key)
    if (!name) names.set(key, (name = `jpdf-sheet-${names.size}`))
    return name
  }
  const images = pages.map((p) => {
    const img = doc.createElement('img')
    img.src = p.url
    img.alt = ''
    img.style.setProperty('page', nameOf(p))
    img.style.width = pt(p.width)
    img.style.height = pt(p.height)
    return img
  })
  const sheets = [...names].map(([size, name]) => `@page ${name} { size: ${size}; margin: 0 }`).join('\n')
  const style = doc.createElement('style')
  style.textContent = `
@media screen { #${PRINT_ROOT_ID} { display: none !important } }
@media print {
  @page { margin: 0 }
  ${sheets}
  html, body { height: auto !important; overflow: visible !important; background: #fff !important }
  body > :not(#${PRINT_ROOT_ID}) { display: none !important }
  #${PRINT_ROOT_ID} img {
    display: block;
    max-width: 100vw;
    max-height: 100vh;
    object-fit: contain;
    break-after: page;
  }
  #${PRINT_ROOT_ID} img:last-of-type { break-after: auto }
}`
  root.append(style, ...images)
  return root
}

/** The pages of the last print, kept until its dialog closes (or the next print). */
let shown: { root: HTMLElement; urls: string[]; release: (url: string) => void } | null = null

/** Removes the pages of the last print and frees their images. */
export function clearPrintPages(): void {
  if (!shown) return
  shown.root.remove()
  const { release } = shown
  shown.urls.forEach((url) => release(url))
  shown = null
}

let busy = false

/**
 * Prints `s` as it is now: unsaved annotations, page changes and an open
 * text box included, as a save would write them. Resolves whether the print
 * dialog was opened (false while another print is being prepared, for a
 * broken session, or on an error, which a toast reports).
 */
export async function printSession(s: DocumentSession, deps: PrintDeps = defaultPrintDeps): Promise<boolean> {
  if (busy) return false
  s.commitPendingEdit()
  if (s.broken) {
    toasts.show(`${s.fileName} cannot be printed: it no longer matches the file. Close and reopen it.`, 'error')
    return false
  }
  busy = true
  clearPrintPages()
  const notice = toasts.show(`Preparing ${s.fileName} for printing…`)
  let pages: PrintPage[] = []
  try {
    pages = await deps.draw(await deps.copy(s))
    const root = printRoot(pages)
    document.body.append(root)
    shown = { root, urls: pages.map((p) => p.url), release: deps.release }
    // Only decoded images make it onto the sheets.
    await Promise.all([...root.querySelectorAll('img')].map((img) => img.decode?.().catch(() => {})))
    window.addEventListener('afterprint', clearPrintPages, { once: true })
    await deps.print()
    return true
  } catch (e) {
    console.error(`Printing ${s.path} failed`, e)
    if (shown) clearPrintPages()
    else pages.forEach((p) => deps.release(p.url))
    toasts.show(isAppError(e) ? `Could not print: ${e.message}` : `Could not print ${s.fileName}`, 'error')
    return false
  } finally {
    toasts.dismiss(notice)
    busy = false
  }
}

/** Registers `file.print` (Ctrl+P), printing the active document. */
export function registerPrintCommands(
  active: () => DocumentSession | null,
  commands: CommandRegistry = defaultCommands,
  keybindings: KeybindingRegistry = defaultKeybindings,
  deps: PrintDeps = defaultPrintDeps,
): () => void {
  const disposers = [
    commands.register({
      id: 'file.print',
      title: 'Print…',
      enabled: () => active() !== null,
      run: async () => {
        const s = active()
        if (s) await printSession(s, deps)
      },
    }),
    bindShortcut(keybindings, 'file.print'),
  ]
  return () => disposers.forEach((d) => d())
}
