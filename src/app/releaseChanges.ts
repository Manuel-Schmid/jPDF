/** What one version brought, one line per change. */
export interface VersionChanges {
  version: string
  changes: string[]
}

/**
 * What an update from `current` to `latest` brings, newest version first.
 * `history` is that field of latest.json (written by scripts/updaterJson.ts):
 * the changes of each version. Without a usable one it is just `notes`, the
 * new version's "• " lines.
 */
export function changesSince(current: string, latest: string, history: unknown, notes: string | undefined): VersionChanges[] {
  const skipped = (Array.isArray(history) ? history : [])
    .filter(isVersionChanges)
    .filter((v) => compareVersions(v.version, current) > 0 && compareVersions(v.version, latest) <= 0)
  if (skipped.length > 0) return skipped
  const changes = (notes ?? '')
    .split('\n')
    .map((line) => line.replace(/^\s*•/, '').trim())
    .filter(Boolean)
  return changes.length > 0 ? [{ version: latest, changes }] : []
}

/** Orders x.y.z versions by number, so 1.4.10 comes after 1.4.9. */
function compareVersions(a: string, b: string): number {
  return a.localeCompare(b, 'en', { numeric: true })
}

function isVersionChanges(v: unknown): v is VersionChanges {
  const { version, changes } = (v ?? {}) as Partial<VersionChanges>
  return typeof version === 'string' && Array.isArray(changes) && changes.every((c) => typeof c === 'string')
}
