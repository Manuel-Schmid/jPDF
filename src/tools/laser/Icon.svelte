<script lang="ts">
  import { iconColor } from '../../ui/color'
  import { laserSettings, type LaserSettings } from './settings'

  /** A laser pointer (the stick, in the toolbar's colour) and its dot in the laser colour, with rays. */
  let { settings, size }: { settings: LaserSettings; size: number } = $props()

  const color = $derived(iconColor(laserSettings(settings).color))
</script>

<svg
  width={size}
  height={size}
  viewBox="0 0 24 24"
  fill="none"
  stroke="currentColor"
  stroke-width="2"
  stroke-linecap="round"
  stroke-linejoin="round"
  aria-hidden="true"
>
  <path d="M3 21l8-8" stroke-width="3" />
  <circle class="dot" cx="16.5" cy="7.5" r="2.5" fill={color} stroke="none" />
  <path class="rays" d="M16.5 1.5v1.5M22.5 7.5H21M20.7 3.3l-1 1M20.7 11.7l-1-1M12.3 3.3l1 1" stroke={color} stroke-width="1.5" />
</svg>

<style>
  svg {
    display: block;
  }
</style>
