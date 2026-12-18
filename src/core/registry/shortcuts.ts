/**
 * The shortcut catalog: every keyboard shortcut of the app, the single source
 * of truth for which keys run what. The keybinding registry binds from it
 * (bindShortcut), Settings → Shortcuts lists it, and tooltips quote it
 * (shortcutHint), so no other code names a command's keys.
 *
 * Chords use the format of `chordFromEvent` (`Ctrl+Alt+Shift+Key`, with
 * `Plus` and `Space` spelled out). On macOS `Ctrl` is ⌘ (pressed and shown),
 * so one catalog serves both platforms; `mac` replaces the defaults only
 * where macOS keeps a key for itself (⌘Tab, F11). Tool letters are not here: they come with
 * each tool (`ToolDefinition.shortcut`) and the toolbar decides which apply.
 *
 * Customizing: the user's changes (the `shortcutOverrides` preference, App
 * hands them in with useShortcutOverrides) replace a command's keys,
 * variants included. `chordsFor` is the one place that applies them, and the
 * registry reads keys at each key press (bindLive), so a change applies at
 * once everywhere: binding, Settings → Shortcuts and tooltips.
 */
import { isMac } from '../platform'
import type { KeybindingRegistry } from './keybindings'

export type ShortcutGroup = 'files' | 'view' | 'selection' | 'tools' | 'study' | 'builder'

/** The groups in the order Settings → Shortcuts shows them. */
export const SHORTCUT_GROUPS: readonly { id: ShortcutGroup; label: string }[] = [
  { id: 'files', label: 'Files & tabs' },
  { id: 'view', label: 'View & navigation' },
  { id: 'selection', label: 'Selection & editing' },
  { id: 'tools', label: 'Tools' },
  { id: 'study', label: 'Study' },
  { id: 'builder', label: 'Document builder' },
]

export interface ShortcutEntry {
  /** The command id (for a `fixed` entry, an id of its own). */
  id: string
  group: ShortcutGroup
  /** What it does, as the list shows it. */
  label: string
  /** The keys shown and bound, best first. */
  defaultChords: readonly string[]
  /**
   * The default keys on macOS, where `defaultChords` would clash with the
   * system or its conventions (`Control` is the physical ⌃ key there).
   */
  mac?: readonly string[]
  /**
   * Bound too but not shown: the same key on other keyboard layouts (on
   * Swiss/German keyboards "+" needs Shift, so Ctrl+Plus arrives as
   * Ctrl+Shift+Plus).
   */
  variants?: readonly string[]
  /**
   * When it applies, for a key that does different things in different
   * situations. A chord in braces (`{Ctrl+B}`) is shown as a key label.
   */
  context?: string
  /**
   * Handled by a component's own key handler, not the registry: listed, never
   * bound from here (and not customizable until it moves into a command, #169).
   */
  fixed?: true
  /**
   * Bound but neither listed nor changeable: the arrow-key nudges (eight rows
   * for one plain behaviour). Their keys can't be given to other commands.
   */
  hidden?: true
}

export const SHORTCUTS: readonly ShortcutEntry[] = [
  // Files & tabs
  { id: 'file.open', group: 'files', label: 'Open a PDF', defaultChords: ['Ctrl+O'] },
  { id: 'file.new', group: 'files', label: 'New empty PDF', defaultChords: ['Ctrl+N'] },
  { id: 'file.openRecent', group: 'files', label: 'Recent files', defaultChords: ['Ctrl+Shift+O'] },
  { id: 'file.save', group: 'files', label: 'Save into the PDF', defaultChords: ['Ctrl+S'] },
  { id: 'file.saveAs', group: 'files', label: 'Save as', defaultChords: ['Ctrl+Shift+S'] },
  { id: 'file.saveAll', group: 'files', label: 'Save all open files', defaultChords: ['Ctrl+Alt+S'] },
  { id: 'file.print', group: 'files', label: 'Print with annotations', defaultChords: ['Ctrl+P'] },
  { id: 'tab.close', group: 'files', label: 'Close tab', defaultChords: ['Ctrl+W'] },
  { id: 'tab.reopenClosed', group: 'files', label: 'Reopen closed tab', defaultChords: ['Ctrl+Shift+T'] },
  // ⌘Tab switches apps on macOS; ⌃Tab is the Mac browsers' tab key.
  {
    id: 'tab.next',
    group: 'files',
    label: 'Next tab',
    defaultChords: ['Ctrl+Tab'],
    mac: ['Control+Tab'],
  },
  {
    id: 'tab.prev',
    group: 'files',
    label: 'Previous tab',
    defaultChords: ['Ctrl+Shift+Tab'],
    mac: ['Control+Shift+Tab'],
  },
  { id: 'app.settings', group: 'files', label: 'Settings', defaultChords: ['Ctrl+,'] },
  { id: 'app.shortcuts', group: 'files', label: 'Keyboard shortcuts', defaultChords: ['F1'] },

  // View & navigation
  { id: 'view.find', group: 'view', label: 'Find', defaultChords: ['Ctrl+F'] },
  // The search field's own keys.
  { id: 'find.next', group: 'view', label: 'Next match', defaultChords: ['Enter'], context: 'In the search field', fixed: true },
  { id: 'find.previous', group: 'view', label: 'Previous match', defaultChords: ['Shift+Enter'], context: 'In the search field', fixed: true },
  { id: 'find.close', group: 'view', label: 'Close the search', defaultChords: ['Escape'], context: 'In the search field', fixed: true },
  {
    id: 'view.zoomIn',
    group: 'view',
    label: 'Zoom in',
    defaultChords: ['Ctrl+Plus'],
    variants: ['Ctrl+=', 'Ctrl+Shift+Plus'],
  },
  { id: 'view.zoomOut', group: 'view', label: 'Zoom out', defaultChords: ['Ctrl+-'] },
  { id: 'view.fitWidth', group: 'view', label: 'Fit width', defaultChords: ['Ctrl+0'] },
  { id: 'view.fitPage', group: 'view', label: 'Fit page', defaultChords: ['Ctrl+2'] },
  { id: 'view.actualSize', group: 'view', label: 'Actual size (100 %)', defaultChords: ['Ctrl+1'] },
  { id: 'view.firstPage', group: 'view', label: 'First page', defaultChords: ['Home'] },
  { id: 'view.lastPage', group: 'view', label: 'Last page', defaultChords: ['End'] },
  {
    id: 'view.nextPage',
    group: 'view',
    label: 'Next page',
    defaultChords: ['ArrowRight'],
    context: 'Nothing selected',
  },
  {
    id: 'view.previousPage',
    group: 'view',
    label: 'Previous page',
    defaultChords: ['ArrowLeft'],
    context: 'Nothing selected',
  },
  // ⌘[ / ⌘] are the Mac apps' back / forward (shared with send backward / bring forward).
  {
    id: 'view.back',
    group: 'view',
    label: 'Back to before the last jump (link, contents, search …)',
    defaultChords: ['Alt+ArrowLeft', 'BrowserBack'],
    mac: ['Ctrl+['],
    context: 'Nothing selected',
  },
  {
    id: 'view.forward',
    group: 'view',
    label: 'Forward',
    defaultChords: ['Alt+ArrowRight', 'BrowserForward'],
    mac: ['Ctrl+]'],
    context: 'Nothing selected',
  },
  {
    id: 'view.backButton',
    group: 'view',
    label: 'Back / forward with the mouse side buttons',
    defaultChords: ['Mouse back', 'Mouse forward'],
    fixed: true,
  },
  {
    id: 'view.thumbnails',
    group: 'view',
    label: 'Page thumbnails',
    defaultChords: ['Ctrl+B', 'F4'],
    context: '{Ctrl+B}: no text box selected',
  },
  { id: 'page.bookmark', group: 'view', label: 'Bookmark the current page', defaultChords: ['Ctrl+Shift+B'] },
  // F11 shows the desktop on macOS; ⌃⌘F is its fullscreen key.
  {
    id: 'view.fullscreen',
    group: 'view',
    label: 'Fullscreen',
    defaultChords: ['F11'],
    mac: ['Ctrl+Control+F'],
  },
  {
    id: 'view.exitFullscreen',
    group: 'view',
    label: 'Leave fullscreen',
    defaultChords: ['Escape'],
    context: 'In fullscreen',
  },
  {
    id: 'view.leaveBox',
    group: 'view',
    label: 'Leave the box without changing the page or zoom',
    defaultChords: ['Escape'],
    context: 'In the page or zoom box',
    fixed: true,
  },
  {
    id: 'view.pan',
    group: 'view',
    label: 'Pan the page (hold and drag)',
    defaultChords: ['Space'],
    fixed: true,
  },

  // Selection & editing
  { id: 'edit.undo', group: 'selection', label: 'Undo', defaultChords: ['Ctrl+Z'] },
  {
    id: 'edit.redo',
    group: 'selection',
    label: 'Redo',
    defaultChords: ['Ctrl+Y', 'Ctrl+Shift+Z'],
    mac: ['Ctrl+Shift+Z', 'Ctrl+Y'],
  },
  { id: 'edit.copy', group: 'selection', label: 'Copy', defaultChords: ['Ctrl+C'] },
  { id: 'edit.cut', group: 'selection', label: 'Cut', defaultChords: ['Ctrl+X'] },
  { id: 'edit.paste', group: 'selection', label: 'Paste', defaultChords: ['Ctrl+V'] },
  { id: 'edit.duplicate', group: 'selection', label: 'Duplicate', defaultChords: ['Ctrl+D'] },
  {
    id: 'edit.delete',
    group: 'selection',
    label: 'Delete',
    defaultChords: ['Delete', 'Backspace'],
  },
  { id: 'edit.deselect', group: 'selection', label: 'Deselect', defaultChords: ['Escape'] },
  {
    id: 'edit.nudgeLeft',
    group: 'selection',
    label: 'Move left (1 pt)',
    defaultChords: ['ArrowLeft'],
    context: 'With a selection',
    hidden: true,
  },
  {
    id: 'edit.nudgeRight',
    group: 'selection',
    label: 'Move right (1 pt)',
    defaultChords: ['ArrowRight'],
    context: 'With a selection',
    hidden: true,
  },
  {
    id: 'edit.nudgeUp',
    group: 'selection',
    label: 'Move up (1 pt)',
    defaultChords: ['ArrowUp'],
    context: 'With a selection',
    hidden: true,
  },
  {
    id: 'edit.nudgeDown',
    group: 'selection',
    label: 'Move down (1 pt)',
    defaultChords: ['ArrowDown'],
    context: 'With a selection',
    hidden: true,
  },
  {
    id: 'edit.nudgeLeftFar',
    group: 'selection',
    label: 'Move left (10 pt)',
    defaultChords: ['Shift+ArrowLeft'],
    hidden: true,
  },
  {
    id: 'edit.nudgeRightFar',
    group: 'selection',
    label: 'Move right (10 pt)',
    defaultChords: ['Shift+ArrowRight'],
    hidden: true,
  },
  {
    id: 'edit.nudgeUpFar',
    group: 'selection',
    label: 'Move up (10 pt)',
    defaultChords: ['Shift+ArrowUp'],
    hidden: true,
  },
  {
    id: 'edit.nudgeDownFar',
    group: 'selection',
    label: 'Move down (10 pt)',
    defaultChords: ['Shift+ArrowDown'],
    hidden: true,
  },
  // Ctrl+Shift+] arrives as Ctrl+Shift+} on layouts where Shift changes the bracket.
  {
    id: 'edit.bringToFront',
    group: 'selection',
    label: 'Bring to front',
    defaultChords: ['Ctrl+Shift+]'],
    variants: ['Ctrl+Shift+}'],
  },
  {
    id: 'edit.bringForward',
    group: 'selection',
    label: 'Bring forward',
    defaultChords: ['Ctrl+]'],
  },
  {
    id: 'edit.sendBackward',
    group: 'selection',
    label: 'Send backward',
    defaultChords: ['Ctrl+['],
  },
  {
    id: 'edit.sendToBack',
    group: 'selection',
    label: 'Send to back',
    defaultChords: ['Ctrl+Shift+['],
    variants: ['Ctrl+Shift+{'],
  },
  {
    id: 'text.bold',
    group: 'selection',
    label: 'Bold',
    defaultChords: ['Ctrl+B'],
    context: 'Text boxes selected',
  },
  {
    id: 'text.italic',
    group: 'selection',
    label: 'Italic',
    defaultChords: ['Ctrl+I'],
    context: 'Text boxes selected',
  },
  // As in Word. On Swiss/German keyboards "<" is a key of its own (">" with
  // Shift), so there Ctrl+< makes the text smaller.
  {
    id: 'text.smaller',
    group: 'selection',
    label: 'Smaller font (1 pt)',
    defaultChords: ['Ctrl+Shift+<'],
    variants: ['Ctrl+<'],
    context: 'Text boxes selected',
  },
  {
    id: 'text.bigger',
    group: 'selection',
    label: 'Bigger font (1 pt)',
    defaultChords: ['Ctrl+Shift+>'],
    context: 'Text boxes selected',
  },
  // Clicks with modifier keys, handled by the select and lasso tools themselves.
  {
    id: 'select.toggleClick',
    group: 'selection',
    label: 'Add to or remove from the selection',
    defaultChords: ['Ctrl+Click', 'Alt+Click'],
    context: 'Select and lasso tools',
    fixed: true,
  },
  {
    id: 'select.addClick',
    group: 'selection',
    label: 'Add to the selection',
    defaultChords: ['Shift+Click'],
    context: 'Select and lasso tools',
    fixed: true,
  },
  {
    id: 'select.cancelDrag',
    group: 'selection',
    label: 'Put it back where it was',
    defaultChords: ['Escape'],
    context: 'Moving, resizing or rotating with the select tool',
    fixed: true,
  },

  // Tools (the tool letters come from the toolbar, see the tab)
  {
    id: 'tool.escapeToSelect',
    group: 'tools',
    label: 'Back to the select tool',
    defaultChords: ['Escape'],
    fixed: true,
  },
  {
    id: 'shape.finishPolyline',
    group: 'tools',
    label: 'Finish the polyline',
    defaultChords: ['Enter'],
    context: 'Drawing a polyline',
    fixed: true,
  },
  {
    id: 'shape.removePoint',
    group: 'tools',
    label: 'Remove the last point',
    defaultChords: ['Backspace'],
    context: 'Drawing a polyline',
    fixed: true,
  },
  {
    id: 'shape.cancelPolyline',
    group: 'tools',
    label: 'Drop the polyline',
    defaultChords: ['Escape'],
    context: 'Drawing a polyline',
    fixed: true,
  },

  // Study
  { id: 'view.hideAnnotations', group: 'study', label: 'Hide annotations', defaultChords: ['H'] },
  { id: 'view.memoryMode', group: 'study', label: 'Memory mode', defaultChords: ['Q'] },
  {
    id: 'view.coverHighlights',
    group: 'study',
    label: 'Cover highlights again',
    defaultChords: ['Shift+Q'],
    context: 'In memory mode',
  },

  // Document builder (its own key handler while it is open)
  {
    id: 'builder.selectAll',
    group: 'builder',
    label: 'Select all pages / none',
    defaultChords: ['Ctrl+A'],
    fixed: true,
  },
  {
    id: 'builder.duplicate',
    group: 'builder',
    label: 'Duplicate pages',
    defaultChords: ['Ctrl+D'],
    fixed: true,
  },
  {
    id: 'builder.remove',
    group: 'builder',
    label: 'Remove pages',
    defaultChords: ['Delete', 'Backspace'],
    fixed: true,
  },
  {
    id: 'builder.movePages',
    group: 'builder',
    label: 'Move pages back / forward',
    defaultChords: ['Alt+ArrowLeft', 'Alt+ArrowRight'],
    fixed: true,
  },
  {
    id: 'builder.close',
    group: 'builder',
    label: 'Clear the selection, then close',
    defaultChords: ['Escape'],
    fixed: true,
  },
  {
    id: 'builder.removeFile',
    group: 'builder',
    label: 'Remove a file (merge)',
    defaultChords: ['Delete', 'Backspace'],
    fixed: true,
  },
  {
    id: 'builder.closeMerge',
    group: 'builder',
    label: 'Close the merge page',
    defaultChords: ['Escape'],
    fixed: true,
  },
  {
    id: 'builder.moveFile',
    group: 'builder',
    label: 'Move a file up / down (merge)',
    defaultChords: ['Alt+ArrowUp', 'Alt+ArrowDown'],
    fixed: true,
  },
]

const byId = new Map(SHORTCUTS.map((s) => [s.id, s]))

export function shortcutEntry(id: string): ShortcutEntry | undefined {
  return byId.get(id)
}

/** An entry's default keys on this platform. */
export function defaultsOf(entry: ShortcutEntry): readonly string[] {
  return (isMac && entry.mac) || entry.defaultChords
}

/** Command id → its keys as the user set them (empty: no shortcut). */
export type ShortcutOverrides = Readonly<Record<string, readonly string[]>>

let overridesOf: () => ShortcutOverrides = () => ({})

/**
 * Where the user's changes come from. App passes a getter over the settings
 * store, so reading it inside a template keeps tooltips up to date.
 */
export function useShortcutOverrides(source: () => ShortcutOverrides): void {
  overridesOf = source
}

/** The keys of `id` under `overrides`, as shown (fixed entries ignore overrides). */
export function chordsIn(overrides: ShortcutOverrides, id: string): readonly string[] {
  const entry = byId.get(id)
  if (!entry) return []
  return (!entry.fixed && !entry.hidden && overrides[id]) || defaultsOf(entry)
}

/** The keys of a command, as shown; the one place that decides them. */
export function chordsFor(id: string): readonly string[] {
  return chordsIn(overridesOf(), id)
}

/** The keys a command is bound to: as shown, plus the layout variants while it has its default keys. */
function boundChords(entry: ShortcutEntry): readonly string[] {
  const own = entry.hidden ? undefined : overridesOf()[entry.id]
  return own ?? [...defaultsOf(entry), ...(entry.variants ?? [])]
}

/**
 * Binds a command's keys where its module registers it, so commands that
 * share a key keep their order (the first enabled one runs). The keys are
 * read at each key press, so a change in Settings applies at once. Throws
 * for a command the catalog doesn't know or lists as fixed: a programming
 * error a test catches.
 */
export function bindShortcut(keys: KeybindingRegistry, id: string): () => void {
  const entry = byId.get(id)
  if (!entry || entry.fixed) throw new Error(`No bindable shortcut "${id}" in the catalog`)
  return keys.bindLive(id, () => boundChords(entry))
}

/**
 * Commands that share a key on purpose, each running only when the other
 * can't: bold (a text box selected) and the thumbnails, page flips (nothing
 * selected) and nudges, deselect and leaving fullscreen, and on macOS back /
 * forward (nothing selected) and send backward / bring forward.
 */
const SHARE_KEYS: readonly (readonly [string, string])[] = [
  ['text.bold', 'view.thumbnails'],
  ['view.nextPage', 'edit.nudgeRight'],
  ['view.previousPage', 'edit.nudgeLeft'],
  ['edit.deselect', 'view.exitFullscreen'],
  ['view.back', 'edit.sendBackward'],
  ['view.forward', 'edit.bringForward'],
]

const sharesKeys = (a: string, b: string) =>
  SHARE_KEYS.some(([x, y]) => (x === a && y === b) || (x === b && y === a))

/** Keys the app keeps for itself: moving focus, confirming, cancelling, panning. */
const RESERVED = new Set(['Escape', 'Enter', 'Tab', 'Shift+Tab', 'Space'])
const MODIFIERS = new Set(['Control', 'Shift', 'Alt', 'Meta', 'AltGraph', 'CapsLock'])

/**
 * Why `chord` can't be assigned, or null if it can. `toolKeys` maps the
 * tools' letters (and Shift + letter) to the tool's name: those stay with the
 * tools. Browser keys (Ctrl+P …) are fine: the guard only cancels the
 * WebView's own action, and the app already uses some (Ctrl+F).
 */
export function keyProblem(
  chord: string,
  toolKeys: ReadonlyMap<string, string>,
  id?: string,
): string | null {
  const key = chord.split('+').at(-1)!
  if (MODIFIERS.has(key)) return 'Add a key to the modifier.'
  if (RESERVED.has(chord)) return `${chordLabel(chord)} is kept for moving around and confirming.`
  const tool = toolKeys.get(chord)
  if (tool) return `${chordLabel(chord)} picks the ${tool} tool.`
  // The hidden nudges keep their arrows, except for commands that share them on purpose (page flips).
  const nudge = SHORTCUTS.find(
    (s) => s.hidden && s.defaultChords.includes(chord) && !(id && sharesKeys(s.id, id)),
  )
  if (nudge) return `${chordLabel(chord)} moves the selection.`
  return null
}

/** The bindable commands other than `id` that already use `chord`, apart from those sharing it on purpose. */
export function clashesWith(
  overrides: ShortcutOverrides,
  chord: string,
  id: string,
): ShortcutEntry[] {
  return SHORTCUTS.filter(
    (s) =>
      !s.fixed &&
      !s.hidden &&
      s.id !== id &&
      !sharesKeys(s.id, id) &&
      chordsIn(overrides, s.id).includes(chord),
  )
}

/** `overrides` with `id` set to `chords`, or without an entry when those are its defaults. */
function withChords(
  overrides: ShortcutOverrides,
  id: string,
  chords: readonly string[],
): ShortcutOverrides {
  const { [id]: _old, ...rest } = overrides
  const entry = byId.get(id)
  const defaults = entry ? defaultsOf(entry) : []
  const same = chords.length === defaults.length && chords.every((c, i) => c === defaults[i])
  return same ? rest : { ...rest, [id]: [...chords] }
}

/** Adds `chord` to `id`, taking it away from the commands in `replace` (those it clashed with). */
export function addChord(
  overrides: ShortcutOverrides,
  id: string,
  chord: string,
  replace: readonly string[],
): ShortcutOverrides {
  let next = overrides
  for (const other of replace)
    next = withChords(
      next,
      other,
      chordsIn(next, other).filter((c) => c !== chord),
    )
  const own = chordsIn(next, id)
  return own.includes(chord) ? next : withChords(next, id, [...own, chord])
}

export function removeChord(
  overrides: ShortcutOverrides,
  id: string,
  chord: string,
): ShortcutOverrides {
  return withChords(
    overrides,
    id,
    chordsIn(overrides, id).filter((c) => c !== chord),
  )
}

/** `id` back to its default keys. */
export function resetShortcut(overrides: ShortcutOverrides, id: string): ShortcutOverrides {
  const entry = byId.get(id)
  return withChords(overrides, id, entry ? defaultsOf(entry) : [])
}

const KEY_NAMES: Record<string, string> = {
  ArrowLeft: '←',
  ArrowRight: '→',
  ArrowUp: '↑',
  ArrowDown: '↓',
  Delete: 'Del',
  Escape: 'Esc',
  Plus: '+',
}

/** macOS names: the modifier symbols (`Ctrl` is ⌘) and the delete keys as their caps show them. */
const MAC_KEY_NAMES: Record<string, string> = {
  ...KEY_NAMES,
  Ctrl: '⌘',
  Control: '⌃',
  Alt: '⌥',
  Shift: '⇧',
  Backspace: '⌫',
  Delete: '⌦',
}

/** The order macOS lists modifiers in (⌃⌥⇧⌘), whatever order the chord has them in. */
const MAC_MODIFIER_ORDER = ['Control', 'Alt', 'Shift', 'Ctrl']

/**
 * The key caps of a chord: `Ctrl+Shift+ArrowLeft` → `['Ctrl', 'Shift', '←']`,
 * on macOS `['⇧', '⌘', '←']`.
 */
export function keyCaps(chord: string): string[] {
  // Split on "+" between parts only: a chord's last part may itself be "+"-free
  // ("Plus" is spelled out), so a plain split is safe.
  const parts = chord.split('+')
  if (!isMac) return parts.map((k) => KEY_NAMES[k] ?? k)
  const key = parts.pop()!
  const mods = MAC_MODIFIER_ORDER.filter((m) => parts.includes(m))
  return [...mods, key].map((k) => MAC_KEY_NAMES[k] ?? k)
}

/** A chord as text: `Ctrl+Shift+ArrowLeft` → `Ctrl+Shift+←`, on macOS `⇧⌘←`. */
export function chordLabel(chord: string): string {
  return keyCaps(chord).join(isMac ? '' : '+')
}

/** A context text with its `{chord}`s written as key labels. */
export function contextLabel(context: string): string {
  return context.replace(/\{([^}]+)\}/g, (_, chord: string) => chordLabel(chord))
}

/** A command's keys for a tooltip: `Ctrl+B / F4`; empty when it has none. */
export function shortcutHint(id: string): string {
  return chordsFor(id).map(chordLabel).join(' / ')
}

/** `label (keys)` for a tooltip, or just `label` when the command has no keys. */
export function withShortcut(label: string, id: string): string {
  const hint = shortcutHint(id)
  return hint ? `${label} (${hint})` : label
}

/** A row of Settings → Shortcuts. */
export interface ShortcutRow {
  id: string
  label: string
  /** The keys shown (no layout variants). */
  chords: readonly string[]
  context?: string
  /** Not editable once shortcuts can be customized (#169): handled outside the registry. */
  fixed: boolean
}

export interface ShortcutSection {
  group: ShortcutGroup
  label: string
  rows: ShortcutRow[]
}

/**
 * What Settings → Shortcuts lists: every group in order with its catalog
 * entries (their keys under `overrides`), and `tools` (the current
 * toolbar's tools that have a letter, in toolbar order) first under Tools.
 */
export function shortcutSections(
  tools: readonly { type: string; displayName: string; shortcut: string }[],
  overrides: ShortcutOverrides = overridesOf(),
): ShortcutSection[] {
  return SHORTCUT_GROUPS.map(({ id: group, label }) => {
    const toolRows: ShortcutRow[] =
      group === 'tools'
        ? tools.map((t) => ({
            id: `tool.${t.type}`,
            label: t.displayName,
            chords: [t.shortcut.toUpperCase()],
            fixed: false,
          }))
        : []
    const rows = SHORTCUTS.filter((s) => s.group === group && !s.hidden).map((s): ShortcutRow => ({
      id: s.id,
      label: s.label,
      chords: chordsIn(overrides, s.id),
      ...(s.context ? { context: contextLabel(s.context) } : {}),
      fixed: s.fixed === true,
    }))
    return { group, label, rows: [...toolRows, ...rows] }
  })
}
