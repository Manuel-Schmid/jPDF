<script lang="ts">
  import { toolRegistry, type ToolRegistry } from '../core/registry/tools'
  import type { PresetTool } from '../core/settings/toolPresets'
  import { findTool } from '../toolbar/activeTool.svelte'

  // A toolbar's tools as a row of icons, each drawn with its own settings as
  // the toolbar draws it: what a preset or a shared toolbar holds. An AI tool
  // is left out while AI is off, as in the toolbar. Spans with list roles
  // instead of a <ul>, which is not allowed inside a button (the presets).
  let { tools, prefs, label, registry = toolRegistry }: {
    tools: readonly PresetTool[]
    prefs: { aiEnabled: boolean }
    /** Names the list for screen readers. */
    label: string
    registry?: ToolRegistry
  } = $props()
</script>

<span class="tool-icons" role="list" aria-label={label}>
  {#each tools as t, i (i)}
    {@const def = findTool(registry, t.type, prefs)}
    {#if def}
      <span class="tool" role="listitem" aria-label={def.displayName} title={def.displayName}>
        <def.Icon settings={t.settings} size={20} />
      </span>
    {/if}
  {/each}
</span>

<style>
  .tool-icons {
    display: flex;
    flex-wrap: wrap;
    gap: 4px;
  }
  .tool {
    display: grid;
    place-items: center;
    width: 32px;
    height: 32px;
    color: var(--text);
  }
</style>
