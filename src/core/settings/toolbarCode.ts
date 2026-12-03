import type { ToolDefinition, ToolRegistry } from '../registry/tools'
import { findTool } from '../../toolbar/activeTool.svelte'
import { PREFERENCES } from './preferences'
import { PALETTE_KEYS, RETIRED_TOOLS, withEditingToolsFirst, type Palettes } from './settings.svelte'
import type { PresetTool } from './toolPresets'

/**
 * Toolbar share codes (#25): the toolbar as one line of text, to paste into
 * a chat, an email or a note and back into Settings → Toolbar on another PC.
 *
 * A code is `jpdf1:` + base64url (no padding) of the deflate-raw compressed
 * JSON `{ toolbar: PresetTool[], palettes?: Palettes }`: the preset shape
 * without instance ids, and the user's colour palettes (#294; older codes
 * have none, and older versions ignore them).
 * The `1` is the format version: a later format gets a new prefix, and this
 * version rejects codes it cannot read instead of guessing.
 *
 * A code is text from anyone, so decoding trusts nothing in it: unlike
 * settings.json (the app's own file), every tool and setting is checked.
 */

const PREFIX = 'jpdf1:'
/**
 * A toolbar file (#243) holds a code and a trailing newline, nothing else:
 * one format and one validation path, and its text still pastes as a code.
 */
export const TOOLBAR_FILE_EXTENSION = 'jpdftoolbar'

/** The toolbar files among `paths`, case-insensitively. */
export function toolbarFilePaths(paths: readonly string[]): string[] {
  return paths.filter((p) => p.toLowerCase().endsWith(`.${TOOLBAR_FILE_EXTENSION}`))
}
/** Longer pasted text is rejected unread (a real toolbar is a few hundred characters). */
export const MAX_CODE_LENGTH = 20_000
/** The decompressed JSON is read up to this many bytes, then rejected (a tiny code can inflate a lot). */
export const MAX_JSON_BYTES = 200_000
/** More tools than any real toolbar holds. */
const MAX_TOOLS = 64

/** What a code holds; `palettes` has only the valid ones in it. */
export interface SharedToolbar {
  toolbar: PresetTool[]
  palettes: Palettes
}

/** The code for a toolbar (every tool with its settings and lock, without instance ids) and colour palettes. */
export async function encodeToolbarCode(
  toolbar: readonly { type: string; settings: unknown; locked?: boolean }[],
  palettes: Palettes = {},
): Promise<string> {
  const tools: PresetTool[] = toolbar.map((t) => (t.locked === undefined
    ? { type: t.type, settings: t.settings }
    : { type: t.type, settings: t.settings, locked: t.locked }))
  const stream = through(new TextEncoder().encode(JSON.stringify({ toolbar: tools, palettes })), new CompressionStream('deflate-raw'))
  return PREFIX + toBase64Url(new Uint8Array(await new Response(stream).arrayBuffer()))
}

/**
 * The toolbar and palettes in a pasted code, cleaned up for this app version
 * (see `cleanToolbar` and `cleanPalettes`); null when the text is not a
 * usable code. Spaces and line breaks anywhere in it (mail clients wrap long
 * lines) are ignored.
 */
export async function decodeToolbarCode(code: string, registry: ToolRegistry): Promise<SharedToolbar | null> {
  const text = code.replace(/\s+/g, '')
  if (!text.startsWith(PREFIX) || text.length > MAX_CODE_LENGTH) return null
  const bytes = fromBase64Url(text.slice(PREFIX.length))
  if (!bytes) return null
  const json = await inflate(bytes)
  if (json === null) return null
  try {
    const raw: unknown = JSON.parse(json)
    const toolbar = cleanToolbar(raw, registry)
    return toolbar && { toolbar, palettes: cleanPalettes(raw) }
  } catch {
    return null
  }
}

/**
 * A decoded `{ toolbar }` as tools this version can use; null when none is
 * left. Retired tools become their successor (as in a saved toolbar),
 * unknown tools are dropped (a newer app may have more), a tool that allows
 * one instance keeps its first, Select, Lasso and Eraser are put in front,
 * and settings are cleaned with `cleanSettings`. AI tools are kept even
 * while AI is off: like in a saved toolbar, they stay hidden until it is on.
 */
export function cleanToolbar(raw: unknown, registry: ToolRegistry): PresetTool[] | null {
  const list = typeof raw === 'object' && raw !== null ? (raw as { toolbar?: unknown }).toolbar : undefined
  if (!Array.isArray(list) || list.length === 0 || list.length > MAX_TOOLS) return null
  const known: PresetTool[] = []
  for (const item of list) {
    if (typeof item !== 'object' || item === null) continue
    const { type, settings, locked } = item as Record<string, unknown>
    if (typeof type !== 'string') continue
    const def = findTool(registry, RETIRED_TOOLS[type] ?? type)
    if (!def) continue
    if (!def.allowMultipleInstances && known.some((t) => t.type === def.type)) continue
    known.push(tool(def, settings, locked))
  }
  if (known.length === 0) return null
  // The editing tools it adds have empty settings and an instance id: rebuilt here.
  return (withEditingToolsFirst(known) as PresetTool[]).map((t) => tool(findTool(registry, t.type)!, t.settings, t.locked))
}

/** The valid palettes in a decoded code (checked like stored ones); others are left out, so the user's stay. */
function cleanPalettes(raw: unknown): Palettes {
  const stored = (raw as { palettes?: Record<string, unknown> | null }).palettes
  const out: Palettes = {}
  for (const key of PALETTE_KEYS) {
    const colors = stored?.[key]
    if (PREFERENCES[key].accepts(colors)) out[key] = colors
  }
  return out
}

function tool(def: ToolDefinition, settings: unknown, locked: unknown): PresetTool {
  const t: PresetTool = { type: def.type, settings: cleanSettings(def.defaultSettings, settings) }
  if (typeof locked === 'boolean') t.locked = locked
  return t
}

/**
 * The tool's default settings with each value from `settings` whose key the
 * defaults have and whose kind matches (number, string, boolean, array, or
 * object/null, since optional parts such as a fill are null when off).
 * Always a fresh copy, so instances never share the defaults' objects.
 */
function cleanSettings(defaults: unknown, settings: unknown): unknown {
  const out = JSON.parse(JSON.stringify(defaults ?? {})) as Record<string, unknown>
  if (typeof settings !== 'object' || settings === null || Array.isArray(settings)) return out
  for (const [k, v] of Object.entries(settings)) {
    if (Object.hasOwn(out, k) && kind(v) === kind(out[k])) out[k] = v
  }
  return out
}

function kind(v: unknown): string {
  if (Array.isArray(v)) return 'array'
  return v === null ? 'object' : typeof v
}

function toBase64Url(bytes: Uint8Array): string {
  let bin = ''
  for (const b of bytes) bin += String.fromCharCode(b)
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

function fromBase64Url(s: string): Uint8Array | null {
  if (!/^[A-Za-z0-9_-]+$/.test(s)) return null
  try {
    const bin = atob(s.replace(/-/g, '+').replace(/_/g, '/'))
    return Uint8Array.from(bin, (c) => c.charCodeAt(0))
  } catch {
    return null
  }
}

/**
 * `bytes` run through a (de)compression stream. The write is not awaited:
 * it completes only as the output is read, and its error (bad data) also
 * fails the read.
 */
function through(bytes: Uint8Array, transform: CompressionStream | DecompressionStream): ReadableStream<Uint8Array> {
  const writer = transform.writable.getWriter()
  writer.write(bytes as Uint8Array<ArrayBuffer>).catch(() => {})
  writer.close().catch(() => {})
  return transform.readable
}

/** The deflate-raw `bytes` as text; null when they are not deflate data or inflate past `MAX_JSON_BYTES`. */
async function inflate(bytes: Uint8Array): Promise<string | null> {
  const reader = through(bytes, new DecompressionStream('deflate-raw')).getReader()
  const chunks: Uint8Array[] = []
  let size = 0
  try {
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      size += value.length
      if (size > MAX_JSON_BYTES) {
        reader.cancel().catch(() => {})
        return null
      }
      chunks.push(value)
    }
    const all = new Uint8Array(size)
    let at = 0
    for (const c of chunks) {
      all.set(c, at)
      at += c.length
    }
    return new TextDecoder('utf-8', { fatal: true }).decode(all)
  } catch {
    return null
  }
}
