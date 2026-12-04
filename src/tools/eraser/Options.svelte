<script lang="ts">
  import Segmented from '../../ui/Segmented.svelte'
  import Slider from '../../ui/Slider.svelte'
  import { eraserSettings, MAX_DIAMETER, MIN_DIAMETER, type EraserMode, type EraserSettings } from './index'

  // Partial cuts pen and marker strokes; the right-button and pen erasers follow these settings too (eraserSettingsOf).
  let { settings, update }: { settings: EraserSettings; update(patch: Partial<EraserSettings>): void } = $props()
  const current = $derived(eraserSettings(settings))
</script>

<div class="options">
  <div class="option">
    <span class="label" title="Partial erases only the part of a pen or marker stroke under the eraser; text markup and shapes are always erased whole">
      Erase
    </span>
    <Segmented
      label="Erase"
      options={[
        { value: 'stroke' as EraserMode, label: 'Whole stroke' },
        { value: 'partial' as EraserMode, label: 'Partial' },
      ]}
      value={current.mode}
      onchange={(mode) => update({ mode })}
    />
  </div>
  {#if current.mode === 'partial'}
    <Slider
      label="Diameter"
      unit="px"
      min={MIN_DIAMETER}
      max={MAX_DIAMETER}
      value={current.diameter}
      onchange={(diameter) => update({ diameter })}
    />
  {/if}
</div>

<style>
  .options {
    display: flex;
    flex-direction: column;
    gap: 14px;
  }
  .option {
    display: flex;
    flex-direction: column;
    gap: 6px;
  }
  .label {
    font-size: 12px;
  }
</style>
