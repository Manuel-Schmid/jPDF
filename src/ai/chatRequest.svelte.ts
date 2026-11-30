/**
 * The open request of the AI chat dialog (copy & paste, see chatGenerator.ts):
 * the generator asks, the dialog (ChatDialog.svelte, loaded only while a
 * request is open) shows it and answers. Tiny and free of generation code,
 * since App.svelte reads it to know when to load the dialog.
 */

/** What the dialog shows for one request. */
export interface ChatAsk {
  /** The text to paste into the chat (copied to the clipboard when the dialog opens). */
  prompt: string
  /** The PDF is to be attached to the chat (false: the prompt carries the page text). */
  attach: boolean
  /** The file to attach: its name and full path. */
  fileName: string
  filePath: string
  /** The pages asked for, ascending: the dialog counts the pasted answers against them. */
  pages: readonly number[]
  /** Which of a run's requests this is, and how many there are (1 of 1 for a single request). */
  part: number
  parts: number
  /** The chat already has the instructions (and the PDF): continue there with the short prompt. */
  continued: boolean
  /** Whether the prompt is on the clipboard already (else the dialog's Copy button puts it there). */
  copied: boolean
  /** Whether the dialog offers switching between attaching the PDF and pasting the text. */
  canSwitch: boolean
}

/** How the user answered: the chat's pasted answer, Cancel, or the switch between attaching and pasting text. */
export type ChatReply = { kind: 'answer'; text: string } | { kind: 'cancel' } | { kind: 'switch' }

interface Pending {
  ask: ChatAsk
  resolve(reply: ChatReply): void
}

class ChatDialogState {
  pending: Pending | null = $state.raw(null)

  /**
   * Shows `ask` until the user answers; aborting `signal` closes it as
   * cancelled. A newer request cancels one still open.
   */
  open(ask: ChatAsk, signal?: AbortSignal): Promise<ChatReply> {
    this.pending?.resolve({ kind: 'cancel' })
    return new Promise((resolve) => {
      const onAbort = () => p.resolve({ kind: 'cancel' })
      const p: Pending = {
        ask,
        resolve: (reply) => {
          signal?.removeEventListener('abort', onAbort)
          if (this.pending === p) this.pending = null
          resolve(reply)
        },
      }
      if (signal?.aborted) return resolve({ kind: 'cancel' })
      signal?.addEventListener('abort', onAbort, { once: true })
      this.pending = p
    })
  }
}

export const chatDialog = new ChatDialogState()
