import type { PDFPageProxy } from 'pdfjs-dist'
import type { Annotation, Explanation, Rect } from '../core/session/model'
import type { PastedPage } from '../core/session/pageCommands'
import type { ForeignPage, PageEntry } from '../core/session/pages'
import type { DocumentSession } from '../core/session/session.svelte'
import { pageSourceDoc, pageSourceOf } from '../core/viewer/pageSources'
import type { PdfDoc } from '../core/viewer/pdfEngine'

/** What the page clipboard needs of a document. */
export type ClipboardSession = Pick<
  DocumentSession,
  'id' | 'path' | 'doc' | 'pages' | 'store' | 'explanations' | 'broken' | 'commitPendingEdit' | 'pastePages'
>

/** A copied page: what it showed, its annotations and its explanation, as they were when copied. */
interface CopiedPage {
  entry: PageEntry
  annotations: readonly Annotation[]
  explanation: Explanation | null
}

interface PageClip {
  /** The document copied from, and its loaded file then: pages of that file paste as they are only into it. */
  sessionId: string
  doc: PdfDoc
  /** The page source of that file, when one of its pages was copied (read in the background, see pageSources). */
  file: Promise<string> | null
  pages: CopiedPage[]
}

/** The parts of a pdf.js page a foreign page entry is made of. */
type SourcePage = Pick<PDFPageProxy, 'rotate' | 'view' | 'getViewport'>

/**
 * Page `source` of page source `file` as a page of another document, with
 * `rotate` on top of its own /Rotate (see ForeignPage).
 */
export function foreignPage(file: string, source: number, rotate: number, page: SourcePage): ForeignPage {
  const { width, height } = page.getViewport({ scale: 1 })
  const v = page.view
  const box: Rect = v?.length === 4 ? [v[0], v[1], v[2], v[3]] : [0, 0, width, height]
  return { kind: 'foreign', file, source, rotate, fileRotate: page.rotate, width, height, box }
}

/**
 * The app's page clipboard (Copy page / Paste page in the page menu): not
 * the system clipboard, so copying renders and serializes nothing. It keeps
 * the copied pages' entries and references to their annotations and
 * explanations (both are replaced, never changed, by edits), plus a snapshot
 * of the source file for pasting into another document, so a paste gives
 * the pages as they were copied even after the source changed or closed.
 */
class PageClipboard {
  #clip: PageClip | null = $state.raw(null)

  /** Number of pages on the clipboard (0: nothing to paste). */
  get count(): number {
    return this.#clip?.pages.length ?? 0
  }

  /**
   * Copies the pages `indices` (0-based, in page order) of `session`.
   * Throws when a page of the file cannot be copied (the session no longer
   * matches its file).
   */
  copy(session: ClipboardSession, indices: readonly number[]): void {
    session.commitPendingEdit()
    const list = [...new Set(indices)].filter((i) => session.pages[i]).sort((a, b) => a - b)
    if (list.length === 0) return
    const pages = list.map((i) => ({
      entry: session.pages[i],
      annotations: session.store.byPage(i),
      explanation: session.explanations[i] ?? null,
    }))
    const ofFile = pages.some((p) => p.entry.kind === 'source')
    if (ofFile && session.broken) throw new Error('The document no longer matches its file')
    const file = ofFile ? pageSourceOf(session.doc, session.path) : null
    // Keep a failed read from being reported as unhandled; paste reports it.
    file?.catch(() => {})
    this.#clip = { sessionId: session.id, doc: session.doc, file, pages }
  }

  /**
   * Pastes the clipboard's pages into `target` after page `after` (0-based)
   * as one undo step. Into the document they were copied from (its file
   * unchanged) they are copies of its own pages; into another document,
   * pages of the source file become pages of its snapshot (ForeignPage).
   * Nothing happens when the clipboard is empty or page `after` was removed
   * meanwhile.
   */
  async paste(target: ClipboardSession, after: number): Promise<void> {
    const clip = this.#clip
    const anchor = target.pages[after]
    if (!clip || !anchor) return
    const own = clip.sessionId === target.id && clip.doc === target.doc
    const pasted: PastedPage[] = await Promise.all(
      clip.pages.map(async (p) => ({ ...p, entry: own ? p.entry : await portable(clip, p.entry) })),
    )
    // The page list may have changed while the source was loading.
    const at = target.pages.indexOf(anchor)
    if (at < 0) return
    target.pastePages(at, pasted)
  }

  /** Empties the clipboard (tests). */
  clear(): void {
    this.#clip = null
  }
}

/** `entry` as a page any document can show: a page of the source file becomes a page of its snapshot. */
async function portable(clip: PageClip, entry: PageEntry): Promise<PageEntry> {
  if (entry.kind !== 'source' || !clip.file) return entry
  const file = await clip.file
  const page = await (await pageSourceDoc(file)).getPage(entry.source + 1)
  return foreignPage(file, entry.source, entry.rotate, page)
}

export const pageClipboard = new PageClipboard()
