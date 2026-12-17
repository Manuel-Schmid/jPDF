import type { DocumentView } from '../settings/viewMemory'

/** A place to go back to: the page, the position in it and the zoom, plus the horizontal scroll. */
export interface ViewPlace extends DocumentView {
  left: number
}

/** How many places Back can return to; older ones are dropped. */
export const JUMP_HISTORY_LIMIT = 100

/** Whether two places are the same view (a repeated jump from the same spot adds nothing). */
export function samePlace(a: ViewPlace, b: ViewPlace): boolean {
  return (
    a.page === b.page &&
    Math.abs(a.offset - b.offset) < 1e-4 &&
    Math.abs(a.scale - b.scale) < 1e-6 &&
    Math.abs(a.left - b.left) < 1
  )
}

/**
 * One tab's back / forward history of view positions, like a web browser's:
 * `record` notes the place a jump leaves (links, contents, bookmarks, search,
 * the page field, thumbnails; not page flips), `back` and `forward` trade the
 * current place for the one to return to. Never saved.
 */
export class JumpHistory {
  private past: ViewPlace[] = []
  private future: ViewPlace[] = []

  get canBack(): boolean {
    return this.past.length > 0
  }

  get canForward(): boolean {
    return this.future.length > 0
  }

  /** Before a jump from `from`: remembers it and drops the forward history. */
  record(from: ViewPlace): void {
    this.future = []
    const last = this.past.at(-1)
    if (last && samePlace(last, from)) return
    this.past.push(from)
    if (this.past.length > JUMP_HISTORY_LIMIT) this.past.shift()
  }

  /** The place to go back to from `current` (which Forward then returns to); null at the start. */
  back(current: ViewPlace): ViewPlace | null {
    const to = this.past.pop()
    if (!to) return null
    this.future.push(current)
    return to
  }

  /** The place to go forward to from `current` (which Back then returns to); null at the end. */
  forward(current: ViewPlace): ViewPlace | null {
    const to = this.future.pop()
    if (!to) return null
    this.past.push(current)
    return to
  }
}
