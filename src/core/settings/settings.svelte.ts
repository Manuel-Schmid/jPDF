import { loadSettings, saveSettings } from '../ipc/api'
import { toolRegistry, type ToolRegistry } from '../registry/tools'
import { defaultPreferences, readPreferences, type Preferences } from './preferences'
import type { RGB } from '../session/model'
import { TOOL_PRESETS, presetSettings, type ToolPreset } from './toolPresets'
import { findFileEntry, withMovedEntry } from './fileMemory'
import { readViews, withView, type RememberedView } from './viewMemory'
import { readOpenTabs, type OpenTabs } from './openTabs'
import { repairSettings } from './toolSettings'
import { readRecentFiles, withRecentFile, withoutRecentFile, type RecentFile } from './recentFiles'

/** The colour palettes in the preferences (Settings → Colours). */
export const PALETTE_KEYS = ['penPalette', 'markerPalette'] as const
export type PaletteKey = (typeof PALETTE_KEYS)[number]
/** Some or all of the palettes, as shared with a toolbar (toolbarCode.ts). */
export type Palettes = Partial<Record<PaletteKey, RGB[]>>

export interface ToolInstance {
  instanceId: string
  type: string
  settings: unknown
  /** Set once the user toggles the lock; absent: the tool's defaultLocked. */
  locked?: boolean
  /**
   * AI tools only: whether the user dragged it to where it is. Turning AI on
   * keeps such a place and puts the others below the main tools
   * (toolbar/aiTools.ts). Absent in toolbars saved before this was recorded.
   */
  moved?: boolean
}

/**
 * The shape of settings.json, by version:
 * 1: toolbar, author and hints.
 * 2: adds `preferences` (the settings dialog).
 * 3: the toolbar starts with Select, Lasso and Eraser (`withEditingToolsFirst`,
 *    applied once to older toolbars; the user may reorder them afterwards).
 *
 * Bump it (and add a step to `migrate`) only when the shape changes in a way
 * defaults cannot cover; a new preference is just an entry in `PREFERENCES`
 * (preferences.ts).
 */
export const SETTINGS_VERSION = 3

/** The author written into new annotations (`/T`) while the user has set none. */
export const DEFAULT_AUTHOR = 'JuliePDF'

export interface Settings {
  version: typeof SETTINGS_VERSION
  author: string
  toolbar: ToolInstance[]
  activeInstanceId: string | null
  hints: Record<string, boolean>
  preferences: Preferences
  /**
   * How the window was last left (saved on close, applied by the backend at
   * startup before the window is shown); null until the first close.
   */
  window: WindowState | null
  /**
   * Where recently closed files were left (page and zoom), most recent
   * first and bounded (viewMemory.ts); recorded on close only.
   */
  views: RememberedView[]
  /** Recently opened files for the start page, most recent first and bounded (recentFiles.ts). */
  recent: RecentFile[]
  /**
   * The tabs open at the last quit, for the next start to reopen
   * (openTabs.ts); null when there is nothing to reopen. Taken (and
   * cleared) at startup.
   */
  openTabs: OpenTabs | null
}

/**
 * The window's normal (un-maximized) rectangle and whether it was maximized,
 * as the backend's `window_state` reports it (physical pixels, Windows
 * workspace coordinates). The frontend only stores it.
 */
export interface WindowState {
  maximized: boolean
  x: number
  y: number
  width: number
  height: number
}

/** A stored `window` value, or null when absent or malformed. */
export function readWindowState(v: unknown): WindowState | null {
  if (typeof v !== 'object' || v === null) return null
  const o = v as Record<string, unknown>
  if (typeof o.maximized !== 'boolean') return null
  const nums = [o.x, o.y, o.width, o.height]
  if (!nums.every((n) => Number.isInteger(n))) return null
  return { maximized: o.maximized, x: o.x as number, y: o.y as number, width: o.width as number, height: o.height as number }
}

export interface SettingsIpc {
  load(): Promise<unknown | null>
  save(value: unknown): Promise<void>
}

const SAVE_DELAY_MS = 500

/**
 * The select tool: Escape and unlocked tools hand over to it, so the toolbar
 * must keep it (`SettingsStore.remove` refuses to remove the last one).
 */
export const SELECT_TOOL = 'select'

function inst(type: string, settings: unknown): ToolInstance {
  return { instanceId: crypto.randomUUID(), type, settings }
}

/** A preset's tools as toolbar instances with fresh ids and their own copies of the settings. */
export function toolbarFromPreset(preset: ToolPreset): ToolInstance[] {
  return preset.toolbar.map((t) => {
    const i = inst(t.type, presetSettings(t))
    if (t.locked !== undefined) i.locked = t.locked
    if (t.moved !== undefined) i.moved = t.moved
    return i
  })
}

/**
 * The toolbar of a fresh install: the Default preset. Each instance starts
 * with its tool's `defaultSettings` (a test keeps the two in sync; the tools
 * are not imported here, the registry is filled at startup).
 */
export function defaultToolbar(): ToolInstance[] {
  return toolbarFromPreset(TOOL_PRESETS[0])
}

/** The toolbar, its active tool and any palettes replaced with it, as `applyPreset` returns them for an undo. */
export interface ToolbarSnapshot {
  toolbar: ToolInstance[]
  activeInstanceId: string | null
  palettes: Palettes
}

function defaultSettings(): Settings {
  const toolbar = defaultToolbar()
  return {
    version: SETTINGS_VERSION,
    author: DEFAULT_AUTHOR,
    toolbar,
    activeInstanceId: toolbar[0].instanceId,
    hints: {},
    preferences: defaultPreferences(),
    window: null,
    views: [],
    recent: [],
    openTabs: null,
  }
}

/**
 * A stored file brought up to `SETTINGS_VERSION`, one version at a time.
 * Null for anything without a known version, including a newer one written
 * by a later JuliePDF (its shape is unknown).
 */
export function migrate(stored: unknown): Record<string, unknown> | null {
  if (typeof stored !== 'object' || stored === null) return null
  const o = { ...(stored as Record<string, unknown>) }
  const v = o.version
  if (typeof v !== 'number' || !Number.isInteger(v) || v < 1 || v > SETTINGS_VERSION) return null
  if (o.version === 1) {
    o.preferences = defaultPreferences()
    o.version = 2
  }
  if (o.version === 2) {
    if (Array.isArray(o.toolbar)) o.toolbar = withEditingToolsFirst(o.toolbar)
    o.version = 3
  }
  return o
}

/** The tools every preset starts with, in this order (and older toolbars once, on migration). */
export const EDITING_TOOLS = [SELECT_TOOL, 'lasso', 'eraser'] as const

/**
 * A stored toolbar with Select, Lasso and Eraser moved to the front in that
 * order: the first instance of each moves (keeping its id, settings and lock,
 * so an active one stays active), a missing one is added with a fresh id,
 * and everything else keeps its order. A retired tool counts as its
 * successor (a hand moves as the Select tool; `migrateToolbar` converts it
 * in place afterwards). Entries that are not tool instances stay where they
 * are, for validation to reject.
 */
export function withEditingToolsFirst(toolbar: unknown[]): unknown[] {
  const typeOf = (i: unknown) => {
    const t = typeof i === 'object' && i !== null ? (i as { type?: unknown }).type : undefined
    return typeof t === 'string' ? (RETIRED_TOOLS[t] ?? t) : undefined
  }
  const front: unknown[] = EDITING_TOOLS.map((type) => toolbar.find((i) => typeOf(i) === type) ?? inst(type, {}))
  return [...front, ...toolbar.filter((i) => !front.includes(i))]
}

function isValid(v: unknown): v is Settings {
  if (typeof v !== 'object' || v === null) return false
  const o = v as Record<string, unknown>
  return o.version === SETTINGS_VERSION && Array.isArray(o.toolbar) && o.toolbar.every(
    (i) => typeof i === 'object' && i !== null
      && typeof (i as ToolInstance).instanceId === 'string' && typeof (i as ToolInstance).type === 'string',
  )
}

/** Tools that were merged into another one: their saved instances become that tool. */
export const RETIRED_TOOLS: Record<string, string> = {
  // The select tool pans by dragging blank space.
  hand: 'select',
}

/**
 * The saved toolbar without retired tools: each instance becomes its
 * successor, in place and keeping its id (so an active one stays active),
 * unless the toolbar already has one of that tool; then it is dropped and
 * an active one hands over to the existing one.
 */
export function migrateToolbar(toolbar: ToolInstance[], activeId: string | null): { toolbar: ToolInstance[]; activeId: string | null } {
  const out: ToolInstance[] = []
  let active = activeId
  for (const i of toolbar) {
    const successor = RETIRED_TOOLS[i.type]
    if (!successor) {
      out.push(i)
      continue
    }
    const existing = out.find((o) => o.type === successor) ?? toolbar.find((o) => o.type === successor)
    if (!existing) out.push({ instanceId: i.instanceId, type: successor, settings: {} })
    else if (active === i.instanceId) active = existing.instanceId
  }
  return { toolbar: out, activeId: active }
}

/**
 * The saved toolbar made usable: unusable settings replaced by the tool's
 * defaults (see repairSettings) and a repeated instance id by a new one.
 * Tools this version does not know stay.
 */
export function repairToolbar(toolbar: ToolInstance[], registry: ToolRegistry): ToolInstance[] {
  const defs = new Map(registry.list().map((d) => [d.type, d]))
  const ids = new Set<string>()
  return toolbar.map((i) => {
    const def = defs.get(i.type)
    const settings = def ? repairSettings(def.defaultSettings, i.settings) : i.settings
    const instanceId = ids.has(i.instanceId) ? crypto.randomUUID() : i.instanceId
    ids.add(instanceId)
    return settings === i.settings && instanceId === i.instanceId ? i : { ...i, instanceId, settings }
  })
}

function clone<T>(v: T): T {
  return JSON.parse(JSON.stringify(v))
}

export class SettingsStore {
  data: Settings = $state(defaultSettings())
  private timer: ReturnType<typeof setTimeout> | null = null
  /** Tail of the save chain: saves run one at a time, in order. */
  private saving: Promise<void> = Promise.resolve()

  constructor(
    private ipc: SettingsIpc = { load: loadSettings, save: saveSettings },
    private registry: ToolRegistry = toolRegistry,
  ) {}

  async load(): Promise<void> {
    let stored: unknown = null
    try {
      stored = await this.ipc.load()
    } catch (e) {
      console.error('Failed to load settings', e)
    }
    const current = migrate(stored)
    if (isValid(current)) {
      const o = current as Partial<Settings> & Settings
      const { toolbar: migrated, activeId } = migrateToolbar(o.toolbar, o.activeInstanceId)
      const toolbar = repairToolbar(migrated, this.registry)
      const active = toolbar.some((i) => i.instanceId === activeId)
        ? activeId
        : (toolbar[0]?.instanceId ?? null)
      this.data = {
        version: SETTINGS_VERSION,
        author: typeof o.author === 'string' && o.author.trim() ? o.author : DEFAULT_AUTHOR,
        toolbar,
        activeInstanceId: active,
        hints: typeof o.hints === 'object' && o.hints !== null ? o.hints : {},
        preferences: readPreferences(o.preferences),
        window: readWindowState(o.window),
        views: readViews(o.views),
        recent: readRecentFiles(o.recent),
        openTabs: readOpenTabs(o.openTabs),
      }
    } else {
      this.data = defaultSettings()
    }
  }

  addInstance(type: string): ToolInstance {
    const def = this.registry.get(type)
    if (!def.allowMultipleInstances) {
      const existing = this.data.toolbar.find((i) => i.type === type)
      if (existing) return existing
    }
    const added = inst(type, clone(def.defaultSettings))
    if (def.requiresAi) added.moved = false
    this.data.toolbar.push(added)
    this.scheduleSave()
    return this.data.toolbar[this.data.toolbar.length - 1]
  }

  duplicate(instanceId: string): ToolInstance {
    const idx = this.indexOf(instanceId)
    const src = this.data.toolbar[idx]
    const def = this.registry.get(src.type)
    if (!def.allowMultipleInstances) return src
    const copy = inst(src.type, clone($state.snapshot(src.settings)))
    if (src.locked !== undefined) copy.locked = src.locked
    this.data.toolbar.splice(idx + 1, 0, copy)
    this.scheduleSave()
    return this.data.toolbar[idx + 1]
  }

  /** Removes the instance, unless it is the toolbar's last Select tool (then nothing happens). */
  remove(instanceId: string): void {
    const idx = this.indexOf(instanceId)
    if (this.data.toolbar[idx].type === SELECT_TOOL && this.data.toolbar.filter((i) => i.type === SELECT_TOOL).length === 1) {
      return
    }
    this.data.toolbar.splice(idx, 1)
    if (this.data.activeInstanceId === instanceId) {
      this.data.activeInstanceId = this.data.toolbar[0]?.instanceId ?? null
    }
    this.scheduleSave()
  }

  /** `byUser`: whether the user chose the place, which an AI tool then keeps (see `ToolInstance.moved`). */
  move(instanceId: string, toIndex: number, byUser = true): void {
    const idx = this.indexOf(instanceId)
    const [item] = this.data.toolbar.splice(idx, 1)
    if (this.registry.list().some((d) => d.type === item.type && d.requiresAi)) item.moved = byUser
    const to = Math.max(0, Math.min(toIndex, this.data.toolbar.length))
    this.data.toolbar.splice(to, 0, item)
    this.scheduleSave()
  }

  updateSettings(instanceId: string, patch: object): void {
    const i = this.data.toolbar[this.indexOf(instanceId)]
    i.settings = { ...(i.settings as object), ...patch }
    this.scheduleSave()
  }

  /** Locks (stays active after use) or unlocks (hands over to the select tool) an instance. */
  setLocked(instanceId: string, locked: boolean): void {
    this.data.toolbar[this.indexOf(instanceId)].locked = locked
    this.scheduleSave()
  }

  setActive(instanceId: string): void {
    this.indexOf(instanceId)
    this.data.activeInstanceId = instanceId
    this.scheduleSave()
  }

  /**
   * Replaces the whole toolbar with a preset; its Select tool becomes the
   * active one. `palettes` (from a shared toolbar) replace the user's; those
   * left out stay. Returns what it replaced, for `restoreToolbar` (undo).
   */
  applyPreset(preset: ToolPreset, palettes: Palettes = {}): ToolbarSnapshot {
    const previous: ToolbarSnapshot = {
      toolbar: clone($state.snapshot(this.data.toolbar)),
      activeInstanceId: this.data.activeInstanceId,
      palettes: this.setPalettes(palettes),
    }
    const toolbar = toolbarFromPreset(preset)
    this.data.toolbar = toolbar
    this.data.activeInstanceId = (toolbar.find((i) => i.type === SELECT_TOOL) ?? toolbar[0])?.instanceId ?? null
    this.scheduleSave()
    return previous
  }

  /** Puts back a toolbar (and palettes) that `applyPreset` replaced. */
  restoreToolbar(snapshot: ToolbarSnapshot): void {
    this.data.toolbar = clone(snapshot.toolbar)
    this.data.activeInstanceId = snapshot.activeInstanceId
    this.setPalettes(snapshot.palettes)
    this.scheduleSave()
  }

  /** Replaces the given palettes and returns their previous colours. */
  private setPalettes(palettes: Palettes): Palettes {
    const previous: Palettes = {}
    for (const key of PALETTE_KEYS) {
      const colors = palettes[key]
      if (!colors) continue
      previous[key] = clone($state.snapshot(this.data.preferences[key]))
      this.setPreference(key, clone(colors))
    }
    return previous
  }

  /**
   * The author for new annotations (Settings → Files); blank means the
   * default. Annotations already made keep theirs.
   */
  setAuthor(name: string): void {
    this.data.author = name.trim() || DEFAULT_AUTHOR
    this.scheduleSave()
  }

  /** Records a one-time hint flag (e.g. a tip was shown) and persists it. */
  setHint(key: string, value = true): void {
    this.data.hints[key] = value
    this.scheduleSave()
  }

  /** Changes one preference (settings dialog) and persists it. */
  setPreference<K extends keyof Preferences>(key: K, value: Preferences[K]): void {
    this.data.preferences[key] = value
    this.scheduleSave()
  }

  /** Replaces colour `index` of a palette (Settings → Colours). */
  setPaletteColor(key: PaletteKey, index: number, color: RGB): void {
    this.setPreference(
      key,
      this.data.preferences[key].map((c, i) => (i === index ? ([...color] as RGB) : ([...c] as RGB))),
    )
  }

  /** Puts a palette's built-in colours back (Settings → Colours). */
  resetPalette(key: PaletteKey): void {
    this.setPreference(key, defaultPreferences()[key])
  }

  /** Records how the window was left (on close; `flush` writes it). */
  setWindowState(state: WindowState): void {
    this.data.window = state
    this.scheduleSave()
  }

  /** Records where the file at `view.path` was left (on close). */
  rememberView(view: RememberedView): void {
    this.data.views = withView(this.data.views, view)
    this.scheduleSave()
  }

  /**
   * Where the file at `path` was left when it was last closed, if
   * remembered. A file moved or renamed since is found by its `fingerprint`
   * (fileMemory.ts; `exists` checks a stored path), and its entry moves to
   * `path`.
   */
  async viewFor(
    path: string,
    fingerprint: string | undefined,
    exists: (path: string) => Promise<boolean>,
  ): Promise<RememberedView | undefined> {
    const found = await findFileEntry(this.data.views, path, fingerprint, exists)
    if (found?.movedFrom !== undefined) {
      this.data.views = withMovedEntry(this.data.views, found.movedFrom, path)
      this.scheduleSave()
    }
    return found?.entry
  }

  /** Records the tabs to reopen at the next start (on quit; `flush` writes it), or null for none. */
  setOpenTabs(tabs: OpenTabs | null): void {
    this.data.openTabs = tabs
    this.scheduleSave()
  }

  /** The tabs saved at the last quit, cleared so they are reopened at most once. */
  takeOpenTabs(): OpenTabs | null {
    const tabs = this.data.openTabs ? $state.snapshot(this.data.openTabs) : null
    if (tabs) this.setOpenTabs(null)
    return tabs
  }

  /** Puts `path` first in the recent files (it was just opened). */
  addRecentFile(path: string, openedAt = Date.now()): void {
    this.data.recent = withRecentFile(this.data.recent, path, openedAt)
    this.scheduleSave()
  }

  /** Drops `path` from the recent files (Remove from list, or the file is gone). */
  removeRecentFile(path: string): void {
    this.data.recent = withoutRecentFile(this.data.recent, path)
    this.scheduleSave()
  }

  clearRecentFiles(): void {
    this.data.recent = []
    this.scheduleSave()
  }

  /** Saves immediately if a save is pending; resolves once no save is in flight. */
  async flush(): Promise<void> {
    if (this.timer === null) return this.saving
    clearTimeout(this.timer)
    this.timer = null
    await this.save()
  }

  private indexOf(instanceId: string): number {
    const idx = this.data.toolbar.findIndex((i) => i.instanceId === instanceId)
    if (idx < 0) throw new Error(`Unknown tool instance: ${instanceId}`)
    return idx
  }

  private scheduleSave(): void {
    if (this.timer !== null) clearTimeout(this.timer)
    this.timer = setTimeout(() => {
      this.timer = null
      void this.save()
    }, SAVE_DELAY_MS)
  }

  private save(): Promise<void> {
    this.saving = this.saving.then(async () => {
      try {
        await this.ipc.save($state.snapshot(this.data))
      } catch (e) {
        console.error('Failed to save settings', e)
      }
    })
    return this.saving
  }
}

export const settings = new SettingsStore()
