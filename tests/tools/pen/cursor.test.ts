import { describe, expect, it } from 'vitest'
import { DOT_MAX, DOT_MIN, dotDiameter, penDotCursor } from '../../../src/tools/pen/cursor'
import { penTool } from '../../../src/tools/pen'

/** The SVG inside a data-URI cursor. */
const svgOf = (css: string) => decodeURIComponent(/data:image\/svg\+xml,([^"]+)"/.exec(css)![1])
/** Radii and fills of the cursor's circles, back to front. */
const circles = (css: string) =>
  [...svgOf(css).matchAll(/r="([\d.]+)" fill="([^"]+)"/g)].map(([, r, fill]) => ({
    r: Number(r),
    fill,
  }))

describe('pen stylus cursor', () => {
  it('sizes the dot from the pen width, clamped to a compact range', () => {
    expect(dotDiameter(0.5)).toBe(DOT_MIN)
    expect(dotDiameter(1.5)).toBe(5.5)
    expect(dotDiameter(3)).toBe(7)
    expect(dotDiameter(20)).toBe(DOT_MAX)
    expect(dotDiameter(2.26)).toBe(6.5)
  })

  it('is a dot in the ink colour, centred on the hot spot, with a crosshair fallback', () => {
    const css = penDotCursor([0.898, 0.224, 0.208], 3)
    expect(css).toMatch(/^url\("data:image\/svg\+xml,[^"]+"\) 12 12, crosshair$/)
    expect(svgOf(css)).toContain('width="24" height="24"')
    expect(svgOf(css).match(/cx="12" cy="12"/g)).toHaveLength(3)
    expect(circles(css).at(-1)).toEqual({ r: 3.5, fill: '#e53935' })
  })

  it('rings the dot with a dark hairline inside a white halo, so black and white ink show on any page', () => {
    for (const color of [
      [0, 0, 0],
      [1, 1, 1],
    ] as const) {
      const [halo, hairline, dot] = circles(penDotCursor([...color], 20))
      expect(halo).toEqual({ r: DOT_MAX / 2 + 2, fill: 'white' })
      expect(hairline).toEqual({ r: DOT_MAX / 2 + 1, fill: 'black' })
      expect(dot.r).toBe(DOT_MAX / 2)
      // The halo fits the 24px cursor.
      expect(halo.r).toBeLessThanOrEqual(12)
    }
  })

  it('is rebuilt only when the colour or diameter changes', () => {
    const a = penDotCursor([0, 0, 1], 2)
    expect(penDotCursor([0, 0, 1], 2)).toBe(a)
    expect(penDotCursor([0, 0, 1], 2.1)).toBe(a) // same half-pixel diameter
    expect(penDotCursor([0, 0, 1], 4)).not.toBe(a)
    expect(penDotCursor([0, 1, 0], 2)).not.toBe(a)
  })

  it('the pen tool shows the dot for a stylus and the crosshair for a mouse', () => {
    const s = {
      color: [0, 0, 0] as [number, number, number],
      width: 1.5,
      opacity: 1,
      holdStraight: true,
    }
    expect(penTool.cursor!(s, 'pen')).toBe(penDotCursor(s.color, s.width))
    expect(penTool.cursor!(s, 'mouse')).toBe('crosshair')
    expect(penTool.cursor!(s)).toBe('crosshair')
  })
})
