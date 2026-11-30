/**
 * The number typed into a slider's value field (see Slider.svelte): parsed,
 * clamped to the slider's range and rounded to its precision. Typed values
 * need not sit on the slider's step grid (2.3 pt on a 0.5-step width slider).
 */

/** Decimals of `step` (0.5 → 1, 5 → 0): the default precision of typed values. */
export function decimalsOf(step: number): number {
  const s = String(step)
  const dot = s.indexOf('.')
  return dot < 0 ? 0 : s.length - dot - 1
}

const round = (v: number, precision: number) => {
  const k = 10 ** precision
  return Math.round(v * k) / k
}

/**
 * The value of `text` within `min`..`max`, rounded to `precision` decimals;
 * null when it is not a number. `,` counts as the decimal separator, and a
 * typed unit (`pt`, `%`) or spaces around the number are ignored.
 */
export function parseTyped(
  text: string,
  { min, max, precision }: { min: number; max: number; precision: number },
): number | null {
  const s = text.trim().replace(/\s*(pt|%)$/i, '').replace(',', '.')
  if (!/^[-+]?(\d+\.?\d*|\.\d+)$/.test(s)) return null
  const v = Number(s)
  if (!Number.isFinite(v)) return null
  return round(Math.min(max, Math.max(min, v)), precision)
}

/** `v` with at most `precision` decimals and no trailing zeros (3 → "3", 2.30 → "2.3"). */
export function formatNumber(v: number, precision: number): string {
  return String(round(v, precision))
}
