import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createToolRegistry, type ToolDefinition } from '../../../src/core/registry/tools'
import { eraserTool } from '../../../src/tools/eraser'
import { lassoTool } from '../../../src/tools/lasso'
import { markerTool } from '../../../src/tools/marker'
import { penTool } from '../../../src/tools/pen'
import { selectTool } from '../../../src/tools/select'
import { shapeTool } from '../../../src/tools/shape'
import { textTool } from '../../../src/tools/text'
import { strikeoutTool, underlineTool } from '../../../src/tools/textline'
import { PEN_PRESETS } from '../../../src/tools/pen/settings'
import { MARKER_PRESETS } from '../../../src/tools/marker/settings'
import {
  SELECT_TOOL, SETTINGS_VERSION, SettingsStore, defaultToolbar, migrate, migrateToolbar, type Settings,
} from '../../../src/core/settings/settings.svelte'

function def(type: string, allowMultipleInstances = true): ToolDefinition {
  return {
    type, displayName: type, description: '', Icon: null as never,
    defaultSettings: { color: [1, 0, 0], width: 3 }, Options: null,
    allowMultipleInstances, createHandler: () => ({}),
  }
}

function make(stored: unknown = null) {
  const load = vi.fn(async () => stored)
  const save = vi.fn(async (_v: unknown) => {})
  const registry = createToolRegistry()
  registry.register(def('pen'))
  registry.register(def('select', false))
  const store = new SettingsStore({ load, save }, registry)
  return { store, load, save }
}

/** The real tool definitions (as registered in src/tools/index.ts). */
const ALL_TOOLS: ToolDefinition[] = [
  selectTool, lassoTool, penTool, eraserTool, markerTool, underlineTool, strikeoutTool, textTool, shapeTool,
] as ToolDefinition[]

/** No file exists anywhere (for viewFor). */
const gone = async () => false

beforeEach(() => vi.useFakeTimers())
afterEach(() => vi.useRealTimers())

const AI_DEFAULTS = { aiEnabled: false, aiCli: 'claude', aiChatName: '', aiChatAttach: true, aiClaudeModel: 'opus', aiClaudeEffort: 'medium', aiCodexModel: '', aiCodexEffort: 'medium', aiPictures: 'useful', aiClaudePath: '', aiCodexPath: '', aiClaudeToken: '' }
/** The palettes' built-in colours (Settings → Colours). */
const COLOURS = { penPalette: PEN_PRESETS, markerPalette: MARKER_PRESETS, markerLook: 'highlighter' }
/** No changed keyboard shortcuts (Settings → Shortcuts). */
const KEYS = { shortcutOverrides: {} }
const EXPLAIN = { explanationTextSize: 13 }

describe('SettingsStore', () => {
  it('load with null returns defaultToolbar of 7 instances in order', async () => {
    const { store } = make(null)
    await store.load()
    expect(store.data.toolbar.map((i) => i.type)).toEqual(['select', 'lasso', 'eraser', 'marker', 'pen', 'shape', 'text'])
    expect(store.data.activeInstanceId).toBe(store.data.toolbar[0].instanceId)
    expect(store.data.author).toBe('JuliePDF')
  })

  it('setAuthor stores the trimmed name and saves; a blank name falls back to JuliePDF', async () => {
    const { store, save } = make(null)
    await store.load()
    store.setAuthor('  Ada Lovelace ')
    expect(store.data.author).toBe('Ada Lovelace')
    await vi.runAllTimersAsync()
    expect(save).toHaveBeenLastCalledWith(expect.objectContaining({ author: 'Ada Lovelace' }))
    store.setAuthor('   ')
    expect(store.data.author).toBe('JuliePDF')
  })

  it('a blank stored author loads as JuliePDF', async () => {
    const { store } = make({ version: 3, author: ' ', activeInstanceId: null, toolbar: [], hints: {} })
    await store.load()
    expect(store.data.author).toBe('JuliePDF')
  })

  it('default toolbar: unique ids, and every instance starts with its tool\'s defaultSettings', () => {
    const tb = defaultToolbar()
    expect(new Set(tb.map((i) => i.instanceId)).size).toBe(tb.length)
    const defs = new Map(ALL_TOOLS.map((d) => [d.type, d]))
    for (const i of tb) {
      const def = defs.get(i.type)
      expect(def, i.type).toBeDefined()
      expect(i.settings, i.type).toEqual(def!.defaultSettings)
    }
  })

  it('setHint records the flag and saves it', async () => {
    const { store, save } = make(null)
    await store.load()
    store.setHint('markerFallback')
    expect(store.data.hints.markerFallback).toBe(true)
    await vi.advanceTimersByTimeAsync(500)
    expect(save).toHaveBeenCalledOnce()
    expect((save.mock.calls[0][0] as { hints: Record<string, boolean> }).hints).toEqual({ markerFallback: true })
  })

  it('load with corrupt/unknown version falls back to defaults', async () => {
    const bad = [
      'garbage', 42, null, [], { toolbar: [] }, { version: 4, toolbar: [] }, { version: 0, toolbar: [] },
      { version: 1.5, toolbar: [] }, { version: '2', toolbar: [] }, { version: 1, toolbar: 'x' }, { version: 2, toolbar: 'x' },
      { version: 3, toolbar: 'x' }, { version: 2, toolbar: [42] },
    ]
    for (const b of bad) {
      const { store } = make(b)
      await store.load()
      expect(store.data.toolbar).toHaveLength(defaultToolbar().length)
      expect(store.data.version).toBe(SETTINGS_VERSION)
      expect(store.data.preferences).toEqual({ theme: 'dark', toolbarPosition: 'right', fullscreenToolbar: false, reopenAt: 'last', restoreTabs: false, pageColors: 'original', thumbnails: false, thumbnailWidth: 160, checkUpdates: true, drawWithFinger: false, penSideButton: 'lasso', penEraserButton: 'eraser', penOnText: 'erase', penSmoothing: 'normal', ...AI_DEFAULTS, ...COLOURS, ...KEYS, ...EXPLAIN })
    }
  })

  it('load keeps stored data including unregistered types', async () => {
    const stored = {
      version: 3, author: 'Me', activeInstanceId: 'x',
      toolbar: [{ instanceId: 'x', type: 'future', settings: { a: 1 } }], hints: { h: true },
      preferences: { theme: 'light', toolbarPosition: 'top', fullscreenToolbar: true, reopenAt: 'start', restoreTabs: true, pageColors: 'dark', thumbnails: true, thumbnailWidth: 240, checkUpdates: false, drawWithFinger: false, penSideButton: 'auto', penEraserButton: 'eraser', penOnText: 'erase', penSmoothing: 'normal', ...AI_DEFAULTS, ...COLOURS, ...KEYS, ...EXPLAIN },
      window: { maximized: true, x: -8, y: 12, width: 1400, height: 900 },
      views: [{ path: 'C:\\docs\\a.pdf', page: 3, offset: 0.25, scale: 1.5 }],
      recent: [{ path: 'C:\\docs\\a.pdf', openedAt: 1_700_000_000_000 }],
      openTabs: { tabs: [{ path: 'C:\\docs\\a.pdf', view: { page: 2, offset: 0, scale: 1 } }, { path: 'C:\\docs\\b.pdf', view: null }], active: 1, afterUpdate: '1.5.0' },
    }
    const { store } = make(stored)
    await store.load()
    expect(store.data).toEqual(stored)
  })

  it('load migrates a version 1 file: keeps its data, adds default preferences and the editing tools', async () => {
    const pen = { instanceId: 'x', type: 'pen', settings: { a: 1 } }
    const stored = { version: 1, author: 'Me', activeInstanceId: 'x', toolbar: [pen], hints: { h: true } }
    const { store } = make(stored)
    await store.load()
    const added = (type: string) => ({ instanceId: expect.any(String), type, settings: {} })
    expect(store.data).toEqual({
      ...stored, version: SETTINGS_VERSION,
      toolbar: [added('select'), added('lasso'), added('eraser'), pen],
      preferences: { theme: 'dark', toolbarPosition: 'right', fullscreenToolbar: false, reopenAt: 'last', restoreTabs: false, pageColors: 'original', thumbnails: false, thumbnailWidth: 160, checkUpdates: true, drawWithFinger: false, penSideButton: 'lasso', penEraserButton: 'eraser', penOnText: 'erase', penSmoothing: 'normal', ...AI_DEFAULTS, ...COLOURS, ...KEYS, ...EXPLAIN },
      window: null, views: [], recent: [], openTabs: null,
    })
  })

  it('load moves Select, Lasso and Eraser of a version 2 toolbar to the front, keeping ids, settings, locks and the active tool', async () => {
    const t = (instanceId: string, type: string, extra: object = {}) => ({ instanceId, type, settings: { id: instanceId }, ...extra })
    const stored = {
      version: 2, author: 'Me', activeInstanceId: 'e', hints: {},
      toolbar: [t('p', 'pen'), t('e', 'eraser', { locked: true }), t('m', 'marker'), t('s', 'select'), t('l', 'lasso'), t('s2', 'select'), t('f', 'future')],
    }
    const { store } = make(stored)
    await store.load()
    expect(store.data.toolbar).toEqual([
      t('s', 'select'), t('l', 'lasso'), t('e', 'eraser', { locked: true }), t('p', 'pen'), t('m', 'marker'), t('s2', 'select'), t('f', 'future'),
    ])
    expect(store.data.activeInstanceId).toBe('e')
  })

  it('the move happens once: a version 3 toolbar keeps its order, even without the editing tools', async () => {
    const t = (instanceId: string, type: string) => ({ instanceId, type, settings: {} })
    const toolbar = [t('p', 'pen'), t('e', 'eraser'), t('s', 'select')]
    const { store, save } = make({ version: 3, author: 'Me', activeInstanceId: 'p', hints: {}, toolbar })
    await store.load()
    expect(store.data.toolbar).toEqual(toolbar)
    store.setActive('s')
    await store.flush()
    const reloaded = make(save.mock.calls[0][0]).store
    await reloaded.load()
    expect(reloaded.data.toolbar).toEqual(toolbar)
  })

  it('load drops a missing or malformed window state (the window then opens at its default)', async () => {
    const base = { version: 2, author: 'Me', activeInstanceId: null, toolbar: [], hints: {} }
    for (const window of [
      undefined, null, 'max', {}, { maximized: 'yes', x: 0, y: 0, width: 1, height: 1 },
      { maximized: true, x: 0, y: 0, width: 1280.5, height: 800 }, { maximized: false, x: 0, y: 0, width: 1280 },
    ]) {
      const { store } = make({ ...base, window })
      await store.load()
      expect(store.data.window).toBeNull()
    }
  })

  it('setWindowState is saved by flush (the close handler) and survives a reload', async () => {
    const { store, save } = make(null)
    await store.load()
    expect(store.data.window).toBeNull()
    const state = { maximized: true, x: 100, y: 50, width: 1200, height: 700 }
    store.setWindowState(state)
    await store.flush()
    expect(save).toHaveBeenCalledOnce()
    const saved = save.mock.calls[0][0] as Settings
    expect(saved.window).toEqual(state)
    const reloaded = make(saved).store
    await reloaded.load()
    expect(reloaded.data.window).toEqual(state)
  })

  it('rememberView is saved by flush, found case-insensitively and survives a reload', async () => {
    const { store, save } = make(null)
    await store.load()
    expect(store.data.views).toEqual([])
    store.rememberView({ path: 'C:\\Docs\\Lecture.pdf', page: 12, offset: 0.4, scale: 1.25 })
    expect(await store.viewFor('c:\\docs\\lecture.PDF', undefined, gone)).toEqual({ path: 'C:\\Docs\\Lecture.pdf', page: 12, offset: 0.4, scale: 1.25 })
    expect(await store.viewFor('C:\\Docs\\Other.pdf', undefined, gone)).toBeUndefined()
    await store.flush()
    const saved = save.mock.calls[0][0] as Settings
    const reloaded = make(saved).store
    await reloaded.load()
    expect((await reloaded.viewFor('C:\\Docs\\Lecture.pdf', undefined, gone))?.page).toBe(12)
  })

  it('viewFor finds a moved file by its fingerprint and saves its entry under the new path', async () => {
    const { store, save } = make(null)
    await store.load()
    store.rememberView({ path: 'C:\\Old\\a.pdf', fingerprint: 'f1', page: 5, offset: 0, scale: 1 })
    store.rememberView({ path: 'C:\\b.pdf', fingerprint: 'f2', page: 2, offset: 0, scale: 1 })
    await store.flush()
    expect((await store.viewFor('D:\\New\\a.pdf', 'f1', gone))?.page).toBe(5)
    expect(store.data.views.map((v) => v.path)).toEqual(['C:\\b.pdf', 'D:\\New\\a.pdf'])
    await vi.advanceTimersByTimeAsync(500)
    expect((save.mock.calls.at(-1)![0] as Settings).views.map((v) => v.path)).toEqual(['C:\\b.pdf', 'D:\\New\\a.pdf'])
    // A copy whose original is still there starts fresh and changes nothing.
    expect(await store.viewFor('D:\\b (1).pdf', 'f2', async () => true)).toBeUndefined()
    expect(store.data.views.map((v) => v.path)).toEqual(['C:\\b.pdf', 'D:\\New\\a.pdf'])
  })

  it('addRecentFile, removeRecentFile and clearRecentFiles keep the list and save it', async () => {
    const { store, save } = make(null)
    await store.load()
    store.addRecentFile('C:\\a.pdf', 1)
    store.addRecentFile('C:\\b.pdf', 2)
    store.addRecentFile('c:\\A.PDF', 3)
    expect(store.data.recent).toEqual([{ path: 'c:\\A.PDF', openedAt: 3 }, { path: 'C:\\b.pdf', openedAt: 2 }])
    store.removeRecentFile('C:\\B.pdf')
    expect(store.data.recent).toEqual([{ path: 'c:\\A.PDF', openedAt: 3 }])
    await store.flush()
    const reloaded = make(save.mock.calls[0][0]).store
    await reloaded.load()
    expect(reloaded.data.recent).toEqual([{ path: 'c:\\A.PDF', openedAt: 3 }])
    reloaded.clearRecentFiles()
    expect(reloaded.data.recent).toEqual([])
  })

  it('load drops a missing or malformed views list', async () => {
    const base = { version: 2, author: 'Me', activeInstanceId: null, toolbar: [], hints: {} }
    for (const views of [undefined, null, 'x', {}]) {
      const { store } = make({ ...base, views })
      await store.load()
      expect(store.data.views).toEqual([])
    }
  })

  it('load replaces a missing or invalid preference by its default', async () => {
    const base = { version: 2, author: 'Me', activeInstanceId: null, toolbar: [], hints: {} }
    for (const preferences of [undefined, null, 'x', {}, { theme: 'purple' }, { theme: 1 }]) {
      const { store } = make({ ...base, preferences })
      await store.load()
      expect(store.data.preferences).toEqual({ theme: 'dark', toolbarPosition: 'right', fullscreenToolbar: false, reopenAt: 'last', restoreTabs: false, pageColors: 'original', thumbnails: false, thumbnailWidth: 160, checkUpdates: true, drawWithFinger: false, penSideButton: 'lasso', penEraserButton: 'eraser', penOnText: 'erase', penSmoothing: 'normal', ...AI_DEFAULTS, ...COLOURS, ...KEYS, ...EXPLAIN })
    }
    const { store } = make({ ...base, preferences: { theme: 'system', removed: true } })
    await store.load()
    expect(store.data.preferences).toEqual({ theme: 'system', toolbarPosition: 'right', fullscreenToolbar: false, reopenAt: 'last', restoreTabs: false, pageColors: 'original', thumbnails: false, thumbnailWidth: 160, checkUpdates: true, drawWithFinger: false, penSideButton: 'lasso', penEraserButton: 'eraser', penOnText: 'erase', penSmoothing: 'normal', ...AI_DEFAULTS, ...COLOURS, ...KEYS, ...EXPLAIN })
  })

  it('setOpenTabs saves the tabs to reopen; takeOpenTabs hands them out once and clears them', async () => {
    const { store, save } = make(null)
    await store.load()
    expect(store.takeOpenTabs()).toBeNull()
    const tabs = { tabs: [{ path: 'C:\a.pdf', view: { page: 2, offset: 0.5, scale: 1.25 } }], active: 0, afterUpdate: '1.5.0' }
    store.setOpenTabs(tabs)
    await store.flush()
    const reloaded = make(save.mock.calls[0][0]).store
    await reloaded.load()
    expect(reloaded.takeOpenTabs()).toEqual(tabs)
    expect(reloaded.takeOpenTabs()).toBeNull()
    expect(reloaded.data.openTabs).toBeNull()
  })

  it('setPreference applies at once and saves debounced; a reload restores it', async () => {
    const { store, save } = make(null)
    await store.load()
    store.setPreference('theme', 'dark')
    store.setPreference('theme', 'light')
    expect(store.data.preferences.theme).toBe('light')
    await vi.advanceTimersByTimeAsync(499)
    expect(save).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(1)
    expect(save).toHaveBeenCalledOnce()
    const saved = save.mock.calls[0][0] as Settings
    expect(saved.version).toBe(SETTINGS_VERSION)
    expect(saved.preferences).toEqual({ theme: 'light', toolbarPosition: 'right', fullscreenToolbar: false, reopenAt: 'last', restoreTabs: false, pageColors: 'original', thumbnails: false, thumbnailWidth: 160, checkUpdates: true, drawWithFinger: false, penSideButton: 'lasso', penEraserButton: 'eraser', penOnText: 'erase', penSmoothing: 'normal', ...AI_DEFAULTS, ...COLOURS, ...KEYS, ...EXPLAIN })
    const reloaded = make(saved).store
    await reloaded.load()
    expect(reloaded.data.preferences.theme).toBe('light')
  })

  it('load falls back to defaults when ipc rejects', async () => {
    const { store, load } = make()
    load.mockRejectedValueOnce(new Error('boom'))
    await store.load()
    expect(store.data.toolbar).toHaveLength(defaultToolbar().length)
  })

  it('addInstance appends with defaultSettings', () => {
    const { store } = make()
    const inst = store.addInstance('pen')
    expect(store.data.toolbar.at(-1)).toBe(inst)
    expect(inst.settings).toEqual({ color: [1, 0, 0], width: 3 })
    expect(inst.settings).not.toBe(store.data.toolbar[0].settings)
  })

  it('addInstance of unregistered type throws', () => {
    expect(() => make().store.addInstance('nope')).toThrow()
  })

  it('duplicate copies settings with new instanceId', () => {
    const { store } = make()
    const a = store.addInstance('pen')
    store.updateSettings(a.instanceId, { width: 9 })
    const b = store.duplicate(a.instanceId)
    expect(b.instanceId).not.toBe(a.instanceId)
    expect(b.settings).toEqual({ color: [1, 0, 0], width: 9 })
    expect(b.settings).not.toBe(a.settings)
    expect(store.data.toolbar.indexOf(b)).toBe(store.data.toolbar.indexOf(a) + 1)
  })

  it('setLocked records the lock on the instance, saves it, and load keeps it', async () => {
    const { store, save } = make()
    const a = store.addInstance('pen')
    expect(a.locked).toBeUndefined()
    store.setLocked(a.instanceId, false)
    expect(store.data.toolbar.at(-1)!.locked).toBe(false)
    await vi.runAllTimersAsync()
    const saved = save.mock.calls.at(-1)![0]
    const reloaded = make(saved).store
    await reloaded.load()
    expect(reloaded.data.toolbar.at(-1)!.locked).toBe(false)
  })

  it('duplicate keeps the lock the user set', () => {
    const { store } = make()
    const a = store.addInstance('pen')
    expect(store.duplicate(a.instanceId).locked).toBeUndefined()
    store.setLocked(a.instanceId, true)
    expect(store.duplicate(a.instanceId).locked).toBe(true)
  })

  it('addInstance of tool with allowMultipleInstances=false when one exists returns existing', () => {
    const { store } = make()
    const existing = store.data.toolbar.find((i) => i.type === 'select')!
    expect(store.addInstance('select')).toBe(existing)
    expect(store.data.toolbar.filter((i) => i.type === 'select')).toHaveLength(1)
  })

  it('remove active instance activates first instance', () => {
    const { store } = make()
    const pen = store.addInstance('pen')
    store.setActive(pen.instanceId)
    store.remove(pen.instanceId)
    expect(store.data.activeInstanceId).toBe(store.data.toolbar[0].instanceId)
  })

  it('the last Select tool cannot be removed; removing everything else leaves it active', () => {
    const { store } = make()
    const select = store.data.toolbar.find((i) => i.type === SELECT_TOOL)!
    store.setActive(store.addInstance('pen').instanceId)
    store.data.toolbar.slice().forEach((i) => store.remove(i.instanceId))
    expect(store.data.toolbar).toEqual([select])
    expect(store.data.activeInstanceId).toBe(select.instanceId)
  })

  it('a toolbar without a Select tool (an older file) can still be emptied; nothing is active then', () => {
    const { store } = make()
    store.data.toolbar = store.data.toolbar.filter((i) => i.type !== SELECT_TOOL)
    store.setActive(store.data.toolbar[0].instanceId)
    store.data.toolbar.slice().forEach((i) => store.remove(i.instanceId))
    expect(store.data.toolbar).toEqual([])
    expect(store.data.activeInstanceId).toBeNull()
  })

  it('move reorders', () => {
    const { store } = make()
    const first = store.data.toolbar[0]
    store.move(first.instanceId, 3)
    expect(store.data.toolbar[3].instanceId).toBe(first.instanceId)
  })

  it('updateSettings merges patch', () => {
    const { store } = make()
    const m = store.data.toolbar.find((i) => i.type === 'marker')!
    store.updateSettings(m.instanceId, { opacity: 0.7 })
    expect(m.settings).toMatchObject({ mode: 'text', opacity: 0.7 })
  })

  it('mutations trigger exactly one save after 500 ms', async () => {
    const { store, save } = make()
    const inst = store.addInstance('pen')
    store.updateSettings(inst.instanceId, { width: 5 })
    store.setActive(inst.instanceId)
    await vi.advanceTimersByTimeAsync(499)
    expect(save).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(1)
    expect(save).toHaveBeenCalledTimes(1)
    expect(save.mock.calls[0][0]).toEqual(JSON.parse(JSON.stringify(store.data)))
  })

  it('flush saves immediately once and cancels the timer', async () => {
    const { store, save } = make()
    await store.flush()
    expect(save).not.toHaveBeenCalled()
    store.addInstance('pen')
    await store.flush()
    expect(save).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(1000)
    expect(save).toHaveBeenCalledTimes(1)
  })

  it('flush waits for a save already in flight', async () => {
    const { store, save } = make()
    let release!: () => void
    save.mockImplementationOnce(() => new Promise<void>((r) => (release = r)))
    store.addInstance('pen')
    await vi.advanceTimersByTimeAsync(500)
    expect(save).toHaveBeenCalledTimes(1)
    let flushed = false
    const p = store.flush().then(() => (flushed = true))
    await vi.advanceTimersByTimeAsync(0)
    expect(flushed).toBe(false)
    release()
    await p
    expect(flushed).toBe(true)
    expect(save).toHaveBeenCalledTimes(1)
  })

  it('flush during an in-flight save saves the newer state after it', async () => {
    const { store, save } = make()
    let release!: () => void
    save.mockImplementationOnce(() => new Promise<void>((r) => (release = r)))
    const inst = store.addInstance('pen')
    await vi.advanceTimersByTimeAsync(500)
    store.updateSettings(inst.instanceId, { width: 9 })
    const p = store.flush()
    await vi.advanceTimersByTimeAsync(0)
    expect(save).toHaveBeenCalledTimes(1)
    release()
    await p
    expect(save).toHaveBeenCalledTimes(2)
    expect(save.mock.calls[1][0]).toEqual(JSON.parse(JSON.stringify(store.data)))
  })
})

describe('migrateToolbar (retired tools)', () => {
  const i = (instanceId: string, type: string) => ({ instanceId, type, settings: {} })

  it('drops the hand when the toolbar has a select tool, handing an active hand over to it', () => {
    const r = migrateToolbar([i('s', 'select'), i('h', 'hand'), i('p', 'pen')], 'h')
    expect(r.toolbar.map((t) => t.instanceId)).toEqual(['s', 'p'])
    expect(r.activeId).toBe('s')
    expect(migrateToolbar([i('h', 'hand'), i('s', 'select')], 'h').activeId).toBe('s')
  })

  it('turns the hand into the select tool in place when there is none', () => {
    const r = migrateToolbar([i('p', 'pen'), i('h', 'hand')], 'h')
    expect(r.toolbar).toEqual([i('p', 'pen'), i('h', 'select')])
    expect(r.activeId).toBe('h')
  })

  it('migrate does not change the object it was given', () => {
    const v1 = { version: 1, toolbar: [i('p', 'pen')] }
    const migrated = migrate(v1)!
    expect(migrated.version).toBe(SETTINGS_VERSION)
    expect((migrated.toolbar as { type: string }[]).map((t) => t.type)).toEqual(['select', 'lasso', 'eraser', 'pen'])
    expect(v1).toEqual({ version: 1, toolbar: [i('p', 'pen')] })
  })

  it('load applies it to the stored toolbar', async () => {
    const stored = { version: 1, author: 'Me', activeInstanceId: 'h', toolbar: [i('s', 'select'), i('h', 'hand')], hints: {} }
    const { store } = make(stored)
    await store.load()
    expect(store.data.toolbar.map((t) => t.type)).toEqual(['select', 'lasso', 'eraser'])
    expect(store.data.activeInstanceId).toBe('s')
  })

  it('a hand without a select tool moves to the front and becomes the select tool there, keeping its id', async () => {
    const stored = { version: 2, author: 'Me', activeInstanceId: 'h', toolbar: [i('p', 'pen'), i('h', 'hand')], hints: {} }
    const { store } = make(stored)
    await store.load()
    expect(store.data.toolbar.map((t) => t.type)).toEqual(['select', 'lasso', 'eraser', 'pen'])
    expect(store.data.toolbar[0].instanceId).toBe('h')
    expect(store.data.activeInstanceId).toBe('h')
  })
})
