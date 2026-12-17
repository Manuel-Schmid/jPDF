import { describe, expect, it } from 'vitest'
import { MARKER_LOOKS, PAGE_COLORS, PREFERENCES, THEMES, TOOLBAR_POSITIONS, defaultPreferences, readPreferences } from '../../../src/core/settings/preferences'
import { PEN_PRESETS } from '../../../src/tools/pen/settings'
import { MARKER_PRESETS } from '../../../src/tools/marker/settings'

const AI = { aiEnabled: false, aiCli: 'claude', aiChatName: '', aiChatAttach: true, aiClaudeModel: 'opus', aiClaudeEffort: 'medium', aiCodexModel: '', aiCodexEffort: 'medium', aiPictures: 'useful', aiClaudePath: '', aiCodexPath: '', aiClaudeToken: '' }
/** The palettes' built-in colours (Settings → Colours). */
const COLOURS = { penPalette: PEN_PRESETS, markerPalette: MARKER_PRESETS, markerLook: 'highlighter' }
const PEN = { penSideButton: 'lasso', penEraserButton: 'eraser', penOnText: 'erase', penSmoothing: 'normal' }
const KEYS = { shortcutOverrides: {} }
/** One text size for every explanation field. */
const EXPLAIN = { explanationTextSize: 13 }

describe('preferences', () => {
  it('defaults: dark theme, toolbar on the right, reopen where left off, original page colours, thumbnails closed, update checks on, drawWithFinger off', () => {
    expect(defaultPreferences()).toEqual({ theme: 'dark', toolbarPosition: 'right', fullscreenToolbar: false, reopenAt: 'last', restoreTabs: false, pageColors: 'original', thumbnails: false, thumbnailWidth: 160, checkUpdates: true, drawWithFinger: false, ...PEN, ...AI, ...COLOURS, ...KEYS, ...EXPLAIN })
  })

  it('every default is a value its preference accepts', () => {
    for (const p of Object.values(PREFERENCES)) expect(p.accepts(p.default)).toBe(true)
  })

  it('reads every valid theme and drops unknown keys', () => {
    for (const theme of THEMES) expect(readPreferences({ theme, other: 1 })).toEqual({ theme, toolbarPosition: 'right', fullscreenToolbar: false, reopenAt: 'last', restoreTabs: false, pageColors: 'original', thumbnails: false, thumbnailWidth: 160, checkUpdates: true, drawWithFinger: false, ...PEN, ...AI, ...COLOURS, ...KEYS, ...EXPLAIN })
  })

  it('falls back per field for missing or invalid values', () => {
    for (const stored of [undefined, null, 7, 'light', [], {}, { theme: 'Light' }, { theme: null }]) {
      expect(readPreferences(stored)).toEqual({ theme: 'dark', toolbarPosition: 'right', fullscreenToolbar: false, reopenAt: 'last', restoreTabs: false, pageColors: 'original', thumbnails: false, thumbnailWidth: 160, checkUpdates: true, drawWithFinger: false, ...PEN, ...AI, ...COLOURS, ...KEYS, ...EXPLAIN })
    }
  })

  it('reads every toolbar position; an unknown one falls back to right', () => {
    for (const toolbarPosition of TOOLBAR_POSITIONS) {
      expect(readPreferences({ toolbarPosition, reopenAt: 'last', restoreTabs: false, pageColors: 'original', thumbnails: false, thumbnailWidth: 160, checkUpdates: true, ...AI, ...COLOURS, ...KEYS, ...EXPLAIN })).toEqual({ theme: 'dark', toolbarPosition, fullscreenToolbar: false, reopenAt: 'last', restoreTabs: false, pageColors: 'original', thumbnails: false, thumbnailWidth: 160, checkUpdates: true, drawWithFinger: false, ...PEN, ...AI, ...COLOURS, ...KEYS, ...EXPLAIN })
    }
    for (const toolbarPosition of ['Top', 'center', 1, null]) {
      expect(readPreferences({ theme: 'light', toolbarPosition, reopenAt: 'last', restoreTabs: false, pageColors: 'original', thumbnails: false, thumbnailWidth: 160, checkUpdates: true, ...AI, ...COLOURS, ...KEYS, ...EXPLAIN })).toEqual({ theme: 'light', toolbarPosition: 'right', fullscreenToolbar: false, reopenAt: 'last', restoreTabs: false, pageColors: 'original', thumbnails: false, thumbnailWidth: 160, checkUpdates: true, drawWithFinger: false, ...PEN, ...AI, ...COLOURS, ...KEYS, ...EXPLAIN })
    }
  })
})

describe('thumbnails preference', () => {
  it('keeps a stored boolean; anything else is closed', () => {
    expect(readPreferences({ thumbnails: true }).thumbnails).toBe(true)
    expect(readPreferences({ thumbnails: false }).thumbnails).toBe(false)
    for (const thumbnails of ['true', 1, null, {}]) expect(readPreferences({ thumbnails }).thumbnails).toBe(false)
  })
})

describe('checkUpdates preference', () => {
  it('is on by default; only a boolean is kept', () => {
    expect(readPreferences({ checkUpdates: false }).checkUpdates).toBe(false)
    expect(readPreferences({ checkUpdates: true, ...AI, ...COLOURS, ...KEYS, ...EXPLAIN }).checkUpdates).toBe(true)
    for (const checkUpdates of ['false', 0, null, {}]) expect(readPreferences({ checkUpdates }).checkUpdates).toBe(true)
  })
})

describe('markerLook preference', () => {
  it('is highlighter by default; keeps every valid value, anything else is highlighter', () => {
    expect(defaultPreferences().markerLook).toBe('highlighter')
    for (const markerLook of MARKER_LOOKS) expect(readPreferences({ markerLook }).markerLook).toBe(markerLook)
    for (const markerLook of ['normal', 'multiply', 1, null, true]) expect(readPreferences({ markerLook }).markerLook).toBe('highlighter')
  })
})

describe('pageColors preference', () => {
  it('is original by default; keeps every valid value, anything else is original', () => {
    expect(defaultPreferences().pageColors).toBe('original')
    for (const pageColors of PAGE_COLORS) expect(readPreferences({ pageColors }).pageColors).toBe(pageColors)
    for (const pageColors of ['Dark', 'inverted', 1, null, true]) expect(readPreferences({ pageColors }).pageColors).toBe('original')
  })
})

describe('thumbnail sidebar width preference', () => {
  it('keeps a stored width within the draggable range; anything else is the default', () => {
    expect(readPreferences({ thumbnailWidth: 240 }).thumbnailWidth).toBe(240)
    expect(readPreferences({ thumbnailWidth: 120 }).thumbnailWidth).toBe(120)
    for (const thumbnailWidth of [60, 1000, '240', null, Number.NaN]) {
      expect(readPreferences({ thumbnailWidth }).thumbnailWidth).toBe(160)
    }
  })
})

describe('AI preferences', () => {
  it('an unknown CLI falls back to claude; a known one is kept', () => {
    expect(readPreferences({ aiCli: 'gemini' }).aiCli).toBe('claude')
    expect(readPreferences({ aiCli: 'codex' }).aiCli).toBe('codex')
    expect(readPreferences({ aiCli: 'chat' }).aiCli).toBe('chat')
    expect(readPreferences({ aiChatName: 'Gemini', aiChatAttach: false })).toMatchObject({ aiChatName: 'Gemini', aiChatAttach: false })
  })

  it('text values keep strings up to their limit; longer or non-strings fall back', () => {
    expect(readPreferences({ aiClaudeModel: 'sonnet' }).aiClaudeModel).toBe('sonnet')
    expect(readPreferences({ aiClaudeModel: 'x'.repeat(201) }).aiClaudeModel).toBe('opus')
    expect(readPreferences({ aiClaudeEffort: 'x'.repeat(21) }).aiClaudeEffort).toBe('medium')
    expect(readPreferences({ aiCodexPath: 'C:/bin/codex.exe' }).aiCodexPath).toBe('C:/bin/codex.exe')
    expect(readPreferences({ aiCodexPath: 'x'.repeat(501) }).aiCodexPath).toBe('')
    expect(readPreferences({ aiCodexModel: 5 }).aiCodexModel).toBe('')
  })
})

describe('aiPictures preference', () => {
  it('aiPictures defaults to useful', () => {
    expect(defaultPreferences().aiPictures).toBe('useful')
  })
  it('accepts all, and falls back to useful for anything else', () => {
    expect(readPreferences({ aiPictures: 'all' }).aiPictures).toBe('all')
    for (const bad of ['every', 1, null, true]) expect(readPreferences({ aiPictures: bad }).aiPictures).toBe('useful')
  })
})

describe('drawWithFinger preference', () => {
  it('is off by default; only a boolean is kept', () => {
    expect(defaultPreferences().drawWithFinger).toBe(false)
    expect(readPreferences({ drawWithFinger: true }).drawWithFinger).toBe(true)
    expect(readPreferences({ drawWithFinger: false }).drawWithFinger).toBe(false)
    for (const drawWithFinger of ['true', 1, null, {}]) expect(readPreferences({ drawWithFinger }).drawWithFinger).toBe(false)
  })
})

describe('pen button preferences', () => {
  it('default to the side button lassoing and the eraser end erasing', () => {
    expect(defaultPreferences()).toMatchObject(PEN)
  })

  it('keep a known action, anything else falls back to the default', () => {
    expect(readPreferences({ penSideButton: 'lasso', penEraserButton: 'none' })).toMatchObject({ penSideButton: 'lasso', penEraserButton: 'none' })
    for (const bad of ['pan', 2, null]) {
      expect(readPreferences({ penSideButton: bad, penEraserButton: bad })).toMatchObject(PEN)
    }
  })

  it('eraser on text: erase by default, unmark kept, anything else falls back', () => {
    expect(readPreferences({}).penOnText).toBe('erase')
    expect(readPreferences({ penOnText: 'unmark' }).penOnText).toBe('unmark')
    expect(readPreferences({ penOnText: 'cut' }).penOnText).toBe('erase')
  })

  it('pen smoothing: normal by default, every level kept, anything else falls back', () => {
    expect(readPreferences({}).penSmoothing).toBe('normal')
    for (const v of ['off', 'light', 'normal', 'strong']) expect(readPreferences({ penSmoothing: v }).penSmoothing).toBe(v)
    expect(readPreferences({ penSmoothing: 'max' }).penSmoothing).toBe('normal')
    expect(readPreferences({ penSmoothing: 2 }).penSmoothing).toBe('normal')
  })
})

describe('shortcutOverrides preference', () => {
  it('defaults to no changes and keeps a valid map', () => {
    expect(defaultPreferences().shortcutOverrides).toEqual({})
    const o = { 'view.find': ['Ctrl+K', 'F3'], 'edit.delete': [] }
    expect(readPreferences({ shortcutOverrides: o }).shortcutOverrides).toEqual(o)
  })

  it("keeps macOS keys with the physical Control key (⌃Tab, ⌃⌘F)", () => {
    const o = { 'tab.next': ['Control+Tab'], 'view.fullscreen': ['Ctrl+Control+Shift+F'] }
    expect(readPreferences({ shortcutOverrides: o }).shortcutOverrides).toEqual(o)
  })

  it('drops a malformed map as a whole', () => {
    for (const bad of [[], 'x', { a: 'Ctrl+K' }, { a: [1] }, { a: ['Ctrl+'] }, { a: ['x'.repeat(50)] }]) {
      expect(readPreferences({ shortcutOverrides: bad }).shortcutOverrides, JSON.stringify(bad)).toEqual({})
    }
  })

  it('keeps an explanation text size within its limits; anything else falls back to the default', () => {
    expect(readPreferences({ explanationTextSize: 18 }).explanationTextSize).toBe(18)
    for (const explanationTextSize of [9, 23, '14', null, NaN]) {
      expect(readPreferences({ explanationTextSize }).explanationTextSize).toBe(13)
    }
  })
})
