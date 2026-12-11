<script lang="ts">
  import type { PageViewport } from 'pdfjs-dist'
  import Bookmark from '@lucide/svelte/icons/bookmark'
  import { annotationKinds } from '../registry/annotationKinds'
  import type { Annotation } from '../session/model'
  import type { PageEntry } from '../session/pages'
  import type { DocumentSession } from '../session/session.svelte'
  import { blankViewport, entryDoc, entryPage, sourceViewport } from './pageSource'
  import { SIDEBAR_TILE, thumbnailSize } from './thumbnailList'
  import { gpuResets } from './gpuReset.svelte'
  import { drawThumbnail, requestThumbnail, thumbnailPx } from './thumbnails'
  import { whenIdle } from './whenIdle'

  let {
    session,
    index,
    entry,
    first,
    top,
    height,
    box,
    renderBox,
    current,
    bookmarked = false,
    onopen,
    onbookmark,
  }: {
    session: DocumentSession
    /** 0-based position in the page list. */
    index: number
    entry: PageEntry
    /** Whether this is the first copy of its file page (only it shows the file's own annotations). */
    first: boolean
    /** Position and height in the column (thumbnailLayout). */
    top: number
    height: number
    /** Width (CSS px) of the preview box as laid out now (it follows a resize drag live). */
    box: number
    /**
     * Width of the preview box the bitmap is rendered for: the sidebar's
     * settled width. While the sidebar is dragged the bitmap is stretched to
     * `box`, and rendered again only once the drag ends.
     */
    renderBox: number
    /** The page the viewer shows. */
    current: boolean
    /** Whether the page is bookmarked: its bookmark (in the preview's corner) then always shows, filled. */
    bookmarked?: boolean
    onopen: (i: number) => void
    /** Toggles the page's bookmark (without the bookmark button when not given). */
    onbookmark?: (i: number) => void
  } = $props()

  /** Edits reach the preview this long after the last change (never mid-edit). */
  const REFRESH_MS = 300

  /** State: a GPU reset replaces it ({#key} below). */
  let canvas = $state<HTMLCanvasElement>()
  let drawn = $state(false)
  const dpr = window.devicePixelRatio || 1

  const pageSize = $derived(session.pageSizes[index] ?? { width: 612, height: 792 })
  const size = $derived(thumbnailSize(pageSize.width, pageSize.height, box))
  /** Scale of the annotation overlay: drawn for the settled size, stretched like the bitmap meanwhile. */
  const k = $derived(thumbnailSize(pageSize.width, pageSize.height, renderBox).w / pageSize.width)

  $effect(() => {
    // After a GPU reset: draw again, into the new canvas (the {#key} below).
    void gpuResets.count
    const shows = entry
    const pdf = entryDoc(session.doc, shows)
    if (!pdf || shows.kind === 'blank') {
      drawn = false
      return
    }
    const rotate = shows.rotate
    const quarter = Math.abs(rotate) % 180 === 90
    // Low resolution, sized for the tallest preview: one cached render serves every rotation.
    const px = thumbnailPx((renderBox * SIDEBAR_TILE.maxH) / SIDEBAR_TILE.box, dpr)
    let cancelled = false
    let cancelRequest = () => {}
    const cancelIdle = whenIdle(() => {
      if (cancelled) return
      pdf
        .then((doc) => {
          if (cancelled) throw new DOMException('Thumbnail no longer needed', 'AbortError')
          const req = requestThumbnail(doc, session.id, shows.source, first, px)
          cancelRequest = req.cancel
          return req.promise
        })
        .then((src) => {
          const c = canvas
          if (cancelled || !c) return
          c.width = quarter ? src.height : src.width
          c.height = quarter ? src.width : src.height
          drawThumbnail(c, src, rotate)
          drawn = true
        })
        .catch((e: unknown) => {
          if (cancelled || session.doc.destroyed || (e instanceof DOMException && e.name === 'AbortError')) return
          console.error(`Failed to render thumbnail of page ${index + 1}`, e)
        })
    })
    return () => {
      cancelled = true
      cancelIdle()
      cancelRequest()
    }
  })

  // Annotations JuliePDF draws itself (pdf.js does not render them), refreshed
  // debounced: a burst of edits redraws the preview once.
  let annotations = $state.raw<Annotation[]>([])
  let primed = false
  $effect(() => {
    const next = session.store.byPage(index)
    if (!primed) {
      primed = true
      annotations = next
      return
    }
    const id = setTimeout(() => (annotations = next), REFRESH_MS)
    return () => clearTimeout(id)
  })

  let vp = $state.raw<PageViewport | null>(null)
  $effect(() => {
    if (annotations.length === 0) return
    const scale = k
    const shows = entry
    if (shows.kind === 'blank') {
      vp = blankViewport(shows.width, shows.height, scale, shows.rotate)
      return
    }
    let cancelled = false
    entryPage(session.doc, shows)
      .then((p) => {
        if (p && !cancelled) vp = sourceViewport(p.page, shows, scale)
      })
      .catch(() => {})
    return () => {
      cancelled = true
    }
  })
</script>

<!-- The bookmark button sits beside the tile button (a button cannot hold another). -->
<div class="thumb" class:bookmarked style:top="{top}px" style:height="{height}px">
<button
  type="button"
  class="tile"
  class:current
  aria-label="Page {index + 1}"
  aria-current={current ? 'page' : undefined}
  onclick={() => onopen(index)}
>
  <span class="page" class:loading={entry.kind !== 'blank' && !drawn} style:width="{size.w}px" style:height="{size.h}px">
    <!-- The paper, apart from .page: dark page colours filter it without the current page's outline. -->
    <span class="paper">
      <!-- A new canvas after a GPU reset: the old one may never get its context back. -->
      {#key gpuResets.count}
        <canvas bind:this={canvas}></canvas>
      {/key}
      {#if annotations.length > 0 && vp}
        <svg class="annotations" viewBox="0 0 {vp.width} {vp.height}" preserveAspectRatio="none" width="100%" height="100%">
          {#each annotations as a (a.id)}
            {@const K = annotationKinds.get(a.kind)}
            <K.Render {a} {vp} selected={false} />
          {/each}
        </svg>
      {/if}
    </span>
  </span>
  <span class="label">{index + 1}</span>
</button>
{#if onbookmark}
  <!-- In the preview's top-right corner (the preview is centred in the tile): a small icon, no box. -->
  <button
    type="button"
    class="mark"
    style:left="calc(50% + {size.w / 2 - 22}px)"
    aria-label={bookmarked ? `Remove bookmark from page ${index + 1}` : `Bookmark page ${index + 1}`}
    aria-pressed={bookmarked}
    title={bookmarked ? 'Remove bookmark' : 'Bookmark page'}
    onclick={() => onbookmark(index)}
  >
    <Bookmark size={16} />
  </button>
{/if}
</div>

<style>
  .thumb {
    position: absolute;
    left: 8px;
    right: 8px;
  }
  .tile {
    position: absolute;
    inset: 0;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: flex-end;
    gap: 4px;
    padding: 8px 0 0;
    background: transparent;
    border: 0;
    border-radius: var(--radius-md);
    color: var(--text);
    font: inherit;
    font-size: 12px;
    cursor: pointer;
  }
  .tile:hover {
    background: var(--surface-hover);
  }
  .tile:focus-visible {
    outline: 2px solid var(--focus-ring);
    outline-offset: -2px;
  }
  .page {
    position: relative;
    flex: none;
    overflow: hidden;
    background: var(--page-bg);
    box-shadow: var(--page-shadow);
  }
  .page.loading {
    background: var(--page-loading);
  }
  .tile.current .page {
    outline: 2px solid var(--accent);
    outline-offset: 2px;
  }
  .paper {
    position: absolute;
    inset: 0;
  }
  :global(:root[data-page-colors='dark']) .paper,
  :global(:root[data-page-colors='theme'][data-theme='dark']) .paper {
    background: var(--page-bg);
    filter: var(--page-dark-filter);
  }
  :global(:root[data-page-colors]) .page.loading .paper {
    background: var(--page-loading);
  }
  canvas,
  .annotations {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
  }
  .annotations {
    pointer-events: none;
  }
  .label {
    flex: none;
    height: 20px;
    line-height: 20px;
    font-variant-numeric: tabular-nums;
  }
  .tile.current .label {
    color: var(--accent-text);
    font-weight: 600;
  }
  /*
   * Shown on hover or focus, always when bookmarked. No box: a soft shadow
   * keeps the icon readable on light and dark pages alike.
   */
  .mark {
    position: absolute;
    top: 10px;
    display: grid;
    place-items: center;
    width: 20px;
    height: 20px;
    padding: 0;
    background: transparent;
    border: 0;
    border-radius: var(--radius-sm);
    color: #fff;
    cursor: pointer;
    opacity: 0;
  }
  .mark :global(svg) {
    fill: rgba(0, 0, 0, 0.35);
    filter: drop-shadow(0 1px 1.5px rgba(0, 0, 0, 0.6));
  }
  .thumb:hover .mark,
  .mark:focus-visible,
  .bookmarked .mark {
    opacity: 1;
  }
  .bookmarked .mark {
    color: var(--accent);
  }
  .bookmarked .mark :global(svg) {
    fill: currentColor;
  }
  .mark:hover :global(svg) {
    transform: scale(1.15);
  }
  .mark:focus-visible {
    outline: 2px solid var(--focus-ring);
    outline-offset: 1px;
  }
</style>
