import { describe, expect, it } from 'vitest'
import { changesSince } from '../../src/app/releaseChanges'

const HISTORY = [
  { version: '1.4.10', changes: ['Tabs', 'Print'] },
  { version: '1.4.9', changes: ['Lasso'] },
  { version: '1.4.8', changes: ['Pinch zoom'] },
]

describe('changesSince', () => {
  it('lists every version after the installed one, up to the new one', () => {
    expect(changesSince('1.4.8', '1.4.10', HISTORY, '• Tabs')).toEqual(HISTORY.slice(0, 2))
    expect(changesSince('1.4.7', '1.4.9', HISTORY, '• Lasso')).toEqual(HISTORY.slice(1))
  })

  it('falls back to the notes of the new version without a usable history', () => {
    const notes = [{ version: '1.4.10', changes: ['Tabs', 'Print'] }]
    for (const history of [undefined, null, 'x', [], [null, { version: 3 }, { version: '1.4.10', changes: 'Tabs' }]])
      expect(changesSince('1.4.8', '1.4.10', history, '• Tabs\n• Print\n')).toEqual(notes)
  })

  it('is empty when there are no notes either', () => {
    expect(changesSince('1.4.8', '1.4.10', undefined, undefined)).toEqual([])
    expect(changesSince('1.4.8', '1.4.10', undefined, '  \n')).toEqual([])
  })
})
