import type { LaserStroke, LaserTrail } from '../registry/tools'
import type { Point, RGB } from '../session/model'
import { createStrokeSmoother } from '../geometry/smoothing'
import { rgbToHex } from '../../ui/color'

/** How long (ms) a stroke stays after the pointer lifts; it fades out during the last part (see LaserTrail.svelte). */
export const FADE_MS = 1500
/** Widths (CSS px, at every zoom) of a stroke's glow and of its bright core. */
export const GLOW_PX = 12
export const CORE_PX = 4

const SVG_NS = 'http://www.w3.org/2000/svg'

/** Runs a callback on the next animation frame; returns what cancels it. */
export type RequestFrame = (cb: () => void) => () => void

const animationFrame: RequestFrame = (cb) => {
  const id = requestAnimationFrame(cb)
  return () => cancelAnimationFrame(id)
}

/**
 * Draws laser strokes into `svg`, which lies over the pages and scrolls with
 * them: points come in client coordinates and are kept relative to the
 * layer, so a stroke stays where it was drawn on the page. A stroke is
 * smoothed like a pen stroke (createStrokeSmoother, in layer px, which are
 * screen px) and drawn as a <g> of two paths, glow and core. Moves only
 * record points; the paths are redrawn at most once per animation frame, as
 * the pen's live preview is. Ended strokes get the `fading` class (a CSS
 * opacity animation) and are removed after FADE_MS; nothing runs once they
 * are gone.
 */
export class TrailLayer implements LaserTrail {
  private timers = new Set<ReturnType<typeof setTimeout>>()
  /** Cancels the pending frame of each stroke still being drawn. */
  private frames = new Set<() => void>()

  constructor(
    private svg: SVGSVGElement,
    private fadeMs = FADE_MS,
    private requestFrame: RequestFrame = animationFrame,
  ) {}

  start(at: Point, color: RGB): LaserStroke {
    const hex = rgbToHex(color)
    const g = document.createElementNS(SVG_NS, 'g')
    g.setAttribute('class', 'laser-stroke')
    const glow = path(hex, GLOW_PX, 0.35)
    const core = path(hex, CORE_PX, 1)
    g.append(glow, core)
    this.svg.append(g)
    const raw: Point[] = [this.local(at, this.svg.getBoundingClientRect())]
    const smoother = createStrokeSmoother(raw, 1)
    const draw = () => {
      const d = pathData(smoother.read().points)
      glow.setAttribute('d', d)
      core.setAttribute('d', d)
    }
    draw()
    let cancel: (() => void) | null = null
    const flush = () => {
      if (!cancel) return
      this.frames.delete(cancel)
      cancel()
      cancel = null
      draw()
    }
    let ended = false
    return {
      extend: (points) => {
        if (ended || points.length === 0) return
        const r = this.svg.getBoundingClientRect()
        for (const p of points) raw.push(this.local(p, r))
        if (cancel) return
        const c = this.requestFrame(() => {
          this.frames.delete(c)
          cancel = null
          draw()
        })
        cancel = c
        this.frames.add(c)
      },
      end: () => {
        if (ended) return
        ended = true
        // The last points are drawn before the fade starts.
        flush()
        g.classList.add('fading')
        const t = setTimeout(() => {
          this.timers.delete(t)
          g.remove()
        }, this.fadeMs)
        this.timers.add(t)
      },
    }
  }

  /** Removes every stroke at once (the zoom changed, or the layer goes away). */
  clear(): void {
    for (const t of this.timers) clearTimeout(t)
    this.timers.clear()
    for (const c of this.frames) c()
    this.frames.clear()
    this.svg.replaceChildren()
  }

  private local(p: Point, r: DOMRect): Point {
    return [p[0] - r.left, p[1] - r.top]
  }
}

/** Tenths of a pixel: enough for a smooth line, and short path strings. */
const round = (v: number) => Math.round(v * 10) / 10

/** The SVG path through `points`; a single point is a zero-length segment, which round caps show as a dot. */
export function pathData(points: readonly Point[]): string {
  if (points.length === 0) return ''
  let d = `M${round(points[0][0])} ${round(points[0][1])}`
  if (points.length === 1) return `${d}l0 0`
  for (let i = 1; i < points.length; i++) d += `L${round(points[i][0])} ${round(points[i][1])}`
  return d
}

function path(color: string, width: number, opacity: number): SVGPathElement {
  const p = document.createElementNS(SVG_NS, 'path')
  p.setAttribute('fill', 'none')
  p.setAttribute('stroke', color)
  p.setAttribute('stroke-width', String(width))
  p.setAttribute('stroke-linecap', 'round')
  p.setAttribute('stroke-linejoin', 'round')
  if (opacity < 1) p.setAttribute('stroke-opacity', String(opacity))
  return p
}
