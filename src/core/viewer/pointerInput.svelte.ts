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

/**
 * How far (CSS px) from the pen's last position a mouse event must land to
 * count as the mouse being used. Windows (WebView2) sends `mouse` pointer
 * events of its own when a stylus lifts or leaves hover range, at the spot
 * the pen left: taking those for the mouse flashed the mouse cursor (the
 * pen's crosshair) between strokes.
 */
export const PEN_MOUSE_SLOP = 8
/** After this long (ms) without pen input, a mouse press counts even where the pen left. */
export const PEN_MOUSE_GRACE_MS = 500

/** The fields of a PointerEvent the kind is read from. */
export interface PointerKindEvent {
  type: string
  pointerType: string
  clientX: number
  clientY: number
}

/** Where and when the pen was last seen. */
let penX = 0
let penY = 0
let penAt = -Infinity

/**
 * Records the kind of a pointer event. A pen event switches to the stylus at
 * once. Back to the mouse only for real mouse use: a move away from where
 * the pen left (see PEN_MOUSE_SLOP), or a press there once the pen has been
 * quiet for PEN_MOUSE_GRACE_MS; over, out, up and cancel never switch, as a
 * mouse arriving there also moves or presses. O(1), no state written unless
 * the kind flips (the pen's position is plain variables).
 */
export function notePointer(e: PointerKindEvent, now = performance.now()): void {
  if (e.pointerType === 'pen') {
    penX = e.clientX
    penY = e.clientY
    penAt = now
    if (!stylus) stylus = true
    return
  }
  if (e.pointerType !== 'mouse' || !stylus) return
  if (e.type !== 'pointermove' && e.type !== 'pointerdown') return
  const away =
    Math.abs(e.clientX - penX) > PEN_MOUSE_SLOP || Math.abs(e.clientY - penY) > PEN_MOUSE_SLOP
  if (away || (e.type === 'pointerdown' && now - penAt > PEN_MOUSE_GRACE_MS)) stylus = false
}
