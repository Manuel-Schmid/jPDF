import { describe, expect, it } from 'vitest'
import { buildTarget, PDF_WORKER_ASSET } from '../../../vite.config'

/**
 * Mac builds rewrite private class members: Safari 18.6 (macOS Ventura) found
 * pdf.js's private methods undefined, so no PDF opened (#264).
 */
describe('build target per platform', () => {
  it('targets Safari 14.1 on macOS, which rewrites private class members', () => {
    expect(buildTarget('darwin')).toBe('safari14.1')
  })

  it("keeps Vite's default on Windows and when Vite runs outside Tauri", () => {
    expect(buildTarget('windows')).toBeUndefined()
    expect(buildTarget(undefined)).toBeUndefined()
  })

  it('finds the pdf.js worker asset the build emits, and nothing else', () => {
    expect(PDF_WORKER_ASSET.test('assets/pdf.worker.min-B5Yc7dP4.mjs')).toBe(true)
    expect(PDF_WORKER_ASSET.test('assets/index-Caw65lPx.js')).toBe(false)
    expect(PDF_WORKER_ASSET.test('pdfjs/wasm/openjpeg.wasm')).toBe(false)
  })
})
