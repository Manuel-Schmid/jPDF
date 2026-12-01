import { fireEvent, render, screen, waitFor, within } from '@testing-library/svelte'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createToolRegistry, type ToolDefinition } from '../../src/core/registry/tools'
import { SettingsStore } from '../../src/core/settings/settings.svelte'
import { TOOL_PRESETS } from '../../src/core/settings/toolPresets'
import { decodeToolbarCode, encodeToolbarCode } from '../../src/core/settings/toolbarCode'
import { eraserTool } from '../../src/tools/eraser'
import { lassoTool } from '../../src/tools/lasso'
import { markerTool } from '../../src/tools/marker'
import { penTool } from '../../src/tools/pen'
import { selectTool } from '../../src/tools/select'
import { shapeTool } from '../../src/tools/shape'
import { textTool } from '../../src/tools/text'
import { strikeoutTool, underlineTool } from '../../src/tools/textline'
import ToolbarCode from '../../src/ui/ToolbarCode.svelte'
import { toasts } from '../../src/ui/toasts.svelte'

const clipboard = vi.hoisted(() => ({ writeClipboardText: vi.fn(async (_t: string) => {}) }))
vi.mock('../../src/core/ipc/clipboard', () => clipboard)

const ALL_TOOLS = [
  selectTool, lassoTool, penTool, eraserTool, markerTool, underlineTool, strikeoutTool, textTool, shapeTool,
] as ToolDefinition[]

function registry() {
  const r = createToolRegistry()
  for (const d of ALL_TOOLS) r.register(d)
  return r
}

function setup() {
  const reg = registry()
  const store = new SettingsStore({ load: async () => null, save: async () => {} }, reg)
  render(ToolbarCode, { props: { store, registry: reg } })
  return { store, reg }
}

const box = () => screen.getByRole('textbox', { name: 'Paste a toolbar code' })
const paste = (text: string) => fireEvent.input(box(), { target: { value: text } })
const types = (toolbar: { type: string }[]) => toolbar.map((t) => t.type)
const sketching = TOOL_PRESETS.find((p) => p.id === 'sketching')!

beforeEach(() => {
  clipboard.writeClipboardText.mockClear()
  for (const t of [...toasts.items]) toasts.dismiss(t.id)
})

describe('ToolbarCode', () => {
  it('copies the toolbar as a code', async () => {
    const { store, reg } = setup()
    await fireEvent.click(screen.getByRole('button', { name: 'Copy toolbar code' }))
    await waitFor(() => expect(clipboard.writeClipboardText).toHaveBeenCalledOnce())
    const tools = await decodeToolbarCode(clipboard.writeClipboardText.mock.calls[0][0], reg)
    expect(types(tools!)).toEqual(types(store.data.toolbar))
    expect(toasts.items.at(-1)?.message).toBe('Toolbar code copied')
  })

  it('says so when the clipboard cannot be written', async () => {
    setup()
    clipboard.writeClipboardText.mockRejectedValueOnce(new Error('denied'))
    vi.spyOn(console, 'error').mockImplementationOnce(() => {})
    await fireEvent.click(screen.getByRole('button', { name: 'Copy toolbar code' }))
    await waitFor(() => expect(toasts.items.at(-1)?.message).toBe('Could not copy the toolbar code'))
    expect(toasts.items.at(-1)?.kind).toBe('error')
  })

  it('previews the tools in a pasted code', async () => {
    setup()
    await paste(await encodeToolbarCode(sketching.toolbar))
    const preview = await screen.findByRole('list', { name: 'Toolbar in the code' })
    expect(within(preview).getAllByRole('listitem')).toHaveLength(sketching.toolbar.length)
    expect(within(preview).getAllByRole('listitem')[0].getAttribute('aria-label')).toBe('Select')
    expect(screen.getByRole('button', { name: 'Replace my toolbar' })).toBeTruthy()
  })

  it('scrolls the preview buttons into view once, when the preview appears', async () => {
    const scroll = vi.fn()
    Element.prototype.scrollIntoView = scroll
    try {
      setup()
      const code = await encodeToolbarCode(sketching.toolbar)
      await paste(code)
      const replace = await screen.findByRole('button', { name: 'Replace my toolbar' })
      await waitFor(() => expect(scroll).toHaveBeenCalledOnce())
      expect(scroll.mock.contexts[0]).toBe(replace.parentElement)
      expect(scroll.mock.calls[0][0]).toMatchObject({ block: 'nearest' })
      // Editing a code that stays valid does not scroll again.
      await paste(code + ' ')
      await new Promise((r) => setTimeout(r, 50))
      expect(scroll).toHaveBeenCalledOnce()
    } finally {
      delete (Element.prototype as { scrollIntoView?: unknown }).scrollIntoView
    }
  })

  it('says when the text is not a code', async () => {
    setup()
    await paste('hello')
    expect(await screen.findByText('This isn’t a toolbar code')).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Replace my toolbar' })).toBeNull()
  })

  it('shows nothing for an empty box', async () => {
    setup()
    await paste('hello')
    await screen.findByText('This isn’t a toolbar code')
    await paste('   ')
    await waitFor(() => expect(screen.queryByText('This isn’t a toolbar code')).toBeNull())
  })

  it('replaces the toolbar, with an undo', async () => {
    const { store } = setup()
    const before = types(store.data.toolbar)
    await paste(await encodeToolbarCode(sketching.toolbar))
    await fireEvent.click(await screen.findByRole('button', { name: 'Replace my toolbar' }))
    expect(types(store.data.toolbar)).toEqual(types(sketching.toolbar))
    expect((box() as HTMLTextAreaElement).value).toBe('')
    expect(screen.queryByRole('list', { name: 'Toolbar in the code' })).toBeNull()
    const toast = toasts.items.at(-1)!
    expect(toast.message).toBe('Toolbar replaced from code')
    toast.action!.run()
    expect(types(store.data.toolbar)).toEqual(before)
  })

  it('cancel clears the box and leaves the toolbar alone', async () => {
    const { store } = setup()
    const before = types(store.data.toolbar)
    await paste(await encodeToolbarCode(sketching.toolbar))
    await fireEvent.click(await screen.findByRole('button', { name: 'Cancel' }))
    expect((box() as HTMLTextAreaElement).value).toBe('')
    expect(screen.queryByRole('list', { name: 'Toolbar in the code' })).toBeNull()
    expect(types(store.data.toolbar)).toEqual(before)
  })

  it('shows the result of the latest text only', async () => {
    setup()
    const code = await encodeToolbarCode(sketching.toolbar)
    paste(code)
    await paste('hello')
    expect(await screen.findByText('This isn’t a toolbar code')).toBeTruthy()
    // Let the earlier, valid decode finish: it must not bring the preview back.
    await new Promise((r) => setTimeout(r, 50))
    expect(screen.queryByRole('list', { name: 'Toolbar in the code' })).toBeNull()
  })
})
