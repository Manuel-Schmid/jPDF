<script lang="ts">
  import { iconColor, iconFill } from '../../ui/color'
  import { iconOpacity, iconStrokeWidth } from '../shared/iconStyle'
  import { isLineShape, lineBorder, type ShapeSettings } from './settings'

  /**
   * A mini preview of what the tool draws: the current shape with its border
   * (colour, width, opacity, dashes or dots) and fill. A dashed or dotted
   * border shows its pattern scaled to the icon's stroke width, with flat
   * ends and a solid arrowhead, as drawn on the page. A shape without border gets a faint
   * dashed outline in the toolbar's text colour, so it keeps its outline
   * (and reads as "no border") even with a faint fill.
   */
  let { settings, size }: { settings: ShapeSettings; size: number } = $props()

  const line = $derived(isLineShape(settings.shape))
  // Lines always have a stroke: the border, or the one last turned off.
  const border = $derived(line ? lineBorder(settings) : settings.border)
  const fill = $derived(line ? null : settings.fill)

  const stroke = $derived(
    border
      ? {
          color: iconColor(border.color),
          width: iconStrokeWidth(border.width),
          opacity: iconOpacity(border.opacity, 0.3),
        }
      : null,
  )
  const dash = $derived(stroke && border?.dash?.length ? border.dash.map((v) => v * stroke.width).join(' ') : undefined)
  // Box shapes only; `fill="none"` for lines and shapes without fill.
  const paint = $derived(fill ? { color: iconFill(fill.color), opacity: iconOpacity(fill.opacity, 0.15) } : null)
</script>

<svg
  width={size}
  height={size}
  viewBox="0 0 24 24"
  stroke-linecap="round"
  stroke-linejoin="round"
  aria-hidden="true"
  data-shape={settings.shape}
>
  <g
    fill={paint?.color ?? 'none'}
    fill-opacity={paint?.opacity}
    stroke={stroke?.color ?? 'currentColor'}
    stroke-width={stroke?.width ?? 1}
    stroke-opacity={stroke?.opacity ?? 0.6}
    stroke-dasharray={stroke ? dash : '2 2'}
    stroke-linecap={dash ? 'butt' : undefined}
  >
    {#if settings.shape === 'rect'}
      <rect x="4" y="5" width="16" height="14" rx="1.5" />
    {:else if settings.shape === 'circle'}
      <circle cx="12" cy="12" r="8" />
    {:else if settings.shape === 'line'}
      <line x1="5" y1="19" x2="19" y2="5" />
    {:else if settings.shape === 'arrow' && dash}
      <!-- Dashed: the head is solid, as on the page. -->
      <path d="M5 19 18 6" />
      <path d="M10 6h8v8" stroke-dasharray="none" stroke-linecap="round" />
    {:else if settings.shape === 'arrow'}
      <!-- One path: its stroke is painted once, so the head doesn't darken where it meets the shaft. -->
      <path d="M5 19 18 6M10 6h8v8" />
    {:else if settings.shape === 'bracket'}
      <path d="M15 4H9v16h6" />
    {:else}
      <polyline points="4,18 9,8 14,15 20,6" />
    {/if}
  </g>
</svg>

<style>
  svg {
    display: block;
  }
</style>
