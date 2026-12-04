import type { HighlightAnnotation } from '../../core/session/model'
import { newId } from '../../core/session/model'
import type { ToolContext } from '../../core/registry/tools'
import { settings as appSettings } from '../../core/settings/settings.svelte'
import { toasts } from '../../ui/toasts.svelte'
import type { ScreenRect } from '../../core/geometry/quads'
import { previewId } from '../../core/viewer/annotationView.svelte'
import { listenForTextSelection as onTextSelected, markupFromSelection, type Ranges } from '../shared/textMarkup'
import type { MarkerSettings } from './settings'
import { highlightsCommand } from './merging'
import { canvasOf, markStyle, patchFor, rectSamples, sampleDark } from './background'

export const FALLBACK_HINT = 'markerFallback'
export const FALLBACK_MESSAGE = 'No selectable text on this page — using freehand marker'

/**
 * Commits the native text selection as highlights when a pointer is released
 * while the marker is in text mode. While it is dragged out, the highlights
 * themselves are previewed (the selection is not drawn: it follows the text
 * layer's substitute font, not the page's letters). Returns the detach function.
 */
export function listenForTextSelection(ctx: ToolContext, settings: () => MarkerSettings): () => void {
  /** Whether each page is dark under the drag being previewed: read once per drag, not every frame. */
  const darkPages = new Map<number, boolean>()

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

  function preview(sel: Ranges | null) {
    if (!sel) {
      darkPages.clear()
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
    ctx.pagePreviews?.set(list)
  }

  return onTextSelected(
    (sel) => {
      if (settings().mode !== 'text') return false
      const highlights = build(sel, () => newId(), (_, layer, rects) => readDark(layer, rects))
      if (highlights.length === 0) return false
      // Overlapping highlights of one colour become one layer (no double darkening).
      ctx.execute(highlightsCommand(ctx.session.store, highlights))
      return true
    },
    preview,
    // Freehand mode: presses near text draw, they never start a selection.
    () => settings().mode === 'text',
  )
}

/**
 * Text mode on a page without text (no text layer there): tells the user
 * once ever that freehand is used instead. Blank space on a page with text
 * draws freehand silently.
 */
export function noteFreehandFallback(): void {
  if (appSettings.data.hints[FALLBACK_HINT]) return
  toasts.show(FALLBACK_MESSAGE)
  appSettings.setHint(FALLBACK_HINT)
}
