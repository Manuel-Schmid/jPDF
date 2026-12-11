import { commands as defaultCommands, type CommandRegistry } from '../registry/commands'
import { keybindings as defaultKeybindings, type KeybindingRegistry } from '../registry/keybindings'
import { bindShortcut } from '../registry/shortcuts'
import type { ChangeTarget } from './history.svelte'
import { revealChange } from './revealChange'
import type { DocumentSession } from './session.svelte'

/** Scrolls `s` to what an undo or redo changed (see revealChange); `current`: `s` is still the active one. */
export type RevealChange = (s: DocumentSession, targets: ChangeTarget[], current: () => boolean) => void

/**
 * Registers edit.undo / edit.redo and page.bookmark (an undoable edit too)
 * for the active session. Undo and redo scroll to the change when it is off
 * screen (`reveal`).
 */
export function registerEditCommands(
  active: () => DocumentSession | null,
  commands: CommandRegistry = defaultCommands,
  keybindings: KeybindingRegistry = defaultKeybindings,
  reveal: RevealChange = (s, targets, current) => void revealChange(s, targets, current),
): () => void {
  const step = (s: DocumentSession, phase: 'undo' | 'redo') => {
    const cmd = phase === 'undo' ? s.history.nextUndo : s.history.nextRedo
    if (!cmd || !(phase === 'undo' ? s.history.undo() : s.history.redo())) return
    reveal(s, cmd.targets?.(phase) ?? [], () => active() === s)
  }
  const defs = [
    {
      id: 'edit.undo',
      title: 'Undo',
      can: (s: DocumentSession) => s.history.canUndo,
      run: (s: DocumentSession) => step(s, 'undo'),
    },
    {
      id: 'edit.redo',
      title: 'Redo',
      can: (s: DocumentSession) => s.history.canRedo,
      run: (s: DocumentSession) => step(s, 'redo'),
    },
    {
      id: 'page.bookmark',
      title: 'Bookmark page',
      can: (s: DocumentSession) => s.pages.length > 0,
      run: (s: DocumentSession) => s.toggleBookmarks([s.currentPage - 1]),
    },
  ]
  const disposers = defs.flatMap((d) => [
    commands.register({
      id: d.id,
      title: d.title,
      run: () => {
        const s = active()
        if (s) d.run(s)
      },
      enabled: () => {
        const s = active()
        return s !== null && d.can(s)
      },
    }),
    bindShortcut(keybindings, d.id),
  ])
  return () => disposers.forEach((d) => d())
}
