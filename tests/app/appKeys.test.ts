// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest'
import { handleAppKey } from '../../src/app/appKeys'
import { CommandRegistry } from '../../src/core/registry/commands'
import { KeybindingRegistry } from '../../src/core/registry/keybindings'
import type { ToolHandler } from '../../src/core/registry/tools'

function ev(init: KeyboardEventInit, target?: EventTarget): KeyboardEvent {
  const e = new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init })
  if (target) Object.defineProperty(e, 'target', { value: target })
  return e
}

/** Escape as in the app: deselect (with a selection) before leaving fullscreen (while fullscreen). */
function setup(tool: ToolHandler | null = null) {
  const cmds = new CommandRegistry()
  const state = { selected: false, fullscreen: false }
  const deselect = vi.fn()
  const exit = vi.fn()
  const save = vi.fn()
  cmds.register({ id: 'edit.deselect', title: 'Deselect', enabled: () => state.selected, run: deselect })
  cmds.register({ id: 'view.exitFullscreen', title: 'Exit fullscreen', enabled: () => state.fullscreen, run: exit })
  cmds.register({ id: 'file.save', title: 'Save', run: save })
  const keybindings = new KeybindingRegistry(cmds)
  keybindings.bind('Escape', 'edit.deselect')
  keybindings.bind('Escape', 'view.exitFullscreen')
  keybindings.bind('Ctrl+S', 'file.save')
  const toSelect = vi.fn()
  const press = (e: KeyboardEvent) => handleAppKey(e, { tool: () => tool, keybindings, toSelect })
  return { state, deselect, exit, save, toSelect, press }
}

describe('handleAppKey', () => {
  it('Escape with nothing to do switches to the select tool', () => {
    const t = setup()
    const e = ev({ key: 'Escape' })
    t.press(e)
    expect(t.toSelect).toHaveBeenCalledOnce()
    expect(e.defaultPrevented).toBe(false)
  })

  it('Escape deselects and switches to the select tool', () => {
    const t = setup()
    t.state.selected = true
    t.press(ev({ key: 'Escape' }))
    expect(t.deselect).toHaveBeenCalledOnce()
    expect(t.toSelect).toHaveBeenCalledOnce()
  })

  it('Escape that leaves fullscreen keeps the active tool', () => {
    const t = setup()
    t.state.fullscreen = true
    const e = ev({ key: 'Escape' })
    t.press(e)
    expect(t.exit).toHaveBeenCalledOnce()
    expect(t.toSelect).not.toHaveBeenCalled()
    expect(e.defaultPrevented).toBe(true)
  })

  it('in fullscreen with a selection, Escape deselects first, as outside fullscreen', () => {
    const t = setup()
    t.state.fullscreen = true
    t.state.selected = true
    t.press(ev({ key: 'Escape' }))
    expect(t.deselect).toHaveBeenCalledOnce()
    expect(t.exit).not.toHaveBeenCalled()
    expect(t.toSelect).toHaveBeenCalledOnce()
  })

  it('the active tool gets the key first; one it used runs no shortcut', () => {
    const onKeyDown = vi.fn(() => true)
    const t = setup({ onKeyDown })
    t.state.selected = true
    const e = ev({ key: 'Escape' })
    t.press(e)
    expect(onKeyDown).toHaveBeenCalledWith(e)
    expect(t.deselect).not.toHaveBeenCalled()
    expect(e.defaultPrevented).toBe(true)
    // Escape still ends in the select tool (a dropped polyline).
    expect(t.toSelect).toHaveBeenCalledOnce()
  })

  it('a key the tool does not use runs its shortcut', () => {
    const t = setup({ onKeyDown: () => false })
    t.press(ev({ ctrlKey: true, key: 's' }))
    expect(t.save).toHaveBeenCalledOnce()
    expect(t.toSelect).not.toHaveBeenCalled()
  })

  it('keys in an editable field are not offered to the tool', () => {
    const onKeyDown = vi.fn(() => true)
    const t = setup({ onKeyDown })
    const input = document.createElement('input')
    document.body.append(input)
    t.press(ev({ ctrlKey: true, key: 's' }, input))
    expect(onKeyDown).not.toHaveBeenCalled()
    expect(t.save).toHaveBeenCalledOnce()
    input.remove()
  })
})
