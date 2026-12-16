<script lang="ts">
  import Minimize from '@lucide/svelte/icons/minimize'
  import { commands } from '../core/registry/commands'
  import { withShortcut } from '../core/registry/shortcuts'

  let {
    besideToolbar = false,
  }: {
    /** The toolbar shows at the right edge: the button goes left of it. */
    besideToolbar?: boolean
  } = $props()

  /** How long a tap on the top edge (pen, touch: no hover) keeps the button shown. */
  const TAP_REVEAL_MS = 3000

  /**
   * The way out of fullscreen without the keyboard (only mounted in
   * fullscreen): a button at the top-right that shows while the pointer is at
   * the top edge or on the button, as in browsers. Hovering is plain CSS (no
   * work per pointer move); a pen or finger has no hover, so a tap on the edge
   * shows it for a moment. Hidden, it takes no input, so only the thin edge
   * strip is ever in the page area's way.
   */
  let tapped = $state(false)
  let timer: ReturnType<typeof setTimeout> | undefined

  function onEdgeDown(e: PointerEvent) {
    if (e.pointerType === 'mouse') return
    tapped = true
    clearTimeout(timer)
    timer = setTimeout(() => (tapped = false), TAP_REVEAL_MS)
  }

  $effect(() => () => clearTimeout(timer))
</script>

<div class="edge" aria-hidden="true" onpointerdown={onEdgeDown}></div>
<div class="zone" class:tapped class:beside={besideToolbar}>
  <button
    type="button"
    aria-label="Leave fullscreen"
    title={withShortcut('Leave fullscreen', 'view.exitFullscreen')}
    onclick={() => commands.execute('view.exitFullscreen')}
  >
    <Minimize size={16} />
  </button>
</div>

<style>
  /* The thin strip along the top edge that reveals the button. */
  .edge {
    position: fixed;
    top: 0;
    left: 0;
    right: 0;
    height: 6px;
    /* Above the selection bar and flyouts (20); below menus (25), dialogs (30) and toasts (40). */
    z-index: 22;
  }
  /* A finger needs more to hit. */
  @media (any-pointer: coarse) {
    .edge {
      height: 16px;
    }
  }
  /* Touches the top edge, so moving down from the strip onto the button keeps it shown. */
  .zone {
    position: fixed;
    top: 0;
    right: 0;
    padding: 8px 12px;
    z-index: 23;
    opacity: 0;
    pointer-events: none;
    /* Stays for a moment, so the pointer can cut the corner from the edge over the toolbar. */
    transition:
      opacity var(--transition) 300ms,
      pointer-events 0s 300ms allow-discrete;
  }
  .zone.beside {
    right: var(--toolstrip-w);
  }
  .edge:hover + .zone,
  .zone:hover,
  .zone:focus-within,
  .zone.tapped {
    opacity: 1;
    pointer-events: auto;
    transition-delay: 0s;
  }
  button {
    display: flex;
    align-items: center;
    justify-content: center;
    width: 32px;
    height: 32px;
    padding: 0;
    color: var(--text-strong);
    background: var(--surface);
    border: 1px solid var(--border);
    border-radius: var(--radius-sm);
    box-shadow: var(--shadow-soft);
    cursor: pointer;
  }
  button:hover {
    background: var(--surface-hover);
  }
</style>
