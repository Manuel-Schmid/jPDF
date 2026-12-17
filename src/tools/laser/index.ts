import type { LaserStroke, PagePointerEvent, ToolContext, ToolDefinition, ToolHandler } from '../../core/registry/tools'
import type { Point } from '../../core/session/model'
import { laserCursor } from './cursor'
import Icon from './Icon.svelte'
import Options from './Options.svelte'
import { LASER_DEFAULTS, laserSettings, type LaserSettings } from './settings'

/** The client positions of a move, coalesced events included (a fast stroke stays smooth). */
function clientPoints(e: PointerEvent): Point[] {
  const list = e.getCoalescedEvents?.() ?? []
  return list.length > 0 ? list.map((c) => [c.clientX, c.clientY]) : [[e.clientX, e.clientY]]
}

/**
 * The laser pointer: its dot is the cursor; a drag draws a trail on the
 * viewer's laser layer (ToolContext.trail) that fades out after the pointer
 * lifts. It never creates annotations, so there is no command, no undo step
 * and nothing to save. A finger does not draw with it (a finger has no
 * cursor, and scrolls the slides).
 */
export function createLaserHandler(ctx: ToolContext, settings: () => LaserSettings): ToolHandler {
  let stroke: LaserStroke | null = null

  const end = () => {
    stroke?.end()
    stroke = null
  }

  return {
    ephemeral: true,
    onPointerDown(e: PagePointerEvent) {
      end()
      const s = settings()
      if (!s.trail || e.native.pointerType === 'touch') return
      stroke = ctx.trail?.start([e.native.clientX, e.native.clientY], s.color) ?? null
    },
    onPointerMove(e) {
      stroke?.extend(clientPoints(e.native))
    },
    onPointerUp(e) {
      stroke?.extend([[e.native.clientX, e.native.clientY]])
      end()
    },
    onPointerCancel: end,
    onDeactivate: end,
  }
}

export const laserTool: ToolDefinition<LaserSettings> = {
  type: 'laser',
  displayName: 'Laser pointer',
  description: 'Point at things while presenting: the trail fades away and is never saved',
  shortcut: 'R',
  Icon,
  defaultSettings: LASER_DEFAULTS,
  Options,
  cursor: (s) => laserCursor(laserSettings(s).color),
  allowMultipleInstances: false,
  createHandler: (ctx, settings) => createLaserHandler(ctx, () => laserSettings(settings())),
}
