import { describe, expect, it } from 'vitest'
import type { Annotation, FreeTextAnnotation, HighlightAnnotation, TextLineAnnotation } from '../../../src/core/session/model'
import { AnnotationStore } from '../../../src/core/session/store.svelte'
import {
  grabbed, hostOf, relinkCopies, shiftedMarkup, unlinked, withLinkedMarkup, withMovedMarkup, withUnlinkedMarkup,
} from '../../../src/core/session/linked'

const box = (id: string, page = 0): FreeTextAnnotation => ({
  id, page, sourceRef: null, modifiedAt: '', author: '', kind: 'freetext',
  rect: [10, 10, 100, 40], text: 'Hi', lines: ['Hi'], fontSize: 12, textColor: [0, 0, 0], background: null, align: 'left',
})
const hl = (id: string, over: Partial<HighlightAnnotation> = {}): HighlightAnnotation => ({
  id, page: 0, sourceRef: null, modifiedAt: '', author: '', kind: 'highlight',
  quads: [[10, 30, 50, 30, 10, 20, 50, 20]], color: [1, 1, 0], opacity: 0.4, ...over,
})
const under = (id: string, over: Partial<TextLineAnnotation> = {}): TextLineAnnotation => ({
  id, page: 0, sourceRef: null, modifiedAt: '', author: '', kind: 'underline',
  quads: [[10, 30, 50, 30, 10, 20, 50, 20]], color: [0, 0, 1], ...over,
})
const ids = (list: Annotation[]) => list.map((a) => a.id)

describe('withLinkedMarkup', () => {
  it("adds the markup made on the boxes' text, not the page text's markup under them", () => {
    const store = new AnnotationStore()
    store.load([
      hl('page'), box('a'), hl('ha', { hostId: 'a' }), under('ua', { hostId: 'a' }),
      box('b'), hl('hb', { hostId: 'b' }),
    ])
    expect(ids(withLinkedMarkup(store, [store.get('a')!]))).toEqual(['a', 'ha', 'ua'])
    expect(ids(withLinkedMarkup(store, [store.get('page')!]))).toEqual(['page'])
  })

  it('lists markup already in the list once, and leaves flattened markup alone', () => {
    const store = new AnnotationStore()
    store.load([box('a'), hl('ha', { hostId: 'a' }), under('flat', { hostId: 'a', flattened: true })])
    expect(ids(withLinkedMarkup(store, [store.get('ha')!, store.get('a')!]))).toEqual(['ha', 'a'])
  })
})

describe('relinkCopies', () => {
  it('links markup copied with its box to the copy, and unlinks markup copied alone', () => {
    const originals = [box('a'), hl('ha', { hostId: 'a' }), under('ub', { hostId: 'b' })]
    const copies = [box('a2'), hl('ha2', { hostId: 'a' }), under('ub2', { hostId: 'b' })]
    const out = relinkCopies(originals, copies)
    expect(hostOf(out[1])).toBe('a2')
    expect(out[2]).not.toHaveProperty('hostId')
    expect(out[0]).toBe(copies[0])
  })
})

const moved = (b: FreeTextAnnotation, dx: number, dy: number, page = b.page): FreeTextAnnotation => ({
  ...b, page, rect: [b.rect[0] + dx, b.rect[1] + dy, b.rect[2] + dx, b.rect[3] + dy], modifiedAt: 'now',
})

describe('shiftedMarkup', () => {
  it("shifts the marks by the box's shift onto its page", () => {
    const b = box('a')
    const [m] = shiftedMarkup([hl('ha', { hostId: 'a' })], b, moved(b, 5, -3, 2)) as HighlightAnnotation[]
    expect(m.quads).toEqual([[15, 27, 55, 27, 15, 17, 55, 17]])
    expect(m.page).toBe(2)
    expect(hostOf(m)).toBe('a')
  })
})

describe('withMovedMarkup', () => {
  it("moves a box's linked markup with it, not the page's or another box's", () => {
    const store = new AnnotationStore()
    store.load([box('a'), hl('ha', { hostId: 'a' }), hl('page'), box('b'), under('ub', { hostId: 'b' })])
    const a = store.get('a') as FreeTextAnnotation
    const out = withMovedMarkup(store, [{ before: a, after: moved(a, 10, 0) }])
    expect(out.map((c) => c.after.id)).toEqual(['a', 'ha'])
    expect((out[1].after as HighlightAnnotation).quads[0][0]).toBe(20)
  })

  it("moves markup selected with its box once, by the box's shift", () => {
    const store = new AnnotationStore()
    store.load([box('a'), hl('ha', { hostId: 'a' })])
    const a = store.get('a') as FreeTextAnnotation
    const h = store.get('ha') as HighlightAnnotation
    // The mark's own change (e.g. clamped differently) gives way to the box's shift.
    const out = withMovedMarkup(store, [{ before: a, after: moved(a, 10, 0) }, { before: h, after: { ...h, quads: [] } }])
    expect(out.map((c) => c.after.id)).toEqual(['a', 'ha'])
    expect((out[1].after as HighlightAnnotation).quads[0][0]).toBe(20)
  })

  it('unlinks a mark moved without its box', () => {
    const store = new AnnotationStore()
    store.load([box('a'), hl('ha', { hostId: 'a' })])
    const h = store.get('ha')!
    const [c] = withMovedMarkup(store, [{ before: h, after: { ...h, modifiedAt: 'now' } }])
    expect(c.after).not.toHaveProperty('hostId')
    expect(c.before).toBe(h)
  })
})

describe('withUnlinkedMarkup', () => {
  it("unlinks a resized or turned box's markup in place", () => {
    const store = new AnnotationStore()
    store.load([box('a'), hl('ha', { hostId: 'a' }), under('ub', { hostId: 'b' })])
    const a = store.get('a') as FreeTextAnnotation
    const out = withUnlinkedMarkup(store, [{ before: a, after: { ...a, rect: [10, 10, 60, 60] } }])
    expect(out.map((c) => c.after.id)).toEqual(['a', 'ha'])
    expect(out[1].after).toEqual(unlinked(store.get('ha')!))
    expect(hostOf(store.get('ub')!)).toBe('b')
  })

  it('keeps the markup of a box resized back to its size', () => {
    const store = new AnnotationStore()
    store.load([box('a'), hl('ha', { hostId: 'a' })])
    const a = store.get('a') as FreeTextAnnotation
    const out = withUnlinkedMarkup(store, [{ before: a, after: { ...a, modifiedAt: 'now' } }])
    expect(out.map((c) => c.after.id)).toEqual(['a'])
  })
})

describe('grabbed', () => {
  const b = box('a')
  const m = hl('ha', { hostId: 'a' })
  const other = hl('o')

  it("gives a box's mark way to the box under it, when preferred", () => {
    expect(grabbed([m, b], () => true)).toBe(b)
    expect(grabbed([m, b], () => false)).toBe(m)
  })

  it('takes the topmost otherwise', () => {
    expect(grabbed([other, b], () => true)).toBe(other)
    // The box is not under the pointer: the mark.
    expect(grabbed([m], () => true)).toBe(m)
    expect(grabbed([], () => true)).toBeUndefined()
  })
})
