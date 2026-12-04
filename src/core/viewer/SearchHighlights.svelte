<script lang="ts" module>
  import type { SearchHit } from './search'

  /**
   * The hits' exact boxes (PDF user space), once worked out: they hold at any
   * zoom, and a running search publishes the same hits again and again.
   */
  const exact = new WeakMap<SearchHit, number[][]>()
</script>

<script lang="ts">
  import type { PageViewport } from 'pdfjs-dist'
  import type { TextMarkupAnnotation } from '../session/model'
  import type { PageEntry } from '../session/pages'
  import { entryOf, sourceViewport } from './pageSource'
  import type { PdfDoc } from './pdfEngine'
  import { quadOutline } from '../geometry/quads'
  import { markupFromSelection } from '../../tools/shared/textMarkup'
  import { quadToViewport } from './search'
  import { onTextLayer, textLayerFor, type TextLayerPage } from './textLayers'

  let {
    doc,
    pageNumber,
    entry,
    scale,
    hits,
    current = null,
  }: {
    doc: PdfDoc
    /** 1-based position in the page list. */
    pageNumber: number
    entry?: PageEntry
    /** CSS scale. */
    scale: number
    /** The search hits on this page. */
    hits: readonly SearchHit[]
    /** The hit the search is on (drawn stronger). */
    current?: SearchHit | null
  } = $props()

  let viewport = $state.raw<PageViewport | null>(null)

  $effect(() => {
    const shows = entryOf(pageNumber, entry)
    const s = scale
    if (shows.kind !== 'source') {
      viewport = null
      return
    }
    let cancelled = false
    doc
      .getPage(shows.source + 1)
      .then((page) => {
        if (!cancelled) viewport = sourceViewport(page, shows, s)
      })
      .catch(() => {})
    return () => {
      cancelled = true
    }
  })

  let svg: SVGSVGElement
  /** Bumped when exact boxes were added, which are not reactive themselves. */
  let placed = $state(0)

  /** Where the text marker would highlight the hit's text; null when its text is not in the layer. */
  function boxesOf(hit: SearchHit, el: Element, info: TextLayerPage): number[][] | null {
    const first = hit.parts?.[0]
    const last = hit.parts?.at(-1)
    const start = first && info.textNode?.(first.item)
    const end = last && info.textNode?.(last.item)
    if (!start || !end) return null
    const range = document.createRange()
    range.setStart(start, first.from)
    range.setEnd(end, last.to)
    const [marked] = markupFromSelection(
      { rangeCount: 1, getRangeAt: () => range },
      (page, quads) => ({ page, quads }) as TextMarkupAnnotation,
      [[el, info]],
    )
    return marked ? marked.quads.map((q) => quadOutline(q).flat()) : null
  }

  // The hits' boxes are estimates (see SearchHit): here, on displayed pages
  // only, they are moved to where a highlight of the same text would be.
  $effect(() => {
    const list = hits
    let cancelled = false
    async function place() {
      const missing = list.filter((h) => !exact.has(h))
      const layer = missing.length > 0 ? textLayerFor(svg) : null
      if (!layer) return
      const [el, info] = layer
      await info.prepareTextEdges?.()
      // Re-rendered meanwhile (zoom): its new layer calls this again.
      if (cancelled || textLayerFor(svg)?.[1] !== info) return
      for (const h of missing) {
        const boxes = boxesOf(h, el, info)
        if (boxes) exact.set(h, boxes)
      }
      placed++
    }
    void place()
    const stop = onTextLayer(() => void place())
    return () => {
      cancelled = true
      stop()
    }
  })

  const shapes = $derived.by(() => {
    const vp = viewport
    void placed
    if (!vp) return []
    return hits.flatMap((h) => (exact.get(h) ?? h.quads).map((q) => ({ points: quadToViewport(q, vp).join(','), current: h === current })))
  })
</script>

<!-- Drawn over the page, never part of it: nothing here is saved into the PDF. -->
<svg bind:this={svg} class="search-hits" aria-hidden="true">
  {#each shapes as s, i (i)}
    <polygon points={s.points} class:current={s.current} />
  {/each}
</svg>

<style>
  .search-hits {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    overflow: visible;
    pointer-events: none;
    mix-blend-mode: multiply;
  }
  polygon {
    fill: rgb(255 212 0 / 0.45);
  }
  polygon.current {
    fill: rgb(255 128 0 / 0.65);
    stroke: rgb(230 100 0);
    stroke-width: 1;
  }
</style>
