<script lang="ts">
  import ChevronLeft from '@lucide/svelte/icons/chevron-left'
  import ChevronRight from '@lucide/svelte/icons/chevron-right'
  import EyeClosed from '@lucide/svelte/icons/eye-closed'
  import EyeOff from '@lucide/svelte/icons/eye-off'
  import GraduationCap from '@lucide/svelte/icons/graduation-cap'
  import LayoutGrid from '@lucide/svelte/icons/layout-grid'
  import Maximize from '@lucide/svelte/icons/maximize'
  import MessageSquareText from '@lucide/svelte/icons/message-square-text'
  import Minus from '@lucide/svelte/icons/minus'
  import PanelLeft from '@lucide/svelte/icons/panel-left'
  import PanelRight from '@lucide/svelte/icons/panel-right'
  import Plus from '@lucide/svelte/icons/plus'
  import Redo2 from '@lucide/svelte/icons/redo-2'
  import Save from '@lucide/svelte/icons/save'
  import Settings from '@lucide/svelte/icons/settings'
  import Undo2 from '@lucide/svelte/icons/undo-2'
  import AiControls from '../ai/AiControls.svelte'
  import { aiConfigOf } from '../ai/config'
  import { knownPictureSupport } from '../ai/pictureSupport.svelte'
  import { commands } from '../core/registry/commands'
  import { shortcutHint, withShortcut } from '../core/registry/shortcuts'
  import { hasAnyExplanation } from '../core/session/explanations'
  import { settings } from '../core/settings/settings.svelte'
  import { confirmAction } from '../ui/ConfirmDialog.svelte'
  import { annotationView } from '../core/viewer/annotationView.svelte'
  import type { DocumentSession } from '../core/session/session.svelte'
  import { parsePageInput, parseZoomInput } from '../core/viewer/viewerMath'

  let {
    session = null,
    builderOpen = false,
    ontogglebuilder,
    thumbnailsOpen = false,
    thumbnailsSide = 'left',
  }: {
    session?: DocumentSession | null
    /** Whether the Document Builder is shown (its button looks pressed). */
    builderOpen?: boolean
    ontogglebuilder?: () => void
    /** Whether the page thumbnail sidebar is shown (its button looks pressed), and at which edge. */
    thumbnailsOpen?: boolean
    thumbnailsSide?: 'left' | 'right'
  } = $props()

  const numPages = $derived(session?.pageSizes.length ?? 0)
  /** The show/hide-all toggle appears once the document has explanation fields or notes. */
  const hasFields = $derived(!!session && (hasAnyExplanation(session.explanations) || session.noTextPages.size > 0))
  const zoomPct = $derived(session ? Math.round(session.scale * 100) : 100)

  let pageEditing = $state(false)
  let pageDraft = $state('')
  let zoomEditing = $state(false)
  let zoomDraft = $state('')

  /**
   * Escape in the page or zoom box only leaves the box (view.leaveBox in the
   * shortcut catalog): consumed here, so it neither clears the selection nor
   * switches to the select tool.
   */
  function consume(e: KeyboardEvent) {
    e.preventDefault()
    e.stopPropagation()
  }

  function onPageKeydown(e: KeyboardEvent) {
    const input = e.currentTarget as HTMLInputElement
    if (e.key === 'Enter') {
      const page = parsePageInput(pageDraft, numPages)
      if (page !== null) session?.goToPage(page)
    } else if (e.key === 'Escape') consume(e)
    else return
    // Leaving edit mode shows session.currentPage again (reverting invalid input).
    pageEditing = false
    input.blur()
  }

  function onZoomKeydown(e: KeyboardEvent) {
    if (e.key === 'Enter') {
      const scale = parseZoomInput(zoomDraft)
      if (scale !== null) session?.zoomTo(scale)
    } else if (e.key === 'Escape') consume(e)
    else return
    zoomEditing = false
  }

  function startZoomEdit() {
    zoomDraft = String(zoomPct)
    zoomEditing = true
  }

  function focusAndSelect(node: HTMLInputElement) {
    node.focus()
    node.select()
  }
</script>

<footer class="statusbar">
  <div class="left">
    <button type="button" aria-label="Settings" title={withShortcut('Settings', 'app.settings')} onclick={() => commands.execute('app.settings')}>
      <Settings size={16} />
    </button>
    <span class="divider"></span>
    <button
      type="button"
      aria-label="Save"
      title={withShortcut('Save', 'file.save')}
      disabled={!session?.hasChanges}
      onclick={() => commands.execute('file.save')}
    >
      <Save size={16} />
    </button>
    <button
      type="button"
      aria-label="Undo"
      title={withShortcut('Undo', 'edit.undo')}
      disabled={!session?.history.canUndo}
      onclick={() => commands.execute('edit.undo')}
    >
      <Undo2 size={16} />
    </button>
    <button
      type="button"
      aria-label="Redo"
      title={withShortcut('Redo', 'edit.redo')}
      disabled={!session?.history.canRedo}
      onclick={() => commands.execute('edit.redo')}
    >
      <Redo2 size={16} />
    </button>
  </div>
  <div class="center" data-region="page-nav">
    <button
      type="button"
      aria-label="Previous page"
      title={withShortcut('Previous page', 'view.previousPage')}
      disabled={!session || session.currentPage <= 1}
      onclick={() => session?.scrollToPage(session.currentPage - 1)}
    >
      <ChevronLeft size={16} />
    </button>
    <input
      class="page-input"
      type="text"
      inputmode="numeric"
      aria-label="Page number"
      disabled={!session}
      value={pageEditing ? pageDraft : session ? String(session.currentPage) : ''}
      onfocus={(e) => {
        pageDraft = String(session?.currentPage ?? '')
        pageEditing = true
        e.currentTarget.select()
      }}
      oninput={(e) => (pageDraft = e.currentTarget.value)}
      onkeydown={onPageKeydown}
      onblur={() => (pageEditing = false)}
    />
    <span class="count">/ {numPages}</span>
    <button
      type="button"
      aria-label="Next page"
      title={withShortcut('Next page', 'view.nextPage')}
      disabled={!session || session.currentPage >= numPages}
      onclick={() => session?.scrollToPage(session.currentPage + 1)}
    >
      <ChevronRight size={16} />
    </button>
  </div>
  <div class="right">
    {#if session && settings.data.preferences.aiEnabled && !builderOpen}
      {@const ai = aiConfigOf(settings.data.preferences)}
      <AiControls
        {session}
        config={ai}
        pictures={settings.data.preferences.aiPictures}
        readsPictures={ai.cli === 'chat' || (knownPictureSupport(ai.cli, ai.path, ai.model) ?? true)}
        confirm={confirmAction}
      />
      <span class="divider"></span>
    {/if}
    {#if session && hasFields}
      <button
        type="button"
        class:pressed={!session.explanationsHidden}
        aria-label={session.explanationsHidden ? 'Show explanations' : 'Hide explanations'}
        aria-pressed={!session.explanationsHidden}
        title={session.explanationsHidden ? 'Show explanations' : 'Hide explanations'}
        onclick={() => session && (session.explanationsHidden = !session.explanationsHidden)}
      >
        <MessageSquareText size={16} />
      </button>
    {/if}
    <!-- Pressed while active: the indicator that the pages don't show everything. -->
    <button
      type="button"
      class:pressed={annotationView.hidden}
      aria-label="Hide annotations"
      aria-pressed={annotationView.hidden}
      title={withShortcut('Hide annotations', 'view.hideAnnotations')}
      disabled={!session}
      onclick={() => commands.execute('view.hideAnnotations')}
    >
      <EyeOff size={16} />
    </button>
    <button
      type="button"
      class:pressed={annotationView.memory}
      aria-label="Memory mode"
      aria-pressed={annotationView.memory}
      title="Memory mode: highlights cover their text until clicked ({shortcutHint('view.memoryMode')}, {shortcutHint('view.coverHighlights')} covers them again)"
      disabled={!session}
      onclick={() => commands.execute('view.memoryMode')}
    >
      <GraduationCap size={16} />
    </button>
    <!-- Only while it would do something: memory mode on and a highlight uncovered. -->
    {#if session && annotationView.memory && annotationView.revealed.size > 0}
      <button
        type="button"
        aria-label="Cover highlights again"
        title={withShortcut('Cover highlights again', 'view.coverHighlights')}
        onclick={() => commands.execute('view.coverHighlights')}
      >
        <EyeClosed size={16} />
      </button>
    {/if}
    <span class="divider"></span>
    <button
      type="button"
      class:pressed={thumbnailsOpen}
      aria-label="Page thumbnails"
      aria-pressed={thumbnailsOpen}
      title={withShortcut('Page thumbnails', 'view.thumbnails')}
      disabled={!session}
      onclick={() => commands.execute('view.thumbnails')}
    >
      {#if thumbnailsSide === 'right'}<PanelRight size={16} />{:else}<PanelLeft size={16} />{/if}
    </button>
    <button
      type="button"
      class:pressed={builderOpen}
      aria-label="Document Builder"
      aria-pressed={builderOpen}
      title="Document Builder"
      disabled={!session}
      onclick={() => ontogglebuilder?.()}
    >
      <LayoutGrid size={16} />
    </button>
    <span class="divider"></span>
    <div class="zoom" data-region="zoom">
      <button
        type="button"
        aria-label="Zoom out"
        title={withShortcut('Zoom out', 'view.zoomOut')}
        disabled={!session}
        onclick={() => commands.execute('view.zoomOut')}
      >
        <Minus size={16} />
      </button>
      {#if zoomEditing && session}
        <input
          class="zoom-input"
          type="text"
          inputmode="decimal"
          aria-label="Zoom percentage"
          value={zoomDraft}
          oninput={(e) => (zoomDraft = e.currentTarget.value)}
          onkeydown={onZoomKeydown}
          onblur={() => (zoomEditing = false)}
          {@attach focusAndSelect}
        />
      {:else}
        <button
          type="button"
          class="zoom-level"
          aria-label="Zoom level {zoomPct}%"
          title="Type a zoom level"
          disabled={!session}
          onclick={startZoomEdit}
        >
          {zoomPct}%
        </button>
      {/if}
      <button
        type="button"
        aria-label="Zoom in"
        title={withShortcut('Zoom in', 'view.zoomIn')}
        disabled={!session}
        onclick={() => commands.execute('view.zoomIn')}
      >
        <Plus size={16} />
      </button>
    </div>
    <button type="button" aria-label="Fullscreen" title={withShortcut('Fullscreen', 'view.fullscreen')} onclick={() => commands.execute('view.fullscreen')}>
      <Maximize size={16} />
    </button>
  </div>
</footer>

<style>
  .statusbar {
    display: grid;
    grid-template-columns: 1fr auto 1fr;
    align-items: center;
    height: 100%;
    padding: 0 8px;
    background: var(--bg-deep);
    border-top: 1px solid var(--border);
  }
  .left,
  .right,
  .center,
  .zoom {
    display: flex;
    align-items: center;
    gap: 4px;
  }
  .right {
    justify-content: flex-end;
  }
  .count {
    min-width: 40px;
    color: var(--text);
    font-variant-numeric: tabular-nums;
  }
  button {
    display: grid;
    place-items: center;
    width: 28px;
    height: 24px;
    background: transparent;
    border: 0;
    border-radius: var(--radius-sm);
    color: var(--text);
    font: inherit;
    cursor: pointer;
    transition: background var(--transition);
  }
  button:hover:not(:disabled) {
    background: var(--surface-hover);
  }
  button:disabled {
    color: var(--text-disabled);
    cursor: default;
  }
  button.pressed {
    background: var(--accent-soft);
    color: var(--accent-text);
  }
  .divider {
    width: 1px;
    height: 16px;
    margin: 0 4px;
    background: var(--border);
  }
  .zoom-level,
  .zoom-input {
    width: 56px;
    font-variant-numeric: tabular-nums;
  }
  input {
    height: 22px;
    padding: 0 6px;
    background: var(--surface);
    border: 1px solid var(--border);
    border-radius: var(--radius-sm);
    color: var(--text-strong);
    font: inherit;
    text-align: center;
    font-variant-numeric: tabular-nums;
    outline: none;
    transition: border-color var(--transition);
  }
  input:focus {
    border-color: var(--accent);
  }
  input:disabled {
    color: var(--text-disabled);
  }
  .page-input {
    width: 44px;
  }
</style>
