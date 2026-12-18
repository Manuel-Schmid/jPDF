// @vitest-environment jsdom
import { fireEvent, render } from '@testing-library/svelte'
import { tick } from 'svelte'
import { afterEach, describe, expect, it, vi } from 'vitest'
import StatusBar from '../../src/app/StatusBar.svelte'
import { commands } from '../../src/core/registry/commands'
import { generationRuns } from '../../src/ai/runs.svelte'
import { forgetModels, rememberModels } from '../../src/ai/pictureSupport.svelte'
import type { DocumentSession } from '../../src/core/session/session.svelte'
import { settings } from '../../src/core/settings/settings.svelte'
import { annotationView } from '../../src/core/viewer/annotationView.svelte'
import { useShortcutOverrides } from '../../src/core/registry/shortcuts'

function fakeSession(over: Partial<DocumentSession> = {}) {
  return {
    currentPage: 2,
    scale: 1.5,
    pageSizes: Array.from({ length: 10 }, () => ({ width: 600, height: 800 })),
    history: { canUndo: false, canRedo: false },
    goToPage: vi.fn(),
    scrollToPage: vi.fn(),
    zoomTo: vi.fn(),
    id: 'session-1',
    explanations: [],
    noTextPages: new Set(),
    explanationsHidden: false,
    ...over,
  } as unknown as DocumentSession
}

const disposers: (() => void)[] = []
afterEach(() => disposers.splice(0).forEach((d) => d()))

describe('StatusBar', () => {
  it('undo/redo buttons follow history and run the edit commands', async () => {
    const run = vi.fn()
    disposers.push(commands.register({ id: 'edit.undo', title: 'Undo', run }))
    const s = fakeSession({ history: { canUndo: true, canRedo: false } as never })
    const { getByRole } = render(StatusBar, { props: { session: s } })
    expect((getByRole('button', { name: 'Redo' }) as HTMLButtonElement).disabled).toBe(true)
    await fireEvent.click(getByRole('button', { name: 'Undo' }))
    expect(run).toHaveBeenCalledOnce()
  })

  it('every button has a tooltip, quoting its shortcut, which follows a rebinding', async () => {
    // The settings store is reactive, as App's source is.
    const prefs = settings.data.preferences
    const before = prefs.shortcutOverrides
    useShortcutOverrides(() => prefs.shortcutOverrides)
    try {
      const { getAllByRole, getByRole } = render(StatusBar, { props: { session: fakeSession() } })
      for (const b of getAllByRole('button')) expect(b.title, b.getAttribute('aria-label') ?? '').not.toBe('')
      expect(getByRole('button', { name: 'Undo' }).title).toBe('Undo (Ctrl+Z)')
      expect(getByRole('button', { name: 'Next page' }).title).toBe('Next page (→)')
      expect(getByRole('button', { name: 'Zoom in' }).title).toBe('Zoom in (Ctrl++)')
      prefs.shortcutOverrides = { 'edit.undo': ['Ctrl+U'] }
      await tick()
      expect(getByRole('button', { name: 'Undo' }).title).toBe('Undo (Ctrl+U)')
    } finally {
      prefs.shortcutOverrides = before
      useShortcutOverrides(() => ({}))
    }
  })

  it('the settings button sits left of undo and runs app.settings', async () => {
    const run = vi.fn()
    disposers.push(commands.register({ id: 'app.settings', title: 'Settings', run }))
    const { getByRole, getAllByRole } = render(StatusBar, { props: { session: null } })
    const gear = getByRole('button', { name: 'Settings' })
    expect(gear.getAttribute('title')).toBe('Settings (Ctrl+,)')
    expect(getAllByRole('button')[0]).toBe(gear)
    expect((gear as HTMLButtonElement).disabled).toBe(false)
    await fireEvent.click(gear)
    expect(run).toHaveBeenCalledOnce()
  })

  it('the fullscreen button runs view.fullscreen', async () => {
    const run = vi.fn()
    disposers.push(commands.register({ id: 'view.fullscreen', title: 'Fullscreen', run }))
    const { getByRole } = render(StatusBar, { props: { session: fakeSession() } })
    await fireEvent.click(getByRole('button', { name: 'Fullscreen' }))
    expect(run).toHaveBeenCalledOnce()
  })

  it('shows Cover highlights again only in memory mode with a highlight uncovered, and runs the command', async () => {
    const run = vi.fn()
    disposers.push(commands.register({ id: 'view.coverHighlights', title: 'Cover highlights again', run }))
    disposers.push(() => {
      annotationView.memory = false
      annotationView.coverAll()
    })
    const { queryByRole, getByRole } = render(StatusBar, { props: { session: fakeSession() } })
    const cover = () => queryByRole('button', { name: 'Cover highlights again' })
    expect(cover()).toBeNull()
    annotationView.toggleMemory()
    await tick()
    expect(cover()).toBeNull()
    annotationView.reveal('h1')
    await tick()
    expect(getByRole('button', { name: 'Cover highlights again' }).title).toBe('Cover highlights again (Shift+Q)')
    await fireEvent.click(cover()!)
    expect(run).toHaveBeenCalledOnce()
    annotationView.coverAll()
    await tick()
    expect(cover()).toBeNull()
    annotationView.reveal('h1')
    annotationView.memory = false
    await tick()
    expect(cover()).toBeNull()
  })

  it('disables navigation and zoom without a document', () => {
    const { getByRole } = render(StatusBar, { props: { session: null } })
    expect(getByRole('button', { name: 'Previous page' })).toHaveProperty('disabled', true)
    expect(getByRole('button', { name: 'Zoom in' })).toHaveProperty('disabled', true)
  })

  it('shows the current page and page count', () => {
    const { getByRole, getByText } = render(StatusBar, { props: { session: fakeSession() } })
    expect(getByRole('textbox', { name: 'Page number' })).toHaveProperty('value', '2')
    expect(getByText('/ 10')).toBeTruthy()
  })

  it('prev/next go to the neighbouring pages, as page flips (not jumps for Back)', async () => {
    const s = fakeSession()
    const { getByRole } = render(StatusBar, { props: { session: s } })
    await fireEvent.click(getByRole('button', { name: 'Next page' }))
    expect(s.scrollToPage).toHaveBeenLastCalledWith(3)
    await fireEvent.click(getByRole('button', { name: 'Previous page' }))
    expect(s.scrollToPage).toHaveBeenLastCalledWith(1)
    expect(s.goToPage).not.toHaveBeenCalled()
  })

  it('page input jumps on Enter', async () => {
    const s = fakeSession()
    const { getByRole } = render(StatusBar, { props: { session: s } })
    const input = getByRole('textbox', { name: 'Page number' }) as HTMLInputElement
    await fireEvent.focus(input)
    await fireEvent.input(input, { target: { value: '7' } })
    await fireEvent.keyDown(input, { key: 'Enter' })
    expect(s.goToPage).toHaveBeenCalledWith(7)
  })

  it('invalid page input reverts', async () => {
    const s = fakeSession()
    const { getByRole } = render(StatusBar, { props: { session: s } })
    const input = getByRole('textbox', { name: 'Page number' }) as HTMLInputElement
    await fireEvent.focus(input)
    await fireEvent.input(input, { target: { value: '99' } })
    await fireEvent.keyDown(input, { key: 'Enter' })
    expect(s.goToPage).not.toHaveBeenCalled()
    expect(input.value).toBe('2')
  })

  it('Escape in the page box only leaves it: the shown page is back and the key goes no further', async () => {
    const s = fakeSession()
    const onKey = vi.fn()
    window.addEventListener('keydown', onKey)
    disposers.push(() => window.removeEventListener('keydown', onKey))
    const { getByRole } = render(StatusBar, { props: { session: s } })
    const input = getByRole('textbox', { name: 'Page number' }) as HTMLInputElement
    input.focus()
    await fireEvent.input(input, { target: { value: '7' } })
    await fireEvent.keyDown(input, { key: 'Escape' })
    expect(s.goToPage).not.toHaveBeenCalled()
    expect(input.value).toBe('2')
    expect(document.activeElement).not.toBe(input)
    expect(onKey).not.toHaveBeenCalled()
    // Other keys still reach the app's shortcuts.
    await fireEvent.keyDown(input, { key: 'F11' })
    expect(onKey).toHaveBeenCalledOnce()
  })

  it('Escape in the zoom box only leaves it: the zoom stays and the key goes no further', async () => {
    const s = fakeSession()
    const onKey = vi.fn()
    window.addEventListener('keydown', onKey)
    disposers.push(() => window.removeEventListener('keydown', onKey))
    const { getByRole, queryByRole } = render(StatusBar, { props: { session: s } })
    await fireEvent.click(getByRole('button', { name: 'Zoom level 150%' }))
    const input = getByRole('textbox', { name: 'Zoom percentage' }) as HTMLInputElement
    await fireEvent.input(input, { target: { value: '200' } })
    await fireEvent.keyDown(input, { key: 'Escape' })
    expect(s.zoomTo).not.toHaveBeenCalled()
    expect(queryByRole('textbox', { name: 'Zoom percentage' })).toBeNull()
    expect(getByRole('button', { name: 'Zoom level 150%' })).toBeTruthy()
    expect(onKey).not.toHaveBeenCalled()
  })

  it('zoom buttons run the zoom commands', async () => {
    const zoomIn = vi.fn(), zoomOut = vi.fn()
    disposers.push(
      commands.register({ id: 'view.zoomIn', title: 'Zoom in', run: zoomIn }),
      commands.register({ id: 'view.zoomOut', title: 'Zoom out', run: zoomOut }),
    )
    const { getByRole } = render(StatusBar, { props: { session: fakeSession() } })
    await fireEvent.click(getByRole('button', { name: 'Zoom in' }))
    await fireEvent.click(getByRole('button', { name: 'Zoom out' }))
    expect(zoomIn).toHaveBeenCalledOnce()
    expect(zoomOut).toHaveBeenCalledOnce()
  })

  it('zoom percentage becomes an input on click; Enter applies', async () => {
    const s = fakeSession()
    const { getByRole, queryByRole } = render(StatusBar, { props: { session: s } })
    await fireEvent.click(getByRole('button', { name: 'Zoom level 150%' }))
    const input = getByRole('textbox', { name: 'Zoom percentage' }) as HTMLInputElement
    expect(input.value).toBe('150')
    await fireEvent.input(input, { target: { value: '200' } })
    await fireEvent.keyDown(input, { key: 'Enter' })
    expect(s.zoomTo).toHaveBeenCalledWith(2)
    expect(queryByRole('textbox', { name: 'Zoom percentage' })).toBeNull()
  })

  it('invalid zoom input is ignored', async () => {
    const s = fakeSession()
    const { getByRole } = render(StatusBar, { props: { session: s } })
    await fireEvent.click(getByRole('button', { name: 'Zoom level 150%' }))
    const input = getByRole('textbox', { name: 'Zoom percentage' })
    await fireEvent.input(input, { target: { value: 'abc' } })
    await fireEvent.keyDown(input, { key: 'Enter' })
    expect(s.zoomTo).not.toHaveBeenCalled()
    expect(getByRole('button', { name: 'Zoom level 150%' })).toBeTruthy()
  })
})

describe('StatusBar thumbnails button', () => {
  it('runs view.thumbnails, looks pressed while open and is disabled without a document', async () => {
    const run = vi.fn()
    disposers.push(commands.register({ id: 'view.thumbnails', title: 'Page thumbnails', run }))
    const { getByRole, rerender } = render(StatusBar, { props: { session: fakeSession(), thumbnailsOpen: true } })
    const btn = getByRole('button', { name: 'Page thumbnails' }) as HTMLButtonElement
    expect(btn.getAttribute('aria-pressed')).toBe('true')
    expect(btn.title).toContain('Ctrl+B')
    expect(btn.title).toContain('F4')
    await fireEvent.click(btn)
    expect(run).toHaveBeenCalledOnce()
    await rerender({ session: null, thumbnailsOpen: false })
    expect(btn.disabled).toBe(true)
    expect(btn.getAttribute('aria-pressed')).toBe('false')
  })
})

describe('StatusBar AI and explanations', () => {
  const ex = { text: 'x', model: 'm', createdAt: 't' }
  afterEach(() => {
    settings.data.preferences.aiEnabled = false
    settings.data.preferences.aiCli = 'claude'
    generationRuns.clear('session-1')
    forgetModels()
  })

  it('shows no AI controls while AI features are off (the default)', () => {
    const { queryByText } = render(StatusBar, { props: { session: fakeSession({ explanations: [ex] } as never) } })
    expect(settings.data.preferences.aiEnabled).toBe(false)
    expect(queryByText(/explanations$/)).toBeNull()
  })

  it('offers "Add explanations", then "Regenerate explanations" once a page has one', () => {
    settings.data.preferences.aiEnabled = true
    const a = render(StatusBar, { props: { session: fakeSession({ explanations: [null] } as never) } })
    expect(a.getByText('Add explanations')).toBeTruthy()
    a.unmount()
    const b = render(StatusBar, { props: { session: fakeSession({ explanations: [ex] } as never) } })
    expect(b.getByText('Regenerate explanations')).toBeTruthy()
  })

  it('hides the AI controls in the Document Builder', () => {
    settings.data.preferences.aiEnabled = true
    const { queryByText } = render(StatusBar, { props: { session: fakeSession(), builderOpen: true } })
    expect(queryByText('Add explanations')).toBeNull()
  })

  it('names the chosen CLI and model in the button tooltip', () => {
    settings.data.preferences.aiEnabled = true
    const a = render(StatusBar, { props: { session: fakeSession() } })
    expect(a.getByTitle(/Claude Code, opus \(AI, Beta\): the document's text and page pictures are sent to the provider/)).toBeTruthy()
    a.unmount()
    settings.data.preferences.aiCli = 'codex'
    const b = render(StatusBar, { props: { session: fakeSession() } })
    expect(b.getByTitle(/Codex CLI, default model \(AI, Beta\)/)).toBeTruthy()
  })

  it('the tooltip says only text is sent when the model cannot read pictures', () => {
    settings.data.preferences.aiEnabled = true
    settings.data.preferences.aiCli = 'codex'
    const model = settings.data.preferences.aiCodexModel
    const path = settings.data.preferences.aiCodexPath
    rememberModels('codex', path, [
      { value: model, label: 'Text only', description: '', efforts: [], isDefault: true, images: false },
    ])
    const { getByTitle, queryByTitle } = render(StatusBar, { props: { session: fakeSession() } })
    expect(getByTitle(/only the document's text is sent to the provider \(this model can't read pictures\)/)).toBeTruthy()
    expect(queryByTitle(/page pictures are sent/)).toBeNull()
  })

  it('shows "Preparing pictures 4/9" while the first pictures render, then "Starting Claude…"', async () => {
    settings.data.preferences.aiEnabled = true
    const controller = new AbortController()
    generationRuns.update('session-1', { status: 'running', done: 0, total: 20, controller, pictures: { done: 4, total: 9 } })
    const { getByText, getByRole } = render(StatusBar, { props: { session: fakeSession() } })
    expect(getByText('Preparing pictures 4/9')).toBeTruthy()
    expect(getByRole('button', { name: 'Cancel explanations' })).toBeTruthy()
    generationRuns.update('session-1', { pictures: null })
    await vi.waitFor(() => expect(getByText(/Starting Claude…/)).toBeTruthy())
  })

  it('"Starting Claude…" times from the end of picture rendering', async () => {
    vi.useFakeTimers()
    try {
      settings.data.preferences.aiEnabled = true
      generationRuns.update('session-1', { status: 'running', done: 0, total: 5, pictures: { done: 0, total: 8 } })
      const { getByText } = render(StatusBar, { props: { session: fakeSession() } })
      await vi.advanceTimersByTimeAsync(5000)
      generationRuns.update('session-1', { pictures: null })
      await vi.advanceTimersByTimeAsync(2000)
      expect(getByText(/Starting Claude…/)).toBeTruthy()
      await vi.advanceTimersByTimeAsync(1000)
      expect(getByText('Explaining 0/5')).toBeTruthy()
    } finally {
      vi.useRealTimers()
    }
  })

  it('shows "Starting Claude…" before the first page', () => {
    settings.data.preferences.aiEnabled = true
    generationRuns.update('session-1', { status: 'running', done: 0, total: 5 })
    const { getByText } = render(StatusBar, { props: { session: fakeSession() } })
    expect(getByText(/Starting Claude…/)).toBeTruthy()
  })

  it('shows "Starting Codex…" for Codex', () => {
    settings.data.preferences.aiEnabled = true
    settings.data.preferences.aiCli = 'codex'
    generationRuns.update('session-1', { status: 'running', done: 0, total: 5 })
    const { getByText } = render(StatusBar, { props: { session: fakeSession() } })
    expect(getByText(/Starting Codex…/)).toBeTruthy()
  })

  it('"Starting Claude…" gives way to "Explaining 0/5" after 3 s, even while progress updates', async () => {
    vi.useFakeTimers()
    try {
      settings.data.preferences.aiEnabled = true
      generationRuns.update('session-1', { status: 'running', done: 0, total: 5 })
      const { getByText } = render(StatusBar, { props: { session: fakeSession() } })
      await vi.advanceTimersByTimeAsync(2000)
      // Another update of the same run does not restart the start-up time.
      generationRuns.update('session-1', { total: 6 })
      await vi.advanceTimersByTimeAsync(900)
      expect(getByText(/Starting Claude…/)).toBeTruthy()
      await vi.advanceTimersByTimeAsync(100)
      expect(getByText(/Explaining 0\/6/)).toBeTruthy()
    } finally {
      vi.useRealTimers()
    }
  })

  it('a new run starts with "Starting Claude…" again', async () => {
    vi.useFakeTimers()
    try {
      settings.data.preferences.aiEnabled = true
      generationRuns.update('session-1', { status: 'running', done: 0, total: 5 })
      const { getByText } = render(StatusBar, { props: { session: fakeSession() } })
      await vi.advanceTimersByTimeAsync(3000)
      expect(getByText(/Explaining 0\/5/)).toBeTruthy()
      generationRuns.update('session-1', { status: 'preparing' })
      await vi.advanceTimersByTimeAsync(0)
      generationRuns.update('session-1', { status: 'running' })
      await vi.advanceTimersByTimeAsync(0)
      expect(getByText(/Starting Claude…/)).toBeTruthy()
    } finally {
      vi.useRealTimers()
    }
  })

  it('shows Preparing pages 3/10 with Cancel', async () => {
    settings.data.preferences.aiEnabled = true
    const controller = new AbortController()
    generationRuns.update('session-1', { status: 'preparing', done: 3, total: 10, controller })
    const { getByText, getByRole } = render(StatusBar, { props: { session: fakeSession() } })
    expect(getByText('Preparing pages 3/10')).toBeTruthy()
    await fireEvent.click(getByRole('button', { name: 'Cancel explanations' }))
    expect(controller.signal.aborted).toBe(true)
  })

  it('shows "Explaining 2/5" with Cancel', async () => {
    settings.data.preferences.aiEnabled = true
    const controller = new AbortController()
    generationRuns.update('session-1', { status: 'running', done: 2, total: 5, controller })
    const { getByText, getByRole } = render(StatusBar, { props: { session: fakeSession() } })
    expect(getByText(/Explaining 2\/5/)).toBeTruthy()
    await fireEvent.click(getByRole('button', { name: 'Cancel explanations' }))
    expect(controller.signal.aborted).toBe(true)
  })

  it('the show/hide toggle appears with explanations and hides them all', async () => {
    const s = fakeSession({ explanations: [ex] } as never)
    const { getByRole } = render(StatusBar, { props: { session: s } })
    await fireEvent.click(getByRole('button', { name: 'Hide explanations' }))
    expect(s.explanationsHidden).toBe(true)
  })

  it('has no show/hide toggle without explanations', () => {
    const { queryByRole } = render(StatusBar, { props: { session: fakeSession() } })
    expect(queryByRole('button', { name: /explanations/ })).toBeNull()
  })
})
