import type { KeybindingRegistry } from '../core/registry/keybindings'
import type { ToolHandler } from '../core/registry/tools'

export interface AppKeys {
  /** The active tool's handler. */
  tool: () => ToolHandler | null
  keybindings: KeybindingRegistry
  /** Switches to the select tool. */
  toSelect: () => void
}

const EDITABLE = 'input, textarea, select, [contenteditable]:not([contenteditable="false"])'

/**
 * A key press that reached the window: the active tool first (Enter finishes
 * a polyline, Escape drops it or cancels a move), then the shortcuts; the
 * press is consumed (preventDefault) when either used it.
 *
 * Escape then ends in the select tool, after the tool and the Escape commands
 * had their turn (a polyline is dropped, the selection cleared). Not when it
 * left fullscreen: that key was for the window, and whoever presents with the
 * laser pointer keeps it. Popups and the text editor consume their Escape
 * before it gets here (as do the builder's and the status bar's boxes); the
 * editor hands over itself (TextEdit.escape).
 */
export function handleAppKey(e: KeyboardEvent, { tool, keybindings, toSelect }: AppKeys): void {
  const t = e.target
  const editable = t instanceof HTMLElement && t.closest(EDITABLE) !== null
  let ran: string | null = null
  if (!editable && !e.defaultPrevented && tool()?.onKeyDown?.(e)) e.preventDefault()
  else {
    ran = keybindings.dispatch(e)
    if (ran !== null) e.preventDefault()
  }
  if (e.key === 'Escape' && ran !== 'view.exitFullscreen') toSelect()
}
