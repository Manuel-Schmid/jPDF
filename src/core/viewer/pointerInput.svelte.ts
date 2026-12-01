/**
 * Whether the latest mouse-or-pen input came from a stylus: tools show a
 * lighter cursor for it (see ToolDefinition.cursor). Touch never changes it
 * (a finger has no cursor). Fed by Overlay's window pointer listener; it
 * writes the state only when the kind flips, never on every move.
 */
let stylus = $state(false)

export const pointerInput = {
  get stylus(): boolean {
    return stylus
  },
}

/** Records the kind of a pointer event (`PointerEvent.pointerType`). */
export function notePointerType(type: string): void {
  if (type !== 'pen' && type !== 'mouse') return
  const s = type === 'pen'
  if (s !== stylus) stylus = s
}
