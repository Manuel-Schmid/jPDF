// @vitest-environment jsdom
import { fireEvent, render, screen } from '@testing-library/svelte'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { CliInfo } from '../../src/ai/cliIpc'

// The whole file runs as on a Mac.
vi.mock('../../src/core/platform', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../src/core/platform')>()),
  isMac: true,
  primaryModifier: (e: KeyboardEvent | MouseEvent) => e.metaKey,
}))
const MISSING: CliInfo = { found: false, path: null, version: null, signedIn: null, authMethod: null, desktop: false }
vi.mock('../../src/ai/cliIpc', () => ({
  cliInfo: vi.fn(async (): Promise<CliInfo> => MISSING),
  cliModels: vi.fn(async (): Promise<unknown[]> => []),
}))
const dialog = vi.hoisted(() => ({ open: vi.fn(async (_o: unknown): Promise<string | null> => null) }))
vi.mock('@tauri-apps/plugin-dialog', () => dialog)
vi.mock('../../src/ai/cliGenerator', () => ({ cliGenerator: vi.fn() }))

import AiSettingsPanel from '../../src/ai/AiSettingsPanel.svelte'
import { resetAiCache } from '../../src/ai/cliCache'
import { createToolRegistry } from '../../src/core/registry/tools'
import { SettingsStore } from '../../src/core/settings/settings.svelte'

function setup() {
  const store = new SettingsStore({ load: async () => null, save: async () => {} }, createToolRegistry())
  store.setPreference('aiEnabled', true)
  render(AiSettingsPanel, { props: { store } })
  return store
}

beforeEach(() => {
  resetAiCache()
  dialog.open.mockReset().mockResolvedValue(null)
})

describe('Settings → AI panel on macOS', () => {
  it('names the executable without .exe and shows a Mac path as the example', async () => {
    setup()
    await screen.findByText(/Claude Code was not found/)
    const input = screen.getByLabelText('Path to claude') as HTMLInputElement
    expect(input.placeholder).toBe('/…/claude')
  })

  it('Browse… shows every file: a Mac CLI has no extension to filter on', async () => {
    const store = setup()
    await screen.findByText(/Claude Code was not found/)
    dialog.open.mockResolvedValueOnce('/opt/homebrew/bin/claude')
    await fireEvent.click(screen.getByRole('button', { name: 'Browse…' }))
    await vi.waitFor(() => expect(store.data.preferences.aiClaudePath).toBe('/opt/homebrew/bin/claude'))
    const options = dialog.open.mock.calls[0][0] as Record<string, unknown>
    expect(options.title).toBe('Choose claude')
    expect(options).not.toHaveProperty('filters')
  })
})
