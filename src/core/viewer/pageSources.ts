import { pageSourceBytes, snapshotPageSource } from '../ipc/api'
import { loadPdf, type PdfDoc } from './pdfEngine'

/**
 * Page sources: snapshots of files whose pages were copied, so a page pasted
 * into another document (a ForeignPage) shows and saves as it was copied,
 * even after its document was changed, saved or closed. The backend keeps
 * the bytes (it imports the pages on save); a pdf.js document of a source is
 * loaded on first use and shared by every page of it, so a document without
 * pasted pages pays nothing. Both live as long as the app.
 */

/** One snapshot per loaded document: its pages are what the snapshot holds. */
const snapshots = new WeakMap<PdfDoc, Promise<string>>()
const docs = new Map<string, Promise<PdfDoc>>()

/**
 * The page source of `doc`, the loaded file at `path` (read when first
 * asked for; later calls for the same document share it).
 */
export function pageSourceOf(doc: PdfDoc, path: string): Promise<string> {
  let id = snapshots.get(doc)
  if (!id) {
    id = snapshotPageSource(path)
    snapshots.set(doc, id)
    // A failed read may succeed next time.
    id.catch(() => snapshots.delete(doc))
  }
  return id
}

/** The pdf.js document of page source `file`, loaded on first use. */
export function pageSourceDoc(file: string): Promise<PdfDoc> {
  let doc = docs.get(file)
  if (!doc) {
    doc = pageSourceBytes(file).then(loadPdf)
    docs.set(file, doc)
    doc.catch(() => docs.delete(file))
  }
  return doc
}
