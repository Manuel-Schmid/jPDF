import type { PagePointerEvent } from '../../core/registry/tools'
import type { Annotation } from '../../core/session/model'
import { primaryModifier } from '../../core/platform'

/**
 * What a modifier click does to the selection, as in file managers and
 * design apps: Ctrl (⌘ on macOS) or Alt adds the annotation or takes it out
 * again, Shift only adds. Null without a modifier. (A Ctrl-click on macOS is
 * a right-click and never gets here, see isPrimaryPress.)
 */
export function selectionModifier(e: PagePointerEvent): 'toggle' | 'add' | null {
  const n = e.native
  if (primaryModifier(n) || n.altKey) return 'toggle'
  return n.shiftKey ? 'add' : null
}

/**
 * The selection after a modifier click (see selectionModifier) on annotation
 * `a`. The selection lies on one page: one elsewhere is replaced.
 */
export function modifiedSelection(ids: readonly string[], a: Annotation, how: 'toggle' | 'add', pageOf: (id: string) => number | undefined): string[] {
  const kept = ids.filter((id) => pageOf(id) === a.page)
  if (!kept.includes(a.id)) return [...kept, a.id]
  return how === 'toggle' ? kept.filter((id) => id !== a.id) : kept
}
