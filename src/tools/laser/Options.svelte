<script lang="ts">
  import ColorPicker from '../../ui/ColorPicker.svelte'
  import Segmented from '../../ui/Segmented.svelte'
  import { LASER_COLORS, laserSettings, type LaserSettings } from './settings'

  let { settings, update }: { settings: LaserSettings; update(patch: Partial<LaserSettings>): void } = $props()
  const current = $derived(laserSettings(settings))
</script>

<div class="options">
  <ColorPicker value={current.color} presets={LASER_COLORS} onchange={(color) => update({ color })} />
  <div class="option">
    <span class="label" title="A trail fades away about a second after the pointer lifts; nothing is ever saved">Dragging</span>
    <Segmented
      label="Dragging"
      options={[
        { value: 'trail', label: 'Draws a trail' },
        { value: 'dot', label: 'Dot only' },
      ]}
      value={current.trail ? 'trail' : 'dot'}
      onchange={(v) => update({ trail: v === 'trail' })}
    />
  </div>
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
