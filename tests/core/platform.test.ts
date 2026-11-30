import { describe, expect, it } from 'vitest'
import { isMacUserAgent } from '../../src/core/platform'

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
