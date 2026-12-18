import type { PageViewport } from 'pdfjs-dist'
import type { PagePointerEvent, ToolContext, ToolDefinition, ToolHandler } from '../../core/registry/tools'
import { annotationKinds } from '../../core/registry/annotationKinds'
import { hitAnnotations } from '../../core/geometry/hit'
import { frameOrigin, minBoxWidth, normalizeRotation } from '../../core/geometry/textLayout'
import { updateAnnotation, updateAnnotations } from '../../core/session/commands'
import { grabbed, shiftedMarkup, withLinkedMarkup, withMovedMarkup, withUnlinkedMarkup } from '../../core/session/linked'
import type { Annotation, Point, Rect } from '../../core/session/model'
import { isEditable } from '../../core/session/model'
import { createTextEditing, resizeFreeText } from '../text/editing'
import {
  frameCentre, grabAt, grabCursor, groupHandles, HANDLE_PILL, HANDLE_TOLERANCE_PX, handlesFor, inRect, intoFrame, isRotatable, keepAspect,
  screenPage, resizeRect, selectionFrame, toPdfRect, toScreenRect, turnAngle, unturnedBounds, type Grab, type Handle, type ScreenFrame,
} from './handles'
import { reanchorShift } from '../../core/geometry/rotation'
import { dragTurn, turnAll } from './rotate'
import { LiveRotation } from './rotating.svelte'
import Icon from './Icon.svelte'
import { clampShift, dragAcrossPages, type CrossPageDrag, type PageFrame } from './crossPage'
import { createTextLookup, type TextLookup } from '../../core/viewer/textBoxes'
import { createLinkLookup, type LinkLookup, type PageLink } from '../../core/viewer/links'
import { followLink } from '../../core/viewer/followLink'
import { modifiedSelection, selectionModifier } from './modifiers'
import { createLassoHandler } from '../lasso'
import { groupBounds } from '../lasso/geometry'

/** Screen pixels around an annotation that still count as clicking it. */
const HIT_TOLERANCE_PX = 4
/** Screen pixels around text that still start a text selection (not a pan). */
const TEXT_TOLERANCE_PX = 5
export { HANDLE_TOLERANCE_PX }
/** Screen pixels the pointer must travel before a press becomes a drag. */
const DRAG_THRESHOLD_PX = 3
/** Max time between two clicks on a text box that opens its editor. */
const DOUBLE_CLICK_MS = 500
/** Smallest extent (pt, without the stroke width) ink, shapes and images can be resized to. */
const INK_MIN_SIZE = 4

interface Press {
  target: Annotation
  /** null = move; else the handle being dragged (a resize handle or the rotate handle). */
  handle: Grab | null
  vp: PageViewport
  startPdf: Point
  startScreen: Point
  /** The target's selection box on screen at the press (turned with the target). */
  frame: ScreenFrame
  moved: boolean
  result: Annotation | null
  /** A move that may carry the target to other pages (all kinds but text markup). */
  cross: CrossPageDrag | null
  /** A moved text box's linked markup (see withLinkedMarkup), looked up once when the drag starts; previewed moving with it. */
  linked: Annotation[]
}

const now = () => new Date().toISOString()

/** Text markup belongs to the text under it: it moves on its page only. */
const onText = (a: Annotation) => a.kind === 'highlight' || a.kind === 'underline' || a.kind === 'strikeout'

const clientOf = (e: PagePointerEvent): Point => [e.native.clientX, e.native.clientY]

function screenOf(e: PagePointerEvent): Point {
  const [x, y] = e.vp.convertToViewportPoint(e.pdf[0], e.pdf[1])
  return [x, y]
}

/** The page's rect in PDF space. */
function pageRect(vp: PageViewport): Rect {
  return toPdfRect([0, 0, vp.width, vp.height], vp)
}

/** PDF direction of "screen right" on a page with this /Rotate. */
function screenRight(rotation: number): Point {
  switch (normalizeRotation(rotation)) {
    case 90:
      return [0, 1]
    case 180:
      return [-1, 0]
    case 270:
      return [0, -1]
    default:
      return [1, 0]
  }
}

const inset = (r: Rect, d: number): Rect => [r[0] + d, r[1] + d, r[2] - d, r[3] - d]

/** Text on the session's shown pages (see createTextLookup); null where the session has no pages (stand-ins). */
function sessionText(ctx: ToolContext): TextLookup {
  const s = ctx.session
  return createTextLookup(
    () => s.pages,
    (source) => s.doc?.getPage(source + 1),
  )
}

/** Clickable links of a document: where they are and what a click on one does. */
export interface SelectLinks {
  at: LinkLookup
  /** Follows `link`, clicked on shown page `page` (0-based). */
  follow(link: PageLink, page: number): void
}

/** Links on the session's shown pages (see createLinkLookup), followed with followLink. */
function sessionLinks(ctx: ToolContext): SelectLinks {
  const s = ctx.session
  return {
    at: createLinkLookup(
      () => s.pages,
      (source) => s.doc?.getPage(source + 1),
    ),
    follow: (link, page) => {
      followLink(s, link, page).catch((e: unknown) => console.error('Failed to follow link', e))
    },
  }
}

/**
 * The default tool. A stationary click selects the topmost annotation under
 * the pointer; only the selected annotation moves when dragged, and its
 * handles resize it (text boxes in width, ink, shapes and images in any
 * direction; corners keep the aspect ratio with Shift, an image's always), and the rotate handle
 * under the box (see rotateHandlePoint) turns it around the box's centre (all but text markup;
 * Shift snaps to ROTATION_SNAP degrees; a turned box resizes along its own
 * sides). A drag that starts on an
 * unselected annotation pans instead, like one on blank space, so panning
 * never moves something by accident. A move or resize is previewed live
 * and committed as one update on release. Over text pointer input passes
 * through to the text layer (native selection, Ctrl+C copies); a press on
 * blank space deselects and dragging there pans the view (this tool is also
 * the hand). A right-click on an annotation selects it for the context
 * menu. Double-clicking a text box opens its editor. `textAt` tells where
 * the pages have text (while unknown, input passes through as over text).
 * A link of the file shows the pointer cursor (a web link its address) and
 * is followed by a stationary click where no annotation is in the way; a
 * drag there pans as on blank space. Other tools never follow links, so
 * drawing over one still draws.
 *
 * Ctrl+click (⌘ on macOS) or Alt+click adds an annotation to the selection
 * or takes it out, Shift+click adds it (see selectionModifier); with a
 * modifier, a press on blank space keeps the selection. Several selected
 * annotations are a group, handled as the lasso tool does (its handler is
 * reused): a drag on a member or inside their box moves them all, the box's
 * handles resize and turn them together, and a click on a member without dragging selects
 * just that one. Escape during a move, resize or turn (of one or of a group)
 * cancels it: nothing changes and the selection stays.
 */
export function createSelectHandler(
  ctx: ToolContext,
  textAt: TextLookup = sessionText(ctx),
  links: SelectLinks = sessionLinks(ctx),
): ToolHandler {
  const editing = createTextEditing(ctx)
  let press: Press | null = null
  /** A press on a link, not yet a click or a drag: released in place it follows the link, dragged it pans. */
  let linkPress: { link: PageLink; page: number; client: Point; screen: Point } | null = null
  let lastClick: { id: string; time: number } | null = null
  /** A pan in progress: the pointer's last client position. */
  let pan: Point | null = null
  /**
   * A press on an unselected annotation, not yet a click or a drag: released
   * in place it selects `target`, dragged it becomes a pan from `client`.
   */
  let pending: { target: Annotation; client: Point; screen: Point } | null = null
  /** The selection box while rotating (see ToolHandler.rotatingFrame). */
  const rotation = new LiveRotation()
  /** Moves, turns and resizes a group selection (several annotations) as the lasso tool does. */
  const group = createLassoHandler(ctx)
  /**
   * A press passed to `group`: `member` is the selected annotation pressed
   * (none on a handle or between members), selected alone when the
   * press is released without dragging.
   */
  let groupPress: { member: Annotation | null; screen: Point; moved: boolean } | null = null

  /** Whether a press at `e` belongs to the text layer (over text, or not yet known). */
  const overText = (e: PagePointerEvent) => textAt(e.page, e.pdf, TEXT_TOLERANCE_PX / e.vp.scale) !== false

  /** The editable annotations under the pointer, topmost first (hitAt: the topmost). */
  const hitsAt = (e: PagePointerEvent) =>
    hitAnnotations(ctx.session.store.byPage(e.page).filter(isEditable), e.pdf, HIT_TOLERANCE_PX / e.vp.scale)
  const hitAt = (e: PagePointerEvent) => hitsAt(e)[0]

  function endPan(): void {
    pan = null
    ctx.cursor.set('grab')
  }

  /** The selected annotation if it is the only one and on `page` (a group is handled by groupGrab). */
  function selectedOn(page: number): Annotation | null {
    const ids = ctx.selection.ids
    const a = ids.length === 1 ? ctx.session.store.get(ids[0]) : undefined
    return a && a.page === page ? a : null
  }

  /** The selected annotations on `page` while the selection is a group (more than one). */
  function groupOn(page: number): Annotation[] {
    if (ctx.selection.ids.length < 2) return []
    const ids = new Set(ctx.selection.ids)
    return ctx.session.store.byPage(page).filter((a) => isEditable(a) && ids.has(a.id))
  }

  /**
   * What a press at `e` grabs of a group selection, as the lasso's press
   * would: a handle of its box, a member (a box's mark gives way to the
   * box, see grabbed), or blank space inside the box. Null elsewhere, and on
   * an annotation that is not in the group.
   */
  function groupGrab(e: PagePointerEvent): { kind: 'handle' | 'member' | 'box'; member: Annotation | null } | null {
    const sel = groupOn(e.page)
    const box = groupBounds(sel)
    if (!box) return null
    const rect = toScreenRect(box, e.vp)
    const p = screenOf(e)
    if (grabAt({ rect, angle: 0 }, p, HANDLE_TOLERANCE_PX, groupHandles(sel), sel.every(isRotatable), HANDLE_PILL, screenPage(e.vp))) {
      return { kind: 'handle', member: null }
    }
    const hits = hitsAt(e)
    const hit = grabbed(hits, () => !sel.some((a) => a.id === hits[0].id))
    if (hit) return sel.some((a) => a.id === hit.id) ? { kind: 'member', member: hit } : null
    return inRect(rect, p) ? { kind: 'box', member: null } : null
  }

  /** Adds `a` to the selection or takes it out (see modifiedSelection). */
  function modifySelection(a: Annotation, how: 'toggle' | 'add'): void {
    ctx.selection.set(modifiedSelection(ctx.selection.ids, a, how, (id) => ctx.session.store.get(id)?.page))
  }

  /** What a modifier click at `e` adds or takes out: the topmost annotation (a selected box rather than its mark). */
  function modifierTarget(e: PagePointerEvent): Annotation | undefined {
    const ids = ctx.selection.ids
    return grabbed(hitsAt(e), (box) => ids.includes(box.id))
  }

  function endGroup(): void {
    groupPress = null
    group.cancel()
  }

  /** What a press at `e` grabs: a handle of the selection, an annotation, or nothing. */
  function targetAt(e: PagePointerEvent): { a: Annotation; handle: Grab | null; frame: ScreenFrame | null } | null {
    const sel = selectedOn(e.page)
    const p = screenOf(e)
    const frame = sel && selectionFrame(sel, e.vp)
    if (sel && frame) {
      const handle = grabAt(frame, p, HANDLE_TOLERANCE_PX, handlesFor(sel), isRotatable(sel), HANDLE_PILL, screenPage(e.vp))
      if (handle) return { a: sel, handle, frame }
    }
    // A selected box keeps its own marks under its grip (dragged with it, double-clicked into);
    // a mark of an unselected box is clicked like any annotation.
    const hit = grabbed(hitsAt(e), (box) => box === sel)
    if (hit) return { a: hit, handle: null, frame: hit === sel ? frame : null }
    // Inside the selection box (e.g. between ink strokes) still drags the selection.
    if (sel && frame && inRect(frame.rect, intoFrame(frame, p))) return { a: sel, handle: null, frame }
    return null
  }

  function end(): void {
    if (press?.cross) ctx.crossDrag?.set(null)
    if (press?.linked.length) ctx.pagePreviews?.set([])
    press = null
    rotation.frame = null
    ctx.preview.set(null)
    ctx.hidden.set([])
    ctx.cursor.set(null)
  }

  function moved(pr: Press, e: PagePointerEvent): Annotation {
    const a = pr.target
    const kind = annotationKinds.get(a.kind)
    const b = kind.bounds(a)
    const page = pageRect(pr.vp)
    const dx = clampShift(e.pdf[0] - pr.startPdf[0], page[0] - b[0], page[2] - b[2])
    const dy = clampShift(e.pdf[1] - pr.startPdf[1], page[1] - b[1], page[3] - b[3])
    return { ...kind.translate(a, dx, dy), modifiedAt: now() }
  }

  /** The frame of `page`: the event's own page from the event, others from the mounted pages. */
  function frameOf(e: PagePointerEvent, page: number): PageFrame | null {
    if (page !== e.page) return ctx.pages?.frame(page) ?? null
    const [cx, cy] = clientOf(e)
    return { vp: e.vp, origin: [cx - e.screen[0], cy - e.screen[1]] }
  }

  function movedAcross(pr: Press & { cross: CrossPageDrag }, e: PagePointerEvent): Annotation {
    const r = dragAcrossPages(pr.cross, clientOf(e), (page) => frameOf(e, page))
    if (r.annotation.page !== pr.cross.base.page) ctx.crossDrag?.set({ page: e.page, at: r.annotation.page })
    pr.cross = r.drag
    return { ...r.annotation, modifiedAt: now() }
  }

  /**
   * The target turned by the rotate-handle drag to `e`, around the centre of
   * its box; Shift snaps the resulting angle (see dragTurn).
   */
  function turned(pr: Press, e: PagePointerEvent): Annotation {
    const { vp, frame, target: a } = pr
    const c = frameCentre(frame)
    const base = turnAngle(a)
    const deg = dragTurn(c, pr.startScreen, screenOf(e), e.native.shiftKey, base)
    const [px, py] = vp.convertToPdfPoint(c[0], c[1])
    rotation.frame = { page: a.page, rect: unturnedBounds(a), angle: base + deg }
    return turnAll([a], [px, py], deg, now())[0]
  }

  /**
   * The target resized by dragging `handle` to `e`. A turned box resizes
   * along its own axes: the pointer is taken into the box's unturned frame,
   * the box resized there as if not turned, then shifted so the opposite
   * edge stays where it is on screen.
   */
  function resized(pr: Press, handle: Handle, e: PagePointerEvent): Annotation {
    const { vp, frame, target: a } = pr
    const box = frame.rect
    const [sx, sy] = screenOf(e)
    // The dragged edge stays on the page.
    const [px, py] = intoFrame(frame, [Math.min(Math.max(sx, 0), vp.width), Math.min(Math.max(sy, 0), vp.height)])
    const [qx, qy] = intoFrame(frame, pr.startScreen)
    const dx = px - qx
    const dy = py - qy
    if (a.kind === 'freetext') {
      const rotation = normalizeRotation(vp.rotation)
      // As narrow as the text tool can place it: one letter.
      const r = resizeRect(box, handle, dx, 0, minBoxWidth(a.fontSize, a.bold) * vp.scale)
      const shift = (r[0] - box[0]) / vp.scale
      const [ox, oy] = frameOrigin(a.rect, rotation)
      const [rx, ry] = screenRight(rotation)
      return resizeFreeText(a, [ox + rx * shift, oy + ry * shift], (r[2] - r[0]) / vp.scale, rotation)
    }
    const kind = annotationKinds.get(a.kind)
    if (!kind.scale) return a
    const turn = turnAngle(a)
    // Resized as if not turned (shapes and images: their rect).
    const flat = turn === 0 ? a : ({ ...a, rotation: 0 } as Annotation)
    // Ink and shape bounds include half the stroke width, which does not
    // scale; line bounds also their arrowhead (margins beyond scaleFrame).
    const bounds = kind.bounds(flat)
    const pad = a.kind === 'ink' ? a.width / 2 : a.kind === 'shape' && a.border ? a.border.width / 2 : 0
    const from = kind.scaleFrame?.(flat) ?? inset(bounds, pad)
    const m = [from[0] - bounds[0], from[1] - bounds[1], bounds[2] - from[2], bounds[3] - from[3]]
    const min = (INK_MIN_SIZE + Math.max(m[0] + m[2], m[1] + m[3])) * vp.scale
    const r = resizeRect(box, handle, dx, dy, min)
    const to = toPdfRect(r, vp)
    let target: Rect = [to[0] + m[0], to[1] + m[1], to[2] - m[2], to[3] - m[3]]
    // Corners keep the aspect ratio with Shift, an image's always (edges
    // stretch): that of the outline or points, without the stroke around them.
    if (a.kind === 'image' || e.native.shiftKey) {
      const inner = toScreenRect(from, vp)
      // A turned box is not held back by the page edges, which do not run along its sides.
      const room: Rect =
        turn === 0
          ? [inner[0] - box[0], inner[1] - box[1], vp.width - (box[2] - inner[2]), vp.height - (box[3] - inner[3])]
          : [-Infinity, -Infinity, Infinity, Infinity]
      target = toPdfRect(keepAspect(inner, toScreenRect(target, vp), handle, room, INK_MIN_SIZE * vp.scale), vp)
    }
    const scaled = kind.scale(flat, from, target)
    if (turn === 0 || !('rect' in scaled) || !('rect' in a)) return { ...scaled, modifiedAt: now() }
    const [ddx, ddy] = reanchorShift(a.rect, scaled.rect, turn)
    return { ...kind.translate({ ...scaled, rotation: turn } as Annotation, ddx, ddy), modifiedAt: now() }
  }

  function isDoubleClick(a: Annotation, e: PagePointerEvent): boolean {
    const time = e.native.timeStamp
    const prev = lastClick
    lastClick = { id: a.id, time }
    if (!prev || prev.id !== a.id || time - prev.time > DOUBLE_CLICK_MS) return false
    lastClick = null
    return true
  }

  return {
    // Read reactively by the overlay: several selected annotations show as a group.
    get groupSelection() {
      return ctx.selection.ids.length > 1
    },

    rotatingFrame: () => rotation.frame ?? group.rotatingFrame?.() ?? null,

    passThroughAt: (e) => groupGrab(e) === null && targetAt(e) === null && overText(e) && !links.at(e.page, e.pdf, 0),

    onPassThroughDown(e) {
      editing.commit()
      // Without hover (touch) the press may still land on an annotation.
      const hit = hitAt(e)
      const how = selectionModifier(e)
      if (how) {
        if (hit) modifySelection(hit, how)
        return
      }
      ctx.selection.set(hit ? [hit.id] : [])
    },

    onHover(e) {
      if (groupGrab(e)) {
        ctx.hint?.set(null)
        return group.onHover?.(e)
      }
      // Blank space pans: the hand. The selection can be moved: the move
      // cursor (a handle shows how it resizes). Other annotations: the arrow.
      const t = targetAt(e)
      const link = t ? null : (links.at(e.page, e.pdf, 0) ?? null)
      ctx.hint?.set(link?.target.kind === 'url' ? { page: e.page, text: link.target.url } : null)
      if (link) return ctx.cursor.set('pointer')
      if (!t) return ctx.cursor.set('grab')
      if (t.handle) return ctx.cursor.set(grabCursor(t.handle, t.frame?.angle))
      ctx.cursor.set(ctx.selection.ids.includes(t.a.id) ? 'move' : null)
    },

    onContextMenu(e) {
      editing.commit()
      if (press || pan || pending) return false
      const hit = hitAt(e)
      if (!hit) return false
      // On a group: the menu acts on all of it; elsewhere on just this one.
      if (!groupOn(e.page).some((a) => a.id === hit.id)) ctx.selection.set([hit.id])
      return true
    },

    onPointerDown(e) {
      editing.commit()
      if (press) end()
      if (groupPress) endGroup()
      pending = null
      const how = selectionModifier(e)
      const g = groupGrab(e)
      const t = targetAt(e)
      // A handle keeps its drag with a modifier held (Shift snaps a turn or keeps the aspect ratio); elsewhere a modifier changes the selection.
      if (how && g?.kind !== 'handle' && !t?.handle) {
        const hit = modifierTarget(e)
        if (hit) {
          modifySelection(hit, how)
          lastClick = null
          return
        }
        // Blank space keeps the selection; a drag still pans.
        pan = [e.native.clientX, e.native.clientY]
        ctx.cursor.set('grabbing')
        return
      }
      if (g) {
        groupPress = { member: g.member, screen: screenOf(e), moved: false }
        group.onPointerDown?.(e)
        return
      }
      if (!t) {
        ctx.selection.set([])
        const link = links.at(e.page, e.pdf, 0)
        if (link) {
          linkPress = { link, page: e.page, client: [e.native.clientX, e.native.clientY], screen: screenOf(e) }
          return
        }
        pan = [e.native.clientX, e.native.clientY]
        ctx.cursor.set('grabbing')
        return
      }
      if (!t.handle && !ctx.selection.ids.includes(t.a.id)) {
        // Not selected yet: a click selects it, a drag pans (never moves it).
        pending = { target: t.a, client: [e.native.clientX, e.native.clientY], screen: screenOf(e) }
        return
      }
      ctx.selection.set([t.a.id])
      press = {
        target: t.a,
        handle: t.handle,
        vp: e.vp,
        startPdf: e.pdf,
        startScreen: screenOf(e),
        frame: t.frame ?? selectionFrame(t.a, e.vp),
        moved: false,
        result: null,
        cross: null,
        linked: [],
      }
      if (t.handle) ctx.cursor.set(grabCursor(t.handle, t.frame?.angle))
    },

    onPointerMove(e) {
      if (groupPress) {
        const [x, y] = screenOf(e)
        if (Math.hypot(x - groupPress.screen[0], y - groupPress.screen[1]) > DRAG_THRESHOLD_PX) groupPress.moved = true
        group.onPointerMove?.(e)
        return
      }
      if (linkPress) {
        const [x, y] = screenOf(e)
        if (Math.hypot(x - linkPress.screen[0], y - linkPress.screen[1]) <= DRAG_THRESHOLD_PX) return
        // A drag: pan from the press, as on blank space.
        pan = linkPress.client
        linkPress = null
        ctx.hint?.set(null)
        ctx.cursor.set('grabbing')
      }
      if (pending) {
        const [x, y] = screenOf(e)
        if (Math.hypot(x - pending.screen[0], y - pending.screen[1]) <= DRAG_THRESHOLD_PX) return
        // A drag: pan from the press, so the threshold travel is not lost.
        pan = pending.client
        pending = null
        lastClick = null
        ctx.cursor.set('grabbing')
      }
      if (pan) {
        // Client deltas: page-local coordinates move with the page while panning.
        const { clientX: x, clientY: y } = e.native
        ctx.session.scrollBy(-(x - pan[0]), -(y - pan[1]))
        pan = [x, y]
        return
      }
      const pr = press
      if (!pr) return
      if (!pr.moved) {
        const [x, y] = screenOf(e)
        if (Math.hypot(x - pr.startScreen[0], y - pr.startScreen[1]) <= DRAG_THRESHOLD_PX) return
        pr.moved = true
        if (!pr.handle) pr.linked = withLinkedMarkup(ctx.session.store, [pr.target]).slice(1)
        ctx.hidden.set([pr.target.id, ...pr.linked.map((a) => a.id)])
        if (!pr.handle) ctx.cursor.set('move')
        if (!pr.handle && !onText(pr.target)) {
          // Anchored at the press, so the threshold travel is not lost.
          pr.cross = { base: pr.target, anchor: pr.startScreen }
          ctx.crossDrag?.set({ page: e.page })
        }
      }
      pr.result =
        pr.handle === 'rotate' ? turned(pr, e)
        : pr.handle ? resized(pr, pr.handle, e)
        : pr.cross ? movedAcross(pr as Press & { cross: CrossPageDrag }, e)
        : moved(pr, e)
      if (pr.linked.length === 0) return ctx.preview.set(pr.result)
      // With its markup: all on the page previews (the single preview's page shows no others).
      ctx.pagePreviews?.set([pr.result, ...shiftedMarkup(pr.linked, pr.target, pr.result)])
    },

    onPointerUp(e) {
      if (groupPress) {
        const { member, moved } = groupPress
        groupPress = null
        group.onPointerUp?.(e)
        if (moved) {
          lastClick = null
        } else if (member) {
          // A click on a member: just that one (the first click of a text box's double click).
          ctx.selection.set([member.id])
          ctx.cursor.set('move')
          isDoubleClick(member, e)
        }
        return
      }
      if (linkPress) {
        const { link, page } = linkPress
        linkPress = null
        ctx.hint?.set(null)
        links.follow(link, page)
        return
      }
      if (pan) return endPan()
      if (pending) {
        // A stationary click: select it (the first click of a text box's double click).
        const { target } = pending
        pending = null
        ctx.selection.set([target.id])
        ctx.cursor.set('move')
        isDoubleClick(target, e)
        return
      }
      const pr = press
      if (!pr) return
      end()
      if (pr.moved) {
        lastClick = null
        if (!pr.result) return
        const before = ctx.session.store.get(pr.target.id)
        if (!before) return
        // A move takes the box's markup along; a resize or turn re-lays out its text, so it lets go of it.
        const change = [{ before, after: pr.result }]
        const changes = pr.handle ? withUnlinkedMarkup(ctx.session.store, change) : withMovedMarkup(ctx.session.store, change)
        const label = pr.handle === 'rotate' ? 'Rotate annotation' : pr.handle ? 'Resize annotation' : 'Move annotation'
        ctx.execute(changes.length === 1 ? updateAnnotation(before, changes[0].after) : updateAnnotations(label, changes))
        return
      }
      const current = ctx.session.store.get(pr.target.id)
      if (current?.kind === 'freetext' && isDoubleClick(current, e)) {
        editing.begin(current, false, normalizeRotation(e.vp.rotation))
      }
    },

    onPointerCancel() {
      linkPress = null
      pending = null
      if (pan) endPan()
      if (press) end()
      if (groupPress) endGroup()
    },

    // Escape during a move, resize or turn drops it (select.cancelDrag in the
    // shortcut catalog): nothing was committed yet, so the annotations are
    // back where the drag started, with no undo step and still selected. The
    // rest of the drag, up to the release, then does nothing. Without a drag
    // the key is not used here, and deselects.
    onKeyDown(e) {
      if (e.key !== 'Escape') return false
      if (press?.moved) end()
      else if (groupPress?.moved) endGroup()
      else return false
      lastClick = null
      return true
    },

    onDeactivate() {
      editing.commit()
      pan = null
      linkPress = null
      pending = null
      ctx.hint?.set(null)
      if (press) end()
      if (groupPress) endGroup()
      lastClick = null
      ctx.selection.set([])
    },
  }
}

export const selectTool: ToolDefinition<Record<string, never>> = {
  type: 'select',
  displayName: 'Select',
  description: 'Select, move and edit annotations; select text; drag blank space to pan',
  shortcut: 'V',
  Icon,
  defaultSettings: {},
  Options: null,
  cursor: () => 'default',
  allowMultipleInstances: false,
  createHandler: (ctx) => createSelectHandler(ctx),
}
