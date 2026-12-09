import { readView, type DocumentView } from './viewMemory'

/** One saved tab: its file and the view it was left at (null: never shown, nothing to restore). */
export interface SavedTab {
  path: string
  view: DocumentView | null
}

/**
 * The tabs open when JuliePDF last quit, saved under `openTabs` in
 * settings.json so the next start can reopen them (Settings → Files →
 * Restore tabs on start, and always after an update).
 */
export interface OpenTabs {
  /** The files in tab order, each with the view it was left at. */
  tabs: SavedTab[]
  /** Index into `tabs` of the active tab. */
  active: number
  /**
   * Set when the app quit to install this version: the next start reopens
   * the tabs whatever the setting says, if it runs that version (an update
   * that failed or was cancelled leaves the old version, which ignores it).
   */
  afterUpdate?: string
}

function readTab(v: unknown): SavedTab | null {
  if (typeof v !== 'object' || v === null) return null
  const o = v as Record<string, unknown>
  if (typeof o.path !== 'string' || o.path === '') return null
  const view = typeof o.view === 'object' && o.view !== null ? readView({ ...o.view, path: o.path }) : null
  return { path: o.path, view: view && { page: view.page, offset: view.offset, scale: view.scale } }
}

/** A stored `openTabs` value, or null when absent, malformed or empty. */
export function readOpenTabs(v: unknown): OpenTabs | null {
  if (typeof v !== 'object' || v === null) return null
  const o = v as Record<string, unknown>
  if (!Array.isArray(o.tabs)) return null
  const tabs = o.tabs.map(readTab).filter((t): t is SavedTab => t !== null)
  if (tabs.length === 0) return null
  const active = Number.isInteger(o.active) && (o.active as number) >= 0 && (o.active as number) < tabs.length ? (o.active as number) : 0
  const out: OpenTabs = { tabs, active }
  if (typeof o.afterUpdate === 'string' && o.afterUpdate !== '') out.afterUpdate = o.afterUpdate
  return out
}

/**
 * Whether a start running `version` reopens `saved`: always right after an
 * update to that version, otherwise only when the setting is on.
 */
export function shouldRestore(saved: OpenTabs | null, restoreOnStart: boolean, version: string): boolean {
  if (!saved) return false
  return saved.afterUpdate === version || restoreOnStart
}

/** What a quit needs to know of an open tab. */
export interface TabToSave {
  id: string
  path: string
  currentView(): DocumentView | null
  /** The view a tab not shown yet will open at. */
  initialView: DocumentView | null
  /** A new PDF never saved: it has no file to reopen, so it is left out. */
  untitled?: boolean
}

/**
 * What a quit stores for the next start: the open tabs when they are to be
 * reopened (the setting is on, or the app quits to install `updatingTo`),
 * else null. `existing` is what is stored now: a pending reopen after an
 * update is kept by a later plain quit (in case the window is closed once
 * more on the way into the new version); the next start takes it either way.
 */
export function tabsToSave(
  tabs: readonly TabToSave[],
  activeId: string | null,
  restoreOnStart: boolean,
  updatingTo: string | undefined,
  existing: OpenTabs | null,
): OpenTabs | null {
  if (!updatingTo && existing?.afterUpdate) return existing
  if (!updatingTo && !restoreOnStart) return null
  const kept = tabs.filter((t) => !t.untitled)
  if (kept.length === 0) return null
  // An untitled active tab: the nearest kept tab before it (else after it) is active.
  const at = tabs.findIndex((t) => t.id === activeId)
  const before = tabs.slice(0, at + 1).filter((t) => !t.untitled).length
  const out: OpenTabs = {
    tabs: kept.map((t) => ({ path: t.path, view: t.currentView() ?? t.initialView })),
    active: Math.max(0, before - 1),
  }
  if (updatingTo) out.afterUpdate = updatingTo
  return out
}

/** A tab being reopened: where it sits in the saved order. */
interface Placed {
  path: string
  /** Index in the saved tab order. */
  order: number
}

/**
 * Where a reopened tab goes in the tab strip `paths` (the open tabs, which
 * may include files opened meanwhile, e.g. from the command line): right
 * after the last already reopened tab that came before it, else right
 * before the first one that came after it, else at the end. So the
 * reopened tabs keep their order and other tabs stay after them.
 */
export function insertIndex(paths: readonly string[], placed: readonly Placed[], order: number): number {
  const at = (p: Placed) => paths.findIndex((x) => x.toLowerCase() === p.path.toLowerCase())
  let after = -1
  let before = -1
  for (const p of placed) {
    const i = at(p)
    if (i < 0) continue
    if (p.order < order) after = Math.max(after, i)
    else if (p.order > order && (before < 0 || i < before)) before = i
  }
  if (after >= 0) return after + 1
  if (before >= 0) return before
  return paths.length
}

export interface RestoreDeps {
  /**
   * Opens a saved tab at index `at` of the strip (null: at the end), making
   * it active when `activate`; resolves to false when the file was already
   * open (it is left where it is). Rejects when it cannot be opened.
   */
  open(tab: SavedTab, at: number | null, activate: boolean): Promise<boolean>
  /** The paths of the open tabs, in strip order. */
  paths(): readonly string[]
  /** Reports the files that could not be reopened (one message for all). */
  failed(paths: string[]): void
}

/**
 * Reopens the saved tabs: the active one first (so it shows as soon as it
 * can), then the others in the background, one at a time, each put back in
 * its place without taking the focus. `firstShown` resolves once the active
 * one is open (or failed), before the rest load.
 */
export function restoreTabs(saved: OpenTabs, deps: RestoreDeps): { firstShown: Promise<void>; done: Promise<void> } {
  const failed: string[] = []
  const placed: Placed[] = []
  const openOne = async (order: number, activate: boolean) => {
    const tab = saved.tabs[order]
    try {
      const at = placed.length === 0 ? null : insertIndex(deps.paths(), placed, order)
      if (await deps.open(tab, at, activate)) placed.push({ path: tab.path, order })
    } catch (e) {
      console.error(`Could not reopen ${tab.path}`, e)
      failed.push(tab.path)
    }
  }
  const firstShown = openOne(saved.active, true)
  const done = firstShown.then(async () => {
    for (let i = 0; i < saved.tabs.length; i++) if (i !== saved.active) await openOne(i, false)
    if (failed.length > 0) deps.failed(failed)
  })
  return { firstShown, done }
}
