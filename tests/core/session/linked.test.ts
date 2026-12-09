import { describe, expect, it } from 'vitest'
import type { Annotation, FreeTextAnnotation, HighlightAnnotation, TextLineAnnotation } from '../../../src/core/session/model'
import { AnnotationStore } from '../../../src/core/session/store.svelte'
import { hostOf, relinkCopies, withLinkedMarkup } from '../../../src/core/session/linked'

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
