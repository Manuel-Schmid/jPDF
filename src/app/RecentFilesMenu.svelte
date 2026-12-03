<script lang="ts">
  import { untrack } from 'svelte'
  import { notOpen } from '../core/settings/recentFiles'
  import { settings } from '../core/settings/settings.svelte'
  import { flyoutPosition } from '../toolbar/placement'
  import { dismissable } from '../ui/dismissable'
  import { openRecentFile } from './fileOpening'
  import { fullscreen } from './fullscreen.svelte'
  import RecentFileList from './RecentFileList.svelte'
  import { tabs } from './tabs.svelte'

  // The recent files, opened from the tab bar. It stays open while files are
  // opened from it, so several can be opened in a row; Escape or a press
  // outside closes it. Unlike a Flyout it doesn't follow its button, which
  // moves with every new tab: the rows would slide away under the pointer.
  let { anchor, onclose }: { anchor: HTMLElement; onclose(): void } = $props()

  let el: HTMLDivElement

  /** Fixed when the menu opens: opening a file reorders the recent files. */
  const listed = untrack(() => notOpen(settings.data.recent, tabs.sessions.map((s) => s.path)))
  /** Without the ones removed since, or found to be gone. */
  const files = $derived.by(() => {
    const left = new Set(settings.data.recent.map((f) => f.path.toLowerCase()))
    return listed.filter((f) => left.has(f.path.toLowerCase()))
  })

  $effect(() => {
    const at = flyoutPosition(anchor.getBoundingClientRect(), el.offsetWidth, el.offsetHeight, window.innerWidth, window.innerHeight, 'bottom')
    el.style.left = `${at.left}px`
    el.style.top = `${at.top}px`
    el.querySelector<HTMLElement>('.file')?.focus()
  })

  // Fullscreen hides the tab bar and this menu with it; left open it would take Escape unseen.
  $effect(() => {
    if (fullscreen.active) onclose()
  })

  function onKeydown(e: KeyboardEvent) {
    const delta = e.key === 'ArrowDown' ? 1 : e.key === 'ArrowUp' ? -1 : 0
    // A row's right-click menu has already used its arrow keys.
    if (!delta || e.defaultPrevented) return
    e.preventDefault()
    const rows = [...el.querySelectorAll<HTMLElement>('.file')]
    const i = rows.indexOf(document.activeElement as HTMLElement)
    rows[(i + delta + rows.length) % rows.length]?.focus()
  }

  /** Escape closes a row's right-click menu first. */
  const escape = () => el.querySelector('[role="menu"]') !== null
</script>

<div
  class="menu"
  role="dialog"
  aria-label="Recent files"
  tabindex="-1"
  bind:this={el}
  onkeydown={onKeydown}
  use:dismissable={{ onclose, ignore: [anchor], escape }}
>
  <h2>Recent files</h2>
  {#if files.length > 0}
    <RecentFileList
      {files}
      onopen={(path) => void openRecentFile(path, (p) => settings.removeRecentFile(p))}
      onremove={(path) => settings.removeRecentFile(path)}
      isOpen={(path) => tabs.findByPath(path) !== undefined}
    />
  {:else}
    <p>No other recent files</p>
  {/if}
</div>

<style>
  .menu {
    position: fixed;
    z-index: 20;
    width: 440px;
    max-width: calc(100vw - 16px);
    max-height: min(480px, calc(100vh - 64px));
    padding: 8px;
    box-sizing: border-box;
    overflow-y: auto;
    background: var(--surface);
    border: 1px solid var(--border);
    border-radius: var(--radius-md);
    box-shadow: var(--shadow-soft);
    outline: none;
  }
  h2 {
    margin: 4px 0 6px 10px;
    font-size: 12px;
    font-weight: 600;
    color: var(--text-muted);
  }
  p {
    margin: 0;
    padding: 6px 10px;
    color: var(--text-muted);
  }
</style>
