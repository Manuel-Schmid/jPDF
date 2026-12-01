import type { MenuItem } from '../ui/ContextMenu.svelte'
import type { CloseScope, TabsStore } from './tabs.svelte'

/** What the tab menu needs besides the tabs: showing a file in its folder. */
export interface TabMenuReveal {
  /** The file manager's name, for the label: "Explorer" or "Finder". */
  folder: string
  reveal(path: string): void
}

/**
 * The right-click menu of tab `id`: close it, the others, the ones to its
 * left / right or all, then reveal its file. A close entry that would close
 * nothing is disabled. Unsaved tabs are prompted for by the store's close
 * guard; a cancelled prompt stops the batch (TabsStore.closeMany).
 */
export function tabMenuItems(tabs: TabsStore, id: string, reveal: TabMenuReveal): MenuItem[] {
  const session = tabs.sessions.find((s) => s.id === id)
  const closing = (label: string, which: CloseScope): MenuItem => {
    const ids = tabs.closeTargets(id, which)
    return { label, disabled: ids.length === 0, run: () => void tabs.closeMany(ids) }
  }
  return [
    { label: 'Close', disabled: !session, run: () => void tabs.close(id) },
    closing('Close others', 'others'),
    closing('Close tabs to the left', 'left'),
    closing('Close tabs to the right', 'right'),
    closing('Close all', 'all'),
    {
      label: `Reveal in ${reveal.folder}`,
      disabled: !session,
      separatorBefore: true,
      run: () => {
        if (session) reveal.reveal(session.path)
      },
    },
  ]
}
