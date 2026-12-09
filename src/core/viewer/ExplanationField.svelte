<script lang="ts" module>
  /** AI for the field (only while AI features are on): regenerating this page's explanation. */
  export interface FieldAi {
    /** A generation of this document is running: this page's own ('this'), another one ('other'), or none (null). */
    running: 'this' | 'other' | null
    /** Regenerates this page's explanation, following `instruction` when given. */
    regenerate(instruction: string | null): void
    cancel(): void
  }

  /** The quick instructions of the Regenerate menu: label, and what the model is asked. */
  export const QUICK_INSTRUCTIONS: readonly { label: string; instruction: string }[] = [
    { label: 'Simpler', instruction: 'Make it simpler and easier to understand.' },
    { label: 'More detail', instruction: 'Go into more detail.' },
    { label: 'Add an example', instruction: 'Add a short concrete example.' },
    { label: 'Shorter', instruction: 'Make it shorter.' },
  ]
</script>

<script lang="ts">
  import { onDestroy, tick } from 'svelte'
  import LoaderCircle from '@lucide/svelte/icons/loader-circle'
  import PencilLine from '@lucide/svelte/icons/pencil-line'
  import RotateCw from '@lucide/svelte/icons/rotate-cw'
  import ContextMenu, { type MenuItem } from '../../ui/ContextMenu.svelte'
  import ChevronDown from '@lucide/svelte/icons/chevron-down'
  import ChevronRight from '@lucide/svelte/icons/chevron-right'
  import X from '@lucide/svelte/icons/x'
  import type { Explanation } from '../session/model'
  import { primaryModifier } from '../platform'
  import type { DocumentSession } from '../session/session.svelte'
  import { FIELD_GAP, FIELD_HEADER, NOTE_HEIGHT, TEXT_SIZE, fieldExtra, type FieldState } from './explanationLayout'

  // The explanation field under a page (or the "no text" note), positioned
  // by the Viewer at a fixed height that the page layout reserves. Typing
  // stays local; the text is committed as one undo step when the field loses
  // focus, or when save/close commits pending edits.
  //
  // During a live zoom preview the Viewer CSS-scales the pages and the
  // fields with them by `zoom`: the field's box follows its page as before,
  // and its frame inside is scaled back by 1 / zoom, so header and text keep
  // their size on screen instead of growing with the preview and jumping
  // back when the zoom is committed.
  let {
    session,
    index,
    mode,
    explanation,
    top,
    left,
    width,
    zoom = 1,
    textSize = TEXT_SIZE.initial,
    ontextsize,
    ai = null,
  }: {
    session: DocumentSession
    /** 0-based page index. */
    index: number
    mode: Exclude<FieldState, 'none'>
    explanation: Explanation | null
    top: number
    left: number
    width: number
    /** Scale of the running zoom preview relative to the committed zoom (1: none). */
    zoom?: number
    /** Size (CSS px) of the explanation text. */
    textSize?: number
    /** Makes the text of every field one step bigger (1) or smaller (-1); no buttons without it. */
    ontextsize?: (dir: 1 | -1) => void
    ai?: FieldAi | null
  } = $props()

  /** The frame's counter-scale during a zoom preview (none otherwise). */
  const frame = $derived(
    zoom === 1 ? null : { transform: `scale(${1 / zoom})`, width: `${zoom * 100}%`, height: `${zoom * 100}%` },
  )

  /** The Regenerate menu, open at the button. */
  let menu = $state<{ x: number; y: number; anchor: HTMLElement } | null>(null)
  /** Typing a custom instruction (Custom…): the header shows an input instead. */
  let asking = $state(false)
  let instruction = $state('')
  let askInput = $state<HTMLInputElement>()

  function onRegenerateClick(e: MouseEvent) {
    if (!ai) return
    if (ai.running === 'this') return ai.cancel()
    const b = e.currentTarget as HTMLElement
    const r = b.getBoundingClientRect()
    menu = menu ? null : { x: r.left, y: r.bottom, anchor: b }
  }

  function regenerate(text: string | null) {
    // What is being typed is kept first (it is what "the current explanation" means).
    commit()
    ai?.regenerate(text)
  }

  const menuItems = (): MenuItem[] => [
    { label: 'Regenerate', icon: RotateCw, run: () => regenerate(null) },
    ...QUICK_INSTRUCTIONS.map((q, k) => ({ label: q.label, separatorBefore: k === 0, run: () => regenerate(q.instruction) })),
    {
      label: 'Custom…',
      icon: PencilLine,
      separatorBefore: true,
      run: async () => {
        instruction = ''
        asking = true
        await tick()
        askInput?.focus()
      },
    },
  ]

  function onAskKeydown(e: KeyboardEvent) {
    e.stopPropagation()
    if (e.key === 'Escape') asking = false
    if (e.key === 'Enter' && instruction.trim()) {
      asking = false
      regenerate(instruction)
    }
  }

  /** Text being typed (null: not editing, show the explanation's text). */
  let draft = $state<string | null>(null)
  const text = $derived(draft ?? explanation?.text ?? '')
  const label = $derived(`Explanation of page ${index + 1}`)

  function commit() {
    const value = draft
    draft = null
    if (session.pendingEdit === commit) session.pendingEdit = null
    if (value !== null) session.editExplanation(index, value)
  }

  // Scrolled out of view (unmounted) while typing: keep what was typed.
  onDestroy(() => {
    if (draft !== null) commit()
  })

  function onfocus() {
    // Another open edit (a text box) is finished first; this one is pending now.
    session.commitPendingEdit()
    session.pendingEdit = commit
  }

  function onkeydown(e: KeyboardEvent) {
    // Undo/redo inside the text belong to the field, not to the document.
    if (primaryModifier(e) && ['z', 'y'].includes(e.key.toLowerCase())) e.stopPropagation()
    if (e.key === 'Escape') {
      e.stopPropagation()
      ;(e.currentTarget as HTMLTextAreaElement).blur()
    }
  }
</script>

<!-- An "A" with a caret up (bigger) or down (smaller), drawn like the lucide icons. -->
{#snippet textSizeIcon(dir: 1 | -1)}
  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
    <path d="M2 21 8 5l6 16M4.5 15h7" />
    <path d={dir === 1 ? 'm16 9 3-3 3 3' : 'm16 6 3 3 3-3'} />
  </svg>
{/snippet}

{#if mode === 'note'}
  <div class="slot" style:top="{top}px" style:left="{left}px" style:width="{width}px" style:height="{NOTE_HEIGHT}px">
    <div class="frame note" style:transform={frame?.transform} style:width={frame?.width} style:height={frame?.height}>
      No text on this page: nothing to explain (scanned pages have no text).
    </div>
  </div>
{:else}
  <section
    class="slot"
    aria-label={label}
    style:top="{top}px"
    style:left="{left}px"
    style:width="{width}px"
    style:height="{fieldExtra(mode) - FIELD_GAP}px"
  >
    <div class="frame field" style:transform={frame?.transform} style:width={frame?.width} style:height={frame?.height}>
    <header style:height="{FIELD_HEADER}px">
      {#if asking}
        <input
          bind:this={askInput}
          class="ask"
          aria-label="How should the explanation change?"
          placeholder="How should it change? (Enter to regenerate, Esc to cancel)"
          bind:value={instruction}
          onkeydown={onAskKeydown}
          onblur={() => (asking = false)}
        />
      {:else}
      <button
        type="button"
        class="toggle"
        aria-expanded={mode === 'open'}
        aria-label={mode === 'open' ? 'Collapse explanation' : 'Expand explanation'}
        onclick={() => session.toggleExplanation(index)}
      >
        {#if mode === 'open'}<ChevronDown size={14} />{:else}<ChevronRight size={14} />{/if}
        <span class="title">Explanation</span>
      </button>
      {#if mode === 'collapsed'}
        <span class="preview">{text}</span>
      {:else if explanation?.model}
        <span class="model" title="Generated by {explanation.model}">{explanation.model}</span>
      {/if}
      {/if}
      <span class="actions">
      {#if ontextsize && mode === 'open' && !asking}
        <button
          type="button"
          aria-label="Bigger text"
          title="Bigger text"
          disabled={textSize >= TEXT_SIZE.max}
          onclick={() => ontextsize(1)}
        >
          {@render textSizeIcon(1)}
        </button>
        <button
          type="button"
          aria-label="Smaller text"
          title="Smaller text"
          disabled={textSize <= TEXT_SIZE.min}
          onclick={() => ontextsize(-1)}
        >
          {@render textSizeIcon(-1)}
        </button>
      {/if}
      {#if ai}
        <button
          type="button"
          class="regenerate"
          aria-label={ai.running === 'this' ? 'Stop regenerating' : 'Regenerate explanation'}
          aria-haspopup={ai.running === 'this' ? undefined : 'menu'}
          title={ai.running === 'this' ? 'Regenerating… Click to stop.' : ai.running ? 'Explanations are being generated' : 'Regenerate explanation'}
          disabled={ai.running === 'other'}
          onclick={onRegenerateClick}
        >
          {#if ai.running === 'this'}<LoaderCircle size={14} class="spin" />{:else}<RotateCw size={14} />{/if}
        </button>
      {/if}
      <button type="button" class="remove" aria-label="Remove explanation" title="Remove explanation" onclick={() => session.removeExplanation(index)}>
        <X size={14} />
      </button>
      </span>
    </header>
    {#if mode === 'open'}
      <textarea
        aria-label={label}
        placeholder="Write what this page says…"
        spellcheck="false"
        style:font-size="{textSize}px"
        value={text}
        oninput={(e) => (draft = e.currentTarget.value)}
        {onfocus}
        onblur={commit}
        {onkeydown}
      ></textarea>
    {/if}
    </div>
  </section>
  {#if menu}
    <ContextMenu x={menu.x} y={menu.y} anchor={menu.anchor} items={menuItems()} onclose={() => (menu = null)} />
  {/if}
{/if}

<style>
  .slot {
    position: absolute;
  }
  .frame {
    width: 100%;
    height: 100%;
    transform-origin: 0 0;
    box-sizing: border-box;
    border: 1px solid var(--border);
    border-radius: var(--radius-sm);
    background: var(--surface);
    color: var(--text-strong);
    overflow: hidden;
  }
  .note {
    display: flex;
    align-items: center;
    padding: 0 10px;
    color: var(--text);
    font-style: italic;
    white-space: nowrap;
    text-overflow: ellipsis;
  }
  .field {
    display: flex;
    flex-direction: column;
  }
  header {
    flex: none;
    box-sizing: border-box;
    display: flex;
    align-items: center;
    gap: 6px;
    padding: 0 4px;
    border-bottom: 1px solid var(--border);
  }
  button {
    display: flex;
    align-items: center;
    gap: 4px;
    height: 22px;
    padding: 0 4px;
    background: transparent;
    border: 0;
    border-radius: var(--radius-sm);
    color: var(--text);
    font: inherit;
    cursor: pointer;
  }
  button:hover {
    background: var(--surface-hover);
    color: var(--text-strong);
  }
  .title {
    font-weight: 600;
  }
  .preview,
  .model {
    flex: 1;
    min-width: 0;
    overflow: hidden;
    white-space: nowrap;
    text-overflow: ellipsis;
    color: var(--text);
  }
  .model {
    color: var(--text-muted);
  }
  /* Text size, regenerate and remove sit at the right. */
  .actions {
    display: flex;
    align-items: center;
    gap: 4px;
    margin-left: auto;
  }
  button:disabled {
    opacity: 0.4;
    cursor: default;
  }
  button:disabled:hover {
    background: transparent;
    color: var(--text);
  }
  .ask {
    flex: 1;
    min-width: 0;
    height: 22px;
    padding: 0 6px;
    background: var(--bg);
    border: 1px solid var(--accent);
    border-radius: var(--radius-sm);
    color: var(--text-strong);
    font: inherit;
    outline: none;
  }
  textarea {
    flex: 1;
    min-height: 0;
    box-sizing: border-box;
    display: block;
    width: 100%;
    margin: 0;
    padding: 8px 10px;
    resize: none;
    background: transparent;
    border: 0;
    color: var(--text-strong);
    font: inherit;
    line-height: 1.45;
    outline: none;
  }
  textarea:focus {
    box-shadow: inset 0 0 0 1px var(--accent);
  }
</style>
