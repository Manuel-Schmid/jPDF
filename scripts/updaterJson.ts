/**
 * latest.json for a release: the file installed copies read to find an
 * update and check its signature. The Windows and macOS builds run at the
 * same time and only upload their files, since two jobs writing one
 * latest.json would drop each other's entries. The publish job then builds
 * latest.json from what is on the draft release (the installer and the
 * update archive, each with its `.sig`) and uploads it. Same content as
 * tauri-action's own latest.json: the same platform keys, the asset API
 * URLs (a draft's download links don't work yet), and the signatures as
 * the `.sig` files hold them. Added to that is `history`, the changes of
 * each version, so the update prompt can list those of skipped versions too.
 *
 * Usage (needs `gh` signed in and the full git history with its tags, as in
 * the release workflow):
 *   node scripts/updaterJson.ts <owner/repo> <release id> <version> <notes file>
 */
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import type { VersionChanges } from '../src/app/releaseChanges.ts'
import { releaseHistory, subjectsOf, versionTags } from './releaseNotes.ts'

/** A file on the release, as the GitHub API lists it. */
export interface ReleaseAsset {
  id: number
  name: string
  /** The asset's API URL, which serves the file with `Accept: application/octet-stream`. */
  url: string
}

export interface UpdaterJson {
  version: string
  notes: string
  history: VersionChanges[]
  pub_date: string
  platforms: Record<string, { signature: string; url: string }>
}

/**
 * Which uploaded file each platform key installs from. The updater looks up
 * `<os>-<arch>-<installer>` first, then `<os>-<arch>`; the universal Mac
 * archive serves both architectures. Keys as tauri-action writes them
 * (with `updaterJsonPreferNsis` on Windows).
 */
export const PLATFORM_FILES: readonly { suffix: string; keys: readonly string[] }[] = [
  { suffix: '_x64-setup.exe', keys: ['windows-x86_64', 'windows-x86_64-nsis'] },
  {
    suffix: '_universal.app.tar.gz',
    keys: [
      'darwin-aarch64',
      'darwin-x86_64',
      'darwin-universal',
      'darwin-aarch64-app',
      'darwin-x86_64-app',
      'darwin-universal-app',
    ],
  },
]

/**
 * latest.json from the release's assets and the contents of their `.sig`
 * files (by asset name). Throws when a platform's file or signature is
 * missing: a release without it must not be published.
 */
export function updaterJson(
  version: string,
  notes: string,
  pubDate: Date,
  assets: readonly ReleaseAsset[],
  signatures: Readonly<Record<string, string>>,
  history: VersionChanges[],
): UpdaterJson {
  const platforms: UpdaterJson['platforms'] = {}
  for (const { suffix, keys } of PLATFORM_FILES) {
    const name = `JuliePDF_${version}${suffix}`
    const file = assets.find((a) => a.name === name)
    if (!file) throw new Error(`${name} is missing from the release`)
    const signature = signatures[`${name}.sig`]?.trim()
    if (!signature) throw new Error(`${name}.sig is missing or empty`)
    for (const key of keys) platforms[key] = { signature, url: file.url }
  }
  return { version, notes: notes.trim(), history, pub_date: pubDate.toISOString(), platforms }
}

function gh(...args: string[]): string {
  return execFileSync('gh', args, { encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 })
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const [repo, releaseId, version, notesFile] = process.argv.slice(2)
  if (!repo || !releaseId || !version || !notesFile)
    throw new Error('Usage: node scripts/updaterJson.ts <owner/repo> <release id> <version> <notes file>')
  // One compact object per line, so pages simply add lines.
  const assets: ReleaseAsset[] = gh('api', `repos/${repo}/releases/${releaseId}/assets`, '--paginate', '--jq', '.[] | {id, name, url}')
    .split('\n')
    .filter((line) => line.trim())
    .map((line) => JSON.parse(line) as ReleaseAsset)
  // The signatures are small text files: read each one from the release.
  const signatures: Record<string, string> = {}
  for (const a of assets.filter((a) => a.name.endsWith('.sig')))
    signatures[a.name] = gh('api', '-H', 'Accept: application/octet-stream', `repos/${repo}/releases/assets/${a.id}`)
  const history = releaseHistory(versionTags(`v${version}`), subjectsOf)
  const json = updaterJson(version, readFileSync(notesFile, 'utf8'), new Date(), assets, signatures, history)
  process.stdout.write(JSON.stringify(json, null, 2) + '\n')
}
