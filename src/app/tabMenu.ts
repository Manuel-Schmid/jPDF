import type { MenuItem } from '../ui/ContextMenu.svelte'
import type { DocumentSession } from '../core/session/session.svelte'
import type { CloseScope, TabsStore } from './tabs.svelte'

/** What the tab menu needs besides the tabs: saving, printing, showing a file in its folder. */
export interface TabMenuReveal {
  /** The file manager's name, for the label: "Explorer" or "Finder". */
  folder: string
  reveal(path: string): void
  /** Saves the tab's document; without it there is no Save entry. */
  save?(session: DocumentSession): void
  /** Saves the tab's document under a new name; without it there is no Save as entry. */
  saveAs?(session: DocumentSession): void
  /** Saves every tab with unsaved changes; without it there is no Save all entry. */
  saveAll?(): void
  /** Prints the tab's document; without it there is no Print entry. */
  print?(session: DocumentSession): void
}

/**
 * The right-click menu of tab `id`: close it, the others, the ones to its
 * left / right or all, then save, save as, save all, print and reveal its file.
 * A close entry that would close nothing, and Save (Save all) with nothing to
 * save, are disabled. Unsaved tabs are prompted for by the store's close
 * guards, once for a batch; Cancel keeps every tab (TabsStore.closeMany).
 */
export function tabMenuItems(tabs: TabsStore, id: string, reveal: TabMenuReveal): MenuItem[] {
  const session = tabs.sessions.find((s) => s.id === id)
  const closing = (label: string, which: CloseScope): MenuItem => {
    const ids = tabs.closeTargets(id, which)
    return { label, disabled: ids.length === 0, run: () => void tabs.closeMany(ids) }
  }
  /** An entry acting on this tab's document, or none when `act` isn't given. */
  const onFile = (
    label: string,
    act: ((s: DocumentSession) => void) | undefined,
    disabled = !session,
  ): MenuItem[] =>
    act
      ? [
          {
            label,
            disabled,
            run: () => {
              if (session) act(session)
            },
          },
        ]
      : []
  const files: MenuItem[] = [
    ...onFile('Save', reveal.save, !session || (!session.hasChanges && !session.untitled)),
    ...onFile('Save as…', reveal.saveAs),
    ...(reveal.saveAll
      ? [
          {
            label: 'Save all',
            disabled: !tabs.sessions.some((s) => s.hasChanges),
            run: () => reveal.saveAll?.(),
          },
        ]
      : []),
    ...onFile('Print…', reveal.print),
    ...onFile(`Reveal in ${reveal.folder}`, (s) => reveal.reveal(s.path), !session || session.untitled),
  ]
  files[0].separatorBefore = true
  return [
    { label: 'Close', disabled: !session, run: () => void tabs.close(id) },
    closing('Close others', 'others'),
    closing('Close tabs to the left', 'left'),
    closing('Close tabs to the right', 'right'),
    closing('Close all', 'all'),
    ...files,
  ]
}
