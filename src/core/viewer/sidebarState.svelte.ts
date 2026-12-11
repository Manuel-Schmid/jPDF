import { SvelteSet } from 'svelte/reactivity'
import type { DocumentSession } from '../session/session.svelte'
import { type Chapter, chaptersFrom, tidySlides } from './outline'
import type { PdfDoc } from './pdfEngine'

/** What the sidebar shows of one document, kept while it is closed or another document is in front. */
export class SidebarState {
  tab = $state<'pages' | 'contents' | 'bookmarks'>('pages')
  /** The document's outline; empty until read, or when it has none. */
  chapters = $state.raw<Chapter[]>([])
  /** Ids of the unfolded chapters. */
  readonly unfolded = new SvelteSet<string>()
  private readFrom: PdfDoc | null = null

  /** Whether `doc`'s outline was read (or is being read). */
  hasRead(doc: PdfDoc): boolean {
    return this.readFrom === doc
  }

  /** Reads the outline of `doc`, once (a save that changed pages replaces the document). */
  async read(doc: PdfDoc): Promise<void> {
    if (this.readFrom === doc) return
    const first = this.readFrom === null
    this.readFrom = doc
    let chapters: Chapter[] = []
    try {
      chapters = tidySlides(chaptersFrom((await doc.getOutline()) ?? []))
    } catch (e) {
      if (!doc.destroyed) console.error('Failed to read the outline', e)
    }
    if (this.readFrom !== doc) return
    // A lone top chapter is the book's title: its chapters are the contents.
    if (first && chapters.length === 1) this.unfolded.add(chapters[0].id)
    this.chapters = chapters
  }
}

const states = new WeakMap<DocumentSession, SidebarState>()

export function sidebarState(session: DocumentSession): SidebarState {
  let s = states.get(session)
  if (!s) states.set(session, (s = new SidebarState()))
  return s
}
