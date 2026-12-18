import type { ClipboardImage } from '../core/ipc/clipboard'
import { flattenAnnotations, Z_ORDER_LABELS, type ZOrder } from '../core/session/commands'
import type { History } from '../core/session/history.svelte'
import { isEditable, type Annotation } from '../core/session/model'
import type { AnnotationStore } from '../core/session/store.svelte'
import { actionIcons } from '../ui/actionIcons'
import { menuGroup, type MenuItem } from '../ui/ContextMenu.svelte'
import { toasts } from '../ui/toasts.svelte'

/** The page operations of a document (DocumentSession); pages are 0-based. */
export interface PageMenuActions {
  duplicatePage(i: number): void
  deletePage(i: number): void
  insertBlankPage(i: number): Promise<void>
  rotatePage(i: number, delta: 90 | -90): Promise<void>
  canDeletePage(): boolean
  /** Explanation fields (optional: without them the menu has no explanation item). */
  hasExplanation?(i: number): boolean
  addExplanation?(i: number): void
  removeExplanation?(i: number): void
  /** Page bookmarks (optional: without them the menu has no bookmark item). */
  isBookmarked?(i: number): boolean
  toggleBookmarks?(indices: number[]): void
}

/** Pasting onto the page: the clipboard image ("Insert image") and copied annotations ("Paste annotation"). */
export interface PageMenuPaste {
  /** The clipboard image read when the menu opened; null while unknown or when there is none. */
  image: ClipboardImage | null
  insert(image: ClipboardImage): void | Promise<void>
  /** Annotations a paste would add (copied or cut in the app, still current); the item shows only when > 0. */
  annotations?: number
  /** Pastes them where the page was right-clicked. */
  pasteAnnotations?(): void | Promise<unknown>
}

/** Flattening annotations of the page into its content (on the next save). */
export interface PageMenuFlatten {
  /** Selected annotations on the page; the "Flatten selection" item shows only when > 0. */
  selected: number
  /** Editable annotations on the page; "Flatten all" is disabled without any. */
  onPage: number
  flattenSelection(): void | Promise<void>
  flattenPage(): void | Promise<void>
}

/**
 * Flattening for the page menu of `page` (1-based): the selected and all
 * editable annotations on that page, each flattened as one undo step (the
 * selection then drops them, see ToolRouter.pruneSelection).
 */
export function pageFlatten(
  session: { store: AnnotationStore; history: History },
  selection: readonly string[],
  page: number,
): PageMenuFlatten {
  const onPage = session.store.byPage(page - 1).filter(isEditable)
  const ids = new Set(selection)
  const selected = onPage.filter((a) => ids.has(a.id))
  const run = (list: Annotation[]) => {
    if (list.length > 0) session.history.execute(flattenAnnotations(list))
  }
  return {
    selected: selected.length,
    onPage: onPage.length,
    flattenSelection: () => run(selected),
    flattenPage: () => run(onPage),
  }
}

/** AI explanations for the page menu (only while AI features are on). */
export interface PageMenuAi {
  /** Generates the explanation of page `i` (0-based) alone. */
  generate(i: number): void
  /** A generation of the document is running: the item is disabled. */
  busy: boolean
  /**
   * Explains the text selected on the page (0-based `i`), when text was
   * selected as the menu opened ("Explain selected text").
   */
  explainText?(i: number): void
}

/** Copying pages to the app's page clipboard and pasting them (see pageClipboard). */
export interface PageMenuClipboard {
  copy(i: number): void
  /** Pages on the clipboard; "Paste page" shows only when > 0. */
  count: number
  /** Pastes the clipboard's pages after page `i` (0-based). */
  paste(i: number): void | Promise<unknown>
}

/** The selection that was right-clicked: its actions head the menu. */
export interface PageMenuSelection {
  /** Number of selected annotations. */
  count: number
  duplicate(): void | Promise<unknown>
  /** Copies the selection to the app's clipboard (Ctrl+C). */
  copy(): void | Promise<unknown>
  /** Copies the selection, then deletes it (Ctrl+X). */
  cut(): void | Promise<unknown>
  /** Changes the selection's stacking order; its item is disabled while `canRestack(how)` is false. */
  restack(how: ZOrder): void | Promise<unknown>
  canRestack(how: ZOrder): boolean
  flatten(): void | Promise<unknown>
  delete(): void | Promise<unknown>
}

const Z_ORDER_ITEMS: { how: ZOrder; icon: MenuItem['icon'] }[] = [
  { how: 'front', icon: actionIcons.bringToFront },
  { how: 'forward', icon: actionIcons.bringForward },
  { how: 'backward', icon: actionIcons.sendBackward },
  { how: 'back', icon: actionIcons.sendToBack },
]

/**
 * Items of the page context menu (right-click with select, lasso or
 * the text-selection marker) for `page` (1-based) of the document `actions`
 * belongs to. The selection's stacking orders share one "Arrange" row, the
 * two flatten actions one "Flatten" row and the ways to add an explanation
 * one "Explanation" row, each opening a submenu (see menuGroup). Each operation is one undo step. "Insert image" pastes the
 * clipboard image (`paste`); it is disabled while there is none. "Paste
 * annotation" pastes copied annotations where the page was clicked, while
 * there are any. With
 * `flatten`, the selection or all annotations of the page can be flattened.
 * With `selection` (the click was on it), its actions come first, then a
 * divider, then the page actions ("Flatten selection" is then left out).
 * With `ai`, a page without an explanation also offers "Generate explanation",
 * and selected text "Explain selected text" (first, as it is about what was
 * just selected). With `clipboard`, the page can be copied, and pages copied
 * before pasted after it.
 */
export function pageMenuItems(
  page: number,
  actions: PageMenuActions,
  paste?: PageMenuPaste,
  flatten?: PageMenuFlatten,
  selection?: PageMenuSelection,
  ai?: PageMenuAi,
  clipboard?: PageMenuClipboard,
): MenuItem[] {
  const i = page - 1
  /** Runs an operation; a failure is reported to the user, never thrown. */
  const attempt = (what: string, op: () => void | Promise<unknown>, failure = `Could not ${what} the page`) => () => {
    const fail = (e: unknown) => {
      console.error(`Could not ${what} page ${page}`, e)
      toasts.show(failure, 'error')
    }
    try {
      void Promise.resolve(op()).catch(fail)
    } catch (e) {
      fail(e)
    }
  }
  const flattenItems: MenuItem[] = !flatten
    ? []
    : [
        ...(flatten.selected > 0 && !selection
          ? [
              {
                label: 'Flatten selection',
                icon: actionIcons.flatten,
                run: attempt('flatten the selection on', flatten.flattenSelection, 'Could not flatten the selection'),
              },
            ]
          : []),
        {
          label: `Flatten all annotations on page ${page}`,
          icon: actionIcons.flatten,
          disabled: flatten.onPage === 0,
          run: attempt('flatten the annotations on', flatten.flattenPage, 'Could not flatten the annotations'),
        },
      ]
  const n = selection?.count ?? 0
  /** "Delete" for one annotation, "Delete 3 annotations" for a group. */
  const what = (verb: string) => (n > 1 ? `${verb} ${n} annotations` : verb)
  const selectionItems: MenuItem[] = !selection
    ? []
    : [
        { label: what('Duplicate'), icon: actionIcons.duplicate, shortcut: 'edit.duplicate', run: attempt('duplicate the selection on', selection.duplicate, 'Could not duplicate') },
        { label: what('Copy'), icon: actionIcons.copy, shortcut: 'edit.copy', run: attempt('copy the selection on', selection.copy, 'Could not copy') },
        { label: what('Cut'), icon: actionIcons.cut, shortcut: 'edit.cut', run: attempt('cut the selection on', selection.cut, 'Could not cut') },
        ...menuGroup(
          'Arrange',
          actionIcons.arrange,
          Z_ORDER_ITEMS.map(({ how, icon }) => ({
            label: Z_ORDER_LABELS[how],
            icon,
            disabled: !selection.canRestack(how),
            run: attempt('restack the selection on', () => selection.restack(how), 'Could not change the order'),
          })),
          { separatorBefore: true },
        ),
        { label: what('Flatten'), icon: actionIcons.flatten, separatorBefore: true, run: attempt('flatten the selection on', selection.flatten, 'Could not flatten the selection') },
        { label: what('Delete'), icon: actionIcons.delete, danger: true, shortcut: 'edit.delete', run: attempt('delete the selection on', selection.delete, 'Could not delete') },
      ]
  const explain: MenuItem[] = ai?.explainText
    ? [{
        label: 'Explain selected text',
        icon: actionIcons.generateExplanation,
        separatorBefore: selectionItems.length > 0,
        disabled: ai.busy,
        run: () => ai.explainText!(i),
      }]
    : []
  return [
    ...selectionItems,
    ...explain,
    {
      label: 'Insert image',
      icon: actionIcons.insertImage,
      // Apart from the selection's actions and "Explain selected text" above it.
      separatorBefore: selectionItems.length > 0 || explain.length > 0,
      disabled: !paste?.image,
      run: attempt(
        'insert the image on',
        () => {
          if (paste?.image) return paste.insert(paste.image)
        },
        'Could not insert the image',
      ),
    },
    ...pasteItems(attempt, paste),
    {
      label: `Insert empty page after page ${page}`,
      icon: actionIcons.insertPage,
      run: attempt('insert an empty page after', () => actions.insertBlankPage(i)),
    },
    { label: `Duplicate page ${page}`, icon: actionIcons.duplicate, run: attempt('duplicate', () => actions.duplicatePage(i)) },
    ...clipboardItems(page, attempt, clipboard),
    { label: 'Rotate right', icon: actionIcons.rotateRight, run: attempt('rotate', () => actions.rotatePage(i, 90)) },
    { label: 'Rotate left', icon: actionIcons.rotateLeft, run: attempt('rotate', () => actions.rotatePage(i, -90)) },
    ...bookmarkItems(page, actions, attempt),
    ...menuGroup('Flatten', actionIcons.flatten, flattenItems),
    ...menuGroup('Explanation', actionIcons.explanation, explanationItems(i, actions, attempt, ai)),
    {
      label: `Delete page ${page}`,
      icon: actionIcons.delete,
      danger: true,
      disabled: !actions.canDeletePage(),
      run: attempt('delete', () => actions.deletePage(i)),
    },
  ]
}

/** "Bookmark page N" or "Remove bookmark" for page `page` (1-based), if the actions support bookmarks. */
function bookmarkItems(
  page: number,
  actions: PageMenuActions,
  attempt: (what: string, op: () => void | Promise<unknown>, failure?: string) => () => void,
): MenuItem[] {
  const { isBookmarked, toggleBookmarks } = actions
  if (!isBookmarked || !toggleBookmarks) return []
  const on = isBookmarked.call(actions, page - 1)
  const run = attempt('bookmark', () => toggleBookmarks.call(actions, [page - 1]), 'Could not change the bookmark')
  return on
    ? [{ label: 'Remove bookmark', icon: actionIcons.removeBookmark, shortcut: 'page.bookmark', run }]
    : [{ label: `Bookmark page ${page}`, icon: actionIcons.bookmark, shortcut: 'page.bookmark', run }]
}

/** "Add explanation field" (to write in by hand; "Generate explanation with AI" next to it while AI is on) or "Remove explanation" for page `i`, if the actions support them. */
function explanationItems(
  i: number,
  actions: PageMenuActions,
  attempt: (what: string, op: () => void | Promise<unknown>, failure?: string) => () => void,
  ai?: PageMenuAi,
  clipboard?: PageMenuClipboard,
): MenuItem[] {
  const { hasExplanation, addExplanation, removeExplanation } = actions
  if (!hasExplanation || !addExplanation || !removeExplanation) return []
  return hasExplanation.call(actions, i)
    ? [{
        label: 'Remove explanation',
        icon: actionIcons.removeExplanation,
        run: attempt('remove the explanation of', () => removeExplanation.call(actions, i), 'Could not remove the explanation'),
      }]
    : [
        ...(ai
          ? [{
              label: 'Generate explanation with AI',
              icon: actionIcons.generateExplanation,
              disabled: ai.busy,
              run: () => ai.generate(i),
            }]
          : []),
        {
          label: 'Add explanation field',
          icon: actionIcons.addExplanation,
          run: attempt('add an explanation to', () => addExplanation.call(actions, i), 'Could not add an explanation'),
        },
      ]
}

/** "Paste annotation" or "Paste N annotations", while copied annotations can be pasted. */
function pasteItems(
  attempt: (what: string, op: () => void | Promise<unknown>, failure?: string) => () => void,
  paste?: PageMenuPaste,
): MenuItem[] {
  const n = paste?.annotations ?? 0
  const run = paste?.pasteAnnotations
  if (n === 0 || !run) return []
  return [{
    label: n === 1 ? 'Paste annotation' : `Paste ${n} annotations`,
    icon: actionIcons.paste,
    shortcut: 'edit.paste',
    run: attempt('paste annotations on', () => run.call(paste), 'Could not paste'),
  }]
}

/** "Copy page N" and, while the clipboard has pages, "Paste page after page N". */
function clipboardItems(
  page: number,
  attempt: (what: string, op: () => void | Promise<unknown>, failure?: string) => () => void,
  clipboard?: PageMenuClipboard,
): MenuItem[] {
  if (!clipboard) return []
  const i = page - 1
  const n = clipboard.count
  return [
    { label: `Copy page ${page}`, icon: actionIcons.copyPage, run: attempt('copy', () => clipboard.copy(i)) },
    ...(n > 0
      ? [{
          label: n === 1 ? `Paste page after page ${page}` : `Paste ${n} pages after page ${page}`,
          icon: actionIcons.pastePage,
          run: attempt('paste pages after', () => clipboard.paste(i), n === 1 ? 'Could not paste the page' : 'Could not paste the pages'),
        }]
      : []),
  ]
}
