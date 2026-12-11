import type { Annotation } from './model'
import type { AnnotationStore } from './store.svelte'

/**
 * What an undo or redo changed, for the viewer to scroll to when it is off
 * screen: an annotation as it was or is now (its page and bounds; also where
 * one disappeared), a page (0-based, clamped to the list when it is gone) or
 * a page's explanation field.
 */
export type ChangeTarget =
  | { kind: 'annotation'; annotation: Annotation }
  | { kind: 'page'; page: number }
  | { kind: 'explanation'; page: number }

export interface Command {
  label: string
  do(s: AnnotationStore): void
  undo(s: AnnotationStore): void
  /** Where the step shows after being undone (`'undo'`) or redone (`'redo'`); none: the view stays. */
  targets?(phase: 'undo' | 'redo'): ChangeTarget[]
}

interface Entry { cmd: Command; id: number }

/**
 * Undo/redo stack. Dirty-tracking uses a unique id per executed command (the
 * "state id" of a history position) rather than a counter, so undoing to the
 * clean point and then executing something else is correctly dirty.
 */
export class History {
  private stack = $state.raw<Entry[]>([])
  /** Number of applied entries in `stack`. */
  private index = $state(0)
  /** State id of position 0 (changes when the oldest entries are dropped). */
  private baseId = $state(0)
  private cleanId = $state(0)
  private seq = 0
  private _version = $state(0)

  constructor(private store: AnnotationStore, private limit = 200) {}

  get canUndo(): boolean { return this.index > 0 }
  get canRedo(): boolean { return this.index < this.stack.length }
  /** Increments on every execute/undo/redo. */
  get version(): number { return this._version }
  get isDirty(): boolean { return this.currentId() !== this.cleanId }
  /** Id of the current history position (for markClean of an earlier position). */
  get stateId(): number { return this.currentId() }

  execute(cmd: Command): void {
    cmd.do(this.store)
    const next = this.stack.slice(0, this.index)
    next.push({ cmd, id: ++this.seq })
    if (next.length > this.limit) {
      this.baseId = next[next.length - this.limit - 1].id
      next.splice(0, next.length - this.limit)
    }
    this.stack = next
    this.index = next.length
    this._version++
  }

  /**
   * Runs `cmd` and folds it into the newest applied step, which becomes
   * `merged` (undoing it undoes both). The step gets a new state id, so the
   * document is dirty even if the old step was the saved one. Steps after it
   * (redo) are dropped, as on execute. With nothing to undo it is execute(merged).
   */
  amend(cmd: Command, merged: Command): void {
    if (this.index === 0) return this.execute(merged)
    cmd.do(this.store)
    const next = this.stack.slice(0, this.index)
    next[next.length - 1] = { cmd: merged, id: ++this.seq }
    this.stack = next
    this._version++
  }

  /** The step undo() would undo next (to ask its targets). */
  get nextUndo(): Command | undefined { return this.index > 0 ? this.stack[this.index - 1].cmd : undefined }
  /** The step redo() would redo next. */
  get nextRedo(): Command | undefined { return this.stack[this.index]?.cmd }

  undo(): boolean {
    if (this.index === 0) return false
    this.stack[this.index - 1].cmd.undo(this.store)
    this.index--
    this._version++
    return true
  }

  redo(): boolean {
    if (this.index >= this.stack.length) return false
    this.stack[this.index].cmd.do(this.store)
    this.index++
    this._version++
    return true
  }

  /** Forgets every step (nothing to undo or redo); the current state counts as saved. */
  reset(): void {
    this.stack = []
    this.index = 0
    this.baseId = ++this.seq
    this.cleanId = this.baseId
    this._version++
  }

  /** Marks the position `stateId` (default: the current one) as the saved state. */
  markClean(stateId: number = this.currentId()): void {
    this.cleanId = stateId
  }

  private currentId(): number {
    return this.index > 0 ? this.stack[this.index - 1].id : this.baseId
  }
}
