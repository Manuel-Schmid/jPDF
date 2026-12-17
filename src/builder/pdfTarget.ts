import { save as saveDialog } from '@tauri-apps/plugin-dialog'
import { tabs } from '../app/tabs.svelte'
import { confirmReplaceAdded } from '../ui/confirmReplace'
import { toasts } from '../ui/toasts.svelte'

const PDF_FILTER = [{ name: 'PDF', extensions: ['pdf'] }]

/**
 * Asks where to write a new PDF (the save dialog, starting at `defaultPath`)
 * and checks the choice. A name typed without `.pdf` that already exists
 * with it asks to replace it (the dialog only asked about the name as
 * typed). Null when cancelled, also there, or refused with a toast: a file
 * open in a tab (writing it would pull the file out from under that tab).
 */
export async function pickNewPdf(defaultPath: string): Promise<string | null> {
  const picked = await saveDialog({ defaultPath, filters: PDF_FILTER })
  if (!picked) return null
  let target = picked
  if (!target.toLowerCase().endsWith('.pdf')) {
    target += '.pdf'
    if (!(await confirmReplaceAdded(target))) return null
  }
  // Or an untitled tab's temp file, which is deleted when that tab closes.
  const key = target.toLowerCase()
  if (tabs.findByPath(target) || tabs.sessions.some((s) => s.untitled && s.path.toLowerCase() === key)) {
    toasts.show('This file is open in a tab — close it first', 'error')
    return null
  }
  return target
}
