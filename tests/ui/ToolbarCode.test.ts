// @vitest-environment jsdom
import { fireEvent, render, screen, waitFor, within } from '@testing-library/svelte'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createToolRegistry, type ToolDefinition } from '../../src/core/registry/tools'
import type { RGB } from '../../src/core/session/model'
import { SettingsStore } from '../../src/core/settings/settings.svelte'
import { TOOL_PRESETS } from '../../src/core/settings/toolPresets'
import { decodeToolbarCode, encodeToolbarCode } from '../../src/core/settings/toolbarCode'
import { eraserTool } from '../../src/tools/eraser'
import { laserTool } from '../../src/tools/laser'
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

type DropOptions = { accepts: (paths: readonly string[]) => string[]; onDrag: (active: boolean) => void }
const h = vi.hoisted(() => ({
  saved: null as string | null,
  picked: null as string | null,
  files: new Map<string, string | null>(),
  existing: new Set<string>(),
  written: [] as [string, string][],
  writeFails: false,
  drop: null as null | { drop: (paths: string[]) => void; options: DropOptions },
  released: 0,
  replace: false,
  asked: [] as string[],
}))
vi.mock('@tauri-apps/plugin-dialog', () => ({
  save: vi.fn(async () => h.saved),
  open: vi.fn(async () => h.picked),
}))
vi.mock('../../src/core/ipc/api', async (orig) => ({
  ...(await orig<typeof import('../../src/core/ipc/api')>()),
  pathExists: async (p: string) => h.existing.has(p),
  writeToolbarFile: async (path: string, code: string) => {
    if (h.writeFails) throw { code: 'Locked', message: path }
    h.written.push([path, code])
  },
  readToolbarFile: async (path: string) => {
    if (!h.files.has(path)) throw { code: 'NotFound', message: path }
    return h.files.get(path)!
  },
}))
vi.mock('../../src/ui/ConfirmDialog.svelte', () => ({
  confirmAction: async (message: string) => {
    h.asked.push(message)
    return h.replace
  },
}))
vi.mock('../../src/app/fileOpening', () => ({
  setDropTarget: (drop: (paths: string[]) => void, options: DropOptions) => {
    h.drop = { drop, options }
    return () => h.released++
  },
}))

const ALL_TOOLS = [
  selectTool, lassoTool, penTool, eraserTool, markerTool, underlineTool, strikeoutTool, textTool, shapeTool, laserTool,
] as ToolDefinition[]

function registry() {
  const r = createToolRegistry()
  for (const d of ALL_TOOLS) r.register(d)
  return r
}

function setup() {
  const reg = registry()
  const store = new SettingsStore({ load: async () => null, save: async () => {} }, reg)
  const view = render(ToolbarCode, { props: { store, registry: reg } })
  return { store, reg, view }
}

const box = () => screen.getByRole('textbox', { name: 'Paste a toolbar code' })
const paste = (text: string) => fireEvent.input(box(), { target: { value: text } })
const types = (toolbar: { type: string }[]) => toolbar.map((t) => t.type)
const presenting = TOOL_PRESETS.find((p) => p.id === 'presenting')!

beforeEach(() => {
  clipboard.writeClipboardText.mockClear()
  h.saved = h.picked = null
  h.files.clear()
  h.existing.clear()
  h.replace = false
  h.asked = []
  h.written = []
  h.writeFails = false
  h.drop = null
  h.released = 0
  for (const t of [...toasts.items]) toasts.dismiss(t.id)
})

describe('ToolbarCode', () => {
  it('copies the toolbar as a code', async () => {
    const { store, reg } = setup()
    await fireEvent.click(screen.getByRole('button', { name: 'Copy toolbar code' }))
    await waitFor(() => expect(clipboard.writeClipboardText).toHaveBeenCalledOnce())
    const shared = await decodeToolbarCode(clipboard.writeClipboardText.mock.calls[0][0], reg)
    expect(types(shared!.toolbar)).toEqual(types(store.data.toolbar))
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
    await paste(await encodeToolbarCode(presenting.toolbar))
    const preview = await screen.findByRole('list', { name: 'Toolbar in the code' })
    expect(within(preview).getAllByRole('listitem')).toHaveLength(presenting.toolbar.length)
    expect(within(preview).getAllByRole('listitem')[0].getAttribute('aria-label')).toBe('Select')
    expect(screen.getByRole('button', { name: 'Replace my toolbar' })).toBeTruthy()
  })

  it('scrolls the settings tab to its end once, when the preview appears', async () => {
    const { view } = setup()
    const panel = view.container
    panel.setAttribute('role', 'tabpanel')
    Object.defineProperty(panel, 'scrollHeight', { value: 1135 })
    const scroll = vi.fn()
    panel.scrollTo = scroll
    const code = await encodeToolbarCode(presenting.toolbar)
    await paste(code)
    await screen.findByRole('button', { name: 'Replace my toolbar' })
    await waitFor(() => expect(scroll).toHaveBeenCalledOnce())
    expect(scroll.mock.calls[0][0]).toMatchObject({ top: 1135 })
    // Editing a code that stays valid does not scroll again.
    await paste(code + ' ')
    await new Promise((r) => setTimeout(r, 50))
    expect(scroll).toHaveBeenCalledOnce()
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
    await paste(await encodeToolbarCode(presenting.toolbar))
    await fireEvent.click(await screen.findByRole('button', { name: 'Replace my toolbar' }))
    expect(types(store.data.toolbar)).toEqual(types(presenting.toolbar))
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
    await paste(await encodeToolbarCode(presenting.toolbar))
    await fireEvent.click(await screen.findByRole('button', { name: 'Cancel' }))
    expect((box() as HTMLTextAreaElement).value).toBe('')
    expect(screen.queryByRole('list', { name: 'Toolbar in the code' })).toBeNull()
    expect(types(store.data.toolbar)).toEqual(before)
  })

  it('shows the result of the latest text only', async () => {
    setup()
    const code = await encodeToolbarCode(presenting.toolbar)
    paste(code)
    await paste('hello')
    expect(await screen.findByText('This isn’t a toolbar code')).toBeTruthy()
    // Let the earlier, valid decode finish: it must not bring the preview back.
    await new Promise((r) => setTimeout(r, 50))
    expect(screen.queryByRole('list', { name: 'Toolbar in the code' })).toBeNull()
  })

  describe('colour palettes', () => {
    const palettes = {
      penPalette: Array.from({ length: 6 }, () => [1, 0, 0] as RGB),
      markerPalette: Array.from({ length: 6 }, () => [0, 1, 0] as RGB),
    }
    const palettesOf = (store: SettingsStore) => {
      const { penPalette, markerPalette } = store.data.preferences
      return JSON.parse(JSON.stringify({ penPalette, markerPalette }))
    }

    it('says that they are shared too', () => {
      setup()
      expect(screen.getByText(/colour palettes/)).toBeTruthy()
    })

    it('are in the copied code and the saved file', async () => {
      const { store, reg } = setup()
      store.setPaletteColor('penPalette', 2, [0.2, 0.4, 0.6])
      store.setPaletteColor('markerPalette', 0, [0.6, 0.4, 0.2])
      await fireEvent.click(screen.getByRole('button', { name: 'Copy toolbar code' }))
      await waitFor(() => expect(clipboard.writeClipboardText).toHaveBeenCalledOnce())
      h.saved = 'C:/mine.jpdftoolbar'
      await fireEvent.click(screen.getByRole('button', { name: 'Save as file…' }))
      await waitFor(() => expect(h.written).toHaveLength(1))
      for (const code of [clipboard.writeClipboardText.mock.calls[0][0], h.written[0][1]]) {
        expect((await decodeToolbarCode(code, reg))!.palettes).toEqual(palettesOf(store))
      }
    })

    it('are previewed, and replaced and restored with the toolbar', async () => {
      const { store } = setup()
      const before = palettesOf(store)
      await paste(await encodeToolbarCode(presenting.toolbar, palettes))
      const pen = await screen.findByRole('list', { name: 'Pen colours in the code' })
      expect(within(pen).getAllByRole('listitem').map((i) => i.getAttribute('aria-label'))).toEqual(Array(6).fill('#ff0000'))
      expect(screen.getByRole('list', { name: 'Marker colours in the code' })).toBeTruthy()
      expect(palettesOf(store)).toEqual(before)
      await fireEvent.click(screen.getByRole('button', { name: 'Replace my toolbar and colours' }))
      expect(palettesOf(store)).toEqual(palettes)
      expect(screen.queryByRole('list', { name: 'Pen colours in the code' })).toBeNull()
      const toast = toasts.items.at(-1)!
      expect(toast.message).toBe('Toolbar and colours replaced from code')
      toast.action!.run()
      expect(palettesOf(store)).toEqual(before)
    })

    it('stay as they are with a code that has none, also on undo', async () => {
      const { store } = setup()
      store.setPaletteColor('penPalette', 2, [0.2, 0.4, 0.6])
      const before = palettesOf(store)
      await paste(await encodeToolbarCode(presenting.toolbar))
      await fireEvent.click(await screen.findByRole('button', { name: 'Replace my toolbar' }))
      expect(palettesOf(store)).toEqual(before)
      store.setPaletteColor('penPalette', 2, [0, 0, 0])
      const changed = palettesOf(store)
      toasts.items.at(-1)!.action!.run()
      expect(palettesOf(store)).toEqual(changed)
    })
  })

  describe('toolbar files', () => {
    it('saves the toolbar code to the picked file', async () => {
      const { store, reg } = setup()
      h.saved = 'C:\\Users\\me\\mine.jpdftoolbar'
      await fireEvent.click(screen.getByRole('button', { name: 'Save as file…' }))
      await waitFor(() => expect(h.written).toHaveLength(1))
      const [path, code] = h.written[0]
      expect(path).toBe(h.saved)
      expect(types((await decodeToolbarCode(code, reg))!.toolbar)).toEqual(types(store.data.toolbar))
      expect(toasts.items.at(-1)?.message).toBe('Toolbar saved to mine.jpdftoolbar')
      const { save } = await import('@tauri-apps/plugin-dialog')
      expect(vi.mocked(save).mock.calls.at(-1)?.[0]).toMatchObject({
        defaultPath: 'My_JuliePDF_toolbar.jpdftoolbar',
        filters: [{ extensions: ['jpdftoolbar'] }],
      })
    })

    it('does nothing when the save dialog is cancelled', async () => {
      setup()
      await fireEvent.click(screen.getByRole('button', { name: 'Save as file…' }))
      await new Promise((r) => setTimeout(r, 20))
      expect(h.written).toEqual([])
      expect(toasts.items).toHaveLength(0)
    })

    it('adds the extension the dialog left out, and asks before replacing a file it then names', async () => {
      setup()
      h.saved = '/Users/me/mine'
      await fireEvent.click(screen.getByRole('button', { name: 'Save as file…' }))
      await waitFor(() => expect(h.written.map((w) => w[0])).toEqual(['/Users/me/mine.jpdftoolbar']))
      expect(h.asked).toEqual([])
      h.existing.add('/Users/me/mine.jpdftoolbar')
      // Cancel: nothing written.
      await fireEvent.click(screen.getByRole('button', { name: 'Save as file…' }))
      await waitFor(() => expect(h.asked).toEqual(['mine.jpdftoolbar already exists. Replace it?']))
      await new Promise((r) => setTimeout(r, 20))
      expect(h.written).toHaveLength(1)
      // Replace: written there.
      h.replace = true
      await fireEvent.click(screen.getByRole('button', { name: 'Save as file…' }))
      await waitFor(() => expect(h.written).toHaveLength(2))
      expect(h.written[1][0]).toBe('/Users/me/mine.jpdftoolbar')
    })

    it('says so when the file cannot be written', async () => {
      setup()
      h.saved = 'C:/locked.jpdftoolbar'
      h.writeFails = true
      vi.spyOn(console, 'error').mockImplementationOnce(() => {})
      await fireEvent.click(screen.getByRole('button', { name: 'Save as file…' }))
      await waitFor(() => expect(toasts.items.at(-1)?.message).toBe('Could not save the toolbar file'))
    })

    it('previews an opened file like a pasted code, and replaces the toolbar on request', async () => {
      const { store } = setup()
      h.picked = 'C:/sketching.jpdftoolbar'
      h.files.set(h.picked, (await encodeToolbarCode(presenting.toolbar)) + '\n')
      await fireEvent.click(screen.getByRole('button', { name: 'Open file…' }))
      const preview = await screen.findByRole('list', { name: 'Toolbar in the code' })
      expect(within(preview).getAllByRole('listitem')).toHaveLength(presenting.toolbar.length)
      expect((box() as HTMLTextAreaElement).value.startsWith('jpdf1:')).toBe(true)
      await fireEvent.click(screen.getByRole('button', { name: 'Replace my toolbar' }))
      expect(types(store.data.toolbar)).toEqual(types(presenting.toolbar))
    })

    it('does nothing when the open dialog is cancelled', async () => {
      setup()
      await fireEvent.click(screen.getByRole('button', { name: 'Open file…' }))
      await new Promise((r) => setTimeout(r, 20))
      expect(screen.queryByText('This isn’t a toolbar code')).toBeNull()
      expect(screen.queryByRole('list', { name: 'Toolbar in the code' })).toBeNull()
    })

    it('a file that is not a code, too big or not text shows the error and keeps the toolbar', async () => {
      const { store } = setup()
      const before = types(store.data.toolbar)
      for (const content of ['hello', null, '  \n']) {
        h.picked = 'C:/bad.jpdftoolbar'
        h.files.set(h.picked, content)
        await paste('')
        await waitFor(() => expect(screen.queryByText('This isn’t a toolbar code')).toBeNull())
        await fireEvent.click(screen.getByRole('button', { name: 'Open file…' }))
        expect(await screen.findByText('This isn’t a toolbar code')).toBeTruthy()
        expect(screen.queryByRole('button', { name: 'Replace my toolbar' })).toBeNull()
      }
      expect(types(store.data.toolbar)).toEqual(before)
    })

    it('a file that cannot be read is reported', async () => {
      setup()
      h.picked = 'C:/gone.jpdftoolbar'
      vi.spyOn(console, 'error').mockImplementationOnce(() => {})
      await fireEvent.click(screen.getByRole('button', { name: 'Open file…' }))
      await waitFor(() => expect(toasts.items.at(-1)?.message).toBe('Could not open gone.jpdftoolbar'))
    })

    it('takes dropped toolbar files while shown, and highlights the box during the drag', async () => {
      const { view } = setup()
      const { drop, options } = h.drop!
      expect(options.accepts(['a.pdf', 'b.JPDFTOOLBAR', 'c.txt'])).toEqual(['b.JPDFTOOLBAR'])
      options.onDrag(true)
      await waitFor(() => expect(box().classList.contains('dropping')).toBe(true))
      options.onDrag(false)
      await waitFor(() => expect(box().classList.contains('dropping')).toBe(false))
      h.files.set('b.JPDFTOOLBAR', await encodeToolbarCode(presenting.toolbar))
      drop(['b.JPDFTOOLBAR'])
      expect(await screen.findByRole('list', { name: 'Toolbar in the code' })).toBeTruthy()
      view.unmount()
      expect(h.released).toBe(1)
    })
  })
})
