import { generationRuns } from '../ai/runs.svelte'
import type { DocumentSession } from '../core/session/session.svelte'
import { settings } from '../core/settings/settings.svelte'
import { closedTabs } from './closedTabs'
import { rememberView } from './keepView'
import { confirmAndClose, confirmCloseAll } from './saveFlow'

/** Decides whether a session may close (e.g. after a Save / Don't save prompt). */
export type CloseGuard = (s: DocumentSession) => Promise<boolean>

/** Decides whether several sessions may close together (one prompt for all of them). */
export type CloseManyGuard = (sessions: readonly DocumentSession[]) => Promise<boolean>

/** Which tabs a "close …" action of the tab menu closes, relative to one tab. */
export type CloseScope = 'others' | 'left' | 'right' | 'all'

export class TabsStore {
  sessions = $state<DocumentSession[]>([])
  activeId = $state<string | null>(null)

  readonly active: DocumentSession | null = $derived(
    this.sessions.find((s) => s.id === this.activeId) ?? null,
  )

  constructor(
    private confirmClose: CloseGuard = async () => true,
    /** Runs for a tab that is closing (it was at `index` of the strip), before its session is disposed. */
    private onClose: (s: DocumentSession, index: number) => void = () => {},
    /** Default: the close guard for each session in turn, stopping at a refusal. */
    private confirmCloseMany: CloseManyGuard = async (list) => {
      for (const s of list) if (!(await confirmClose(s))) return false
      return true
    },
  ) {}

  findByPath(path: string): DocumentSession | undefined {
    const key = path.toLowerCase()
    return this.sessions.find((x) => !x.untitled && x.path.toLowerCase() === key)
  }

  /** First untitled tab with no edits yet, so New PDF can focus it instead of opening duplicates. */
  findEmptyUntitled(): DocumentSession | undefined {
    return this.sessions.find((s) => s.untitled && !s.hasChanges)
  }

  /** Next free untitled tab name: "Untitled", "Untitled 2", "Untitled 3", … */
  nextUntitledTitle(): string {
    const used = new Set(this.sessions.map((s) => s.fileName))
    if (!used.has('Untitled')) return 'Untitled'
    for (let i = 2; ; i++) {
      const candidate = `Untitled ${i}`
      if (!used.has(candidate)) return candidate
    }
  }

  /**
   * Adds a tab at index `at` of the strip (default: the end) and, unless
   * `activate` is false, makes it active (a tab reopened in the background
   * leaves the focus where it is). A file already open is activated instead
   * (when `activate`) and the new session dropped; returns false then.
   */
  add(s: DocumentSession, at: number | null = null, activate = true): boolean {
    const existing = this.findByPath(s.path)
    if (existing) {
      if (activate) this.activeId = existing.id
      if (existing !== s) void s.dispose()
      return false
    }
    if (at === null) this.sessions.push(s)
    else this.sessions.splice(Math.max(0, Math.min(at, this.sessions.length)), 0, s)
    if (activate || this.activeId === null) this.activeId = s.id
    return true
  }

  /**
   * Moves a tab so it ends up at index `to` of the strip (clamped), e.g. when
   * it is dragged to a new place. The active tab stays active. False when the
   * tab is unknown or already there.
   */
  move(id: string, to: number): boolean {
    const from = this.sessions.findIndex((s) => s.id === id)
    const target = Math.max(0, Math.min(to, this.sessions.length - 1))
    if (from < 0 || from === target) return false
    const [s] = this.sessions.splice(from, 1)
    this.sessions.splice(target, 0, s)
    return true
  }

  /** Closes a tab once the close guard allows it; false if it stays open. */
  async close(id: string): Promise<boolean> {
    const s = this.sessions.find((x) => x.id === id)
    if (!s || !(await this.confirmClose(s))) return false
    return this.remove(s)
  }

  /** Closes the tab of `s` without asking; false if it is gone. */
  private async remove(s: DocumentSession): Promise<boolean> {
    const id = s.id
    // The tab may have moved (or gone) while the guard was prompting.
    const idx = this.sessions.indexOf(s)
    if (idx < 0) return false
    const [removed] = this.sessions.splice(idx, 1)
    if (this.activeId === id) {
      this.activeId = (this.sessions[idx] ?? this.sessions[idx - 1])?.id ?? null
    }
    this.onClose(removed, idx)
    // A running explanation generation would keep calling the CLI (on the
    // user's plan) and write into the disposed session: stop and forget it.
    generationRuns.cancel(removed.id)
    generationRuns.clear(removed.id)
    await removed.dispose()
    return true
  }

  /**
   * Closes the tabs in `ids` once the close-many guard allows them all (one
   * prompt for every unsaved one). When it refuses (Cancel, a failed save)
   * every tab stays open and this returns false.
   */
  async closeMany(ids: readonly string[]): Promise<boolean> {
    // Ids already gone (closed elsewhere) need nothing.
    const list = ids.flatMap((id) => this.sessions.find((s) => s.id === id) ?? [])
    if (!(await this.confirmCloseMany(list))) return false
    // A tab closed elsewhere while the prompt was open is skipped by remove.
    for (const s of list) await this.remove(s)
    return true
  }

  /**
   * The ids of the tabs a "close …" action on tab `id` closes, in strip
   * order: the ones besides it, to its left, to its right, or all of them.
   * Empty when there are none (the menu entry is then disabled).
   */
  closeTargets(id: string, which: CloseScope): string[] {
    const ids = this.sessions.map((s) => s.id)
    const i = ids.indexOf(id)
    if (i < 0) return which === 'all' ? ids : []
    switch (which) {
      case 'others':
        return ids.filter((x) => x !== id)
      case 'left':
        return ids.slice(0, i)
      case 'right':
        return ids.slice(i + 1)
      case 'all':
        return ids
    }
  }

  next(): void {
    this.step(1)
  }

  prev(): void {
    this.step(-1)
  }

  private step(delta: number): void {
    const n = this.sessions.length
    if (n === 0) return
    const i = this.sessions.findIndex((s) => s.id === this.activeId)
    this.activeId = this.sessions[(i + delta + n) % n].id
  }
}

// Lazy: saveFlow imports this module too (import cycle).
export const tabs = new TabsStore(
  (s) => confirmAndClose(s),
  (s, index) => {
    rememberView(settings, s)
    closedTabs.remember(s, index)
  },
  (list) => confirmCloseAll(list),
)
