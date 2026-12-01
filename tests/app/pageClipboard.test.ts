import { beforeEach, describe, expect, it, vi } from 'vitest'

const sources = vi.hoisted(() => ({
  pageSourceOf: vi.fn(),
  pageSourceDoc: vi.fn(),
}))
vi.mock('../../src/core/viewer/pageSources', () => sources)

import { foreignPage, pageClipboard, type ClipboardSession } from '../../src/app/pageClipboard.svelte'
import { History } from '../../src/core/session/history.svelte'
import type { Annotation, Explanation } from '../../src/core/session/model'
import { pastePages, type PageHost } from '../../src/core/session/pageCommands'
import { identityPages, type PageEntry } from '../../src/core/session/pages'
import { AnnotationStore } from '../../src/core/session/store.svelte'
import type { PdfDoc } from '../../src/core/viewer/pdfEngine'

function hl(id: string, page: number): Annotation {
  return {
    id, page, sourceRef: `${id}R`, modifiedAt: 't', author: 'a',
    kind: 'highlight', quads: [[0, 1, 1, 1, 0, 0, 1, 0]], color: [1, 1, 0], opacity: 0.4,
  }
}

/** A fake pdf.js page: A4 in the file, /Rotate 90 (pdf.js reports it landscape). */
const sourcePage = {
  rotate: 90,
  view: [0, 0, 595, 842],
  getViewport: () => ({ width: 842, height: 595 }),
}

function doc(): PdfDoc {
  return { numPages: 3, getPage: vi.fn(async () => sourcePage) } as unknown as PdfDoc
}

/** A document of `n` pages with annotation `<id>-<page>` on every page. */
function session(id: string, n = 3) {
  const store = new AnnotationStore()
  store.load(Array.from({ length: n }, (_, p) => hl(`${id}-${p}`, p)))
  const history = new History(store)
  const s = {
    id,
    path: `C:/${id}.pdf`,
    doc: doc(),
    pages: identityPages(n) as PageEntry[],
    store,
    history,
    explanations: Array.from({ length: n }, () => null) as (Explanation | null)[],
    broken: false,
    commitPendingEdit: vi.fn(),
    pastePages: (after: number, pasted: Parameters<typeof pastePages>[2]) => {
      const cmd = pastePages(s as PageHost, after, pasted)
      if (cmd) history.execute(cmd)
    },
  }
  return s satisfies ClipboardSession & { history: History }
}

const ids = (s: ReturnType<typeof session>, page: number) => s.store.byPage(page).map((a) => a.id)

beforeEach(() => {
  pageClipboard.clear()
  sources.pageSourceOf.mockReset().mockResolvedValue('src1')
  sources.pageSourceDoc.mockReset().mockResolvedValue(doc())
})

describe('foreignPage', () => {
  it('keeps the file page rotation, its pdf.js size and its box', () => {
    expect(foreignPage('src1', 2, 180, sourcePage)).toEqual({
      kind: 'foreign', file: 'src1', source: 2, rotate: 180, fileRotate: 90, width: 842, height: 595, box: [0, 0, 595, 842],
    })
  })
})

describe('pageClipboard', () => {
  it('is empty until a page is copied; copying commits an open edit and snapshots the file', () => {
    const a = session('a')
    expect(pageClipboard.count).toBe(0)
    pageClipboard.copy(a, [1])
    expect(pageClipboard.count).toBe(1)
    expect(a.commitPendingEdit).toHaveBeenCalled()
    expect(sources.pageSourceOf).toHaveBeenCalledWith(a.doc, 'C:/a.pdf')
  })

  it('pastes into the same document as a copy of its own page, with copies of its annotations; one undo step', async () => {
    const a = session('a')
    pageClipboard.copy(a, [0])
    await pageClipboard.paste(a, 2)
    expect(a.pages.map((p) => p.kind === 'source' && p.source)).toEqual([0, 1, 2, 0])
    expect(ids(a, 3)).toHaveLength(1)
    expect(ids(a, 3)[0]).not.toBe('a-0')
    expect(sources.pageSourceDoc).not.toHaveBeenCalled()
    a.history.undo()
    expect(a.pages).toHaveLength(3)
    expect(a.store.all()).toHaveLength(3)
  })

  it('pastes into another document as a page of the snapshot, with its annotations and explanation', async () => {
    const a = session('a')
    const b = session('b', 2)
    const explanation = { text: 'about page 2', model: null, createdAt: 't' }
    a.explanations = [null, explanation, null]
    a.pages = [a.pages[0], { kind: 'source', source: 1, rotate: 90 }, a.pages[2]]
    pageClipboard.copy(a, [1])
    await pageClipboard.paste(b, 0)
    expect(sources.pageSourceDoc).toHaveBeenCalledWith('src1')
    expect(b.pages[1]).toEqual({
      kind: 'foreign', file: 'src1', source: 1, rotate: 90, fileRotate: 90, width: 842, height: 595, box: [0, 0, 595, 842],
    })
    expect(b.explanations).toEqual([null, explanation, null])
    expect(b.store.byPage(1)).toHaveLength(1)
    expect(b.store.byPage(1)[0]).toMatchObject({ kind: 'highlight', sourceRef: null, page: 1 })
    expect(ids(b, 2)).toEqual(['b-1'])
  })

  it('pastes what was copied even after the source changed or closed', async () => {
    const a = session('a')
    const b = session('b', 1)
    pageClipboard.copy(a, [2, 0])
    // The source deletes page 0 and saves (a new loaded file), then closes.
    a.pages = a.pages.slice(1)
    a.store.remove('a-0')
    a.doc = doc()
    await pageClipboard.paste(b, 0)
    expect(b.pages.map((p) => p.kind === 'foreign' && p.source)).toEqual([false, 0, 2])
    expect(b.store.all()).toHaveLength(3)
  })

  it('pastes into the source after it reloaded its file as into another document', async () => {
    const a = session('a')
    pageClipboard.copy(a, [0])
    a.doc = doc()
    await pageClipboard.paste(a, 0)
    expect(a.pages[1].kind).toBe('foreign')
  })

  it('keeps empty and pasted pages as they are', async () => {
    const a = session('a', 2)
    const b = session('b', 1)
    const pasted: PageEntry = {
      kind: 'foreign', file: 'src7', source: 3, rotate: 0, fileRotate: 0, width: 1, height: 2, box: [0, 0, 1, 2],
    }
    a.pages = [{ kind: 'blank', width: 10, height: 20, rotate: 0 }, pasted]
    pageClipboard.copy(a, [0, 1])
    expect(sources.pageSourceOf).not.toHaveBeenCalled()
    await pageClipboard.paste(b, 0)
    expect(b.pages.slice(1)).toEqual([{ kind: 'blank', width: 10, height: 20, rotate: 0 }, pasted])
  })

  it('pastes nothing when the target page went away while loading', async () => {
    const a = session('a')
    const b = session('b', 2)
    pageClipboard.copy(a, [0])
    const pending = pageClipboard.paste(b, 1)
    b.pages = b.pages.slice(0, 1)
    await pending
    expect(b.pages).toHaveLength(1)
  })

  it('refuses to copy pages of a document that no longer matches its file', () => {
    const a = session('a')
    a.broken = true
    expect(() => pageClipboard.copy(a, [0])).toThrow()
    expect(pageClipboard.count).toBe(0)
  })

  it('fails the paste when the file could not be read', async () => {
    sources.pageSourceOf.mockRejectedValue(new Error('locked'))
    const a = session('a')
    const b = session('b', 1)
    pageClipboard.copy(a, [0])
    await expect(pageClipboard.paste(b, 0)).rejects.toThrow('locked')
    expect(b.pages).toHaveLength(1)
  })
})
