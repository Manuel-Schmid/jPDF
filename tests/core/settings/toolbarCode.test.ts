import { describe, expect, it } from 'vitest'
import { createToolRegistry, type ToolDefinition } from '../../../src/core/registry/tools'
import { defaultToolbar } from '../../../src/core/settings/settings.svelte'
import { TOOL_PRESETS } from '../../../src/core/settings/toolPresets'
import { MAX_CODE_LENGTH, MAX_JSON_BYTES, decodeToolbarCode, encodeToolbarCode } from '../../../src/core/settings/toolbarCode'
import { eraserTool } from '../../../src/tools/eraser'
import { lassoTool } from '../../../src/tools/lasso'
import { markerTool } from '../../../src/tools/marker'
import { penTool } from '../../../src/tools/pen'
import { selectTool } from '../../../src/tools/select'
import { shapeTool } from '../../../src/tools/shape'
import { textTool } from '../../../src/tools/text'
import { strikeoutTool, underlineTool } from '../../../src/tools/textline'

const ALL_TOOLS = [
  selectTool, lassoTool, penTool, eraserTool, markerTool, underlineTool, strikeoutTool, textTool, shapeTool,
] as ToolDefinition[]

function registry() {
  const r = createToolRegistry()
  for (const d of ALL_TOOLS) r.register(d)
  return r
}

/** A code made by hand from any text, as a newer (or hostile) app could write it. */
async function rawCode(text: string): Promise<string> {
  const cs = new CompressionStream('deflate-raw')
  const writer = cs.writable.getWriter()
  void writer.write(new TextEncoder().encode(text))
  void writer.close()
  const bytes = new Uint8Array(await new Response(cs.readable).arrayBuffer())
  let bin = ''
  for (const b of bytes) bin += String.fromCharCode(b)
  return 'jpdf1:' + btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

const decode = (code: string) => decodeToolbarCode(code, registry())
const fromTools = async (toolbar: unknown[]) => decode(await rawCode(JSON.stringify({ toolbar })))
const types = (t: { type: string }[] | null) => t?.map((i) => i.type)

describe('toolbar codes', () => {
  it.each(TOOL_PRESETS.map((p) => [p.name, p] as const))('%s: roundtrips', async (_name, p) => {
    const code = await encodeToolbarCode(p.toolbar)
    expect(code).toMatch(/^jpdf1:[A-Za-z0-9_-]+$/)
    expect(await decode(code)).toEqual(p.toolbar)
  })

  it('leaves out instance ids', async () => {
    const code = await encodeToolbarCode(defaultToolbar())
    const tools = await decode(code)
    expect(tools).toEqual(TOOL_PRESETS[0].toolbar)
    expect(tools!.every((t) => !('instanceId' in t))).toBe(true)
  })

  it('ignores spaces and line breaks', async () => {
    const code = await encodeToolbarCode(TOOL_PRESETS[1].toolbar)
    const wrapped = '  ' + code.replace(/.{40}/g, '$&\r\n  ') + '\n'
    expect(await decode(wrapped)).toEqual(TOOL_PRESETS[1].toolbar)
  })

  it('rejects text that is not a code', async () => {
    for (const s of ['', 'hello', 'jpdf2:abc', 'jpdf1:', 'jpdf1:!!!', 'jpdf1:' + btoa('not deflate')]) {
      expect(await decode(s), s).toBeNull()
    }
    expect(await decode(await rawCode('not json'))).toBeNull()
    expect(await decode(await rawCode('[1,2]'))).toBeNull()
    expect(await decode(await rawCode('{"toolbar":[]}'))).toBeNull()
    expect(await decode(await rawCode('{"toolbar":"pen"}'))).toBeNull()
  })

  it('rejects oversized input', async () => {
    expect(await decode('jpdf1:' + 'A'.repeat(MAX_CODE_LENGTH))).toBeNull()
    // Compresses to a short code but inflates past the limit.
    const big = JSON.stringify({ toolbar: [{ type: 'pen', settings: { pad: ' '.repeat(MAX_JSON_BYTES) } }] })
    const code = await rawCode(big)
    expect(code.length).toBeLessThan(MAX_CODE_LENGTH)
    expect(await decode(code)).toBeNull()
  })

  it('rejects too many tools', async () => {
    expect(await fromTools(Array.from({ length: 65 }, () => ({ type: 'pen', settings: {} })))).toBeNull()
  })

  it('drops unknown tools, and rejects a code with no known tool', async () => {
    expect(await fromTools([{ type: 'laser', settings: {} }, 'pen', null, { settings: {} }])).toBeNull()
    expect(types(await fromTools([{ type: 'laser', settings: {} }, { type: 'pen', settings: {} }]))).toEqual([
      'select', 'lasso', 'eraser', 'pen',
    ])
  })

  it('turns retired tools into their successor', async () => {
    expect(types(await fromTools([{ type: 'hand', settings: {} }, { type: 'pen', settings: {} }]))).toEqual([
      'select', 'lasso', 'eraser', 'pen',
    ])
  })

  it('keeps the first of a one-instance tool and puts the editing tools first', async () => {
    const tools = await fromTools([
      { type: 'pen', settings: {} },
      { type: 'select', settings: {} },
      { type: 'select', settings: {} },
      { type: 'pen', settings: { width: 4 } },
    ])
    expect(types(tools)).toEqual(['select', 'lasso', 'eraser', 'pen', 'pen'])
    expect(tools![2].settings).toEqual(eraserTool.defaultSettings)
    expect((tools![4].settings as { width: number }).width).toBe(4)
  })

  it('keeps only known settings of the right kind, filling the rest from the defaults', async () => {
    const tools = await fromTools([
      { type: 'pen', settings: { color: 'red', width: 3, evil: 1 }, locked: 'yes' },
      { type: 'text', settings: { background: { color: [1, 1, 1], opacity: 1 }, fontSize: '12' }, locked: false },
      { type: 'marker', settings: 'nonsense' },
    ])
    expect(tools![3]).toEqual({ type: 'pen', settings: { ...penTool.defaultSettings, width: 3 } })
    expect(tools![4]).toEqual({
      type: 'text',
      settings: { ...textTool.defaultSettings, background: { color: [1, 1, 1], opacity: 1 } },
      locked: false,
    })
    expect(tools![5]).toEqual({ type: 'marker', settings: markerTool.defaultSettings })
  })

  it('gives each tool its own copy of the default settings', async () => {
    const tools = await fromTools([{ type: 'shape', settings: {} }])
    expect(tools![3].settings).toEqual(shapeTool.defaultSettings)
    expect(tools![3].settings).not.toBe(shapeTool.defaultSettings)
  })
})
