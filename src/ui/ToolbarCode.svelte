<script lang="ts">
  import { writeClipboardText } from '../core/ipc/clipboard'
  import { toolRegistry, type ToolRegistry } from '../core/registry/tools'
  import type { SettingsStore } from '../core/settings/settings.svelte'
  import type { PresetTool } from '../core/settings/toolPresets'
  import { decodeToolbarCode, encodeToolbarCode } from '../core/settings/toolbarCode'
  import { findTool } from '../toolbar/activeTool.svelte'
  import { toasts } from './toasts.svelte'
  import { tick } from 'svelte'

  // Settings → Toolbar: share the toolbar as a code (#25). Copy puts it on
  // the clipboard; a pasted code shows its tools first and replaces the
  // toolbar only on request, with an undo, like a preset. The clipboard is
  // never read by the app: the user pastes into the box.
  let { store, registry = toolRegistry }: { store: SettingsStore; registry?: ToolRegistry } = $props()

  let code = $state('')
  /** The pasted code's tools; null while the box is empty or the text is not a code. */
  let tools = $state<PresetTool[] | null>(null)
  let invalid = $state(false)
  /** Counts decodes, so only the latest text's result is shown (decoding is async). */
  let request = 0
  let textarea: HTMLTextAreaElement | undefined = $state()
  let actions: HTMLDivElement | undefined = $state()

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
    Copy your toolbar as a code to use it on another PC or send it to someone. Paste a code below to see its tools
    before using them.
  </span>
</div>
<div class="share">
  <button type="button" class="button" onclick={copy}>Copy toolbar code</button>
  <textarea
    aria-label="Paste a toolbar code"
    placeholder="Paste a toolbar code (jpdf1:…)"
    rows="1"
    spellcheck="false"
    autocomplete="off"
    bind:value={code}
    bind:this={textarea}
    {oninput}
  ></textarea>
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
  textarea {
    box-sizing: border-box;
    width: 100%;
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
