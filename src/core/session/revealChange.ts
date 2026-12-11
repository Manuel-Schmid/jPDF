/**
 * After an undo or redo: scrolls to what the step changed when none of it is
 * on screen (see Command.targets), keeping the zoom. Runs only on undo/redo,
 * never on the drawing or rendering paths.
 */
import type { PageViewport } from 'pdfjs-dist'
import { annotationKinds } from '../registry/annotationKinds'
import { contentWidth, pageLeft, type Layout } from '../viewer/layout'
import { blankViewport, entryPage, sourceViewport } from '../viewer/pageSource'
import type { PdfDoc } from '../viewer/pdfEngine'
import { pickReveal, revealPosition, type RevealBox, type View } from '../viewer/reveal'
import type { Annotation } from './model'
import type { ChangeTarget } from './history.svelte'
import type { PageEntry } from './pages'

/** What the reveal reads and moves (the DocumentSession). */
export interface RevealHost {
  readonly doc: PdfDoc
  readonly pages: readonly PageEntry[]
  readonly layout: Layout
  readonly scale: number
  readonly scrollTop: number
  readonly scrollLeft: number
  readonly viewportW: number
  readonly viewportH: number
  setScroll(top: number, left: number): void
}

/** Viewport of a page entry at `scale` (pdf.js page for a file page). */
export type ViewportOf = (doc: PdfDoc, entry: PageEntry, scale: number) => Promise<PageViewport>

async function defaultViewportOf(doc: PdfDoc, entry: PageEntry, scale: number): Promise<PageViewport> {
  if (entry.kind === 'blank') return blankViewport(entry.width, entry.height, scale, entry.rotate)
  const loaded = await entryPage(doc, entry)
  if (!loaded) throw new Error('page has no pdf.js page')
  return sourceViewport(loaded.page, entry, scale)
}

/** Bumped by every reveal: a slower earlier one (waiting for a page) is dropped. */
let latest = 0

/** Page `i` clamped to the list (a removed last page shows the new last one). */
const clampPage = (s: RevealHost, i: number) => Math.min(Math.max(0, i), s.pages.length - 1)

function pageBox(s: RevealHost, i: number): RevealBox {
  const l = s.layout
  const left = pageLeft(l, i, s.viewportW)
  return { page: true, box: { left, right: left + l.widths[i], top: l.tops[i], bottom: l.tops[i] + l.heights[i] } }
}

/** The explanation field below page `i` (its bottom edge when it has none). */
function fieldBox(s: RevealHost, i: number): RevealBox {
  const l = s.layout
  const left = pageLeft(l, i, s.viewportW)
  const top = l.tops[i] + l.heights[i]
  return { page: false, box: { left, right: left + l.widths[i], top, bottom: top + (l.extras[i] ?? 0) } }
}

async function annotationBox(s: RevealHost, a: Annotation, viewportOf: ViewportOf): Promise<RevealBox> {
  const i = clampPage(s, a.page)
  const entry = s.pages[i]
  let vp: PageViewport
  let rect: readonly number[]
  try {
    rect = annotationKinds.get(a.kind).bounds(a)
    vp = await viewportOf(s.doc, entry, s.scale)
  } catch {
    // No viewport for the page (or an unknown kind): show the page instead.
    return pageBox(s, i)
  }
  const [x1, y1, x2, y2] = rect
  const corners = [[x1, y1], [x2, y1], [x1, y2], [x2, y2]].map(([x, y]) => vp.convertToViewportPoint(x, y))
  const xs = corners.map((c) => c[0])
  const ys = corners.map((c) => c[1])
  const left = pageLeft(s.layout, i, s.viewportW)
  const top = s.layout.tops[i]
  return {
    page: false,
    box: { left: left + Math.min(...xs), right: left + Math.max(...xs), top: top + Math.min(...ys), bottom: top + Math.max(...ys) },
  }
}

/**
 * Scrolls `s` to the nearest of `targets` unless one is already on screen.
 * Page and field targets resolve at once; an annotation needs its page's
 * viewport, and the reveal is dropped if meanwhile another one started, the
 * view was scrolled or zoomed, the pages changed or `current()` turned false
 * (another tab is shown).
 */
export async function revealChange(
  s: RevealHost,
  targets: readonly ChangeTarget[],
  current: () => boolean = () => true,
  viewportOf: ViewportOf = defaultViewportOf,
): Promise<void> {
  const token = ++latest
  if (targets.length === 0 || s.pages.length === 0 || s.viewportW <= 0 || s.viewportH <= 0) return
  const sync = targets.every((t) => t.kind !== 'annotation')
  const at = { top: s.scrollTop, left: s.scrollLeft, scale: s.scale, pages: s.pages }
  const resolve = (t: ChangeTarget): RevealBox | Promise<RevealBox> =>
    t.kind === 'annotation'
      ? annotationBox(s, t.annotation, viewportOf)
      : t.kind === 'page'
        ? pageBox(s, clampPage(s, t.page))
        : fieldBox(s, clampPage(s, t.page))
  const boxes = sync ? (targets.map(resolve) as RevealBox[]) : await Promise.all(targets.map(resolve))
  if (
    token !== latest || !current() || s.scale !== at.scale || s.pages !== at.pages ||
    s.scrollTop !== at.top || s.scrollLeft !== at.left
  ) return
  const view: View = { top: s.scrollTop, left: s.scrollLeft, width: s.viewportW, height: s.viewportH }
  const pick = pickReveal(boxes, view)
  if (!pick) return
  const l = s.layout
  const max = { top: l.totalHeight - s.viewportH, left: contentWidth(l, s.viewportW) - s.viewportW }
  const pos = revealPosition(pick, view, max)
  if (pos.top !== s.scrollTop || pos.left !== s.scrollLeft) s.setScroll(pos.top, pos.left)
}
