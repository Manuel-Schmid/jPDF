import { hitAnnotations } from '../../core/geometry/hit'
import { cutInk, separateParts } from '../../core/geometry/cut'
import type { Annotation, InkAnnotation, Point } from '../../core/session/model'
import { isEditable, newId } from '../../core/session/model'
import { addAnnotationsAbove, compositeCommand, deleteAnnotations, updateAnnotations } from '../../core/session/commands'
import type { Command } from '../../core/session/history.svelte'
import type { PagePointerEvent, ToolContext, ToolDefinition, ToolHandler } from '../../core/registry/tools'
import type { ToolInstance } from '../../core/settings/settings.svelte'
import { circleCursor, STROKE_CURSOR } from './cursor'
import { createErasePages, type ErasePages, type PageSpot } from './pages'
import Icon from './Icon.svelte'
import Options from './Options.svelte'

/** Radius in screen pixels of the whole-stroke eraser (the partial one's is set, see EraserSettings.diameter). */
export const ERASER_RADIUS_PX = 6

const erasable = (a: Annotation): boolean =>
  a.kind === 'ink' || a.kind === 'highlight' || a.kind === 'underline' || a.kind === 'strikeout' || a.kind === 'shape' || a.kind === 'line'

/** What an eraser removes: everything erasable, or only freehand marker strokes (SmartMark text mode). */
export type EraserScope = 'all' | 'markerStrokes'

/**
 * How the eraser treats pen and marker strokes: 'stroke' erases a touched
 * annotation whole, 'partial' cuts out only the part under the eraser (other
 * kinds are still erased whole).
 */
export type EraserMode = 'stroke' | 'partial'

/** Range of the partial eraser's diameter; the largest one's cursor just fits the size browsers always show (see cursor.ts). */
export const MIN_DIAMETER = 6
export const MAX_DIAMETER = 30

export interface EraserSettings {
  /** Absent in older saved settings: 'stroke'. */
  mode: EraserMode
  /** Of the partial eraser, in screen pixels at every zoom. Absent in older saved settings: 12. */
  diameter: number
}

const DEFAULTS: EraserSettings = { mode: 'stroke', diameter: 2 * ERASER_RADIUS_PX }

/** Stored settings with what is missing filled in and the diameter in range. */
export function eraserSettings(s: Partial<EraserSettings> | null | undefined): EraserSettings {
  const d = s?.diameter
  return {
    mode: s?.mode === 'partial' ? 'partial' : 'stroke',
    diameter: typeof d === 'number' && Number.isFinite(d) ? Math.min(MAX_DIAMETER, Math.max(MIN_DIAMETER, d)) : DEFAULTS.diameter,
  }
}

/** The settings of the toolbar's eraser, which the right-button and pen erasers follow too. */
export function eraserSettingsOf(toolbar: readonly ToolInstance[]): EraserSettings {
  return eraserSettings(toolbar.find((i) => i.type === 'eraser')?.settings as Partial<EraserSettings> | null | undefined)
}

/** The cursor for an eraser with these settings: it shows what a press erases. */
export function eraserCursor(settings: Partial<EraserSettings>): string {
  const { mode, diameter } = eraserSettings(settings)
  return mode === 'partial' ? circleCursor(diameter) : STROKE_CURSOR
}

const markerStroke = (a: Annotation): boolean => a.kind === 'ink' && a.role === 'marker'

export function createEraserHandler(ctx: ToolContext, scope: EraserScope = 'all', settings: () => EraserSettings = () => DEFAULTS): ToolHandler {
  const canErase = scope === 'markerStrokes' ? markerStroke : erasable
  let erased: Map<string, Annotation> | null = null
  /**
   * Partial mode: ink annotations cut so far, as they are now (possibly with
   * no strokes left), by id. Copies: the store is changed only on up.
   */
  let cut: Map<string, InkAnnotation> | null = null
  /** The stroke each cut piece comes from (see cutInk). */
  let origins = new Map<Point[], Point[]>()
  let prev: Point | null = null
  /** The drag's eraser radius in screen pixels. */
  let radiusPx = ERASER_RADIUS_PX
  /** Something was erased or cut since the last publish: most moves change nothing. */
  let dirty = false
  /** Maps the drag onto the pages it passes over (only where the viewer reports page frames). */
  let pages: ErasePages | null = null

  function reset() {
    erased = null
    cut = null
    origins = new Map()
    prev = null
    dirty = false
    pages = null
    ctx.hidden.set([])
    ctx.pagePreviews?.set([])
  }

  /** The home page's top-left corner in client px now. */
  const originOf = (e: PagePointerEvent): Point => [e.native.clientX - e.screen[0], e.native.clientY - e.screen[1]]

  /** Erases under the circle around `p` (home page PDF space) on every page it overlaps. */
  function eraseAt(p: Point, e: PagePointerEvent) {
    if (!erased) return
    if (!pages) {
      eraseOn({ page: e.page, p, radius: radiusPx / e.vp.scale, scale: e.vp.scale })
      return
    }
    for (const spot of pages.under(p, radiusPx, originOf(e))) eraseOn(spot)
  }

  /** Erases under the circle on one page, in that page's PDF space. */
  function eraseOn({ page: pageIndex, p, radius, scale }: PageSpot) {
    const done = erased
    if (!done) return
    const page = ctx.session.store.byPage(pageIndex)
    if (cut) {
      for (const a of page) {
        if (a.kind !== 'ink' || !canErase(a) || !isEditable(a)) continue
        const now = cut.get(a.id) ?? a
        if (now.strokes.length === 0) continue
        // Specks are dropped with the cut; a large eraser drops no longer ones, which would be outside its circle.
        const next = cutInk(now, p, radius, Math.min(radiusPx, ERASER_RADIUS_PX) / scale, origins)
        if (next) {
          cut.set(a.id, next)
          dirty = true
        }
      }
    }
    const candidates = page.filter((a) => isEditable(a) && !done.has(a.id) && !(cut && a.kind === 'ink'))
    for (const a of hitAnnotations(candidates, p, radius, canErase)) {
      done.set(a.id, a)
      dirty = true
    }
  }

  /** Tests the segment prev→p at spacing no larger than the radius (or 6 px, for smooth edges), so fast drags skip nothing. */
  function eraseTo(p: Point, e: PagePointerEvent) {
    const spacing = Math.min(radiusPx, ERASER_RADIUS_PX) / e.vp.scale
    const from = prev ?? p
    const steps = Math.max(1, Math.ceil(Math.hypot(p[0] - from[0], p[1] - from[1]) / spacing))
    for (let i = 1; i <= steps; i++) {
      const t = i / steps
      eraseAt([from[0] + (p[0] - from[0]) * t, from[1] + (p[1] - from[1]) * t], e)
    }
    prev = p
  }

  /** Hides what is erased and touched; cut strokes are drawn as previews (with their ids) in their place. */
  function publish() {
    if (!erased || !dirty) return
    dirty = false
    ctx.hidden.set(cut ? [...erased.keys(), ...cut.keys()] : erased.keys())
    if (cut) ctx.pagePreviews?.set([...cut.values()].filter((a) => a.strokes.length > 0))
  }

  /** The drag's one undo step: erased annotations deleted, cut ones replaced by what is left of them, parts that came apart as annotations of their own. */
  function command(): Command | null {
    const gone = [...erased!.values()]
    const changes: { before: Annotation; after: Annotation }[] = []
    const added: Command[] = []
    const modifiedAt = new Date().toISOString()
    for (const after of cut?.values() ?? []) {
      const before = ctx.session.store.byPage(after.page).find((a) => a.id === after.id)
      if (!before) continue
      if (after.strokes.length === 0) {
        gone.push(before)
        continue
      }
      const [first, ...rest] = separateParts(after, origins)
      changes.push({ before, after: { ...after, ...first, modifiedAt } })
      if (rest.length > 0) {
        added.push(addAnnotationsAbove(after.id, rest.map((part) => ({ ...after, ...part, id: newId(), sourceRef: null, modifiedAt }))))
      }
    }
    if (changes.length === 0) return gone.length > 0 ? deleteAnnotations(gone) : null
    const parts = [updateAnnotations('Erase', changes), ...added]
    if (gone.length > 0) parts.unshift(deleteAnnotations(gone))
    return compositeCommand('Erase', parts)
  }

  return {
    onPointerDown(e) {
      reset()
      erased = new Map()
      const { mode, diameter } = settings()
      if (mode === 'partial') cut = new Map()
      radiusPx = mode === 'partial' ? diameter / 2 : ERASER_RADIUS_PX
      const frames = ctx.pages
      if (frames && e.vp.viewBox) pages = createErasePages(e.page, e.vp, (q) => frames.frame(q))
      eraseAt(e.pdf, e)
      prev = e.pdf
      publish()
    },
    onPointerMove(e) {
      if (!erased) return
      const coalesced = e.native.getCoalescedEvents?.() ?? []
      if (coalesced.length > 0) {
        for (const c of coalesced) eraseTo(e.toPdf(c.clientX, c.clientY), e)
      } else {
        eraseTo(e.pdf, e)
      }
      publish()
    },
    onPointerUp(e) {
      if (!erased) return
      eraseTo(e.pdf, e)
      const c = command()
      reset()
      if (c) ctx.execute(c)
    },
    onPointerCancel: reset,
    onDeactivate: reset,
  }
}

export const eraserTool: ToolDefinition<EraserSettings> = {
  type: 'eraser',
  displayName: 'Eraser',
  description: 'Erase strokes, text markup and shapes',
  shortcut: 'E',
  Icon,
  defaultSettings: DEFAULTS,
  Options,
  cursor: eraserCursor,
  defaultLocked: true,
  allowMultipleInstances: false,
  createHandler: (ctx, settings) => createEraserHandler(ctx, 'all', () => eraserSettings(settings())),
}
