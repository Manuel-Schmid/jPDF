import { describe, expect, it } from 'vitest'
import { eraserTool, MAX_DIAMETER, MIN_DIAMETER } from '../../../src/tools/eraser'

const svgOf = (css: string) => decodeURIComponent(/data:image\/svg\+xml,([^"]+)"/.exec(css)![1])
const cursor = (settings: object) => eraserTool.cursor!(settings as never)

/** Outer edges of the cursor's rings by colour. */
const rings = (css: string) =>
  Object.fromEntries(
    [...svgOf(css).matchAll(/r="([\d.]+)" stroke="(\w+)"/g)].map(([, r, stroke]) => [stroke, Number(r) + 0.5]),
  )

describe('eraser cursor', () => {
  it('whole stroke: a dot with an eraser, the dot on the hot spot, whatever the diameter', () => {
    const css = cursor({ mode: 'stroke', diameter: 12 })
    expect(css).toMatch(/^url\("data:image\/svg\+xml,[^"]+"\) 7 25, crosshair$/)
    expect(svgOf(css)).toContain('cx="7" cy="25"')
    expect(cursor({ mode: 'stroke', diameter: 30 })).toBe(css)
  })

  it('partial: a dark circle of the set diameter with a white one around it, centred on the hot spot', () => {
    const css = cursor({ mode: 'partial', diameter: 20 })
    expect(css).toMatch(/ 16 16, crosshair$/)
    expect(rings(css)).toEqual({ black: 10, white: 11 })
  })

  it('stays within 32px at the largest diameter: browsers drop larger cursors near the window edge', () => {
    const css = cursor({ mode: 'partial', diameter: MAX_DIAMETER })
    expect(svgOf(css)).toContain('width="32" height="32"')
    expect(rings(css).white).toBeLessThanOrEqual(16)
  })

  it('takes settings saved before the diameter existed, and keeps bad diameters in range', () => {
    expect(cursor({ mode: 'partial' })).toBe(cursor({ mode: 'partial', diameter: 12 }))
    expect(cursor({ mode: 'partial', diameter: 500 })).toBe(cursor({ mode: 'partial', diameter: MAX_DIAMETER }))
    expect(cursor({ mode: 'partial', diameter: 0 })).toBe(cursor({ mode: 'partial', diameter: MIN_DIAMETER }))
  })
})
