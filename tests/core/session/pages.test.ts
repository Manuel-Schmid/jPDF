import { describe, expect, it } from 'vitest'
import {
  firstOccurrences, identityPages, insertEntry, isIdentity, moveOrder, pagePlan, pageSizesOf, remapForDelete,
  remapForInsert, removeEntry, rotateEntry, stepOrder, type PageEntry,
} from '../../../src/core/session/pages'

const src = (source: number, rotate = 0): PageEntry => ({ kind: 'source', source, rotate })
const A4 = { width: 595, height: 842 }
const WIDE = { width: 800, height: 600 }

describe('page list operations', () => {
  it('identityPages has one unrotated source entry per file page', () => {
    expect(identityPages(3)).toEqual([src(0), src(1), src(2)])
  })

  it('isIdentity is true only for the unchanged file order', () => {
    expect(isIdentity(identityPages(3), 3)).toBe(true)
    expect(isIdentity(identityPages(2), 3)).toBe(false)
    expect(isIdentity([src(0), src(2), src(1)], 3)).toBe(false)
    expect(isIdentity([src(0), src(1, 90), src(2)], 3)).toBe(false)
    expect(isIdentity([src(0), { kind: 'blank', width: 1, height: 1, rotate: 0 }], 2)).toBe(false)
  })

  it('insertEntry and removeEntry return new lists', () => {
    const pages = identityPages(2)
    const blank: PageEntry = { kind: 'blank', width: 10, height: 20, rotate: 90 }
    const inserted = insertEntry(pages, 1, blank)
    expect(inserted).toEqual([src(0), blank, src(1)])
    expect(pages).toEqual(identityPages(2))
    expect(removeEntry(inserted, 0)).toEqual([blank, src(1)])
  })

  it('rotateEntry turns only the given page', () => {
    const pages = identityPages(3)
    expect(rotateEntry(pages, 1, 90)).toEqual([src(0), src(1, 90), src(2)])
    expect(rotateEntry(pages, 1, -90)).toEqual([src(0), src(1, 270), src(2)])
    const blank: PageEntry = { kind: 'blank', width: 10, height: 20, rotate: 270 }
    expect(rotateEntry([blank], 0, 90)).toEqual([{ ...blank, rotate: 0 }])
  })
})

describe('firstOccurrences', () => {
  it('marks only the first page showing each file page', () => {
    const blank: PageEntry = { kind: 'blank', width: 1, height: 1, rotate: 0 }
    expect(firstOccurrences([src(1), src(0), src(1, 90), blank, src(0)])).toEqual([true, true, false, true, false])
  })
})

describe('annotation page remapping', () => {
  it('insert shifts pages at or after the insertion point', () => {
    const f = remapForInsert(2)
    expect([0, 1, 2, 3].map(f)).toEqual([0, 1, 3, 4])
  })

  it('delete drops the deleted page and shifts later ones back', () => {
    const f = remapForDelete(1)
    expect([0, 1, 2, 3].map(f)).toEqual([0, null, 1, 2])
  })
})

describe('pageSizesOf', () => {
  it('uses the file size for source pages, swapped for an odd extra quarter turn', () => {
    const sizes = [A4, WIDE]
    expect(pageSizesOf([src(0), src(1, 90), src(0, 180), src(1, 270)], sizes)).toEqual([
      A4, { width: 600, height: 800 }, A4, { width: 600, height: 800 },
    ])
  })

  it('uses the blank size, rotated by the blank rotation', () => {
    const blank = (rotate: number): PageEntry => ({ kind: 'blank', width: 100, height: 200, rotate })
    expect(pageSizesOf([blank(0), blank(90), blank(180)], [])).toEqual([
      { width: 100, height: 200 }, { width: 200, height: 100 }, { width: 100, height: 200 },
    ])
  })
})

describe('pagePlan', () => {
  it('gives absolute rotations: file /Rotate plus the extra rotation', () => {
    const blank: PageEntry = { kind: 'blank', width: 100, height: 200, rotate: 90 }
    expect(pagePlan([src(1, 90), src(0), blank], [270, 90])).toEqual([
      { kind: 'source', index: 1, rotate: 180 },
      { kind: 'source', index: 0, rotate: 270 },
      { kind: 'blank', width: 100, height: 200, rotate: 90 },
    ])
  })
})

describe('pages of another file (foreign)', () => {
  /** A landscape page shown upright with its own /Rotate 90 (pdf.js size 600 x 400). */
  const foreign = (rotate = 0): PageEntry => ({
    kind: 'foreign', file: 'src1', source: 2, rotate, fileRotate: 90, width: 600, height: 400, box: [0, 0, 400, 600],
  })

  it('never keep their file annotations and are never the file order', () => {
    expect(firstOccurrences([src(0), foreign()])).toEqual([true, false])
    expect(isIdentity([src(0), foreign()], 2)).toBe(false)
  })

  it('use their own size, swapped for an odd extra quarter turn', () => {
    expect(pageSizesOf([foreign(), foreign(90), foreign(180)], [A4])).toEqual([
      { width: 600, height: 400 }, { width: 400, height: 600 }, { width: 600, height: 400 },
    ])
  })

  it('save as foreign pages with their file /Rotate plus the extra rotation', () => {
    expect(pagePlan([foreign(270), src(0)], [0])).toEqual([
      { kind: 'foreign', file: 'src1', index: 2, rotate: 0 },
      { kind: 'source', index: 0, rotate: 0 },
    ])
  })
})

describe('moveOrder', () => {
  it('puts the moved pages together, in page order, at the gap', () => {
    expect(moveOrder(5, [1], 4)).toEqual([0, 2, 3, 1, 4])
    expect(moveOrder(5, [3], 1)).toEqual([0, 3, 1, 2, 4])
    expect(moveOrder(5, [0, 3], 5)).toEqual([1, 2, 4, 0, 3])
    expect(moveOrder(5, [1, 4], 3)).toEqual([0, 2, 1, 4, 3])
    expect(moveOrder(5, [2, 4], 0)).toEqual([2, 4, 0, 1, 3])
  })

  it('keeps the order for a gap next to or inside a run of moved pages', () => {
    expect(moveOrder(4, [1, 2], 1)).toEqual([0, 1, 2, 3])
    expect(moveOrder(4, [1, 2], 2)).toEqual([0, 1, 2, 3])
    expect(moveOrder(4, [1, 2], 3)).toEqual([0, 1, 2, 3])
  })
})

describe('stepOrder', () => {
  it('moves each page one place, runs as one', () => {
    expect(stepOrder(4, [2], -1)).toEqual([0, 2, 1, 3])
    expect(stepOrder(4, [1, 2], -1)).toEqual([1, 2, 0, 3])
    expect(stepOrder(4, [1, 2], 1)).toEqual([0, 3, 1, 2])
    expect(stepOrder(5, [1, 3], 1)).toEqual([0, 2, 1, 4, 3])
  })

  it('leaves pages already at that end where they are', () => {
    expect(stepOrder(4, [0, 1], -1)).toEqual([0, 1, 2, 3])
    expect(stepOrder(4, [0, 2], -1)).toEqual([0, 2, 1, 3])
    expect(stepOrder(4, [3], 1)).toEqual([0, 1, 2, 3])
  })
})
