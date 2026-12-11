import { isEditable, type Annotation } from './model'

/**
 * Text markup made on a text box's text is linked to the box (`hostId` on
 * highlights, underlines and strike-outs): it goes where the box goes when
 * the box is deleted, cut or copied together with it.
 */

interface PageSource {
  byPage(page: number): Annotation[]
}

/** The box `a` is linked to, if it is text markup made on a text box. */
export function hostOf(a: Annotation): string | undefined {
  return a.kind === 'highlight' || a.kind === 'underline' || a.kind === 'strikeout' ? a.hostId : undefined
}

/**
 * `list` followed by the editable markup linked to its text boxes that is
 * not in it yet (in page z-order). Only the boxes' pages are looked at, so
 * markup of the page's own text, which overlaps a box, is never included.
 */
export function withLinkedMarkup(store: PageSource, list: readonly Annotation[]): Annotation[] {
  const boxes = list.filter((a) => a.kind === 'freetext')
  if (boxes.length === 0) return [...list]
  const hosts = new Set(boxes.map((a) => a.id))
  const have = new Set(list.map((a) => a.id))
  const pages = [...new Set(boxes.map((a) => a.page))].sort((a, b) => a - b)
  const linked = pages.flatMap((page) =>
    store.byPage(page).filter((a) => {
      const host = hostOf(a)
      return host !== undefined && hosts.has(host) && !have.has(a.id) && isEditable(a)
    }),
  )
  return [...list, ...linked]
}

/** A change of one annotation, as an undo step records it. */
export interface Change {
  before: Annotation
  after: Annotation
}

/** `a` without its link to a text box (itself when it has none). */
export function unlinked(a: Annotation): Annotation {
  if (hostOf(a) === undefined) return a
  const { hostId: _, ...rest } = a as Annotation & { hostId?: string }
  return rest as Annotation
}

/**
 * What a press grabs among `hits` (the annotations under the pointer,
 * topmost first): the topmost, except that a text box's linked mark gives
 * way to its box, when the box is under the pointer too and `prefer(box)`.
 * The marks lie on top of the box's text, the most natural place to grab
 * the box, so a press there takes the box instead of moving (and so
 * unlinking) one mark.
 */
export function grabbed(hits: readonly Annotation[], prefer: (box: Annotation) => boolean): Annotation | undefined {
  const top = hits[0]
  const host = top === undefined ? undefined : hostOf(top)
  if (host === undefined) return top
  return hits.find((a) => a.id === host && prefer(a)) ?? top
}

/**
 * `marks` placed where box `after` (moved from `before`, maybe onto another
 * page) puts them: shifted by the box's own shift, on its page. A move does
 * not change the box's text layout, so they stay on the same words.
 */
export function shiftedMarkup(marks: readonly Annotation[], before: Annotation, after: Annotation): Annotation[] {
  if (before.kind !== 'freetext' || after.kind !== 'freetext') return [...marks]
  const dx = after.rect[0] - before.rect[0]
  const dy = after.rect[1] - before.rect[1]
  return marks.map((m) => {
    if (!('quads' in m)) return m
    const quads = m.quads.map((q) => q.map((v, i) => v + (i % 2 === 0 ? dx : dy)) as typeof q)
    return { ...m, quads, page: after.page, modifiedAt: after.modifiedAt }
  })
}

/**
 * The changes of a move (`changes`: annotations shifted, maybe onto other
 * pages) with the text boxes' linked markup moved along: each box's marks
 * by that box's own shift (see shiftedMarkup), also those already in
 * `changes` (e.g. lassoed with their box), so they move once and exactly
 * with it. A mark moved without its box is unlinked: it no longer sits on
 * the box's text.
 */
export function withMovedMarkup(store: PageSource, changes: readonly Change[]): Change[] {
  const boxes = changes.filter((c) => c.before.kind === 'freetext')
  const carried = boxes.flatMap(({ before, after }) => {
    const marks = withLinkedMarkup(store, [before]).slice(1)
    return shiftedMarkup(marks, before, after).map((a, i) => ({ before: marks[i], after: a }))
  })
  const followed = new Set(carried.map((c) => c.before.id))
  const own = changes.flatMap((c) => {
    if (followed.has(c.before.id)) return []
    return hostOf(c.after) === undefined ? [c] : [{ before: c.before, after: unlinked(c.after) }]
  })
  return [...own, ...carried]
}

/** Whether box change `c` lays the text out anew: its box or angle changed (not a resize back to where it was). */
function relaidOut({ before, after }: Change): boolean {
  if (before.kind !== 'freetext' || after.kind !== 'freetext') return true
  return before.rect.some((v, i) => v !== after.rect[i]) || (before.rotation ?? 0) !== (after.rotation ?? 0)
}

/**
 * The changes of a resize or rotation of text boxes with the boxes' linked
 * markup unlinked: the text may be laid out anew (other lines, another
 * angle), so the marks would no longer follow their words. They stay where
 * they are. A box whose size and angle came out unchanged keeps them.
 */
export function withUnlinkedMarkup(store: PageSource, changes: readonly Change[]): Change[] {
  const boxes = changes.filter((c) => c.before.kind === 'freetext' && relaidOut(c)).map((c) => c.before)
  const hosts = new Set(boxes.map((b) => b.id))
  const have = new Set(changes.map((c) => c.before.id))
  const marks = withLinkedMarkup(store, boxes).slice(boxes.length).filter((m) => !have.has(m.id))
  const own = changes.map((c) => {
    const host = hostOf(c.after)
    return host !== undefined && hosts.has(host) ? { before: c.before, after: unlinked(c.after) } : c
  })
  return [...own, ...marks.map((m) => ({ before: m, after: unlinked(m) }))]
}

/**
 * `copies` (`copies[i]` made from `originals[i]`, with new ids) with their
 * links kept among themselves: markup copied with its box points at the
 * box's copy, markup copied without it is no longer linked (a copy of a
 * mark is not part of the original box).
 */
export function relinkCopies<T extends Annotation>(originals: readonly Annotation[], copies: readonly T[]): T[] {
  const ids = new Map(originals.map((a, i) => [a.id, copies[i].id]))
  return copies.map((c) => {
    const host = hostOf(c)
    if (host === undefined) return c
    const next = ids.get(host)
    return next !== undefined ? { ...c, hostId: next } : (unlinked(c) as T)
  })
}
