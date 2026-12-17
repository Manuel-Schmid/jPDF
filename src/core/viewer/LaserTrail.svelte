<script lang="ts">
  import type { SessionToolState } from '../session/toolState.svelte'
  import { FADE_MS, TrailLayer } from './laserTrail'

  // The laser pointer's strokes (see TrailLayer): one layer over all pages,
  // mounted by the viewer only while an ephemeral tool is active.
  let { tools, scale }: { tools: SessionToolState; scale: number } = $props()

  let svg: SVGSVGElement
  let layer: TrailLayer | null = null

  $effect(() => {
    const l = new TrailLayer(svg)
    layer = l
    tools.trail = l
    return () => {
      l.clear()
      if (tools.trail === l) tools.trail = null
      layer = null
    }
  })

  // A zoom moves the pages under the strokes: they would point at the wrong spot.
  $effect(() => {
    void scale
    layer?.clear()
  })
</script>

<svg class="laser-trail" bind:this={svg} style:--fade="{FADE_MS}ms" aria-hidden="true"></svg>

<style>
  .laser-trail {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    overflow: visible;
    pointer-events: none;
    /* Above the pages and their overlays. */
    z-index: 5;
  }
  .laser-trail :global(.fading) {
    /* Stays a moment, then fades: the whole wait is --fade, after which the stroke is removed. */
    animation: laser-fade var(--fade) linear forwards;
  }
  @keyframes laser-fade {
    0%,
    55% {
      opacity: 1;
    }
    100% {
      opacity: 0;
    }
  }
</style>
