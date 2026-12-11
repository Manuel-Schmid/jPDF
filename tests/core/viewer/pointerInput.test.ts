import { describe, expect, it } from 'vitest'
import {
  notePointer,
  PEN_MOUSE_GRACE_MS,
  PEN_MOUSE_SLOP,
  pointerInput,
} from '../../../src/core/viewer/pointerInput.svelte'

const ev = (type: string, pointerType: string, clientX = 100, clientY = 100) => ({
  type,
  pointerType,
  clientX,
  clientY,
})

describe('pointerInput', () => {
  it('follows pen and mouse input; touch leaves it as it was', () => {
    expect(pointerInput.stylus).toBe(false)
    notePointer(ev('pointermove', 'pen'), 0)
    expect(pointerInput.stylus).toBe(true)
    notePointer(ev('pointermove', 'touch', 300, 300), 10)
    expect(pointerInput.stylus).toBe(true)
    notePointer(ev('pointermove', 'mouse', 300, 300), 20)
    expect(pointerInput.stylus).toBe(false)
    notePointer(ev('pointermove', 'touch'), 30)
    expect(pointerInput.stylus).toBe(false)
    // Mouse to pen switches at once, on any pen event.
    notePointer(ev('pointerover', 'pen', 300, 300), 40)
    expect(pointerInput.stylus).toBe(true)
  })

  it('ignores the mouse events Windows sends where the pen lifted, at any time', () => {
    notePointer(ev('pointerup', 'pen', 50, 60), 1000)
    notePointer(ev('pointerout', 'pen', 50, 60), 1010)
    expect(pointerInput.stylus).toBe(true)
    notePointer(ev('pointerover', 'mouse', 50, 60), 1015)
    notePointer(ev('pointermove', 'mouse', 50, 60), 1020)
    notePointer(ev('pointermove', 'mouse', 50 + PEN_MOUSE_SLOP, 60 - PEN_MOUSE_SLOP), 1030)
    notePointer(ev('pointermove', 'mouse', 50, 60), 1010 + PEN_MOUSE_GRACE_MS * 10)
    expect(pointerInput.stylus).toBe(true)
  })

  it('over, out, up and cancel of a mouse never switch, wherever they land', () => {
    notePointer(ev('pointermove', 'pen', 0, 0), 2000)
    for (const type of ['pointerover', 'pointerout', 'pointerup', 'pointercancel'])
      notePointer(ev(type, 'mouse', 500, 500), 5000)
    expect(pointerInput.stylus).toBe(true)
  })

  it('switches to the mouse once it moves away from the pen', () => {
    notePointer(ev('pointermove', 'pen', 50, 60), 3000)
    notePointer(ev('pointermove', 'mouse', 50 + PEN_MOUSE_SLOP + 1, 60), 3005)
    expect(pointerInput.stylus).toBe(false)
  })

  it('a mouse press where the pen left counts after the grace period, not within it', () => {
    notePointer(ev('pointerup', 'pen', 50, 60), 4000)
    notePointer(ev('pointerdown', 'mouse', 50, 60), 4000 + PEN_MOUSE_GRACE_MS)
    expect(pointerInput.stylus).toBe(true)
    notePointer(ev('pointerdown', 'mouse', 50, 60), 4001 + PEN_MOUSE_GRACE_MS)
    expect(pointerInput.stylus).toBe(false)
    // A press away from the pen counts at once.
    notePointer(ev('pointerup', 'pen', 50, 60), 5000)
    notePointer(ev('pointerdown', 'mouse', 80, 60), 5001)
    expect(pointerInput.stylus).toBe(false)
  })
})
