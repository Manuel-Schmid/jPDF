// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'

// The whole file runs as on a Mac: ⌘ is the catalog's Ctrl.
vi.mock('../../../src/core/platform', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../src/core/platform')>()),
  isMac: true,
  primaryModifier: (e: KeyboardEvent | MouseEvent) => e.metaKey,
}))

import { CommandRegistry } from '../../../src/core/registry/commands'
import { KeybindingRegistry, chordFromEvent } from '../../../src/core/registry/keybindings'
import {
  addChord,
  bindShortcut,
  chordLabel,
  chordsFor,
  chordsIn,
  contextLabel,
  keyCaps,
  resetShortcut,
  shortcutSections,
  useShortcutOverrides,
  withShortcut,
} from '../../../src/core/registry/shortcuts'

function ev(init: KeyboardEventInit, target?: EventTarget): KeyboardEvent {
  const e = new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init })
  if (target) Object.defineProperty(e, 'target', { value: target })
  return e
}

afterEach(() => useShortcutOverrides(() => ({})))

describe('chordFromEvent on macOS', () => {
  it('reads ⌘ as Ctrl', () => {
    expect(chordFromEvent(ev({ metaKey: true, key: 's' }))).toBe('Ctrl+S')
    expect(chordFromEvent(ev({ metaKey: true, shiftKey: true, altKey: true, key: 'z' }))).toBe('Ctrl+Alt+Shift+Z')
  })

  it('reads a letter typed with ⌥ by its key, not the character ⌥ makes', () => {
    expect(chordFromEvent(ev({ metaKey: true, altKey: true, key: 'ß', code: 'KeyS' }))).toBe('Ctrl+Alt+S')
    expect(chordFromEvent(ev({ altKey: true, key: 'Dead', code: 'KeyN' }))).toBe('Alt+N')
  })

  it('writes the physical Control key as Control, after Ctrl, so it matches no ⌘ shortcut', () => {
    expect(chordFromEvent(ev({ ctrlKey: true, key: 's' }))).toBe('Control+S')
    expect(chordFromEvent(ev({ ctrlKey: true, key: 'Tab' }))).toBe('Control+Tab')
    expect(chordFromEvent(ev({ metaKey: true, ctrlKey: true, key: 'f' }))).toBe('Ctrl+Control+F')
  })
})

describe('KeybindingRegistry on macOS', () => {
  function setup() {
    const cmds = new CommandRegistry()
    const run = vi.fn()
    cmds.register({ id: 'file.save', title: 'Save', run })
    const kb = new KeybindingRegistry(cmds)
    bindShortcut(kb, 'file.save')
    return { kb, run }
  }

  it('runs a catalog shortcut with ⌘, not with ⌃', () => {
    const { kb, run } = setup()
    expect(kb.handle(ev({ ctrlKey: true, key: 's' }))).toBe(false)
    expect(run).not.toHaveBeenCalled()
    expect(kb.handle(ev({ metaKey: true, key: 's' }))).toBe(true)
    expect(run).toHaveBeenCalledOnce()
  })

  it('treats ⌘ and ⌃ chords in a text field as shortcuts, not typing', () => {
    const { kb, run } = setup()
    const input = document.createElement('input')
    expect(kb.handle(ev({ metaKey: true, key: 's' }, input))).toBe(true)
    expect(run).toHaveBeenCalledOnce()
  })

  it('leaves ⌘C / ⌘X / ⌘V in a text field to the field', () => {
    const cmds = new CommandRegistry()
    const run = vi.fn()
    cmds.register({ id: 'edit.copy', title: 'Copy', run })
    const kb = new KeybindingRegistry(cmds)
    bindShortcut(kb, 'edit.copy')
    expect(kb.handle(ev({ metaKey: true, key: 'c' }, document.createElement('textarea')))).toBe(false)
    expect(kb.handle(ev({ metaKey: true, key: 'c' }))).toBe(true)
    expect(run).toHaveBeenCalledOnce()
  })

  it('binds the macOS defaults where macOS keeps the Windows key (⌃Tab, ⌃⌘F)', () => {
    const cmds = new CommandRegistry()
    const next = vi.fn()
    const full = vi.fn()
    cmds.register({ id: 'tab.next', title: 'Next tab', run: next })
    cmds.register({ id: 'view.fullscreen', title: 'Fullscreen', run: full })
    const kb = new KeybindingRegistry(cmds)
    bindShortcut(kb, 'tab.next')
    bindShortcut(kb, 'view.fullscreen')
    expect(kb.handle(ev({ metaKey: true, key: 'Tab' }))).toBe(false)
    expect(kb.handle(ev({ key: 'F11' }))).toBe(false)
    expect(kb.handle(ev({ ctrlKey: true, key: 'Tab' }))).toBe(true)
    expect(kb.handle(ev({ metaKey: true, ctrlKey: true, key: 'f' }))).toBe(true)
    expect(next).toHaveBeenCalledOnce()
    expect(full).toHaveBeenCalledOnce()
  })
})

describe('the catalog on macOS', () => {
  it('uses the macOS defaults where an entry has them', () => {
    expect(chordsFor('tab.next')).toEqual(['Control+Tab'])
    expect(chordsFor('view.fullscreen')).toEqual(['Ctrl+Control+F'])
    expect(chordsFor('edit.redo')).toEqual(['Ctrl+Shift+Z', 'Ctrl+Y'])
    expect(chordsFor('file.save')).toEqual(['Ctrl+S'])
  })

  it('customizes against the macOS defaults: reset returns to them, matching them stores nothing', () => {
    const changed = addChord({}, 'tab.next', 'Ctrl+Alt+ArrowRight', [])
    expect(changed).toEqual({ 'tab.next': ['Control+Tab', 'Ctrl+Alt+ArrowRight'] })
    expect(resetShortcut(changed, 'tab.next')).toEqual({})
    expect(chordsIn(resetShortcut(changed, 'tab.next'), 'tab.next')).toEqual(['Control+Tab'])
  })

  it('applies a recorded ⌃ key the user set', () => {
    const cmds = new CommandRegistry()
    const run = vi.fn()
    cmds.register({ id: 'file.save', title: 'Save', run })
    const kb = new KeybindingRegistry(cmds)
    bindShortcut(kb, 'file.save')
    useShortcutOverrides(() => ({ 'file.save': ['Control+S'] }))
    expect(kb.handle(ev({ metaKey: true, key: 's' }))).toBe(false)
    expect(kb.handle(ev({ ctrlKey: true, key: 's' }))).toBe(true)
    expect(run).toHaveBeenCalledOnce()
  })
})

describe('Mac key labels', () => {
  it('shows ⌘ ⌃ ⌥ ⇧ in the macOS order, without plus signs', () => {
    expect(keyCaps('Ctrl+Shift+S')).toEqual(['⇧', '⌘', 'S'])
    expect(chordLabel('Ctrl+Alt+Shift+Z')).toBe('⌥⇧⌘Z')
    expect(chordLabel('Ctrl+Control+F')).toBe('⌃⌘F')
    expect(chordLabel('Control+Shift+Tab')).toBe('⌃⇧Tab')
    expect(chordLabel('Ctrl+Plus')).toBe('⌘+')
    expect(chordLabel('Ctrl+,')).toBe('⌘,')
  })

  it('names the delete keys and arrows as a Mac keyboard does', () => {
    expect(chordLabel('Backspace')).toBe('⌫')
    expect(chordLabel('Delete')).toBe('⌦')
    expect(chordLabel('Shift+ArrowLeft')).toBe('⇧←')
    expect(chordLabel('F1')).toBe('F1')
  })

  it('quotes Mac keys in tooltips and Settings → Shortcuts', () => {
    expect(withShortcut('Save', 'file.save')).toBe('Save (⌘S)')
    expect(withShortcut('Redo', 'edit.redo')).toBe('Redo (⇧⌘Z / ⌘Y)')
    expect(contextLabel('{Ctrl+B}: no text box selected')).toBe('⌘B: no text box selected')
    const thumbs = shortcutSections([])
      .flatMap((s) => s.rows)
      .find((r) => r.id === 'view.thumbnails')
    expect(thumbs?.context).toBe('⌘B: no text box selected')
  })
})
