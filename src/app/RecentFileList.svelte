<script lang="ts">
  import FileText from '@lucide/svelte/icons/file-text'
  import X from '@lucide/svelte/icons/x'
  import { fileNameOf } from '../core/session/session.svelte'
  import { folderOf, openedLabel, type RecentFile } from '../core/settings/recentFiles'
  import ContextMenu, { type MenuItem } from '../ui/ContextMenu.svelte'

  // The rows of the recent files, on the start page and in the tab bar's menu.
  let {
    files,
    onopen,
    onremove,
    isOpen,
  }: {
    files: RecentFile[]
    onopen: (path: string) => void
    onremove?: (path: string) => void
    /** Files open in a tab say so instead of when they were last opened. */
    isOpen?: (path: string) => boolean
  } = $props()

  /** Read once: the labels only need to be right when the list is shown. */
  const now = Date.now()

  /** The right-click menu of a recent file. */
  let menu = $state<{ x: number; y: number; items: MenuItem[] } | null>(null)

  function onContextMenu(e: MouseEvent, path: string) {
    e.preventDefault()
    if (!onremove) return
    const remove = onremove
    menu = { x: e.clientX, y: e.clientY, items: [{ label: 'Remove from list', icon: X, run: () => remove(path) }] }
  }
</script>

<ul>
  {#each files as f (f.path)}
    <li class="row">
      <button
        type="button"
        class="file"
        title={f.path}
        onclick={() => onopen(f.path)}
        oncontextmenu={(e) => onContextMenu(e, f.path)}
      >
        <FileText size={16} />
        <span class="name">{fileNameOf(f.path)}</span>
        <span class="folder">{folderOf(f.path)}</span>
        <span class="date">{isOpen?.(f.path) ? 'Open' : openedLabel(f.openedAt, now)}</span>
      </button>
      {#if onremove}
        <button
          type="button"
          class="remove"
          aria-label={`Remove ${fileNameOf(f.path)} from list`}
          title="Remove from list"
          onclick={() => onremove(f.path)}
        >
          <X size={14} />
        </button>
      {/if}
    </li>
  {/each}
</ul>
{#if menu}
  <ContextMenu x={menu.x} y={menu.y} items={menu.items} onclose={() => (menu = null)} />
{/if}

<style>
  ul {
    list-style: none;
    margin: 0;
    padding: 0;
  }
  .row {
    position: relative;
    display: flex;
  }
  .file {
    flex: 1;
    min-width: 0;
    display: grid;
    grid-template-columns: auto auto 1fr auto;
    align-items: center;
    gap: 8px;
    padding: 6px 36px 6px 10px;
    background: transparent;
    border: 0;
    border-radius: var(--radius-sm);
    color: var(--text);
    font: inherit;
    text-align: left;
    cursor: pointer;
    transition: background var(--transition);
  }
  .file:hover,
  .file:focus-visible {
    background: var(--surface-hover);
  }
  .name {
    color: var(--text-strong);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
    max-width: 240px;
  }
  .folder {
    min-width: 0;
    color: var(--text-muted);
    font-size: 12px;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .date {
    color: var(--text-muted);
    font-size: 12px;
    white-space: nowrap;
  }
  .remove {
    position: absolute;
    right: 6px;
    top: 50%;
    transform: translateY(-50%);
    display: grid;
    place-items: center;
    width: 24px;
    height: 24px;
    padding: 0;
    background: transparent;
    border: 0;
    border-radius: var(--radius-sm);
    color: var(--text-muted);
    cursor: pointer;
    opacity: 0;
    transition: opacity var(--transition), background var(--transition);
  }
  .row:hover .remove,
  .remove:focus-visible {
    opacity: 1;
  }
  .remove:hover {
    background: var(--surface-hover);
    color: var(--text-strong);
  }
</style>
