import { pathExists } from '../core/ipc/api'
import { confirmAction } from './ConfirmDialog.svelte'

/**
 * Asks before writing `path`, which got its extension from the app because
 * the name was typed without it: the save dialog only asked about replacing
 * the name as typed, never this one. True if no file is there or the user
 * chose Replace, false on Cancel. When the check itself fails, the file is
 * taken to exist (so the user is asked rather than a file lost).
 */
export async function confirmReplaceAdded(path: string): Promise<boolean> {
  if (!(await pathExists(path).catch(() => true))) return true
  const name = path.split(/[\\/]/).pop()
  return confirmAction(`${name} already exists. Replace it?`, 'Replace')
}
