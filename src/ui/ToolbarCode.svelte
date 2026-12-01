<script lang="ts">
  import { open as openDialog, save as saveDialog } from '@tauri-apps/plugin-dialog'
  import { setDropTarget } from '../app/fileOpening'
  import { pathExists, readToolbarFile, writeToolbarFile } from '../core/ipc/api'
  import { writeClipboardText } from '../core/ipc/clipboard'
  import { toolRegistry, type ToolRegistry } from '../core/registry/tools'
  import type { SettingsStore } from '../core/settings/settings.svelte'
  import type { PresetTool } from '../core/settings/toolPresets'
  import {
    decodeToolbarCode,
    encodeToolbarCode,
    TOOLBAR_FILE_EXTENSION,
    toolbarFilePaths,
  } from '../core/settings/toolbarCode'
  import { fileNameOf } from '../core/session/session.svelte'
  import { findTool } from '../toolbar/activeTool.svelte'
  import { toasts } from './toasts.svelte'
  import { onMount, tick } from 'svelte'

  // Settings → Toolbar: share the toolbar as a code (#25). Copy puts it on
  // the clipboard; a pasted code shows its tools first and replaces the
  // toolbar only on request, with an undo, like a preset. The clipboard is
  // never read by the app: the user pastes into the box. A toolbar file
  // (#243) holds the same code: saving writes it, opening or dropping one
  // puts its text into the box, and the rest is the pasted code's flow.
  let { store, registry = toolRegistry }: { store: SettingsStore; registry?: ToolRegistry } = $props()

  let code = $state('')
  /** The pasted code's tools; null while the box is empty or the text is not a code. */
  let tools = $state<PresetTool[] | null>(null)
  let invalid = $state(false)
  /** Counts decodes, so only the latest text's result is shown (decoding is async). */
  let request = 0
  let textarea: HTMLTextAreaElement | undefined = $state()
  let actions: HTMLDivElement | undefined = $state()
  /** A toolbar file is being dragged over the window: the box shows where it goes. */
  let dropping = $state(false)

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
      await writeClipboardText(await encodeToolbarCode($state.snapshot(store.data.toolbar)))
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
      await writeToolbarFile(path, await encodeToolbarCode($state.snapshot(store.data.toolbar)))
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
    tools = null
    invalid = true
  }

  async function oninput() {
    const id = ++request
    if (!code.trim()) {
      tools = null
      invalid = false
      return
    }
    const decoded = await decodeToolbarCode(code, registry)
    if (id !== request) return
    const appeared = tools === null && decoded !== null
    tools = decoded
    invalid = decoded === null
    if (appeared) revealActions()
  }

  // A pasted code's preview and buttons can land below the dialog's fold:
  // scroll just enough to show them, once, when the preview appears.
  async function revealActions() {
    await tick()
    const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false
    actions?.scrollIntoView?.({ block: 'nearest', behavior: reduce ? 'auto' : 'smooth' })
  }

  function clear() {
    request++
    code = ''
    tools = null
    invalid = false
  }

  function replace() {
    if (!tools) return
    const previous = store.applyPreset({ id: 'code', name: '', description: '', toolbar: tools })
    clear()
    toasts.show('Toolbar replaced from code', 'info', { label: 'Undo', run: () => store.restoreToolbar(previous) })
  }
</script>

<div class="text intro">
  <span class="label">Share your toolbar</span>
  <span class="hint">
    Copy your toolbar as a code or save it as a file to use it on another PC or send it to someone. Paste a code or
    open a file below to see its tools before using them.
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
  {#if tools}
    <ul class="preview" role="list" aria-label="Toolbar in the code">
      {#each tools as t, i (i)}
        <!-- As the toolbar will show it: an AI tool stays hidden while AI is off (it's kept, and shows once AI is on). -->
        {@const def = findTool(registry, t.type, store.data.preferences)}
        {#if def}
          <li aria-label={def.displayName} title={def.displayName}><def.Icon settings={t.settings} size={20} /></li>
        {/if}
      {/each}
    </ul>
    <div class="actions" bind:this={actions}>
      <button type="button" class="button primary" onclick={replace}>Replace my toolbar</button>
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
