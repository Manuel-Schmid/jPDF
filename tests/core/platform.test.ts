import { describe, expect, it } from 'vitest'
import { isMacUserAgent, isPrimaryPress, primaryModifier } from '../../src/core/platform'

describe('isMacUserAgent', () => {
  it('recognises the macOS WebKit webview', () => {
    expect(
      isMacUserAgent('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko)'),
    ).toBe(true)
  })

  it('is false for WebView2 on Windows and for test environments', () => {
    expect(
      isMacUserAgent(
        'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 Edg/131.0.0.0',
      ),
    ).toBe(false)
    expect(isMacUserAgent('Mozilla/5.0 (win32) AppleWebKit/537.36 (KHTML, like Gecko) jsdom/26.1.0')).toBe(false)
    expect(isMacUserAgent('')).toBe(false)
  })
})

describe('primaryModifier (Windows)', () => {
  it('is Ctrl, not the Windows key', () => {
    expect(primaryModifier({ ctrlKey: true, metaKey: false } as KeyboardEvent)).toBe(true)
    expect(primaryModifier({ ctrlKey: false, metaKey: true } as KeyboardEvent)).toBe(false)
  })
})

describe('isPrimaryPress', () => {
  const press = (init: { button?: number; ctrlKey?: boolean; pointerType?: string }) =>
    ({ button: 0, ctrlKey: false, ...init }) as unknown as MouseEvent

  it('on macOS, a mouse or touchpad Ctrl-click is a right-click, not a primary press', () => {
    expect(isPrimaryPress(press({}), true)).toBe(true)
    expect(isPrimaryPress(press({ ctrlKey: true, pointerType: 'mouse' }), true)).toBe(false)
    // A plain MouseEvent (no pointerType) counts as the mouse.
    expect(isPrimaryPress(press({ ctrlKey: true }), true)).toBe(false)
    expect(isPrimaryPress(press({ button: 2 }), true)).toBe(false)
  })

  it('on macOS, pen and touch presses with Ctrl stay primary', () => {
    expect(isPrimaryPress(press({ ctrlKey: true, pointerType: 'pen' }), true)).toBe(true)
    expect(isPrimaryPress(press({ ctrlKey: true, pointerType: 'touch' }), true)).toBe(true)
  })

  it('on Windows, Ctrl + left click stays a left click', () => {
    expect(isPrimaryPress(press({ ctrlKey: true, pointerType: 'mouse' }), false)).toBe(true)
    expect(isPrimaryPress(press({ button: 1 }), false)).toBe(false)
  })
})
