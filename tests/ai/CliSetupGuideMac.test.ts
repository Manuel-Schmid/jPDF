// @vitest-environment jsdom
import { fireEvent, render, screen, within } from '@testing-library/svelte'
import { describe, expect, it, vi } from 'vitest'
import type { CliInfo } from '../../src/ai/cliIpc'

// The whole file runs as on a Mac.
vi.mock('../../src/core/platform', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../src/core/platform')>()),
  isMac: true,
  primaryModifier: (e: KeyboardEvent | MouseEvent) => e.metaKey,
}))
const clipboard = vi.hoisted(() => ({ writeClipboardText: vi.fn(async (_t: string) => {}) }))
vi.mock('../../src/core/ipc/clipboard', () => clipboard)
vi.mock('../../src/core/ipc/api', () => ({ openUrl: vi.fn(async () => {}) }))

import CliSetupGuide from '../../src/ai/CliSetupGuide.svelte'
import { CLI_SETUP, setupTokenCommand, signInCommand, TERMINAL } from '../../src/ai/cliSetup'

const MISSING: CliInfo = { found: false, path: null, version: null, signedIn: null, authMethod: null, desktop: false }
const SIGNED_OUT: CliInfo = { found: true, path: '/Users/j/.local/bin/claude', version: '2.1.331', signedIn: false, authMethod: null, desktop: false }

function guide(cli: 'claude' | 'codex', info: CliInfo) {
  const name = cli === 'codex' ? 'Codex' : 'Claude Code'
  render(CliSetupGuide, {
    props: { cli, name, info, other: null, onrecheck: vi.fn(), onuseother: vi.fn(), onsavetoken: vi.fn() },
  })
  return screen.getByRole('group', { name: `Set up ${name}` })
}

describe('the AI setup guide on macOS', () => {
  it('uses the macOS installers, from Terminal', () => {
    expect(TERMINAL).toBe('Terminal')
    expect(CLI_SETUP.claude.install).toBe('curl -fsSL https://claude.ai/install.sh | bash')
    expect(CLI_SETUP.codex.install).toBe('curl -fsSL https://chatgpt.com/codex/install.sh | sh')
  })

  it('a missing Claude Code: install from Terminal, then the token, with no PowerShell anywhere', async () => {
    const g = guide('claude', MISSING)
    const items = within(g).getAllByRole('listitem').map((li) => li.textContent ?? '')
    expect(items[0]).toContain('open Terminal and run')
    expect(items[0]).toContain('curl -fsSL https://claude.ai/install.sh | bash')
    expect(items[1]).toContain('open Terminal, run this')
    expect(items[1]).toContain('claude setup-token')
    expect(items[1]).toContain('into the Terminal window')
    expect(g.textContent).not.toMatch(/PowerShell|irm |\.ps1/)
    await fireEvent.click(within(g).getAllByRole('button', { name: 'Copy command' })[0])
    expect(clipboard.writeClipboardText).toHaveBeenCalledWith('curl -fsSL https://claude.ai/install.sh | bash')
  })

  it('a missing Codex: its macOS installer from Terminal', () => {
    const g = guide('codex', MISSING)
    expect(g.textContent).toContain('open Terminal and run')
    expect(g.textContent).toContain('curl -fsSL https://chatgpt.com/codex/install.sh | sh')
    expect(g.textContent).not.toMatch(/PowerShell|\.ps1/)
  })

  it('a signed-out Claude Code: the token and sign-in commands by name, from Terminal', () => {
    const g = guide('claude', SIGNED_OUT)
    expect(g.textContent).toContain('open Terminal, run this')
    expect(within(g).getByText('claude setup-token')).toBeTruthy()
    expect(within(g).getByText('claude auth login')).toBeTruthy()
    expect(g.textContent).not.toContain('PowerShell')
  })

  it("calls the desktop app's copy by its full path, quoted for Terminal", () => {
    const exe = '/Users/j/Library/Application Support/Claude/claude-code/2.1.247/claude.app/Contents/MacOS/claude'
    const app: CliInfo = { ...SIGNED_OUT, path: exe, desktop: true }
    expect(setupTokenCommand(app)).toBe(`'${exe}' setup-token`)
    expect(signInCommand(app)).toBe(`'${exe}' auth login`)
    // A quote in the path (in the user's name) is escaped the shell's way.
    expect(setupTokenCommand({ ...app, path: "/Users/o'neil/claude" })).toBe(`'/Users/o'\\''neil/claude' setup-token`)
    const g = guide('claude', app)
    expect(g.textContent).toContain('the copy inside the Claude desktop app')
    expect(within(g).getByText(`'${exe}' setup-token`)).toBeTruthy()
    expect(g.textContent).not.toContain('& "')
  })

  it("the token field says the browser's code goes into the Terminal window", async () => {
    guide('claude', SIGNED_OUT)
    await fireEvent.input(screen.getByLabelText('Sign-in token'), { target: { value: 'yZqPwLBeiE0123456789#state' } })
    expect(screen.getByRole('alert').textContent).toMatch(/paste that code into\s+the Terminal window/)
  })
})
