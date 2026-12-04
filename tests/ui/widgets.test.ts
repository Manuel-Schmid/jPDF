// @vitest-environment jsdom
import { fireEvent, render } from '@testing-library/svelte'
import { describe, expect, it, vi } from 'vitest'
import Segmented from '../../src/ui/Segmented.svelte'
import Slider from '../../src/ui/Slider.svelte'

describe('Slider', () => {
  /** A pen-width slider (0.5–20 pt in 0.5 steps, typed values to one decimal). */
  function width(value = 3) {
    const onchange = vi.fn()
    const oncommit = vi.fn()
    const r = render(Slider, {
      props: { label: 'Width', min: 0.5, max: 20, step: 0.5, precision: 1, unit: 'pt', value, onchange, oncommit },
    })
    const field = r.getByRole('textbox', { name: 'Width' }) as HTMLInputElement
    return { ...r, field, onchange, oncommit }
  }

  it('shows the value with its unit and emits numbers while dragging', async () => {
    const onchange = vi.fn()
    const { getByRole, getByText } = render(Slider, {
      props: { label: 'Opacity', min: 10, max: 100, step: 5, unit: '%', value: 40, onchange },
    })
    expect((getByRole('textbox', { name: 'Opacity' }) as HTMLInputElement).value).toBe('40')
    expect(getByText('%')).toBeTruthy()
    const slider = getByRole('slider', { name: 'Opacity' })
    expect(slider.getAttribute('aria-valuetext')).toBe('40%')
    await fireEvent.input(slider, { target: { value: '75' } })
    expect(onchange).toHaveBeenCalledWith(75)
  })

  it('a typed value is applied on Enter, off the step grid, as one commit', async () => {
    const { field, onchange, oncommit } = width()
    await fireEvent.focus(field)
    await fireEvent.input(field, { target: { value: '2,3' } })
    // Nothing applied while typing.
    expect(onchange).not.toHaveBeenCalled()
    await fireEvent.keyDown(field, { key: 'Enter' })
    expect(onchange).toHaveBeenCalledWith(2.3)
    expect(oncommit).toHaveBeenCalledTimes(1)
    expect(oncommit).toHaveBeenCalledWith(2.3)
  })

  it('a typed value is applied on blur, clamped to the range', async () => {
    const { field, oncommit } = width()
    await fireEvent.focus(field)
    await fireEvent.input(field, { target: { value: '50' } })
    await fireEvent.blur(field)
    expect(oncommit).toHaveBeenCalledWith(20)
  })

  it('Escape cancels: nothing applied, the current value shown again, the key kept', async () => {
    const { field, onchange, oncommit } = width()
    const outside = vi.fn()
    window.addEventListener('keydown', outside)
    await fireEvent.focus(field)
    await fireEvent.input(field, { target: { value: '9' } })
    await fireEvent.keyDown(field, { key: 'Escape' })
    await fireEvent.blur(field)
    window.removeEventListener('keydown', outside)
    expect(onchange).not.toHaveBeenCalled()
    expect(oncommit).not.toHaveBeenCalled()
    expect(field.value).toBe('3')
    // The options flyout stays open.
    expect(outside).not.toHaveBeenCalled()
  })

  it('invalid or unchanged input is discarded', async () => {
    const { field, oncommit } = width()
    await fireEvent.focus(field)
    await fireEvent.input(field, { target: { value: 'abc' } })
    await fireEvent.blur(field)
    expect(field.value).toBe('3')
    await fireEvent.focus(field)
    await fireEvent.input(field, { target: { value: '3.0' } })
    await fireEvent.blur(field)
    expect(oncommit).not.toHaveBeenCalled()
  })

  it('arrow keys step the typed value by the step, within the range', async () => {
    const { field, oncommit } = width(19.8)
    await fireEvent.focus(field)
    await fireEvent.keyDown(field, { key: 'ArrowDown' })
    expect(oncommit).toHaveBeenLastCalledWith(19.3)
    await fireEvent.keyDown(field, { key: 'ArrowUp' })
    await fireEvent.keyDown(field, { key: 'ArrowUp' })
    expect(oncommit).toHaveBeenLastCalledWith(20)
  })
})

describe('Segmented', () => {
  it('marks the current option and emits the chosen value', async () => {
    const onchange = vi.fn()
    const { getAllByRole } = render(Segmented, {
      props: { label: 'Mode', options: [{ value: 'text', label: 'Text' }, { value: 'free', label: 'Freehand' }], value: 'text', onchange },
    })
    const radios = getAllByRole('radio')
    expect(radios.map((r) => r.getAttribute('aria-checked'))).toEqual(['true', 'false'])
    await fireEvent.click(radios[1])
    expect(onchange).toHaveBeenCalledWith('free')
  })
})
