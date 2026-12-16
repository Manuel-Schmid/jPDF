import type { PageViewport } from 'pdfjs-dist'
import { annotationKinds } from '../../core/registry/annotationKinds'
import type { PagePointerEvent, ToolContext, ToolDefinition, ToolHandler } from '../../core/registry/tools'
import { hitAnnotations } from '../../core/geometry/hit'
import { updateAnnotations } from '../../core/session/commands'
import { grabbed, withLinkedMarkup, withMovedMarkup, withUnlinkedMarkup } from '../../core/session/linked'
import { isEditable, type Annotation, type Point } from '../../core/session/model'
import {
  frameCentre, grabAt, grabCursor, groupHandles, HANDLE_PILL, HANDLE_TOLERANCE_PX, inRect, isRotatable, ROTATE_CURSOR, screenPage, toPdfRect,
  toScreenRect, type Grab, type Handle, type ScreenFrame,
} from '../select/handles'
import { clampShift } from '../select/crossPage'
import { dragTurn, turnAll } from '../select/rotate'
import { LiveRotation } from '../select/rotating.svelte'
import Icon from './Icon.svelte'
import { groupBounds, lassoed } from './geometry'
import { groupResize, resizedFrame, resizeGroup, type GroupResize } from './resize'
import { modifiedSelection, selectionModifier } from '../select/modifiers'

/** Screen pixels around an annotation that still count as clicking it. */
const HIT_TOLERANCE_PX = 4
/** Screen pixels the pointer must travel before a press on the selection becomes a move. */
const DRAG_THRESHOLD_PX = 3
/** Screen pixels between two recorded lasso points (fewer points, same outline). */
const LASSO_STEP_PX = 2

interface Lasso {
  kind: 'lasso'
  page: number
  points: Point[]
  /** The last recorded point on screen (page px). */
  last: Point
  /** Shift, Ctrl (⌘) or Alt held: the catch is added to the selection instead of replacing it. */
  additive: boolean
}

interface Move {
  kind: 'move'
  page: number
  vp: PageViewport
  startPdf: Point
  startScreen: Point
  /** The annotations moved together, as they were at the press, with the text boxes' linked markup. */
  targets: Annotation[]
  moved: boolean
  result: Annotation[] | null
}

/** The selection being turned with the rotate handle of its box. */
interface Turn {
  kind: 'turn'
  page: number
  vp: PageViewport
  startScreen: Point
  /** The group's box on screen at the press; the turn pivots on its centre. */
  frame: ScreenFrame
  /** The annotations turned together, as they were at the press. */
  targets: Annotation[]
  moved: boolean
  result: Annotation[] | null
}

/** The selection being resized with a handle of its box. */
interface Resize {
  kind: 'resize'
  page: number
  vp: PageViewport
  startScreen: Point
  handle: Handle
  /** The group at the press. */
  group: GroupResize
  /** The annotations resized together, as they were at the press, with the text boxes' linked markup. */
  targets: Annotation[]
  moved: boolean
  result: Annotation[] | null
}

type Gesture = Lasso | Move | Turn | Resize

const now = () => new Date().toISOString()

function screenOf(e: PagePointerEvent): Point {
  const [x, y] = e.vp.convertToViewportPoint(e.pdf[0], e.pdf[1])
  return [x, y]
}

/**
 * Lasso selection. Dragging on empty space draws a freehand lasso; on release
 * the annotations mostly inside it on that page become the selection (with
 * Shift, Ctrl (⌘ on macOS) or Alt: are added to it). A click on an annotation
 * selects it; Ctrl or Alt+click adds it or takes it out, Shift+click adds it
 * (see selectionModifier). Dragging any selected annotation, or inside the
 * selection's box, moves the whole selection together on its page, committed
 * as one undo step on release; the rotate handle under the box (see rotateHandlePoint) turns it
 * around the box's centre (Shift snaps to ROTATION_SNAP degrees), offered
 * when every selected annotation can turn (text markup cannot). Its other handles
 * resize the selection as a whole (see resizeGroup; offered unless it holds text
 * markup): corners keep the aspect ratio with Shift. The selection always lies on a single page;
 * the overlay shows the selection actions (duplicate, flatten, delete) next
 * to it, and a right-click on an annotation selects it (or keeps the group
 * it belongs to) for the context menu. Flattened annotations are page
 * content to be: never selected. `cancel` drops a gesture in progress
 * (keeping the selection), for the select tool, which moves, turns
 * and resizes its group selections with this handler.
 */
export function createLassoHandler(ctx: ToolContext): ToolHandler & { cancel(): void } {
  let gesture: Gesture | null = null
  /** The group's box while it is turned (see ToolHandler.rotatingFrame). */
  const rotation = new LiveRotation()

  const editableOn = (page: number) => ctx.session.store.byPage(page).filter(isEditable)

  /** The selected annotations that are on `page`, in z-order. */
  function selectedOn(page: number): Annotation[] {
    const ids = new Set(ctx.selection.ids)
    return editableOn(page).filter((a) => ids.has(a.id))
  }

  /**
   * The selection on `e`'s page with its box on screen, when `e` is on the
   * box's rotate handle (every member must be rotatable) or one of its
   * resize handles (see groupHandles).
   */
  function handleAt(e: PagePointerEvent): { sel: Annotation[]; frame: ScreenFrame; handle: Grab } | null {
    const sel = selectedOn(e.page)
    const box = groupBounds(sel)
    if (!box) return null
    const frame: ScreenFrame = { rect: toScreenRect(box, e.vp), angle: 0 }
    const handle = grabAt(frame, screenOf(e), HANDLE_TOLERANCE_PX, groupHandles(sel), sel.every(isRotatable), HANDLE_PILL, screenPage(e.vp))
    return handle && { sel, frame, handle }
  }

  /**
   * Whether a press at `e` moves the selection (see onPointerDown): inside the
   * selection's box, or on a selected annotation (its hit tolerance reaches
   * past the box). Cheap enough for hover: only the selected annotations are
   * hit-tested, and only outside the box.
   */
  function onSelection(e: PagePointerEvent): boolean {
    const sel = selectedOn(e.page)
    const box = groupBounds(sel)
    if (!box) return false
    if (inRect(toScreenRect(box, e.vp), screenOf(e))) return true
    return hitAnnotations(sel, e.pdf, HIT_TOLERANCE_PX / e.vp.scale).length > 0
  }

  /** The targets turned by the drag to `e` around the group's centre; Shift snaps the turn. */
  function turned(g: Turn, e: PagePointerEvent): Annotation[] {
    const c = frameCentre(g.frame)
    const deg = dragTurn(c, g.startScreen, screenOf(e), e.native.shiftKey)
    const [px, py] = g.vp.convertToPdfPoint(c[0], c[1])
    rotation.frame = { page: g.page, rect: toPdfRect(g.frame.rect, g.vp), angle: deg }
    return turnAll(g.targets, [px, py], deg, now())
  }

  /** The targets resized with the group by the drag to `e`; Shift keeps the aspect ratio. */
  function resized(g: Resize, e: PagePointerEvent): Annotation[] {
    const to = resizedFrame(g.group, g.handle, g.startScreen, screenOf(e), e.native.shiftKey, g.vp)
    return resizeGroup(g.targets, g.group.from, to, g.vp.rotation, now())
  }

  function end(): void {
    gesture = null
    rotation.frame = null
    ctx.lasso?.set(null)
    ctx.pagePreviews?.set([])
    ctx.hidden.set([])
    ctx.cursor.set(null)
  }

  function startLasso(e: PagePointerEvent, additive: boolean): void {
    gesture = { kind: 'lasso', page: e.page, points: [e.pdf], last: screenOf(e), additive }
    ctx.lasso?.set({ page: e.page, points: [e.pdf] })
  }

  function startMove(e: PagePointerEvent, targets: Annotation[]): void {
    gesture = {
      kind: 'move',
      page: e.page,
      vp: e.vp,
      startPdf: e.pdf,
      startScreen: screenOf(e),
      // The boxes' markup moves with them (and is previewed doing so).
      targets: withLinkedMarkup(ctx.session.store, targets),
      moved: false,
      result: null,
    }
  }

  /** The targets shifted with the pointer, the group kept on the page (as far as it was on it). */
  function moved(g: Move, e: PagePointerEvent): Annotation[] {
    const b = groupBounds(g.targets)
    if (!b) return g.targets
    const page = toPdfRect([0, 0, g.vp.width, g.vp.height], g.vp)
    const dx = clampShift(e.pdf[0] - g.startPdf[0], page[0] - b[0], page[2] - b[2])
    const dy = clampShift(e.pdf[1] - g.startPdf[1], page[1] - b[1], page[3] - b[3])
    const modifiedAt = now()
    return g.targets.map((a) => ({ ...annotationKinds.get(a.kind).translate(a, dx, dy), modifiedAt }))
  }

  function finishLasso(g: Lasso): void {
    const caught = lassoed(editableOn(g.page), g.points).map((a) => a.id)
    if (!g.additive) {
      ctx.selection.set(caught)
      return
    }
    const kept = selectedOn(g.page).map((a) => a.id)
    ctx.selection.set([...kept, ...caught.filter((id) => !kept.includes(id))])
  }

  function finishDrag(g: Move | Turn | Resize): void {
    if (!g.moved || !g.result) return
    const changes = g.result.flatMap((after) => {
      const before = ctx.session.store.get(after.id)
      return before ? [{ before, after }] : []
    })
    if (changes.length === 0) return
    // A turn re-lays out the boxes' text: their markup lets go of it (see withUnlinkedMarkup).
    const store = ctx.session.store
    // A resize already says what becomes of the markup (see resizeGroup).
    if (g.kind === 'resize') ctx.execute(updateAnnotations('Resize annotations', changes))
    else if (g.kind === 'turn') ctx.execute(updateAnnotations('Rotate annotations', withUnlinkedMarkup(store, changes)))
    else ctx.execute(updateAnnotations('Move annotations', withMovedMarkup(store, changes)))
  }

  return {
    groupSelection: true,

    rotatingFrame: () => rotation.frame,

    // The cursor tells what a press does: turn, resize, move, or lasso (the tool's crosshair).
    onHover(e) {
      const grab = handleAt(e)
      ctx.cursor.set(grab ? grabCursor(grab.handle) : onSelection(e) ? 'move' : null)
    },

    onPointerDown(e) {
      if (gesture) end()
      const grab = handleAt(e)
      if (grab) {
        const { sel, frame, handle } = grab
        const start = { page: e.page, vp: e.vp, startScreen: screenOf(e), moved: false, result: null }
        gesture =
          handle === 'rotate'
            ? { kind: 'turn', ...start, frame, targets: sel }
            : { kind: 'resize', ...start, handle, group: groupResize(sel, e.vp), targets: withLinkedMarkup(ctx.session.store, sel) }
        ctx.cursor.set(grabCursor(handle))
        return
      }
      const how = selectionModifier(e)
      const sel = selectedOn(e.page)
      // A press grabs and drags at once: on a box's mark it takes the box (moving the mark
      // alone would unlink it), unless that mark is selected itself (e.g. lassoed on its own).
      const hits = hitAnnotations(editableOn(e.page), e.pdf, HIT_TOLERANCE_PX / e.vp.scale)
      const hit = grabbed(hits, () => !sel.some((a) => a.id === hits[0].id))
      if (how) {
        if (hit) {
          // A selection on another page is replaced.
          ctx.selection.set(modifiedSelection(sel.map((a) => a.id), hit, how, () => hit.page))
        } else {
          startLasso(e, true)
        }
        return
      }
      if (hit && sel.some((a) => a.id === hit.id)) return startMove(e, sel)
      if (hit) {
        ctx.selection.set([hit.id])
        return startMove(e, [hit])
      }
      const box = groupBounds(sel)
      if (box && inRect(toScreenRect(box, e.vp), screenOf(e))) return startMove(e, sel)
      ctx.selection.set([])
      startLasso(e, false)
    },

    onPointerMove(e) {
      const g = gesture
      if (!g || e.page !== g.page) return
      const p = screenOf(e)
      if (g.kind === 'lasso') {
        if (Math.hypot(p[0] - g.last[0], p[1] - g.last[1]) < LASSO_STEP_PX) return
        g.points.push(e.pdf)
        g.last = p
        ctx.lasso?.set({ page: g.page, points: g.points.slice() })
        return
      }
      if (!g.moved) {
        if (Math.hypot(p[0] - g.startScreen[0], p[1] - g.startScreen[1]) <= DRAG_THRESHOLD_PX) return
        g.moved = true
        ctx.hidden.set(g.targets.map((a) => a.id))
        ctx.cursor.set(g.kind === 'turn' ? ROTATE_CURSOR : g.kind === 'resize' ? grabCursor(g.handle) : 'move')
      }
      g.result = g.kind === 'turn' ? turned(g, e) : g.kind === 'resize' ? resized(g, e) : moved(g, e)
      ctx.pagePreviews?.set(g.result)
    },

    onPointerUp() {
      const g = gesture
      if (!g) return
      end()
      if (g.kind === 'lasso') finishLasso(g)
      else finishDrag(g)
    },

    onContextMenu(e) {
      if (gesture) return false
      const hit = hitAnnotations(editableOn(e.page), e.pdf, HIT_TOLERANCE_PX / e.vp.scale)[0]
      if (!hit) return false
      // On the selection: the menu acts on the whole group; elsewhere on just this one.
      if (!selectedOn(e.page).some((a) => a.id === hit.id)) ctx.selection.set([hit.id])
      return true
    },

    cancel() {
      if (gesture) end()
    },

    onPointerCancel() {
      if (gesture) end()
    },

    onDeactivate() {
      if (gesture) end()
      ctx.selection.set([])
    },
  }
}

export const lassoTool: ToolDefinition<Record<string, never>> = {
  type: 'lasso',
  displayName: 'Lasso',
  description: 'Lasso annotations to move, resize, duplicate, flatten or delete them together',
  shortcut: 'L',
  Icon,
  defaultSettings: {},
  Options: null,
  cursor: () => 'crosshair',
  allowMultipleInstances: false,
  createHandler: (ctx) => createLassoHandler(ctx),
}
