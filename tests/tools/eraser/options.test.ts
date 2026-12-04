// @vitest-environment jsdom
import { fireEvent, render } from '@testing-library/svelte'
import { describe, expect, it, vi } from 'vitest'
import Options from '../../../src/tools/eraser/Options.svelte'

describe('eraser options', () => {
  it('sets the diameter of the partial eraser', async () => {
    const update = vi.fn()
    const r = render(Options, { props: { settings: { mode: 'partial', diameter: 12 }, update } })
    await fireEvent.input(r.getByRole('slider', { name: 'Diameter' }), { target: { value: '20' } })
    expect(update).toHaveBeenCalledWith({ diameter: 20 })
  })

  it('shows the default diameter for settings saved without one', () => {
    const r = render(Options, { props: { settings: { mode: 'partial' } as never, update: vi.fn() } })
    expect((r.getByRole('slider', { name: 'Diameter' }) as HTMLInputElement).value).toBe('12')
  })

  it('has no diameter for whole strokes', () => {
    const r = render(Options, { props: { settings: { mode: 'stroke', diameter: 12 }, update: vi.fn() } })
    expect(r.queryByRole('slider')).toBeNull()
  })
})
