// @vitest-environment jsdom
import { render } from '@testing-library/svelte'
import { describe, expect, it } from 'vitest'
import MarkerIcon from '../../src/tools/marker/Icon.svelte'
import PenIcon from '../../src/tools/pen/Icon.svelte'
import ShapeIcon from '../../src/tools/shape/Icon.svelte'
import type { ShapeSettings } from '../../src/tools/shape/settings'
import TextIcon from '../../src/tools/text/Icon.svelte'
import type { TextSettings } from '../../src/tools/text/settings'
import { layoutDigits } from '../../src/tools/shared/iconDigits'
import { iconOpacity, iconStrokeWidth } from '../../src/tools/shared/iconStyle'
import { iconColor, iconFill, isDark, liftForToolbar, prefersDarkInk, sinkForToolbar } from '../../src/ui/color'

const red = { color: [1, 0, 0] as [number, number, number], width: 2, opacity: 1 }
const blueFill = { color: [0, 0, 1] as [number, number, number], opacity: 0.5 }

function shape(settings: ShapeSettings) {
  const { container } = render(ShapeIcon, { props: { settings, size: 20 } })
  return { svg: container.querySelector('svg')!, g: container.querySelector('g')! }
}

describe('icon style helpers', () => {
  it('keeps stroke widths and opacities legible', () => {
    expect(iconStrokeWidth(0.5)).toBe(1.25)
    expect(iconStrokeWidth(2)).toBeCloseTo(1.7)
    expect(iconStrokeWidth(20)).toBe(4)
    expect(iconOpacity(0)).toBe(0.2)
    expect(iconOpacity(0.6)).toBe(0.6)
  })

  it('tells dark colours from light ones', () => {
    expect(isDark([0, 0, 0])).toBe(true)
    expect(isDark([0.1, 0.1, 0.1])).toBe(true)
    expect(isDark([1, 0.922, 0.231])).toBe(false)
  })

  it('lightens only colours that are hard to see on the dark toolbar', () => {
    const [r, g, b] = liftForToolbar([0, 0, 0])
    expect(r).toBeCloseTo(0.47, 1)
    expect([g, b]).toEqual([r, r])
    const blue = liftForToolbar([0, 0, 1])
    expect(blue[2]).toBe(1)
    expect(blue[0]).toBeGreaterThan(0.2)
    expect(blue[0]).toBeLessThan(0.6)
    expect(liftForToolbar([0.98, 0.196, 0.216])).toEqual([0.98, 0.196, 0.216])
  })

  it('darkens only lines that are too bright for the light toolbar', () => {
    const [r, g, b] = sinkForToolbar([1, 1, 1])
    expect(r).toBeLessThan(0.8)
    expect([g, b]).toEqual([r, r])
    expect(sinkForToolbar([0.98, 0.196, 0.216])).toEqual([0.98, 0.196, 0.216])
    expect(iconColor([1, 1, 1])).toContain('var(--icon-sink)')
    expect(iconFill([1, 1, 1])).toBe('#ffffff')
  })

  it('leaves the choice between exact and lighter colour to the theme', () => {
    expect(iconColor([1, 0, 0])).toBe('#ff0000')
    expect(iconColor([0, 0, 1])).toMatch(
      /^rgb\(calc\(0 \+ \d+ \* var\(--icon-lift\)\), calc\(0 \+ \d+ \* var\(--icon-lift\)\), calc\(255 \+ 0 \* var\(--icon-lift\)\)\)$/,
    )
  })

  it('picks the ink that contrasts better with a blended colour', () => {
    const black: [number, number, number] = [0, 0, 0]
    expect(prefersDarkInk([1, 1, 1], 1, black)).toBe(true)
    expect(prefersDarkInk([1, 1, 1], 0.1, black)).toBe(false)
    expect(prefersDarkInk([0, 0, 1], 1, black)).toBe(false)
  })
})

describe('shape icon', () => {
  it('draws the current shape', () => {
    const cases: [ShapeSettings['shape'], string][] = [
      ['rect', 'rect'], ['circle', 'circle'], ['line', 'line'], ['arrow', 'path'], ['polyline', 'polyline'],
      ['bracket', 'path'],
    ]
    for (const [kind, tag] of cases) {
      const { g } = shape({ shape: kind, border: red, fill: null })
      expect(g.firstElementChild?.tagName, kind).toBe(tag)
    }
  })

  it('shows border colour, width and opacity and the fill', () => {
    const { g } = shape({ shape: 'rect', border: { ...red, width: 6, opacity: 0.5 }, fill: blueFill })
    expect(g.getAttribute('stroke')).toBe('#ff0000')
    expect(Number(g.getAttribute('stroke-width'))).toBeCloseTo(3.1)
    expect(g.getAttribute('stroke-opacity')).toBe('0.5')
    expect(g.getAttribute('fill')).toBe(iconColor([0, 0, 1]))
    expect(g.getAttribute('fill-opacity')).toBe('0.5')
  })

  it('outlines a shape without border with a dashed line', () => {
    const { g } = shape({ shape: 'circle', border: null, fill: blueFill })
    expect(g.getAttribute('stroke')).toBe('currentColor')
    expect(g.getAttribute('stroke-dasharray')).toBe('2 2')
  })

  it('shows a dashed or dotted border, scaled to the icon stroke (width 2 pt: 1.7 units), with flat ends', () => {
    const pattern = (g: Element) => g.getAttribute('stroke-dasharray')!.split(' ').map(Number)
    const dashed = shape({ shape: 'rect', border: { ...red, dash: [3, 2] }, fill: null }).g
    expect(pattern(dashed)[0]).toBeCloseTo(5.1)
    expect(pattern(dashed)[1]).toBeCloseTo(3.4)
    expect(dashed.getAttribute('stroke-linecap')).toBe('butt')
    const dotted = shape({ shape: 'line', border: { ...red, dash: [1, 1] }, fill: null }).g
    expect(pattern(dotted).map((v) => +v.toFixed(2))).toEqual([1.7, 1.7])
    // Solid: no pattern, the icon's round ends.
    expect(shape({ shape: 'rect', border: red, fill: null }).g.hasAttribute('stroke-linecap')).toBe(false)
  })

  it('a dashed arrow keeps a solid head, as on the page', () => {
    const { g } = shape({ shape: 'arrow', border: { ...red, dash: [3, 2] }, fill: null })
    const paths = g.querySelectorAll('path')
    expect(paths).toHaveLength(2)
    expect(paths[1].getAttribute('stroke-dasharray')).toBe('none')
    expect(shape({ shape: 'arrow', border: red, fill: null }).g.querySelectorAll('path')).toHaveLength(1)
  })

  it('lines use the remembered border and no fill', () => {
    const { g } = shape({ shape: 'line', border: null, fill: blueFill, lastBorder: red })
    expect(g.getAttribute('stroke')).toBe('#ff0000')
    expect(g.getAttribute('fill')).toBe('none')
    expect(g.hasAttribute('stroke-dasharray')).toBe(false)
  })

  it('shows dark colours in a lighter shade', () => {
    const { g } = shape({ shape: 'rect', border: { ...red, color: [0, 0, 0] }, fill: null })
    expect(g.getAttribute('stroke')).toBe(iconColor([0, 0, 0]))
  })
})

describe('marker icon', () => {
  const base = { color: [1, 0.922, 0.231] as [number, number, number], opacity: 0.6, width: 14 }

  it('text mode: a highlighted "T" in the colour and opacity', () => {
    const { container } = render(MarkerIcon, { props: { settings: { ...base, mode: 'text' }, size: 20 } })
    expect(container.querySelector('svg')!.dataset.mode).toBe('text')
    const band = container.querySelector('.band')!
    expect(band.getAttribute('fill')).toBe('#ffeb3b')
    expect(band.getAttribute('fill-opacity')).toBe('0.6')
    expect(container.querySelector('.glyph')).toBeTruthy()
  })

  it('text mode: the "T" is dark on a bright band, light on a faint one', () => {
    const ink = (opacity: number) => {
      const { container } = render(MarkerIcon, { props: { settings: { ...base, mode: 'text', opacity }, size: 20 } })
      return container.querySelector('.glyph')!.classList.contains('ink-dark')
    }
    expect(ink(1)).toBe(true)
    expect(ink(0.4)).toBe(false)
  })

  it('text mode: in the light theme the "T" is light only on a dark band', () => {
    const ink = (color: [number, number, number], opacity: number) => {
      const { container } = render(MarkerIcon, { props: { settings: { ...base, mode: 'text', color, opacity }, size: 20 } })
      return container.querySelector('.glyph')!.classList.contains('ink-light')
    }
    expect(ink(base.color, 1)).toBe(false)
    expect(ink(base.color, 0.4)).toBe(false)
    expect(ink([0, 0, 1], 1)).toBe(true)
    expect(ink([0, 0, 1], 0.4)).toBe(false)
  })

  it('freehand mode: the marker pen', () => {
    const { container } = render(MarkerIcon, { props: { settings: { ...base, mode: 'freehand' }, size: 20 } })
    expect(container.querySelector('svg')!.dataset.mode).toBe('freehand')
    expect(container.querySelector('.band')).toBeNull()
    expect(container.querySelector('g')!.getAttribute('stroke')).toBe(iconColor(base.color))
  })
})

describe('pen icon', () => {
  it('the drawn line shows width and opacity', () => {
    const { container } = render(PenIcon, { props: { settings: { color: [1, 0, 0], width: 20, opacity: 0.4 }, size: 20 } })
    const line = container.querySelector('.stroke')!
    expect(line.getAttribute('stroke-width')).toBe('3.5')
    expect(line.getAttribute('stroke-opacity')).toBe('0.4')
    expect(container.querySelector('svg')!.getAttribute('stroke')).toBe('#ff0000')
  })
})

describe('icon digits', () => {
  it('centres what is drawn: a "1" fills only part of its cell', () => {
    // The drawn left and right edges of the glyphs, in the 5-unit cell.
    const ink: Record<string, [number, number]> = { 0: [0, 5], 1: [0.9, 2.9], 5: [0.2, 5] }
    for (const label of ['1', '10', '11', '15', '51', '100', '50']) {
      const { digits } = layoutDigits(label, { cx: 12, cy: 12, height: 8, strokeWidth: 2 })
      const x = digits.map((d) => Number(/translate\(([\d.]+)/.exec(d.transform)![1]))
      const left = x[0] + ink[label[0]][0]
      const right = x[x.length - 1] + ink[label[label.length - 1]][1]
      expect((left + right) / 2, label).toBeCloseTo(12)
    }
  })

  it('centres the run on the given point at the given height', () => {
    const run = layoutDigits('80', { cx: 12, cy: 12, height: 8, strokeWidth: 2 })
    expect(run.digits).toHaveLength(2)
    // Scale 1: two 5-wide glyphs and a 1.6 gap make 11.6, so the run starts at 6.2.
    expect(run.digits[0].transform).toBe('translate(6.2 8) scale(1)')
    expect(run.digits[1].transform).toBe('translate(12.8 8) scale(1)')
    expect(run.strokeWidth).toBe(2)
  })

  it('keeps the stroke width constant when scaling', () => {
    const run = layoutDigits('7', { cx: 12, cy: 12, height: 4, strokeWidth: 1 })
    expect(run.digits[0].transform).toContain('scale(0.5)')
    expect(run.strokeWidth).toBe(2)
  })

  it('shrinks a run wider than maxWidth and skips non-digits', () => {
    const run = layoutDigits('1x00', { cx: 12, cy: 12, height: 8, strokeWidth: 1, maxWidth: 9 })
    expect(run.digits).toHaveLength(3)
    // (9 - 1) / (3 * 5 + 2 * 1.6) = 0.44
    expect(run.digits[0].transform).toContain('scale(0.44)')
  })
})

describe('text icon', () => {
  const icon = (settings: Partial<TextSettings>) =>
    render(TextIcon, {
      props: { settings: { textColor: [1, 0, 0], fontSize: 12, background: null, ...settings }, size: 20 },
    }).container

  it('draws a text box with four handles', () => {
    const c = icon({})
    expect(c.querySelector('.box')!.getAttribute('fill')).toBe('none')
    expect(c.querySelectorAll('.handle')).toHaveLength(4)
  })

  it('shows the font size (rounded, no unit) as digit paths in the text colour', () => {
    const size = icon({ fontSize: 14.4 }).querySelector('.size')!
    expect(size.getAttribute('data-label')).toBe('14')
    expect(size.getAttribute('stroke')).toBe('#ff0000')
    expect(size.querySelectorAll('path')).toHaveLength(2)
    expect(icon({ fontSize: 8 }).querySelectorAll('.size path')).toHaveLength(1)
  })

  it('fills the box with the background colour and opacity', () => {
    const box = icon({ textColor: [0, 0, 0], background: { color: [1, 1, 0], opacity: 0.5 } }).querySelector('.box')!
    expect(box.getAttribute('fill')).toBe('#ffff00')
    expect(box.getAttribute('fill-opacity')).toBe('0.5')
  })

  it('dark text gets a lighter shade unless it sits on a light, mostly opaque background', () => {
    const stroke = (background: TextSettings['background']) =>
      icon({ textColor: [0, 0, 0], background }).querySelector('.size')!.getAttribute('stroke')
    expect(stroke(null)).toBe(iconColor([0, 0, 0]))
    expect(stroke({ color: [1, 1, 0], opacity: 0.2 })).toBe(iconColor([0, 0, 0]))
    expect(stroke({ color: [1, 1, 0], opacity: 0.5 })).toBe('#000000')
  })
})
