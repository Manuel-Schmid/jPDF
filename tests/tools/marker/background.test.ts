// @vitest-environment jsdom
import { describe, expect, it } from 'vitest'
import {
  DARK_OPACITY_FACTOR,
  DARK_SHARE,
  MAX_PATCH_CSS_PX,
  MAX_SAMPLES,
  PATCH_CSS_PX,
  canvasOf,
  patchFor,
  patchForHeight,
  countDark,
  isDarkBackground,
  luminance,
  markStyle,
  rectSamples,
  sampleDark,
  spread,
  bandSamples,
} from '../../../src/tools/marker/background'
import { fakeCanvas } from './fakeCanvas'

describe('luminance', () => {
  it('is 0 for black, 1 for white, and weights green most', () => {
    expect(luminance(0, 0, 0)).toBe(0)
    expect(luminance(255, 255, 255)).toBeCloseTo(1)
    expect(luminance(0, 255, 0)).toBeGreaterThan(luminance(255, 0, 0))
    expect(luminance(255, 0, 0)).toBeGreaterThan(luminance(0, 0, 255))
  })

})

describe('countDark', () => {
  const px = (v: number, a = 255) => [v, v, v, a]
  it('counts opaque pixels and the dark ones among them', () => {
    // 6 dark background pixels, 3 white text pixels.
    const data = [...Array(6)].flatMap(() => px(20)).concat([...Array(3)].flatMap(() => px(255)))
    expect(countDark(data)).toEqual({ dark: 6, total: 9 })
  })
  it('skips transparent pixels (a canvas without pixels is not dark)', () => {
    expect(countDark([...px(0, 0), ...px(0, 0), ...px(255)])).toEqual({ dark: 0, total: 1 })
  })
  it('mid grey is not dark, dark grey is', () => {
    expect(countDark(px(128))).toEqual({ dark: 0, total: 1 })
    expect(countDark(px(60))).toEqual({ dark: 1, total: 1 })
  })
  it('adds to a running count, reading every step-th pixel with a stride', () => {
    const into = { dark: 1, total: 1 }
    // 4×4 black image read with step 2: 4 pixels.
    countDark([...Array(16)].flatMap(() => px(0)), 4, 2, into)
    expect(into).toEqual({ dark: 5, total: 5 })
  })
})

describe('isDarkBackground', () => {
  it('nothing counted: not dark', () => {
    expect(isDarkBackground({ dark: 0, total: 0 })).toBe(false)
  })
  it('black text on white paper stays light, even with heavy ink', () => {
    expect(isDarkBackground({ dark: 1, total: 8 })).toBe(false)
    // A bold heading: almost half the pixels ink.
    expect(isDarkBackground({ dark: 45, total: 100 })).toBe(false)
  })
  it('a dark slide with light text is dark', () => {
    expect(isDarkBackground({ dark: 75, total: 100 })).toBe(true)
  })
  it(`leans towards light: dark only from ${DARK_SHARE * 100}% dark pixels`, () => {
    expect(isDarkBackground({ dark: 59, total: 100 })).toBe(false)
    expect(isDarkBackground({ dark: 60, total: 100 })).toBe(true)
  })
})

describe('spread', () => {
  it('keeps short lists and spreads long ones evenly, first and last kept', () => {
    expect(spread([1, 2, 3], 5)).toEqual([1, 2, 3])
    const out = spread([...Array(100).keys()], 5)
    expect(out).toEqual([0, 25, 50, 74, 99])
  })
})

describe('rectSamples', () => {
  it('per non-empty rect: four points inside it and one each in the leading above and below', () => {
    const pts = rectSamples([
      { left: 0, top: 100, right: 100, bottom: 110 },
      { left: 5, top: 5, right: 5, bottom: 20 },
    ])
    expect(pts).toHaveLength(6)
    for (const [x] of pts) {
      expect(x).toBeGreaterThan(0)
      expect(x).toBeLessThan(100)
    }
    const ys = pts.map(([, y]) => y)
    expect(ys.filter((y) => y > 100 && y < 110)).toHaveLength(4)
    expect(ys.filter((y) => y < 100)).toHaveLength(1)
    expect(ys.filter((y) => y > 110)).toHaveLength(1)
  })
})

describe('patchFor / patchForHeight', () => {
  it('grows with the line height, never below the default patch, capped', () => {
    expect(patchForHeight(10)).toBe(PATCH_CSS_PX)
    expect(patchForHeight(40)).toBeGreaterThan(PATCH_CSS_PX)
    expect(patchForHeight(40)).toBeLessThan(40)
    expect(patchForHeight(1000)).toBe(MAX_PATCH_CSS_PX)
  })

  it('uses the median height of the line rects; none: the default patch', () => {
    expect(patchFor([])).toBe(PATCH_CSS_PX)
    const line = (h: number) => ({ left: 0, top: 0, right: 100, bottom: h })
    expect(patchFor([line(10), line(40), line(40)])).toBe(patchForHeight(40))
  })
})

describe('bandSamples', () => {
  it('each point with the band edges above and below it', () => {
    expect(bandSamples([[10, 50]], 10)).toEqual([
      [10, 42],
      [10, 50],
      [10, 58],
    ])
  })
})

describe('sampleDark', () => {
  it('null without a canvas or a 2D context (e.g. jsdom)', () => {
    expect(sampleDark(null, [[1, 1]])).toBeNull()
    const c = document.createElement('canvas')
    expect(sampleDark(c, [[1, 1]])).toBeNull()
  })

  it('reads the canvas pixels under client points (canvas px = 2× client px)', () => {
    // Left half of the page (client x < 200, canvas x < 400) dark, right half white.
    const { canvas } = fakeCanvas((x) => (x < 400 ? 15 : 255), { left: 100, top: 50 })
    expect(
      sampleDark(canvas, [
        [150, 100],
        [250, 100],
      ]),
    ).toBe(true)
    // Half on the dark part, half on the light: leans towards light.
    expect(
      sampleDark(canvas, [
        [150, 100],
        [350, 100],
      ]),
    ).toBe(false)
    expect(
      sampleDark(canvas, [
        [350, 100],
        [450, 100],
      ]),
    ).toBe(false)
  })

  it('points off the canvas are skipped; none left: null', () => {
    const { canvas } = fakeCanvas(() => 0)
    expect(
      sampleDark(canvas, [
        [-10, 5],
        [5000, 5],
      ]),
    ).toBeNull()
    expect(
      sampleDark(canvas, [
        [-10, 5],
        [5, 5],
      ]),
    ).toBe(true)
  })

  it('a canvas without pixels (transparent black) is unknown, not dark', () => {
    const { canvas } = fakeCanvas(() => 0, { alpha: 0 })
    expect(sampleDark(canvas, [[10, 10]])).toBeNull()
  })

  it('black text on white stays light', () => {
    // A 1-px glyph stem every 4 canvas px (25% ink), as in body text.
    const { canvas } = fakeCanvas((x) => (x % 4 === 0 ? 0 : 255))
    const pts = [...Array(16).keys()].map((i): [number, number] => [10 + i * 20, 10])
    expect(sampleDark(canvas, pts)).toBe(false)
  })

  /**
   * A heading line (40 client px high): dark glyph stems 10 client px wide
   * every 25 (40% ink), wider than the default patch, on light paper.
   */
  const heading = (ink: number, paper: number) => fakeCanvas((x) => (x % 50 < 20 ? ink : paper))
  const headingRects = [{ left: 0, top: 0, right: 390, bottom: 40 }]
  // Worst case: every sample on a stem (its centre at client x 5 + 25i).
  const headingPoints = [...Array(15).keys()].map((i): [number, number] => [5 + i * 25, 20])

  it('large bold text on light paper stays light with a patch sized to the line', () => {
    const { canvas } = heading(30, 230)
    // The default patch fits inside a stem: it reads only ink.
    expect(sampleDark(canvas, headingPoints)).toBe(true)
    expect(sampleDark(canvas, headingPoints, patchFor(headingRects))).toBe(false)
    // Text mode's own samples, with the leading above and below the line.
    expect(sampleDark(canvas, rectSamples(headingRects), patchFor(headingRects))).toBe(false)
  })

  it('a heading so bold that ink covers most of the line stays light thanks to the leading', () => {
    // 40 px line at y 100..140, 70% ink, light paper above and below the line.
    const { canvas } = fakeCanvas((x, y) => (y >= 200 && y < 280 && x % 50 < 35 ? 30 : 235))
    const rects = [{ left: 0, top: 100, right: 390, bottom: 140 }]
    expect(sampleDark(canvas, rectSamples(rects), patchFor(rects))).toBe(false)
  })

  it('light grey and coloured slide backgrounds stay light', () => {
    // Light grey (#c8c8c8) and a mid-tone box (#808080) with black body text.
    for (const paper of [200, 128]) {
      const { canvas } = fakeCanvas((x) => (x % 4 === 0 ? 0 : paper))
      const rects = [{ left: 10, top: 100, right: 300, bottom: 112 }]
      expect(sampleDark(canvas, rectSamples(rects), patchFor(rects))).toBe(false)
    }
  })

  it('large light text on a dark slide still reads dark (text mode reads the leading too)', () => {
    const { canvas } = heading(240, 20)
    const rects = [{ left: 0, top: 100, right: 390, bottom: 140 }]
    expect(sampleDark(canvas, rectSamples(rects), patchFor(rects))).toBe(true)
  })

  it(`reads at most ${MAX_SAMPLES} small patches however many points`, () => {
    const { canvas, reads } = fakeCanvas(() => 255)
    const pts = [...Array(500).keys()].map((i): [number, number] => [i % 400, 10])
    expect(sampleDark(canvas, pts)).toBe(false)
    expect(reads.count).toBe(MAX_SAMPLES)
  })
})

describe('canvasOf', () => {
  it('finds only a direct canvas child', () => {
    const page = document.createElement('div')
    const inner = document.createElement('div')
    inner.append(document.createElement('canvas'))
    page.append(inner)
    expect(canvasOf(page)).toBeNull()
    const c = document.createElement('canvas')
    page.prepend(c)
    expect(canvasOf(page)).toBe(c)
    expect(canvasOf(null)).toBeNull()
  })
})

describe('markStyle', () => {
  it('light: multiply at the set opacity; see-through: normal at reduced opacity', () => {
    expect(markStyle(false, 1)).toEqual({ blend: 'multiply', opacity: 1 })
    expect(markStyle(true, 1)).toEqual({ blend: 'normal', opacity: DARK_OPACITY_FACTOR })
    expect(markStyle(true, 0.5).opacity).toBeCloseTo(0.5 * DARK_OPACITY_FACTOR)
  })
})
