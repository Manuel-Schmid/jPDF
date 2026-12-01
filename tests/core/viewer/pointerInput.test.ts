import { describe, expect, it } from 'vitest'
import { notePointerType, pointerInput } from '../../../src/core/viewer/pointerInput.svelte'

describe('pointerInput', () => {
  it('follows pen and mouse input; touch leaves it as it was', () => {
    expect(pointerInput.stylus).toBe(false)
    notePointerType('pen')
    expect(pointerInput.stylus).toBe(true)
    notePointerType('touch')
    expect(pointerInput.stylus).toBe(true)
    notePointerType('mouse')
    expect(pointerInput.stylus).toBe(false)
    notePointerType('touch')
    expect(pointerInput.stylus).toBe(false)
  })
})
