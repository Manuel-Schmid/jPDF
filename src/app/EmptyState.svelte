<script lang="ts">
  import { shortcutHint } from '../core/registry/shortcuts'
  import { START_PAGE_RECENT_FILES, type RecentFile } from '../core/settings/recentFiles'
  import Logo from './Logo.svelte'
  import RecentFileList from './RecentFileList.svelte'

  let {
    onOpen,
    onNew,
    onMerge,
    recent = [],
    onOpenRecent,
    onRemoveRecent,
  }: {
    onOpen: () => void
    onNew?: () => void
    onMerge?: () => void
    /** Recently opened files, most recent first; the latest are listed below the buttons. */
    recent?: RecentFile[]
    onOpenRecent?: (path: string) => void
    onRemoveRecent?: (path: string) => void
  } = $props()

  /** The keys of Open (⌘O on macOS), as the user set them. */
  const openKeys = $derived(shortcutHint('file.open'))
</script>

<div class="empty">
  <Logo size="lg" full />
  <button type="button" class="open" onclick={() => onOpen()}>Open PDF</button>
  <p class="hint">or drop a file here{openKeys ? ` · ${openKeys}` : ''}</p>
  {#if onNew || onMerge}
    <div class="links">
      {#if onNew}
        <button type="button" class="link" onclick={() => onNew()}>New PDF</button>
      {/if}
      {#if onMerge}
        <button type="button" class="link" onclick={() => onMerge()}>Merge PDFs…</button>
      {/if}
    </div>
  {/if}
  {#if recent.length > 0 && onOpenRecent}
    <section class="recent" aria-labelledby="recent-heading">
      <h2 id="recent-heading">Recent files</h2>
      <RecentFileList files={recent.slice(0, START_PAGE_RECENT_FILES)} onopen={onOpenRecent} onremove={onRemoveRecent} />
    </section>
  {/if}
</div>

<style>
  .empty {
    height: 100%;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 20px;
    padding: 24px 16px;
    box-sizing: border-box;
    overflow-y: auto;
  }
  .open {
    background: var(--accent);
    color: var(--on-accent);
    border: 0;
    border-radius: var(--radius-md);
    padding: 10px 28px;
    font: inherit;
    font-weight: 600;
    cursor: pointer;
    transition: filter var(--transition);
  }
  .open:hover {
    filter: brightness(1.1);
  }
  .links {
    display: flex;
    gap: 16px;
  }
  .link {
    background: transparent;
    border: 0;
    padding: 4px 8px;
    color: var(--text);
    font: inherit;
    text-decoration: underline;
    text-underline-offset: 3px;
    cursor: pointer;
    transition: color var(--transition);
  }
  .link:hover {
    color: var(--text-strong);
  }
  .hint {
    margin: 0;
    color: var(--text-muted);
  }
  .recent {
    width: 520px;
    max-width: 100%;
    margin-top: 8px;
  }
  h2 {
    margin: 0 0 6px 10px;
    font-size: 12px;
    font-weight: 600;
    color: var(--text-muted);
  }
</style>
