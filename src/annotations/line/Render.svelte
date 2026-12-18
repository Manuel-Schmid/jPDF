<script lang="ts">
  import type { PageViewport } from 'pdfjs-dist'
  import { arrowHead } from '../../core/geometry/arrow'
  import type { LineAnnotation, Point } from '../../core/session/model'
  import { cssColor } from '../freetext/screen'

  let { a, vp }: { a: LineAnnotation; vp: PageViewport; selected: boolean } = $props()

  const xy = (p: Point) => {
    const [x, y] = vp.convertToViewportPoint(p[0], p[1])
    return `${x} ${y}`
  }
  // One path for line and arrowhead: where they meet, a translucent stroke is
  // not darkened twice (as in the saved appearance). A dashed line's
  // arrowhead is a path of its own, drawn solid: dashed, its short wings
  // would fall apart.
  const line = $derived(a.points.map((p, i) => `${i === 0 ? 'M' : 'L'}${xy(p)}`).join(' '))
  const head = $derived.by(() => {
    const h = a.arrow ? arrowHead(a.points, a.border.width) : null
    return h ? `M${xy(h[0])} L${xy(h[1])} L${xy(h[2])}` : null
  })
  const stroke = $derived({
    fill: 'none',
    stroke: cssColor(a.border.color),
    'stroke-width': a.border.width * vp.scale,
    'stroke-opacity': a.border.opacity < 1 ? a.border.opacity : undefined,
    'stroke-linejoin': 'round' as const,
  })
</script>

<g>
  {#if a.border.dash}
    <path
      d={line}
      {...stroke}
      stroke-dasharray={a.border.dash.map((v) => v * a.border.width * vp.scale).join(' ')}
      stroke-linecap="butt"
    />
    {#if head}<path d={head} {...stroke} stroke-linecap="round" />{/if}
  {:else}
    <path d={head ? `${line} ${head}` : line} {...stroke} stroke-linecap="round" />
  {/if}
</g>
