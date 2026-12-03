/**
 * Release notes for a version tag: the user-facing commit subjects on main
 * since the previous tag, as a plain list. The release workflow passes them
 * to tauri-action as the release body, which also becomes `notes` in
 * latest.json and so the text of the in-app update prompt (plain text, not
 * Markdown).
 *
 * Usage: node scripts/releaseNotes.ts v1.2.3
 */
import { execFileSync } from 'node:child_process'
import { pathToFileURL } from 'node:url'
import type { VersionChanges } from '../src/app/releaseChanges.ts'

/** Conventional-commit types that never matter to users. */
const INTERNAL = new Set(['chore', 'docs', 'test', 'tests', 'ci', 'build', 'refactor', 'style'])

/** Shown when a release has no user-facing change. */
export const NO_CHANGES = 'Maintenance and internal improvements.'

/**
 * "feat: copy annotations (#46)" → "Copy annotations"; null for internal
 * commits (chore:, docs: …). Subjects without a type are kept as they are:
 * a squash merge may use the PR title, which needn't have one.
 */
export function noteFor(subject: string): string | null {
  const m = /^(\w+)(\([^)]*\))?!?:\s*(.*)$/.exec(subject.trim())
  if (m && INTERNAL.has(m[1].toLowerCase())) return null
  const text = (m ? m[3] : subject).replace(/\s*\(#\d+\)\s*$/, '').trim()
  if (!text) return null
  return text[0].toUpperCase() + text.slice(1)
}

/**
 * The last version whose update prompt doesn't read the history in
 * latest.json. Only newer copies do, so it needs no versions up to this one.
 */
export const HISTORY_SINCE = 'v1.4.10'

/** The user-facing changes, oldest first (git log lists newest first). */
function userChanges(subjects: string[]): string[] {
  return subjects
    .map(noteFor)
    .filter((n): n is string => n !== null)
    .reverse()
}

/** One "• " line per user-facing subject, oldest first. */
export function releaseNotes(subjects: string[]): string {
  const lines = userChanges(subjects).map((n) => `• ${n}`)
  return lines.length > 0 ? lines.join('\n') : NO_CHANGES
}

/**
 * The changes of each version after `since`, for updates that skip versions.
 * `tags` and the result are newest first; versions without a user-facing
 * change are left out.
 */
export function releaseHistory(tags: string[], subjectsOf: (tag: string) => string[], since = HISTORY_SINCE): VersionChanges[] {
  const end = tags.indexOf(since)
  return (end < 0 ? tags : tags.slice(0, end))
    .map((tag) => ({ version: tag.replace(/^v/, ''), changes: userChanges(subjectsOf(tag)) }))
    .filter((v) => v.changes.length > 0)
}

function git(...args: string[]): string {
  return execFileSync('git', args, { encoding: 'utf8' }).trim()
}

/** The version tags up to `tag`, newest first. */
export function versionTags(tag: string): string[] {
  return git('tag', '--list', 'v*', '--merged', tag, '--sort=-v:refname').split('\n').filter(Boolean)
}

/** The commit subjects since the version before `tag`, newest first. */
export function subjectsOf(tag: string): string[] {
  // The first release has no previous tag: take the whole history.
  let range = tag
  try {
    range = `${git('describe', '--tags', '--abbrev=0', `${tag}^`)}..${tag}`
  } catch {}
  return git('log', '--format=%s', range).split('\n').filter(Boolean)
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const tag = process.argv[2]
  if (!tag) throw new Error('Usage: node scripts/releaseNotes.ts <tag>')
  process.stdout.write(releaseNotes(subjectsOf(tag)) + '\n')
}
