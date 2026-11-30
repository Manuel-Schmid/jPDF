/**
 * The AI settings as one object. Kept apart from cliGenerator.ts and
 * chatGenerator.ts on purpose: the status bar (loaded eagerly) needs this,
 * and the generators must only load once AI is actually used. Type-only
 * imports keep this file free of code.
 */
import type { Preferences } from '../core/settings/preferences'
import type { CliConfig } from './cliIpc'

/** Any AI chat by copy & paste (see chatGenerator.ts). */
export interface ChatConfig {
  cli: 'chat'
  /** Recorded with each explanation (e.g. "Gemini"); empty: "chat". */
  name: string
  /** Whether the PDF is attached to the chat (false: the page text is pasted). */
  attach: boolean
}

/** What writes the explanations: a local CLI, or an AI chat. */
export type AiConfig = CliConfig | ChatConfig

/** The CLI, its executable, model, effort and (Claude) saved sign-in token as chosen in the preferences (Claude when the chat is chosen). */
export function cliConfigOf(p: Preferences): CliConfig {
  return p.aiCli === 'codex'
    ? { cli: 'codex', path: p.aiCodexPath, model: p.aiCodexModel, effort: p.aiCodexEffort, token: '' }
    : { cli: 'claude', path: p.aiClaudePath, model: p.aiClaudeModel, effort: p.aiClaudeEffort, token: p.aiClaudeToken }
}

/** The chosen way of generating, from the preferences. */
export function aiConfigOf(p: Preferences): AiConfig {
  return p.aiCli === 'chat' ? { cli: 'chat', name: p.aiChatName, attach: p.aiChatAttach } : cliConfigOf(p)
}
