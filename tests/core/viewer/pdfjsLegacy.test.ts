import { existsSync, readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { pdfjsAlias } from '../../../vite.config'

/**
 * The app ships pdf.js's legacy build: the modern one needs Safari 26.2, and
 * on macOS Ventura (Safari 18.6 at most) the window stayed empty (#260).
 */
describe('pdf.js legacy build', () => {
  it('aliases the bare pdfjs-dist import, and only that one, to an existing legacy build', () => {
    expect(pdfjsAlias.find.test('pdfjs-dist')).toBe(true)
    // Type-only subpath imports keep resolving into the package as they are.
    expect(pdfjsAlias.find.test('pdfjs-dist/types/src/display/api')).toBe(false)
    expect(existsSync(`node_modules/${pdfjsAlias.replacement}`)).toBe(true)
  })

  it('starts the legacy worker', () => {
    const engine = readFileSync('src/core/viewer/pdfEngine.ts', 'utf8')
    const worker = /import workerUrl from '([^']+)'/.exec(engine)?.[1]
    expect(worker).toBe('pdfjs-dist/legacy/build/pdf.worker.min.mjs?url')
    expect(existsSync(`node_modules/${worker!.replace('?url', '')}`)).toBe(true)
  })

  it('adds the features older WebKit lacks', async () => {
    await import('pdfjs-dist/legacy/build/pdf.mjs')
    expect(typeof Map.prototype.getOrInsertComputed).toBe('function')
    expect(typeof Iterator).toBe('function')
    expect(new Map<string, number[]>().getOrInsertComputed('a', () => [1])).toEqual([1])
  })
})
