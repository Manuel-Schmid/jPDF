<script lang="ts">
  import ChevronRight from '@lucide/svelte/icons/chevron-right'
  import { untrack } from 'svelte'
  import type { DocumentSession } from '../session/session.svelte'
  import { followLink } from './followLink'
  import { type Chapter, type ChapterPlace, chapterAt, chapterSpots, locateChapter, unfoldedRows } from './outline'
  import type { SidebarState } from './sidebarState.svelte'

  /**
   * The PDF's table of contents: click a chapter to go to it; the one being
   * read is marked (its nearest listed parent while it is folded away). Rows
   * are all ROW px tall and only those in view are mounted, and only listed
   * chapters are located in the document, so a huge outline stays cheap.
   */
  let { session, view }: { session: DocumentSession; view: SidebarState } = $props()

  const ROW = 28
  const PAD = 4
  const OVERSCAN = 5
  /** Deeper levels are not indented further: the sidebar is narrow. */
  const MAX_INDENT = 6
  /** Chapters located at once, so a long list doesn't hold up the pages' rendering. */
  const BATCH = 200

  let scroller: HTMLDivElement
  let scrollTop = $state(0)
  let viewH = $state(0)

  const rows = $derived(unfoldedRows(view.chapters, view.unfolded))
  const first = $derived(Math.max(0, Math.floor((scrollTop - PAD) / ROW) - OVERSCAN))
  const shown = $derived(rows.slice(first, Math.ceil((scrollTop + viewH) / ROW) + OVERSCAN))

  $effect(() => {
    viewH = scroller.clientHeight
    if (typeof ResizeObserver === 'undefined') return
    const ro = new ResizeObserver(() => (viewH = scroller.clientHeight))
    ro.observe(scroller)
    return () => ro.disconnect()
  })

  let places = $state.raw<ReadonlyMap<Chapter, ChapterPlace[]>>(new Map())
  $effect(() => {
    const doc = session.doc
    const listed = rows
    let cancelled = false
    void (async () => {
      const missing = untrack(() => listed.filter((r) => !places.has(r.chapter)))
      for (let i = 0; i < missing.length && !cancelled; i += BATCH) {
        const found = await Promise.all(
          missing.slice(i, i + BATCH).map(async ({ chapter }) => [chapter, await locateChapter(doc, chapter)] as const),
        )
        if (!cancelled) places = new Map([...places, ...found])
      }
    })()
    return () => {
      cancelled = true
    }
  })

  const spots = $derived(chapterSpots(rows.map((r) => r.chapter), places, session.pages))

  const found = $derived(new Set(spots.map((s) => s.chapter)))
  /** Whether a chapter's pages are known to be gone from the document. */
  const isGone = (c: Chapter) => places.has(c) && !found.has(c) && c.targets.length > 0 && c.targets.every((t) => t.kind === 'dest')

  /**
   * The chapter just clicked and the scroll position it led to: marked while
   * the view stays there, even if a short next chapter reaches the reading
   * line or the document ends before the chapter can be at the top.
   */
  let clicked = $state.raw<{ chapter: Chapter; top: number } | null>(null)
  const current = $derived.by(() => {
    const c = clicked
    if (c && Math.abs(session.scrollTop - c.top) < 2 && spots.some((s) => s.chapter === c.chapter)) return c.chapter
    // The line currentPage is read at too.
    return chapterAt(spots, session.layout.tops, session.scale, session.scrollTop + session.viewportH / 3)
  })

  // The marked chapter stays in view as the document scrolls.
  $effect(() => {
    const chapter = current
    const h = viewH
    if (!chapter || h <= 0) return
    untrack(() => {
      const top = PAD + rows.findIndex((r) => r.chapter === chapter) * ROW
      if (top >= scroller.scrollTop && top + ROW <= scroller.scrollTop + h) return
      scroller.scrollTop = Math.max(0, top + ROW / 2 - h / 2)
      scrollTop = scroller.scrollTop
    })
  })

  async function open(chapter: Chapter) {
    if (chapter.targets.length === 0) return toggle(chapter)
    if (isGone(chapter)) return
    try {
      for (const target of chapter.targets) {
        if (await followLink(session, { target }, session.currentPage - 1)) break
      }
      clicked = { chapter, top: session.scrollTop }
    } catch (e) {
      console.error('Failed to go to chapter', e)
    }
  }

  function toggle(chapter: Chapter) {
    if (chapter.items.length === 0) return
    if (!view.unfolded.delete(chapter.id)) view.unfolded.add(chapter.id)
  }
</script>

<div class="scroller" bind:this={scroller} onscroll={() => (scrollTop = scroller.scrollTop)}>
  <div class="column" style:height="{rows.length * ROW + 2 * PAD}px">
    {#each shown as { chapter, depth }, k (chapter.id)}
      {@const unfolded = view.unfolded.has(chapter.id)}
      {@const gone = isGone(chapter)}
      <div
        class="row"
        class:current={chapter === current}
        style:top="{PAD + (first + k) * ROW}px"
        style:height="{ROW}px"
        style:padding-left="{Math.min(depth, MAX_INDENT) * 12}px"
      >
        {#if chapter.items.length > 0}
          <button
            type="button"
            class="fold"
            class:unfolded
            aria-label="{unfolded ? 'Fold' : 'Unfold'} {chapter.title}"
            aria-expanded={unfolded}
            onclick={() => toggle(chapter)}
          >
            <ChevronRight size={14} />
          </button>
        {:else}
          <span class="fold"></span>
        {/if}
        <button
          type="button"
          class="title"
          class:gone
          title={gone ? `${chapter.title} (page removed)` : chapter.title}
          aria-disabled={gone || undefined}
          aria-current={chapter === current ? 'true' : undefined}
          onclick={() => void open(chapter)}
        >
          {chapter.title}
        </button>
      </div>
    {/each}
  </div>
</div>

<style>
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
  .row {
    position: absolute;
    left: 4px;
    right: 4px;
    display: flex;
    align-items: stretch;
    box-sizing: border-box;
    border-radius: var(--radius-sm);
    color: var(--text);
  }
  .row:hover {
    background: var(--surface-hover);
  }
  .row.current {
    background: var(--accent-soft);
    color: var(--text-strong);
  }
  button {
    padding: 0;
    background: transparent;
    border: 0;
    color: inherit;
    font: inherit;
    font-size: 12px;
    cursor: pointer;
  }
  button:focus-visible {
    outline: 2px solid var(--focus-ring);
    outline-offset: -2px;
    border-radius: var(--radius-sm);
  }
  .fold {
    flex: none;
    display: flex;
    align-items: center;
    justify-content: center;
    width: 18px;
  }
  .fold.unfolded {
    transform: rotate(90deg);
  }
  .title {
    flex: 1;
    min-width: 0;
    padding-right: 6px;
    overflow: hidden;
    text-align: left;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .title.gone {
    opacity: 0.45;
    cursor: default;
  }
  .current .title {
    font-weight: 600;
  }
</style>
