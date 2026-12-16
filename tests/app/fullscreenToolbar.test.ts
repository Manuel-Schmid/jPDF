// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { atToolbarEdge, FullscreenToolbar, HIDE_MS, KEEP_PX, REVEAL_MS } from '../../src/app/fullscreenToolbar.svelte'
import type { ToolbarPosition } from '../../src/core/settings/preferences'

let bar: FullscreenToolbar
let stop: () => void
let position: ToolbarPosition
const el = (id: string) => document.getElementById(id)!
const W = window.innerWidth

beforeEach(() => {
  vi.useFakeTimers()
  position = 'right'
  document.body.innerHTML =
    '<main class="viewer-region"><div id="page"></div></main><aside id="bar"><button id="tool"></button><div id="popup"></div></aside>'
  bar = new FullscreenToolbar()
  stop = bar.start({ position: () => position, region: () => el('bar') })
})
afterEach(() => {
  stop()
  document.body.innerHTML = ''
  vi.useRealTimers()
})

function send(type: string, target: string, x: number, init: PointerEventInit = {}) {
  const e = new PointerEvent(type, { bubbles: true, cancelable: true, clientX: x, clientY: 300, pointerType: 'mouse', ...init })
  el(target).dispatchEvent(e)
}
const move = (target: string, x: number, init?: PointerEventInit) => send('pointermove', target, x, init)
const down = (target: string, x: number, init?: PointerEventInit) => send('pointerdown', target, x, { buttons: 1, ...init })

describe('atToolbarEdge', () => {
  it('is the window edge the toolbar sits at', () => {
    const at = (p: ToolbarPosition, x: number, y: number) => atToolbarEdge(p, x, y, 1000, 800)
    expect([at('right', 999, 400), at('left', 0, 400), at('top', 500, 0), at('bottom', 500, 799)]).toEqual([true, true, true, true])
    expect([at('right', 0, 400), at('left', 999, 400), at('top', 500, 799), at('bottom', 500, 0)]).toEqual([false, false, false, false])
  })
})

describe('FullscreenToolbar', () => {
  it('shows once the pointer rests at the edge, not when it only passes', () => {
    move('page', W - 1)
    vi.advanceTimersByTime(REVEAL_MS - 1)
    move('page', 100)
    vi.advanceTimersByTime(REVEAL_MS)
    expect(bar.revealed).toBe(false)
    move('page', W - 1)
    vi.advanceTimersByTime(REVEAL_MS)
    expect(bar.revealed).toBe(true)
  })

  it('never shows during a stroke, nor after one that ended at the edge until the pointer comes back', () => {
    down('page', 100)
    move('page', W - 1, { buttons: 1 })
    vi.advanceTimersByTime(1000)
    move('page', W - 1)
    vi.advanceTimersByTime(1000)
    expect(bar.revealed).toBe(false)
    move('page', 100)
    move('page', W - 1)
    vi.advanceTimersByTime(REVEAL_MS)
    expect(bar.revealed).toBe(true)
  })

  it('a press at the edge with the mouse (the scrollbar) goes through and cancels the reveal', () => {
    const onPage = vi.fn()
    el('page').addEventListener('pointerdown', onPage)
    move('page', W - 1)
    down('page', W - 1)
    vi.advanceTimersByTime(1000)
    expect(onPage).toHaveBeenCalledOnce()
    expect(bar.revealed).toBe(false)
  })

  it('hides shortly after the pointer left it, unless it comes back', () => {
    bar.reveal()
    move('tool', W - 20)
    move('page', 100)
    vi.advanceTimersByTime(HIDE_MS - 1)
    move('tool', W - 20)
    vi.advanceTimersByTime(1000)
    expect(bar.revealed).toBe(true)
    move('page', 100)
    vi.advanceTimersByTime(HIDE_MS)
    expect(bar.revealed).toBe(false)
  })

  it('stays at the very edge even if another element covers it (the top strip of Leave fullscreen)', () => {
    bar.reveal()
    move('page', W - 1)
    vi.advanceTimersByTime(1000)
    expect(bar.revealed).toBe(true)
  })

  it('stays while the pointer is near it, and while the scrollbar beside it is dragged', () => {
    bar.reveal()
    move('page', W - KEEP_PX)
    vi.advanceTimersByTime(1000)
    expect(bar.revealed).toBe(true)
    // Slipped off, back to the scrollbar just in time, then dragging strays off it.
    move('page', W - KEEP_PX - 1)
    down('page', W - 58)
    move('page', 300, { buttons: 1 })
    vi.advanceTimersByTime(1000)
    expect(bar.revealed).toBe(true)
    move('page', 300)
    vi.advanceTimersByTime(HIDE_MS)
    expect(bar.revealed).toBe(false)
  })

  it('stays while a popup is open, then hides if the pointer is elsewhere', () => {
    bar.reveal()
    bar.busy = true
    move('page', 100)
    down('page', 100)
    vi.advanceTimersByTime(1000)
    expect(bar.revealed).toBe(true)
    bar.busy = false
    vi.advanceTimersByTime(HIDE_MS)
    expect(bar.revealed).toBe(false)
  })

  it('a closed popup the pointer was on no longer counts as the toolbar', () => {
    bar.reveal()
    bar.busy = true
    move('popup', 400)
    el('popup').remove()
    bar.busy = false
    vi.advanceTimersByTime(HIDE_MS)
    expect(bar.revealed).toBe(false)
  })

  it('a press on the page hides it at once', () => {
    bar.reveal()
    down('page', 100)
    expect(bar.revealed).toBe(false)
  })

  it.each(['pen', 'touch'])('a %s tap at the edge shows it without drawing on the page', (pointerType) => {
    const onPage = vi.fn()
    el('page').addEventListener('pointerdown', onPage)
    down('page', 100, { pointerType })
    expect(bar.revealed).toBe(false)
    expect(onPage).toHaveBeenCalledOnce()
    down('page', W - 2, { pointerType })
    expect(bar.revealed).toBe(true)
    expect(onPage).toHaveBeenCalledOnce()
  })

  it('stays hidden behind a dialog', () => {
    document.body.insertAdjacentHTML('beforeend', '<div aria-modal="true"></div>')
    move('page', W - 1)
    vi.advanceTimersByTime(1000)
    expect(bar.revealed).toBe(false)
  })

  it('stopping (pinned, or fullscreen left) hides it and ends any pending reveal', () => {
    bar.reveal()
    stop()
    expect(bar.revealed).toBe(false)
    move('page', W - 1)
    vi.advanceTimersByTime(1000)
    expect(bar.revealed).toBe(false)
  })
})
