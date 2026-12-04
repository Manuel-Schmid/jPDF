<script lang="ts">
  import { iconColor, iconFill, liftForToolbar, prefersDarkInk, TOOLBAR_STRIP, TOOLBAR_STRIP_LIGHT } from '../../ui/color'
  import { iconOpacity } from '../shared/iconStyle'
  import type { MarkerSettings } from './settings'

  /**
   * Shows the mode: text mode is a highlighted "T" (the square in the
   * marker's colour and opacity), freehand mode the marker pen in its colour.
   */
  let { settings, size }: { settings: MarkerSettings; size: number } = $props()

  const color = $derived(iconColor(settings.color))
  const bandOpacity = $derived(iconOpacity(settings.opacity, 0.35))
  // The "T" is in the toolbar's text colour (light in the dark theme, dark in
  // the light one) unless the opposite ink reads better on the band, which each
  // theme blends over its own strip. CSS applies the one for the current theme.
  const darkInk = $derived(prefersDarkInk(liftForToolbar(settings.color), bandOpacity, TOOLBAR_STRIP))
  const lightInk = $derived(!prefersDarkInk(settings.color, bandOpacity, TOOLBAR_STRIP_LIGHT))
</script>

<svg
  width={size}
  height={size}
  viewBox="0 0 24 24"
  fill="none"
  stroke-width="2"
  stroke-linecap="round"
  stroke-linejoin="round"
  aria-hidden="true"
  data-mode={settings.mode}
>
  {#if settings.mode === 'text'}
    <rect
      class="band"
      x="3"
      y="3"
      width="18"
      height="18"
      rx="2.5"
      stroke="none"
      fill={iconFill(settings.color)}
      fill-opacity={bandOpacity}
    />
    <!-- A highlighted "T", in whichever ink reads better on the band. -->
    <path class="glyph" class:ink-dark={darkInk} class:ink-light={lightInk} d="M12 7.5v9M8 9V7.5h8V9M10 16.5h4" stroke="currentColor" />
  {:else}
    <!-- Lucide's highlighter. -->
    <g stroke={color}>
      <path d="m9 11-6 6v3h9l3-3" />
      <path d="m22 12-4.6 4.6a2 2 0 0 1-2.8 0l-5.2-5.2a2 2 0 0 1 0-2.8L14 4" />
    </g>
  {/if}
</svg>

<style>
  svg {
    display: block;
  }
  .glyph {
    color: var(--text-strong);
  }
  :global(:root:not([data-theme='light'])) .glyph.ink-dark,
  :global(:root[data-theme='light']) .glyph.ink-light {
    color: var(--bg-deep);
  }
</style>
