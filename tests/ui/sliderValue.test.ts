import { describe, expect, it } from 'vitest'
import { decimalsOf, formatNumber, parseTyped } from '../../src/ui/sliderValue'

describe('decimalsOf', () => {
  it('counts the decimals of a step', () => {
    expect(decimalsOf(1)).toBe(0)
    expect(decimalsOf(5)).toBe(0)
    expect(decimalsOf(0.5)).toBe(1)
    expect(decimalsOf(0.05)).toBe(2)
  })
})

describe('parseTyped', () => {
  const range = { min: 0.5, max: 20, precision: 1 }

  it('reads a number, with . or , as the decimal separator', () => {
    expect(parseTyped('2.3', range)).toBe(2.3)
    expect(parseTyped('2,3', range)).toBe(2.3)
    expect(parseTyped(' 7 ', range)).toBe(7)
  })

  it('ignores a typed unit', () => {
    expect(parseTyped('4 pt', range)).toBe(4)
    expect(parseTyped('60%', { min: 10, max: 100, precision: 0 })).toBe(60)
  })

  it('clamps to the range', () => {
    expect(parseTyped('0', range)).toBe(0.5)
    expect(parseTyped('-3', range)).toBe(0.5)
    expect(parseTyped('99', range)).toBe(20)
  })

  it('rounds to the precision, not to the step', () => {
    expect(parseTyped('2.34', range)).toBe(2.3)
    expect(parseTyped('2.36', range)).toBe(2.4)
    expect(parseTyped('62.7', { min: 10, max: 100, precision: 0 })).toBe(63)
  })

  it('is null for empty or non-numeric input', () => {
    expect(parseTyped('', range)).toBeNull()
    expect(parseTyped('   ', range)).toBeNull()
    expect(parseTyped('abc', range)).toBeNull()
    expect(parseTyped('1.2.3', range)).toBeNull()
  })
})

describe('formatNumber', () => {
  it('shows at most `precision` decimals, no trailing zeros', () => {
    expect(formatNumber(2.3, 1)).toBe('2.3')
    expect(formatNumber(3, 1)).toBe('3')
    expect(formatNumber(0.30000000000000004, 1)).toBe('0.3')
    expect(formatNumber(62.7, 0)).toBe('63')
  })
})
