/**
 * What the app remembers per file (the view it was left at, later its page
 * bookmarks) is stored under the file's path, together with the document's
 * fingerprint: pdf.js's `fingerprints[0]`, the PDF's permanent `/ID` (or a
 * hash of its first bytes when it has none), which saving keeps. The
 * fingerprint finds an entry again after the file was moved or renamed
 * outside the app.
 */
export interface FileEntry {
  path: string
  /** Absent in entries stored before fingerprints were kept: those match by path only. */
  fingerprint?: string
}

/** Whether two paths name the same file (case-insensitively, like Windows). */
export const sameFile = (a: string, b: string) => a.toLowerCase() === b.toLowerCase()

/** A stored fingerprint, or undefined when missing or malformed. */
export function readFingerprint(v: unknown): string | undefined {
  return typeof v === 'string' && v !== '' ? v : undefined
}

/** The result of `findFileEntry`: the entry, and the path it was stored under when the file moved. */
export interface FoundEntry<T> {
  entry: T
  movedFrom?: string
}

/**
 * The entry of the file at `path` in `list` (most recent first). By path
 * first; when none matches, the most recent entry with the same fingerprint
 * whose file no longer exists at its stored path: the file was moved there.
 * An entry whose file still exists belongs to the original of a copy (a
 * duplicate, the same file downloaded twice share the fingerprint), so the
 * copy starts fresh. `exists` is only asked when the path finds nothing and
 * a fingerprint matches, and answers true when it cannot tell (no move is
 * assumed then).
 */
export async function findFileEntry<T extends FileEntry>(
  list: readonly T[],
  path: string,
  fingerprint: string | undefined,
  exists: (path: string) => Promise<boolean>,
): Promise<FoundEntry<T> | undefined> {
  const byPath = list.find((e) => sameFile(e.path, path))
  if (byPath) return { entry: byPath }
  if (!fingerprint) return undefined
  for (const e of list) {
    if (e.fingerprint !== fingerprint) continue
    if (!(await exists(e.path).catch(() => true))) return { entry: e, movedFrom: e.path }
  }
  return undefined
}

/** `list` with the entry stored under `from` moved to `to`, keeping its place (and so its recency). */
export function withMovedEntry<T extends FileEntry>(list: readonly T[], from: string, to: string): T[] {
  return list.map((e) => (sameFile(e.path, from) ? { ...e, path: to } : e))
}
