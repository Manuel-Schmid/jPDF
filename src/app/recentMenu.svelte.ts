import { commands as defaultCommands, type CommandRegistry } from '../core/registry/commands'
import { keybindings as defaultKeybindings, type KeybindingRegistry } from '../core/registry/keybindings'
import { bindShortcut } from '../core/registry/shortcuts'
import { fullscreen } from './fullscreen.svelte'

/** Whether the tab bar's recent files menu is open. */
export const recentMenu = $state({ open: false })

/** Registers the command that opens and closes the recent files menu. Returns the disposer. */
export function registerRecentFilesCommand(
  commands: CommandRegistry = defaultCommands,
  keybindings: KeybindingRegistry = defaultKeybindings,
): () => void {
  const disposers = [
    commands.register({
      id: 'file.openRecent',
      title: 'Recent files',
      run: () => {
        recentMenu.open = !recentMenu.open
      },
      // Fullscreen hides the tab bar, and a dialog would cover the menu.
      enabled: () => !fullscreen.active && !document.querySelector('[aria-modal="true"]'),
    }),
    bindShortcut(keybindings, 'file.openRecent'),
  ]
  return () => disposers.forEach((d) => d())
}
