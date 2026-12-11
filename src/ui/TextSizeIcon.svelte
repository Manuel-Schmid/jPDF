<script lang="ts">
  // An "A" with a caret up (bigger) or down (smaller), drawn like the lucide
  // icons: every text size button (text boxes, explanation fields) uses it,
  // so making text bigger or smaller always looks the same.
  let { dir, size = 14 }: { dir: 1 | -1; size?: number } = $props()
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
  <path d="M2 21 8 5l6 16M4.5 15h7" />
  <path d={dir === 1 ? 'm16 9 3-3 3 3' : 'm16 6 3 3 3-3'} />
</svg>
