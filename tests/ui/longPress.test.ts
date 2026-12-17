// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { isTouchMenu, LONG_PRESS_MS, PEN_LONG_PRESS, trackLongPress } from '../../src/ui/longPress'

let dispose: () => void
let penNear = false
let target: HTMLElement
let menus: MouseEvent[]

function ptr(type: string, over: Record<string, unknown> = {}, el: Element = target) {
  const e = new PointerEvent(type, {
    pointerType: 'touch',
    pointerId: 1,
    isPrimary: true,
    clientX: 50,
    clientY: 60,
    bubbles: true,
    cancelable: true,
    ...over,
  })
  el.dispatchEvent(e)
  return e
}

beforeEach(() => {
  vi.useFakeTimers()
  penNear = false
  target = document.createElement('button')
  document.body.append(target)
  menus = []
  target.addEventListener('contextmenu', (e) => void menus.push(e))
  dispose = trackLongPress(window, { penNear: () => penNear })
})

afterEach(() => {
  dispose()
  target.remove()
  vi.useRealTimers()
})

describe('trackLongPress', () => {
  it('a finger held still sends one contextmenu at the finger to the pressed element', () => {
    ptr('pointerdown')
    ptr('pointermove', { clientX: 53, clientY: 62 })
    vi.advanceTimersByTime(LONG_PRESS_MS - 1)
    expect(menus).toHaveLength(0)
    vi.advanceTimersByTime(1)
    expect(menus).toHaveLength(1)
    expect(menus[0].clientX).toBe(53)
    expect(menus[0].clientY).toBe(62)
    expect(isTouchMenu(menus[0])).toBe(true)
    vi.advanceTimersByTime(2000)
    expect(menus).toHaveLength(1)
  })

  it('lifting before the delay sends nothing', () => {
    ptr('pointerdown')
    ptr('pointerup')
    vi.advanceTimersByTime(1000)
    expect(menus).toHaveLength(0)
  })

  it('a cancelled touch sends nothing', () => {
    ptr('pointerdown')
    ptr('pointercancel')
    vi.advanceTimersByTime(1000)
    expect(menus).toHaveLength(0)
  })

  it('moving more than 6 px (a pan) cancels it', () => {
    ptr('pointerdown')
    ptr('pointermove', { clientX: 57 })
    vi.advanceTimersByTime(1000)
    expect(menus).toHaveLength(0)
  })

  it('a second finger (a pinch) cancels it', () => {
    ptr('pointerdown')
    ptr('pointerdown', { pointerId: 2, isPrimary: false })
    vi.advanceTimersByTime(1000)
    expect(menus).toHaveLength(0)
  })

  it('a pen in range cancels it, or prevents it (palm rejection)', () => {
    ptr('pointerdown')
    ptr('pointermove', { pointerType: 'pen', pointerId: 9, clientX: 300 })
    vi.advanceTimersByTime(1000)
    expect(menus).toHaveLength(0)

    penNear = true
    ptr('pointerdown')
    vi.advanceTimersByTime(1000)
    expect(menus).toHaveLength(0)
  })

  it('ignores mouse presses, and pen presses outside the toolbar', () => {
    ptr('pointerdown', { pointerType: 'mouse' })
    vi.advanceTimersByTime(1000)
    ptr('pointerdown', { pointerType: 'pen' })
    vi.advanceTimersByTime(1000)
    expect(menus).toHaveLength(0)
  })

  it('leaves text fields and pages where the finger draws alone', () => {
    const input = document.createElement('input')
    const page = document.createElement('div')
    page.setAttribute('data-finger-draws', '')
    const inPage = document.createElement('span')
    page.append(inPage)
    document.body.append(input, page)
    let any = 0
    const count = () => void any++
    window.addEventListener('contextmenu', count)
    ptr('pointerdown', {}, input)
    vi.advanceTimersByTime(1000)
    ptr('pointerup', {}, input)
    ptr('pointerdown', {}, inPage)
    vi.advanceTimersByTime(1000)
    window.removeEventListener('contextmenu', count)
    expect(any).toBe(0)
    input.remove()
    page.remove()
  })

  it('swallows the native touch menu and the lift click after it fired, not a later click', () => {
    ptr('pointerdown')
    vi.advanceTimersByTime(LONG_PRESS_MS)
    expect(menus).toHaveLength(1)
    // The WebView's own long-press menu for the same touch.
    const native = ptr('contextmenu')
    expect(native.defaultPrevented).toBe(true)
    expect(menus).toHaveLength(1)
    ptr('pointerup')
    const clicks: Event[] = []
    target.addEventListener('click', (e) => void clicks.push(e))
    target.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }))
    expect(clicks).toHaveLength(0)
    target.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }))
    expect(clicks).toHaveLength(1)
  })

  it('a mouse right-click right after a long-press is not swallowed', () => {
    ptr('pointerdown')
    vi.advanceTimersByTime(LONG_PRESS_MS)
    ptr('pointerup')
    target.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }))
    expect(menus).toHaveLength(2)
  })

  it('a native touch menu that comes first wins: no second menu', () => {
    ptr('pointerdown')
    ptr('contextmenu')
    expect(menus).toHaveLength(1)
    vi.advanceTimersByTime(1000)
    expect(menus).toHaveLength(1)
  })
})

describe('trackLongPress: pen tip on the toolbar', () => {
  let strip: HTMLElement
  let button: HTMLElement
  const pen = (over: Record<string, unknown> = {}) => ({
    pointerType: 'pen',
    pointerId: 7,
    button: 0,
    ...over,
  })
  beforeEach(() => {
    strip = document.createElement('div')
    strip.setAttribute(PEN_LONG_PRESS.slice(1, -1), '')
    button = document.createElement('button')
    strip.append(button)
    document.body.append(strip)
    button.addEventListener('contextmenu', (e) => void menus.push(e))
  })
  afterEach(() => strip.remove())

  it('a pen tip held still sends one contextmenu, even though the pen is in range', () => {
    penNear = true
    ptr('pointerdown', pen(), button)
    ptr('pointermove', pen({ clientX: 54 }), button)
    vi.advanceTimersByTime(LONG_PRESS_MS - 1)
    expect(menus).toHaveLength(0)
    vi.advanceTimersByTime(1)
    expect(menus).toHaveLength(1)
    expect(menus[0].clientX).toBe(54)
    expect((menus[0] as PointerEvent).pointerType).toBe('pen')
    expect(isTouchMenu(menus[0])).toBe(true)
  })

  it('a moving pen (a scroll), a lift, the barrel button or the eraser send nothing', () => {
    ptr('pointerdown', pen(), button)
    ptr('pointermove', pen({ clientY: 70 }), button)
    vi.advanceTimersByTime(1000)
    ptr('pointerup', pen(), button)
    ptr('pointerdown', pen(), button)
    ptr('pointerup', pen(), button)
    vi.advanceTimersByTime(1000)
    ptr('pointerdown', pen({ button: 2 }), button)
    vi.advanceTimersByTime(1000)
    ptr('pointerup', pen(), button)
    ptr('pointerdown', pen({ button: 5 }), button)
    vi.advanceTimersByTime(1000)
    expect(menus).toHaveLength(0)
  })

  it("swallows Windows' own pen press-and-hold menu and the lift click after it fired", () => {
    ptr('pointerdown', pen(), button)
    vi.advanceTimersByTime(LONG_PRESS_MS)
    expect(menus).toHaveLength(1)
    const native = ptr('contextmenu', pen(), button)
    expect(native.defaultPrevented).toBe(true)
    ptr('pointerup', pen(), button)
    const clicks: Event[] = []
    button.addEventListener('click', (e) => void clicks.push(e))
    button.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }))
    expect(clicks).toHaveLength(0)
    expect(menus).toHaveLength(1)
  })

  it('a native pen menu that comes first wins: no second menu', () => {
    ptr('pointerdown', pen(), button)
    ptr('contextmenu', pen(), button)
    vi.advanceTimersByTime(1000)
    expect(menus).toHaveLength(1)
  })
})
