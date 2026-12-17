// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { trackBackgroundPresses } from '../../../src/core/viewer/backgroundPress'

function setup() {
  const el = document.createElement('div')
  const content = document.createElement('div')
  const page = document.createElement('div')
  content.append(page)
  el.append(content)
  document.body.append(el)
  // 800 x 600 inside, with a 10 px scrollbar to the right and below.
  el.getBoundingClientRect = () => ({ left: 0, top: 0, right: 810, bottom: 610 }) as DOMRect
  Object.defineProperty(el, 'clientWidth', { value: 800 })
  Object.defineProperty(el, 'clientHeight', { value: 600 })
  el.setPointerCapture = vi.fn()
  const gesture = { down: vi.fn(), move: vi.fn(), up: vi.fn(), cancel: vi.fn() }
  const stop = trackBackgroundPresses(el, () => [el, content], gesture)
  const fire = (target: Element, type: string, init: PointerEventInit = {}) => {
    const e = new PointerEvent(type, { bubbles: true, cancelable: true, button: 0, pointerId: 1, pointerType: 'mouse', clientX: 50, clientY: 50, ...init })
    target.dispatchEvent(e)
    return e
  }
  return { el, content, page, gesture, stop, fire }
}

afterEach(() => document.body.replaceChildren())

describe('trackBackgroundPresses', () => {
  it('sends a left press on the background and its moves and release to the gesture, capturing the pointer', () => {
    const { el, content, gesture, fire } = setup()
    fire(content, 'pointerdown')
    expect(gesture.down).toHaveBeenCalledOnce()
    expect(el.setPointerCapture).toHaveBeenCalledWith(1)
    fire(el, 'pointermove', { clientX: 60 })
    // Another pointer's moves are not the gesture's.
    fire(el, 'pointermove', { pointerId: 2 })
    expect(gesture.move).toHaveBeenCalledOnce()
    fire(el, 'pointerup')
    fire(el, 'lostpointercapture')
    expect(gesture.up).toHaveBeenCalledOnce()
    expect(gesture.cancel).not.toHaveBeenCalled()
  })

  it('ignores presses on a page, on a scrollbar, with a finger, other buttons, and space-panning', () => {
    const { el, page, gesture, fire } = setup()
    fire(page, 'pointerdown')
    fire(el, 'pointerdown', { clientX: 805 })
    fire(el, 'pointerdown', { clientY: 605 })
    fire(el, 'pointerdown', { pointerType: 'touch' })
    fire(el, 'pointerdown', { button: 2 })
    const panned = new PointerEvent('pointerdown', { bubbles: true, cancelable: true, button: 0, pointerId: 1 })
    panned.preventDefault()
    el.dispatchEvent(panned)
    expect(gesture.down).not.toHaveBeenCalled()
    // A pen on the background points like the mouse.
    fire(el, 'pointerdown', { pointerType: 'pen' })
    expect(gesture.down).toHaveBeenCalledOnce()
  })

  it('cancels on pointercancel, lost capture, or when it stops mid-gesture', () => {
    const { el, gesture, fire, stop } = setup()
    fire(el, 'pointerdown')
    fire(el, 'pointercancel')
    expect(gesture.cancel).toHaveBeenCalledTimes(1)
    fire(el, 'pointerdown')
    fire(el, 'lostpointercapture')
    expect(gesture.cancel).toHaveBeenCalledTimes(2)
    fire(el, 'pointerdown')
    stop()
    expect(gesture.cancel).toHaveBeenCalledTimes(3)
    fire(el, 'pointerdown')
    expect(gesture.down).toHaveBeenCalledTimes(3)
  })
})
