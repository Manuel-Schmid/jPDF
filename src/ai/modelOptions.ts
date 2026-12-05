/**
 * Turning the CLI's own model list into what the settings page shows. The
 * lists come from the CLIs (see cliIpc.ts), so nothing here names a model
 * version; only the shape of the ids is used.
 */
import type { CliKind, CliModel } from './cliIpc'

export interface ModelGroups {
  /** Shown first. */
  main: CliModel[]
  /** Under "More versions". */
  more: CliModel[]
}

/** No digit once a context suffix such as `[1m]` is set aside: `sonnet[1m]` is an alias, `claude-sonnet-4-6` is not. */
const isAlias = (value: string) => !/\d/.test(value.replace(/\[.*\]$/, ''))

/**
 * Claude lists a few aliases (`default`, `opus`, `sonnet[1m]` …) followed by
 * many pinned versions (`claude-sonnet-4-6`); an alias has no digit, which
 * keeps the short list on top without knowing today's model names. Codex ids
 * all carry digits, so there every model is a main entry, preceded by "CLI
 * default" (no `-m`), which offers the efforts of the CLI's default model.
 */
export function groupModels(listed: CliModel[], cli: CliKind): ModelGroups {
  const models = listed.map((x) => (x.description ? { ...x, description: withoutPrice(x.description) } : x))
  if (cli === 'codex') {
    // The fallback list already carries its own "CLI default": no second '' entry.
    if (models.some((x) => x.value === '')) return { main: models, more: [] }
    // The CLI default is whatever the default model is, so it inherits that model's abilities.
    const def = models.find((x) => x.isDefault)
    const none: CliModel = { value: '', label: 'CLI default', description: '', efforts: def?.efforts ?? [], isDefault: false, images: def?.images ?? true }
    return { main: [none, ...models], more: [] }
  }
  return { main: models.filter((x) => isAlias(x.value)), more: models.filter((x) => !isAlias(x.value)) }
}

/**
 * A model description without its price: Claude Code's read e.g.
 * "Opus 5.5 · Best for everyday, complex tasks · $4/$20 per Mtok". Explanations
 * run on the user's subscription, so API prices only confuse; the parts are
 * split on " · " and every part with a dollar amount is left out.
 */
export function withoutPrice(description: string): string {
  return description
    .split(' · ')
    .filter((part) => !/\$\d/.test(part))
    .join(' · ')
}

/**
 * A model's line in the list: "Label — description", or the description alone
 * when it already starts with the name ("Opus 5.5 · …" rather than
 * "Opus — Opus 5.5 · …").
 */
export function optionText(m: { label: string; description: string }): string {
  if (!m.description) return m.label
  // "Default (recommended) — Use the default model (currently Opus 5.5)" says
  // default twice: only the model it stands for is new.
  const current = /\(currently ([^)]+)\)/.exec(m.description)
  if (current && /default/i.test(m.label)) return `${m.label} — ${current[1]}`
  return m.description.toLowerCase().startsWith(`${m.label.toLowerCase()} `) ? m.description : `${m.label} — ${m.description}`
}

/** Keeps a stored model the CLI no longer lists (retired, or typed by hand) selectable. */
export function withStored(groups: ModelGroups, stored: string): ModelGroups {
  if (stored === '' || [...groups.main, ...groups.more].some((x) => x.value === stored)) return groups
  const extra: CliModel = { value: stored, label: stored, description: '', efforts: [], isDefault: false, images: true }
  return { main: groups.main, more: [...groups.more, extra] }
}

/** The reasoning efforts `value` supports; none for an unknown model (the effort control is then hidden). */
export function effortsFor(models: CliModel[], value: string): string[] {
  return models.find((x) => x.value === value)?.efforts ?? []
}

/** Whether `value` can read page pictures; an unknown model is assumed to. */
export function picturesFor(models: CliModel[], value: string): boolean {
  return models.find((x) => x.value === value)?.images ?? true
}

const ALL = ['low', 'medium', 'high', 'max']
const entry = (value: string, label: string, efforts: string[]): CliModel => ({
  value, label, description: '', efforts, isDefault: false, images: true,
})

/** Shown when the CLI cannot list its models (offline, old version): common choices only. */
export const FALLBACK: Record<CliKind, CliModel[]> = {
  claude: [entry('default', 'Default', ALL), entry('opus', 'Opus', ALL), entry('sonnet', 'Sonnet', ALL), entry('haiku', 'Haiku', [])],
  codex: [entry('', 'CLI default', ['low', 'medium', 'high', 'xhigh'])],
}
