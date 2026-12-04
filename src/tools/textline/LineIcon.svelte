<script lang="ts">
  import type { RGB } from '../../core/session/model'
  import { iconColor } from '../../ui/color'

  /** A letter in the toolbar's text colour with the line in the tool's colour. */
  let { color, size, letter, line }: { color: RGB; size: number; letter: string[]; line: number } = $props()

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
  {#each letter as d (d)}
    <path {d} />
  {/each}
  <line x1="4" x2="20" y1={line} y2={line} stroke={iconColor(color)} stroke-width="2.5" />
</svg>

<style>
  svg {
    display: block;
  }
</style>
