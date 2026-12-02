/**
 * The explanation generator for any AI chat the user drives themselves
 * (Gemini, ChatGPT, Claude.ai, Copilot …), by copy & paste: each request
 * opens the chat dialog with the prompt on the clipboard; the user sends it
 * in their chat, with the PDF attached, and pastes the answer back. Loaded
 * with `import()` only when used, like cliGenerator.ts.
 */
import { DEFAULT_LIMITS, type ChunkLimits } from './chunking'
import { chatDialog, type ChatAsk, type ChatReply } from './chatRequest.svelte'
import type { ExplanationGenerator } from './generator'
import { attachedPrompt, chatFollowUp, chatPrompt } from './prompt'

/**
 * Chat answers get cut off sooner than the CLIs' (and are pasted by hand),
 * so a run goes in parts of up to 40 pages. With the PDF attached no text
 * is pasted, so only the page count limits a part; pasted text is kept to
 * what a chat's input box takes comfortably.
 */
export const CHAT_LIMITS: ChunkLimits = { ...DEFAULT_LIMITS, maxPages: 40, maxInputChars: Number.MAX_SAFE_INTEGER }
export const CHAT_TEXT_LIMITS: ChunkLimits = { ...DEFAULT_LIMITS, maxPages: 30, maxInputChars: 100_000 }

export const chatLimits = (attach: boolean): ChunkLimits => (attach ? CHAT_LIMITS : CHAT_TEXT_LIMITS)

export interface ChatOptions {
  /** The PDF is attached to the chat; false: the prompt carries the page text. */
  attach: boolean
  /** The open document's file (what the user attaches). */
  filePath: string
  fileName: string
  /** Recorded with each explanation: the name the user gave their chat, or "chat". */
  name: string
  /** Whether the dialog offers switching between attaching and pasting text (not for "Explain this"). */
  canSwitch?: boolean
  /** Copies the prompt; default: the system clipboard. */
  copy?(text: string): Promise<void>
  /** Shows a request; default: the chat dialog. */
  ask?(ask: ChatAsk, signal: AbortSignal): Promise<ChatReply>
}

/** The chat generator, plus whether the user asked to switch between attaching and pasting text. */
export interface ChatGenerator extends ExplanationGenerator {
  /** True once the user chose the other way (the run then ends as cancelled, to start again that way). */
  readonly switched: boolean
}

async function clipboardCopy(text: string): Promise<void> {
  const { writeClipboardText } = await import('../core/ipc/clipboard')
  await writeClipboardText(text)
}

export function chatGenerator(opts: ChatOptions): ChatGenerator {
  const copy = opts.copy ?? clipboardCopy
  const ask = opts.ask ?? ((a, signal) => chatDialog.open(a, signal))
  /**
   * Whether a request of this run was answered: later parts go to the same
   * chat with the short prompt. A new run (Retry too) starts with the full
   * one, as the user may be in a new chat; repeating it in the old one is harmless.
   */
  let sent = false
  let switched = false
  return {
    model: opts.name.trim() || 'chat',
    pictureNote: 'claude',
    // The chat reads the attached file's pictures itself: none are rendered or sent.
    pictures: false,
    readsFile: opts.attach,
    userPrompt: opts.attach
      ? (input) => attachedPrompt({ pages: input.explain.map((p) => p.page), total: input.total, fileName: opts.fileName, revision: input.revision })
      : undefined,
    get switched() {
      return switched
    },
    async generate(request, onLine, signal) {
      if (signal.aborted) return 'cancelled'
      const continued = sent
      // The instructions go once per chat; later parts need only the request and a format reminder.
      const prompt = continued ? chatFollowUp(request.user) : chatPrompt(request.system, request.user, opts.attach)
      // A clipboard that cannot be written still leaves the dialog's Copy button.
      const copied = await copy(prompt).then(
        () => true,
        (e) => (console.warn('Could not copy the prompt', e), false),
      )
      const reply = await ask(
        {
          prompt,
          attach: opts.attach,
          fileName: opts.fileName,
          filePath: opts.filePath,
          pages: request.pages ?? [],
          part: request.part?.index ?? 1,
          parts: request.part?.count ?? 1,
          continued,
          copied,
          canSwitch: (opts.canSwitch ?? true) && !continued,
        },
        signal,
      )
      if (reply.kind === 'switch') switched = true
      if (reply.kind !== 'answer' || signal.aborted) return 'cancelled'
      sent = true
      for (const line of reply.text.split(/\r?\n/)) onLine(line)
      return 'done'
    },
  }
}
