import { describe, expect, it, vi } from 'vitest'
import type { Annotation, HighlightAnnotation, Quad, RGB, TextLineAnnotation } from '../../../src/core/session/model'
import { AnnotationStore } from '../../../src/core/session/store.svelte'
import {
  UNMARK_COLOR,
  UNMARK_OPACITY,
  coveredBySameStyle,
  penRemarkCommand,
  unmarkPreview,
  type CoverCache,
} from '../../../src/tools/shared/unmark'

const q = (x1: number, x2: number, y1: number, y2: number): Quad => [x1, y2, x2, y2, x1, y1, x2, y1]
const yellow: RGB = [1, 0.922, 0.231]
const green: RGB = [0, 1, 0]
const red: RGB = [1, 0, 0]

const hl = (id: string, quads: Quad[], over: Partial<HighlightAnnotation> = {}): HighlightAnnotation => ({
  id, page: 0, sourceRef: null, modifiedAt: 'old', author: 'A', kind: 'highlight', quads, color: yellow, opacity: 0.4, ...over,
})
const line = (id: string, kind: 'underline' | 'strikeout', quads: Quad[], over: Partial<TextLineAnnotation> = {}): TextLineAnnotation => ({
  id, page: 0, sourceRef: null, modifiedAt: 'old', author: 'A', kind, quads, color: red, ...over,
})

function storeWith(list: Annotation[]) {
  const store = new AnnotationStore()
  store.load(list)
  return store
}
const quadsOf = (a: Annotation) => (a as HighlightAnnotation).quads

describe('coveredBySameStyle', () => {
  it('is true only when every part of the new markup is already marked in the same style', () => {
    const store = storeWith([hl('old', [q(10, 90, 100, 110)])])
    expect(coveredBySameStyle(store, [hl('new', [q(30, 60, 100, 110)])])).toBe(true)
    expect(coveredBySameStyle(store, [hl('new', [q(10, 90, 100, 110)])])).toBe(true)
    // Running on past the marking's end: not all of it is marked.
    expect(coveredBySameStyle(store, [hl('new', [q(60, 120, 100, 110)])])).toBe(false)
    // Another line.
    expect(coveredBySameStyle(store, [hl('new', [q(30, 60, 80, 90)])])).toBe(false)
  })

  it('ignores slivers narrower than the cut tolerance', () => {
    const store = storeWith([hl('old', [q(10, 90, 100, 110)])])
    expect(coveredBySameStyle(store, [hl('new', [q(9.8, 90.2, 100, 110)])])).toBe(true)
  })

  it('counts only markup of the same kind, colour, opacity, blend and text', () => {
    const quads = [q(10, 90, 100, 110)]
    const fresh = [hl('new', [q(30, 60, 100, 110)])]
    expect(coveredBySameStyle(storeWith([hl('old', quads, { color: green })]), fresh)).toBe(false)
    expect(coveredBySameStyle(storeWith([hl('old', quads, { opacity: 0.8 })]), fresh)).toBe(false)
    expect(coveredBySameStyle(storeWith([hl('old', quads, { blend: 'normal' })]), fresh)).toBe(false)
    expect(coveredBySameStyle(storeWith([hl('old', quads, { hostId: 'box' })]), fresh)).toBe(false)
    expect(coveredBySameStyle(storeWith([line('old', 'underline', quads, { color: yellow })]), fresh)).toBe(false)
    expect(coveredBySameStyle(storeWith([hl('old', quads, { flattened: true })]), fresh)).toBe(false)
  })

  it('may be covered by several annotations together, across lines and pages', () => {
    const store = storeWith([
      hl('a', [q(10, 50, 100, 110)]),
      hl('b', [q(50, 90, 100, 110), q(10, 90, 88, 98)]),
      hl('c', [q(10, 90, 100, 110)], { page: 1 }),
    ])
    const fresh = [hl('p0', [q(20, 90, 100, 110), q(10, 40, 88, 98)]), hl('p1', [q(20, 40, 100, 110)], { page: 1 })]
    expect(coveredBySameStyle(store, fresh)).toBe(true)
    // One page not covered: the whole selection marks.
    expect(coveredBySameStyle(store, [...fresh, hl('p2', [q(20, 40, 100, 110)], { page: 2 })])).toBe(false)
  })

  it('is false for nothing selected', () => {
    expect(coveredBySameStyle(storeWith([hl('old', [q(10, 90, 100, 110)])]), [])).toBe(false)
  })

  it("with a cache, reads each page's markup once per drag", () => {
    const store = storeWith([hl('old', [q(10, 90, 100, 110)])])
    const byPage = vi.spyOn(store, 'byPage')
    const cache: CoverCache = new Map()
    expect(coveredBySameStyle(store, [hl('new', [q(30, 40, 100, 110)])], cache)).toBe(true)
    expect(coveredBySameStyle(store, [hl('new', [q(30, 120, 100, 110)])], cache)).toBe(false)
    expect(coveredBySameStyle(store, [hl('new', [q(30, 60, 100, 110)])], cache)).toBe(true)
    expect(byPage).toHaveBeenCalledTimes(1)
  })
})

describe('penRemarkCommand', () => {
  it('cuts a marking in the middle into two separate annotations; one undo restores it', () => {
    const old = { ...hl('old', [q(10, 90, 100, 110)]), sourceRef: '7 0 R' }
    const store = storeWith([old])
    const cmd = penRemarkCommand(store, [hl('new', [q(40, 60, 100, 110)], { modifiedAt: 'now' })])!
    cmd.do(store)
    const [first, piece] = store.byPage(0)
    expect(store.byPage(0)).toHaveLength(2)
    expect(first.id).toBe('old')
    expect(quadsOf(first)).toEqual([q(10, 40, 100, 110)])
    expect(first.modifiedAt).toBe('now')
    expect(piece).toEqual({ ...old, id: piece.id, sourceRef: null, modifiedAt: 'now', quads: [q(60, 90, 100, 110)] })
    expect(piece.id).not.toBe('old')
    cmd.undo(store)
    expect(store.byPage(0)).toEqual([old])
  })

  it('splits a multi-line marking cut on its middle line, and leaves other styles alone', () => {
    const other = hl('green', [q(10, 90, 88, 98)], { color: green })
    const store = storeWith([hl('old', [q(10, 90, 100, 110), q(10, 90, 88, 98), q(10, 90, 76, 86)]), other])
    penRemarkCommand(store, [hl('new', [q(30, 50, 88, 98)])])!.do(store)
    const marks = store.byPage(0).filter((a) => a.id !== 'green')
    expect(marks.map(quadsOf)).toEqual([
      [q(10, 90, 100, 110), q(10, 30, 88, 98)],
      [q(50, 90, 88, 98), q(10, 90, 76, 86)],
    ])
    expect(store.get('green')).toEqual(other)
  })

  it('deletes a marking re-marked whole', () => {
    for (const kind of ['underline', 'strikeout'] as const) {
      const store = storeWith([line('old', kind, [q(10, 90, 100, 110)])])
      const cmd = penRemarkCommand(store, [line('new', kind, [q(10, 90, 100, 110)])])!
      cmd.do(store)
      expect(store.byPage(0)).toEqual([])
      cmd.undo(store)
      expect(store.byPage(0).map((a) => a.id)).toEqual(['old'])
    }
  })

  it('unmarks on every page of the selection in one undo step', () => {
    const a = hl('a', [q(10, 90, 100, 110)])
    const b = hl('b', [q(10, 90, 100, 110)], { page: 1 })
    const store = storeWith([a, b])
    const cmd = penRemarkCommand(store, [hl('p0', [q(50, 90, 100, 110)]), hl('p1', [q(10, 30, 100, 110)], { page: 1 })])!
    cmd.do(store)
    expect(quadsOf(store.get('a')!)).toEqual([q(10, 50, 100, 110)])
    expect(quadsOf(store.get('b')!)).toEqual([q(30, 90, 100, 110)])
    cmd.undo(store)
    expect(store.get('a')).toEqual(a)
    expect(store.get('b')).toEqual(b)
  })

  it('is null when part of the selection is not marked yet (so it extends the marking)', () => {
    const store = storeWith([hl('old', [q(10, 90, 100, 110)])])
    expect(penRemarkCommand(store, [hl('new', [q(50, 130, 100, 110)])])).toBeNull()
    expect(penRemarkCommand(store, [hl('new', [q(50, 60, 100, 110)], { color: green })])).toBeNull()
  })
})

describe('unmarkPreview', () => {
  it('draws the markup as the unmark tint, without its own blend', () => {
    const [p] = unmarkPreview([hl('preview-0', [q(10, 90, 100, 110)], { blend: 'normal' })])
    expect(p).toMatchObject({ id: 'preview-0', kind: 'highlight', color: UNMARK_COLOR, opacity: UNMARK_OPACITY })
    expect(p).not.toHaveProperty('blend')
    const [u] = unmarkPreview([line('preview-1', 'underline', [q(10, 90, 100, 110)], { page: 1 })])
    expect(u).toMatchObject({ page: 1, kind: 'highlight', quads: [q(10, 90, 100, 110)] })
  })
})
