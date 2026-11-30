/**
 * Starting a generation from the UI: asks before overwriting existing
 * explanations, then loads the generation code (only now: nothing of it
 * loads while AI features are unused) and runs it with the local CLI or an
 * AI chat. This file must keep no static import of generate.ts,
 * cliGenerator.ts, chatGenerator.ts, cliCache.ts or cliIpc.ts, since the
 * (eagerly loaded) status bar reaches it.
 */
import type { DocumentSession } from '../core/session/session.svelte'
import { hasAnyExplanation } from '../core/session/explanations'
import type { Preferences } from '../core/settings/preferences'
import { generationAction } from './action'
import type { CliConfig } from './cliIpc'
import type { AiConfig, ChatConfig } from './config'
import type { Revision } from './prompt'
import { generationRuns } from './runs.svelte'

/** The Page pictures setting. */
type PictureMode = Preferences['aiPictures']

export interface StartDeps {
  confirm(message: string, confirmLabel: string): Promise<boolean>
  /** Saves the document (the AI chat reads the file); default: the app's save. */
  save?(session: DocumentSession): Promise<boolean>
  /** Remembers whether the PDF is attached to the AI chat; default: the preference. */
  setChatAttach?(attach: boolean): void
}

/** What an AI chat run may ask (a CLI run asks nothing once started); confirm defaults to the app's dialog. */
export type ChatDeps = Partial<StartDeps>

/** "Add/Regenerate explanations": the whole document, after confirming an overwrite. */
export async function startGeneration(session: DocumentSession, config: AiConfig, deps: StartDeps, pictures: PictureMode = 'useful'): Promise<void> {
  if (generationRuns.isActive(session.id)) return
  const action = generationAction(hasAnyExplanation(session.explanations))
  if (action.confirm && !(await deps.confirm(action.confirm, 'Regenerate'))) return
  await (config.cli === 'chat' ? runChat(session, config, deps) : run(session, config, pictures))
}

/**
 * Regenerate (or generate) the explanation of page `index` (0-based) alone,
 * optionally following `instruction` ("Simpler"). The whole document still
 * goes along as context; the current explanation, hand edits included, is
 * replaced without asking (the user picked this page; undo brings it back).
 */
export async function regeneratePage(
  session: DocumentSession,
  config: AiConfig,
  index: number,
  instruction: string | null = null,
  pictures: PictureMode = 'useful',
  deps: ChatDeps = {},
): Promise<void> {
  if (generationRuns.isActive(session.id) || !session.pages[index]) return
  const revision: Revision = { instruction: instruction?.trim() || null, current: session.explanations[index]?.text || null }
  await (config.cli === 'chat' ? runChat(session, config, deps, [index], revision) : run(session, config, pictures, [index], revision))
}

/** Retry: the pages a stopped run is missing, continuing from the first one (with a one-page run's instruction). */
export async function retryGeneration(session: DocumentSession, config: AiConfig, pictures: PictureMode = 'useful', deps: ChatDeps = {}): Promise<void> {
  const stopped = generationRuns.get(session.id)
  const pages = stopped?.retry ?? []
  if (pages.length === 0 || generationRuns.isActive(session.id)) return
  const revision = stopped?.revision?.revision
  await (config.cli === 'chat' ? runChat(session, config, deps, pages, revision) : run(session, config, pictures, pages, revision))
}

/**
 * Whether the file on disk has the pages the session shows, in the same
 * order (rotation aside): only then do page positions sent to a chat that
 * reads the file name the same pages. Annotation changes don't matter.
 */
export function fileMatchesPages(session: Pick<DocumentSession, 'path' | 'pages' | 'doc'>): boolean {
  return (
    session.path !== '' &&
    session.pages.length === session.doc.numPages &&
    session.pages.every((p, i) => p.kind === 'source' && p.source === i)
  )
}

/** Asked before a chat reads a file whose pages differ from the session's. */
export const SAVE_FIRST =
  'The AI chat reads the PDF file, so the file must have the pages you see here. Save your page changes first?'

async function defaultConfirm(message: string, label: string): Promise<boolean> {
  const { confirmAction } = await import('../ui/ConfirmDialog.svelte')
  return confirmAction(message, label)
}

async function defaultSave(session: DocumentSession): Promise<boolean> {
  const { saveSession } = await import('../app/saveFlow')
  return saveSession(session)
}

async function defaultSetChatAttach(attach: boolean): Promise<void> {
  const { settings } = await import('../core/settings/settings.svelte')
  settings.setPreference('aiChatAttach', attach)
}

/**
 * A run through an AI chat (see chatGenerator.ts). With the PDF attached
 * the file must match the session first (saving if the user agrees). When
 * the user switches between attaching and pasting text in the dialog, the
 * choice is remembered and the run starts again that way.
 */
async function runChat(session: DocumentSession, config: ChatConfig, deps: ChatDeps, pages?: number[], revision?: Revision): Promise<void> {
  const id = session.id
  if (config.attach && !fileMatchesPages(session)) {
    if (!(await (deps.confirm ?? defaultConfirm)(SAVE_FIRST, 'Save and continue'))) return
    const saved = await (deps.save ?? defaultSave)(session)
    // Still different (the save failed or was refused): never send positions against another file.
    if (!saved || !fileMatchesPages(session) || generationRuns.isActive(id)) return
  }
  const controller = new AbortController()
  generationRuns.update(id, {
    status: 'preparing', done: 0, total: session.pages.length, message: null, retry: [], controller,
    revision: revision && pages?.length === 1 ? { page: pages[0], revision } : null,
  })
  const ours = () => generationRuns.get(id)?.controller === controller
  let switched = false
  try {
    const [{ generateExplanations }, { chatGenerator, chatLimits }] = await Promise.all([import('./generate'), import('./chatGenerator')])
    if (!ours()) return
    const generator = chatGenerator({
      attach: config.attach,
      filePath: session.path,
      fileName: session.fileName,
      name: config.name,
    })
    await generateExplanations(session, generator, { pages, limits: chatLimits(config.attach), controller, revision })
    switched = generator.switched
  } catch (e) {
    if (ours() && generationRuns.isActive(id)) {
      generationRuns.update(id, { status: 'stopped', message: 'Could not start generating explanations.', retry: pages ?? [], controller: null })
    }
    throw e
  }
  if (!switched) return
  const attach = !config.attach
  if (deps.setChatAttach) deps.setChatAttach(attach)
  else await defaultSetChatAttach(attach)
  // The switch is offered only before the run's first answer, so nothing
  // arrived yet: the same pages start again (a full run plans its pages
  // anew, as attaching explains pages without text and pasting text skips them).
  if (generationRuns.isActive(id)) return
  await runChat(session, { ...config, attach }, deps, pages, revision)
}

/** Resolves when `p` settles or `signal` aborts, whichever comes first (never rejects). */
function settledOrAborted(p: Promise<unknown>, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (signal.aborted) return resolve()
    signal.addEventListener('abort', () => resolve(), { once: true })
    p.then(() => resolve(), () => resolve())
  })
}

async function run(session: DocumentSession, config: CliConfig, pictures: PictureMode, pages?: number[], revision?: Revision): Promise<void> {
  const id = session.id
  // The run shows (with Cancel) from the click on: loading the generation
  // code, and a Codex model lookup, can take a moment before the pages are read.
  const controller = new AbortController()
  generationRuns.update(id, {
    status: 'preparing', done: 0, total: session.pages.length, message: null, retry: [], controller,
    revision: revision && pages?.length === 1 ? { page: pages[0], revision } : null,
  })
  // Forgotten (its tab closed) or replaced meanwhile: nothing more is reported.
  const ours = () => generationRuns.get(id)?.controller === controller
  try {
    const [{ generateExplanations }, { cliGenerator, limitsFor }, { knownDefaultModel, knownPictureSupport, lookupModels, modelLookupFailed }] =
      await Promise.all([import('./generate'), import('./cliGenerator'), import('./cliCache')])
    // The cached model list says whether the model reads pictures. Without it
    // (Settings not opened this session) Codex lists its models once, since a
    // text-only model would make the CLI refuse the pictures; Claude's models
    // all read them. If the list cannot be had (now or earlier this session),
    // pictures are tried.
    let canRead = knownPictureSupport(config.cli, config.path, config.model)
    if (canRead === undefined && config.cli === 'codex' && !modelLookupFailed(config.cli, config.path, config.token)) {
      await settledOrAborted(lookupModels(config.cli, config.path, config.token), controller.signal)
      canRead = knownPictureSupport(config.cli, config.path, config.model)
    }
    canRead ??= true
    if (!ours()) return
    if (controller.signal.aborted) {
      generationRuns.update(id, { status: 'stopped', message: 'Cancelled.', retry: pages ?? [], controller: null })
      return
    }
    const defaultModel = knownDefaultModel(config.cli, config.path)
    await generateExplanations(session, cliGenerator(config, undefined, { pictures: canRead, defaultModel }), {
      pages,
      limits: limitsFor(config.cli),
      pictures,
      controller,
      revision,
    })
  } catch (e) {
    // Before generateExplanations took over (it reports its own failures):
    // the run must not stay 'preparing'.
    if (ours() && generationRuns.isActive(id)) {
      generationRuns.update(id, { status: 'stopped', message: 'Could not start generating explanations.', retry: pages ?? [], controller: null })
    }
    throw e
  }
}
