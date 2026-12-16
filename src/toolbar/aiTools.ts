import { toolAvailable, toolRegistry, type ToolRegistry } from '../core/registry/tools'
import { EDITING_TOOLS, type Settings, type SettingsStore, type ToolInstance } from '../core/settings/settings.svelte'
import { TOOL_PRESETS, type PresetTool, type ToolPreset } from '../core/settings/toolPresets'
import { activateSelectTool } from './toolLock'

/**
 * AI tools (ToolDefinition.requiresAi) follow the AI switch: turning AI on
 * adds them to the toolbar below the main tools (see aiToolIndex), turning it
 * off hides them (see toolAvailable) and hands an active one over to Select.
 * Their instances stay in the settings meanwhile, so one the user moved is
 * back in its place when AI comes back; the others are placed anew. The
 * built-in presets have them too while AI is on (presetsFor).
 */

/** Set once AI tools were added for a user who had AI on already when they arrived (see addAiToolsOnce). */
export const AI_TOOLS_HINT = 'aiToolsAdded'

const aiDefs = (registry: ToolRegistry) => registry.list().filter((d) => d.requiresAi)
const aiTypes = (registry: ToolRegistry) => aiDefs(registry).map((d) => d.type)

/**
 * Where AI tools go in a toolbar (without them): after the main tools
 * (Select, Lasso, Eraser) still at its start, in any order; first when it
 * starts with another tool.
 */
function aiToolIndex(toolbar: readonly { type: string }[]): number {
  const main: readonly string[] = EDITING_TOOLS
  const end = toolbar.findIndex((t) => !main.includes(t.type))
  return end === -1 ? toolbar.length : end
}

/**
 * Whether the user put the AI tool where it is. In a toolbar saved before
 * that was recorded, the last tool counts as not moved: AI tools were added
 * at the end then.
 */
function isMoved(tool: ToolInstance, toolbar: readonly ToolInstance[]): boolean {
  return tool.moved ?? toolbar[toolbar.length - 1]?.instanceId !== tool.instanceId
}

/** Puts an AI tool at `aiToolIndex`, adding it if the toolbar lacks it. */
function place(store: SettingsStore, type: string): void {
  const { instanceId } = store.addInstance(type)
  store.move(instanceId, aiToolIndex(store.data.toolbar.filter((i) => i.instanceId !== instanceId)), false)
}

/** The toolbar as the user sees it: without AI tools while AI is off. */
export function shownTools(data: Pick<Settings, 'toolbar' | 'preferences'>, registry: ToolRegistry = toolRegistry): ToolInstance[] {
  const hidden = aiDefs(registry).filter((d) => !toolAvailable(d, data.preferences)).map((d) => d.type)
  return data.toolbar.filter((i) => !hidden.includes(i.type))
}

/** The built-in presets to offer: with the AI tools in their place while AI is on. */
export function presetsFor(prefs: { aiEnabled: boolean }, registry: ToolRegistry = toolRegistry): readonly ToolPreset[] {
  if (!prefs.aiEnabled) return TOOL_PRESETS
  const ai: PresetTool[] = aiDefs(registry).map((d) => ({ type: d.type, settings: d.defaultSettings, moved: false }))
  return TOOL_PRESETS.map((p) => {
    const at = aiToolIndex(p.toolbar)
    return { ...p, toolbar: [...p.toolbar.slice(0, at), ...ai, ...p.toolbar.slice(at)] }
  })
}

/** The AI switch of Settings → AI. */
export function setAiEnabled(store: SettingsStore, on: boolean, registry: ToolRegistry = toolRegistry): void {
  if (!on) {
    const active = store.data.toolbar.find((i) => i.instanceId === store.data.activeInstanceId)
    if (active && aiTypes(registry).includes(active.type)) activateSelectTool(store)
  }
  store.setPreference('aiEnabled', on)
  if (on) {
    // Last first: each goes to the same index, so they end up in registry order.
    for (const type of aiTypes(registry).reverse()) {
      const existing = store.data.toolbar.find((i) => i.type === type)
      if (!existing || !isMoved(existing, store.data.toolbar)) place(store, type)
    }
    store.setHint(AI_TOOLS_HINT)
  }
}

/**
 * At startup: a user who had AI on before AI tools existed gets them added,
 * once. After that, removing one from the toolbar sticks (until AI is turned
 * off and on again).
 */
export function addAiToolsOnce(store: SettingsStore, registry: ToolRegistry = toolRegistry): void {
  if (!store.data.preferences.aiEnabled || store.data.hints[AI_TOOLS_HINT]) return
  for (const type of aiTypes(registry).reverse()) {
    if (!store.data.toolbar.some((i) => i.type === type)) place(store, type)
  }
  store.setHint(AI_TOOLS_HINT)
}
