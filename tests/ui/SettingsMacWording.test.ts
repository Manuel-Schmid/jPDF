// @vitest-environment jsdom
import { render, screen } from '@testing-library/svelte'
import { describe, expect, it, vi } from 'vitest'
import type { CliInfo } from '../../src/ai/cliIpc'

// The whole file runs as on a Mac: no Windows wording in Settings.
vi.mock('../../src/core/platform', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../src/core/platform')>()),
  isMac: true,
  primaryModifier: (e: KeyboardEvent | MouseEvent) => e.metaKey,
}))
// Signed in with a token set as CLAUDE_CODE_OAUTH_TOKEN, not one JuliePDF saved.
const ENV_TOKEN: CliInfo = { found: true, path: '/Users/j/.local/bin/claude', version: '2.1.331', signedIn: true, authMethod: 'oauth_token', desktop: false }
vi.mock('../../src/ai/cliIpc', () => ({
  cliInfo: vi.fn(async (): Promise<CliInfo> => ENV_TOKEN),
  cliModels: vi.fn(async (): Promise<unknown[]> => []),
}))
vi.mock('../../src/ai/cliGenerator', () => ({ cliGenerator: vi.fn() }))

import AiSettingsPanel from '../../src/ai/AiSettingsPanel.svelte'
import { createToolRegistry } from '../../src/core/registry/tools'
import { SettingsStore } from '../../src/core/settings/settings.svelte'
import SettingsDialog from '../../src/ui/SettingsDialog.svelte'

const store = () => new SettingsStore({ load: async () => null, save: async () => {} }, createToolRegistry())

describe('Settings on macOS', () => {
  it("says the System theme follows macOS' setting", () => {
    render(SettingsDialog, { props: { store: store(), onclose: vi.fn(), category: 'appearance' } })
    expect(screen.getByText('System follows the macOS setting.')).toBeTruthy()
    expect(screen.queryByText(/Windows/)).toBeNull()
  })

  it('calls an environment sign-in token "your environment", not "your Windows environment"', async () => {
    const s = store()
    s.setPreference('aiEnabled', true)
    render(AiSettingsPanel, { props: { store: s } })
    expect(await screen.findByText(/signed in with a token from your environment/)).toBeTruthy()
    expect(screen.getByText(/From your environment \(CLAUDE_CODE_OAUTH_TOKEN\)/)).toBeTruthy()
    expect(screen.queryByText(/Windows/)).toBeNull()
  })
})
