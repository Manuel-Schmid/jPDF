/**
 * The document's page list as the user sees it (pure helpers). Page
 * operations (duplicate, delete, insert empty page, rotate) edit this list;
 * the file keeps its pages until the next save, which writes the list as a
 * page plan (see pagePlan).
 */
import { normalizeRotation as normRotate } from '../geometry/textLayout'
import type { Rect } from './model'

export type PageEntry =
  | {
      kind: 'source'
      /** 0-based page index in the loaded file. */
      source: number
      /** Extra rotation on top of the file page's /Rotate. */
      rotate: number
    }
  | {
      kind: 'blank'
      /** Unrotated size in points. */
      width: number
      height: number
      /** Absolute rotation. */
      rotate: number
    }
  | ForeignPage

/**
 * A page of another file (pasted from another document, see pageClipboard):
 * page `source` of the page source `file` (a snapshot of that file, see
 * pageSources). Its file page's rotation, size and box are kept here, read
 * when it was pasted, so the page list needs no second document to lay out.
 */
export interface ForeignPage {
  kind: 'foreign'
  /** Id of the page source (see pageSources). */
  file: string
  /** 0-based page index in that file. */
  source: number
  /** Extra rotation on top of the file page's /Rotate. */
  rotate: number
  /** The file page's own /Rotate. */
  fileRotate: number
  /** Size at scale 1 with the file page's /Rotate applied (as pdf.js reports it). */
  width: number
  height: number
  /** The file page's unrotated user-space box (its crop box). */
  box: Rect
}

export interface PageSize {
  width: number
  height: number
}

/** One page of a save plan (same JSON shape as the Rust PageSpec). */
export type PageSpec =
  | { kind: 'source'; index: number; rotate: number }
  | { kind: 'blank'; width: number; height: number; rotate: number }
  | { kind: 'foreign'; file: string; index: number; rotate: number }
  /** A file page as it is, with its own rotation: one pdf.js cannot show (see pagePlan). */
  | { kind: 'kept'; index: number }

/** The file's own page order: one unrotated source entry per page. */
export function identityPages(numPages: number): PageEntry[] {
  return Array.from({ length: numPages }, (_, source) => ({ kind: 'source', source, rotate: 0 }))
}

/** Whether `pages` is the file's own page order, unrotated (nothing to write). */
export function isIdentity(pages: readonly PageEntry[], numPages: number): boolean {
  return (
    pages.length === numPages &&
    pages.every((p, i) => p.kind === 'source' && p.source === i && normRotate(p.rotate) === 0)
  )
}

export function insertEntry(pages: readonly PageEntry[], at: number, entry: PageEntry): PageEntry[] {
  const next = pages.slice()
  next.splice(at, 0, entry)
  return next
}

export function removeEntry(pages: readonly PageEntry[], at: number): PageEntry[] {
  return pages.filter((_, i) => i !== at)
}

/** `pages` with page `i` turned by `delta` degrees (±90). */
export function rotateEntry(pages: readonly PageEntry[], i: number, delta: number): PageEntry[] {
  return pages.map((p, k) => (k === i ? { ...p, rotate: normRotate(p.rotate + delta) } : p))
}

/** New page index of an annotation after a page was inserted at `at`. */
export function remapForInsert(at: number): (page: number) => number {
  return (page) => (page >= at ? page + 1 : page)
}

/** New page index after page `at` was deleted; null for annotations on that page. */
export function remapForDelete(at: number): (page: number) => number | null {
  return (page) => (page === at ? null : page > at ? page - 1 : page)
}

/**
 * For each page, whether it is the first one showing its file page. Saving
 * keeps a file page's object (and its foreign annotations) there only;
 * later copies are new pages without them, and so are pages of another file
 * (false: their file's own annotations are not drawn either).
 */
export function firstOccurrences(pages: readonly PageEntry[]): boolean[] {
  const seen = new Set<number>()
  return pages.map((p) => {
    if (p.kind === 'foreign') return false
    if (p.kind !== 'source') return true
    if (seen.has(p.source)) return false
    seen.add(p.source)
    return true
  })
}

function turned(size: PageSize, rotate: number): PageSize {
  return normRotate(rotate) % 180 === 0 ? size : { width: size.height, height: size.width }
}

/**
 * Display size of every entry at scale 1. `sourceSizes` are the file pages'
 * sizes with their own /Rotate applied (as pdf.js reports them).
 */
export function pageSizesOf(pages: readonly PageEntry[], sourceSizes: readonly PageSize[]): PageSize[] {
  return pages.map((p) => {
    // A foreign page's size already has its file page's /Rotate applied.
    if (p.kind !== 'source') return turned({ width: p.width, height: p.height }, p.rotate)
    const size = sourceSizes[p.source] ?? sourceSizes[0] ?? { width: 612, height: 792 }
    return normRotate(p.rotate) === 0 ? size : turned(size, p.rotate)
  })
}

/**
 * Indices of the entries whose saved page is their file page's own object,
 * with the annotations it lists: the first entry of each file page (the
 * writer saves later ones as copies without annotations, see
 * `Writer::apply_page_plan`).
 */
export function keptPages(pages: readonly PageEntry[]): Set<number> {
  const seen = new Set<number>()
  const kept = new Set<number>()
  pages.forEach((p, i) => {
    if (p.kind !== 'source' || seen.has(p.source)) return
    seen.add(p.source)
    kept.add(i)
  })
  return kept
}

/**
 * The plan the writer builds the saved page tree from; `fileRotations[i]` is
 * file page i's /Rotate (undefined: the page is damaged, it is saved as it
 * is). `unseen` are pages the file has but pdf.js does not show (a damaged
 * page tree): they go last, or saving would drop them.
 */
export function pagePlan(
  pages: readonly PageEntry[],
  fileRotations: readonly (number | undefined)[],
  unseen: readonly number[] = [],
): PageSpec[] {
  return [...pages.map((p): PageSpec => {
    if (p.kind === 'blank') return { kind: 'blank', width: p.width, height: p.height, rotate: normRotate(p.rotate) }
    if (p.kind === 'foreign') {
      return { kind: 'foreign', file: p.file, index: p.source, rotate: normRotate(p.fileRotate + p.rotate) }
    }
    const own = fileRotations[p.source]
    if (own === undefined) return { kind: 'kept', index: p.source }
    return { kind: 'source', index: p.source, rotate: normRotate(own + p.rotate) }
  }), ...unseen.map((index): PageSpec => ({ kind: 'kept', index }))]
}

/**
 * A new page order (old indices, in their new order) with the pages `moved`
 * taken out and put back together, in page order, at `gap`: a gap of the
 * old list (0 before the first page, n after the last). `moved` must be
 * sorted, distinct and in range.
 */
export function moveOrder(n: number, moved: readonly number[], gap: number): number[] {
  const set = new Set(moved)
  const at = moved.filter((i) => i < gap).length
  const rest = Array.from({ length: n }, (_, i) => i).filter((i) => !set.has(i))
  rest.splice(gap - at, 0, ...moved)
  return rest
}

/**
 * A new page order with each of the pages `moved` one place toward `dir`
 * (-1 to the front, 1 to the back), past the next page that is not moved:
 * a run of moved pages moves as one, and one already at that end stays.
 * `moved` must be sorted, distinct and in range.
 */
export function stepOrder(n: number, moved: readonly number[], dir: -1 | 1): number[] {
  const order = Array.from({ length: n }, (_, i) => i)
  const set = new Set(moved)
  const list = dir < 0 ? moved : [...moved].reverse()
  // Taken from the end they move toward, so each page is still at its old
  // index when its turn comes (earlier swaps only touched places before it).
  for (const i of list) {
    const q = i + dir
    if (q < 0 || q >= n || set.has(order[q])) continue
    order[i] = order[q]
    order[q] = i
  }
  return order
}
