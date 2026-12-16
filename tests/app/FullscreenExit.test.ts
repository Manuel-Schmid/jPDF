// @vitest-environment jsdom
import { fireEvent, render } from '@testing-library/svelte'
import { afterEach, describe, expect, it, vi } from 'vitest'
import FullscreenExit from '../../src/app/FullscreenExit.svelte'
import { commands } from '../../src/core/registry/commands'

const disposers: (() => void)[] = []
afterEach(() => {
  disposers.splice(0).forEach((d) => d())
  vi.useRealTimers()
})

function mount() {
  const r = render(FullscreenExit)
  return {
    edge: r.container.querySelector<HTMLElement>('.edge')!,
    zone: r.container.querySelector<HTMLElement>('.zone')!,
    button: r.getByRole('button', { name: 'Leave fullscreen' }),
  }
}

describe('FullscreenExit', () => {
  it('leaves fullscreen with the Leave fullscreen command, its shortcut in the tooltip', async () => {
    const run = vi.fn()
    disposers.push(commands.register({ id: 'view.exitFullscreen', title: 'Exit fullscreen', run }))
    const { button } = mount()
    expect(button.title).toBe('Leave fullscreen (Esc)')
    await fireEvent.click(button)
    expect(run).toHaveBeenCalledOnce()
  })

  it('goes beside a toolbar at the right edge', async () => {
    const r = render(FullscreenExit, { props: { besideToolbar: true } })
    const zone = r.container.querySelector('.zone')!
    expect(zone.classList.contains('beside')).toBe(true)
    await r.rerender({ besideToolbar: false })
    expect(zone.classList.contains('beside')).toBe(false)
  })

  it('a pen or finger tap on the top edge shows the button for a moment; the mouse uses hover', async () => {
    vi.useFakeTimers()
    const { edge, zone } = mount()
    await fireEvent.pointerDown(edge, { pointerType: 'mouse' })
    expect(zone.classList.contains('tapped')).toBe(false)
    await fireEvent.pointerDown(edge, { pointerType: 'touch' })
    expect(zone.classList.contains('tapped')).toBe(true)
    await vi.advanceTimersByTimeAsync(2000)
    // Another tap starts the time again.
    await fireEvent.pointerDown(edge, { pointerType: 'pen' })
    await vi.advanceTimersByTimeAsync(2000)
    expect(zone.classList.contains('tapped')).toBe(true)
    await vi.advanceTimersByTimeAsync(1000)
    expect(zone.classList.contains('tapped')).toBe(false)
  })
})
