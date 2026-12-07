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
    if (next !== undefined) return { ...c, hostId: next }
    const { hostId: _, ...rest } = c as T & { hostId?: string }
    return rest as T
  })
}
