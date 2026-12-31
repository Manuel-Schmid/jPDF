import { describe, expect, it } from 'vitest'
import { createToolRegistry, type ToolDefinition } from '../../../src/core/registry/tools'
import { repairToolbar, type ToolInstance } from '../../../src/core/settings/settings.svelte'
import { repairSettings } from '../../../src/core/settings/toolSettings'

const PEN = { color: [1, 0, 0], width: 1.5, opacity: 1, holdStraight: true }
const SHAPE = { shape: 'rect', border: { color: [1, 0, 0], width: 2, opacity: 1 }, fill: null }

describe('repairSettings', () => {
  it('leaves usable settings alone, also ones the defaults do not have', () => {
    const pen = { color: [0, 0.5, 1], width: 3, opacity: 0.4, holdStraight: false, later: 'x' }
    expect(repairSettings(PEN, pen)).toBe(pen)
    const shape = { shape: 'circle', border: null, fill: { color: [0, 0, 1], opacity: 0.5 } }
    expect(repairSettings(SHAPE, shape)).toBe(shape)
  })

  it('a setting older versions did not write stays missing', () => {
    const old = { color: [0, 0, 1], width: 2 }
    expect(repairSettings(PEN, old)).toBe(old)
  })

  it('replaces only what a tool cannot use', () => {
    const stored = { color: 'red', width: -1, opacity: 0.5, holdStraight: 'yes' }
    expect(repairSettings(PEN, stored)).toEqual({ color: [1, 0, 0], width: 1.5, opacity: 0.5, holdStraight: true })
    expect(repairSettings(PEN, { ...PEN, color: [1, 2, 3] })).toEqual(PEN)
    expect(repairSettings(SHAPE, { ...SHAPE, border: { width: 2 } })).toEqual(SHAPE)
    for (const nothing of [null, undefined, 5, []]) expect(repairSettings(PEN, nothing)).toEqual(PEN)
  })
})

describe('repairToolbar', () => {
  const registry = createToolRegistry()
  registry.register({ type: 'pen', defaultSettings: PEN } as unknown as ToolDefinition)
  const pen = (instanceId: string, settings: unknown = PEN): ToolInstance => ({ instanceId, type: 'pen', settings })

  it('gives repeated ids new ones and keeps tools it does not know', () => {
    const select = { instanceId: 's', type: 'select', settings: {} }
    const later = { instanceId: 'l', type: 'hologram', settings: null }
    const out = repairToolbar([select, pen('a'), pen('a', null), later], registry)
    expect(out.map((i) => i.type)).toEqual(['select', 'pen', 'pen', 'hologram'])
    expect(new Set(out.map((i) => i.instanceId)).size).toBe(4)
    expect(out[2].settings).toEqual(PEN)
    expect(out[3]).toBe(later)
  })
})
