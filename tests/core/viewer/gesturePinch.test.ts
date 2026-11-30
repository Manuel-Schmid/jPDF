// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { trackGesturePinch } from '../../../src/core/viewer/gesturePinch'

/** A Safari GestureEvent as WKWebView sends it for a touchpad pinch. */
function gesture(target: EventTarget, type: string, scale = 1, clientX = 0, clientY = 0): Event {
  const e = new Event(type, { bubbles: true, cancelable: true })
  Object.assign(e, { scale, clientX, clientY })
  target.dispatchEvent(e)
  return e
}

function setup() {
  const el = document.body.appendChild(document.createElement('div'))
  const handlers = { start: vi.fn(), change: vi.fn(), end: vi.fn() }
  const dispose = trackGesturePinch(el, handlers)
  return { el, handlers, dispose }
}

afterEach(() => {
  document.body.innerHTML = ''
})

describe('trackGesturePinch', () => {
  it('starts at the pointer, turns the cumulative scale into steps, and ends', () => {
    const { el, handlers } = setup()
    gesture(el, 'gesturestart', 1, 120, 80)
    expect(handlers.start).toHaveBeenCalledWith(120, 80)
    gesture(el, 'gesturechange', 1.5)
    gesture(el, 'gesturechange', 3)
    gesture(el, 'gesturechange', 1.5)
    expect(handlers.change.mock.calls.map(([f]) => f)).toEqual([1.5, 2, 0.5])
    gesture(el, 'gestureend', 1.5)
    expect(handlers.end).toHaveBeenCalledOnce()
  })

  it('cancels every gesture event, so WebKit never zooms the page itself', () => {
    const { el } = setup()
    expect(gesture(el, 'gesturestart').defaultPrevented).toBe(true)
    expect(gesture(el, 'gesturechange', 2).defaultPrevented).toBe(true)
    expect(gesture(el, 'gestureend', 2).defaultPrevented).toBe(true)
  })

  it('ignores changes without a start and malformed scales', () => {
    const { el, handlers } = setup()
    gesture(el, 'gesturechange', 2)
    gesture(el, 'gestureend', 2)
    expect(handlers.change).not.toHaveBeenCalled()
    expect(handlers.end).not.toHaveBeenCalled()
    gesture(el, 'gesturestart')
    gesture(el, 'gesturechange', 0)
    gesture(el, 'gesturechange', Number.NaN)
    expect(handlers.change).not.toHaveBeenCalled()
    gesture(el, 'gesturechange', 2)
    expect(handlers.change).toHaveBeenCalledWith(2)
  })

  it('stops listening once disposed', () => {
    const { el, handlers, dispose } = setup()
    dispose()
    expect(gesture(el, 'gesturestart').defaultPrevented).toBe(false)
    expect(handlers.start).not.toHaveBeenCalled()
  })
})
