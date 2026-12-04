import { describe, expect, it } from 'vitest'
import type { PageEntry } from '../../../src/core/session/pages'
import type { PdfDoc } from '../../../src/core/viewer/pdfEngine'
import { chapterAt, chapterSpots, chaptersFrom, locateChapter, tidySlides, unfoldedRows, type Chapter } from '../../../src/core/viewer/outline'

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
    expect(chapters[0].items[0].targets).toEqual([{ kind: 'dest', dest: dest(0, 40) }])
    expect(chapters[2].targets).toEqual([{ kind: 'url', url: 'https://example.com/' }])
  })
})

describe('tidySlides', () => {
  const tidy = (titles: string[]) => tidySlides(chaptersFrom(titles.map((title, i) => ({ title, dest: dest(i), items: [] }))))
  const shape = (list: Chapter[]): unknown[] => list.map((c) => (c.items.length ? [c.title, shape(c.items)] : c.title))

  it('groups slides in a row on one topic and drops the slide numbers', () => {
    const out = tidy([
      'Slide 1: Agenda',
      'Slide 2: SRP',
      'Slide 3: SRP',
      'Slide 4: SRP: Example',
      'Slide 5: SRP: Example',
      'Slide 6: SRP: Exercise',
      'Slide 7',
      'Slide 8: Recap: what now?',
      'Slide 9: OCP: Good',
      'Slide 10: OCP: Bad',
    ])
    expect(shape(out)).toEqual(['Agenda', ['SRP', ['Example', 'Exercise']], 'Slide 7', 'Recap: what now?', ['OCP', ['Good', 'Bad']]])
    // Every slide merged into an entry, in case the first one's page is gone.
    const to = (...pages: number[]) => pages.map((p) => ({ kind: 'dest', dest: dest(p) }))
    expect(out[1].targets).toEqual(to(1, 2, 3, 4, 5))
    expect(out[1].items.map((c) => c.targets)).toEqual([to(3, 4), to(5)])
    const ids = unfoldedRows(out, { has: () => true }).map((r) => r.chapter.id)
    expect(new Set(ids).size).toBe(ids.length)
  })

  it('lists a title numbered over several slides once', () => {
    const out = tidy(['Slide 1: Tests (1)', 'Slide 2: Tests (2)', 'Slide 3: GoF: Proxy (1)', 'Slide 4: GoF: Proxy (2)', 'Slide 5: GoF: Facade (1)', 'Slide 6: Update (2026)'])
    expect(shape(out)).toEqual(['Tests', ['GoF', ['Proxy', 'Facade']], 'Update (2026)'])
  })

  it('knows the slide lists of a German PowerPoint', () => {
    expect(shape(tidy(['Folie 1: Titel', 'Folie 2: Ende']))).toEqual(['Titel', 'Ende'])
  })

  it('leaves other outlines as they are', () => {
    const titles = ['Chapter 1: Start', 'Chapter 2: Start', 'Slide 3: Start']
    expect(shape(tidy(titles))).toEqual(titles)
    expect(tidySlides(chapters)).toBe(chapters)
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
    expect(await locateChapter(doc, gone)).toEqual([])
    expect(await locateChapter(doc, chapters[2])).toEqual([])
  })

  it('starts at the first of its merged slides that is still there', async () => {
    const [topic] = tidySlides(chaptersFrom([0, 1, 2].map((i) => ({ title: `Slide ${i + 1}: Topic`, dest: dest(i), items: [] }))))
    expect((await spots([topic], [src(2), src(1)])).map((s) => s.page)).toEqual([1])
  })
})
