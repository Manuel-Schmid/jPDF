import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

/**
 * Tauri merges tauri.macos.conf.json into tauri.conf.json with JSON merge
 * patch, which replaces arrays whole: the macOS window entry repeats the base
 * one. This keeps the two from drifting apart.
 */
// vitest runs from the repository root.
const read = (file: string) => JSON.parse(readFileSync(resolve('src-tauri', file), 'utf8'))

/** Keys only the macOS window has, or has with a different value. */
const MAC_ONLY = ['decorations', 'titleBarStyle', 'hiddenTitle', 'trafficLightPosition']

const without = (o: Record<string, unknown>, keys: string[]) =>
  Object.fromEntries(Object.entries(o).filter(([k]) => !keys.includes(k)))

describe('macOS window config', () => {
  const base = read('tauri.conf.json').app.windows
  const mac = read('tauri.macos.conf.json').app.windows

  it('repeats the base window apart from the native title bar settings', () => {
    expect(mac).toHaveLength(base.length)
    expect(without(mac[0], MAC_ONLY)).toEqual(without(base[0], MAC_ONLY))
  })

  it('uses the native title bar over the app content', () => {
    expect(base[0].decorations).toBe(false)
    expect(mac[0]).toMatchObject({ decorations: true, titleBarStyle: 'Overlay', hiddenTitle: true })
  })
})
