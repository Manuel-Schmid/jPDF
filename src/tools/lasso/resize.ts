import type { PageViewport } from 'pdfjs-dist'
import { annotationKinds } from '../../core/registry/annotationKinds'
import { pointsBox } from '../../core/geometry/arrow'
import { rotatedBounds } from '../../core/geometry/rotation'
import { frameOrigin, frameSize, minBoxWidth, normalizeRotation } from '../../core/geometry/textLayout'
import { shiftedMarkup, unlinked } from '../../core/session/linked'
import type { Annotation, FreeTextAnnotation, Point, Rect } from '../../core/session/model'
import { keepAspect, resizeRect, toPdfRect, toScreenRect, turnAngle, type Handle } from '../select/handles'
import { resizeFreeText } from '../text/editing'
import { groupBounds } from './geometry'

/** Smallest extent (pt) a group can be resized to, as for a single annotation. */
const MIN_SIZE = 4
/** Lengths (pt) closer than this are the same: float noise of mapping to the screen and back. */
const EPS = 1e-6

type Boxed = Extract<Annotation, { rect: Rect }>

const sizeOf = (r: Rect): Point => [r[2] - r[0], r[3] - r[1]]

/** The box of `a` that scales with the group: its (turned) outline or points, without stroke width and arrowhead. */
function scaledBox(a: Annotation): Rect {
  if ('rect' in a) return rotatedBounds(a.rect, turnAngle(a))
  if (a.kind === 'ink') return pointsBox(a.strokes.flat())
  return annotationKinds.get(a.kind).scaleFrame?.(a) ?? annotationKinds.get(a.kind).bounds(a)
}

const union = (a: Rect, b: Rect): Rect => [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[2], b[2]), Math.max(a[3], b[3])]

/** A group as it is when its resize starts; a drag maps its frame `from` to another rect (see resizedFrame). */
export interface GroupResize {
  /** The group's box without stroke widths, which do not scale (PDF). */
  from: Rect
  /** `from` on screen (y-down). */
  screen: Rect
  /** Where `from` may reach on screen: the page, less the strokes outside `from`. */
  room: Rect
  /** Smallest width and height on screen. */
  min: Point
  /** Corners keep the aspect ratio: an image, or a box turned at an angle that stretching would skew. */
  proportional: boolean
}

/** Prepares resizing `members` (at least one, none of them text markup). */
export function groupResize(members: readonly Annotation[], vp: PageViewport): GroupResize {
  const from = members.map(scaledBox).reduce(union)
  const screen = toScreenRect(from, vp)
  const outer = toScreenRect(groupBounds(members) ?? from, vp)
  const size = sizeOf(from)
  // The text boxes keep their height and stay at least a letter wide: no smaller than the largest of them.
  const min: Point = [MIN_SIZE, MIN_SIZE]
  for (const a of members) {
    if (a.kind !== 'freetext') continue
    const [w, h] = sizeOf(rotatedBounds(withTextWidth(a, minBoxWidth(a.fontSize, a.bold), vp.rotation), turnAngle(a)))
    min[0] = Math.max(min[0], w)
    min[1] = Math.max(min[1], h)
  }
  // A group that is already smaller keeps its size.
  const least = toScreenRect([0, 0, Math.min(min[0], size[0]), Math.min(min[1], size[1])], vp)
  return {
    from,
    screen,
    room: [screen[0] - outer[0], screen[1] - outer[1], vp.width - (outer[2] - screen[2]), vp.height - (outer[3] - screen[3])],
    min: sizeOf(least),
    proportional: members.some((a) => a.kind === 'image' || Math.abs(turnAngle(a) % 90) > EPS),
  }
}

/**
 * The frame of `g` after dragging `handle` from `start` to `to` (screen px):
 * the opposite edge or corner stays, the dragged one stays on the page.
 * Corners keep the aspect ratio with `keep` (Shift) or when the group needs
 * it (GroupResize.proportional); edges stretch.
 */
export function resizedFrame(g: GroupResize, handle: Handle, start: Point, to: Point, keep: boolean, vp: PageViewport): Rect {
  const x = Math.min(Math.max(to[0], 0), vp.width)
  const y = Math.min(Math.max(to[1], 0), vp.height)
  const r = resizeRect(g.screen, handle, x - start[0], y - start[1], g.min)
  return toPdfRect(keep || g.proportional ? keepAspect(g.screen, r, handle, g.room, g.min) : r, vp)
}

/**
 * `targets` (a group, with its text boxes' linked markup) resized as a
 * whole: the group's frame `from` becomes `to` (PDF) on a page with this
 * /Rotate. Sizes and gaps scale; stroke widths and font sizes do not. A text
 * box widens and re-wraps, keeping its height where its text does. Turned
 * boxes keep their angle, so a stretched one fits only approximately. The
 * markup of a box that only moved moves along; the text of any other box is
 * laid out anew, so its markup stays and lets go of it (as for a single box).
 */
export function resizeGroup(targets: readonly Annotation[], from: Rect, to: Rect, rotation: number, modifiedAt: string): Annotation[] {
  // Nothing to scale along an axis without extent (a level line): it stays.
  const flatX = from[2] - from[0] <= EPS
  const flatY = from[3] - from[1] <= EPS
  const dest: Rect = [flatX ? from[0] : to[0], flatY ? from[1] : to[1], flatX ? from[2] : to[2], flatY ? from[3] : to[3]]
  const boxes = new Map<string, { before: FreeTextAnnotation; after: FreeTextAnnotation }>()
  const scaled = targets.map((a): Annotation => {
    if ('quads' in a) return a
    if (!('rect' in a)) return { ...(annotationKinds.get(a.kind).scale?.(a, from, dest) ?? a), modifiedAt }
    const after = { ...resizeBox(a, from, dest, rotation), modifiedAt }
    if (a.kind === 'freetext' && after.kind === 'freetext') boxes.set(a.id, { before: a, after })
    return after
  })
  return scaled.map((a) => {
    const box = 'quads' in a && a.hostId !== undefined ? boxes.get(a.hostId) : undefined
    if (!box) return a
    return sameSize(box.before.rect, box.after.rect) ? shiftedMarkup([a], box.before, box.after)[0] : unlinked(a)
  })
}

const sameSize = (a: Rect, b: Rect): boolean => {
  const [w0, h0] = sizeOf(a)
  const [w1, h1] = sizeOf(b)
  return Math.abs(w0 - w1) < EPS && Math.abs(h0 - h1) < EPS
}

/** The rect of text box `a` with the on-screen width `width`, on a page with this /Rotate. */
function withTextWidth(a: FreeTextAnnotation, width: number, rotation: number): Rect {
  const [x1, y1, x2, y2] = a.rect
  return normalizeRotation(rotation) % 180 === 90 ? [x1, y1, x2, y1 + width] : [x1, y1, x1 + width, y2]
}

/** The box `a` resized with its group (see resizeGroup). */
function resizeBox(a: Boxed, from: Rect, to: Rect, rotation: number): Boxed {
  const [fw, fh] = sizeOf(from)
  const [tw, th] = sizeOf(to)
  const sx = fw <= EPS ? 1 : tw / fw
  const sy = fh <= EPS ? 1 : th / fh
  const turn = turnAngle(a)
  const cos = Math.cos((turn * Math.PI) / 180)
  const sin = Math.sin((turn * Math.PI) / 180)
  // How much the group stretches along the box's own sides.
  const kw = Math.hypot(sx * cos, sy * sin)
  const kh = Math.hypot(sx * sin, sy * cos)
  const [w, h] = sizeOf(a.rect)
  if (a.kind !== 'freetext') return { ...a, rect: placed(a.rect, [w * kw, h * kh], turn, from, to) }

  const width = frameSize(a.rect, rotation).width
  const k = normalizeRotation(rotation) % 180 === 90 ? kh : kw
  // As narrow as a single box can get, unless it already is narrower.
  const next = Math.max(Math.min(width, minBoxWidth(a.fontSize, a.bold)), width * k)
  if (Math.abs(next - width) < EPS) return { ...a, rect: placed(a.rect, [w, h], turn, from, to) }
  // Placed at its old height, then wrapped: the text grows downwards from there.
  const rect = placed(a.rect, sizeOf(withTextWidth(a, next, rotation)), turn, from, to)
  return resizeFreeText({ ...a, rect }, frameOrigin(rect, rotation), next, rotation)
}

/**
 * Where `r` (turned by `turn`) goes when its group's frame `from` becomes
 * `to` and its own size `size`: as far between the frame's edges as before,
 * so what touched an edge still does, also when `size` did not scale.
 */
function placed(r: Rect, size: Point, turn: number, from: Rect, to: Rect): Rect {
  const old = rotatedBounds(r, turn)
  const [ow, oh] = sizeOf(old)
  const [nw, nh] = sizeOf(rotatedBounds([0, 0, size[0], size[1]], turn))
  const cx = along(old[0], ow, nw, from[0], from[2], to[0], to[2]) + nw / 2
  const cy = along(old[1], oh, nh, from[1], from[3], to[1], to[3]) + nh / 2
  return [cx - size[0] / 2, cy - size[1] / 2, cx + size[0] / 2, cy + size[1] / 2]
}

/** Start of a stretch `len0` long at `at` in [lo0, hi0], now `len` long, in [lo, hi] (see placed). */
function along(at: number, len0: number, len: number, lo0: number, hi0: number, lo: number, hi: number): number {
  const free = hi0 - lo0 - len0
  if (free > EPS) return lo + ((at - lo0) / free) * (hi - lo - len)
  // It spans the frame: it stays on the edge that is not dragged.
  return Math.abs(lo - lo0) <= Math.abs(hi - hi0) ? lo : hi - len
}
