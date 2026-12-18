import { toasts } from '../../ui/toasts.svelte'
import { isMac, primaryModifier } from '../platform'
import { commands, type CommandRegistry } from './commands'

/**
 * A key press as a chord of the catalog (`Ctrl+Alt+Shift+Key`). On macOS ⌘
 * is the catalog's `Ctrl`, so every shortcut works with ⌘ without entries of
 * its own; the physical Control key becomes `Control` (after `Ctrl`), which
 * no Windows chord uses, so ⌃S doesn't save. Elsewhere ⌘'s counterpart, the
 * Windows key, is ignored as before.
 */
export function chordFromEvent(e: KeyboardEvent): string {
  let key = e.key
  // ⌥ types another character on a Mac (⌘⌥S gives "ß"): a letter shortcut
  // with ⌥ goes by the key pressed. Not elsewhere: there AltGr (Ctrl+Alt)
  // types characters such as @ that are not shortcuts.
  if (isMac && e.altKey && /^Key[A-Z]$/.test(e.code)) key = e.code.slice(3)
  else if (key === ' ') key = 'Space'
  else if (key === '+') key = 'Plus'
  else if (key.length === 1) key = key.toUpperCase()

  const parts: string[] = []
  if (primaryModifier(e)) parts.push('Ctrl')
  if (isMac && e.ctrlKey) parts.push('Control')
  if (e.altKey) parts.push('Alt')
  if (e.shiftKey) parts.push('Shift')
  parts.push(key)
  return parts.join('+')
}

function isEditableTarget(t: EventTarget | null): boolean {
  if (!(t instanceof HTMLElement)) return false
  const tag = t.tagName
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || t.isContentEditable
}

/** Input types without text of their own: a checkbox or slider has nothing to undo. */
const NON_TEXT_INPUTS = new Set(['checkbox', 'radio', 'range', 'color', 'button', 'submit', 'reset', 'file', 'image'])

/** Whether `t` is a field text is typed into, which has an undo history of its own. */
function isTextField(t: EventTarget | null): boolean {
  if (!(t instanceof HTMLElement)) return false
  if (t.tagName === 'INPUT') return !NON_TEXT_INPUTS.has((t as HTMLInputElement).type)
  return t.tagName === 'TEXTAREA' || t.isContentEditable
}

/** Default handler for a command that threw: log it and tell the user. */
function reportCommandError(id: string, e: unknown): void {
  console.error(`Command ${id} failed`, e)
  toasts.show('Something went wrong', 'error')
}

/** Bare keys typed while focus is inside a popup (flyout, modal, menu) belong to it. */
const POPUP_SELECTOR = '[role="dialog"], [role="menu"]'

/** The clipboard chords, which an editable field keeps for its own text. */
const CLIPBOARD_KEYS = new Set(['Ctrl+C', 'Ctrl+X', 'Ctrl+V'])

/**
 * The undo and redo chords (⌘ on macOS), which a text field keeps for its own
 * typing. By key, not by command: the field's undo is always on these, also
 * when the document's undo was given other keys.
 */
const UNDO_KEYS = new Set(['Ctrl+Z', 'Ctrl+Y', 'Ctrl+Shift+Z'])

function isInsidePopup(t: EventTarget | null): boolean {
  return t instanceof Element && t.closest(POPUP_SELECTOR) !== null
}

export class KeybindingRegistry {
  /** Several commands may share a chord: they are tried in registration order, the first enabled one runs. */
  private bindings = new Map<string, string[]>()
  /**
   * Commands whose keys are read at each key press (bindShortcut: the user may
   * change them), in registration order. They are tried before `bindings`.
   */
  private live: { id: string; chords: () => readonly string[] }[] = []

  constructor(
    private cmds: CommandRegistry,
    private onError: (id: string, e: unknown) => void = reportCommandError,
  ) {}

  bind(chord: string, commandId: string): () => void {
    const ids = this.bindings.get(chord) ?? []
    if (!ids.includes(commandId)) ids.push(commandId)
    this.bindings.set(chord, ids)
    return () => {
      const cur = this.bindings.get(chord)
      if (!cur) return
      const rest = cur.filter((id) => id !== commandId)
      if (rest.length > 0) this.bindings.set(chord, rest)
      else this.bindings.delete(chord)
    }
  }

  /**
   * Binds `commandId` to whatever `chords` returns at the time of each key
   * press, so changed keys apply at once and the command keeps its place
   * among those sharing a key. Returns the disposer.
   */
  bindLive(commandId: string, chords: () => readonly string[]): () => void {
    const entry = { id: commandId, chords }
    this.live.push(entry)
    return () => {
      this.live = this.live.filter((e) => e !== entry)
    }
  }

  /** The chords bound to `commandId`, live ones first. */
  chordsOf(commandId: string): string[] {
    const live = this.live.filter((e) => e.id === commandId).flatMap((e) => e.chords())
    const fixed = [...this.bindings].filter(([, ids]) => ids.includes(commandId)).map(([chord]) => chord)
    return [...new Set([...live, ...fixed])]
  }

  /** The commands bound to `chord`, in the order they are tried. */
  private commandsFor(chord: string): string[] {
    const live = this.live.filter((e) => e.chords().includes(chord)).map((e) => e.id)
    return [...live, ...(this.bindings.get(chord) ?? [])]
  }

  /** Runs the command bound to the key press, if any; true when one ran. */
  handle(e: KeyboardEvent): boolean {
    return this.dispatch(e) !== null
  }

  /** As `handle`, telling which command ran (null: none, the key is not a shortcut here). */
  dispatch(e: KeyboardEvent): string | null {
    const bare = !primaryModifier(e) && !e.altKey && !(isMac && e.ctrlKey)
    // Bare keys (no Ctrl/⌘/Alt) are typing in an editable field or acting inside a
    // popup (a focused swatch must not delete the selection); F-keys and Escape still pass.
    if (bare && e.key !== 'Escape' && !/^F\d+$/.test(e.key) && (isEditableTarget(e.target) || isInsidePopup(e.target))) {
      return null
    }
    // An arrow, Home or End key a focused widget already used (a segmented
    // control, a resize handle, a list) is not also a shortcut (it would nudge
    // the selection or jump to another page too).
    if (e.defaultPrevented && (e.key.startsWith('Arrow') || e.key === 'Home' || e.key === 'End')) return null
    // Copy, cut and paste in an editable field act on its text, not the document.
    const chord = chordFromEvent(e)
    if (CLIPBOARD_KEYS.has(chord) && isEditableTarget(e.target)) return null
    // Undo and redo in a text field act on what was typed there, not the document.
    if (UNDO_KEYS.has(chord) && isTextField(e.target)) return null
    const id = this.commandsFor(chord).find((c) => this.cmds.canExecute(c))
    if (id === undefined) return null
    // Fire and forget: the caller needs a synchronous answer for preventDefault.
    this.cmds.execute(id).catch((err) => this.onError(id, err))
    return id
  }
}

export const keybindings = new KeybindingRegistry(commands)
