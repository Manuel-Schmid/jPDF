import { describe, expect, it } from 'vitest'
import { copyBorder, copyStyle, lineStyleOf, withLineStyle } from '../../../src/tools/shape/settings'

const border = { color: [1, 0, 0] as [number, number, number], width: 2, opacity: 0.5 }

describe('line styles', () => {
  it('reads solid, dashed and dotted from the pattern; any other pattern shows as dashed', () => {
    expect(lineStyleOf(border)).toBe('solid')
    expect(lineStyleOf({ ...border, dash: [] })).toBe('solid')
    expect(lineStyleOf({ ...border, dash: [3, 2] })).toBe('dashed')
    expect(lineStyleOf({ ...border, dash: [1, 1] })).toBe('dotted')
    expect(lineStyleOf({ ...border, dash: [2, 1] })).toBe('dashed')
  })

  it('sets the pattern, or drops it for solid', () => {
    expect(withLineStyle(border, 'dashed')).toEqual({ ...border, dash: [3, 2] })
    expect(withLineStyle(border, 'dotted')).toEqual({ ...border, dash: [1, 1] })
    expect(withLineStyle({ ...border, dash: [3, 2] }, 'solid')).toEqual(border)
    expect('dash' in withLineStyle({ ...border, dash: [3, 2] }, 'solid')).toBe(false)
  })

  it('copies keep the dash without sharing it', () => {
    const b = { ...border, dash: [3, 2] }
    const c = copyBorder(b)
    expect(c).toEqual(b)
    expect(c.dash).not.toBe(b.dash)
    expect(copyStyle({ border: b, fill: null }).border).toEqual(b)
    expect('dash' in copyBorder(border)).toBe(false)
  })
})
