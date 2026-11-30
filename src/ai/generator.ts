/**
 * The generator interface: everything that can produce page explanations
 * (Claude Desktop via MCP, a local CLI such as Codex; see #98 and #99)
 * takes a prompt and streams the answer's lines. Prompt, parsing, chunking,
 * retry, progress and the fields are shared and never written per generator
 * (see generate.ts).
 */
import type { PagePicture } from './pictures/render'
import type { PictureNote, PromptInput } from './prompt'

export interface GenerationRequest {
  system: string
  user: string
  /** Pictures of the request's pictured pages, in page order (empty without pictures). */
  images: readonly PagePicture[]
  /** The pages the request asks for, ascending (the chat dialog counts the answers it recognises against them). */
  pages?: readonly number[]
  /** Which of a run's requests this is (1-based) and how many there are; absent for a single request. */
  part?: { index: number; count: number }
}

/** How a generation ended; an error rejects instead. */
export type GenerationOutcome = 'done' | 'truncated' | 'cancelled'

export interface ExplanationGenerator {
  /** Recorded with each explanation (e.g. the model or tool name). */
  readonly model: string
  /** How the prompt names the attached pictures (each CLI attaches them its own way). */
  readonly pictureNote: PictureNote
  /** Whether it can send pictures; without, pages are still classified so empty pages are skipped. */
  readonly pictures: boolean
  /**
   * The model reads the PDF file itself (an AI chat the user attached it
   * to): every page is explained, pages without text too, and nothing is
   * rendered. Such a generator builds its own prompt with `userPrompt`.
   */
  readonly readsFile?: boolean
  /** Builds the user message itself instead of the shared `userPrompt` (see prompt.ts). */
  userPrompt?(input: PromptInput): string
  /**
   * Streams the answer to `request`; `onLine` gets each complete line. Resolves
   * when the answer ended (`truncated` when an output limit cut it off) or
   * `signal` aborted it; rejects on an error (lines delivered before stay),
   * with a readable `message`.
   */
  generate(request: GenerationRequest, onLine: (line: string) => void, signal: AbortSignal): Promise<GenerationOutcome>
}
