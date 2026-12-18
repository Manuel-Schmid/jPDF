import { describe, expect, it } from 'vitest'
import { autoScrollArmed, autoScrollSpeed } from '../../../src/core/viewer/autoScroll'

describe('autoScrollSpeed', () => {
  it('is 0 away from the edges', () => {
    expect(autoScrollSpeed(500, 0, 600)).toBe(0)
    expect(autoScrollSpeed(48, 0, 600)).toBe(0)
  })

  it('grows towards the bottom edge, capped beyond it', () => {
    expect(autoScrollSpeed(576, 0, 600)).toBe(12)
    expect(autoScrollSpeed(600, 0, 600)).toBe(24)
    expect(autoScrollSpeed(900, 0, 600)).toBe(24)
  })

  it('scrolls up near the top edge', () => {
    expect(autoScrollSpeed(124, 100, 700)).toBe(-12)
    expect(autoScrollSpeed(100, 100, 700)).toBe(-24)
    expect(autoScrollSpeed(-50, 100, 700)).toBe(-24)
  })
})

describe('autoScrollArmed', () => {
  it('arms outside the edge bands', () => {
    expect(autoScrollArmed(590, 300, 0, 600)).toBe(true)
  })

  it('does not arm where the drag started inside a band until the pointer heads further towards the edge', () => {
    expect(autoScrollArmed(580, 580, 0, 600)).toBe(false)
    expect(autoScrollArmed(580, 590, 0, 600)).toBe(false)
    expect(autoScrollArmed(580, 597, 0, 600)).toBe(true)
    expect(autoScrollArmed(20, 10, 0, 600)).toBe(false)
    expect(autoScrollArmed(20, 3, 0, 600)).toBe(true)
  })
})

describe('custom edge bands', () => {
  const edges = { band: 32, maxSpeed: 12 }
  it('use their own band width and speed, along any axis', () => {
    expect(autoScrollSpeed(100, 0, 800, edges)).toBe(0)
    expect(autoScrollSpeed(16, 0, 800, edges)).toBe(-6)
    expect(autoScrollSpeed(800, 0, 800, edges)).toBe(12)
    // Inside the narrow band at the start: armed only after 16px further out.
    expect(autoScrollArmed(790, 795, 0, 800, edges)).toBe(false)
    expect(autoScrollArmed(770, 790, 0, 800, edges)).toBe(true)
  })
})
