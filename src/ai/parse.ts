/**
 * Reading the model's streamed answer: one JSON object per line,
 * `{ "page": 3, "text": "…" }`. Models are not always tidy, so a line may
 * come in a code fence, with a trailing comma, inside an array bracket or as
 * a broken fragment; anything that is not a usable object is skipped. An
 * answer copied from a chat's rendered page (rather than with its copy
 * button) may also run several objects together on one line.
 */

export interface ParsedLine {
  page: number
  text: string
}

/** The explanation in one answer line, or null when the line carries none. */
export function parseAnswerLine(line: string): ParsedLine | null {
  let t = line.trim()
  if (t.startsWith('```')) return null
  // A JSON array spread over lines: "[{…}," / "{…}]".
  t = t.replace(/^\[\s*/, '').replace(/\s*\]$/, '').replace(/,\s*$/, '')
  if (!t.startsWith('{') || !t.endsWith('}')) return null
  let v: unknown
  try {
    v = JSON.parse(t)
  } catch {
    return null
  }
  if (typeof v !== 'object' || v === null) return null
  const o = v as Record<string, unknown>
  const page = typeof o.page === 'string' ? Number(o.page) : o.page
  const text = typeof o.text === 'string' ? o.text.trim() : null
  if (typeof page !== 'number' || !Number.isInteger(page) || page < 1 || !text) return null
  return { page, text }
}

/**
 * The top-level `{…}` spans of `line`, found by matching braces outside
 * JSON strings (a `}` inside an explanation does not end its object).
 */
function objectSpans(line: string): string[] {
  const out: string[] = []
  let depth = 0
  let start = -1
  let inString = false
  for (let i = 0; i < line.length; i++) {
    const c = line[i]
    if (inString) {
      if (c === '\\') i++
      else if (c === '"') inString = false
    } else if (c === '"') {
      if (depth > 0) inString = true
    } else if (c === '{') {
      if (depth++ === 0) start = i
    } else if (c === '}' && depth > 0 && --depth === 0) {
      out.push(line.slice(start, i + 1))
    }
  }
  return out
}

/**
 * Every explanation in one answer line: usually one (see parseAnswerLine),
 * several when objects run together (`{…} {…}`, `{…},{…}`, `[{…}, {…}]`),
 * none when the line carries none.
 */
export function parseAnswerLines(line: string): ParsedLine[] {
  const one = parseAnswerLine(line)
  if (one) return [one]
  if (line.indexOf('{') === line.lastIndexOf('{')) return []
  return objectSpans(line).flatMap((s) => parseAnswerLine(s) ?? [])
}
