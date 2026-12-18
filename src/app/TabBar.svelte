<script lang="ts">
  import ChevronDown from '@lucide/svelte/icons/chevron-down'
  import Plus from '@lucide/svelte/icons/plus'
  import X from '@lucide/svelte/icons/x'
  import { tick } from 'svelte'
  import { revealFile } from '../core/ipc/api'
  import { isMac, isPrimaryPress } from '../core/platform'
  import { commands } from '../core/registry/commands'
  import { withShortcut } from '../core/registry/shortcuts'
  import ContextMenu, { type MenuItem } from '../ui/ContextMenu.svelte'
  import { edgeScroll, scrollShift, type EdgeScroll } from '../toolbar/edgeScroll'
  import { DRAG_THRESHOLD, SLIDE_MS, followOffset, insertionIndex, slotOffsets } from '../toolbar/reorder'
  import { isHoldMenu } from '../ui/longPress'
  import { toasts } from '../ui/toasts.svelte'
  import { printSession } from './printFlow'
  import { recentMenu } from './recentMenu.svelte'
  import RecentFilesMenu from './RecentFilesMenu.svelte'
  import { saveAll, saveChanges, saveSessionAs } from './saveFlow'
  import { tabMenuItems } from './tabMenu'
  import { scrollToReveal, wheelToScroll } from './tabStrip'
  import { tabs } from './tabs.svelte'

  let strip: HTMLDivElement | undefined = $state()

  const folder = isMac ? 'Finder' : 'Explorer'

  /** The right-click menu of a tab; its items are built only when it opens. */
  let menu = $state<{ x: number; y: number; items: MenuItem[] } | null>(null)

  function onContextMenu(e: MouseEvent, id: string) {
    e.preventDefault()
    // A finger or pen long-press on the pressed tab: from now on its drag reorders.
    if (drag?.id === id && drag.touch && !drag.pan && isHoldMenu(e)) drag.held = true
    menu = {
      x: e.clientX,
      y: e.clientY,
      items: tabMenuItems(tabs, id, {
        folder,
        reveal: (path) =>
          revealFile(path).catch((err) => {
            console.error('Could not show the file', err)
            toasts.show(`Could not show the file in ${folder}`, 'error')
          }),
        save: (s) => void saveChanges(s),
        saveAs: (s) => void saveSessionAs(s),
        saveAll: () => void saveAll(tabs.sessions),
        print: (s) => void printSession(s),
      }),
    }
  }

  /**
   * Reordering by drag, the same as the toolbar's tool buttons (Toolbar.svelte,
   * helpers in toolbar/reorder.ts): past DRAG_THRESHOLD the pressed tab
   * follows the pointer and its neighbours slide one slot aside, like the
   * Windows taskbar. Tabs all share one width, as `slotOffsets` needs.
   * Near either end the strip scrolls by itself (edgeScroll), and the drag
   * follows any scrolling through the strip's scroll events.
   */
  let drag = $state<{
    id: string
    pointerId: number
    startX: number
    startY: number
    active: boolean
    /**
     * A finger or pen-tip press: it reorders only once held (`held`, its
     * long-press fired); before that, moving it scrolls the strip (`pan`:
     * the last pointer position it scrolled from).
     */
    touch: boolean
    held: boolean
    pan: { x: number; y: number } | null
    /** Index of the dragged tab when the drag started. */
    from: number
    /** Insertion slot among the other tabs; the dragged tab is shown there. */
    slot: number
    /** Left edges and centres, measured once when the drag becomes active. */
    starts: number[]
    centres: number[]
    /** The strip's scrollLeft when they were measured. */
    scroll0: number
    /** Where the tab was grabbed, relative to its centre. */
    grab: number
    /** The pointer's client x. */
    pointer: number
    /** The dragged tab's centre, following the pointer (in the measurements' coordinates). */
    at: number
  } | null>(null)
  /** The active drag's auto-scroll at the strip's ends. */
  let edge: EdgeScroll | null = null
  /** Per-tab x offsets while dragging (empty otherwise). */
  const offsets = $derived.by(() => {
    if (!drag?.active) return []
    const o = slotOffsets(drag.starts, drag.from, drag.slot)
    o[drag.from] = followOffset(drag.centres, drag.from, drag.at)
    return o
  })
  const dragging = $derived(!!drag?.active)
  /** Set briefly after a cancelled drag so the tabs slide back. */
  let settling = $state(false)
  let settleTimer: ReturnType<typeof setTimeout> | undefined
  /** Set when a drag ends, so the click that follows pointerup is ignored. */
  let suppressClick = false

  function tabElements(): HTMLElement[] {
    return strip ? [...strip.querySelectorAll<HTMLElement>('[data-tab]')] : []
  }

  function onClick(id: string) {
    if (suppressClick) {
      suppressClick = false
      return
    }
    tabs.activeId = id
  }

  function onPointerDown(id: string, e: PointerEvent) {
    suppressClick = false
    // A right-click (also a Mac Ctrl-click) opens the menu, a middle-click
    // closes; a press on the close button is just that.
    if (!isPrimaryPress(e) || (e.target as Element).closest('.close')) return
    // The pen tip scrolls and long-presses like a finger, as in the toolbar.
    const touch = e.pointerType === 'touch' || e.pointerType === 'pen'
    drag = {
      id,
      pointerId: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      active: false,
      touch,
      held: false,
      pan: null,
      from: 0,
      slot: 0,
      starts: [],
      centres: [],
      scroll0: 0,
      grab: 0,
      pointer: 0,
      at: 0,
    }
    ;(e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId)
  }

  /** A finger or pen swipe scrolls the strip, as the tabs take touch input themselves. */
  function panBy(e: PointerEvent, pan: { x: number; y: number }) {
    if (strip) strip.scrollLeft -= e.clientX - pan.x
    pan.x = e.clientX
    pan.y = e.clientY
  }

  function onPointerMove(e: PointerEvent) {
    if (!drag || drag.pointerId !== e.pointerId) return
    if (drag.pan) return panBy(e, drag.pan)
    if (!drag.active) {
      if (Math.hypot(e.clientX - drag.startX, e.clientY - drag.startY) <= DRAG_THRESHOLD) return
      // A finger or pen that moves before its long-press scrolls; it never reorders.
      if (drag.touch && !drag.held) {
        drag.pan = { x: drag.startX, y: drag.startY }
        return panBy(e, drag.pan)
      }
      // Measured once: nothing is offset yet, so these are the laid-out positions.
      const els = tabElements()
      const rects = els.map((t) => t.getBoundingClientRect())
      const from = els.findIndex((t) => t.dataset.tab === drag!.id)
      if (from < 0 || !strip) return
      drag.starts = rects.map((r) => r.left)
      drag.centres = rects.map((r) => (r.left + r.right) / 2)
      drag.from = from
      drag.slot = from
      drag.scroll0 = strip.scrollLeft
      drag.grab = drag.startX - drag.centres[from]
      drag.active = true
      edge = edgeScroll(strip, false, drag.startX)
      clearTimeout(settleTimer)
      settling = false
      menu = null
    }
    drag.pointer = e.clientX
    place()
    edge?.move(e.clientX)
  }

  /**
   * The tab's centre follows the pointer, shifted by however far the strip
   * has scrolled since the drag measured it; a neighbour makes room once the
   * tab covers more than half of it (passes that neighbour's centre).
   */
  function place() {
    if (!drag?.active || !strip) return
    drag.at = drag.pointer + scrollShift(strip, false, drag.scroll0) - drag.grab
    drag.slot = insertionIndex(drag.centres, drag.from, drag.at)
  }

  function stopEdgeScroll() {
    edge?.stop()
    edge = null
  }

  /**
   * Glides the dropped tab from where the pointer left it into its gap (Web
   * Animations: its transform is already cleared and the strip reordered).
   * Skipped with reduced motion or without the API (jsdom).
   */
  async function settleDropped(id: string, from: number) {
    if (!from || window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return
    await tick()
    const el = tabElements().find((t) => t.dataset.tab === id)
    el?.animate?.([{ transform: `translateX(${from}px)` }, { transform: 'none' }], {
      duration: SLIDE_MS,
      easing: 'ease-out',
    })
  }

  function onPointerUp(e: PointerEvent) {
    if (!drag || drag.pointerId !== e.pointerId) return
    const d = drag
    // Where it is shown, relative to its gap.
    const held = d.active ? followOffset(d.centres, d.slot, d.at) : 0
    drag = null
    stopEdgeScroll()
    // A swipe that scrolled is not a click on the tab it started on.
    if (d.pan) suppressClick = true
    if (!d.active) return
    suppressClick = true
    void settleDropped(d.id, held)
    tabs.move(d.id, d.slot)
  }

  /** Aborts a press or drag without reordering; an active drag slides back into place. */
  function cancelDrag() {
    if (drag?.active) {
      settling = true
      clearTimeout(settleTimer)
      settleTimer = setTimeout(() => (settling = false), SLIDE_MS)
    }
    drag = null
    stopEdgeScroll()
  }

  /** A cancelled press or drag (system gesture, lost pointer). */
  function onPointerCancel(e: PointerEvent) {
    if (!drag || drag.pointerId !== e.pointerId) return
    cancelDrag()
  }

  // Escape during a drag cancels it. Consumed (capture phase on window) so the
  // app's Escape does not also act; with no drag it passes through.
  $effect(() => {
    if (!dragging) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      e.preventDefault()
      e.stopPropagation()
      cancelDrag()
      // The pointerup that ends this press must not count as a click either.
      suppressClick = true
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  })
  // The strip scrolling during a drag (at its ends, by the wheel, or by a
  // resize revealing the active tab) moves the tabs under the pointer.
  $effect(() => {
    const el = strip
    if (!dragging || !el) return
    el.addEventListener('scroll', place)
    return () => el.removeEventListener('scroll', place)
  })
  $effect(() => () => {
    clearTimeout(settleTimer)
    stopEdgeScroll()
  })

  /** The button the recent files menu opens from. */
  let recentButton: HTMLButtonElement | undefined = $state()

  /** Scrolls the strip (without animation) so the active tab is fully visible. */
  function revealActive() {
    const tab = strip?.querySelector<HTMLElement>('.tab.active')
    if (!strip || !tab) return
    strip.scrollLeft = scrollToReveal(
      strip.scrollLeft,
      strip.clientWidth,
      tab.offsetLeft,
      tab.offsetWidth,
    )
  }

  // Only when the active tab changes or a tab is opened/closed, never per frame.
  $effect(() => {
    void tabs.activeId
    void tabs.sessions.length
    revealActive()
  })

  $effect(() => {
    const el = strip
    if (!el) return
    // Svelte's own wheel listeners are passive, so preventDefault needs this.
    const onWheel = (e: WheelEvent) => {
      const dx = wheelToScroll(e.deltaX, e.deltaY, e.deltaMode)
      if (dx === 0 || el.scrollWidth <= el.clientWidth) return
      e.preventDefault()
      el.scrollLeft += dx
    }
    el.addEventListener('wheel', onWheel, { passive: false })
    // Resizing the window changes the strip's width: keep the active tab in view.
    const observer =
      typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(revealActive)
    observer?.observe(el)
    return () => {
      el.removeEventListener('wheel', onWheel)
      observer?.disconnect()
    }
  })
</script>

<div class="tabs">
  <!-- data-pen-long-press: a held pen tip opens a tab's menu (see trackLongPress). -->
  <div class="strip" role="tablist" bind:this={strip} data-pen-long-press>
    {#each tabs.sessions as s, i (s.id)}
      <div
        class="tab"
        class:active={s.id === tabs.activeId}
        class:dragging={dragging && drag?.id === s.id}
        class:animated={settling || (dragging && drag?.id !== s.id)}
        style:transform={offsets[i] ? `translateX(${offsets[i]}px)` : undefined}
        data-tab={s.id}
        role="tab"
        tabindex="0"
        aria-selected={s.id === tabs.activeId}
        title={s.untitled ? s.fileName : s.path}
        onclick={() => onClick(s.id)}
        onpointerdown={(e) => onPointerDown(s.id, e)}
        onpointermove={onPointerMove}
        onpointerup={onPointerUp}
        onpointercancel={onPointerCancel}
        onkeydown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') tabs.activeId = s.id
        }}
        onauxclick={(e) => {
          if (e.button === 1) void tabs.close(s.id)
        }}
        oncontextmenu={(e) => onContextMenu(e, s.id)}
      >
        <span class="name">{s.fileName}</span>
        <button
          type="button"
          class="close"
          aria-label="Close {s.fileName}"
          onclick={(e) => {
            e.stopPropagation()
            void tabs.close(s.id)
          }}
        >
          {#if s.dirty}
            <span class="dot">•</span>
            <span class="x"><X size={14} /></span>
          {:else}
            <span class="x always"><X size={14} /></span>
          {/if}
        </button>
      </div>
    {/each}
  </div>
  <button
    type="button"
    class="add"
    aria-label="Open PDF"
    onclick={() => void commands.execute('file.open')}
  >
    <Plus size={16} />
  </button>
  <button
    type="button"
    class="add recent"
    aria-label="Recent files"
    aria-haspopup="dialog"
    aria-expanded={recentMenu.open}
    title={withShortcut('Recent files', 'file.openRecent')}
    bind:this={recentButton}
    onclick={() => void commands.execute('file.openRecent')}
  >
    <ChevronDown size={14} />
  </button>
</div>

{#if recentMenu.open && recentButton}
  <RecentFilesMenu anchor={recentButton} onclose={() => (recentMenu.open = false)} />
{/if}

{#if menu}
  <ContextMenu x={menu.x} y={menu.y} items={menu.items} onclose={() => (menu = null)} />
{/if}

<style>
  /* Tabs shrink first, like a browser; below their minimum width the strip
     scrolls instead of drawing over the search box and window controls. */
  .tabs {
    display: flex;
    align-items: stretch;
    flex: 0 1 auto;
    height: 100%;
    min-width: 0;
  }
  .strip {
    position: relative; /* offsetParent for the tabs' offsetLeft */
    display: flex;
    align-items: stretch;
    flex: 0 1 auto;
    min-width: 0;
    overflow-x: auto;
    overflow-y: hidden;
    scrollbar-width: none;
  }
  .strip::-webkit-scrollbar {
    display: none;
  }
  .tab {
    display: flex;
    align-items: center;
    gap: 8px;
    flex: 0 1 200px;
    min-width: 96px;
    padding: 0 8px 0 12px;
    color: var(--text);
    cursor: default;
    /* Touch input is the tab's own: a swipe scrolls the strip, a long-press then drag reorders. */
    touch-action: none;
    transition: background var(--transition);
  }
  /* Neighbours sliding aside while reordering (the dragged tab itself tracks
     the pointer without a transition); only transform changes. Duration
     matches SLIDE_MS in toolbar/reorder.ts. */
  .tab.animated {
    transition: background var(--transition), transform 150ms ease-out;
  }
  .tab.dragging {
    z-index: 1;
    background: var(--surface-hover);
    box-shadow: var(--shadow-soft);
    cursor: grabbing;
  }
  .tab:hover {
    background: var(--surface-hover);
  }
  .tab.active {
    background: var(--surface);
    color: var(--text-strong);
  }
  /* Takes all free space, so the close button sits at the tab's right edge
     however short the name is. */
  .name {
    flex: 1 1 auto;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .close,
  .add {
    display: flex;
    align-items: center;
    justify-content: center;
    background: none;
    border: 0;
    color: inherit;
    border-radius: var(--radius-sm);
    cursor: pointer;
  }
  .close {
    flex: none;
    width: 20px;
    height: 20px;
    padding: 0;
  }
  .close:hover,
  .add:hover {
    background: var(--surface-hover);
  }
  .x {
    display: none;
  }
  .x.always {
    display: flex;
    visibility: hidden;
  }
  .tab:hover .x,
  .close:focus-visible .x {
    display: flex;
    visibility: visible;
  }
  .tab:hover .dot,
  .close:focus-visible .dot {
    display: none;
  }
  .add {
    flex: none;
    align-self: center;
    width: 28px;
    height: 28px;
    margin: 0 4px;
    color: var(--text);
  }
  /* Sits against the + button, as its second half. */
  .add.recent {
    width: 20px;
    margin-left: -4px;
    padding: 0;
  }
</style>
