<script lang="ts">
  import { untrack } from 'svelte'
  import { isPrimaryPress } from '../platform'
  import { firstOccurrences } from '../session/pages'
  import type { DocumentSession } from '../session/session.svelte'
  import { type Layout, visibleRange } from './layout'
  import SidebarContents from './SidebarContents.svelte'
  import { sidebarState } from './sidebarState.svelte'
  import SidebarThumb from './SidebarThumb.svelte'
  import { anchoredScrollTop, clampSidebarWidth, SIDEBAR_WIDTH, scrollToShow, thumbnailLayout, tileBox } from './thumbnailList'
  import { trackCtrlKey } from './ctrlKey'
  import { wheelPixels } from './viewerMath'
  import { whenIdle } from './whenIdle'

  /**
   * Page thumbnails beside the page area: click one to go to its page. The
   * column is laid out from the page sizes (thumbnailList.ts) and only the
   * tiles in view (plus a few) are mounted, so a long document costs no more
   * than a short one. Mounted only while open. A PDF with an outline gets a
   * second tab with its table of contents (SidebarContents).
   *
   * The edge facing the pages resizes it: `width` is its width now (also the
   * grid column the parent gives it), `renderWidth` the settled width the
   * bitmaps are rendered for. A drag reports each new width through
   * `onresize` (`done` on release, when the parent saves it); the thumbnails
   * are laid out live and their bitmaps stretched until the drag ends, so a
   * drag never renders. Double-click resets the width; arrow keys step it.
   */
  let {
    session,
    side,
    width = SIDEBAR_WIDTH.initial,
    renderWidth = width,
    onresize,
  }: {
    session: DocumentSession
    side: 'left' | 'right'
    width?: number
    renderWidth?: number
    onresize?: (width: number, done: boolean) => void
  } = $props()

  /** Width change (px) per arrow key press on the resize handle. */
  const KEY_STEP = 16

  /** Tiles mounted beyond each end of the view. */
  const OVERSCAN = 3

  const TABS = [
    { id: 'pages', label: 'Pages' },
    { id: 'contents', label: 'Contents' },
  ] as const

  // The sidebar is mounted anew for each document.
  const view = untrack(() => sidebarState(session))
  const contents = $derived(view.tab === 'contents' && view.chapters.length > 0)
  // Read only once the sidebar is open (the tab shows only if there is an
  // outline) and the pages have rendered.
  $effect(() => {
    const doc = session.doc
    if (!view.hasRead(doc)) return whenIdle(() => void view.read(doc))
  })

  let nav: HTMLElement
  let scroller: HTMLDivElement
  let scrollTop = $state(0)
  let viewH = $state(0)

  const box = $derived(tileBox(width))
  const renderBox = $derived(tileBox(renderWidth))
  const layout = $derived(thumbnailLayout(session.pageSizes, box))
  const firsts = $derived(firstOccurrences(session.pages))
  const range = $derived(visibleRange(layout, scrollTop, viewH, OVERSCAN))
  const shown = $derived(
    !contents && viewH > 0 && range.last >= range.first
      ? Array.from({ length: range.last - range.first + 1 }, (_, k) => range.first + k)
      : [],
  )

  $effect(() => {
    viewH = scroller.clientHeight
    if (typeof ResizeObserver === 'undefined') return
    const ro = new ResizeObserver(() => {
      viewH = scroller.clientHeight
      // Hidden behind the contents and shown again, the position may be lost without a scroll event.
      scrollTop = scroller.scrollTop
    })
    ro.observe(scroller)
    return () => ro.disconnect()
  })

  // Ctrl + scroll (Ctrl physically held: mouse wheel or two-finger touchpad
  // scroll) scrolls the list as if Ctrl weren't held; there is nothing to
  // zoom here. Cancelled so WebView2 doesn't zoom the UI. A touchpad pinch
  // (ctrlKey without Ctrl held) is left to pageZoomGuard, which cancels it.
  $effect(() => {
    const ctrlKey = trackCtrlKey(window)
    const onWheel = (e: WheelEvent) => {
      if (!e.ctrlKey || !ctrlKey.held()) return
      e.preventDefault()
      const list = (e.target as Element).closest('.scroller')
      if (!list) return
      list.scrollTop += wheelPixels(e.deltaY, e.deltaMode)
      scrollTop = scroller.scrollTop
    }
    nav.addEventListener('wheel', onWheel, { passive: false })
    return () => {
      nav.removeEventListener('wheel', onWheel)
      ctrlKey.dispose()
    }
  })

  // As the tiles grow or shrink with the width, the page at the top of the
  // list stays there: scrollTop is in pixels, so left alone it would point at
  // other pages. Runs after the DOM update, so it starts from the last
  // position seen (scrollTop), not the scroller's, which the browser may have
  // just cut back to a shorter column. Before the current-page effect, which
  // then finds that page where it was and has no reason to jump.
  let anchorLayout: Layout | null = null
  $effect(() => {
    const next = layout
    untrack(() => {
      const prev = anchorLayout
      anchorLayout = next
      if (!prev || prev === next) return
      scroller.scrollTop = anchoredScrollTop(prev, next, scrollTop)
      scrollTop = scroller.scrollTop
    })
  })

  // The current page stays in view as the document scrolls (and on opening,
  // or as the pages change), but not as the width changes: that is the
  // anchor's job above, and centring the page mid-drag would jump.
  // Through $derived, so the effect reruns only when these values change,
  // not whenever any prop is set.
  const currentIndex = $derived(session.currentPage - 1)
  const pageSizes = $derived(session.pageSizes)
  $effect(() => {
    const i = currentIndex
    const h = viewH
    void pageSizes
    untrack(() => {
      const to = scrollToShow(layout, i, scroller.scrollTop, h)
      if (to === null) return
      scroller.scrollTop = to
      scrollTop = scroller.scrollTop
    })
  })

  function open(i: number) {
    session.goToPage(i + 1)
  }

  /** A resize drag: the pointer's client x and the width at the press. */
  let drag: { x: number; width: number } | null = null
  /** Dragging away from the pages widens the sidebar: rightwards when it is on the left. */
  const outward = $derived(side === 'left' ? 1 : -1)

  function onHandleDown(e: PointerEvent) {
    if (!isPrimaryPress(e) || !onresize) return
    e.preventDefault()
    ;(e.currentTarget as HTMLElement).setPointerCapture(e.pointerId)
    drag = { x: e.clientX, width }
  }

  function onHandleMove(e: PointerEvent) {
    if (!drag || !onresize) return
    const next = clampSidebarWidth(drag.width + (e.clientX - drag.x) * outward)
    if (next !== width) onresize(next, false)
  }

  function onHandleUp() {
    if (!drag) return
    drag = null
    onresize?.(width, true)
  }

  function onHandleKey(e: KeyboardEvent) {
    const step = e.key === 'ArrowRight' ? KEY_STEP : e.key === 'ArrowLeft' ? -KEY_STEP : 0
    if (!step || !onresize) return
    e.preventDefault()
    onresize(clampSidebarWidth(width + step * outward), true)
  }
</script>

<nav class="sidebar" bind:this={nav} class:right={side === 'right'} aria-label="Page thumbnails">
  {#if onresize}
    <!-- A focusable separator is the ARIA pattern for a resize handle. -->
    <!-- svelte-ignore a11y_no_noninteractive_tabindex, a11y_no_noninteractive_element_interactions -->
    <div
      class="resize"
      role="separator"
      aria-label="Resize page thumbnails"
      aria-orientation="vertical"
      aria-valuemin={SIDEBAR_WIDTH.min}
      aria-valuemax={SIDEBAR_WIDTH.max}
      aria-valuenow={width}
      tabindex="0"
      title="Drag to resize · double-click to reset"
      onpointerdown={onHandleDown}
      onpointermove={onHandleMove}
      onpointerup={onHandleUp}
      onpointercancel={onHandleUp}
      ondblclick={() => onresize(SIDEBAR_WIDTH.initial, true)}
      onkeydown={onHandleKey}
    ></div>
  {/if}
  {#if view.chapters.length > 0}
    <div class="tabs" role="tablist" aria-label="Sidebar">
      {#each TABS as t (t.id)}
        <button type="button" role="tab" aria-selected={view.tab === t.id} onclick={() => (view.tab = t.id)}>{t.label}</button>
      {/each}
    </div>
  {/if}
  {#if contents}
    <SidebarContents {session} {view} />
  {/if}
  <!-- Hidden rather than removed: without a height it mounts no tiles. -->
  <div class="scroller" class:hidden={contents} bind:this={scroller} onscroll={() => (scrollTop = scroller.scrollTop)}>
    <div class="column" style:height="{layout.totalHeight}px">
      {#each shown as i (i)}
        <SidebarThumb
          {session}
          index={i}
          entry={session.pages[i]}
          first={firsts[i]}
          top={layout.tops[i]}
          height={layout.heights[i]}
          {box}
          {renderBox}
          current={session.currentPage === i + 1}
          onopen={open}
        />
      {/each}
    </div>
  </div>
</nav>

<style>
  .sidebar {
    position: relative;
    display: flex;
    flex-direction: column;
    height: 100%;
    min-height: 0;
    background: var(--bg-deep);
    border-right: 1px solid var(--border);
  }
  .sidebar.right {
    border-right: 0;
    border-left: 1px solid var(--border);
  }
  .tabs {
    flex: none;
    display: flex;
    gap: 2px;
    padding: 4px;
    border-bottom: 1px solid var(--border);
  }
  .tabs button {
    flex: 1 1 auto;
    height: 24px;
    padding: 0 2px;
    background: transparent;
    border: 0;
    border-radius: var(--radius-sm);
    color: var(--text);
    font: inherit;
    font-size: 12px;
    font-weight: 600;
    cursor: pointer;
  }
  .tabs button:hover {
    background: var(--surface-hover);
  }
  .tabs button[aria-selected='true'] {
    background: var(--accent-soft);
    color: var(--text-strong);
  }
  .tabs button:focus-visible {
    outline: 2px solid var(--focus-ring);
    outline-offset: -2px;
  }
  .scroller.hidden {
    display: none;
  }
  .scroller {
    flex: 1;
    min-height: 0;
    overflow-x: hidden;
    overflow-y: auto;
    scrollbar-width: thin;
  }
  .column {
    position: relative;
  }
  /* A strip over the inner edge (the border facing the pages), wider than it looks. */
  .resize {
    position: absolute;
    top: 0;
    bottom: 0;
    right: -3px;
    width: 6px;
    z-index: 1;
    cursor: col-resize;
    touch-action: none;
  }
  .sidebar.right .resize {
    right: auto;
    left: -3px;
  }
  .resize:hover,
  .resize:focus-visible,
  .resize:active {
    background: var(--accent);
    opacity: 0.5;
    outline: none;
  }
</style>
