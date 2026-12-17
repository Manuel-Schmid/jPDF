import type { HighlightAnnotation } from '../../core/session/model'
import { newId } from '../../core/session/model'
import type { ToolContext } from '../../core/registry/tools'
import { settings as appSettings } from '../../core/settings/settings.svelte'
import { toasts } from '../../ui/toasts.svelte'
import type { ScreenRect } from '../../core/geometry/quads'
import { previewId } from '../../core/viewer/annotationView.svelte'
import { listenForTextSelection as onTextSelected, markupFromSelection, withSpaces, type Ranges } from '../shared/textMarkup'
import type { MarkerSettings } from './settings'
import { highlightsCommand } from './merging'
import { coveredBySameStyle, penRemarkCommand, unmarkPreview, type CoverCache } from '../shared/unmark'
import { canvasOf, markStyle, patchFor, rectSamples, sampleDark } from './background'

/**
 * "Selectable": a page pasted from another file shows text but has no text
 * layer (see TextLayer), so "no text" would be wrong there.
 */
export const NO_TEXT_MESSAGE = 'No selectable text on this page. Use freehand mode or turn on SmartMark.'
/** The no-text hint shows at most once in this long (ms), so repeated presses don't pile up toasts. */
export const NO_TEXT_HINT_MS = 5000

/**
 * Commits the native text selection as highlights when a pointer is released
 * while the marker is in text mode. While it is dragged out, the highlights
 * themselves are previewed (the selection is not drawn: it follows the text
 * layer's substitute font, not the page's letters). A pen drag over text
 * already all highlighted in the same style unmarks it instead (previewed in
 * the unmark tint, see penRemarkCommand). Returns the detach function.
 */
export function listenForTextSelection(ctx: ToolContext, settings: () => MarkerSettings): () => void {
  /** Whether each page is dark under the drag being previewed: read once per drag, not every frame. */
  const darkPages = new Map<number, boolean>()
  /** The pen drag's same-style highlights per page (see coveredBySameStyle): read once per drag too. */
  const cover: CoverCache = new Map()

  function build(
    sel: Ranges,
    id: (page: number) => string,
    isDark: (page: number, layer: Element, rects: ScreenRect[]) => boolean,
  ): HighlightAnnotation[] {
    const s = settings()
    const modifiedAt = new Date().toISOString()
    return markupFromSelection(sel, (page, quads, { layer, rects }): HighlightAnnotation => {
      // See-through: on every page with that look, else on a dark page,
      // where multiply would vanish. Light pages keep the default (no
      // `blend`: multiply).
      const dark = appSettings.data.preferences.markerLook === 'seeThrough' || isDark(page, layer, rects)
      const look = markStyle(dark, s.opacity)
      return {
        id: id(page),
        page,
        sourceRef: null,
        modifiedAt,
        author: appSettings.data.author,
        kind: 'highlight',
        quads,
        color: s.color,
        opacity: look.opacity,
        ...(dark ? { blend: 'normal' as const } : {}),
      }
    })
  }

  const readDark = (layer: Element, rects: ScreenRect[]) =>
    sampleDark(canvasOf(layer.parentElement), rectSamples(rects), patchFor(rects)) === true

  function preview(sel: Ranges | null, pointerType: string) {
    if (!sel) {
      darkPages.clear()
      cover.clear()
      ctx.pagePreviews?.set([])
      return
    }
    const start = sel.getRangeAt(0).startContainer
    const list = build(sel, previewId, (page, layer, rects) => {
      let dark = darkPages.get(page)
      if (dark === undefined) {
        // The first frame selects a letter or two, too little to judge by: take its whole piece of text.
        const piece = start instanceof Text && layer.contains(start) ? start.parentElement : null
        dark = readDark(layer, piece ? [piece.getBoundingClientRect()] : rects)
        darkPages.set(page, dark)
      }
      return dark
    })
    const unmarks = pointerType === 'pen' && coveredBySameStyle(ctx.session.store, list, cover)
    ctx.pagePreviews?.set(unmarks ? unmarkPreview(withSpaces(sel, list)) : list)
  }

  return onTextSelected(
    (sel, pointerType) => {
      if (settings().mode !== 'text') return false
      const highlights = build(sel, () => newId(), (_, layer, rects) => readDark(layer, rects))
      if (highlights.length === 0) return false
      const store = ctx.session.store
      // Overlapping highlights of one colour become one layer (no double darkening).
      ctx.execute(
        (pointerType === 'pen' && penRemarkCommand(store, highlights, () => withSpaces(sel, highlights))) ||
          highlightsCommand(store, highlights),
      )
      return true
    },
    preview,
    // Freehand mode: presses near text draw, they never start a selection.
    () => settings().mode === 'text',
  )
}

/** When the no-text hint was last shown (Date.now ms); shared by all marker instances. */
let noTextHintAt = -Infinity

/**
 * Text mode without SmartMark on a page without selectable text (no text layer there):
 * the press draws nothing, so say why, at most once every NO_TEXT_HINT_MS.
 */
export function noteNoText(now = Date.now()): void {
  if (now - noTextHintAt < NO_TEXT_HINT_MS) return
  noTextHintAt = now
  toasts.show(NO_TEXT_MESSAGE)
}
