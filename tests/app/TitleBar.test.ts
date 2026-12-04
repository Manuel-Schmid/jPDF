// @vitest-environment jsdom
import { fireEvent, render } from '@testing-library/svelte'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({
  mac: false,
  win: { toggleMaximize: vi.fn(async () => {}), minimize: vi.fn(async () => {}), close: vi.fn(async () => {}) },
}))
vi.mock('@tauri-apps/api/window', () => ({ getCurrentWindow: () => h.win }))
vi.mock('../../src/core/platform', () => ({
  get isMac() {
    return h.mac
  },
}))

import TitleBar from '../../src/app/TitleBar.svelte'

describe('TitleBar', () => {
  beforeEach(() => h.win.toggleMaximize.mockClear())

  it('Windows: draws its own window buttons; double-click on the free space maximizes', async () => {
    h.mac = false
    const { getByLabelText, container } = render(TitleBar)
    expect(getByLabelText('Close')).toBeTruthy()
    expect(container.querySelector('.traffic-lights')).toBeNull()
    await fireEvent.dblClick(container.querySelector('.drag')!)
    expect(h.win.toggleMaximize).toHaveBeenCalledOnce()
  })

  it('macOS: leaves the native traffic lights a draggable space and draws no buttons of its own', async () => {
    h.mac = true
    const { queryByLabelText, container } = render(TitleBar)
    expect(queryByLabelText('Close')).toBeNull()
    expect(queryByLabelText('Minimize')).toBeNull()
    const lights = container.querySelector('.traffic-lights')!
    expect(lights.hasAttribute('data-tauri-drag-region')).toBe(true)
    // Tauri's drag region already zooms on double-click on macOS; a second
    // toggle here would undo it.
    await fireEvent.dblClick(container.querySelector('.drag')!)
    expect(h.win.toggleMaximize).not.toHaveBeenCalled()
  })
})
