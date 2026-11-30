/**
 * What Settings → AI tells a user whose CLI is missing or not signed in:
 * what the tool is, how to install it and how to sign in. Commands and pages
 * as the providers document them (Claude Code: code.claude.com/docs/en/setup;
 * Codex: github.com/openai/codex), for PowerShell on Windows and Terminal on
 * macOS. Both macOS installers put the CLI in ~/.local/bin, where discovery
 * looks even when PATH lacks it.
 */
import { isMac } from '../core/platform'
import type { CliInfo, CliKind } from './cliIpc'

/** The terminal app the guide sends the user to. */
export const TERMINAL = isMac ? 'Terminal' : 'PowerShell'

export interface CliSetup {
  /** One sentence: what the tool is for here and which plan it needs. */
  about: string
  /** The command that installs it, for {@link TERMINAL}. */
  install: string
  /** How to sign in after installing. */
  signIn: string
  /** The provider's install page. */
  docs: string
}

export const CLI_SETUP: Record<CliKind, CliSetup> = {
  claude: {
    about: 'Claude Code writes the explanations with your own Claude subscription (Pro or higher; the free plan does not include it).',
    install: isMac ? 'curl -fsSL https://claude.ai/install.sh | bash' : 'irm https://claude.ai/install.ps1 | iex',
    signIn: 'Open a new terminal, run claude and follow the sign-in steps in your browser.',
    docs: 'https://code.claude.com/docs/en/setup',
  },
  codex: {
    about: 'Codex writes the explanations with your own ChatGPT subscription (Plus or higher).',
    install: isMac
      ? 'curl -fsSL https://chatgpt.com/codex/install.sh | sh'
      : 'powershell -ExecutionPolicy ByPass -c "irm https://chatgpt.com/codex/install.ps1 | iex"',
    signIn: 'Open a new terminal, run codex and choose "Sign in with ChatGPT".',
    docs: 'https://github.com/openai/codex',
  },
}

/**
 * How the desktop app's copy (not on PATH) is called: by its full path, as
 * `& "…"` in PowerShell and in single quotes in Terminal (the Mac path
 * contains "Application Support"; a quote inside it is escaped the shell's way).
 */
function claudeCommand(info: CliInfo | null): string {
  if (!info?.desktop || !info.path) return 'claude'
  return isMac ? `'${info.path.replaceAll("'", `'\\''`)}'` : `& "${info.path}"`
}

/**
 * The command that signs a found but signed-out Claude Code in
 * the usual way (the sign-in may expire; the token below lasts a year).
 */
export function signInCommand(info: CliInfo): string {
  return `${claudeCommand(info)} auth login`
}

/**
 * The command that makes a sign-in token valid for a year
 * (`claude setup-token`: the same browser sign-in, then the token is
 * printed). JuliePDF keeps it and hands it to Claude Code, so the user does
 * not have to sign in again. `info` null: not installed yet (it will be on PATH).
 */
export function setupTokenCommand(info: CliInfo | null): string {
  return `${claudeCommand(info)} setup-token`
}

/**
 * Whether `text` is a Claude sign-in token: `claude setup-token` prints one
 * starting with `sk-ant-`. Anything else is refused, typically the one-time
 * code the browser shows, which belongs in the terminal where setup-token
 * waits for it.
 */
export function looksLikeClaudeToken(text: string): boolean {
  return text.trim().startsWith('sk-ant-')
}

/** Whether a CLI error says the sign-in was refused (e.g. `401 Invalid bearer token`). */
export function isAuthError(message: string): boolean {
  return /\b401\b|invalid bearer token|failed to authenticate|authentication_error|invalid api key|not (signed|logged) in/i.test(message)
}

/** What Settings says when Claude refuses the saved token. */
export const TOKEN_REJECTED = 'Claude rejected the saved sign-in token. Create a new one (step 1) and paste the token it prints, starting with sk-ant-oat01-.'
