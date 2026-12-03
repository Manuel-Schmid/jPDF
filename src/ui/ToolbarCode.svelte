<script lang="ts">
  import { open as openDialog, save as saveDialog } from '@tauri-apps/plugin-dialog'
  import { setDropTarget } from '../app/fileOpening'
  import { pathExists, readToolbarFile, writeToolbarFile } from '../core/ipc/api'
  import { writeClipboardText } from '../core/ipc/clipboard'
  import { toolRegistry, type ToolRegistry } from '../core/registry/tools'
  import type { PaletteKey, SettingsStore } from '../core/settings/settings.svelte'
  import {
    decodeToolbarCode,
    encodeToolbarCode,
    TOOLBAR_FILE_EXTENSION,
    toolbarFilePaths,
    type SharedToolbar,
  } from '../core/settings/toolbarCode'
  import { fileNameOf } from '../core/session/session.svelte'
  import { findTool } from '../toolbar/activeTool.svelte'
  import { rgbToHex } from './color'
  import { toasts } from './toasts.svelte'
  import { onMount, tick } from 'svelte'

  // Settings → Toolbar: share the toolbar and the colour palettes (#294) as
  // a code (#25). Copy puts it on the clipboard; a pasted code shows what it
  // holds first and replaces the user's toolbar and palettes only on request,
  // with an undo, like a preset. The clipboard is never read by the app: the
  // user pastes into the box. A toolbar file (#243) holds the same code:
  // saving writes it, opening or dropping one puts its text into the box, and
  // the rest is the pasted code's flow.
  let { store, registry = toolRegistry }: { store: SettingsStore; registry?: ToolRegistry } = $props()

  const PALETTE_LABELS: { key: PaletteKey; label: string }[] = [
    { key: 'penPalette', label: 'Pen colours' },
    { key: 'markerPalette', label: 'Marker colours' },
  ]

  let code = $state('')
  /** What the pasted code holds; null while the box is empty or the text is not a code. */
  let shared = $state.raw<SharedToolbar | null>(null)
  /** The code's palettes as the preview lists them (none in older codes). */
  const palettes = $derived(
    PALETTE_LABELS.flatMap(({ key, label }) => {
      const colors = shared?.palettes[key]
      return colors ? [{ label, colors: colors.map(rgbToHex) }] : []
    }),
  )
  let invalid = $state(false)
  /** Counts decodes, so only the latest text's result is shown (decoding is async). */
  let request = 0
  let textarea: HTMLTextAreaElement | undefined = $state()
  /** A toolbar file is being dragged over the window: the box shows where it goes. */
  let dropping = $state(false)

  /** The code for the current toolbar and palettes: what Copy and Save share. */
  function currentCode(): Promise<string> {
    const { penPalette, markerPalette } = store.data.preferences
    return encodeToolbarCode($state.snapshot(store.data.toolbar), $state.snapshot({ penPalette, markerPalette }))
  }

  const FILE_FILTERS = [{ name: 'JuliePDF toolbar', extensions: [TOOLBAR_FILE_EXTENSION] }]

  // While this section is open, a dropped toolbar file loads here (drops
  // arrive window-wide); dropped PDFs still open as usual.
  onMount(() =>
    setDropTarget((paths) => void loadFile(paths[0]), {
      accepts: toolbarFilePaths,
      onDrag: (active) => (dropping = active),
    }),
  )

  // The box grows with its text (one line when empty, the whole code once
  // pasted) up to its CSS max-height, then scrolls. Measured, not
  // `field-sizing: content`, which older WebKit (macOS) lacks.
  $effect(() => {
    void code
    if (!textarea) return
    textarea.style.height = 'auto'
    textarea.style.height = `${textarea.scrollHeight + textarea.offsetHeight - textarea.clientHeight}px`
  })

  async function copy() {
    try {
      await writeClipboardText(await currentCode())
      toasts.show('Toolbar code copied')
    } catch (e) {
      console.error('Could not copy the toolbar code', e)
      toasts.show('Could not copy the toolbar code', 'error')
    }
  }

  async function saveFile() {
    try {
      let path = await saveDialog({ defaultPath: `My_JuliePDF_toolbar.${TOOLBAR_FILE_EXTENSION}`, filters: FILE_FILTERS })
      if (!path) return
      // The dialog adds the extension on Windows; elsewhere it may not.
      if (toolbarFilePaths([path]).length === 0) {
        path += `.${TOOLBAR_FILE_EXTENSION}`
        if (await pathExists(path).catch(() => true)) {
          toasts.show(`${fileNameOf(path)} already exists. Choose it in the dialog to replace it.`, 'error')
          return
        }
      }
      await writeToolbarFile(path, await currentCode())
      toasts.show(`Toolbar saved to ${fileNameOf(path)}`)
    } catch (e) {
      console.error('Could not save the toolbar file', e)
      toasts.show('Could not save the toolbar file', 'error')
    }
  }

  async function openFile() {
    const picked = await openDialog({ multiple: false, directory: false, filters: FILE_FILTERS })
    if (typeof picked === 'string') await loadFile(picked)
  }

  /** Puts a toolbar file's text into the box, as if it were pasted. */
  async function loadFile(path: string) {
    let text: string | null
    try {
      text = await readToolbarFile(path)
    } catch (e) {
      console.error(`Could not open ${path}`, e)
      toasts.show(`Could not open ${fileNameOf(path)}`, 'error')
      return
    }
    code = text?.trim() ?? ''
    if (code) return oninput()
    // Too big, not text, or empty: not a code, whatever was in the box.
    request++
    shared = null
    invalid = true
  }

  async function oninput() {
    const id = ++request
    if (!code.trim()) {
      shared = null
      invalid = false
      return
    }
    const decoded = await decodeToolbarCode(code, registry)
    if (id !== request) return
    const appeared = shared === null && decoded !== null
    shared = decoded
    invalid = decoded === null
    if (appeared) revealPreview()
  }

  // A pasted code's preview and buttons can land below the dialog's fold.
  // They are the last thing in the settings tab: scroll it to its end, once,
  // when the preview appears.
  async function revealPreview() {
    await tick()
    const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false
    const panel = textarea?.closest('[role="tabpanel"]')
    panel?.scrollTo?.({ top: panel.scrollHeight, behavior: reduce ? 'auto' : 'smooth' })
  }

  function clear() {
    request++
    code = ''
    shared = null
    invalid = false
  }

  function replace() {
    if (!shared) return
    const message = palettes.length ? 'Toolbar and colours replaced from code' : 'Toolbar replaced from code'
    const previous = store.applyPreset({ id: 'code', name: '', description: '', toolbar: shared.toolbar }, shared.palettes)
    clear()
    toasts.show(message, 'info', { label: 'Undo', run: () => store.restoreToolbar(previous) })
  }
</script>

<div class="text intro">
  <span class="label">Share your toolbar</span>
  <span class="hint">
    Copy your toolbar and colour palettes as a code or save them as a file to use them on another PC or send them to
    someone. Paste a code or open a file below to see its tools and colours before using them.
  </span>
</div>
<div class="share">
  <div class="buttons">
    <button type="button" class="button" onclick={copy}>Copy toolbar code</button>
    <button type="button" class="button" onclick={saveFile}>Save as file…</button>
  </div>
  <div class="field">
    <textarea
      class:dropping
      aria-label="Paste a toolbar code"
      placeholder="Paste a toolbar code or drop a .{TOOLBAR_FILE_EXTENSION} file"
      rows="1"
      spellcheck="false"
      autocomplete="off"
      bind:value={code}
      bind:this={textarea}
      {oninput}
    ></textarea>
    <button type="button" class="button" onclick={openFile}>Open file…</button>
  </div>
  {#if shared}
    <ul class="preview" role="list" aria-label="Toolbar in the code">
      {#each shared.toolbar as t, i (i)}
        <!-- As the toolbar will show it: an AI tool stays hidden while AI is off (it's kept, and shows once AI is on). -->
        {@const def = findTool(registry, t.type, store.data.preferences)}
        {#if def}
          <li aria-label={def.displayName} title={def.displayName}><def.Icon settings={t.settings} size={20} /></li>
        {/if}
      {/each}
    </ul>
    {#if palettes.length}
      <div class="palettes">
        {#each palettes as p (p.label)}
          <span class="hint">{p.label}</span>
          <ul class="colors" role="list" aria-label="{p.label} in the code">
            {#each p.colors as hex, i (i)}
              <li aria-label={hex} title={hex} style:background={hex}></li>
            {/each}
          </ul>
        {/each}
      </div>
    {/if}
    <div class="actions">
      <button type="button" class="button primary" onclick={replace}>
        {palettes.length ? 'Replace my toolbar and colours' : 'Replace my toolbar'}
      </button>
      <button type="button" class="button" onclick={clear}>Cancel</button>
    </div>
  {:else if invalid}
    <p class="error" role="status">This isn’t a toolbar code</p>
  {/if}
</div>

<style>
  .text {
    display: grid;
    gap: 3px;
    min-width: 0;
  }
  /* Below the preset list: the separator the dialog draws between sections (`.row + .intro`). */
  .intro {
    margin-top: 6px;
    padding: 16px 0 10px;
    border-top: 1px solid var(--separator);
  }
  .label {
    color: var(--text-strong);
  }
  .hint {
    color: var(--text-muted);
    font-size: var(--font-size-dialog-hint);
    line-height: 1.4;
  }
  .share {
    display: grid;
    gap: 10px;
    justify-items: start;
  }
  .buttons {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
  }
  .field {
    display: flex;
    align-items: flex-start;
    gap: 8px;
    width: 100%;
  }
  textarea {
    box-sizing: border-box;
    flex: 1;
    min-width: 0;
    padding: 6px 10px;
    border: 1px solid var(--border);
    border-radius: var(--radius-sm);
    background: var(--bg);
    color: var(--text-strong);
    font: inherit;
    font-family: ui-monospace, Consolas, monospace;
    font-size: var(--font-size-dialog-hint);
    line-height: 1.4;
    max-height: calc(8lh + 14px);
    resize: none;
    overflow-y: auto;
  }
  textarea:focus {
    outline: none;
    border-color: var(--accent);
  }
  textarea.dropping {
    border-style: dashed;
    border-color: var(--accent);
    background: var(--accent-soft);
  }
  .preview {
    display: flex;
    flex-wrap: wrap;
    gap: 4px;
    margin: 0;
    padding: 6px;
    border: 1px solid var(--border);
    border-radius: var(--radius-md);
    list-style: none;
  }
  .preview li {
    display: grid;
    place-items: center;
    width: 32px;
    height: 32px;
    color: var(--text);
  }
  .palettes {
    display: grid;
    grid-template-columns: auto auto;
    align-items: center;
    gap: 8px 12px;
  }
  .colors {
    display: flex;
    gap: 6px;
    margin: 0;
    padding: 0;
    list-style: none;
  }
  .colors li {
    width: 18px;
    height: 18px;
    border-radius: 50%;
    /* Hairline ring keeps black visible in the dark theme and white in the light one. */
    box-shadow: inset 0 0 0 1px var(--border);
  }
  .actions {
    display: flex;
    gap: 8px;
  }
  .button {
    padding: 6px 14px;
    border: 1px solid var(--border);
    border-radius: var(--radius-sm);
    background: var(--surface-hover);
    color: var(--text-strong);
    font: inherit;
    white-space: nowrap;
    cursor: pointer;
    transition: background var(--transition), border-color var(--transition);
  }
  .button:hover {
    border-color: var(--text-muted);
  }
  .button.primary {
    border-color: var(--accent);
  }
  .error {
    margin: 0;
    color: var(--danger);
    font-size: var(--font-size-dialog-hint);
  }
</style>
