import type { PDFPageProxy } from 'pdfjs-dist'
import type { PageEntry } from '../session/pages'
import { destinationOffset } from './followLink'
import { linkTarget, type LinkTarget, resolveDestination, type ResolvedDest } from './links'
import type { PdfDoc } from './pdfEngine'

/** An entry of the PDF's outline (its table of contents). */
export interface Chapter {
  /** Its position in the outline ("0.2.1"): the same after the file is read again. */
  id: string
  title: string
  /** Where it goes: the first of these still in the document. Empty for a mere heading. */
  targets: LinkTarget[]
  items: Chapter[]
}

/** What is read of a pdf.js outline item (getOutline). */
export interface OutlineItem {
  title: string
  items: OutlineItem[]
  [key: string]: unknown
}

export function chaptersFrom(items: readonly OutlineItem[], parent = ''): Chapter[] {
  return items.map((item, i) => {
    const id = `${parent}${i}`
    const target = linkTarget(item)
    return {
      id,
      title: item.title.replace(/\s+/g, ' ').trim() || 'Untitled',
      targets: target ? [target] : [],
      items: chaptersFrom(item.items, `${id}.`),
    }
  })
}

/** An entry PowerPoint (English, German, French, Italian or Spanish) writes per slide: "Slide 6: Title", or "Slide 6". */
const SLIDE = /^(?:Slide|Folie|Diapositive|Diapositiva) \d+(?:: (.+))?$/

/**
 * Makes a table of contents of the flat list PowerPoint exports, one entry
 * per slide: slides in a row on one topic (their title up to a colon) become
 * a chapter, with the differing rest of their titles below it. Any other
 * outline is returned as it is.
 */
export function tidySlides(chapters: Chapter[]): Chapter[] {
  if (!chapters.every((c) => c.items.length === 0 && SLIDE.test(c.title))) return chapters
  const runs: { topic: string; slides: Chapter[] }[] = []
  for (const slide of chapters) {
    // "Proxy (1)", "Proxy (2)": one title over several slides (but not a year).
    const title = (SLIDE.exec(slide.title)?.[1] ?? slide.title).replace(/ \(\d{1,2}\)$/, '')
    const topic = title.split(/:(?= )/)[0]
    if (runs.at(-1)?.topic !== topic) runs.push({ topic, slides: [] })
    runs[runs.length - 1].slides.push({ ...slide, title })
  }
  return runs.map(({ topic, slides }) => {
    // All its slides: pages are often removed from a lecture while their entries stay.
    const first = { ...slides[0], targets: slides.flatMap((s) => s.targets) }
    // Slides that are all titled alike are no group: "Recap: what now?" stays whole.
    if (slides.every((s) => s.title === first.title)) return first
    const items: Chapter[] = []
    for (const slide of slides) {
      const title = slide.title.slice(topic.length + 1).trim() || topic
      // The chapter itself stands for its opening slides; repeated titles are listed once.
      const last = items.at(-1)
      if (title !== (last?.title ?? topic)) items.push({ ...slide, id: `${first.id}.${slide.id}`, title })
      else if (last) last.targets = [...last.targets, ...slide.targets]
    }
    return { ...first, title: topic, items }
  })
}

export interface ChapterRow {
  chapter: Chapter
  depth: number
}

/** The chapters to list, in order: those below a chapter only while it is unfolded. */
export function unfoldedRows(chapters: readonly Chapter[], unfolded: { has(id: string): boolean }): ChapterRow[] {
  const rows: ChapterRow[] = []
  const add = (list: readonly Chapter[], depth: number) => {
    for (const chapter of list) {
      rows.push({ chapter, depth })
      if (chapter.items.length > 0 && unfolded.has(chapter.id)) add(chapter.items, depth + 1)
    }
  }
  add(chapters, 0)
  return rows
}

/** Where a chapter starts in the file; `page` maps its point to the screen (null without a point: the page's top). */
export interface ChapterPlace {
  dest: ResolvedDest
  page: PDFPageProxy | null
}

/** Resolves the places in this document a chapter may start at, in order; none when it is nowhere in it. */
export async function locateChapter(doc: PdfDoc, chapter: Chapter): Promise<ChapterPlace[]> {
  const places = await Promise.all(chapter.targets.map((t) => locate(doc, t)))
  return places.filter((p) => p !== null)
}

async function locate(doc: PdfDoc, target: LinkTarget): Promise<ChapterPlace | null> {
  if (target.kind !== 'dest') return null
  try {
    const dest = await resolveDestination(doc, target.dest)
    if (!dest) return null
    return { dest, page: dest.left === null && dest.top === null ? null : await doc.getPage(dest.page + 1) }
  } catch {
    // Broken outlines are common (e.g. chapters of removed pages): just never marked as current.
    return null
  }
}

/** Where a chapter starts among the shown pages: `y` points below the top of 0-based page `page`. */
export interface ChapterSpot {
  chapter: Chapter
  page: number
  y: number
}

/** The spots of the located chapters in reading order; chapters of deleted pages have none. */
export function chapterSpots(
  chapters: readonly Chapter[],
  places: ReadonlyMap<Chapter, ChapterPlace[]>,
  pages: readonly PageEntry[],
): ChapterSpot[] {
  // First copies only, as links go there too (shownPageOf).
  const shown = new Map<number, number>()
  pages.forEach((e, i) => {
    if (e.kind === 'source' && !shown.has(e.source)) shown.set(e.source, i)
  })
  const spots: ChapterSpot[] = []
  for (const chapter of chapters) {
    const place = places.get(chapter)?.find((p) => shown.has(p.dest.page))
    const page = place && shown.get(place.dest.page)
    if (!place || page === undefined) continue
    spots.push({ chapter, page, y: place.page ? destinationOffset(place.page, pages[page], place.dest, 1) : 0 })
  }
  // Stable: of chapters starting at the same point, the later (deeper) one stays last.
  return spots.sort((a, b) => a.page - b.page || a.y - b.y)
}

/**
 * The chapter being read at `line` (px from the top of the document, pages
 * at `tops`): the last one starting at or above it. Runs on every scroll,
 * hence the binary search.
 */
export function chapterAt(spots: readonly ChapterSpot[], tops: readonly number[], scale: number, line: number): Chapter | undefined {
  let lo = 0
  let hi = spots.length
  while (lo < hi) {
    const mid = (lo + hi) >> 1
    if (tops[spots[mid].page] + spots[mid].y * scale <= line) lo = mid + 1
    else hi = mid
  }
  return spots[lo - 1]?.chapter
}
