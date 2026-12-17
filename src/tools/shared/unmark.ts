import type { Command } from '../../core/session/history.svelte'
import type { Annotation, HighlightAnnotation, Quad, RGB, TextMarkupAnnotation } from '../../core/session/model'
import { isEditable } from '../../core/session/model'
import { compositeCommand } from '../../core/session/commands'
import { cutQuads, isTextMarkup, sameStyle } from '../../core/geometry/merge'
import type { ToolContext } from '../../core/registry/tools'
import { pageTextLayers, textLayers, type TextLayerPage } from '../../core/viewer/textLayers'
import { gapCaretAt } from './textDrag'
import { cutMarkupCommands, markupFromSelection } from './textMarkup'

/**
 * Unmarking text with a right-button drag (text-selecting tools: marker text
 * mode, underline, strike-out). Browsers do not select text with the right
 * button, so the range is built from the caret positions under the press and
 * the pointer. While dragging, the range is tinted blue (a preview, not the
 * native selection); on release the tool's kind of markup is cut out of it.
 * Unlike marking, it also takes the space the drag starts or ends on, so a
 * word can be unmarked with or without the space beside it.
 * A right click without a drag still opens the page menu. A pen's buttons
 * (the side button is also button 2) are left to the overlay: they erase, or,
 * when Settings says they unmark text (PenOnText), the overlay starts the
 * same drag through `start` for a press on text.
 */

export type TextMarkupKind = TextMarkupAnnotation['kind']

/** Tint of the text being unmarked. */
export const UNMARK_COLOR: RGB = [0.259, 0.522, 0.957]
export const UNMARK_OPACITY = 0.35
/** Screen pixels the pointer must travel before a right press becomes an unmark drag. */
const DRAG_THRESHOLD_PX = 3
/** The context menu that follows the release of an unmark drag is swallowed within this time. */
const MENU_GUARD_MS = 500

interface Caret {
  node: Node
  offset: number
}

/** The text layer `n` is in. */
const layerOf = (n: Node) => [...textLayers()].find(([el]) => el.contains(n))

/** The caret in a text layer's text under client point (x, y); null elsewhere (gaps between lines, other elements). */
export function caretAt(x: number, y: number): Caret | null {
  const doc = document as Document & {
    caretPositionFromPoint?(x: number, y: number): { offsetNode: Node; offset: number } | null
    caretRangeFromPoint?(x: number, y: number): Range | null
  }
  let caret: Caret | null = null
  if (doc.caretPositionFromPoint) {
    const p = doc.caretPositionFromPoint(x, y)
    if (p) caret = { node: p.offsetNode, offset: p.offset }
  } else if (doc.caretRangeFromPoint) {
    const r = doc.caretRangeFromPoint(x, y)
    if (r) caret = { node: r.startContainer, offset: r.startOffset }
  }
  return caret && caret.node.nodeType === Node.TEXT_NODE && layerOf(caret.node) ? caret : null
}

/** The range between two carets, in document order. */
function rangeBetween(a: Caret, b: Caret): Range {
  const r = document.createRange()
  r.setStart(a.node, a.offset)
  r.setEnd(a.node, a.offset)
  if (r.comparePoint(b.node, b.offset) < 0) r.setStart(b.node, b.offset)
  else r.setEnd(b.node, b.offset)
  return r
}

interface PageSource {
  byPage(page: number): Annotation[]
}

const isKind = (a: Annotation, kind: TextMarkupKind): a is TextMarkupAnnotation => a.kind === kind

/**
 * Cuts `cuts` (quads per page) out of the `kind` markup on those pages: an
 * annotation keeps what lies outside them (possibly in more pieces) or, with
 * nothing left, is deleted. A cut in a text box (`hostId`) only cuts that
 * box's markup; one in page text only the page text's. One undo step; null
 * when nothing changes.
 */
export function unmarkCommand(
  store: PageSource,
  kind: TextMarkupKind,
  cuts: { page: number; quads: Quad[]; hostId?: string }[],
  modifiedAt = new Date().toISOString(),
): Command | null {
  const parts: Command[] = []
  for (const { page, quads: cut, hostId } of cuts) {
    const marked = store
      .byPage(page)
      .filter((a): a is TextMarkupAnnotation => isEditable(a) && isKind(a, kind) && a.hostId === hostId)
    parts.push(...cutMarkupCommands(marked, cut, modifiedAt))
  }
  if (parts.length === 0) return null
  return parts.length === 1 ? parts[0] : compositeCommand('Unmark text', parts)
}

/**
 * Same-style markup quads per page and text (hostId) for one pen drag
 * (see coveredBySameStyle): filled on the drag's first frames, dropped when
 * it ends, so the per-frame check does not filter the page's markup again.
 */
export type CoverCache = Map<string, Quad[]>

/** Editable markup on `m`'s page that looks like `m` (kind, colour, opacity, blend, same text). */
function sameStyleMarkup(store: PageSource, m: TextMarkupAnnotation): TextMarkupAnnotation[] {
  return store.byPage(m.page).filter((a): a is TextMarkupAnnotation => isEditable(a) && isTextMarkup(a) && sameStyle(a, m))
}

/**
 * Whether all of `fresh` (new markup, one per page or text box) lies on
 * text already marked in the same style: nothing of it is left once that
 * markup's quads are cut out (slivers under CUT_MIN_WIDTH_PT do not count).
 * False for an empty list. With `cache`, each page's quads are looked up
 * once per drag.
 */
export function coveredBySameStyle(store: PageSource, fresh: readonly TextMarkupAnnotation[], cache?: CoverCache): boolean {
  if (fresh.length === 0) return false
  return fresh.every((m) => {
    const key = `${m.page}:${m.hostId ?? ''}`
    let quads = cache?.get(key)
    if (!quads) {
      quads = sameStyleMarkup(store, m).flatMap((a) => a.quads)
      cache?.set(key, quads)
    }
    return quads.length > 0 && cutQuads(m.quads, quads).length === 0
  })
}

/**
 * Pen re-marking: a pen marks text over markup of the same style, all of it
 * already marked, to unmark it (a pen has no right-button drag). Cuts
 * `fresh`'s quads out of that markup like an unmark drag (pieces left on
 * both sides become separate annotations); one undo step. Null when some of
 * `fresh` is on unmarked text: then it marks (and extends) as usual. `cut`
 * gives what to cut out instead of `fresh` itself (see withSpaces).
 */
export function penRemarkCommand(
  store: PageSource,
  fresh: readonly TextMarkupAnnotation[],
  cut: () => readonly TextMarkupAnnotation[] = () => fresh,
): Command | null {
  if (!coveredBySameStyle(store, fresh)) return null
  const parts = cut().flatMap((m) => cutMarkupCommands(sameStyleMarkup(store, m), m.quads, m.modifiedAt))
  if (parts.length === 0) return null
  return parts.length === 1 ? parts[0] : compositeCommand('Unmark text', parts)
}

/** `fresh` drawn as the unmark tint (the preview of a pen re-marking that unmarks). */
export function unmarkPreview(fresh: readonly TextMarkupAnnotation[]): HighlightAnnotation[] {
  return fresh.map((m) => ({
    id: m.id,
    page: m.page,
    sourceRef: null,
    modifiedAt: m.modifiedAt,
    author: m.author,
    kind: 'highlight',
    quads: m.quads,
    color: UNMARK_COLOR,
    opacity: UNMARK_OPACITY,
  }))
}

/** Swallows the next context menu (the one the right-button release brings), for a moment. */
function swallowNextContextMenu() {
  const swallow = (e: Event) => {
    e.preventDefault()
    e.stopPropagation()
    stop()
  }
  const timer = setTimeout(() => stop(), MENU_GUARD_MS)
  function stop() {
    window.removeEventListener('contextmenu', swallow, true)
    clearTimeout(timer)
  }
  window.addEventListener('contextmenu', swallow, true)
}

/** Unmark drags of a tool (see listenForUnmark). */
export interface UnmarkListener {
  /** Starts a drag for a pen button press on text (ToolHandler.startUnmark); false when none starts. */
  start(e: PointerEvent): boolean
  /** Detaches the listeners (and drops a drag in progress). */
  stop(): void
}

/** Bit of PointerEvent.buttons for the pen's eraser end (see penButton). */
const ERASER_END_BIT = 32

/**
 * Right-button unmark drags while `kind()` is non-null (the markup the active
 * tool makes), and pen-button ones started through `start`. The tint is
 * previewed through ctx.pagePreviews, rebuilt at most once per animation frame.
 */
export function listenForUnmark(ctx: ToolContext, kind: () => TextMarkupKind | null): UnmarkListener {
  let drag: {
    pointerId: number
    kind: TextMarkupKind
    x: number
    y: number
    moved: boolean
    anchor: Caret | null
    focus: Caret | null
    /** Where the drag may go in the gaps between text items: its text box, or the pages' text. */
    layers: () => [Element, TextLayerPage][]
    /** The buttons bit that must stay down: the right (or pen side) button, or the pen's eraser end. */
    held: number
    /** Started with a pen button: a release without a drag opens no page menu either. */
    pen: boolean
  } | null = null
  let frame: number | null = null

  function range(): Range | null {
    if (!drag?.anchor || !drag.focus) return null
    const r = rangeBetween(drag.anchor, drag.focus)
    return r.collapsed ? null : r
  }

  /** The range's quads per page (one entry per page with selected text). */
  function cuts(r: Range): HighlightAnnotation[] {
    return markupFromSelection(
      { rangeCount: 1, getRangeAt: () => r },
      (page, quads) => ({
        id: `unmark-${page}`,
        page,
        sourceRef: null,
        modifiedAt: '',
        author: '',
        kind: 'highlight',
        quads,
        color: UNMARK_COLOR,
        opacity: UNMARK_OPACITY,
      }),
      textLayers(),
      { spaces: true },
    )
  }

  function preview() {
    frame = null
    const r = range()
    ctx.pagePreviews?.set(r ? cuts(r) : [])
  }

  function end(commit: boolean) {
    const d = drag
    drag = null
    if (!d) return
    if (frame !== null) cancelAnimationFrame(frame)
    frame = null
    if (!d.moved) {
      // A pen side-button tap would open the page menu, which a pen user never asked for.
      if (d.pen && d.held === 2) swallowNextContextMenu()
      return
    }
    ctx.pagePreviews?.set([])
    swallowNextContextMenu()
    if (!commit || !d.anchor || !d.focus) return
    const r = rangeBetween(d.anchor, d.focus)
    if (r.collapsed) return
    const cmd = unmarkCommand(ctx.session.store, d.kind, cuts(r))
    if (cmd) ctx.execute(cmd)
  }

  /** Starts a drag at press `e` on text; false when the tool makes no markup now or `e` is not on text. */
  function begin(e: PointerEvent, held: number, pen: boolean): boolean {
    const k = kind()
    const t = e.target
    const layer = k && t instanceof Node ? layerOf(t) : undefined
    if (!k || !layer) return false
    end(false)
    const layers = layer[1].freeText ? () => [layer] : pageTextLayers
    const anchor = caretAt(e.clientX, e.clientY) ?? gapCaretAt(layers(), e.clientX, e.clientY)
    drag = { pointerId: e.pointerId, kind: k, x: e.clientX, y: e.clientY, moved: false, anchor, focus: null, layers, held, pen }
    return true
  }

  function onPointerDown(e: PointerEvent) {
    // A pen's buttons are the overlay's (see penButtonAction in tools/rightClick.ts).
    if (e.button !== 2 || e.pointerType === 'pen') return
    begin(e, 2, false)
  }

  function onPointerMove(e: PointerEvent) {
    if (!drag || e.pointerId !== drag.pointerId) return
    // Its button released while another is still held: the drag ends here.
    if ((e.buttons & drag.held) === 0) return end(true)
    if (!drag.moved && Math.hypot(e.clientX - drag.x, e.clientY - drag.y) <= DRAG_THRESHOLD_PX) return
    drag.moved = true
    const caret = caretAt(e.clientX, e.clientY) ?? gapCaretAt(drag.layers(), e.clientX, e.clientY)
    if (!caret) return
    if (!drag.anchor) drag.anchor = caret
    else drag.focus = caret
    if (frame === null) frame = requestAnimationFrame(preview)
  }

  function onPointerUp(e: PointerEvent) {
    if (drag && e.pointerId === drag.pointerId) end(true)
  }

  function onPointerCancel(e: PointerEvent) {
    if (drag && e.pointerId === drag.pointerId) end(false)
  }

  window.addEventListener('pointerdown', onPointerDown, true)
  window.addEventListener('pointermove', onPointerMove)
  window.addEventListener('pointerup', onPointerUp)
  window.addEventListener('pointercancel', onPointerCancel)
  return {
    start: (e) => begin(e, (e.buttons & ERASER_END_BIT) !== 0 || e.button === 5 ? ERASER_END_BIT : 2, true),
    stop() {
      end(false)
      window.removeEventListener('pointerdown', onPointerDown, true)
      window.removeEventListener('pointermove', onPointerMove)
      window.removeEventListener('pointerup', onPointerUp)
      window.removeEventListener('pointercancel', onPointerCancel)
    },
  }
}
