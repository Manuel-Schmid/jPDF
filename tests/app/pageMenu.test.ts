import { describe, expect, it, vi } from 'vitest'
import { pageFlatten, pageMenuItems } from '../../src/app/pageMenu'
import { History } from '../../src/core/session/history.svelte'
import type { ZOrder } from '../../src/core/session/commands'
import type { Annotation } from '../../src/core/session/model'
import { AnnotationStore } from '../../src/core/session/store.svelte'
import { actionIcons } from '../../src/ui/actionIcons'
import type { MenuItem } from '../../src/ui/ContextMenu.svelte'
import { toasts } from '../../src/ui/toasts.svelte'
import { penButtonAction, rightClickErases } from '../../src/tools/rightClick'

describe('penButtonAction', () => {
  const pen = (button: number, buttons: number) => ({ pointerType: 'pen', button, buttons })
  const erase = (button: 'end' | 'side') => ({ button, action: 'erase' })

  describe('by default (side: lasso, eraser end: eraser)', () => {
    it("erases with the pen's eraser end whatever the tool", () => {
      expect(penButtonAction(pen(5, 32), false)).toEqual(erase('end'))
      expect(penButtonAction(pen(5, 32), true)).toEqual(erase('end'))
      // While it stays down (pointermove: button -1, buttons bit 32).
      expect(penButtonAction(pen(-1, 32), true)).toEqual(erase('end'))
    })

    it("lassoes with the pen's side button whatever the tool", () => {
      expect(penButtonAction(pen(2, 2), false)).toEqual({ button: 'side', action: 'lasso' })
      expect(penButtonAction(pen(2, 2), true)).toEqual({ button: 'side', action: 'lasso' })
    })

    it('leaves the pen tip, the mouse and touch alone', () => {
      expect(penButtonAction(pen(0, 1), true)).toBeNull()
      expect(penButtonAction({ pointerType: 'mouse', button: 2, buttons: 2 }, true)).toBeNull()
      expect(penButtonAction({ pointerType: 'mouse', button: 5, buttons: 32 }, true)).toBeNull()
      expect(penButtonAction({ pointerType: 'touch', button: 2, buttons: 2 }, true)).toBeNull()
    })
  })

  it('maps each button to its configured action, with every tool', () => {
    const map = { side: 'lasso', end: 'none' } as const
    for (const textSelecting of [false, true]) {
      expect(penButtonAction(pen(2, 2), textSelecting, map)).toEqual({
        button: 'side',
        action: 'lasso',
      })
      expect(penButtonAction(pen(5, 32), textSelecting, map)).toEqual({
        button: 'end',
        action: 'none',
      })
      expect(penButtonAction(pen(2, 2), textSelecting, { side: 'eraser', end: 'lasso' })).toEqual(
        erase('side'),
      )
      expect(penButtonAction(pen(5, 32), textSelecting, { side: 'eraser', end: 'lasso' })).toEqual({
        button: 'end',
        action: 'lasso',
      })
    }
  })

  it('a side button on auto erases in text-selecting tools only', () => {
    const auto = { side: 'auto', end: 'eraser' } as const
    expect(penButtonAction(pen(2, 2), true, auto)).toEqual(erase('side'))
    // Other tools: the temporary eraser or the page menu, like the right mouse button.
    expect(penButtonAction(pen(2, 2), false, auto)).toBeNull()
  })

  it('an eraser end on auto erases', () => {
    expect(penButtonAction(pen(5, 32), false, { side: 'auto', end: 'auto' })).toEqual(erase('end'))
  })

  describe("'Eraser on text' set to unmark", () => {
    const unmark = (button: 'end' | 'side') => ({ button, action: 'unmark' })

    it('an erasing button unmarks with a text-selecting tool', () => {
      expect(
        penButtonAction(pen(5, 32), true, { side: 'lasso', end: 'eraser', onText: 'unmark' }),
      ).toEqual(unmark('end'))
      expect(
        penButtonAction(pen(-1, 32), true, { side: 'lasso', end: 'eraser', onText: 'unmark' }),
      ).toEqual(unmark('end'))
      expect(
        penButtonAction(pen(2, 2), true, { side: 'eraser', end: 'lasso', onText: 'unmark' }),
      ).toEqual(unmark('side'))
      // The side button on Auto erases with text tools, so it unmarks too.
      expect(
        penButtonAction(pen(2, 2), true, { side: 'auto', end: 'eraser', onText: 'unmark' }),
      ).toEqual(unmark('side'))
    })

    it('other tools keep erasing (or the right-button behaviour on Auto)', () => {
      const map = { side: 'auto', end: 'eraser', onText: 'unmark' } as const
      expect(penButtonAction(pen(5, 32), false, map)).toEqual(erase('end'))
      expect(penButtonAction(pen(2, 2), false, map)).toBeNull()
    })

    it('buttons mapped to Lasso or Nothing keep their action', () => {
      const map = { side: 'lasso', end: 'none', onText: 'unmark' } as const
      expect(penButtonAction(pen(2, 2), true, map)).toEqual({ button: 'side', action: 'lasso' })
      expect(penButtonAction(pen(5, 32), true, map)).toEqual({ button: 'end', action: 'none' })
    })

    it('erase (the default) erases as before', () => {
      expect(
        penButtonAction(pen(5, 32), true, { side: 'lasso', end: 'eraser', onText: 'erase' }),
      ).toEqual(erase('end'))
      expect(penButtonAction(pen(5, 32), true)).toEqual(erase('end'))
    })
  })

  it('never maps the mouse, whatever the map', () => {
    expect(
      penButtonAction({ pointerType: 'mouse', button: 2, buttons: 2 }, false, {
        side: 'lasso',
        end: 'lasso',
      }),
    ).toBeNull()
  })
})

describe('rightClickErases', () => {
  it('erases with the drawing tools: pen, text box, shape, freehand marker, eraser', () => {
    expect(rightClickErases('pen', {})).toBe(true)
    expect(rightClickErases('text', {})).toBe(true)
    expect(rightClickErases('shape', {})).toBe(true)
    expect(rightClickErases('eraser', {})).toBe(true)
    expect(rightClickErases('marker', { mode: 'freehand' })).toBe(true)
  })

  it('opens the page menu instead with select, lasso and the text-selection marker', () => {
    expect(rightClickErases('select', {})).toBe(false)
    expect(rightClickErases('lasso', {})).toBe(false)
    expect(rightClickErases('marker', { mode: 'text' })).toBe(false)
    expect(rightClickErases('marker', undefined)).toBe(false)
  })

  it('SmartMark text mode erases marker strokes only (text is unmarked instead)', () => {
    expect(rightClickErases('marker', { mode: 'text', smartMark: true })).toBe('markerStrokes')
    expect(rightClickErases('marker', { mode: 'text', smartMark: false })).toBe(false)
    expect(rightClickErases('marker', { mode: 'freehand', smartMark: true })).toBe(true)
  })

  it('opens the page menu for unknown or no tool', () => {
    expect(rightClickErases('future', {})).toBe(false)
    expect(rightClickErases(null, null)).toBe(false)
  })
})

function actions(canDelete = true) {
  return {
    duplicatePage: vi.fn(),
    deletePage: vi.fn(),
    insertBlankPage: vi.fn(async () => {}),
    rotatePage: vi.fn(async () => {}),
    canDeletePage: () => canDelete,
  }
}

/** The items with each group's items after its row. */
const all = (items: MenuItem[]): MenuItem[] =>
  items.flatMap((i) => (i.items ? [i, ...i.items] : [i]))
const item = (items: MenuItem[], label: string) => all(items).find((i) => i.label === label)!

describe('pageMenuItems', () => {
  it('lists the page actions for the page that was right-clicked (1-based)', () => {
    expect(pageMenuItems(3, actions()).map((i) => i.label)).toEqual([
      'Insert image',
      'Insert empty page after page 3',
      'Duplicate page 3',
      'Rotate right',
      'Rotate left',
      'Delete page 3',
    ])
  })

  it('marks delete as dangerous', () => {
    expect(item(pageMenuItems(1, actions()), 'Delete page 1').danger).toBe(true)
  })

  it('runs the page operation on the clicked page (0-based)', () => {
    const a = actions()
    const items = pageMenuItems(3, a)
    item(items, 'Duplicate page 3').run()
    item(items, 'Delete page 3').run()
    item(items, 'Insert empty page after page 3').run()
    item(items, 'Rotate right').run()
    item(items, 'Rotate left').run()
    expect(a.duplicatePage).toHaveBeenCalledWith(2)
    expect(a.deletePage).toHaveBeenCalledWith(2)
    expect(a.insertBlankPage).toHaveBeenCalledWith(2)
    expect(a.rotatePage.mock.calls).toEqual([
      [2, 90],
      [2, -90],
    ])
  })

  it('disables delete when only one page is left', () => {
    expect(item(pageMenuItems(1, actions(false)), 'Delete page 1').disabled).toBe(true)
    expect(item(pageMenuItems(1, actions(true)), 'Delete page 1').disabled).toBeFalsy()
  })

  it('reports a failed page operation with a toast', async () => {
    const a = actions()
    a.rotatePage.mockRejectedValue(new Error('boom'))
    const err = vi.spyOn(console, 'error').mockImplementation(() => {})
    item(pageMenuItems(1, a), 'Rotate right').run()
    await vi.waitFor(() => expect(toasts.items.at(-1)?.message).toBe('Could not rotate the page'))
    err.mockRestore()
  })

  it('Insert image is disabled without a clipboard image', () => {
    expect(item(pageMenuItems(2, actions()), 'Insert image').disabled).toBe(true)
    const insert = vi.fn()
    const i = item(pageMenuItems(2, actions(), { image: null, insert }), 'Insert image')
    expect(i.disabled).toBe(true)
  })

  it('Insert image is enabled with a clipboard image and inserts that image', () => {
    const image = { width: 1, height: 1, rgba: new Uint8Array(4) }
    const insert = vi.fn(async () => {})
    const a = actions()
    const i = item(pageMenuItems(2, a, { image, insert }), 'Insert image')
    expect(i.disabled).toBe(false)
    i.run()
    expect(insert).toHaveBeenCalledWith(image)
    expect(
      Object.values(a).filter((f) => typeof f === 'function' && 'mock' in f && f.mock.calls.length),
    ).toEqual([])
  })

  it('offers "Paste annotation" after Insert image only while annotations can be pasted', () => {
    const insert = vi.fn()
    const labels = (paste: Parameters<typeof pageMenuItems>[2]) =>
      pageMenuItems(2, actions(), paste).map((i) => i.label)
    expect(
      labels({ image: null, insert, annotations: 0, pasteAnnotations: vi.fn() }),
    ).not.toContain('Paste annotation')
    expect(
      labels({ image: null, insert, annotations: 1, pasteAnnotations: vi.fn() }).slice(0, 2),
    ).toEqual(['Insert image', 'Paste annotation'])
    expect(labels({ image: null, insert, annotations: 3, pasteAnnotations: vi.fn() })).toContain(
      'Paste 3 annotations',
    )
  })

  it('"Paste annotation" pastes, and reports a failure with a toast', async () => {
    const pasteAnnotations = vi.fn()
    const i = item(
      pageMenuItems(1, actions(), {
        image: null,
        insert: vi.fn(),
        annotations: 1,
        pasteAnnotations,
      }),
      'Paste annotation',
    )
    expect(i.icon).toBe(actionIcons.paste)
    i.run()
    expect(pasteAnnotations).toHaveBeenCalledOnce()
    const err = vi.spyOn(console, 'error').mockImplementation(() => {})
    const failing = vi.fn(() => {
      throw new Error('boom')
    })
    item(
      pageMenuItems(1, actions(), {
        image: null,
        insert: vi.fn(),
        annotations: 1,
        pasteAnnotations: failing,
      }),
      'Paste annotation',
    ).run()
    await vi.waitFor(() => expect(toasts.items.at(-1)?.message).toBe('Could not paste'))
    err.mockRestore()
  })

  it('reports a failed insert with a toast', async () => {
    const insert = vi.fn(async () => {
      throw new Error('boom')
    })
    const err = vi.spyOn(console, 'error').mockImplementation(() => {})
    item(
      pageMenuItems(1, actions(), {
        image: { width: 1, height: 1, rgba: new Uint8Array(4) },
        insert,
      }),
      'Insert image',
    ).run()
    await vi.waitFor(() => expect(toasts.items.at(-1)?.message).toBe('Could not insert the image'))
    err.mockRestore()
  })
})

describe('pageMenuItems flatten and icons', () => {
  const flatten = (selected: number, onPage: number) => ({
    selected,
    onPage,
    flattenSelection: vi.fn(),
    flattenPage: vi.fn(),
  })

  it('offers flattening before delete; with a selection on the page, both in a Flatten submenu', () => {
    expect(
      pageMenuItems(2, actions(), undefined, flatten(0, 3))
        .map((i) => i.label)
        .slice(-2),
    ).toEqual(['Flatten all annotations on page 2', 'Delete page 2'])
    const items = pageMenuItems(2, actions(), undefined, flatten(2, 3))
    expect(items.map((i) => i.label).slice(-2)).toEqual(['Flatten', 'Delete page 2'])
    expect(item(items, 'Flatten').icon).toBe(actionIcons.flatten)
    expect(item(items, 'Flatten').items!.map((i) => i.label)).toEqual([
      'Flatten selection',
      'Flatten all annotations on page 2',
    ])
  })

  it('runs the flatten actions; "Flatten all" is disabled on a page without annotations', () => {
    const f = flatten(1, 2)
    const items = pageMenuItems(1, actions(), undefined, f)
    item(items, 'Flatten selection').run()
    item(items, 'Flatten all annotations on page 1').run()
    expect(f.flattenSelection).toHaveBeenCalledOnce()
    expect(f.flattenPage).toHaveBeenCalledOnce()
    expect(
      item(
        pageMenuItems(1, actions(), undefined, flatten(0, 0)),
        'Flatten all annotations on page 1',
      ).disabled,
    ).toBe(true)
  })

  it('gives every item its action icon, the same one wherever the action appears', () => {
    const items = pageMenuItems(3, actions(), undefined, flatten(1, 1))
    expect(all(items).every((i) => i.icon)).toBe(true)
    expect(item(items, 'Insert image').icon).toBe(actionIcons.insertImage)
    expect(item(items, 'Insert empty page after page 3').icon).toBe(actionIcons.insertPage)
    expect(item(items, 'Duplicate page 3').icon).toBe(actionIcons.duplicate)
    expect(item(items, 'Rotate right').icon).toBe(actionIcons.rotateRight)
    expect(item(items, 'Rotate left').icon).toBe(actionIcons.rotateLeft)
    expect(item(items, 'Flatten selection').icon).toBe(actionIcons.flatten)
    expect(item(items, 'Flatten all annotations on page 3').icon).toBe(actionIcons.flatten)
    expect(item(items, 'Delete page 3').icon).toBe(actionIcons.delete)
  })
})

describe('pageFlatten', () => {
  const ink = (id: string, page: number, flattened = false): Annotation => ({
    id,
    page,
    sourceRef: null,
    modifiedAt: 't',
    author: 'A',
    kind: 'ink',
    strokes: [
      [
        [0, 0],
        [1, 1],
      ],
    ],
    color: [1, 0, 0],
    width: 1,
    opacity: 1,
    blend: 'normal',
    role: 'pen',
    ...(flattened ? { flattened: true as const } : {}),
  })

  function session() {
    const store = new AnnotationStore()
    store.load([ink('a', 0), ink('b', 0), ink('done', 0, true), ink('other', 1)])
    return { store, history: new History(store) }
  }

  it('counts the selected and editable annotations of the page only', () => {
    const f = pageFlatten(session(), ['a', 'other', 'done'], 1)
    expect(f.selected).toBe(1)
    expect(f.onPage).toBe(2)
  })

  it('flattens the selection on the page, or all of its annotations, one undo step each', () => {
    const s = session()
    pageFlatten(s, ['a', 'other'], 1).flattenSelection()
    expect(
      s.store
        .all()
        .filter((a) => a.flattened)
        .map((a) => a.id),
    ).toEqual(['a', 'done'])
    pageFlatten(s, [], 1).flattenPage()
    expect(s.store.byPage(0).every((a) => a.flattened)).toBe(true)
    expect(s.store.get('other')!.flattened).toBeUndefined()
    s.history.undo()
    s.history.undo()
    expect(
      s.store
        .all()
        .filter((a) => a.flattened)
        .map((a) => a.id),
    ).toEqual(['done'])
  })
})

describe('pageMenuItems for a right-clicked selection', () => {
  const selection = (count: number, canRestack = (_how: ZOrder) => true) => ({
    count,
    duplicate: vi.fn(),
    copy: vi.fn(),
    cut: vi.fn(),
    restack: vi.fn(),
    canRestack,
    flatten: vi.fn(),
    delete: vi.fn(),
  })
  const flatten = { selected: 1, onPage: 2, flattenSelection: vi.fn(), flattenPage: vi.fn() }

  it('rows that a shortcut also runs name it, for the menu to show', () => {
    const paste = { image: null, insert: vi.fn(), annotations: 1, pasteAnnotations: vi.fn() }
    const a = { ...actions(), isBookmarked: () => false, toggleBookmarks: vi.fn() }
    const items = pageMenuItems(2, a, paste, flatten, selection(1))
    expect(items.filter((i) => i.shortcut).map((i) => [i.label, i.shortcut])).toEqual([
      ['Duplicate', 'edit.duplicate'],
      ['Copy', 'edit.copy'],
      ['Cut', 'edit.cut'],
      ['Delete', 'edit.delete'],
      ['Paste annotation', 'edit.paste'],
      ['Bookmark page 2', 'page.bookmark'],
    ])
  })

  it('puts the selection actions first, then a divider and the page actions', () => {
    const items = pageMenuItems(2, actions(), undefined, flatten, selection(1))
    expect(items.map((i) => i.label)).toEqual([
      'Duplicate',
      'Copy',
      'Cut',
      'Arrange',
      'Flatten',
      'Delete',
      'Insert image',
      'Insert empty page after page 2',
      'Duplicate page 2',
      'Rotate right',
      'Rotate left',
      'Flatten all annotations on page 2',
      'Delete page 2',
    ])
    expect(items.filter((i) => i.separatorBefore).map((i) => i.label)).toEqual([
      'Arrange',
      'Flatten',
      'Insert image',
    ])
    // The stacking orders share one row.
    expect(item(items, 'Arrange').icon).toBe(actionIcons.arrange)
    expect(item(items, 'Arrange').items!.map((i) => i.label)).toEqual([
      'Bring to front',
      'Bring forward',
      'Send backward',
      'Send to back',
    ])
    expect(item(items, 'Delete').danger).toBe(true)
    expect(item(items, 'Duplicate').icon).toBe(actionIcons.duplicate)
    expect(item(items, 'Copy').icon).toBe(actionIcons.copy)
    expect(item(items, 'Cut').icon).toBe(actionIcons.cut)
    expect(item(items, 'Flatten').icon).toBe(actionIcons.flatten)
    expect(item(items, 'Delete').icon).toBe(actionIcons.delete)
  })

  it('names the count for a group and runs the selection actions', () => {
    const s = selection(3)
    const items = pageMenuItems(1, actions(), undefined, undefined, s)
    item(items, 'Duplicate 3 annotations').run()
    item(items, 'Copy 3 annotations').run()
    item(items, 'Cut 3 annotations').run()
    item(items, 'Flatten 3 annotations').run()
    item(items, 'Delete 3 annotations').run()
    expect(
      [s.duplicate, s.copy, s.cut, s.flatten, s.delete].map((f) => f.mock.calls.length),
    ).toEqual([1, 1, 1, 1, 1])
  })

  it('restacks the selection; an order change that would move nothing is disabled', () => {
    const s = selection(2, (how) => how !== 'front')
    const items = pageMenuItems(1, actions(), undefined, undefined, s)
    expect(item(items, 'Bring to front').disabled).toBe(true)
    expect(item(items, 'Send to back').disabled).toBe(false)
    expect(item(items, 'Bring to front').icon).toBe(actionIcons.bringToFront)
    expect(item(items, 'Send to back').icon).toBe(actionIcons.sendToBack)
    item(items, 'Bring forward').run()
    item(items, 'Send to back').run()
    expect(s.restack.mock.calls).toEqual([['forward'], ['back']])
  })

  it('has no divider without a selection', () => {
    expect(pageMenuItems(1, actions()).some((i) => i.separatorBefore)).toBe(false)
  })
})

describe('pageMenuItems explanations', () => {
  function withExplanations(has: boolean) {
    return {
      ...actions(),
      hasExplanation: vi.fn(() => has),
      addExplanation: vi.fn(),
      removeExplanation: vi.fn(),
    }
  }

  it('offers "Add explanation field" for a page without one', async () => {
    const a = withExplanations(false)
    const item = pageMenuItems(2, a).find((i) => i.label === 'Add explanation field')!
    expect(item.icon).toBe(actionIcons.addExplanation)
    item.run()
    await vi.waitFor(() => expect(a.addExplanation).toHaveBeenCalledWith(1))
    expect(pageMenuItems(2, a).some((i) => i.label === 'Remove explanation')).toBe(false)
  })

  it('offers "Remove explanation" for a page with one', async () => {
    const a = withExplanations(true)
    const item = pageMenuItems(3, a).find((i) => i.label === 'Remove explanation')!
    item.run()
    await vi.waitFor(() => expect(a.removeExplanation).toHaveBeenCalledWith(2))
  })

  it('with AI on, a page without one also offers "Generate explanation with AI", disabled while a run is going', () => {
    const a = withExplanations(false)
    const generate = vi.fn()
    const items = pageMenuItems(2, a, undefined, undefined, undefined, { generate, busy: false })
    // Both in an Explanation submenu before Delete page, Generate first.
    const group = items.at(-2)!
    expect(group.label).toBe('Explanation')
    expect(group.icon).toBe(actionIcons.explanation)
    expect(group.items!.map((i) => i.label)).toEqual([
      'Generate explanation with AI',
      'Add explanation field',
    ])
    const gen = item(items, 'Generate explanation with AI')
    expect(gen.icon).toBe(actionIcons.generateExplanation)
    gen.run()
    expect(generate).toHaveBeenCalledWith(1)
    const busy = pageMenuItems(2, a, undefined, undefined, undefined, { generate, busy: true })
    expect(item(busy, 'Generate explanation with AI').disabled).toBe(true)
    // Not for a page that has one (its field regenerates), nor with AI off.
    expect(
      all(
        pageMenuItems(2, withExplanations(true), undefined, undefined, undefined, {
          generate,
          busy: false,
        }),
      ).some((i) => i.label === 'Generate explanation with AI'),
    ).toBe(false)
    expect(all(pageMenuItems(2, a)).some((i) => i.label === 'Generate explanation with AI')).toBe(
      false,
    )
  })

  it('with selected text and AI on, "Explain selected text" comes first, disabled while a run is going', () => {
    const a = withExplanations(true)
    const explainText = vi.fn()
    const items = pageMenuItems(4, a, undefined, undefined, undefined, {
      generate: vi.fn(),
      busy: false,
      explainText,
    })
    expect(items[0].label).toBe('Explain selected text')
    expect(items[0].icon).toBe(actionIcons.generateExplanation)
    expect(items[1].separatorBefore).toBe(true)
    items[0].run()
    expect(explainText).toHaveBeenCalledWith(3)
    const busy = pageMenuItems(4, a, undefined, undefined, undefined, {
      generate: vi.fn(),
      busy: true,
      explainText,
    })
    expect(busy[0].disabled).toBe(true)
    // Nothing selected (or AI off): no item.
    expect(
      pageMenuItems(4, a, undefined, undefined, undefined, { generate: vi.fn(), busy: false }).some(
        (i) => i.label === 'Explain selected text',
      ),
    ).toBe(false)
  })

  it('has no explanation item when the actions do not support them', () => {
    expect(pageMenuItems(1, actions()).some((i) => /explanation/i.test(i.label))).toBe(false)
  })
})

describe('pageMenuItems page clipboard', () => {
  const clipboard = (count: number) => ({ count, copy: vi.fn(), paste: vi.fn() })
  const labels = (count: number) =>
    pageMenuItems(3, actions(), undefined, undefined, undefined, undefined, clipboard(count)).map(
      (i) => i.label,
    )

  it('offers "Copy page" after "Duplicate page", and "Paste" only while pages are copied', () => {
    expect(labels(0).slice(2, 4)).toEqual(['Duplicate page 3', 'Copy page 3'])
    expect(labels(0)).not.toContain('Paste page after page 3')
    expect(labels(1).slice(2, 5)).toEqual([
      'Duplicate page 3',
      'Copy page 3',
      'Paste page after page 3',
    ])
    expect(labels(2)).toContain('Paste 2 pages after page 3')
  })

  it('copies the clicked page and pastes after it (0-based)', () => {
    const c = clipboard(1)
    const items = pageMenuItems(3, actions(), undefined, undefined, undefined, undefined, c)
    item(items, 'Copy page 3').run()
    item(items, 'Paste page after page 3').run()
    expect(c.copy).toHaveBeenCalledWith(2)
    expect(c.paste).toHaveBeenCalledWith(2)
    expect(item(items, 'Copy page 3').icon).toBe(actionIcons.copyPage)
    expect(item(items, 'Paste page after page 3').icon).toBe(actionIcons.pastePage)
  })

  it('reports a failed paste with a toast', async () => {
    const c = clipboard(1)
    c.paste.mockRejectedValue(new Error('gone'))
    const err = vi.spyOn(console, 'error').mockImplementation(() => {})
    item(
      pageMenuItems(1, actions(), undefined, undefined, undefined, undefined, c),
      'Paste page after page 1',
    ).run()
    await vi.waitFor(() => expect(toasts.items.at(-1)?.message).toBe('Could not paste the page'))
    err.mockRestore()
  })
})

describe('pageMenuItems bookmarks', () => {
  function withBookmarks(on: boolean) {
    return { ...actions(), isBookmarked: vi.fn(() => on), toggleBookmarks: vi.fn() }
  }

  it('offers "Bookmark page N" for a page without one, and "Remove bookmark" for a bookmarked page', async () => {
    const a = withBookmarks(false)
    const add = pageMenuItems(2, a).find((i) => i.label === 'Bookmark page 2')!
    expect(add.icon).toBe(actionIcons.bookmark)
    add.run()
    await vi.waitFor(() => expect(a.toggleBookmarks).toHaveBeenCalledWith([1]))
    const b = withBookmarks(true)
    const remove = pageMenuItems(3, b).find((i) => i.label === 'Remove bookmark')!
    expect(remove.icon).toBe(actionIcons.removeBookmark)
    remove.run()
    await vi.waitFor(() => expect(b.toggleBookmarks).toHaveBeenCalledWith([2]))
  })

  it('has no bookmark item without bookmark actions', () => {
    expect(pageMenuItems(1, actions()).some((i) => /bookmark/i.test(i.label))).toBe(false)
  })
})
