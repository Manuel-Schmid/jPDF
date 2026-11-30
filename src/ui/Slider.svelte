<script lang="ts">
  import { decimalsOf, formatNumber, parseTyped } from './sliderValue'

  let {
    min,
    max,
    step = 1,
    precision = decimalsOf(step),
    unit = '',
    value,
    onchange,
    oncommit,
    label,
  }: {
    min: number
    max: number
    step?: number
    /** Decimals of a typed value (default: those of `step`); typed values need not sit on the step grid. */
    precision?: number
    /** Shown after the value ("pt", "%"); not part of what is typed. */
    unit?: string
    value: number
    /** Every value while dragging. */
    onchange(v: number): void
    /** The final value: on release, a keyboard step, or a typed value (Enter or leaving the field). */
    oncommit?(v: number): void
    label: string
  } = $props()

  const pct = $derived(((value - min) / (max - min)) * 100)
  const text = (v: number) => formatNumber(v, precision)
  const valueText = $derived(unit === '%' ? `${text(value)}%` : unit ? `${text(value)} ${unit}` : text(value))

  /** The value field is being typed into: it shows `draft` instead of `value`. */
  let editing = $state(false)
  let draft = $state('')
  const range = $derived({ min, max, precision })

  function apply(v: number) {
    onchange(v)
    oncommit?.(v)
  }

  /** Applies the typed value (clamped and rounded) if it is a number and differs; else just shows `value` again. */
  function commit() {
    if (!editing) return
    editing = false
    const v = parseTyped(draft, range)
    if (v !== null && v !== parseTyped(String(value), range)) apply(v)
  }

  function onkeydown(e: KeyboardEvent) {
    const field = e.currentTarget as HTMLInputElement
    if (e.key === 'Enter') {
      commit()
      field.blur()
    } else if (e.key === 'Escape') {
      // Cancels the typing only: the options flyout around it stays open.
      e.preventDefault()
      e.stopPropagation()
      editing = false
      field.blur()
    } else if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
      e.preventDefault()
      const base = parseTyped(draft, range) ?? value
      const v = parseTyped(String(base + (e.key === 'ArrowUp' ? step : -step)), range)
      if (v === null) return
      draft = text(v)
      apply(v)
    }
  }
</script>

<div class="slider">
  <span class="head">
    <span class="label">{label}</span>
    <span class="value">
      <input
        class="field"
        type="text"
        inputmode="decimal"
        spellcheck="false"
        autocomplete="off"
        aria-label={label}
        value={editing ? draft : text(value)}
        onfocus={(e) => {
          editing = true
          draft = text(value)
          e.currentTarget.select()
        }}
        oninput={(e) => (draft = e.currentTarget.value)}
        onblur={commit}
        {onkeydown}
      />{#if unit}<span class="unit" class:spaced={unit !== '%'}>{unit}</span>{/if}
    </span>
  </span>
  <input
    type="range"
    {min}
    {max}
    {step}
    {value}
    aria-label={label}
    aria-valuetext={valueText}
    style:--pct="{pct}%"
    oninput={(e) => onchange(Number((e.currentTarget as HTMLInputElement).value))}
    onchange={(e) => oncommit?.(Number((e.currentTarget as HTMLInputElement).value))}
  />
</div>

<style>
  .slider {
    display: flex;
    flex-direction: column;
    gap: 6px;
  }
  .head {
    display: flex;
    justify-content: space-between;
    font-size: 12px;
  }
  .value {
    display: flex;
    align-items: baseline;
    color: var(--text-strong);
    font-variant-numeric: tabular-nums;
  }
  /* Reads as plain text until hovered or focused, then as a small input. */
  .field {
    field-sizing: content;
    min-width: 2ch;
    margin: -1px 0;
    padding: 1px 3px;
    border: none;
    border-radius: var(--radius-sm);
    background: transparent;
    color: inherit;
    font: inherit;
    text-align: right;
    cursor: text;
    transition: background var(--transition), box-shadow var(--transition);
  }
  .field:hover {
    background: var(--surface-hover);
  }
  .field:focus {
    outline: none;
    background: var(--bg-deep);
    box-shadow: 0 0 0 1px var(--accent);
  }
  .unit.spaced {
    margin-left: 0.25em;
  }
  input[type='range'] {
    appearance: none;
    width: 100%;
    height: 16px;
    margin: 0;
    background: transparent;
    cursor: pointer;
  }
  input[type='range']::-webkit-slider-runnable-track {
    height: 4px;
    border-radius: 2px;
    background: linear-gradient(to right, var(--accent) var(--pct), var(--surface-hover) var(--pct));
  }
  input[type='range']::-webkit-slider-thumb {
    appearance: none;
    width: 14px;
    height: 14px;
    margin-top: -5px;
    border-radius: 50%;
    background: var(--text-strong);
    transition: transform var(--transition);
  }
  input[type='range']:hover::-webkit-slider-thumb {
    transform: scale(1.15);
  }
  input[type='range']:focus-visible {
    outline: none;
  }
  input[type='range']:focus-visible::-webkit-slider-thumb {
    box-shadow: 0 0 0 3px var(--accent-soft), 0 0 0 1px var(--accent);
  }
</style>
