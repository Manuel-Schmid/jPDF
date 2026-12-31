/** What kind of value `v` is; null counts as an object (optional parts such as a fill are null when off). */
export function kind(v: unknown): string {
  if (Array.isArray(v)) return 'array'
  return v === null ? 'object' : typeof v
}

const isColor = (v: unknown): boolean =>
  Array.isArray(v) && v.length === 3 && v.every((c) => typeof c === 'number' && c >= 0 && c <= 1)

/**
 * Whether a tool can use `v` for a setting whose default is `fallback`: the
 * same kind of value, a colour (every array in tool settings is one) with
 * three channels in 0..1, a finite number that is positive if the default is,
 * and an object (a border, a fill) whose own values are usable too.
 */
export function usable(v: unknown, fallback: unknown): boolean {
  if (kind(v) !== kind(fallback)) return false
  if (Array.isArray(v)) return isColor(v)
  if (typeof v === 'number') return Number.isFinite(v) && (v > 0 || (v === 0 && fallback === 0))
  if (v === null || typeof v !== 'object') return true
  const o = v as Record<string, unknown>
  return isColor(o.color) && ['width', 'opacity'].every((k) => o[k] === undefined || (Number.isFinite(o[k]) && (o[k] as number) >= 0))
}

/**
 * Stored tool settings with every unusable value replaced by the tool's
 * default (a damaged or hand-edited settings file: one such value would keep
 * the whole toolbar from showing, and end up in annotations). Settings not in
 * the defaults stay as they are and missing ones stay missing (the tools know
 * what older versions did not write). The same object when nothing had to be
 * repaired.
 */
export function repairSettings(defaults: unknown, stored: unknown): unknown {
  const fallback = JSON.parse(JSON.stringify(defaults ?? {})) as Record<string, unknown>
  if (typeof stored !== 'object' || stored === null || Array.isArray(stored)) return fallback
  const o = stored as Record<string, unknown>
  const bad = Object.keys(fallback).filter((k) => o[k] !== undefined && !usable(o[k], fallback[k]))
  return bad.length === 0 ? stored : { ...o, ...Object.fromEntries(bad.map((k) => [k, fallback[k]])) }
}
