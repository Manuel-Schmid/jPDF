import type { EraserScope } from './eraser'

/**
 * What holding the right mouse button does for the active tool: with tools
 * that draw or erase (pen, text box, shape, freehand marker, eraser) a right
 * drag erases; with the others (select, lasso, text-selecting tools, no tool)
 * a right click opens the page menu instead. Text-selecting tools (marker
 * text mode, underline, strike-out) unmark text with a right drag over it
 * (tools/shared/unmark.ts). The marker's SmartMark text mode does both: a
 * right drag on text unmarks it, one in blank space erases marker strokes
 * only ('markerStrokes'), so it never deletes a highlight it crosses.
 * A pen's side button erases with every one of the text-selecting tools,
 * or unmarks text like the right drag (see penButtonAction, PenOnText).
 */
const ERASING_TOOLS = new Set(['pen', 'text', 'shape', 'eraser'])

export function rightClickErases(type: string | null | undefined, settings: unknown): boolean | EraserScope {
  if (!type) return false
  if (ERASING_TOOLS.has(type)) return true
  if (type === 'marker') {
    const s = settings as { mode?: string; smartMark?: boolean } | null | undefined
    if (s?.mode === 'freehand') return true
    return s?.mode === 'text' && s.smartMark === true ? 'markerStrokes' : false
  }
  return false
}

/** The pen-button state a press is judged by (a subset of PointerEvent). */
export type PenButtons = Pick<PointerEvent, 'pointerType' | 'button' | 'buttons'>

/**
 * What a pen button does while held (Settings → Pen and touch):
 * - 'auto': as before there were settings. The side button acts like the
 *   right mouse button (see rightClickErases), except with a text-selecting
 *   tool, where it erases; the eraser end erases.
 * - 'eraser': erases with the pen eraser, whatever the tool.
 * - 'lasso': lassoes annotations, whatever the tool (ToolRouter.penLasso).
 * - 'none': the press does nothing at all.
 */
export const PEN_BUTTON_ACTIONS = ['auto', 'eraser', 'lasso', 'none'] as const
export type PenButtonAction = (typeof PEN_BUTTON_ACTIONS)[number]

/**
 * What an erasing pen button does with a text-selecting tool (Settings → Pen
 * and touch → Eraser on text): 'erase' erases marks with the pen eraser,
 * 'unmark' unmarks the text dragged over, like a right-button drag with the
 * mouse (tools/shared/unmark.ts).
 */
export const PEN_ON_TEXT = ['erase', 'unmark'] as const
export type PenOnText = (typeof PEN_ON_TEXT)[number]

/**
 * The action of each pen button: the side (barrel) button and the eraser end
 * (or second button), and what an erasing one does with a text-selecting
 * tool (absent: 'erase').
 */
export interface PenButtonMap {
  side: PenButtonAction
  end: PenButtonAction
  onText?: PenOnText
}

/**
 * Out of the box the side button lassoes and the eraser end erases, the setup
 * that suits a pen best. Saved settings keep their value: the whole
 * preferences object is saved, so a stored 'auto' may be a deliberate choice.
 */
export const DEFAULT_PEN_BUTTONS: PenButtonMap = { side: 'lasso', end: 'eraser', onText: 'erase' }

/**
 * Which pen button a press is made with: 'end' for the pen's eraser end (or
 * a second button mapped to it: button 5 on pointerdown, buttons bit 32
 * while it stays down), 'side' for the side (barrel) button (button 2,
 * which drivers report like a right click). Null for every other press,
 * including all mouse and touch input.
 */
export function penButton(e: PenButtons): 'end' | 'side' | null {
  if (e.pointerType !== 'pen') return null
  if (e.button === 5 || (e.buttons & 32) !== 0) return 'end'
  return e.button === 2 ? 'side' : null
}

/**
 * What a pen press does by the pen-button map: 'erase' with the pen eraser
 * (ToolRouter.penEraser), 'unmark' (an erasing button with a text-selecting
 * tool and `onText` 'unmark': it unmarks text instead, see PenOnText),
 * 'lasso' with the pen lasso, or 'none' (swallowed).
 * Null when the press is not a mapped pen button, so it goes on as a mouse
 * press would: the tip, and the side button on 'auto' with a tool that is
 * not text-selecting (the right-button eraser or the page menu).
 */
export function penButtonAction(
  e: PenButtons,
  textSelecting: boolean,
  map: PenButtonMap = DEFAULT_PEN_BUTTONS,
): { button: 'end' | 'side'; action: 'erase' | 'unmark' | 'lasso' | 'none' } | null {
  const button = penButton(e)
  if (!button) return null
  const mapped = map[button]
  if (mapped === 'lasso' || mapped === 'none') return { button, action: mapped }
  if (mapped !== 'eraser' && button !== 'end' && !textSelecting) return null
  return { button, action: textSelecting && map.onText === 'unmark' ? 'unmark' : 'erase' }
}
