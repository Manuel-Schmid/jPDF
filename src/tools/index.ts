import { toolRegistry } from '../core/registry/tools'
import { eraserTool } from './eraser'
import { explainTool } from './explain'
import { laserTool } from './laser'
import { lassoTool } from './lasso'
import { markerTool } from './marker'
import { penTool } from './pen'
import { selectTool } from './select'
import { shapeTool } from './shape'
import { textTool } from './text'
import { strikeoutTool, underlineTool } from './textline'

// First: the default tool, listed first in the tool picker.
toolRegistry.register(selectTool)
toolRegistry.register(lassoTool)
toolRegistry.register(penTool)
toolRegistry.register(eraserTool)
toolRegistry.register(markerTool)
toolRegistry.register(underlineTool)
toolRegistry.register(strikeoutTool)
toolRegistry.register(textTool)
toolRegistry.register(shapeTool)
toolRegistry.register(laserTool)
// AI only: exists for the user only while AI features are on (requiresAi).
toolRegistry.register(explainTool)
