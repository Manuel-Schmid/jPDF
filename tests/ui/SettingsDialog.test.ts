// @vitest-environment jsdom
import { readFileSync } from 'node:fs'
import { fireEvent, render, screen, within } from '@testing-library/svelte'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createToolRegistry } from '../../src/core/registry/tools'
import { SettingsStore } from '../../src/core/settings/settings.svelte'
import { TOOL_PRESETS } from '../../src/core/settings/toolPresets'
import '../../src/tools'
import SettingsDialog, { type SettingsCategory, type UpdateControls } from '../../src/ui/SettingsDialog.svelte'
import { toasts } from '../../src/ui/toasts.svelte'

function setup(category: SettingsCategory = 'appearance', updates?: UpdateControls) {
  const save = vi.fn(async (_v: unknown) => {})
  const store = new SettingsStore({ load: async () => null, save }, createToolRegistry())
  const onclose = vi.fn()
  render(SettingsDialog, { props: { store, onclose, category, updates } })
  return { store, save, onclose }
}

/** The tool names a preset's icon row shows, in order. */
const presetTools = (name: string) => {
  const button = screen.getByRole('button', { name: new RegExp(`^${name}`) })
  return within(button).getAllByRole('listitem').map((i) => i.getAttribute('aria-label'))
}

const selectedTab = () =>
  screen.getAllByRole('tab').find((t) => t.getAttribute('aria-selected') === 'true')?.textContent?.trim()

beforeEach(() => vi.useFakeTimers())
afterEach(() => vi.useRealTimers())

/**
 * The AI and Shortcuts panels are imported when their tab opens, which in a
 * test compiles them on the spot: more than waitFor's default second when a
 * full run keeps every worker busy (#209). Real time, even with fake timers;
 * the tests get room for it beyond vitest's own 5 s default.
 */
const LAZY_PANEL = { timeout: 5000 }
const LAZY_TEST_MS = 10_000

describe('SettingsDialog', () => {
  it('groups settings into seven categories; clicking one shows only its panel', async () => {
    setup()
    expect(screen.getByRole('dialog', { name: 'Settings' })).toBeTruthy()
    expect(screen.getAllByRole('tab').map((t) => t.textContent?.trim())).toEqual([
      'Appearance', 'Files', 'Toolbar', 'Pen and touch', 'Colours', 'Shortcuts', 'AI (Beta)', 'Updates',
    ])
    expect(selectedTab()).toBe('Appearance')
    expect(screen.getByRole('tabpanel', { name: 'Appearance' })).toBeTruthy()
    expect(screen.queryByRole('radiogroup', { name: 'Open files at' })).toBeNull()
    await fireEvent.click(screen.getByRole('tab', { name: 'Files' }))
    expect(selectedTab()).toBe('Files')
    expect(screen.getByRole('radiogroup', { name: 'Open files at' })).toBeTruthy()
    expect(screen.queryByRole('radiogroup', { name: 'Theme' })).toBeNull()
  })

  it('Files: Restore tabs on start is off by default and saves the choice', async () => {
    const { store } = setup('files')
    const group = screen.getByRole('radiogroup', { name: 'Restore tabs on start' })
    expect(within(group).getByRole('radio', { name: 'Off' }).getAttribute('aria-checked')).toBe('true')
    await fireEvent.click(within(group).getByRole('radio', { name: 'On' }))
    expect(store.data.preferences.restoreTabs).toBe(true)
  })

  it("says the System theme follows Windows' setting", () => {
    setup()
    expect(screen.getByText('System follows the Windows setting.')).toBeTruthy()
  })

  it('arrow keys, Home and End move between categories', async () => {
    setup()
    const list = screen.getByRole('tablist')
    await fireEvent.keyDown(list, { key: 'ArrowDown' })
    expect(selectedTab()).toBe('Files')
    await fireEvent.keyDown(list, { key: 'ArrowUp' })
    await fireEvent.keyDown(list, { key: 'ArrowUp' })
    expect(selectedTab()).toBe('Updates')
    await fireEvent.keyDown(list, { key: 'Home' })
    expect(selectedTab()).toBe('Appearance')
    await fireEvent.keyDown(list, { key: 'End' })
    expect(selectedTab()).toBe('Updates')
  })

  it('has an AI (Beta) tab whose panel loads on demand', async () => {
    setup()
    await fireEvent.click(screen.getByRole('tab', { name: 'AI (Beta)' }))
    expect(selectedTab()).toBe('AI (Beta)')
    expect(screen.getByRole('tabpanel', { name: 'AI (Beta)' })).toBeTruthy()
    await vi.waitFor(() => expect(screen.getByRole('radiogroup', { name: 'Page explanations' })).toBeTruthy(), LAZY_PANEL)
  }, LAZY_TEST_MS)

  it('has a Shortcuts tab whose list loads on demand, and can open on it', async () => {
    setup('shortcuts')
    expect(selectedTab()).toBe('Shortcuts')
    // Focus starts on the selected tab, not on the first one (out of the Tab order).
    expect(document.activeElement?.textContent?.trim()).toBe('Shortcuts')
    await vi.waitFor(() => expect(screen.getByRole('heading', { name: 'Files & tabs' })).toBeTruthy(), LAZY_PANEL)
    expect(screen.getByText('Open a PDF')).toBeTruthy()
  }, LAZY_TEST_MS)

  it('shows the theme choice with Dark checked by default', () => {
    setup()
    const group = within(screen.getByRole('radiogroup', { name: 'Theme' }))
    expect(group.getByRole('radio', { name: 'Dark' }).getAttribute('aria-checked')).toBe('true')
    expect(group.getByRole('radio', { name: 'System' })).toBeTruthy()
  })

  it('picking a theme applies it to the store and saves', async () => {
    const { store, save } = setup()
    await fireEvent.click(screen.getByRole('radio', { name: 'Light' }))
    expect(store.data.preferences.theme).toBe('light')
    expect(screen.getByRole('radio', { name: 'Light' }).getAttribute('aria-checked')).toBe('true')
    await vi.runAllTimersAsync()
    expect(save).toHaveBeenCalledOnce()
  })

  it('page colours: Original by default; Dark and Match theme apply and save', async () => {
    const { store, save } = setup()
    const group = screen.getByRole('radiogroup', { name: 'Page colours' })
    expect([...group.querySelectorAll('[role="radio"]')].map((r) => r.textContent?.trim())).toEqual(['Original', 'Dark', 'Match theme'])
    expect(screen.getByRole('radio', { name: 'Original' }).getAttribute('aria-checked')).toBe('true')
    await fireEvent.click(screen.getByRole('radio', { name: 'Match theme' }))
    expect(store.data.preferences.pageColors).toBe('theme')
    await vi.runAllTimersAsync()
    expect(save.mock.calls.at(-1)![0]).toMatchObject({ preferences: { pageColors: 'theme' } })
  })

  it('colours: marker look is Highlighter by default; See-through applies, saves and is explained', async () => {
    const { store, save } = setup('colours')
    const group = screen.getByRole('radiogroup', { name: 'Marker look' })
    expect([...group.querySelectorAll('[role="radio"]')].map((r) => r.textContent?.trim())).toEqual(['Highlighter', 'See-through'])
    expect(screen.getByRole('radio', { name: 'Highlighter' }).getAttribute('aria-checked')).toBe('true')
    expect(screen.getByText(/Like a real highlighter/)).toBeTruthy()
    await fireEvent.click(screen.getByRole('radio', { name: 'See-through' }))
    expect(store.data.preferences.markerLook).toBe('seeThrough')
    expect(screen.getByText(/Visible on light and dark pages alike/)).toBeTruthy()
    await vi.runAllTimersAsync()
    expect(save.mock.calls.at(-1)![0]).toMatchObject({ preferences: { markerLook: 'seeThrough' } })
  })

  it('shows the toolbar position with Right checked by default; picking one applies and saves', async () => {
    const { store, save } = setup()
    const group = screen.getByRole('radiogroup', { name: 'Toolbar position' })
    const radios = [...group.querySelectorAll('[role="radio"]')]
    expect(radios.map((r) => r.textContent?.trim())).toEqual(['Right', 'Left', 'Top', 'Bottom'])
    expect(screen.getByRole('radio', { name: 'Right' }).getAttribute('aria-checked')).toBe('true')
    await fireEvent.click(screen.getByRole('radio', { name: 'Top' }))
    expect(store.data.preferences.toolbarPosition).toBe('top')
    expect(screen.getByRole('radio', { name: 'Top' }).getAttribute('aria-checked')).toBe('true')
    await vi.runAllTimersAsync()
    expect(save).toHaveBeenCalledOnce()
    expect(save.mock.calls[0][0]).toMatchObject({ preferences: { toolbarPosition: 'top' } })
  })

  it('the close button, Escape and a click outside close it', async () => {
    const { onclose } = setup()
    await fireEvent.click(screen.getByRole('button', { name: 'Close' }))
    expect(onclose).toHaveBeenCalledTimes(1)
    await fireEvent.keyDown(document, { key: 'Escape' })
    expect(onclose).toHaveBeenCalledTimes(2)
    await fireEvent.pointerDown(document.body)
    expect(onclose).toHaveBeenCalledTimes(3)
  })

  it('lists the tool presets with Default pressed on a fresh toolbar', async () => {
    const { store } = setup('toolbar')
    await store.load()
    const group = screen.getByRole('group', { name: 'Tool presets' })
    const names = [...group.querySelectorAll('.name')].map((n) => n.textContent)
    expect(names).toEqual(['Default', 'Taking lecture notes', 'Proofreading', 'Presenting', 'Minimal'])
    await vi.runAllTimersAsync()
    expect(screen.getByRole('button', { name: /^Default/ }).getAttribute('aria-pressed')).toBe('true')
  })

  it('the presets have the AI tool while AI is on, and stay marked when AI is switched', async () => {
    const { store } = setup('toolbar')
    await store.load()
    store.setPreference('aiEnabled', true)
    await vi.runAllTimersAsync()
    for (const p of TOOL_PRESETS) {
      expect(presetTools(p.name).slice(0, 4)).toEqual(['Select', 'Lasso', 'Eraser', 'AI Explain'])
      expect(presetTools(p.name)).toHaveLength(p.toolbar.length + 1)
    }
    const minimal = screen.getByRole('button', { name: /^Minimal/ })
    await fireEvent.click(minimal)
    expect(store.data.toolbar.map((i) => i.type).slice(0, 4)).toEqual(['select', 'lasso', 'eraser', 'explain'])
    expect(minimal.getAttribute('aria-pressed')).toBe('true')
    store.setPreference('aiEnabled', false)
    await vi.runAllTimersAsync()
    expect(minimal.getAttribute('aria-pressed')).toBe('true')
    expect(presetTools('Minimal')).toEqual(['Select', 'Lasso', 'Eraser', 'Marker', 'Pen', 'Text'])
  })

  it('each preset shows its tools as icons, and a click on one applies the preset', async () => {
    const { store } = setup('toolbar')
    await store.load()
    for (const p of TOOL_PRESETS) expect(presetTools(p.name)).toHaveLength(p.toolbar.length)
    expect(presetTools('Proofreading')).toEqual([
      'Select', 'Lasso', 'Eraser', 'Strikethrough', 'Underline', 'Marker', 'Text', 'Pen', 'Shape',
    ])
    const proofreading = screen.getByRole('button', { name: /^Proofreading/ })
    await fireEvent.click(within(proofreading).getAllByRole('listitem')[3].querySelector('svg')!)
    expect(proofreading.getAttribute('aria-pressed')).toBe('true')
    expect(store.data.toolbar).toHaveLength(9)
  })

  it('offers sharing the toolbar as a code below the presets', () => {
    setup('toolbar')
    expect(screen.getByRole('button', { name: 'Copy toolbar code' })).toBeTruthy()
    expect(screen.getByRole('textbox', { name: 'Paste a toolbar code' })).toBeTruthy()
  })

  it('picking a preset replaces the toolbar, saves, and its toast can undo it', async () => {
    const { store, save } = setup('toolbar')
    await store.load()
    const before = store.data.toolbar.map((i) => i.instanceId)
    await fireEvent.click(screen.getByRole('button', { name: /^Taking lecture notes/ }))
    expect(store.data.toolbar).toHaveLength(14)
    expect(screen.getByRole('button', { name: /^Taking lecture notes/ }).getAttribute('aria-pressed')).toBe('true')
    expect(screen.getByRole('button', { name: /^Default/ }).getAttribute('aria-pressed')).toBe('false')
    const toast = toasts.items.at(-1)!
    expect(toast.message).toContain('Taking lecture notes')
    await vi.advanceTimersByTimeAsync(500)
    expect(save).toHaveBeenCalledOnce()
    toast.action!.run()
    expect(store.data.toolbar.map((i) => i.instanceId)).toEqual(before)
  })

  it('Files: the author name shows JuliePDF by default; a change is saved, a blank one falls back', async () => {
    const { store, save } = setup('files')
    const field = screen.getByLabelText('Author name') as HTMLInputElement
    expect(field.value).toBe('JuliePDF')
    await fireEvent.change(field, { target: { value: ' Ada ' } })
    expect(store.data.author).toBe('Ada')
    await vi.runAllTimersAsync()
    expect(save).toHaveBeenLastCalledWith(expect.objectContaining({ author: 'Ada' }))
    await fireEvent.change(field, { target: { value: '' } })
    expect(store.data.author).toBe('JuliePDF')
    expect(field.value).toBe('JuliePDF')
  })

  it('Clear list empties the recent files and saves; disabled when there is none', async () => {
    const { store, save } = setup('files')
    const button = screen.getByRole('button', { name: 'Clear list' }) as HTMLButtonElement
    expect(button.disabled).toBe(true)
    expect(screen.getByText('The list is empty.')).toBeTruthy()
    store.addRecentFile('C:\\a.pdf')
    await vi.runAllTimersAsync()
    save.mockClear()
    expect(button.disabled).toBe(false)
    expect(screen.getByText('1 file in the list.')).toBeTruthy()
    await fireEvent.click(button)
    expect(store.data.recent).toEqual([])
    expect(button.disabled).toBe(true)
    await vi.runAllTimersAsync()
    expect(save).toHaveBeenCalledOnce()
  })

  it('update checks: Automatically by default; When I ask turns them off and saves', async () => {
    const { store, save } = setup('updates')
    expect(screen.getByRole('radiogroup', { name: 'Check for updates' })).toBeTruthy()
    expect(screen.getByRole('radio', { name: 'Automatically' }).getAttribute('aria-checked')).toBe('true')
    await fireEvent.click(screen.getByRole('radio', { name: 'When I ask' }))
    expect(store.data.preferences.checkUpdates).toBe(false)
    await vi.runAllTimersAsync()
    expect(save).toHaveBeenCalledOnce()
  })

  it('shows the running version; Check now runs the check', async () => {
    const updates = { version: '1.0.3', checking: false, check: vi.fn() }
    setup('updates', updates)
    expect(screen.getByText('JuliePDF 1.0.3')).toBeTruthy()
    await fireEvent.click(screen.getByRole('button', { name: 'Check now' }))
    expect(updates.check).toHaveBeenCalledOnce()
  })

  it('Check now is disabled and says Checking… while a check runs', () => {
    setup('updates', { version: null, checking: true, check: vi.fn() })
    expect((screen.getByRole('button', { name: 'Checking…' }) as HTMLButtonElement).disabled).toBe(true)
  })

  it('no Check now button without the updater', () => {
    setup('updates')
    expect(screen.queryByRole('button', { name: 'Check now' })).toBeNull()
  })

  it('draw with finger: Off by default; switching to On applies and saves', async () => {
    const { store, save } = setup('pen')
    const group = screen.getByRole('radiogroup', { name: 'Draw with finger' })
    expect(within(group).getByRole('radio', { name: 'Off' }).getAttribute('aria-checked')).toBe('true')
    await fireEvent.click(within(group).getByRole('radio', { name: 'On' }))
    expect(store.data.preferences.drawWithFinger).toBe(true)
    await vi.runAllTimersAsync()
    expect(save).toHaveBeenCalledOnce()
    expect(save.mock.calls[0][0]).toMatchObject({ preferences: { drawWithFinger: true } })
  })

  it('pen buttons: side on Lasso and eraser end on Eraser by default; each can be remapped', async () => {
    const { store } = setup('pen')
    const side = screen.getByRole('radiogroup', { name: 'Pen side button' })
    const end = screen.getByRole('radiogroup', { name: 'Pen eraser button' })
    expect(within(side).getByRole('radio', { name: 'Lasso' }).getAttribute('aria-checked')).toBe('true')
    expect(within(end).getByRole('radio', { name: 'Eraser' }).getAttribute('aria-checked')).toBe('true')
    // The eraser end has no Auto of its own: it erases.
    expect(within(end).queryByRole('radio', { name: 'Auto' })).toBeNull()
    await fireEvent.click(within(side).getByRole('radio', { name: 'Auto' }))
    await fireEvent.click(within(end).getByRole('radio', { name: 'Nothing' }))
    expect(store.data.preferences.penSideButton).toBe('auto')
    expect(store.data.preferences.penEraserButton).toBe('none')
  })

  it('eraser on text: Erase marks by default; Unmark text applies and saves', async () => {
    const { store, save } = setup('pen')
    const group = screen.getByRole('radiogroup', { name: 'Eraser on text' })
    expect(within(group).getByRole('radio', { name: 'Erase marks' }).getAttribute('aria-checked')).toBe('true')
    await fireEvent.click(within(group).getByRole('radio', { name: 'Unmark text' }))
    expect(store.data.preferences.penOnText).toBe('unmark')
    await vi.runAllTimersAsync()
    expect(save.mock.calls.at(-1)![0]).toMatchObject({ preferences: { penOnText: 'unmark' } })
  })

  it('pen smoothing: Normal by default; another level applies, saves and redraws the preview', async () => {
    const { store, save } = setup('pen')
    const group = screen.getByRole('radiogroup', { name: 'Pen smoothing' })
    expect(within(group).getAllByRole('radio').map((r) => r.textContent?.trim())).toEqual(['Off', 'Light', 'Normal', 'Strong'])
    expect(within(group).getByRole('radio', { name: 'Normal' }).getAttribute('aria-checked')).toBe('true')
    const line = () => screen.getByRole('img', { name: /sample pen line/ }).querySelector('path')!.getAttribute('d')
    const normal = line()
    await fireEvent.click(within(group).getByRole('radio', { name: 'Off' }))
    expect(store.data.preferences.penSmoothing).toBe('off')
    expect(line()).not.toBe(normal)
    await vi.runAllTimersAsync()
    expect(save.mock.calls.at(-1)![0]).toMatchObject({ preferences: { penSmoothing: 'off' } })
  })
})

describe('Settings sections', () => {
  it('Toolbar: presets and sharing each under a heading; the pen settings have their own tab', () => {
    setup('toolbar')
    const headings = screen.getAllByRole('heading', { level: 4 }).map((h) => h.textContent)
    expect(headings).toEqual(['Tool presets', 'Share your toolbar'])
    expect(screen.queryByRole('radiogroup', { name: 'Pen side button' })).toBeNull()
  })

  it('Pen and touch: a tab of its own, right after Toolbar, with every pen setting', () => {
    setup('pen')
    const tabs = screen.getAllByRole('tab').map((t) => t.textContent?.trim())
    expect(tabs.indexOf('Pen and touch')).toBe(tabs.indexOf('Toolbar') + 1)
    for (const name of ['Draw with finger', 'Pen side button', 'Pen eraser button', 'Eraser on text', 'Pen smoothing']) {
      expect(screen.getByRole('radiogroup', { name })).toBeTruthy()
    }
  })

  it('a preset name comes before its mark, so names line up whether or not one is marked', () => {
    setup('toolbar')
    const preset = screen.getByRole('button', { name: /^Default/ })
    const classes = [...preset.children].map((c) => c.className.split(' ')[0])
    expect(classes.indexOf('name')).toBeLessThan(classes.indexOf('mark'))
  })
})

describe('shared Settings styles (source)', () => {
  const read = (path: string) => readFileSync(path, 'utf8')
  const tabs = [
    'src/ui/SettingsDialog.svelte',
    'src/ui/PaletteEditor.svelte',
    'src/ui/ToolbarCode.svelte',
    'src/ui/ShortcutsSettings.svelte',
    'src/ai/AiSettingsPanel.svelte',
    'src/ai/CliSetupGuide.svelte',
    'src/ai/TokenInput.svelte',
  ]

  it('the dialog loads the shared stylesheet', () => {
    expect(read('src/ui/SettingsDialog.svelte')).toContain("import './settings.css'")
  })

  it.each(tabs)('%s uses the shared rows, buttons and headings instead of its own copies', (path) => {
    const css = read(path).split('<style>')[1] ?? ''
    for (const own of ['.row {', '.button {', '.hint {', '.label {', '.text {', 'h4 {']) expect(css).not.toContain(own)
  })
})

describe('SettingsDialog look', () => {
  it('uses a wider Modal card (920px) than the other modals', () => {
    setup()
    expect(screen.getByRole('dialog', { name: 'Settings' }).style.getPropertyValue('--card-max-width')).toBe('920px')
  })
})

describe('dialog text sizes (source)', () => {
  const read = (path: string) => readFileSync(path, 'utf8')
  const tokens = read('src/theme/tokens.css')
  const token = (name: string) => Number(new RegExp(`--${name}:\\s*(\\d+)px`).exec(tokens)?.[1])

  it('the dialog tokens are at least the 13px base', () => {
    expect(token('font-size-dialog-hint')).toBeGreaterThanOrEqual(13)
    expect(token('font-size-dialog')).toBeGreaterThan(token('font-size-dialog-hint'))
    expect(token('font-size-dialog-title')).toBeGreaterThan(token('font-size-dialog'))
  })

  it.each(['src/ui/SettingsDialog.svelte', 'src/ai/AiSettingsPanel.svelte', 'src/app/UpdatePrompt.svelte'])(
    '%s sets no fixed font size below 13px',
    (path) => {
      const sizes = [...read(path).matchAll(/font-size:\s*(\d+(?:\.\d+)?)px/g)].map((m) => Number(m[1]))
      expect(sizes.filter((px) => px < 13)).toEqual([])
    },
  )
})

describe('short windows (source)', () => {
  // jsdom has no layout, so this checks the rule that makes it work: the
  // dialog's height follows the window, not a percentage of the Modal card
  // (whose height is indefinite, so the whole card scrolled, list included).
  const css = readFileSync('src/ui/SettingsDialog.svelte', 'utf8')
  /** A top-level class rule's declarations, without its comments. */
  const rule = (className: string) => {
    const start = css.search(new RegExp(`\\n  \\.${className} \\{`))
    const body = css.slice(css.indexOf('{', start) + 1, css.indexOf('}', start))
    return body.replace(/\/\*[\s\S]*?\*\//g, '')
  }

  it('shrinks to the window, so only the panel scrolls', () => {
    expect(rule('settings')).toMatch(/height:\s*min\(640px,\s*calc\(100vh - 50px\)\)/)
    expect(rule('settings')).not.toMatch(/max-height/)
    expect(rule('panel')).toMatch(/overflow-y:\s*auto/)
  })
})
