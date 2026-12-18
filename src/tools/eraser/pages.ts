import type { PageViewport } from 'pdfjs-dist'
import type { PageFrame } from '../../core/registry/tools'
import type { Point } from '../../core/session/model'

/** Where the eraser circle falls on one page: its centre in that page's PDF space and its radius in PDF units there. */
export interface PageSpot {
  page: number
  p: Point
  radius: number
  /** The page's zoom (the radius in screen px is `radius * scale`). */
  scale: number
}

export interface ErasePages {
  /**
   * The pages the eraser circle of `radiusPx` screen px around `p` (in the
   * home page's PDF space) overlaps, with the point mapped onto each.
   * `homeOrigin` is the home page's top-left corner in client px now.
   */
  under(p: Point, radiusPx: number, homeOrigin: Point): PageSpot[]
}

interface Frame {
  vp: PageViewport
  /** The page's origin minus the home page's origin, in client px (fixed while scrolling). */
  offset: Point
}

/** Whether the circle of radius `r` around `p` reaches into the page box (an axis-aligned test, slightly generous at the corners). */
const reaches = (p: Point, r: number, vp: PageViewport): boolean => {
  const [a, b, c, d] = vp.viewBox
  return (
    p[0] >= Math.min(a, c) - r && p[0] <= Math.max(a, c) + r && p[1] >= Math.min(b, d) - r && p[1] <= Math.max(b, d) + r
  )
}

/** Whether the circle of radius `r` around `p` lies entirely inside the page box. */
const within = (p: Point, r: number, vp: PageViewport): boolean => {
  const [a, b, c, d] = vp.viewBox
  return (
    p[0] - r >= Math.min(a, c) && p[0] + r <= Math.max(a, c) && p[1] - r >= Math.min(b, d) && p[1] + r <= Math.max(b, d)
  )
}

/**
 * Follows an eraser drag that started on page `home` onto the pages it
 * passes over. Pointer capture keeps the events on the home page, in its
 * coordinates; a point is mapped onto another page through the page frames,
 * as pageHandoff does for pen strokes.
 *
 * Work per point: while the circle is inside the page the pointer is on, one
 * rectangle test. Only when it crosses that page's edge are its neighbours
 * looked at, each frame looked up at most once per drag (cached relative to
 * the home page, so scrolling needs no new lookup).
 */
export function createErasePages(
  home: number,
  homeVp: PageViewport,
  frameOf: (page: number) => PageFrame | null,
): ErasePages {
  const frames = new Map<number, Frame | null>([[home, { vp: homeVp, offset: [0, 0] }]])
  /** The page the pointer was last on. */
  let at = home

  function frame(page: number, homeOrigin: Point): Frame | null {
    if (!frames.has(page)) {
      const f = page < 0 ? null : frameOf(page)
      frames.set(page, f && { vp: f.vp, offset: [f.origin[0] - homeOrigin[0], f.origin[1] - homeOrigin[1]] })
    }
    return frames.get(page)!
  }

  /** `p` (home PDF space) on page `f`: through the home page's viewport px, shifted by the page offset. */
  function onPage(f: Frame, p: Point, page: number): Point {
    if (page === home) return p
    const [x, y] = homeVp.convertToViewportPoint(p[0], p[1])
    const [px, py] = f.vp.convertToPdfPoint(x - f.offset[0], y - f.offset[1])
    return [px, py]
  }

  return {
    under(p, radiusPx, homeOrigin) {
      const cur = frame(at, homeOrigin)!
      const q = onPage(cur, p, at)
      const r = radiusPx / cur.vp.scale
      if (within(q, r, cur.vp)) return [{ page: at, p: q, radius: r, scale: cur.vp.scale }]
      const spots: PageSpot[] = []
      // The home page too: a fast drag can jump back onto it from further away.
      const near = Math.abs(at - home) > 1 ? [at - 1, at, at + 1, home] : [at - 1, at, at + 1]
      for (const page of near) {
        const f = frame(page, homeOrigin)
        if (!f) continue
        const s = f.vp.scale
        const fp = page === at ? q : onPage(f, p, page)
        const fr = radiusPx / s
        if (!reaches(fp, fr, f.vp)) continue
        spots.push({ page, p: fp, radius: fr, scale: s })
      }
      // The pointer moved onto a neighbour: look around that one from now on.
      const onto = spots.find((s) => s.page !== at && reaches(s.p, 0, frames.get(s.page)!.vp))
      if (onto && !reaches(q, 0, cur.vp)) at = onto.page
      return spots
    },
  }
}
