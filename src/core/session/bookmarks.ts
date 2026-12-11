/**
 * Page bookmarks as the session holds them: one flag per page of the page
 * list, replaced as a whole on every change (like the explanation slots).
 * Page commands keep the flags in step with the pages (see pageCommands);
 * toggling is an undoable command here. Saved into the file as JuliePDF
 * page data (src-tauri/src/pdf/explanations.rs).
 */
import type { Command } from './history.svelte'

export type PageBookmarks = readonly boolean[]

/** Owner of the bookmark flags (the DocumentSession). */
export interface BookmarkHost {
  bookmarks: PageBookmarks
}

/** `numPages` flags from what the file had (missing flags are off). */
export function bookmarkSlots(read: readonly (boolean | null | undefined)[], numPages: number): PageBookmarks {
  return Array.from({ length: numPages }, (_, i) => read[i] === true)
}

export function hasAnyBookmark(list: PageBookmarks): boolean {
  return list.includes(true)
}

/** Indices of the bookmarked pages, in page order. */
export function bookmarkedPages(list: PageBookmarks): number[] {
  return list.flatMap((b, i) => (b ? [i] : []))
}

/**
 * Sets the flags in `changes` (page index → bookmarked) as one undo step;
 * undo puts back the exact previous list.
 */
export function setBookmarks(host: BookmarkHost, changes: ReadonlyMap<number, boolean>, label: string): Command {
  let before: PageBookmarks = []
  return {
    label,
    do: () => {
      before = host.bookmarks
      const next = before.slice()
      for (const [i, b] of changes) if (i >= 0 && i < next.length) next[i] = b
      host.bookmarks = next
    },
    undo: () => {
      host.bookmarks = before
    },
    targets: () => [...changes.keys()].map((page) => ({ kind: 'page', page })),
  }
}
