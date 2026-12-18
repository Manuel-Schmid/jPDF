<script lang="ts" module>
  import type { Component } from 'svelte'

  interface MenuItemBase {
    label: string
    icon?: Component<{ size?: number }>
    danger?: boolean
    /** Shown greyed out; cannot be chosen and arrow keys skip it. */
    disabled?: boolean
    /** A divider line above this item (starts a new group). */
    separatorBefore?: boolean
    /**
     * A shortcut catalog id whose keys the row shows at its end
     * (shortcutHint), for an action that also has a shortcut.
     */
    shortcut?: string
  }

  /**
   * An entry of the menu: an action (`run`), or a group of related actions
   * (`items`) shown as one row that opens them in a submenu beside it. Groups
   * nest one level only (a group's items are actions); build them with
   * `menuGroup`.
   */
  export type MenuItem = MenuItemBase & ({ run(): void; items?: never } | { items: MenuItem[]; run?: never })

  /**
   * `items` as one row labelled `label` that opens them in a submenu, so
   * related actions take one row of the menu. Without items there is no row,
   * and a single item is shown as itself (a submenu of one only adds a step).
   * The row is disabled when every item is. The items keep their full labels,
   * which must therefore read well on their own.
   */
  export function menuGroup(
    label: string,
    icon: MenuItem['icon'],
    items: MenuItem[],
    opts: { separatorBefore?: boolean } = {},
  ): MenuItem[] {
    if (items.length === 0) return []
    if (items.length === 1) return [{ ...items[0], separatorBefore: opts.separatorBefore }]
    return [{ label, icon, items, disabled: items.every((i) => i.disabled), separatorBefore: opts.separatorBefore }]
  }

  const MARGIN = 8
  /** The menu's padding: a submenu is shifted by it so its first item lines up with its row. */
  const PAD = 4

  /**
   * Where a `w` x `h` menu opened at (`x`, `y`) goes in a `vw` x `vh` window:
   * at the pointer, kept inside the window.
   */
  export function menuPosition(x: number, y: number, w: number, h: number, vw: number, vh: number): { left: number; top: number } {
    // Open leftwards / upwards when there is no room on the right / below, so
    // a menu from a toolbar at the right or bottom edge opens toward the page.
    return {
      left: Math.max(MARGIN, x + w + MARGIN > vw ? x - w : x),
      top: Math.max(MARGIN, y + h + MARGIN > vh ? Math.min(y - h, vh - h - MARGIN) : y),
    }
  }

  /**
   * Where the `w` x `h` submenu of the group row `row` goes in a `vw` x `vh`
   * window: right of the row with its first item level with the row, or left
   * of it when there is no room on the right; moved up as far as needed to
   * stay inside the window.
   */
  export function submenuPosition(
    row: { left: number; right: number; top: number },
    w: number,
    h: number,
    vw: number,
    vh: number,
  ): { left: number; top: number } {
    const right = row.right + PAD
    return {
      left: Math.max(MARGIN, right + w + MARGIN > vw ? row.left - PAD - w : right),
      top: Math.max(MARGIN, Math.min(row.top - PAD, vh - h - MARGIN)),
    }
  }

  /** How long the pointer rests on a row before its submenu opens, or the open one closes. */
  export const HOVER_DELAY = 200
</script>

<script lang="ts">
  import ChevronRight from '@lucide/svelte/icons/chevron-right'
  import { dismissable } from './dismissable'
  import { shortcutHint } from '../core/registry/shortcuts'

  // Menu at a pointer position (kept inside the window). Choosing an item, Escape
  // or a pointer-down outside closes it. Arrow keys move between items; a group
  // row opens its submenu on hover, click, Enter or ArrowRight, and
  // ArrowLeft / Escape go back from the submenu to its row.
  let {
    x,
    y,
    items,
    onclose,
    anchor,
  }: {
    x: number
    y: number
    items: MenuItem[]
    onclose(): void
    /** The button that opened the menu: pressing it is not "outside" (it toggles the menu itself). */
    anchor?: HTMLElement
  } = $props()

  const ENABLED = '[role="menuitem"]:not(:disabled)'

  let el: HTMLDivElement
  let subEl = $state<HTMLDivElement>()
  /** The group whose submenu is open, by its index in `items`. */
  let open = $state<number | null>(null)
  /** Focus the submenu's first item once it is placed (opened from the keyboard). */
  let focusSub = false
  let timer: ReturnType<typeof setTimeout> | undefined
  const rows: HTMLButtonElement[] = []

  // The menu's size is only known once it is in the DOM. It is placed here,
  // directly on the element, and shown only then (`data-placed`): placing it
  // through state would take another render, and the WebView could paint the
  // menu in between at a provisional spot (it flashed in the top-left corner).
  $effect(() => {
    const { left, top } = menuPosition(x, y, el.offsetWidth, el.offsetHeight, window.innerWidth, window.innerHeight)
    el.style.left = `${left}px`
    el.style.top = `${top}px`
    el.dataset.placed = ''
    el.querySelector<HTMLElement>(ENABLED)?.focus()
  })

  // The submenu is placed the same way, beside its row.
  $effect(() => {
    if (open === null || !subEl) return
    const row = rows[open].getBoundingClientRect()
    const { left, top } = submenuPosition(row, subEl.offsetWidth, subEl.offsetHeight, window.innerWidth, window.innerHeight)
    subEl.style.left = `${left}px`
    subEl.style.top = `${top}px`
    subEl.dataset.placed = ''
    if (focusSub) subEl.querySelector<HTMLElement>(ENABLED)?.focus()
    focusSub = false
  })

  $effect(() => () => clearTimeout(timer))

  function openGroup(index: number, focus: boolean) {
    clearTimeout(timer)
    if (open === index) {
      if (focus) subEl?.querySelector<HTMLElement>(ENABLED)?.focus()
      return
    }
    focusSub = focus
    open = index
  }

  /** Closes the submenu; `refocus` puts the focus back on its row. */
  function closeGroup(refocus: boolean) {
    clearTimeout(timer)
    if (open === null) return
    const row = rows[open]
    open = null
    if (refocus) row?.focus()
  }

  function choose(item: MenuItem, index: number, e: MouseEvent) {
    if (item.disabled) return
    if (item.items) {
      // A click from the keyboard (Enter, Space) has no pointer position (detail 0).
      openGroup(index, e.detail === 0)
      return
    }
    clearTimeout(timer)
    onclose()
    item.run()
  }

  /** The pointer rests on a row of the main menu: after a moment, open its submenu or close the open one. */
  function hover(item: MenuItem, index: number) {
    clearTimeout(timer)
    if (open === index) return
    timer = setTimeout(() => {
      if (item.items && !item.disabled) openGroup(index, false)
      else closeGroup(false)
    }, HOVER_DELAY)
  }

  function onKeydown(e: KeyboardEvent) {
    const inSub = !!subEl && subEl.contains(document.activeElement)
    if (e.key === 'ArrowRight' && !inSub) {
      const index = rows.indexOf(document.activeElement as HTMLButtonElement)
      const item = items[index]
      if (item?.items && !item.disabled) {
        e.preventDefault()
        openGroup(index, true)
      }
      return
    }
    if (e.key === 'ArrowLeft' && inSub) {
      e.preventDefault()
      closeGroup(true)
      return
    }
    const delta = e.key === 'ArrowDown' ? 1 : e.key === 'ArrowUp' ? -1 : 0
    if (!delta) return
    e.preventDefault()
    const all = [...(inSub ? subEl! : el).querySelectorAll<HTMLElement>(ENABLED)]
    const i = all.indexOf(document.activeElement as HTMLElement)
    all[(i + delta + all.length) % all.length]?.focus()
  }

  /** Escape with a submenu open closes just the submenu, back to its row. */
  function escape(): boolean {
    if (open === null) return false
    closeGroup(true)
    return true
  }
</script>

<!-- The menu and its submenu are siblings in one wrapper without a box of its
     own (display: contents), so a press in the submenu is not "outside" and
     keys from either reach one handler. -->
<div class="root" role="none" onkeydown={onKeydown} use:dismissable={{ onclose, ignore: [anchor], escape }}>
  <div
    class="menu"
    role="menu"
    tabindex="-1"
    bind:this={el}
    style:left="{x}px"
    style:top="{y}px"
    oncontextmenu={(e) => e.preventDefault()}
  >
    {#each items as item, index (item.label)}
      {#if item.separatorBefore}<div class="separator" role="separator"></div>{/if}
      <button
        type="button"
        role="menuitem"
        class:danger={item.danger}
        class:open={open === index}
        disabled={item.disabled}
        aria-haspopup={item.items ? 'menu' : undefined}
        aria-expanded={item.items ? open === index : undefined}
        bind:this={rows[index]}
        onclick={(e) => choose(item, index, e)}
        onpointerenter={() => hover(item, index)}
      >
        {#if item.icon}<item.icon size={14} />{/if}
        <span>{item.label}</span>
        {#if item.items}<span class="chevron"><ChevronRight size={14} /></span>
        {:else if item.shortcut && shortcutHint(item.shortcut)}<kbd class="shortcut">{shortcutHint(item.shortcut)}</kbd>{/if}
      </button>
    {/each}
  </div>
  {#if open !== null && items[open]?.items}
    <div
      class="menu"
      role="menu"
      tabindex="-1"
      aria-label={items[open].label}
      bind:this={subEl}
      oncontextmenu={(e) => e.preventDefault()}
      onpointerenter={() => clearTimeout(timer)}
    >
      {#each items[open].items as item (item.label)}
        {#if item.separatorBefore}<div class="separator" role="separator"></div>{/if}
        <button type="button" role="menuitem" class:danger={item.danger} disabled={item.disabled} onclick={(e) => choose(item, -1, e)}>
          {#if item.icon}<item.icon size={14} />{/if}
          <span>{item.label}</span>
          {#if item.shortcut && shortcutHint(item.shortcut)}<kbd class="shortcut">{shortcutHint(item.shortcut)}</kbd>{/if}
        </button>
      {/each}
    </div>
  {/if}
</div>

<style>
  .root {
    display: contents;
  }
  .menu {
    position: fixed;
    z-index: 25;
    min-width: 160px;
    padding: 4px;
    display: flex;
    flex-direction: column;
    background: var(--surface);
    border: 1px solid var(--border);
    border-radius: var(--radius-md);
    box-shadow: var(--shadow-soft);
    animation: in 120ms ease-out;
  }
  /* Not shown before it is placed (see the effects). */
  .menu:not([data-placed]) {
    visibility: hidden;
  }
  .menu:focus {
    outline: none;
  }
  button {
    display: flex;
    align-items: center;
    gap: 10px;
    padding: 6px 10px;
    border: none;
    border-radius: var(--radius-sm);
    background: transparent;
    color: var(--text);
    text-align: left;
    cursor: pointer;
  }
  button:hover,
  button:focus-visible,
  button.open {
    background: var(--surface-hover);
    color: var(--text-strong);
    outline: none;
  }
  .chevron {
    display: flex;
    margin-left: auto;
    padding-left: 12px;
  }
  .shortcut {
    margin-left: auto;
    padding-left: 24px;
    color: var(--text-muted);
    font: inherit;
    font-size: 0.9em;
  }
  button:disabled .shortcut {
    color: inherit;
  }
  .separator {
    height: 1px;
    margin: 4px 6px;
    background: var(--border);
  }
  .danger:hover,
  .danger:focus-visible {
    color: var(--danger);
  }
  button:disabled,
  button:disabled:hover {
    color: var(--text-disabled);
    background: transparent;
    cursor: default;
  }
  @keyframes in {
    from {
      opacity: 0;
      transform: scale(0.97);
    }
  }
</style>
