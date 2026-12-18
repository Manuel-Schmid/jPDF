import type { DocumentSession } from '../core/session/session.svelte'
import type { DocumentView } from '../core/settings/viewMemory'

/** One closed tab, as Reopen closed tab (Ctrl+Shift+T) brings it back. */
export interface ClosedTab {
  path: string
  /** Where it was in the tab strip, so it comes back at the same place. */
  index: number
  /** The view it was left at; null for a tab never shown. */
  view: DocumentView | null
}

/** How many closed tabs are remembered. */
export const CLOSED_TABS_LIMIT = 10

/**
 * The last few closed tabs, most recent last, for Reopen closed tab. Only
 * paths and positions, never the documents, and only for this run (not
 * saved). Untitled tabs are not remembered: their temporary file is gone.
 */
export class ClosedTabs {
  private list: ClosedTab[] = []

  constructor(private limit = CLOSED_TABS_LIMIT) {}

  get size(): number {
    return this.list.length
  }

  /** Records a tab that is closing, which was at `index` of the strip. */
  remember(s: DocumentSession, index: number): void {
    if (s.untitled) return
    const key = s.path.toLowerCase()
    // A file closed again only counts once, as its latest close.
    this.list = this.list.filter((t) => t.path.toLowerCase() !== key)
    this.list.push({ path: s.path, index, view: s.currentView() })
    if (this.list.length > this.limit) this.list.splice(0, this.list.length - this.limit)
  }

  /** The most recently closed tab, taken off the list; undefined when there is none. */
  take(): ClosedTab | undefined {
    return this.list.pop()
  }
}

export const closedTabs = new ClosedTabs()
