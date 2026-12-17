import type { Command } from '../../core/session/history.svelte'
import type { Annotation, Quad, TextMarkupAnnotation } from '../../core/session/model'
import { isEditable, newId } from '../../core/session/model'
import { addAnnotations, compositeCommand, deleteAnnotations, mergeAnnotations, updateAnnotation } from '../../core/session/commands'
import { cutQuadGroups, findMergeableTextMarkup, isTextMarkup, mergeHighlightQuads, sameStyle } from '../../core/geometry/merge'
import { rectsToQuads, type ScreenRect } from '../../core/geometry/quads'
import { settings } from '../../core/settings/settings.svelte'
import { isPrimaryPress } from '../../core/platform'
import { onTouchCancel, penNear } from '../../core/viewer/Overlay.svelte'
import { pageTextLayers, textLayerFor, textLayers, type TextLayerPage } from '../../core/viewer/textLayers'
import { startTextDrag, textReach, type TextDrag } from './textDrag'

/**
 * Text markup tools (marker text mode, underline, strike-out): the native
 * selection on the text layers is turned into annotations on pointerup.
 * Tools that preview their result (underline, strike-out) also rebuild it
 * while the selection is dragged out, at most once per frame.
 */

/**
 * Client rects of the selected text inside `root` (text nodes only, so no
 * element boxes). Visits only the text nodes from the range's start to its
 * end, not the whole layer: previews run this every frame of a drag.
 *
 * The text layer lays its text out in a substitute font, so where a
 * selection starts or ends inside a text item its rect is off by the
 * difference in letter widths. Where `layer` knows the real glyph positions
 * (textEdges), each piece's start and end are moved onto them. Blank pieces
 * before the first character are left out, so a selection starting on a
 * space does not widen the mark. A selection of nothing but the space
 * between two words is the gap between them (see blankGapRect), so that
 * space can be marked, or unmarked to split a mark in two.
 *
 * With `spaces`, the space a selection starts or ends on counts as well (see
 * edgeGapRects).
 */
function selectedTextRects(range: Range, root: Element, layer?: TextLayerPage, spaces = false): ScreenRect[] {
  const out = textPieceRects(range, root, layer)
  if (range.collapsed) return out
  if (out.length > 0) return spaces ? [...out, ...edgeGapRects(range, root, layer)] : out
  const gap = blankGapRect(range, root, layer)
  return gap ? [gap] : out
}

function textPieceRects(range: Range, root: Element, layer?: TextLayerPage): ScreenRect[] {
  const out: ScreenRect[] = []
  const walker = root.ownerDocument.createTreeWalker(root, NodeFilter.SHOW_TEXT)
  const start = range.startContainer
  let n: Node | null
  if (start !== root && root.contains(start)) {
    walker.currentNode = start
    n = start.nodeType === Node.TEXT_NODE ? start : walker.nextNode()
  } else {
    n = walker.nextNode()
  }
  for (; n; n = walker.nextNode()) {
    // Text nodes after the range's end: none of the rest is selected.
    if (range.comparePoint(n, 0) > 0) break
    if (!range.intersectsNode(n)) continue
    const text = n.nodeValue ?? ''
    const from = n === range.startContainer ? range.startOffset : 0
    const to = n === range.endContainer ? range.endOffset : text.length
    if (out.length === 0 && text.slice(from, to).trim() === '') continue
    const part = root.ownerDocument.createRange()
    part.selectNodeContents(n)
    if (n === range.startContainer) part.setStart(n, range.startOffset)
    if (n === range.endContainer) part.setEnd(n, range.endOffset)
    const rects = Array.from(part.getClientRects())
    if (rects.length === 1 && layer) out.push(onGlyphs(rects[0], layer, n as Text, from, to))
    else out.push(...rects)
  }
  return out
}

/**
 * `rect` (a selected piece of a text node) with its start and end moved onto
 * the real glyphs, along the text's direction on screen: left and right for
 * horizontal text, top and bottom for vertical text (a page turned by 90°).
 * Text at another angle, and pieces whose glyphs are unknown, keep the rect.
 */
function onGlyphs(rect: ScreenRect, layer: TextLayerPage, node: Text, start: number, end: number): ScreenRect {
  const edges = layer.textEdges?.(node, start, end)
  if (!edges || !layer.toClient) return rect
  const [ax, ay] = layer.toClient(...edges[0])
  const [bx, by] = layer.toClient(...edges[1])
  const dx = Math.abs(bx - ax), dy = Math.abs(by - ay)
  const r = { left: rect.left, top: rect.top, right: rect.right, bottom: rect.bottom }
  if (dy <= dx * 0.05) {
    r.left = Math.min(ax, bx)
    r.right = Math.max(ax, bx)
  } else if (dx <= dy * 0.05) {
    r.top = Math.min(ay, by)
    r.bottom = Math.max(ay, by)
  }
  return r
}

/** How many text nodes beside a blank selection are searched for the letters around it. */
const GAP_SEARCH_NODES = 4
/** A word gap is at most this many line heights wide: wider, the letters are not neighbours (e.g. columns). */
const GAP_MAX_LINE_HEIGHTS = 2

/** A character of a text layer: its text node and index there. */
interface Char {
  node: Text
  index: number
}

/**
 * The nearest non-blank character before (dir -1) or after (dir 1) the
 * boundary point (node, offset) in `root`, searching a few text nodes; null
 * when there is none, or the boundary is not in a text node.
 */
function charBeside(root: Element, node: Node, offset: number, dir: -1 | 1): Char | null {
  if (!(node instanceof Text)) return null
  const walker = root.ownerDocument.createTreeWalker(root, NodeFilter.SHOW_TEXT)
  walker.currentNode = node
  let n: Node | null = node
  let i = dir < 0 ? offset - 1 : offset
  for (let visited = 0; n && visited < GAP_SEARCH_NODES; visited++) {
    const text = n.nodeValue ?? ''
    for (; i >= 0 && i < text.length; i += dir) {
      if (!/\s/.test(text[i])) return { node: n as Text, index: i }
    }
    n = dir < 0 ? walker.previousNode() : walker.nextNode()
    i = dir < 0 ? (n?.nodeValue ?? '').length - 1 : 0
  }
  return null
}

/** Client rect of one character, its start and end moved onto its real glyph where known. */
function charRect(c: Char, layer?: TextLayerPage): ScreenRect | null {
  const r = c.node.ownerDocument.createRange()
  r.setStart(c.node, c.index)
  r.setEnd(c.node, c.index + 1)
  const rect = r.getClientRects()[0]
  if (!rect) return null
  return layer ? onGlyphs(rect, layer, c.node, c.index, c.index + 1) : rect
}

/** Length of the overlap of [a0, a1] and [b0, b1] (negative when apart). */
const overlap = (a0: number, a1: number, b0: number, b1: number) => Math.min(a1, b1) - Math.max(a0, b0)

/**
 * For a selection of only blanks (a space, or the gap between two text
 * items, which has no character at all): the gap from the letter before it
 * to the letter after it, as high as the two, when both are side by side on
 * one line, along the text's direction on screen. Null otherwise (blanks at
 * a line's end, letters on different lines or too far apart).
 */
function blankGapRect(range: Range, root: Element, layer?: TextLayerPage): ScreenRect | null {
  return gapRect(
    charBeside(root, range.startContainer, range.startOffset, -1),
    charBeside(root, range.endContainer, range.endOffset, 1),
    layer,
  )
}

/** The gap between the letters `before` and `after` it (see blankGapRect). */
function gapRect(before: Char | null, after: Char | null, layer?: TextLayerPage): ScreenRect | null {
  const a = before && charRect(before, layer)
  const b = after && charRect(after, layer)
  if (!a || !b) return null
  const height = Math.min(a.bottom - a.top, b.bottom - b.top)
  const width = Math.min(a.right - a.left, b.right - b.left)
  // Side by side (horizontal text): the gap runs between their left and right edges.
  if (overlap(a.top, a.bottom, b.top, b.bottom) > height / 2) {
    const left = Math.min(a.right, b.right)
    const right = Math.max(a.left, b.left)
    if (right <= left || right - left > height * GAP_MAX_LINE_HEIGHTS) return null
    return { left, right, top: Math.min(a.top, b.top), bottom: Math.max(a.bottom, b.bottom) }
  }
  // One above the other (text running down the screen, on a page turned by 90°).
  if (overlap(a.left, a.right, b.left, b.right) > width / 2) {
    const top = Math.min(a.bottom, b.bottom)
    const bottom = Math.max(a.top, b.top)
    if (bottom <= top || bottom - top > width * GAP_MAX_LINE_HEIGHTS) return null
    return { top, bottom, left: Math.min(a.left, b.left), right: Math.max(a.right, b.right) }
  }
  return null
}

/**
 * The word gaps `range` starts and ends on, beside the letters it selects:
 * a space it starts or ends with (which the rects on the real glyphs leave
 * out), or the bare gap between two text items at its start or end.
 */
function edgeGapRects(range: Range, root: Element, layer?: TextLayerPage): ScreenRect[] {
  const out: ScreenRect[] = []
  for (const dir of [1, -1] as const) {
    const node = dir > 0 ? range.startContainer : range.endContainer
    const offset = dir > 0 ? range.startOffset : range.endOffset
    if (!(node instanceof Text) || !root.contains(node)) continue
    const text = node.data
    // A blank is selected right at the boundary, or the boundary is at the
    // item's end right beside a letter (the gap to the next item follows).
    const blank = dir > 0 ? /\s/.test(text[offset] ?? '') : /\s/.test(text[offset - 1] ?? '')
    const itemEdge = dir > 0 ? offset === text.length && /\S/.test(text[offset - 1] ?? '') : offset === 0 && /\S/.test(text[0] ?? '')
    if (!blank && !itemEdge) continue
    // The nearest letters on the selected side and on the other side of the boundary.
    const inner = charBeside(root, node, offset, dir)
    const outer = charBeside(root, node, offset, dir > 0 ? -1 : 1)
    const gap = dir > 0 ? gapRect(outer, inner, layer) : gapRect(inner, outer, layer)
    if (gap) out.push(gap)
  }
  return out
}

/** The native selection, or any ranges (e.g. one built from caret positions). */
export type Ranges = Pick<Selection, 'rangeCount' | 'getRangeAt'>

/**
 * One annotation per text layer (page) the selection touches, built by `make`
 * from that page's merged quads (and, for tools that look at the page under
 * the text, the layer element and the selected text's client rects). Pages
 * whose selected text yields no quad are skipped. On a layer of text boxes
 * (TextLayerPage.freeText) it is one annotation per box instead, linked to
 * its box (`hostId`), so deleting the box can take its markup along.
 *
 * `spaces`: the space the selection starts or ends on is part of it. For
 * unmarking, so a word can go together with the space beside it; new markup
 * leaves it out, so that it starts and ends at the words.
 */
export function markupFromSelection<T extends TextMarkupAnnotation>(
  sel: Ranges,
  make: (page: number, quads: Quad[], source: { layer: Element; rects: ScreenRect[] }) => T,
  layers: Iterable<[Element, TextLayerPage]> = textLayers(),
  { spaces = false }: { spaces?: boolean } = {},
): T[] {
  const out: T[] = []
  for (const [el, info] of layers) {
    const parts: [Element, string | undefined][] = info.freeText
      ? [...el.querySelectorAll('[data-box-id]')].map((box) => [box, box.getAttribute('data-box-id') || undefined])
      : [[el, undefined]]
    for (const [root, hostId] of parts) {
      const rects: ScreenRect[] = []
      for (let i = 0; i < sel.rangeCount; i++) {
        const range = sel.getRangeAt(i)
        if (range.intersectsNode(root)) rects.push(...selectedTextRects(range, root, info, spaces))
      }
      const quads = rectsToQuads(rects, info.toPdf)
      if (quads.length === 0) continue
      const m = make(info.page, quads, { layer: el, rects })
      if (!hostId) {
        out.push(m)
        continue
      }
      // Ids made per page (previews, unmark cuts) repeat for a page's other boxes.
      const id = out.some((o) => o.id === m.id) ? `${m.id}-${hostId}` : m.id
      out.push({ ...m, id, hostId })
    }
  }
  return out.sort((a, b) => a.page - b.page)
}

/** `markup` (made from `sel`) reaching over the spaces `sel` starts and ends on as well, to unmark with. */
export function withSpaces<T extends TextMarkupAnnotation>(sel: Ranges, markup: readonly T[]): T[] {
  if (markup.length === 0) return []
  const wide = markupFromSelection(
    sel,
    (page, quads) => ({ ...markup[0], hostId: undefined, page, quads }),
    textLayers(),
    { spaces: true },
  )
  return markup.map((m) => ({
    ...m,
    quads: wide.find((w) => w.page === m.page && w.hostId === m.hostId)?.quads ?? m.quads,
  }))
}

/** Returns a clone of `range` with trailing whitespace characters trimmed from its end. */
export function trimTrailingWhitespace(range: Range): Range {
  const out = range.cloneRange()
  if (out.collapsed) return out
  if (out.endContainer.nodeType === Node.TEXT_NODE) {
    const text = out.endContainer.nodeValue ?? ''
    const floor = out.endContainer === out.startContainer ? out.startOffset : 0
    let end = out.endOffset
    while (end > floor && /\s/.test(text[end - 1])) end--
    if (end > floor) {
      out.setEnd(out.endContainer, end)
      return out
    }
    if (out.endContainer === out.startContainer) {
      out.setEnd(out.startContainer, floor)
      return out
    }
  }
  const root = out.commonAncestorContainer
  const nodes: Text[] = []
  const walker = (root.ownerDocument ?? document).createTreeWalker(root, NodeFilter.SHOW_TEXT)
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    if (out.comparePoint(n, 0) > 0) break
    if (out.intersectsNode(n)) nodes.push(n as Text)
  }
  for (let i = nodes.length - 1; i >= 0; i--) {
    const node = nodes[i]
    const text = node.nodeValue ?? ''
    const start = node === out.startContainer ? out.startOffset : 0
    let end = node === out.endContainer ? out.endOffset : text.length
    while (end > start && /\s/.test(text[end - 1])) end--
    if (end > start) {
      out.setEnd(node, end)
      return out
    }
  }
  out.collapse(true)
  return out
}

function trimmedRanges(sel: Selection): Ranges {
  const trimmed: Range[] = []
  for (let i = 0; i < sel.rangeCount; i++) {
    const r = trimTrailingWhitespace(sel.getRangeAt(i))
    if (!r.collapsed) trimmed.push(r)
  }
  return {
    rangeCount: trimmed.length,
    getRangeAt: (i) => trimmed[i],
  }
}

/** A non-empty selection, or null. */
function currentSelection(): Selection | null {
  const sel = window.getSelection()
  return sel && !sel.isCollapsed && sel.rangeCount > 0 ? sel : null
}

/** A second press this soon (ms) and close (px) after the last is a double/triple click. */
const MULTI_CLICK_MS = 500
const MULTI_CLICK_PX = 6

/**
 * The text layer a press selects in: the one it landed on, or, for a press
 * the overlay took (no hover before a touch, or a stale hover), the layer
 * of its page when the press is within reach of text there.
 */
function pressLayer(e: PointerEvent, t: Node): [Element, TextLayerPage] | null {
  for (const entry of textLayers()) if (entry[0].contains(t)) return entry
  const hit = textLayerFor(t)
  return hit && textReach(hit[0], hit[1], e.clientX, e.clientY) === 'near' ? hit : null
}

/**
 * Calls `commit` with the native selection when a pointer is released after
 * a left-button press inside a text layer (the overlay does not see that
 * pointerup: it lets input through to the text layer). The selection is
 * cleared when `commit` returns true. Returns the detach function.
 * `commit` and `preview` also get the gesture's PointerEvent.pointerType
 * (a pen re-marking marked text unmarks it, see penRemarkCommand).
 *
 * Mouse and pen presses near text drag the selection out themselves (see
 * startTextDrag); touch, Shift+click and double/triple clicks (word and
 * line selection) keep the browser's native selection.
 *
 * With `preview`, it is called while that gesture changes the selection
 * (batched to one call per animation frame, null for an empty selection)
 * and with null when the gesture ends or the listener is detached.
 *
 * While `active()` is false no press starts a selection (a tool that stays
 * attached in a mode that draws instead, like the marker in freehand mode).
 *
 * Only the pointer that pressed ends the gesture, and a palm touching down
 * while a pen is in range is ignored (as on the overlay), so neither cuts a
 * pen's drag off part-way. A pen drag the browser cancels (pointercancel
 * instead of pointerup) commits what it had selected; other cancelled
 * gestures clear it. Either way no uncommitted selection is left behind.
 */
export function listenForTextSelection(
  commit: (sel: Selection, pointerType: string) => boolean,
  preview?: (sel: Ranges | null, pointerType: string) => void,
  active: () => boolean = () => true,
): () => void {
  // Only a selection dragged out inside a text layer counts: Ctrl+A followed by a
  // click on the toolbar must not mark the whole document.
  let startedInText = false
  let pointerType = ''
  /** The pointer of the gesture in progress (see onPointerUp). */
  let pointerId: number | undefined
  let isMultiClick = false
  let frame: number | null = null
  let previewing = false
  let drag: TextDrag | null = null
  let lastPress: { t: number; x: number; y: number } | null = null

  function endDrag(x?: number, y?: number) {
    const d = drag
    drag = null
    d?.end(x, y)
  }

  function stopPreview() {
    if (frame !== null) cancelAnimationFrame(frame)
    frame = null
    if (previewing) preview?.(null, pointerType)
    previewing = false
  }
  function onSelectionChange() {
    if (!startedInText || frame !== null) return
    frame = requestAnimationFrame(() => {
      frame = null
      if (!startedInText) return
      previewing = true
      const sel = currentSelection()
      const next = sel && isMultiClick ? trimmedRanges(sel) : sel
      preview!(next && next.rangeCount > 0 ? next : null, pointerType)
    })
  }
  function onPointerDown(e: PointerEvent) {
    // Palm rejection: a hand resting on the screen while the pen marks must
    // not end the pen's drag (which would leave its selection half done).
    if (e.pointerType === 'touch' && penNear()) return
    const t = e.target
    stopPreview()
    endDrag()
    isMultiClick = false
    if (e.pointerType === 'touch' && !settings.data.preferences.drawWithFinger) {
      startedInText = false
      pointerType = ''
      return
    }
    pointerType = e.pointerType
    pointerId = e.pointerId
    // Right-button presses (temporary eraser, a Mac Ctrl-click) never select text.
    const layer = isPrimaryPress(e) && t instanceof Node && active() ? pressLayer(e, t) : null
    startedInText = layer !== null
    // Starts loading the page's glyph positions (see selectedTextRects), so
    // they are there by the time the selection is committed.
    void layer?.[1].prepareTextEdges?.()
  }
  /**
   * Bubble phase, so a press the viewer took (Space or middle-button pan
   * stops it in the capture phase) never starts a drag.
   */
  function onPointerDownBubble(e: PointerEvent) {
    const press = { t: e.timeStamp, x: e.clientX, y: e.clientY }
    const repeat =
      lastPress !== null &&
      press.t - lastPress.t < MULTI_CLICK_MS &&
      Math.hypot(press.x - lastPress.x, press.y - lastPress.y) <= MULTI_CLICK_PX
    lastPress = press
    isMultiClick = startedInText && repeat && !e.shiftKey
    const t = e.target
    if (!startedInText || e.defaultPrevented || e.shiftKey || repeat || !(t instanceof Node)) return
    const allowTouch = e.pointerType === 'touch' && settings.data.preferences.drawWithFinger
    if (e.pointerType !== 'mouse' && e.pointerType !== 'pen' && !allowTouch) return
    const hit = pressLayer(e, t)
    // A drag in a text box stays in that box; one in page text moves on to
    // other pages' text, never into a text box (whose layer covers the page).
    if (hit) drag = startTextDrag(e, hit[0], hit[1], hit[1].freeText ? () => [hit] : pageTextLayers)
  }
  /** Another pointer than the gesture's (a second finger, the mouse while the pen marks). */
  const otherPointer = (e: PointerEvent) => startedInText && e.pointerId !== pointerId

  function onPointerUp(e: PointerEvent) {
    if (otherPointer(e)) return
    finish(e.clientX, e.clientY)
  }
  /** Ends the gesture at client point (x, y), if given, and commits its selection. */
  function finish(x?: number, y?: number) {
    const fromText = startedInText
    const multiClick = isMultiClick
    const type = pointerType
    startedInText = false
    isMultiClick = false
    endDrag(x, y)
    stopPreview()
    pointerType = ''
    if (!fromText) return
    const sel = currentSelection()
    if (!sel) return
    if (multiClick) {
      const trimmed = trimmedRanges(sel)
      sel.removeAllRanges()
      for (let i = 0; i < trimmed.rangeCount; i++) sel.addRange(trimmed.getRangeAt(i))
      if (sel.isCollapsed || sel.rangeCount === 0) return
    }
    if (commit(sel, type)) sel.removeAllRanges()
  }
  function onPointerCancel(e: PointerEvent) {
    if (otherPointer(e)) return
    // Windows Ink may cancel a pen stroke (e.g. taking it for a gesture):
    // the selection dragged out so far is what the pen marked.
    if (startedInText && pointerType === 'pen') return finish()
    const fromText = startedInText
    startedInText = false
    pointerType = ''
    isMultiClick = false
    endDrag()
    stopPreview()
    if (fromText) window.getSelection()?.removeAllRanges()
  }
  const stopTouchCancel = onTouchCancel(() => {
    if (pointerType !== 'touch') return
    startedInText = false
    pointerType = ''
    isMultiClick = false
    endDrag()
    stopPreview()
    window.getSelection()?.removeAllRanges()
  })
  window.addEventListener('pointerdown', onPointerDown, true)
  window.addEventListener('pointerdown', onPointerDownBubble)
  window.addEventListener('pointerup', onPointerUp)
  window.addEventListener('pointercancel', onPointerCancel)
  if (preview) document.addEventListener('selectionchange', onSelectionChange)
  return () => {
    startedInText = false
    pointerType = ''
    isMultiClick = false
    endDrag()
    stopPreview()
    stopTouchCancel()
    window.removeEventListener('pointerdown', onPointerDown, true)
    window.removeEventListener('pointerdown', onPointerDownBubble)
    window.removeEventListener('pointerup', onPointerUp)
    window.removeEventListener('pointercancel', onPointerCancel)
    if (preview) document.removeEventListener('selectionchange', onSelectionChange)
  }
}

interface PageSource {
  byPage(page: number): Annotation[]
}

/**
 * Cuts `cut` out of each of `annotations` (text markup): an annotation keeps
 * what lies outside it or, with nothing left, is deleted. A cut in the middle
 * leaves separate pieces (see cutQuadGroups): the first stays the annotation,
 * each other one becomes a new annotation of the same style, so erasing or
 * restyling one piece leaves the others alone (and no annotation's box spans
 * the unmarked gap in other viewers). Commands for the changed ones only;
 * empty when nothing changes.
 */
export function cutMarkupCommands(
  annotations: readonly TextMarkupAnnotation[],
  cut: Quad[],
  modifiedAt: string,
): Command[] {
  const updates: Command[] = []
  const deleted: Annotation[] = []
  const pieces: Annotation[] = []
  for (const a of annotations) {
    const groups = cutQuadGroups(a.quads, cut)
    const quads = groups.flat()
    if (groups.length === 1 && quads.length === a.quads.length && quads.every((q, i) => q === a.quads[i])) continue
    if (groups.length === 0) {
      deleted.push(a)
      continue
    }
    const [first, ...rest] = groups
    updates.push(updateAnnotation(a, { ...a, quads: first, modifiedAt }))
    for (const g of rest) pieces.push({ ...a, id: newId(), sourceRef: null, quads: g, modifiedAt })
  }
  return [
    ...(deleted.length > 0 ? [deleteAnnotations(deleted)] : []),
    ...updates,
    ...(pieces.length > 0 ? [addAnnotations(pieces)] : []),
  ]
}

/**
 * Commit of new text markup (one per page). Markup of the same kind in
 * another style (colour, for highlights also opacity) loses the part under
 * the new markup, so re-marking replaces the old colour instead of mixing
 * with it or stacking a second line. Then each is merged into the
 * overlapping markup of the same style on its page (quads joined per line,
 * the oldest surviving), else added. Other kinds are left alone, and so is
 * markup on other text (another text box, or the page text: hostId). One
 * undo step for all of it.
 */
export function textMarkupCommand<T extends TextMarkupAnnotation>(
  store: PageSource,
  fresh: T[],
): Command {
  const added: T[] = []
  const cuts: Command[] = []
  const merges: Command[] = []
  for (const m of fresh) {
    const page = store.byPage(m.page).filter(isEditable)
    const restyled = page.filter(
      (a) => isTextMarkup(a) && a.kind === m.kind && a.hostId === m.hostId && !sameStyle(a, m),
    ) as TextMarkupAnnotation[]
    cuts.push(...cutMarkupCommands(restyled, m.quads, m.modifiedAt))
    // The cut only changes markup of another style, so the merge candidates are unaffected.
    const found = findMergeableTextMarkup(page, m)
    if (found.length === 0) {
      added.push(m)
      continue
    }
    const [oldest, ...rest] = found
    const quads = mergeHighlightQuads([
      ...oldest.quads,
      ...rest.flatMap((a) => a.quads),
      ...m.quads,
    ])
    merges.push(mergeAnnotations(oldest, { ...oldest, quads, modifiedAt: m.modifiedAt }, rest))
  }
  if (cuts.length === 0 && merges.length === 0) return addAnnotations(added)
  return compositeCommand('Add annotation', [
    ...cuts,
    ...(added.length > 0 ? [addAnnotations(added)] : []),
    ...merges,
  ])
}
