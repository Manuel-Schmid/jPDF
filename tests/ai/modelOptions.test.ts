import { describe, expect, it } from 'vitest'
import type { CliModel } from '../../src/ai/cliIpc'
import { FALLBACK, effortsFor, groupModels, optionText, picturesFor, withoutPrice, withStored } from '../../src/ai/modelOptions'

const m = (value: string, efforts: string[] = ['low', 'high'], isDefault = false): CliModel => ({
  value, label: value.toUpperCase(), description: '', efforts, isDefault, images: true,
})

const claude = [
  m('default'), m('opus'), m('fable'), m('sonnet'), m('haiku', []), m('sonnet[1m]'),
  m('claude-opus-5'), m('claude-sonnet-4-6'), m('claude-haiku-4-5-20251001', []),
]

describe('groupModels', () => {
  it('Claude: aliases (no digit) are main, pinned versions are more, in CLI order', () => {
    const g = groupModels(claude, 'claude')
    expect(g.main.map((x) => x.value)).toEqual(['default', 'opus', 'fable', 'sonnet', 'haiku', 'sonnet[1m]'])
    expect(g.more.map((x) => x.value)).toEqual(['claude-opus-5', 'claude-sonnet-4-6', 'claude-haiku-4-5-20251001'])
  })

  it('Codex: every model is main, after a "CLI default" with the default model\'s efforts', () => {
    const codex = [m('gpt-6.2-astra', ['low']), m('gpt-6.2-sol', ['low', 'medium', 'max'], true), m('gpt-6.1-terra')]
    const g = groupModels(codex, 'codex')
    expect(g.more).toEqual([])
    expect(g.main.map((x) => x.value)).toEqual(['', 'gpt-6.2-astra', 'gpt-6.2-sol', 'gpt-6.1-terra'])
    expect(g.main[0]).toMatchObject({ label: 'CLI default', efforts: ['low', 'medium', 'max'] })
  })
})

describe('withoutPrice', () => {
  it.each([
    ['Opus 5.5 · Best for everyday, complex tasks · $4/$20 per Mtok', 'Opus 5.5 · Best for everyday, complex tasks'],
    ['Use the default model (currently Opus 5.5) · $4/$20 per Mtok', 'Use the default model (currently Opus 5.5)'],
    [
      'Haiku 5.5 · Fastest for quick answers · $0.10/$0.50 per Mtok ($0.50/$2.50 for prompts over 100k)',
      'Haiku 5.5 · Fastest for quick answers',
    ],
    ['Fable 5.2 · Most capable for your hardest and longest-running tasks', 'Fable 5.2 · Most capable for your hardest and longest-running tasks'],
    ['$4/$20 per Mtok', ''],
  ])('%s', (description, expected) => {
    expect(withoutPrice(description)).toBe(expected)
  })

  it('groupModels shows the descriptions without prices', () => {
    const priced = { ...m('opus'), description: 'Opus 5.5 · Most capable · $4/$20 per Mtok' }
    expect(groupModels([priced], 'claude').main[0].description).toBe('Opus 5.5 · Most capable')
  })
})

describe('optionText', () => {
  it('names the model once', () => {
    expect(optionText({ label: 'Opus', description: 'Opus 5.5 · Best for everyday, complex tasks' })).toBe('Opus 5.5 · Best for everyday, complex tasks')
    // The default entry: only the model it stands for.
    expect(optionText({ label: 'Default (recommended)', description: 'Use the default model (currently Opus 5.5)' })).toBe(
      'Default (recommended) — Opus 5.5',
    )
    expect(optionText({ label: 'Default', description: 'Opus 5.5 · Best for everyday' })).toBe('Default — Opus 5.5 · Best for everyday')
    expect(optionText({ label: 'claude-sonnet-4-6', description: '' })).toBe('claude-sonnet-4-6')
    // Only a whole word: "Opus" is not the start of "Opusculum".
    expect(optionText({ label: 'Opus', description: 'Opusculum' })).toBe('Opus — Opusculum')
  })
})

describe('groupModels with the fallback', () => {
  it('Codex keeps a single "CLI default"', () => {
    const g = groupModels(FALLBACK.codex, 'codex')
    expect(g.main.map((x) => x.value)).toEqual([''])
    expect(effortsFor(g.main, '')).toEqual(['low', 'medium', 'high', 'xhigh'])
  })
})

describe('withStored', () => {
  it('keeps a stored value the list no longer has, under "more"', () => {
    const g = withStored(groupModels(claude, 'claude'), 'claude-opus-4-1')
    expect(g.more.at(-1)).toMatchObject({ value: 'claude-opus-4-1', label: 'claude-opus-4-1', efforts: [] })
  })
  it('adds nothing for an empty, main or pinned value', () => {
    const g = groupModels(claude, 'claude')
    expect(withStored(g, '')).toEqual(g)
    expect(withStored(g, 'opus')).toEqual(g)
    expect(withStored(g, 'claude-opus-5')).toEqual(g)
  })
})

describe('effortsFor', () => {
  it('lists the model\'s efforts; haiku and unknown models have none', () => {
    expect(effortsFor(claude, 'opus')).toEqual(['low', 'high'])
    expect(effortsFor(claude, 'haiku')).toEqual([])
    expect(effortsFor(claude, 'nope')).toEqual([])
  })
})

describe('FALLBACK', () => {
  it('offers common Claude aliases and the Codex CLI default', () => {
    expect(FALLBACK.claude.map((x) => x.value)).toEqual(['default', 'opus', 'sonnet', 'haiku'])
    expect(effortsFor(FALLBACK.claude, 'haiku')).toEqual([])
    expect(FALLBACK.codex).toHaveLength(1)
    expect(FALLBACK.codex[0]).toMatchObject({ value: '', label: 'CLI default', efforts: ['low', 'medium', 'high', 'xhigh'] })
  })
})

describe('Codex CLI default entry', () => {
  it('takes picture support from the default model', () => {
    const list = [{ ...m('text-default'), isDefault: true, images: false }, m('other')]
    const g = groupModels(list, 'codex')
    expect(g.main[0].images).toBe(false)
    expect(picturesFor([...g.main, ...g.more], '')).toBe(false)
  })
})

describe('picturesFor', () => {
  it('reads the flag of a known model; unknown models are assumed to read pictures', () => {
    const list = [m('vision'), { ...m('text-only'), images: false }]
    expect(picturesFor(list, 'text-only')).toBe(false)
    expect(picturesFor(list, 'vision')).toBe(true)
    expect(picturesFor(list, 'nope')).toBe(true)
  })

  it('synthetic and fallback entries read pictures', () => {
    expect(withStored({ main: [], more: [] }, 'old').more[0].images).toBe(true)
    expect(groupModels([], 'codex').main[0].images).toBe(true)
    expect(FALLBACK.claude.concat(FALLBACK.codex).every((x) => x.images)).toBe(true)
  })
})
