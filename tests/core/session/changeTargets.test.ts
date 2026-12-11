import { describe, expect, it } from 'vitest'
import { setBookmarks } from '../../../src/core/session/bookmarks'
import {
  addAnnotations, addAnnotationsAbove, deleteAnnotations, flattenAnnotations, mergeAnnotations, reorderAnnotations,
  updateAnnotation, updateAnnotations,
} from '../../../src/core/session/commands'
import { setExplanations, type ExplanationHost } from '../../../src/core/session/explanations'
import { History, type ChangeTarget, type Command } from '../../../src/core/session/history.svelte'
import type { Annotation } from '../../../src/core/session/model'
import {
  deletePage, deletePages, duplicatePage, duplicatePages, insertBlankPage, pastePages, rotatePage, rotatePages,
  type PageHost,
} from '../../../src/core/session/pageCommands'
import { identityPages } from '../../../src/core/session/pages'
import { AnnotationStore } from '../../../src/core/session/store.svelte'

function hl(id: string, page: number, opacity = 0.4): Annotation {
  return {
    id, page, sourceRef: null, modifiedAt: '2026-01-01T00:00:00Z', author: 'a',
    kind: 'highlight', quads: [[0, 1, 1, 1, 0, 0, 1, 0]], color: [1, 1, 0], opacity,
  }
}

const annotations = (c: Command, phase: 'undo' | 'redo') =>
  (c.targets?.(phase) ?? []).map((t) => (t.kind === 'annotation' ? t.annotation : t))
const pages = (c: Command | null, phase: 'undo' | 'redo') =>
  (c?.targets?.(phase) ?? []).map((t: ChangeTarget) => (t.kind === 'page' ? t.page : t))

describe('annotation command targets', () => {
  const a = hl('a', 0), b = hl('b', 2)

  it('add, add above and delete show the annotations on undo and redo', () => {
    for (const c of [addAnnotations([a, b]), addAnnotationsAbove('x', [a, b]), deleteAnnotations([a, b])]) {
      expect(annotations(c, 'undo')).toEqual([a, b])
      expect(annotations(c, 'redo')).toEqual([a, b])
    }
  })

  it('an edit shows `before` on undo and `after` on redo (a cross-page move too)', () => {
    const moved = { ...a, page: 3 }
    const c = updateAnnotation(a, moved)
    expect(annotations(c, 'undo')).toEqual([a])
    expect(annotations(c, 'redo')).toEqual([moved])
  })

  it('composite steps (multi-edit, flatten, merge) show every part', () => {
    const a2 = { ...a, opacity: 1 }, b2 = { ...b, opacity: 1 }
    const multi = updateAnnotations('Move', [{ before: a, after: a2 }, { before: b, after: b2 }])
    expect(annotations(multi, 'undo')).toEqual([a, b])
    expect(annotations(multi, 'redo')).toEqual([a2, b2])
    expect(annotations(flattenAnnotations([a], 't'), 'redo')).toEqual([{ ...a, flattened: true, modifiedAt: 't' }])
    const merged = mergeAnnotations(a, a2, [b])
    expect(annotations(merged, 'undo')).toEqual([b, a])
    expect(annotations(merged, 'redo')).toEqual([b, a2])
  })

  it('reordering shows the restacked annotations', () => {
    expect(annotations(reorderAnnotations([a], 'front'), 'undo')).toEqual([a])
  })
})

describe('page command targets', () => {
  const host = (): PageHost => ({ pages: identityPages(5) })

  it('single-page operations show the page they changed', () => {
    expect(pages(duplicatePage(host(), 1), 'redo')).toEqual([2])
    expect(pages(duplicatePage(host(), 1), 'undo')).toEqual([2])
    expect(pages(deletePage(host(), 4), 'redo')).toEqual([4])
    expect(pages(deletePage(host(), 4), 'undo')).toEqual([4])
    expect(pages(insertBlankPage(host(), 2, { width: 1, height: 1, rotate: 0 }), 'redo')).toEqual([3])
    expect(pages(rotatePage(host(), 3, 90, 0), 'undo')).toEqual([3])
  })

  it('multi-page operations show every page they changed', () => {
    expect(pages(duplicatePages(host(), [0, 2]), 'redo')).toEqual([3, 4])
    expect(pages(duplicatePages(host(), [0, 2]), 'undo')).toEqual([0, 2])
    const pasted = { entry: { kind: 'blank' as const, width: 1, height: 1, rotate: 0 }, annotations: [], explanation: null }
    expect(pages(pastePages(host(), 1, [pasted, pasted]), 'redo')).toEqual([2, 3])
    // Redone: where each page was removed (pages 1 and 3 → the pages now at 1 and 2).
    expect(pages(deletePages(host(), [1, 3]), 'redo')).toEqual([1, 2])
    expect(pages(deletePages(host(), [1, 3]), 'undo')).toEqual([1, 3])
    expect(pages(rotatePages(host(), [{ i: 1, fileRotation: 0 }, { i: 4, fileRotation: 0 }], 90), 'redo')).toEqual([1, 4])
  })

  it('targets stay right through a real undo/redo', () => {
    const h = host()
    const history = new History(new AnnotationStore())
    history.execute(deletePage(h, 2)!)
    expect(history.nextUndo?.label).toBe('Delete page')
    history.undo()
    expect(history.nextUndo).toBeUndefined()
    expect(pages(history.nextRedo!, 'redo')).toEqual([2])
  })
})

describe('explanation and bookmark targets', () => {
  it('an explanation edit shows each edited field, also those a generation added', () => {
    const h: ExplanationHost = { explanations: [null, null, null] }
    const c = setExplanations(h, new Map([[0, null]]))
    c.do(new AnnotationStore())
    c.extend(2, { text: 't', model: 'm', createdAt: 'c' })
    expect(c.targets?.('undo')).toEqual([{ kind: 'explanation', page: 0 }, { kind: 'explanation', page: 2 }])
  })

  it('a bookmark toggle shows its pages', () => {
    expect(pages(setBookmarks({ bookmarks: [false, false] }, new Map([[1, true]]), 'Bookmark'), 'undo')).toEqual([1])
  })
})
