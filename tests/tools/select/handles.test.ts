import { describe, expect, it } from 'vitest'
import '../../../src/annotations'
import {
  frameBounds,
  grabAt,
  grabCursor,
  HANDLE_PILL,
  HANDLE_PILL_WIDTH,
  HANDLE_RADIUS,
  handleAt,
  intoFrame,
  keepAspect,
  outOfFrame,
  resizeRect,
  ROTATE_CURSOR,
  ROTATE_RADIUS,
  rotateHandlePoint,
  shownHandlePoint,
  type ScreenFrame,
} from '../../../src/tools/select/handles'

// Screen-space rects: [left, top, right, bottom], y down.
describe('keepAspect', () => {
  const box: [number, number, number, number] = [0, 0, 40, 20]

  it('scales by the larger factor from the opposite corner, limited to the bounds', () => {
    expect(keepAspect(box, [0, 0, 60, 25], 'se', [0, 0, 400, 400], 4)).toEqual([0, 0, 60, 30])
    expect(keepAspect(box, [0, 0, 400, 25], 'se', [0, 0, 100, 400], 4)).toEqual([0, 0, 100, 50])
    expect(keepAspect(box, [0, 0, 50, 20], 'e', [0, 0, 100, 400], 4)).toEqual([0, 0, 50, 20])
  })

  it('never shrinks the image just because it already reaches past the bounds', () => {
    // Only 10 px of room right of the anchor: growing stops at the current size.
    expect(keepAspect(box, [0, 0, 80, 40], 'se', [0, 0, 10, 400], 4)).toEqual([0, 0, 40, 20])
    // Shrinking still works.
    expect(keepAspect(box, [0, 0, 20, 10], 'se', [0, 0, 10, 400], 4)).toEqual([0, 0, 20, 10])
  })

  it('ignores the bounds when the anchor corner lies outside them (no mirroring)', () => {
    expect(keepAspect(box, [0, 0, 80, 40], 'se', [-100, -100, -10, -10], 4)).toEqual([0, 0, 80, 40])
    expect(keepAspect(box, [-40, 0, 40, 40], 'sw', [50, 0, 400, 400], 4)).toEqual([-40, 0, 40, 40])
  })

  it('keeps at least the minimum size', () => {
    expect(keepAspect(box, [0, 0, 2, 1], 'se', [0, 0, 400, 400], 10)).toEqual([0, 0, 20, 10])
  })
})

describe('select handles', () => {
  it('resizeRect se grows by dx,dy', () => {
    expect(resizeRect([10, 20, 110, 70], 'se', 15, 5, 8)).toEqual([10, 20, 125, 75])
  })

  it('resizeRect w moves x1 and keeps x2', () => {
    expect(resizeRect([10, 20, 110, 70], 'w', -30, 12, 8)).toEqual([-20, 20, 110, 70])
    expect(resizeRect([10, 20, 110, 70], 'n', 40, 10, 8)).toEqual([10, 30, 110, 70])
  })

  it('resizeRect enforces minSize', () => {
    expect(resizeRect([10, 20, 110, 70], 'w', 200, 0, 24)).toEqual([86, 20, 110, 70])
    expect(resizeRect([10, 20, 110, 70], 'se', -500, -500, 8)).toEqual([10, 20, 18, 28])
    expect(resizeRect([10, 20, 110, 70], 'nw', 500, 500, 8)).toEqual([102, 62, 110, 70])
  })

  it('handleAt returns se near bottom-right corner, null in centre', () => {
    const r: [number, number, number, number] = [0, 0, 100, 50]
    expect(handleAt(r, [102, 48], 5)).toBe('se')
    expect(handleAt(r, [50, 1], 5)).toBe('n')
    expect(handleAt(r, [-3, 25], 5)).toBe('w')
    expect(handleAt(r, [50, 25], 5)).toBeNull()
    expect(handleAt(r, [130, 25], 5)).toBeNull()
  })

  it('handleAt grabs an edge pill over its whole length, corners only nearby', () => {
    const r: [number, number, number, number] = [0, 0, 100, 50]
    // 10px along the top edge from its centre: beyond the 5px tolerance, on a 21px pill.
    expect(handleAt(r, [60, 1], 5)).toBeNull()
    expect(handleAt(r, [60, 1], 5, undefined, 21)).toBe('n')
    expect(handleAt(r, [-2, 35], 5, undefined, 21)).toBe('w')
    // Across the edge the tolerance stays 5px; corners do not grow.
    expect(handleAt(r, [60, 8], 5, undefined, 21)).toBeNull()
    expect(handleAt(r, [108, 8], 5, undefined, 21)).toBeNull()
  })

  it('handleAt only considers the allowed handles', () => {
    expect(handleAt([0, 0, 100, 50], [100, 50], 5, ['e', 'w'])).toBeNull()
    expect(handleAt([0, 0, 100, 50], [100, 25], 5, ['e', 'w'])).toBe('e')
  })
})

describe('turned selection frames', () => {
  const close = (p: readonly number[], q: readonly number[]) => p.forEach((v, i) => expect(v).toBeCloseTo(q[i], 9))
  const f = { rect: [0, 0, 40, 20] as [number, number, number, number], angle: 90 }

  it('maps screen points into the turned frame and back', () => {
    // Centre (20, 10): the frame's east middle (40, 10) sits above the centre on screen.
    close(outOfFrame(f, [40, 10]), [20, -10])
    close(intoFrame(f, [20, -10]), [40, 10])
    close(frameBounds(f), [10, -10, 30, 30])
  })

  it('grabs the rotate handle above the top edge, and resize handles on the turned box', () => {
    const upright = { ...f, angle: 0 }
    expect(grabAt(upright, [20, -22], 6, [], true)).toBe('rotate')
    expect(grabAt(upright, [20, -22], 6, [], false)).toBeNull()
    expect(grabAt(f, [20, -10], 6, ['e', 'w'], true)).toBe('e')
    // With room for the bar above, the handle goes below the box.
    expect(grabAt({ rect: [0, 100, 40, 120], angle: 0 }, [20, 142], 6, [], true)).toBe('rotate')
    expect(grabAt({ rect: [0, 100, 40, 120], angle: 0 }, [20, 78], 6, [], true)).toBeNull()
    // Turned a quarter counter-clockwise, the rotate handle points left.
    expect(grabAt(f, [-12, 10], 6, [], true)).toBe('rotate')
  })

  it('turns resize cursors with the frame', () => {
    expect(grabCursor('e')).toBe('ew-resize')
    expect(grabCursor('e', 90)).toBe('ns-resize')
    expect(grabCursor('ne', 90)).toBe('nwse-resize')
    expect(grabCursor('n', 40)).toBe('nwse-resize')
    expect(grabCursor('rotate', 30)).toBe(ROTATE_CURSOR)
  })
})

describe('handles at the page edge (#357)', () => {
  // A 600 x 400 page on screen.
  const page: [number, number, number, number] = [0, 0, 600, 400]
  const frame = (rect: [number, number, number, number], angle = 0): ScreenFrame => ({ rect, angle })
  const WIDTH = ['e', 'w'] as const

  it('stay where they are for a box inside the page', () => {
    const f = frame([100, 100, 300, 200])
    expect(shownHandlePoint(f, 'e', page)).toEqual([300, 150])
    expect(shownHandlePoint(f, 'nw', page)).toEqual([100, 100])
    expect(rotateHandlePoint(f, page)).toEqual(rotateHandlePoint(f))
  })

  it('a text box touching the right edge shows its whole east pill on the page, and grabs it there', () => {
    const f = frame([400, 100, 600, 130])
    const [x, y] = shownHandlePoint(f, 'e', page)
    expect(x).toBe(600 - HANDLE_PILL_WIDTH / 2)
    expect(y).toBe(115)
    expect(grabAt(f, [x, y], 6, WIDTH, false, HANDLE_PILL, page)).toBe('e')
  })

  it('a text box reaching past the right edge keeps a grabbable east handle inside the page', () => {
    const f = frame([450, 100, 700, 130])
    const [x] = shownHandlePoint(f, 'e', page)
    expect(x).toBe(600 - HANDLE_PILL_WIDTH / 2)
    expect(grabAt(f, [598, 115], 6, WIDTH, false, HANDLE_PILL, page)).toBe('e')
    // Without the page, the handle is off the page, where no press can reach it.
    expect(grabAt(f, [598, 115], 6, WIDTH, false, HANDLE_PILL)).toBeNull()
  })

  it('the same on the left edge', () => {
    const f = frame([-80, 100, 200, 130])
    expect(shownHandlePoint(f, 'w', page)[0]).toBe(HANDLE_PILL_WIDTH / 2)
    expect(grabAt(f, [2, 115], 6, WIDTH, false, HANDLE_PILL, page)).toBe('w')
  })

  it('top and bottom edges and corners of a box larger than the page are kept inside it', () => {
    const f = frame([-50, -50, 650, 450])
    expect(shownHandlePoint(f, 'n', page)).toEqual([300, HANDLE_PILL_WIDTH / 2])
    expect(shownHandlePoint(f, 's', page)).toEqual([300, 400 - HANDLE_PILL_WIDTH / 2])
    expect(shownHandlePoint(f, 'se', page)).toEqual([600 - HANDLE_RADIUS, 400 - HANDLE_RADIUS])
    expect(grabAt(f, [3, 3], 6, ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w'], false, HANDLE_PILL, page)).toBe('nw')
  })

  it('an edge pill near a page corner stays whole along its edge too', () => {
    // The east edge runs off the bottom: the pill is pulled up by half its length.
    const f = frame([400, 380, 620, 460])
    expect(shownHandlePoint(f, 'e', page)).toEqual([600 - HANDLE_PILL_WIDTH / 2, 400 - HANDLE_PILL / 2])
  })

  it('the rotate handle stays on its side, just inside the page, when it would be off it', () => {
    // A box near the top: the bar goes below, the handle above, past the page's top edge.
    const f = frame([200, 10, 300, 100])
    expect(rotateHandlePoint(f, page)).toEqual({ at: [250, ROTATE_RADIUS], from: [250, 10] })
  })

  it('kept on the box, the rotate handle moves beside the edge pill, and both can be grabbed', () => {
    // A box at the bottom edge: the bar goes above, the handle would hang below the page.
    const f = frame([200, 300, 300, 400])
    const { at, from } = rotateHandlePoint(f, page)
    expect(at[1]).toBe(400 - ROTATE_RADIUS)
    expect(at[0]).toBeGreaterThan(250 + HANDLE_PILL / 2 + ROTATE_RADIUS)
    expect(from).toEqual(at)
    const all = ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w'] as const
    expect(grabAt(f, at, 6, all, true, HANDLE_PILL, page)).toBe('rotate')
    expect(grabAt(f, shownHandlePoint(f, 's', page), 6, all, true, HANDLE_PILL, page)).toBe('s')
  })

  it('the rotate handle stays on the page when the box is taller than the page', () => {
    const f = frame([200, -30, 300, 430])
    const { at } = rotateHandlePoint(f, page)
    expect(at[1]).toBeGreaterThanOrEqual(ROTATE_RADIUS)
    expect(at[1]).toBeLessThanOrEqual(400 - ROTATE_RADIUS)
  })

  it('a turned box keeps its handles on the page, in its own frame', () => {
    const f = frame([500, 100, 700, 140], 90)
    const p = shownHandlePoint(f, 'e', page)
    const [sx, sy] = outOfFrame(f, p)
    expect(sx).toBeGreaterThanOrEqual(HANDLE_PILL / 2 - 1e-9)
    expect(sx).toBeLessThanOrEqual(600 - HANDLE_PILL / 2 + 1e-9)
    expect(sy).toBeGreaterThanOrEqual(HANDLE_PILL / 2 - 1e-9)
    expect(grabAt(f, [sx, sy], 6, WIDTH, false, HANDLE_PILL, page)).toBe('e')
  })
})
