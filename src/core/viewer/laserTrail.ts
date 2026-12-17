import type { LaserStroke, LaserTrail } from '../registry/tools'
import type { Point, RGB } from '../session/model'
import { rgbToHex } from '../../ui/color'

/** How long (ms) a stroke stays after the pointer lifts; it fades out during the last part (see LaserTrail.svelte). */
export const FADE_MS = 1500
/** Widths (CSS px, at every zoom) of a stroke's glow and of its bright core. */
export const GLOW_PX = 12
export const CORE_PX = 4

const SVG_NS = 'http://www.w3.org/2000/svg'

/**
 * Draws laser strokes into `svg`, which lies over the pages and scrolls with
 * them: points come in client coordinates and are kept relative to the
 * layer, so a stroke stays where it was drawn on the page. Each stroke is a
 * <g> of two paths (glow and core) whose `d` grows by appending, so a move
 * costs one attribute write per path. Ended strokes get the `fading` class
 * (a CSS opacity animation) and are removed after FADE_MS; nothing runs once
 * they are gone.
 */
export class TrailLayer implements LaserTrail {
  private timers = new Set<ReturnType<typeof setTimeout>>()

  constructor(
    private svg: SVGSVGElement,
    private fadeMs = FADE_MS,
  ) {}

  start(at: Point, color: RGB): LaserStroke {
    const hex = rgbToHex(color)
    const g = document.createElementNS(SVG_NS, 'g')
    g.setAttribute('class', 'laser-stroke')
    const glow = path(hex, GLOW_PX, 0.35)
    const core = path(hex, CORE_PX, 1)
    g.append(glow, core)
    this.svg.append(g)
    const [x, y] = this.local(at)
    // A zero-length segment: with round caps a click shows as a dot.
    let d = `M${x} ${y}l0 0`
    glow.setAttribute('d', d)
    core.setAttribute('d', d)
    let ended = false
    return {
      extend: (points) => {
        if (ended || points.length === 0) return
        const r = this.svg.getBoundingClientRect()
        for (const p of points) d += `L${round(p[0] - r.left)} ${round(p[1] - r.top)}`
        glow.setAttribute('d', d)
        core.setAttribute('d', d)
      },
      end: () => {
        if (ended) return
        ended = true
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
    this.svg.replaceChildren()
  }

  private local(p: Point): Point {
    const r = this.svg.getBoundingClientRect()
    return [round(p[0] - r.left), round(p[1] - r.top)]
  }
}

/** Tenths of a pixel: enough for a smooth line, and short path strings. */
const round = (v: number) => Math.round(v * 10) / 10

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
