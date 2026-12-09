import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { gpuResets, isLost, onGpuReset, SETTLE_MS, watchContextLoss } from '../../../src/core/viewer/gpuReset.svelte'

/** Enough of a canvas for the context-loss events (vitest runs this in Node). */
const canvas = () => new EventTarget() as HTMLCanvasElement

beforeEach(() => vi.useFakeTimers())
afterEach(() => vi.useRealTimers())

describe('GPU reset recovery', () => {
  it('counts the canvases that lose their context at once as one reset, once the GPU had time to restart', () => {
    const a = canvas()
    const b = canvas()
    watchContextLoss(a)
    watchContextLoss(b)
    const before = gpuResets.count
    a.dispatchEvent(new Event('contextlost'))
    b.dispatchEvent(new Event('contextlost'))
    vi.advanceTimersByTime(SETTLE_MS - 1)
    expect(gpuResets.count).toBe(before)
    vi.advanceTimersByTime(1)
    expect(gpuResets.count).toBe(before + 1)
    vi.advanceTimersByTime(SETTLE_MS * 4)
    expect(gpuResets.count).toBe(before + 1)
  })

  it('lets the caches drop their renders before the views render again', () => {
    const order: string[] = []
    const before = gpuResets.count
    onGpuReset(() => order.push(`handler at ${gpuResets.count - before}`))
    const c = canvas()
    watchContextLoss(c)
    c.dispatchEvent(new Event('contextlost'))
    vi.advanceTimersByTime(SETTLE_MS)
    expect(order).toEqual(['handler at 0'])
    expect(gpuResets.count).toBe(before + 1)
  })

  it('remembers which canvases lost their pixels', () => {
    const lost = canvas()
    const fine = canvas()
    watchContextLoss(lost)
    watchContextLoss(fine)
    lost.dispatchEvent(new Event('contextlost'))
    expect(isLost(lost)).toBe(true)
    expect(isLost(fine)).toBe(false)
    vi.advanceTimersByTime(SETTLE_MS)
  })

  it('reports each later reset again', () => {
    const c = canvas()
    watchContextLoss(c)
    const before = gpuResets.count
    c.dispatchEvent(new Event('contextlost'))
    vi.advanceTimersByTime(SETTLE_MS)
    c.dispatchEvent(new Event('contextlost'))
    vi.advanceTimersByTime(SETTLE_MS)
    expect(gpuResets.count).toBe(before + 2)
  })
})
