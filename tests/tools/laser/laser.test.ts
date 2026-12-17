import { describe, expect, it, vi } from 'vitest'
import type { LaserStroke, PagePointerEvent, ToolContext } from '../../../src/core/registry/tools'
import type { Point, RGB } from '../../../src/core/session/model'
import { createLaserHandler, laserTool } from '../../../src/tools/laser'
import { laserCursor } from '../../../src/tools/laser/cursor'
import { LASER_DEFAULTS, laserSettings, type LaserSettings } from '../../../src/tools/laser/settings'

function setup(settings: LaserSettings = LASER_DEFAULTS, withLayer = true) {
  const strokes: { at: Point; color: RGB; points: Point[]; ended: number }[] = []
  const execute = vi.fn()
  const ctx = {
    execute,
    trail: withLayer
      ? {
          start(at: Point, color: RGB): LaserStroke {
            const s = { at, color, points: [] as Point[], ended: 0 }
            strokes.push(s)
            return { extend: (pts) => s.points.push(...pts), end: () => s.ended++ }
          },
        }
      : undefined,
  } as unknown as ToolContext
  const handler = createLaserHandler(ctx, () => settings)
  const ev = (x: number, y: number, pointerType = 'mouse', coalesced: Point[] = []): PagePointerEvent =>
    ({
      page: 0,
      pdf: [0, 0],
      screen: [0, 0],
      vp: {} as never,
      native: {
        clientX: x,
        clientY: y,
        pointerType,
        getCoalescedEvents: () => coalesced.map(([cx, cy]) => ({ clientX: cx, clientY: cy })),
      } as unknown as PointerEvent,
      toPdf: (a, b) => [a, b],
    }) as PagePointerEvent
  return { handler, strokes, execute, ev }
}

describe('laser tool', () => {
  it('may be in the toolbar several times (e.g. two colours), always stays active and changes nothing', () => {
    expect(laserTool).toMatchObject({ type: 'laser', shortcut: 'R', allowMultipleInstances: true })
    expect(laserTool.defaultLocked).toBeUndefined()
    expect(laserTool.Options).not.toBeNull()
    expect(setup().handler.ephemeral).toBe(true)
  })

  it('draws a trail in client coordinates, coalesced moves included, and ends it on up', () => {
    const { handler, strokes, execute, ev } = setup()
    handler.onPointerDown!(ev(10, 20))
    expect(strokes).toHaveLength(1)
    expect(strokes[0]).toMatchObject({ at: [10, 20], color: LASER_DEFAULTS.color })
    handler.onPointerMove!(ev(30, 40, 'mouse', [[20, 30], [30, 40]]))
    handler.onPointerMove!(ev(35, 45))
    handler.onPointerUp!(ev(40, 50))
    expect(strokes[0].points).toEqual([[20, 30], [30, 40], [35, 45], [40, 50]])
    expect(strokes[0].ended).toBe(1)
    // Moves after the stroke ended go nowhere.
    handler.onPointerMove!(ev(60, 60))
    expect(strokes[0].points).toHaveLength(4)
    expect(execute).not.toHaveBeenCalled()
  })

  it('draws on the background beside the pages the same way', () => {
    const { handler, strokes, execute, ev } = setup()
    const bg = handler.background!
    bg.down(ev(5, 6).native)
    bg.move(ev(9, 9, 'mouse', [[7, 7], [9, 9]]).native)
    bg.up(ev(12, 12).native)
    expect(strokes).toHaveLength(1)
    expect(strokes[0]).toMatchObject({ at: [5, 6], points: [[7, 7], [9, 9], [12, 12]], ended: 1 })
    bg.down(ev(0, 0).native)
    bg.cancel()
    expect(strokes[1].ended).toBe(1)
    bg.down(ev(0, 0, 'touch').native)
    expect(strokes).toHaveLength(2)
    expect(execute).not.toHaveBeenCalled()
  })

  it('lets the trail fade when the gesture is cancelled or the tool changes', () => {
    const { handler, strokes, ev } = setup()
    handler.onPointerDown!(ev(0, 0))
    handler.onPointerCancel!(ev(0, 0))
    expect(strokes[0].ended).toBe(1)
    handler.onPointerDown!(ev(0, 0))
    handler.onDeactivate!()
    expect(strokes[1].ended).toBe(1)
  })

  it('draws nothing in dot-only mode, with a finger, or without a layer', () => {
    const dot = setup({ ...LASER_DEFAULTS, trail: false })
    dot.handler.onPointerDown!(dot.ev(0, 0))
    expect(dot.strokes).toHaveLength(0)

    const touch = setup()
    touch.handler.onPointerDown!(touch.ev(0, 0, 'touch'))
    touch.handler.onPointerMove!(touch.ev(5, 5, 'touch'))
    expect(touch.strokes).toHaveLength(0)

    const none = setup(LASER_DEFAULTS, false)
    expect(() => {
      none.handler.onPointerDown!(none.ev(0, 0))
      none.handler.onPointerMove!(none.ev(5, 5))
      none.handler.onPointerUp!(none.ev(5, 5))
    }).not.toThrow()
  })
})

describe('laser settings', () => {
  it('fills in what older or broken settings lack', () => {
    expect(laserSettings(undefined)).toEqual(LASER_DEFAULTS)
    expect(laserSettings({ trail: false })).toEqual({ color: LASER_DEFAULTS.color, trail: false })
    expect(laserSettings({ color: 'red' as never })).toEqual(LASER_DEFAULTS)
    expect(laserSettings({ color: [0, 1, 0] })).toEqual({ color: [0, 1, 0], trail: true })
  })
})

describe('laser cursor', () => {
  it('is a dot in the laser colour, centred on the hot spot, memoised', () => {
    const css = laserCursor([1, 0, 0])
    expect(decodeURIComponent(css)).toContain('fill="#ff0000"')
    expect(css).toMatch(/\) 12 12, crosshair$/)
    expect(laserCursor([1, 0, 0])).toBe(css)
    expect(laserCursor([0, 0, 1])).not.toBe(css)
    expect(laserTool.cursor!({ color: [1, 0, 0], trail: true })).toBe(laserCursor([1, 0, 0]))
  })
})
