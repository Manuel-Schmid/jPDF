import { describe, expect, it } from 'vitest'
import { dropLine } from '../../src/builder/dropLine'

const box = (left: number, top: number) => ({ left, right: left + 100, top, bottom: top + 150 })

describe('dropLine', () => {
  it('sits halfway between two tiles of one row, whichever tile the pointer is on', () => {
    expect(dropLine(box(0, 0), box(104, 0), true)).toEqual({ x: 102, top: 0, bottom: 150 })
    expect(dropLine(box(0, 0), box(104, 0), false)).toEqual({ x: 102, top: 0, bottom: 150 })
  })

  it('goes beside the pointer tile where the gap wraps to the next row', () => {
    expect(dropLine(box(400, 0), box(0, 160), true)).toEqual({ x: 500, top: 0, bottom: 150 })
    expect(dropLine(box(400, 0), box(0, 160), false)).toEqual({ x: 0, top: 160, bottom: 310 })
  })

  it('goes beside the first or last tile at either end', () => {
    expect(dropLine(null, box(0, 0), false)).toEqual({ x: 0, top: 0, bottom: 150 })
    expect(dropLine(box(0, 0), null, false)).toEqual({ x: 100, top: 0, bottom: 150 })
    expect(dropLine(null, null, true)).toBeNull()
  })
})
