import type { InkAnnotation } from '../../core/session/model'
import { newId } from '../../core/session/model'
import { settings as appSettings } from '../../core/settings/settings.svelte'
import type { ToolContext, ToolDefinition, ToolHandler } from '../../core/registry/tools'
import { createStrokeCapture, straightLine } from '../shared/strokeCapture'
import { smoothingProfile } from '../../core/geometry/smoothing'
import { penDotCursor } from './cursor'
import Icon from './Icon.svelte'
import Options from './Options.svelte'
import { PEN_PRESETS, type PenSettings } from './settings'

export { PEN_PRESETS, type PenSettings }

export function createPenHandler(ctx: ToolContext, settings: () => PenSettings): ToolHandler {
  return createStrokeCapture({
    ctx,
    pressure: () => settings().width,
    smooth: () => smoothingProfile(appSettings.data.preferences.penSmoothing),
    // Shift, or holding the pen still, makes a straight line (without pressure).
    straight: straightLine,
    holdToStraighten: () => settings().holdStraight !== false,
    build(pts, page, pressure): InkAnnotation {
      const s = settings()
      const a: InkAnnotation = {
        id: newId(),
        page,
        sourceRef: null,
        modifiedAt: new Date().toISOString(),
        author: appSettings.data.author,
        kind: 'ink',
        strokes: [pts],
        color: s.color,
        width: s.width,
        opacity: s.opacity,
        blend: 'normal',
        role: 'pen',
      }
      if (pressure) a.pressure = [pressure]
      return a
    },
  })
}

export const penTool: ToolDefinition<PenSettings> = {
  type: 'pen',
  displayName: 'Pen',
  description: 'Draw freehand',
  shortcut: 'P',
  Icon,
  defaultSettings: { color: [0.98, 0.196, 0.216], width: 1.5, opacity: 1, holdStraight: true },
  Options,
  // A stylus gets a small dot in the ink colour; the big crosshair hides the tip.
  cursor: (s, input) => (input === 'pen' ? penDotCursor(s.color, s.width) : 'crosshair'),
  defaultLocked: true,
  allowMultipleInstances: true,
  createHandler: createPenHandler,
}
