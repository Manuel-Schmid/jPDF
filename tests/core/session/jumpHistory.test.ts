import { describe, expect, it } from 'vitest'
import {
  JUMP_HISTORY_LIMIT,
  JumpHistory,
  type ViewPlace,
} from '../../../src/core/session/jumpHistory'

const at = (page: number, offset = 0, scale = 1, left = 0): ViewPlace => ({
  page,
  offset,
  scale,
  left,
})

describe('JumpHistory', () => {
  it('goes back to recorded places and forward again', () => {
    const h = new JumpHistory()
    expect(h.canBack).toBe(false)
    expect(h.back(at(1))).toBeNull()
    h.record(at(1, 0.5))
    h.record(at(7))
    expect(h.back(at(12))).toEqual(at(7))
    expect(h.back(at(7))).toEqual(at(1, 0.5))
    expect(h.canBack).toBe(false)
    expect(h.forward(at(1, 0.5))).toEqual(at(7))
    expect(h.forward(at(7))).toEqual(at(12))
    expect(h.canForward).toBe(false)
    expect(h.forward(at(12))).toBeNull()
  })

  it('a new jump after going back clears the forward history', () => {
    const h = new JumpHistory()
    h.record(at(1))
    h.back(at(5))
    expect(h.canForward).toBe(true)
    h.record(at(1))
    expect(h.canForward).toBe(false)
    expect(h.back(at(9))).toEqual(at(1))
  })

  it('does not record the same place twice in a row', () => {
    const h = new JumpHistory()
    h.record(at(2, 0.25, 1.5, 10))
    h.record(at(2, 0.25, 1.5, 10))
    h.back(at(3))
    expect(h.canBack).toBe(false)
  })

  it('keeps at most JUMP_HISTORY_LIMIT places, dropping the oldest', () => {
    const h = new JumpHistory()
    for (let i = 1; i <= JUMP_HISTORY_LIMIT + 5; i++) h.record(at(i))
    let last: ViewPlace | null = null
    let n = 0
    for (let to = h.back(at(0)); to; to = h.back(to)) {
      last = to
      n++
    }
    expect(n).toBe(JUMP_HISTORY_LIMIT)
    expect(last).toEqual(at(6))
  })
})
