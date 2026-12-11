<script lang="ts">
  import { withShortcut } from '../../core/registry/shortcuts'
  import ColorPicker from '../../ui/ColorPicker.svelte'
  import Section from '../../ui/Section.svelte'
  import Segmented from '../../ui/Segmented.svelte'
  import Slider from '../../ui/Slider.svelte'
  import type { TextAlign } from '../../core/session/model'
  import { settings } from '../../core/settings/settings.svelte'
  import type { TextStyle } from '../select/styleTypes'
  import { DEFAULT_BACKGROUND, FONT_SIZE_MAX, FONT_SIZE_MIN, steppedFontSize } from './settings'

  // Text box style controls: the text tool's options and a selected box's
  // Style card. `onchange` reports each step of a drag (slider, custom
  // colour), `oncommit` the final value; both with only the changed fields.
  // Beside the font size: A− / A+ (one point smaller or bigger, one commit
  // each; `onstep` when the caller steps each box from its own size) and the
  // bold and italic toggles (both may be on).
  // Alignment, used less often, comes last in its own section.
  let {
    value,
    onchange,
    oncommit,
    onstep,
    canStep = (direction) => steppedFontSize(value.fontSize, direction) !== value.fontSize,
  }: {
    value: TextStyle
    onchange(patch: Partial<TextStyle>): void
    oncommit(patch: Partial<TextStyle>): void
    /** A− / A+ (-1 / 1) clicked; without it, `value`'s size is stepped and committed. */
    onstep?(direction: -1 | 1): void
    /** Whether A− / A+ (-1 / 1) changes anything (the button is off otherwise); by default `value`'s size. */
    canStep?(direction: -1 | 1): boolean
  } = $props()

  function step(direction: -1 | 1): void {
    if (onstep) onstep(direction)
    else oncommit({ fontSize: steppedFontSize(value.fontSize, direction) })
  }

  const ALIGN_OPTIONS: { value: TextAlign; label: string }[] = [
    { value: 'left', label: 'Left' },
    { value: 'center', label: 'Centre' },
    { value: 'right', label: 'Right' },
  ]
</script>

<ColorPicker
  label="Text colour"
  value={value.textColor}
  presets={settings.data.preferences.penPalette}
  onchange={(textColor) => onchange({ textColor })}
  oncommit={(textColor) => oncommit({ textColor })}
/>
<!-- The size steps, bold and italic sit beside the size slider: small buttons, no section of their own. -->
<div class="size-row">
  <div class="size">
    <Slider
      label="Font size"
      min={FONT_SIZE_MIN}
      max={FONT_SIZE_MAX}
      step={1}
      value={value.fontSize}
      unit="pt"
      precision={1}
      onchange={(fontSize) => onchange({ fontSize })}
      oncommit={(fontSize) => oncommit({ fontSize })}
    />
  </div>
  <div class="font-style" role="group" aria-label="Font style">
    <button
      type="button"
      class="step"
      aria-label="Smaller font"
      title={withShortcut('Smaller font (1 pt)', 'text.smaller')}
      disabled={!canStep(-1)}
      onclick={() => step(-1)}
      ><span>A</span><span class="sign">−</span></button
    >
    <button
      type="button"
      class="step"
      aria-label="Bigger font"
      title={withShortcut('Bigger font (1 pt)', 'text.bigger')}
      disabled={!canStep(1)}
      onclick={() => step(1)}
      ><span>A</span><span class="sign">+</span></button
    >
    <button
      type="button"
      class="bold"
      aria-pressed={!!value.bold}
      aria-label="Bold"
      title={withShortcut('Bold', 'text.bold')}
      onclick={() => oncommit({ bold: !value.bold })}>B</button
    >
    <button
      type="button"
      class="italic"
      aria-pressed={!!value.italic}
      aria-label="Italic"
      title={withShortcut('Italic', 'text.italic')}
      onclick={() => oncommit({ italic: !value.italic })}>I</button
    >
  </div>
</div>
<Section title="Background">
  <Segmented
    label="Background"
    options={[
      { value: 'none', label: 'Transparent' },
      { value: 'color', label: 'Colour' },
    ]}
    value={value.background ? 'color' : 'none'}
    onchange={(v) => oncommit({ background: v === 'color' ? (value.background ?? DEFAULT_BACKGROUND) : null })}
  />
  {#if value.background}
    {@const bg = value.background}
    <ColorPicker
      label="Background colour"
      value={bg.color}
      presets={settings.data.preferences.penPalette}
      onchange={(color) => onchange({ background: { ...bg, color } })}
      oncommit={(color) => oncommit({ background: { ...bg, color } })}
    />
    <Slider
      label="Background opacity"
      min={0}
      max={100}
      step={5}
      value={Math.round(bg.opacity * 100)}
      unit="%"
      onchange={(v) => onchange({ background: { ...bg, opacity: v / 100 } })}
      oncommit={(v) => oncommit({ background: { ...bg, opacity: v / 100 } })}
    />
  {/if}
</Section>
<Section title="Alignment">
  <Segmented label="Alignment" options={ALIGN_OPTIONS} value={value.align} onchange={(align) => oncommit({ align })} />
</Section>

<style>
  .size-row {
    display: flex;
    align-items: flex-end;
    gap: 10px;
  }
  .size {
    flex: 1;
    min-width: 0;
  }
  /* Centred on the slider track (the range input is 16px high). */
  .font-style {
    display: flex;
    gap: 4px;
    margin-bottom: -4px;
  }
  button {
    width: 24px;
    height: 24px;
    padding: 0;
    border: none;
    border-radius: var(--radius-sm);
    background: var(--bg-deep);
    color: var(--text);
    font-family: Arial, Helvetica, sans-serif;
    font-size: 13px;
    line-height: 1;
    cursor: pointer;
    transition: background var(--transition), color var(--transition), box-shadow var(--transition);
  }
  button:hover {
    color: var(--text-strong);
    background: var(--surface-hover);
  }
  button[aria-pressed='true'] {
    background: var(--accent-soft);
    color: var(--text-strong);
    box-shadow: inset 0 0 0 1px var(--accent);
  }
  button:focus-visible {
    outline: none;
    box-shadow: 0 0 0 2px var(--focus-ring);
  }
  button:disabled {
    opacity: 0.4;
    cursor: default;
    background: var(--bg-deep);
    color: var(--text);
  }
  /* A and sign centred as one group, both ways; the sign sits at the A's middle. */
  .step {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 1px;
  }
  .step span {
    display: block;
    line-height: 1;
  }
  /* The A as big as the B and I beside it; the sign a little smaller (the app's 12px minimum). */
  .sign {
    font-size: 12px;
  }
  .bold {
    font-weight: bold;
  }
  .italic {
    font-style: italic;
  }
</style>
