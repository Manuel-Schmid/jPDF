import { describe, expect, it } from 'vitest'
import type { PageEntry } from '../../../src/core/session/pages'
import type { PdfDoc } from '../../../src/core/viewer/pdfEngine'
import { chapterAt, chapterSpots, chaptersFrom, locateChapter, unfoldedRows, type Chapter } from '../../../src/core/viewer/outline'

const src = (source: number, rotate = 0): PageEntry => ({ kind: 'source', source, rotate })
const dest = (page: number, y?: number) => (y === undefined ? [page, { name: 'Fit' }] : [page, { name: 'XYZ' }, 0, y, 0])

/** Pages 200 x 100 pt. */
const doc = {
  getDestination: async () => null,
  getPageIndex: async () => {
    throw new Error('deleted page')
  },
  getPage: async () => ({
    rotate: 0,
    getViewport: ({ scale }: { scale: number }) => ({
      viewBox: [0, 0, 200, 100],
      width: 200 * scale,
      height: 100 * scale,
      convertToViewportPoint: (x: number, y: number) => [x * scale, (100 - y) * scale],
    }),
  }),
} as unknown as PdfDoc

const chapters = chaptersFrom([
  { title: 'One', dest: dest(0), items: [{ title: 'One A', dest: dest(0, 40), items: [] }] },
  { title: ' Two\n lines ', dest: dest(1), items: [] },
  { title: '', url: 'https://example.com/', items: [] },
])

async function spots(list: Chapter[], pages: PageEntry[]) {
  const places = new Map(await Promise.all(list.map(async (c) => [c, await locateChapter(doc, c)] as const)))
  return chapterSpots(list, places, pages)
}

describe('chaptersFrom', () => {
  it('keeps the nesting, tidies titles and reads the targets', () => {
    expect(chapters.map((c) => c.title)).toEqual(['One', 'Two lines', 'Untitled'])
    expect(chapters[0].items[0].target).toEqual({ kind: 'dest', dest: dest(0, 40) })
    expect(chapters[2].target).toEqual({ kind: 'url', url: 'https://example.com/' })
  })
})

describe('unfoldedRows', () => {
  it('lists the chapters below unfolded ones only', () => {
    const titles = (open: string[]) => unfoldedRows(chapters, new Set(open)).map((r) => [r.chapter.title, r.depth])
    expect(titles([])).toEqual([['One', 0], ['Two lines', 0], ['Untitled', 0]])
    expect(titles([chapters[0].id])).toEqual([['One', 0], ['One A', 1], ['Two lines', 0], ['Untitled', 0]])
  })
})

describe('the chapter being read', () => {
  const [one, two] = chapters
  const oneA = one.items[0]

  it('is the last one starting at or above the reading line', async () => {
    const s = await spots([one, oneA, two], [src(0), src(1)])
    // Pages at 16 and 232 px, at scale 2; One A starts 60 pt down page 1.
    const at = (y: number) => chapterAt(s, [16, 232], 2, y)?.title
    expect(at(0)).toBeUndefined()
    expect(at(100)).toBe('One')
    expect(at(136)).toBe('One A')
    expect(at(240)).toBe('Two lines')
  })

  it('follows moved pages and leaves out chapters of deleted ones', async () => {
    const moved = await spots([one, two], [src(1), src(0)])
    expect(moved.map((s) => [s.chapter.title, s.page])).toEqual([['Two lines', 0], ['One', 1]])
    expect((await spots([one, two], [src(1)])).map((s) => s.chapter.title)).toEqual(['Two lines'])
  })

  it('has no place for a chapter that cannot be resolved', async () => {
    const [gone] = chaptersFrom([{ title: 'Gone', dest: [{ num: 9, gen: 0 }, { name: 'Fit' }], items: [] }])
    expect(await locateChapter(doc, gone)).toBeNull()
    expect(await locateChapter(doc, chapters[2])).toBeNull()
  })
})
