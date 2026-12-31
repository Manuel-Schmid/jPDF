import { SvelteSet } from 'svelte/reactivity'
import { openPdf, readDocument, removeBlankPdf, type DocumentData } from '../ipc/api'
import {
  anchorShift, centredScroll, clampPinchPan, clampScale, computeLayout, contentWidth, fitPageScale, fitWidthScale, flipTransform, initialScale,
  pageAt, pageFullyVisible, pageLeft, zoomAround, PAGE_GAP, type Layout,
} from '../viewer/layout'
import { loadPdf, type PdfDoc } from '../viewer/pdfEngine'
import { fieldExtra, fieldStates, type FieldState } from '../viewer/explanationLayout'
import { renderCache } from '../viewer/renderCache'
import { thumbnailCache } from '../viewer/thumbnails'
import { frameSize, layoutLines, normalizeRotation } from '../geometry/textLayout'
import { toasts } from '../../ui/toasts.svelte'
import { History, type Command } from './history.svelte'
import { bookmarkSlots, hasAnyBookmark, setBookmarks, type PageBookmarks } from './bookmarks'
import {
  explanationSlots, hasAnyExplanation, setExplanations, type ExplanationsCommand, type PageExplanations,
} from './explanations'
import type { Annotation, Explanation, Rect } from './model'
import {
  deletePage, deletePages, duplicatePage, duplicatePages, insertBlankPage, movePages, pastePages, rotatePage,
  rotatePages, stepPages, type PastedPage, type PageTurn,
} from './pageCommands'
import { identityPages, isIdentity, pagePlan, pageSizesOf, type PageEntry, type PageSize, type PageSpec } from './pages'
import { AnnotationStore } from './store.svelte'
import { SessionToolState } from './toolState.svelte'
import type { DocumentView } from '../settings/viewMemory'
import { JumpHistory, samePlace, type ViewPlace } from './jumpHistory'

export interface ViewAnchor {
  /** Resolves when the viewport size next changes. */
  resized: Promise<void>
  restore(): void
}

export type { PageSize } from './pages'

/** A document read by DocumentSession.loadSaved, not yet applied. */
export interface ReloadedDocument {
  doc: PdfDoc
  annotations: Annotation[]
  /** The file's explanation slots; null when they could not be read. */
  explanations: (Explanation | null)[] | null
  /** The file's bookmark flags; null when they could not be read. */
  bookmarks: boolean[] | null
}

export function fileNameOf(path: string): string {
  return path.split(/[\\/]/).pop() || path
}

/** A page flip for the Viewer to animate (see DocumentSession.flipAnimation). */
export interface FlipAnimation {
  a: number
  x: number
  y: number
  ms: number
}

/** Animation of a page flip (ms): short, or flipping through slides feels slow. */
export const FLIP_ANIMATION_MS = 150
/** A flip this soon (ms) after the last one is a held key or fast tapping: it jumps instead of animating. */
export const FLIP_REPEAT_MS = 200

const SIZE_CHUNK = 16

/**
 * JuliePDF-managed annotations, page explanations and bookmarks of the
 * file. pdf.js opens some damaged files the reader rejects; those still
 * open, without editable annotations, and their explanations and bookmarks
 * are then unknown (`null`: saving leaves whatever the file has).
 */
async function readManaged(path: string): Promise<{
  annotations: Annotation[]
  explanations: DocumentData['explanations'] | null
  bookmarks: DocumentData['bookmarks'] | null
}> {
  try {
    const read = await readDocument(path)
    return { ...read, bookmarks: read.bookmarks ?? [] }
  } catch (e) {
    console.error(`Failed to read annotations of ${path}`, e)
    return { annotations: [], explanations: null, bookmarks: null }
  }
}

/** Reports annotations `readManaged` could not read. Only for a PDF that did open: one that didn't is reported as such. */
function warnIfUnread(read: { explanations: unknown }): void {
  if (read.explanations === null) toasts.show('Annotations in this file could not be loaded', 'warning')
}

/**
 * The reader returns freetext annotations without `lines`: wraps their text
 * to each box's on-screen width (which depends on the page's /Rotate).
 */
async function withFreeTextLines(doc: PdfDoc, annotations: Annotation[]): Promise<Annotation[]> {
  const pages = [...new Set(annotations.filter((a) => a.kind === 'freetext').map((a) => a.page))]
  if (pages.length === 0) return annotations
  const rotations = new Map<number, number>()
  await Promise.all(
    pages.map(async (p) => {
      const page = await doc.getPage(p + 1).catch(() => null)
      rotations.set(p, page?.rotate ?? 0)
    }),
  )
  return annotations.map((a) =>
    a.kind === 'freetext'
      ? { ...a, lines: layoutLines(a.text, a.fontSize, frameSize(a.rect, rotations.get(a.page) ?? 0).width, a.bold) }
      : a,
  )
}

async function pageSizeOf(doc: PdfDoc, page: number): Promise<PageSize> {
  const { width, height } = (await doc.getPage(page)).getViewport({ scale: 1 })
  return { width, height }
}

function sameSize(a: PageSize, b: PageSize): boolean {
  return a.width === b.width && a.height === b.height
}

export class DocumentSession {
  readonly id: string = crypto.randomUUID()
  /** Where the document is saved; changes on Save As. */
  path: string = $state('')
  fileName: string = $state('')
  /** True for a new empty document backed by a temp file until saved to a user path. */
  untitled = $state(false)
  private tempPath: string | null = null
  #doc: PdfDoc = $state.raw(null as unknown as PdfDoc)
  /** The pdf.js document; replaced when a save that changed pages reloads the file. */
  get doc(): PdfDoc {
    return this.#doc
  }
  /**
   * The pages as shown, in order (page operations edit this list; see
   * pageCommands). Annotation.page indexes this list.
   */
  get pages(): PageEntry[] {
    return this.#pages
  }
  set pages(pages: PageEntry[]) {
    this.#pages = pages
    // A deleted current (last) page: the status bar must not show "3 / 2".
    if (this.currentPage > pages.length) this.currentPage = Math.max(1, pages.length)
  }
  #pages: PageEntry[] = $state.raw([])
  /**
   * Set when the session no longer matches its file (a save changed the
   * pages but reloading the saved file failed): it must not be saved again.
   */
  broken = $state(false)
  /**
   * Sizes of the file's pages at scale 1 (points, with their own /Rotate).
   * Starts as page 1's size for every page; the real sizes are filled in the
   * background (see pageSizesLoaded).
   */
  private sourceSizes: PageSize[] = $state.raw([])
  /** Display size of every page in `pages` at scale 1 (points). */
  readonly pageSizes: PageSize[] = $derived(pageSizesOf(this.pages, this.sourceSizes))
  /** Resolves once every page's real size is known (or the session is disposed). */
  readonly pageSizesLoaded: Promise<void>
  scale = $state(1)
  scrollTop = $state(0)
  scrollLeft = $state(0)
  /** 1-based page number shown in the status bar. */
  currentPage = $state(1)
  /** Size of the viewer's scroll viewport (client area), set by the Viewer. */
  viewportW = $state(0)
  viewportH = $state(0)
  /** False until initView has applied the initial fit-width scale. */
  viewInitialized = false

  /**
   * Explanation of every page in `pages` (null: none); edits are undo steps
   * (setExplanations), page operations move them with their pages.
   */
  explanations: PageExplanations = $state.raw([])
  /** False when the file's explanations could not be read: saving then leaves them as they are. */
  explanationsKnown = true
  /** Pages the backend found in the file as last read; more than pdf.js shows when its page tree is damaged. */
  private filePages = 0
  /** Whether the file as last read or saved has explanations (saving must then write the slots). */
  explanationsInFile = false
  /**
   * Whether each page in `pages` is bookmarked; toggling is an undo step
   * (toggleBookmarks), page operations move the flags with their pages.
   * Unknown together with the explanations (explanationsKnown).
   */
  bookmarks: PageBookmarks = $state.raw([])
  /** Whether the file as last read or saved has bookmarks (saving must then write the flags). */
  bookmarksInFile = false
  #explanationsHidden = $state(false)
  /** Hides every explanation field at once (view state, not saved). */
  get explanationsHidden(): boolean {
    return this.#explanationsHidden
  }
  set explanationsHidden(hidden: boolean) {
    this.keepView(() => (this.#explanationsHidden = hidden))
  }
  /** Explanations whose field is collapsed (view state, not saved; a new or edited explanation opens). */
  readonly collapsedExplanations = new SvelteSet<Explanation>()
  /** Pages a generation found no text on: they show a note instead of a field (until the next generation). */
  noTextPages: ReadonlySet<PageEntry> = $state.raw(new Set())
  /** What is shown under every page (see fieldStates). */
  readonly fieldStates: FieldState[] = $derived(
    fieldStates(this.pages, this.explanations, this.noTextPages, this.collapsedExplanations, this.explanationsHidden),
  )
  /** Height each page's field adds to the layout. */
  readonly fieldExtras: number[] = $derived(this.fieldStates.map(fieldExtra))

  readonly layout: Layout = $derived.by(() => computeLayout(this.pageSizes, this.scale, this.fieldExtras))
  /** The streamed generation step new explanations are added to (one undo step per run), while it is the latest step. */
  private generated: { cmd: ExplanationsCommand; stateId: number } | null = null

  /** Set by goToPage so the echoing scroll event keeps the requested page. */
  private pinnedTop: number | null = null
  /**
   * The last flipPage: the page it fitted, the layout and scroll position it
   * left and when. While the view is still there the next flip continues from
   * that page: a short centred page need not be the one currentPage reports.
   */
  private flipped: { page: number; layout: Layout; top: number; at: number } | null = null
  /**
   * The animation of the flip just made, for the Viewer to play once and
   * clear: the pages' start transform (see flipTransform) eased to none over
   * `ms`. null: the flip jumps.
   */
  flipAnimation: FlipAnimation | null = $state.raw(null)
  /** Back / forward through jumps (see jump, goBack); per tab, never saved. */
  readonly jumps = new JumpHistory()
  private disposed = false
  private viewportWaiters: (() => void)[] = []
  readonly store = new AnnotationStore()
  readonly history = new History(this.store)
  /** Selection and live tool preview; created here, never lazily (see SessionToolState). */
  readonly toolState = new SessionToolState()

  get dirty(): boolean {
    return this.history.isDirty
  }

  /**
   * Finishes an in-progress edit (an open text box), set by the tool that owns
   * it. Save and close call commitPendingEdit first so the edit is included.
   */
  pendingEdit: (() => void) | null = $state.raw(null)

  /** Whether Save has something to write: unsaved changes or an open edit (shown, so saved too). */
  get hasChanges(): boolean {
    return this.dirty || this.pendingEdit !== null
  }

  commitPendingEdit(): void {
    const commit = this.pendingEdit
    this.pendingEdit = null
    commit?.()
  }

  private constructor(
    path: string,
    doc: PdfDoc,
    first: PageSize,
    annotations: Annotation[],
    explanations: (Explanation | null)[] | null = [],
    bookmarks: boolean[] | null = [],
    untitled?: { title: string },
  ) {
    if (untitled) {
      this.untitled = true
      this.tempPath = path
      this.path = path
      this.fileName = untitled.title
    } else {
      this.setPath(path)
    }
    this.#doc = doc
    // Before the first render: pdf.js must not draw what the overlay draws.
    this.suppress(annotations.flatMap((a) => (a.sourceRef ? [a.sourceRef] : [])))
    this.store.load(annotations)
    this.sourceSizes = Array.from({ length: doc.numPages }, () => first)
    this.pages = identityPages(doc.numPages)
    this.loadExplanations(explanations, doc.numPages)
    this.loadBookmarks(bookmarks, doc.numPages)
    this.pageSizesLoaded = this.loadRemainingSizes().catch((e: unknown) => {
      if (!this.disposed) console.error(`Failed to read page sizes of ${path}`, e)
    })
  }

  /**
   * Opens a PDF with its JuliePDF-managed annotations. Resolves as soon as
   * page 1's size is known (fast first page).
   */
  static async open(path: string, options?: { untitled?: boolean; title?: string }): Promise<DocumentSession> {
    const [bytes, read] = await Promise.all([openPdf(path), readManaged(path)])
    const doc = await loadPdf(bytes)
    warnIfUnread(read)
    try {
      const annotations = await withFreeTextLines(doc, read.annotations)
      const untitled = options?.untitled ? { title: options.title ?? 'Untitled' } : undefined
      return new DocumentSession(path, doc, await pageSizeOf(doc, 1), annotations, read.explanations, read.bookmarks, untitled)
    } catch (e) {
      await doc.destroy()
      throw e
    }
  }

  /** Takes the file's explanation slots (null: unreadable) as the session's, with no undo step. */
  private loadExplanations(read: (Explanation | null)[] | null, numPages: number): void {
    this.explanationsKnown = read !== null
    this.filePages = read?.length ?? 0
    this.explanations = explanationSlots(read ?? [], numPages)
    this.explanationsInFile = hasAnyExplanation(this.explanations)
    this.noTextPages = new Set()
    this.generated = null
  }

  /**
   * The explanation slots a save should write, or undefined to leave the
   * file's as they are: when they are unknown, or neither the file nor the
   * session has any (so documents without explanations save as before).
   */
  explanationsToSave(): PageExplanations | undefined {
    if (!this.explanationsKnown) return undefined
    if (!this.explanationsInFile && !hasAnyExplanation(this.explanations)) return undefined
    return this.explanations
  }

  /** Records that a save wrote `written` (see explanationsToSave). */
  markExplanationsSaved(written: PageExplanations | undefined): void {
    if (written) this.explanationsInFile = hasAnyExplanation(written)
  }

  /** Takes the file's bookmark flags (null: unreadable) as the session's, with no undo step. */
  private loadBookmarks(read: boolean[] | null, numPages: number): void {
    this.bookmarks = bookmarkSlots(read ?? [], numPages)
    this.bookmarksInFile = hasAnyBookmark(this.bookmarks)
  }

  /**
   * The bookmark flags a save should write, or undefined to leave the
   * file's as they are: when they are unknown, or neither the file nor the
   * session has any (so documents without bookmarks save as before).
   */
  bookmarksToSave(): PageBookmarks | undefined {
    if (!this.explanationsKnown) return undefined
    if (!this.bookmarksInFile && !hasAnyBookmark(this.bookmarks)) return undefined
    return this.bookmarks
  }

  /** Records that a save wrote `written` (see bookmarksToSave). */
  markBookmarksSaved(written: PageBookmarks | undefined): void {
    if (written) this.bookmarksInFile = hasAnyBookmark(written)
  }

  isBookmarked(i: number): boolean {
    return this.bookmarks[i] === true
  }

  /**
   * Bookmarks the pages `indices`, or removes their bookmarks when all of
   * them are bookmarked already: one undo step.
   */
  toggleBookmarks(indices: Iterable<number>): void {
    const list = [...new Set(indices)].filter((i) => Number.isInteger(i) && i >= 0 && i < this.pages.length)
    if (list.length === 0) return
    const on = !list.every((i) => this.isBookmarked(i))
    const changes = new Map(list.filter((i) => this.isBookmarked(i) !== on).map((i) => [i, on] as const))
    const many = list.length > 1
    const label = on ? (many ? 'Bookmark pages' : 'Bookmark page') : many ? 'Remove bookmarks' : 'Remove bookmark'
    this.history.execute(setBookmarks(this, changes, label))
  }

  /** Sets explanations as one undo step. */
  setExplanations(changes: ReadonlyMap<number, Explanation | null>, label?: string): void {
    const valid = new Map([...changes].filter(([i]) => i >= 0 && i < this.pages.length))
    if (valid.size === 0) return
    this.history.execute(setExplanations(this, valid, label))
  }

  /** Replaces page `i`'s explanation text (a hand edit); no step when unchanged. */
  editExplanation(i: number, text: string): void {
    const old = this.explanations[i]
    if (!old || old.text === text) return
    this.setExplanations(new Map([[i, { ...old, text, createdAt: new Date().toISOString() }]]))
  }

  hasExplanation(i: number): boolean {
    return !!this.explanations[i]
  }

  /** Gives page `i` an empty explanation to write by hand (shown open). */
  addExplanation(i: number): void {
    if (this.explanations[i] || !this.pages[i]) return
    this.explanationsHidden = false
    this.setExplanations(new Map([[i, { text: '', model: null, createdAt: new Date().toISOString() }]]), 'Add explanation')
  }

  removeExplanation(i: number): void {
    if (!this.explanations[i]) return
    this.setExplanations(new Map([[i, null]]), 'Remove explanation')
  }

  /**
   * Sets a generated explanation: the explanations of one generation run
   * are one undo step, extended as they stream in while nothing else was
   * done in between (otherwise a new step starts).
   */
  addGenerated(i: number, explanation: Explanation): void {
    if (!this.pages[i]) return
    const g = this.generated
    if (g && g.stateId === this.history.stateId) {
      g.cmd.extend(i, explanation)
      return
    }
    const cmd = setExplanations(this, new Map([[i, explanation]]), 'Generate explanations')
    this.history.execute(cmd)
    this.generated = { cmd, stateId: this.history.stateId }
  }

  /** Ends the current generation's undo step: the next generated explanation starts a new one. */
  endGenerated(): void {
    this.generated = null
  }

  /** Collapses or opens page `i`'s explanation field. */
  toggleExplanation(i: number): void {
    const e = this.explanations[i]
    if (!e) return
    this.keepView(() => {
      if (this.collapsedExplanations.has(e)) this.collapsedExplanations.delete(e)
      else this.collapsedExplanations.add(e)
    })
  }

  /** Shows the "no text on this page" note under these pages (replacing earlier notes). */
  setNoTextPages(entries: Iterable<PageEntry>): void {
    this.keepView(() => (this.noTextPages = new Set(entries)))
  }

  /** Sets the explanation slots for an explanation edit, undo or redo (see ExplanationHost). */
  replaceExplanations(next: PageExplanations): void {
    this.keepView(() => (this.explanations = next))
  }

  /**
   * Runs `change` (which only adds, removes or resizes explanation fields) and
   * scrolls by however far it moved the page at the top of the view, so a
   * field appearing above the page being read (e.g. while explanations
   * stream in) doesn't push that page away. Fields below it need nothing.
   */
  private keepView(change: () => void): void {
    const before = this.layout
    change()
    const delta = anchorShift(before, this.layout, this.scrollTop)
    if (delta === 0) return
    this.scrollTop = Math.max(0, this.scrollTop + delta)
    if (this.pinnedTop !== null) this.pinnedTop += delta
  }

  setPath(path: string): void {
    const oldTemp = this.tempPath
    if (oldTemp && oldTemp.toLowerCase() !== path.toLowerCase()) {
      this.tempPath = null
      void removeBlankPdf(oldTemp).catch(() => {})
    }
    this.untitled = false
    this.path = path
    this.fileName = fileNameOf(path)
  }

  /**
   * Hides annotations with these sourceRefs from pdf.js rendering. Refs stay
   * suppressed for the life of the pdf.js document (it keeps the bytes it was
   * opened with, so annotations deleted since loading must stay hidden too).
   */
  suppress(refs: Iterable<string>): void {
    this.doc.suppressAnnotations(refs)
  }

  /**
   * Reads the real page sizes from 1-based page `from` on. A page that cannot
   * be read (a damaged file) keeps the size assumed for it.
   */
  private async loadRemainingSizes(from = 2): Promise<void> {
    // Let the first page's render request reach the worker before ours.
    await new Promise((r) => setTimeout(r, 0))
    const doc = this.doc
    const n = doc.numPages
    for (let start = from; start <= n && !this.disposed; start += SIZE_CHUNK) {
      const end = Math.min(n, start + SIZE_CHUNK - 1)
      const chunk = await Promise.all(
        Array.from({ length: end - start + 1 }, (_, k) => pageSizeOf(doc, start + k).catch(() => null)),
      )
      // Reloaded meanwhile (see applyReload): these are the old file's sizes.
      if (this.disposed || this.doc !== doc) return
      const old = this.sourceSizes
      if (chunk.every((s, k) => !s || sameSize(s, old[start - 1 + k]))) continue
      const next = old.slice()
      chunk.forEach((s, k) => s && (next[start - 1 + k] = s))
      this.applySourceSizes(next)
    }
  }

  /** Replaces the file page sizes, keeping the current page's position in the viewport. */
  private applySourceSizes(sizes: PageSize[]): void {
    const p = Math.min(this.currentPage, this.pages.length) - 1
    const oldTop = this.layout.tops[p]
    const oldContentW = contentWidth(this.layout, this.viewportW)
    this.sourceSizes = sizes
    // Pages are centred in the content, so a wider page arriving shifts every
    // page right by half the growth; follow it so the view doesn't drift.
    const dw = contentWidth(this.layout, this.viewportW) - oldContentW
    if (dw !== 0) this.scrollLeft = Math.max(0, this.scrollLeft + dw / 2)
    if (oldTop === undefined) return
    const delta = this.layout.tops[p] - oldTop
    if (delta === 0) return
    this.scrollTop += delta
    if (this.pinnedTop !== null) this.pinnedTop += delta
  }

  setViewport(width: number, height: number): void {
    const changed = width !== this.viewportW || height !== this.viewportH
    this.viewportW = width
    this.viewportH = height
    if (changed) this.viewportWaiters.splice(0).forEach((r) => r())
  }

  /**
   * Scrolls by a delta (pan gestures). The Viewer applies the new position to
   * its scroll container and echoes the clamped result back through setScroll.
   */
  scrollBy(dx: number, dy: number): void {
    this.scrollTop = Math.max(0, this.scrollTop + dy)
    this.scrollLeft = Math.max(0, this.scrollLeft + dx)
  }

  /** Records the viewer's scroll position (from scroll events). */
  setScroll(top: number, left: number): void {
    this.scrollTop = top
    this.scrollLeft = left
    if (this.pinnedTop !== null && Math.abs(top - this.pinnedTop) < 1) return
    this.pinnedTop = null
    this.currentPage = pageAt(this.layout, top + this.viewportH / 3) + 1
  }

  /**
   * Zooms to `scale` (clamped) keeping the content point under `anchor`
   * (viewport coordinates, default: viewport centre) fixed on screen, or
   * moving it to `toAnchor` (a touchscreen pinch that also panned).
   */
  zoomTo(scale: number, anchor?: { x: number; y: number }, toAnchor?: { x: number; y: number }): void {
    const s1 = clampScale(scale)
    const a = anchor ?? { x: this.viewportW / 2, y: this.viewportH / 2 }
    const to = toAnchor ?? a
    if (s1 === this.scale && to.x === a.x && to.y === a.y) return
    const l1 = s1 === this.scale ? this.layout : computeLayout(this.pageSizes, s1, this.fieldExtras)
    const pos = zoomAround(
      this.layout, l1, this.scale, s1, a,
      { top: this.scrollTop, left: this.scrollLeft }, this.viewportW, to,
    )
    this.scale = s1
    this.setScroll(pos.top, pos.left)
  }

  /**
   * A touchscreen pinch's pan, clamped so that zooming to `scale` with it
   * stays inside the scrollable range (see clampPinchPan).
   */
  clampPinchPan(scale: number, anchor: { x: number; y: number }, pan: { x: number; y: number }): { x: number; y: number } {
    const s1 = clampScale(scale)
    const l1 = s1 === this.scale ? this.layout : computeLayout(this.pageSizes, s1, this.fieldExtras)
    return clampPinchPan(
      this.layout, l1, this.scale, s1, anchor,
      { top: this.scrollTop, left: this.scrollLeft }, this.viewportW, this.viewportH, pan,
    )
  }

  fitWidth(): void {
    const maxW = Math.max(...this.pageSizes.map((p) => p.width))
    this.zoomTo(fitWidthScale(maxW, this.viewportW))
  }

  /**
   * Zooms so the current page and its explanation field fit whole, and
   * centres them (the zoom of a page flip, see fitPageScale, without moving
   * on and without the animation).
   */
  fitPage(): void {
    const n = this.pageSizes.length
    if (n === 0 || this.viewportW <= 0 || this.viewportH <= 0) return
    const p = Math.min(Math.max(this.currentPage, 1), n) - 1
    const scale = fitPageScale(this.pageSizes[p], this.fieldExtras[p] ?? 0, this.viewportW, this.viewportH)
    const l = scale === this.scale ? this.layout : computeLayout(this.pageSizes, scale, this.fieldExtras)
    const pos = centredScroll(l, p, this.viewportW, this.viewportH)
    this.scale = scale
    this.scrollTop = pos.top
    this.scrollLeft = pos.left
    // Pinned: a short page centred low must not count as the one above.
    this.currentPage = p + 1
    this.pinnedTop = pos.top
  }

  /**
   * First display: the first page fitted (see initialScale), scrolled to the
   * top and centred horizontally. Later calls do nothing.
   */
  initView(): void {
    if (this.viewInitialized) return
    this.viewInitialized = true
    const first = this.pageSizes[0]
    if (!first) return
    const restore = this.initialView
    this.initialView = null
    if (restore && restore.page <= this.pageSizes.length) {
      this.zoomTo(restore.scale)
      const p = restore.page - 1
      const l = this.layout
      const top = l.tops[p] + restore.offset * this.pageSizes[p].height * this.scale
      const left = pageLeft(l, p, this.viewportW) - (this.viewportW - l.widths[p]) / 2
      this.setScroll(Math.max(0, Math.min(top, l.totalHeight - this.viewportH)), Math.max(0, left))
      return
    }
    this.zoomTo(initialScale(first, this.viewportW, this.viewportH))
    const l = this.layout
    const left = pageLeft(l, 0, this.viewportW) - (this.viewportW - l.widths[0]) / 2
    this.setScroll(0, Math.max(0, left))
  }

  /**
   * Where initView opens the document instead of the first page (a view
   * remembered from the last time the file was closed); ignored when the
   * document no longer has that page.
   */
  initialView: DocumentView | null = null

  /** The current page, position in it and zoom; null before initView (nothing shown yet). */
  currentView(): DocumentView | null {
    if (!this.viewInitialized || this.pageSizes.length === 0) return null
    const p = Math.min(this.currentPage, this.pageSizes.length) - 1
    const height = this.pageSizes[p].height * this.scale
    return { page: p + 1, offset: (this.scrollTop - this.layout.tops[p]) / height, scale: this.scale }
  }

  /**
   * Remembers the current page and how far into it the viewport is (as a
   * fraction of the page height, so it survives a zoom change). `resized`
   * resolves when the viewport size next changes; `restore` puts the position
   * back, unless the user scrolled in the meantime.
   */
  anchorView(): ViewAnchor {
    const p = Math.max(0, this.currentPage - 1)
    const height = (this.pageSizes[p]?.height ?? 1) * this.scale
    const fraction = (this.scrollTop - (this.layout.tops[p] ?? 0)) / height
    const top0 = this.scrollTop
    const scale0 = this.scale
    const left = this.scrollLeft
    const resized = new Promise<void>((resolve) => this.viewportWaiters.push(resolve))
    const restore = () => {
      if (this.disposed) return
      // A resize may clamp the scroll position; anything else is the user moving.
      const clamped = Math.min(top0, Math.max(0, this.layout.totalHeight - this.viewportH))
      if (this.scale === scale0 && Math.abs(this.scrollTop - clamped) >= 1) return
      const h = (this.pageSizes[p]?.height ?? 1) * this.scale
      this.setScroll(Math.max(0, (this.layout.tops[p] ?? 0) + fraction * h), left)
    }
    return { resized, restore }
  }

  /**
   * Flips to the next (`dir` 1) or previous (-1) page like a slide: zooms so
   * it and its explanation field fit whole and centres them (see
   * fitPageScale). When the current page is not fully visible yet, the first
   * flip fits it instead of moving on. Nothing happens past the first or last
   * page. Not a jump: the history (see jump) keeps no flips. The new zoom and
   * scroll position apply at once, so only the target
   * page is rendered, at its final zoom; flipAnimation lets the Viewer ease
   * the view there (FLIP_ANIMATION_MS), unless the flip follows the last one
   * within FLIP_REPEAT_MS (a held key): it then jumps. `now` is for tests.
   */
  flipPage(dir: 1 | -1, now: number = Date.now()): void {
    const n = this.pageSizes.length
    if (n === 0 || this.viewportW <= 0 || this.viewportH <= 0) return
    const f = this.flipped
    const recent = f !== null && now - f.at < FLIP_REPEAT_MS
    const stayed = f !== null && f.page < n && f.layout === this.layout && Math.abs(this.scrollTop - f.top) < 1
    const current = stayed ? f.page : Math.min(this.currentPage, n) - 1
    const before = this.layout
    const from = { top: this.scrollTop, left: this.scrollLeft }
    const fitted = stayed || pageFullyVisible(before, current, from, this.viewportW, this.viewportH)
    const target = fitted ? current + dir : current
    if (target < 0 || target >= n) return
    const scale = fitPageScale(this.pageSizes[target], this.fieldExtras[target] ?? 0, this.viewportW, this.viewportH)
    const l = scale === this.scale ? before : computeLayout(this.pageSizes, scale, this.fieldExtras)
    const pos = centredScroll(l, target, this.viewportW, this.viewportH)
    this.scale = scale
    this.scrollTop = pos.top
    this.scrollLeft = pos.left
    this.currentPage = target + 1
    this.pinnedTop = pos.top
    this.flipped = { page: target, layout: this.layout, top: pos.top, at: now }
    const t = flipTransform(before, from, this.layout, pos, target, this.viewportW)
    const moves = Math.abs(t.a - 1) > 1e-6 || Math.abs(t.x) >= 1 || Math.abs(t.y) >= 1
    this.flipAnimation = moves && !recent ? { ...t, ms: FLIP_ANIMATION_MS } : null
  }

  /**
   * Scrolls so 1-based page `page` (clamped to the document) is at the top,
   * or, with `offset`, the point `offset` px (at the current scale) below
   * the page's top edge (a link destination).
   */
  goToPage(page: number, offset = 0): void {
    this.jump(() => this.scrollToPage(page, offset))
  }

  /** goToPage without recording a jump: the status bar's previous / next page buttons, a page flip like the arrows. */
  scrollToPage(page: number, offset = 0): void {
    const n = this.pageSizes.length
    if (n === 0) return
    const p = Math.min(n, Math.max(1, Math.round(page)))
    const l = this.layout
    const maxTop = Math.max(0, l.totalHeight - this.viewportH)
    const top = Math.min(maxTop, Math.max(0, l.tops[p - 1] + Math.max(0, offset) - PAGE_GAP))
    this.scrollTop = top
    this.currentPage = p
    this.pinnedTop = top
  }

  /** Where the view is now, for the jump history; null before initView. */
  private place(): ViewPlace | null {
    const view = this.currentView()
    return view && { ...view, left: this.scrollLeft }
  }

  /**
   * Runs `move` (a jump: a link, a contents entry, a bookmark, a search hit,
   * the page field, a thumbnail) and records the place it left in the jump history, unless it stayed
   * where it was. Ordinary scrolling, zooming and page flips are not jumps.
   */
  jump(move: () => void): void {
    const from = this.place()
    move()
    const to = this.place()
    if (from && to && !samePlace(from, to)) this.jumps.record(from)
  }

  /** Back to where the last jump left from (Alt+←, the mouse's back button); false if there is nowhere to go. */
  goBack(): boolean {
    const here = this.place()
    const to = here && this.jumps.back(here)
    if (!to) return false
    this.showPlace(to)
    return true
  }

  /** Forward again to the place Back left; false if there is nowhere to go. */
  goForward(): boolean {
    const here = this.place()
    const to = here && this.jumps.forward(here)
    if (!to) return false
    this.showPlace(to)
    return true
  }

  /** Puts the view at `place` (its zoom too), clamped to the document as it is now. */
  private showPlace(place: ViewPlace): void {
    const n = this.pageSizes.length
    if (n === 0) return
    this.scale = clampScale(place.scale)
    const p = Math.min(Math.max(1, place.page), n) - 1
    const l = this.layout
    const maxTop = Math.max(0, l.totalHeight - this.viewportH)
    const top = Math.min(maxTop, Math.max(0, l.tops[p] + place.offset * this.pageSizes[p].height * this.scale))
    this.scrollTop = top
    this.scrollLeft = Math.max(0, place.left)
    this.currentPage = p + 1
    this.pinnedTop = top
    this.flipped = null
    this.flipAnimation = null
  }

  /** /Rotate of 0-based page `i` of the shown list (its file rotation plus any page rotation). */
  async pageRotation(i: number): Promise<number> {
    const entry = this.pages[i]
    if (!entry) return 0
    return (await this.fileRotation(entry)) + entry.rotate
  }

  /** The file page's own /Rotate of a source or foreign entry; 0 for an empty page. */
  private async fileRotation(entry: PageEntry): Promise<number> {
    if (entry.kind === 'foreign') return entry.fileRotate
    return entry.kind === 'source' ? (await this.doc.getPage(entry.source + 1)).rotate : 0
  }

  canDeletePage(): boolean {
    return this.pages.length > 1
  }

  /** Page operations (one undo step each); `i` is a 0-based index into `pages`. */
  duplicatePage(i: number): void {
    if (!this.pages[i]) return
    this.commitPendingEdit()
    this.history.execute(duplicatePage(this, i))
  }

  deletePage(i: number): void {
    if (!this.pages[i]) return
    this.commitPendingEdit()
    const cmd = deletePage(this, i)
    if (cmd) this.history.execute(cmd)
  }

  /** Inserts an empty page after page `i`, with its size and rotation. */
  async insertBlankPage(i: number): Promise<void> {
    const entry = this.pages[i]
    if (!entry) return
    this.commitPendingEdit()
    let blank: { width: number; height: number; rotate: number }
    if (entry.kind === 'blank') {
      blank = { width: entry.width, height: entry.height, rotate: entry.rotate }
    } else if (entry.kind === 'foreign') {
      const [x1, y1, x2, y2] = entry.box
      blank = { width: x2 - x1, height: y2 - y1, rotate: normalizeRotation(entry.fileRotate + entry.rotate) }
    } else {
      const page = await this.doc.getPage(entry.source + 1)
      const { width, height } = page.getViewport({ scale: 1, rotation: 0 })
      blank = { width, height, rotate: normalizeRotation(page.rotate + entry.rotate) }
    }
    // The list may have changed while waiting: only insert after the same page.
    if (this.pages[i] !== entry) return
    this.history.execute(insertBlankPage(this, i, blank))
  }

  /** Turns page `i` by ±90 degrees. */
  async rotatePage(i: number, delta: 90 | -90): Promise<void> {
    const entry = this.pages[i]
    if (!entry) return
    this.commitPendingEdit()
    const fileRotation = await this.fileRotation(entry)
    const box = await this.userBox(entry)
    if (this.pages[i] !== entry) return
    this.history.execute(rotatePage(this, i, delta, fileRotation, box))
  }

  /**
   * Several pages at once (the document builder), one undo step each;
   * `indices` are 0-based. Duplicates go right after the last of the pages,
   * in page order; returns the indices of the copies.
   */
  duplicatePages(indices: readonly number[]): number[] {
    this.commitPendingEdit()
    const cmd = duplicatePages(this, indices)
    if (!cmd) return []
    const n = new Set(indices.filter((i) => this.pages[i])).size
    const last = Math.max(...indices.filter((i) => this.pages[i]))
    this.history.execute(cmd)
    return Array.from({ length: n }, (_, k) => last + 1 + k)
  }

  /** Inserts pages from the page clipboard after page `after` (see pastePages). */
  pastePages(after: number, pasted: readonly PastedPage[]): void {
    this.commitPendingEdit()
    const cmd = pastePages(this, after, pasted)
    if (cmd) this.history.execute(cmd)
  }

  /** Deletes the pages; false when nothing was deleted (it would leave no page). */
  deletePages(indices: readonly number[]): boolean {
    this.commitPendingEdit()
    const cmd = deletePages(this, indices)
    if (!cmd) return false
    this.history.execute(cmd)
    return true
  }

  /**
   * Moves the pages together, in page order, to `gap` (0 before the first
   * page, the page count after the last); returns their new indices (the
   * old ones when nothing moved).
   */
  movePages(indices: readonly number[], gap: number): number[] {
    this.commitPendingEdit()
    return this.reorder(indices, movePages(this, indices, gap))
  }

  /** Moves each of the pages one place toward `dir` (see stepPages); returns their new indices. */
  stepPages(indices: readonly number[], dir: -1 | 1): number[] {
    this.commitPendingEdit()
    return this.reorder(indices, stepPages(this, indices, dir))
  }

  /** Runs a reorder command; the new indices of the pages `indices` (entries keep their objects). */
  private reorder(indices: readonly number[], cmd: Command | null): number[] {
    const before = this.pages
    const list = [...new Set(indices)].filter((i) => before[i]).sort((a, b) => a - b)
    if (!cmd) return list
    this.history.execute(cmd)
    return list.map((i) => this.pages.indexOf(before[i]))
  }

  /** Turns the pages by ±90 degrees. */
  async rotatePages(indices: readonly number[], delta: 90 | -90): Promise<void> {
    this.commitPendingEdit()
    const pages = this.pages
    const list = [...new Set(indices)].filter((i) => pages[i])
    const turns: PageTurn[] = await Promise.all(
      list.map(async (i) => ({
        i,
        fileRotation: await this.fileRotation(pages[i]),
        pageBox: await this.userBox(pages[i]),
      })),
    )
    // The list changed while waiting (undo, another operation): do nothing.
    if (this.pages !== pages) return
    const cmd = rotatePages(this, turns, delta)
    if (cmd) this.history.execute(cmd)
  }

  /** The unrotated user-space box of 0-based shown page `i` (see userBox); null past the end. */
  async pageBox(i: number): Promise<Rect | null> {
    const entry = this.pages[i]
    return entry ? this.userBox(entry) : null
  }

  /** The unrotated user-space box of an entry's page (its crop box; [0 0 w h] for an empty page). */
  private async userBox(entry: PageEntry): Promise<Rect> {
    if (entry.kind === 'blank') return [0, 0, entry.width, entry.height]
    if (entry.kind === 'foreign') return entry.box
    const page = await this.doc.getPage(entry.source + 1)
    const view = (page as { view?: number[] }).view
    if (view?.length === 4) return [view[0], view[1], view[2], view[3]]
    const { width, height } = page.getViewport({ scale: 1, rotation: 0 })
    return [0, 0, width, height]
  }

  /**
   * The page list as a save plan, or null when it is the file's own order
   * (nothing to write). Taken from the page list at the call.
   */
  pagePlan(): Promise<PageSpec[]> | null {
    const pages = this.pages
    const doc = this.doc
    if (isIdentity(pages, doc.numPages)) return null
    const unseen = Array.from({ length: Math.max(0, this.filePages - doc.numPages) }, (_, k) => doc.numPages + k)
    return (async () => {
      const rotations: (number | undefined)[] = []
      const sources = new Set(pages.flatMap((p) => (p.kind === 'source' ? [p.source] : [])))
      await Promise.all([...sources].map(async (i) => {
        rotations[i] = await doc.getPage(i + 1).then((p) => p.rotate, () => undefined)
      }))
      return pagePlan(pages, rotations, unseen)
    })()
  }

  /**
   * Re-opens the document from `path` in place (after a save that changed
   * pages): loadSaved, then applyReload.
   */
  async reload(): Promise<void> {
    this.applyReload(await this.loadSaved())
  }

  /**
   * Reads the file at `path` (pdf.js document and annotations) without
   * touching the session; the session keeps working meanwhile.
   */
  async loadSaved(): Promise<ReloadedDocument> {
    const [bytes, read] = await Promise.all([openPdf(this.path), readManaged(this.path)])
    const doc = await loadPdf(bytes)
    warnIfUnread(read)
    try {
      return {
        doc,
        annotations: await withFreeTextLines(doc, read.annotations),
        explanations: read.explanations,
        bookmarks: read.bookmarks,
      }
    } catch (e) {
      await doc.destroy()
      throw e
    }
  }

  /**
   * Switches the session to a document from loadSaved, in one synchronous
   * step: the new pdf.js document, the file's page order, its annotations
   * and an empty history. The shown pages keep their sizes, so the view
   * stays put.
   */
  applyReload({ doc, annotations, explanations, bookmarks }: ReloadedDocument): void {
    if (this.disposed) {
      void doc.destroy()
      return
    }
    const path = this.path
    const old = this.doc
    const shown = this.pageSizes
    renderCache.evictPrefix(`${this.id}:`)
    thumbnailCache.evictPrefix(`${this.id}:`)
    this.#doc = doc
    this.suppress(annotations.flatMap((a) => (a.sourceRef ? [a.sourceRef] : [])))
    this.store.load(annotations)
    this.history.reset()
    // The saved file has the pages as they were shown: same sizes, unless a
    // page was changed while it was being saved (then all are read again).
    this.sourceSizes = Array.from({ length: doc.numPages }, (_, i) => shown[i] ?? shown[0])
    this.pages = identityPages(doc.numPages)
    this.loadExplanations(explanations, doc.numPages)
    this.loadBookmarks(bookmarks, doc.numPages)
    void old.destroy()
    this.loadRemainingSizes(1).catch((e: unknown) => {
      if (!this.disposed) console.error(`Failed to read page sizes of ${path}`, e)
    })
  }

  dispose(): Promise<void> {
    this.disposed = true
    if (this.tempPath) {
      const temp = this.tempPath
      this.tempPath = null
      void removeBlankPdf(temp).catch(() => {})
    }
    renderCache.evictPrefix(`${this.id}:`)
    thumbnailCache.evictPrefix(`${this.id}:`)
    return this.doc.destroy()
  }
}
