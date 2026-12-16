// @vitest-environment jsdom
import { fireEvent, render, screen, within } from '@testing-library/svelte'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { CommandRegistry } from '../../src/core/registry/commands'
import { KeybindingRegistry } from '../../src/core/registry/keybindings'
import { toolAvailable } from '../../src/core/registry/tools'
import { ActiveTool, findTool } from '../../src/toolbar/activeTool.svelte'
import { SettingsStore } from '../../src/core/settings/settings.svelte'
import { matchesPreset, TOOL_PRESETS } from '../../src/core/settings/toolPresets'
import { addAiToolsOnce, AI_TOOLS_HINT, presetsFor, setAiEnabled, shownTools } from '../../src/toolbar/aiTools'
import Toolbar from '../../src/toolbar/Toolbar.svelte'
import ToolPicker from '../../src/toolbar/ToolPicker.svelte'
import { registerToolShortcuts } from '../../src/toolbar/toolShortcuts'
import { fakeSetup, fakeTool } from './fakeTools'

beforeEach(() => vi.useFakeTimers())
afterEach(() => vi.useRealTimers())

/** Toolbar: select, pen and the AI tool (shortcut A); AI off. */
function setup(aiEnabled = false) {
  const s = fakeSetup([
    { instanceId: 's1', type: 'select', settings: {} },
    { instanceId: 'p1', type: 'pen', settings: {} },
    { instanceId: 'x1', type: 'explain', settings: {} },
  ])
  s.registry.register(fakeTool('select', { allowMultipleInstances: false, Options: null }))
  s.registry.register(fakeTool('explain', { allowMultipleInstances: false, Options: null, requiresAi: true, shortcut: 'a' }))
  s.store.setPreference('aiEnabled', aiEnabled)
  return s
}

const toolLabels = () =>
  within(screen.getByRole('toolbar')).getAllByRole('button').filter((b) => b.hasAttribute('aria-pressed')).map((b) => b.getAttribute('aria-label'))

describe('AI tools', () => {
  it('are available only while AI is on', () => {
    expect(toolAvailable({ requiresAi: true }, { aiEnabled: false })).toBe(false)
    expect(toolAvailable({ requiresAi: true }, { aiEnabled: true })).toBe(true)
    expect(toolAvailable({}, { aiEnabled: false })).toBe(true)
    const s = setup()
    expect(findTool(s.registry, 'explain', s.store.data.preferences)).toBeUndefined()
    expect(findTool(s.registry, 'explain')).toBeDefined()
  })

  it('AI off: not in the toolbar, not in the picker, the letter does nothing, never active', () => {
    const s = setup()
    render(Toolbar, { props: { registry: s.registry, store: s.store } })
    expect(toolLabels()).toEqual(['Select', 'Pen'])

    const cmds = new CommandRegistry()
    registerToolShortcuts(s.registry, s.store, cmds, new KeybindingRegistry())
    expect(cmds.canExecute('tool.explain')).toBe(false)

    s.store.data.activeInstanceId = 'x1'
    expect(new ActiveTool(s.store, s.registry).current).toBeNull()
  })

  it('AI on: shown, its letter selects it, and the picker offers it once removed', async () => {
    const s = setup(true)
    render(Toolbar, { props: { registry: s.registry, store: s.store } })
    expect(toolLabels()).toEqual(['Select', 'Pen', 'Explain'])
    const cmds = new CommandRegistry()
    registerToolShortcuts(s.registry, s.store, cmds, new KeybindingRegistry())
    await cmds.execute('tool.explain')
    expect(s.store.data.activeInstanceId).toBe('x1')
  })

  it('the picker lists AI tools only while AI is on', () => {
    const s = setup()
    s.store.data.toolbar = s.store.data.toolbar.filter((i) => i.type !== 'explain')
    const r = render(ToolPicker, { props: { registry: s.registry, store: s.store, onpick: () => {}, onclose: () => {} } })
    expect(screen.queryByText('Explain')).toBeNull()
    r.unmount()
    s.store.setPreference('aiEnabled', true)
    render(ToolPicker, { props: { registry: s.registry, store: s.store, onpick: () => {}, onclose: () => {} } })
    expect(screen.getByText('Explain')).toBeTruthy()
  })

  it('turning AI on adds missing AI tools; turning it off hands an active one over to Select', async () => {
    const s = setup()
    s.store.data.toolbar = s.store.data.toolbar.filter((i) => i.type !== 'explain')
    setAiEnabled(s.store, true, s.registry)
    expect(s.store.data.preferences.aiEnabled).toBe(true)
    const added = s.store.data.toolbar.find((i) => i.type === 'explain')!
    expect(added).toBeTruthy()
    expect(s.store.data.hints[AI_TOOLS_HINT]).toBe(true)

    s.store.setActive(added.instanceId)
    setAiEnabled(s.store, false, s.registry)
    expect(s.store.data.activeInstanceId).toBe('s1')
    // Kept in the settings, just hidden.
    expect(s.store.data.toolbar.some((i) => i.type === 'explain')).toBe(true)
  })

  it('a user who already had AI on gets the tools once; removing one afterwards sticks', () => {
    const s = setup(true)
    s.store.data.toolbar = s.store.data.toolbar.filter((i) => i.type !== 'explain')
    addAiToolsOnce(s.store, s.registry)
    expect(s.store.data.toolbar.filter((i) => i.type === 'explain')).toHaveLength(1)
    s.store.data.toolbar = s.store.data.toolbar.filter((i) => i.type !== 'explain')
    addAiToolsOnce(s.store, s.registry)
    expect(s.store.data.toolbar.some((i) => i.type === 'explain')).toBe(false)
    // AI off: nothing is added.
    const off = setup(false)
    off.store.data.toolbar = off.store.data.toolbar.filter((i) => i.type !== 'explain')
    addAiToolsOnce(off.store, off.registry)
    expect(off.store.data.toolbar.some((i) => i.type === 'explain')).toBe(false)
  })

  it('a click on the toolbar never reaches a hidden AI tool', async () => {
    const s = setup()
    render(Toolbar, { props: { registry: s.registry, store: s.store } })
    for (const b of within(screen.getByRole('toolbar')).getAllByRole('button')) {
      if (b.hasAttribute('aria-pressed')) await fireEvent.click(b)
    }
    expect(s.store.data.activeInstanceId).not.toBe('x1')
  })
})

describe('where the AI tool goes', () => {
  /** A toolbar of these tools (ids are the types), AI off. */
  function bar(...types: string[]) {
    const s = fakeSetup(types.map((type) => ({ instanceId: type, type, settings: {} })))
    for (const type of ['select', 'lasso', 'eraser']) s.registry.register(fakeTool(type, { allowMultipleInstances: false, Options: null }))
    s.registry.register(fakeTool('explain', { allowMultipleInstances: false, Options: null, requiresAi: true }))
    const types_ = () => s.store.data.toolbar.map((i) => i.type)
    const id = () => s.store.data.toolbar.find((i) => i.type === 'explain')!.instanceId
    const ai = (on: boolean) => setAiEnabled(s.store, on, s.registry)
    return { ...s, types: types_, id, ai }
  }

  it.each([
    [['select', 'lasso', 'eraser', 'pen'], ['select', 'lasso', 'eraser', 'explain', 'pen']],
    [['select', 'lasso', 'pen', 'eraser'], ['select', 'lasso', 'explain', 'pen', 'eraser']],
    [['eraser', 'pen', 'select', 'lasso'], ['eraser', 'explain', 'pen', 'select', 'lasso']],
    [['pen', 'select', 'lasso', 'eraser'], ['explain', 'pen', 'select', 'lasso', 'eraser']],
    [['select'], ['select', 'explain']],
  ])('turning AI on: %j becomes %j', (before, after) => {
    const b = bar(...before)
    const active = b.store.data.activeInstanceId
    b.ai(true)
    expect(b.types()).toEqual(after)
    expect(b.store.data.activeInstanceId).toBe(active)
  })

  it('the one-time add at startup uses the same place', () => {
    const b = bar('select', 'lasso', 'eraser', 'pen')
    b.store.setPreference('aiEnabled', true)
    addAiToolsOnce(b.store, b.registry)
    expect(b.types()).toEqual(['select', 'lasso', 'eraser', 'explain', 'pen'])
  })

  it('never moved: off and on again follows the main tools', () => {
    const b = bar('select', 'lasso', 'eraser', 'pen')
    b.ai(true)
    b.store.move('eraser', 4)
    b.ai(false)
    b.ai(true)
    expect(b.types()).toEqual(['select', 'lasso', 'explain', 'pen', 'eraser'])
  })

  it('moved by the user: off and on again keeps the place, also when it is the last one and after a restart', async () => {
    const b = bar('select', 'lasso', 'eraser', 'pen')
    b.ai(true)
    b.store.move(b.id(), 4)
    b.ai(false)
    const stored = JSON.parse(JSON.stringify(b.store.data))
    const reopened = new SettingsStore({ load: async () => stored, save: async () => {} }, b.registry)
    await reopened.load()
    setAiEnabled(reopened, true, b.registry)
    expect(reopened.data.toolbar.map((i) => i.type)).toEqual(['select', 'lasso', 'eraser', 'pen', 'explain'])
  })

  it('removed, also after a move: off and on again adds it back below the main tools', () => {
    const b = bar('select', 'lasso', 'eraser', 'pen')
    b.ai(true)
    b.store.move(b.id(), 0)
    b.store.remove(b.id())
    b.ai(false)
    b.ai(true)
    expect(b.types()).toEqual(['select', 'lasso', 'eraser', 'explain', 'pen'])
  })

  it('added back with the picker, not dragged: off and on again places it below the main tools', () => {
    const b = bar('select', 'lasso', 'eraser')
    b.store.addInstance('explain')
    b.store.addInstance('pen')
    b.ai(true)
    expect(b.types()).toEqual(['select', 'lasso', 'eraser', 'explain', 'pen'])
  })

  it('in a toolbar saved before moves were recorded: kept, unless it is last', () => {
    const last = bar('select', 'lasso', 'eraser', 'pen', 'explain')
    last.ai(true)
    expect(last.types()).toEqual(['select', 'lasso', 'eraser', 'explain', 'pen'])
    const between = bar('select', 'explain', 'lasso', 'eraser', 'pen')
    between.ai(true)
    expect(between.types()).toEqual(['select', 'explain', 'lasso', 'eraser', 'pen'])
  })

  describe('presets', () => {
    const presets = (b: ReturnType<typeof bar>) => presetsFor(b.store.data.preferences, b.registry)
    const current = (b: ReturnType<typeof bar>) =>
      presets(b).find((p) => matchesPreset(shownTools(b.store.data, b.registry), p))?.id

    it('include the AI tool after the main tools only while AI is on', () => {
      const b = bar('select')
      expect(presets(b)).toEqual(TOOL_PRESETS)
      b.ai(true)
      for (const [i, p] of presets(b).entries()) {
        expect(p.toolbar.map((t) => t.type)).toEqual(TOOL_PRESETS[i].toolbar.map((t) => t.type).toSpliced(3, 0, 'explain'))
      }
      expect(TOOL_PRESETS.some((p) => p.toolbar.some((t) => t.type === 'explain'))).toBe(false)
    })

    it.each([true, false])('applied with AI %s: marked as current, also after switching AI', (on) => {
      const b = bar('select', 'pen')
      b.ai(on)
      b.store.applyPreset(presets(b)[1])
      expect(b.types().includes('explain')).toBe(on)
      for (const ai of [on, !on, on, !on]) {
        b.ai(ai)
        expect(current(b)).toBe(TOOL_PRESETS[1].id)
      }
    })

    it('applying one forgets that the tool was moved; undo brings the moved tool back', () => {
      const b = bar('select', 'lasso', 'eraser', 'pen')
      b.ai(true)
      b.store.move(b.id(), 4)
      const previous = b.store.applyPreset(presets(b)[0])
      b.store.move(b.store.data.toolbar[2].instanceId, 6)
      b.ai(false)
      b.ai(true)
      expect(b.types().indexOf('explain')).toBe(2)

      b.store.restoreToolbar(previous)
      b.ai(false)
      b.ai(true)
      expect(b.types()).toEqual(['select', 'lasso', 'eraser', 'pen', 'explain'])
    })
  })
})
