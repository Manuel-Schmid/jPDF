import { describe, expect, it } from 'vitest'
import { PAGE_GAP } from '../../../src/core/viewer/layout'
import { boxShown, pickReveal, revealPosition, type RevealBox } from '../../../src/core/viewer/reveal'

const view = { top: 1000, left: 0, width: 800, height: 600 }
const box = (top: number, bottom: number, left = 100, right = 200, page = false): RevealBox => ({
  page, box: { top, bottom, left, right },
})
const max = { top: 10000, left: 1000 }

describe('boxShown', () => {
  it('a box must be inside the view; a page counts while any of it is', () => {
    expect(boxShown(box(1100, 1200), view)).toBe(true)
    expect(boxShown(box(1550, 1650), view)).toBe(false)
    expect(boxShown(box(1550, 1650, 100, 200, true), view)).toBe(true)
    expect(boxShown(box(200, 300, 100, 200, true), view)).toBe(false)
  })

  it('a box larger than the view counts while it overlaps', () => {
    expect(boxShown(box(500, 2000), view)).toBe(true)
    expect(boxShown(box(1800, 3000), view)).toBe(false)
  })

  it('zoomed in on a page: a box beside the view is off screen', () => {
    expect(boxShown(box(1100, 1200, 900, 1000), view)).toBe(false)
  })
})

describe('pickReveal', () => {
  it('stays put when any target is shown', () => {
    expect(pickReveal([box(5000, 5100), box(1100, 1200)], view)).toBeNull()
    expect(pickReveal([], view)).toBeNull()
  })

  it('otherwise picks the target nearest the view', () => {
    const far = box(9000, 9100), near = box(2000, 2100)
    expect(pickReveal([far, near], view)).toBe(near)
  })
})

describe('revealPosition', () => {
  it('a box goes a third down, centred across only when off screen across', () => {
    expect(revealPosition(box(3000, 3100), view, max)).toEqual({ top: 3000 - 200, left: 0 })
    expect(revealPosition(box(3000, 3100, 1500, 1600), view, max)).toEqual({ top: 2800, left: 1000 })
  })

  it('a page scrolls to its top edge, clamped to the content', () => {
    expect(revealPosition(box(3000, 4000, 0, 800, true), view, max)).toEqual({ top: 3000 - PAGE_GAP, left: 0 })
    expect(revealPosition(box(3000, 4000, 0, 800, true), view, { top: 2500, left: 0 })).toEqual({ top: 2500, left: 0 })
  })

  it('keeps an axis the box is already shown on', () => {
    expect(revealPosition(box(1100, 1200, 1500, 1600), view, max)).toEqual({ top: 1000, left: 1000 })
  })
})
