import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

/**
 * The WebKit inside apps on macOS Ventura lacks these, and pdf.js calls them
 * (#264). Removed here, then the polyfills are loaded fresh.
 */
type Loose = Record<string, unknown>
const targets: [Loose, string][] = [
  [Promise as unknown as Loose, 'withResolvers'],
  [Response.prototype as unknown as Loose, 'bytes'],
  [Blob.prototype as unknown as Loose, 'bytes'],
  [ArrayBuffer.prototype as unknown as Loose, 'transferToFixedLength'],
  [AbortSignal as unknown as Loose, 'any'],
]
let saved: PropertyDescriptor[] = []

beforeEach(async () => {
  saved = targets.map(([o, k]) => Object.getOwnPropertyDescriptor(o, k)!)
  for (const [o, k] of targets) delete o[k]
  vi.resetModules()
  await import('../../../src/core/viewer/webkitPolyfills')
})

afterEach(() => {
  targets.forEach(([o, k], i) => {
    if (saved[i]) Object.defineProperty(o, k, saved[i])
    else delete o[k]
  })
})

describe('WebKit polyfills', () => {
  it('Promise.withResolvers resolves and rejects the promise it returns', async () => {
    const ok = (
      Promise as unknown as { withResolvers<T>(): PromiseWithResolvers<T> }
    ).withResolvers<number>()
    ok.resolve(7)
    await expect(ok.promise).resolves.toBe(7)
    const bad = (
      Promise as unknown as { withResolvers<T>(): PromiseWithResolvers<T> }
    ).withResolvers<number>()
    bad.reject(new Error('no'))
    await expect(bad.promise).rejects.toThrow('no')
  })

  it('Blob and Response bytes() give the contents as a Uint8Array', async () => {
    const blob = new Blob([new Uint8Array([1, 2, 3])]) as Blob & { bytes(): Promise<Uint8Array> }
    expect([...(await blob.bytes())]).toEqual([1, 2, 3])
    const response = new Response(new Uint8Array([4, 5])) as Response & {
      bytes(): Promise<Uint8Array>
    }
    expect([...(await response.bytes())]).toEqual([4, 5])
  })

  it('ArrayBuffer transferToFixedLength copies, shortened or zero-padded', () => {
    const buffer = new Uint8Array([1, 2, 3, 4]).buffer as ArrayBuffer & {
      transferToFixedLength(length?: number): ArrayBuffer
    }
    expect([...new Uint8Array(buffer.transferToFixedLength(2))]).toEqual([1, 2])
    expect([...new Uint8Array(buffer.transferToFixedLength(6))]).toEqual([1, 2, 3, 4, 0, 0])
    expect(buffer.transferToFixedLength().byteLength).toBe(4)
  })

  it('AbortSignal.any aborts with the first signal that aborts, or at once if one already has', () => {
    const any = (AbortSignal as unknown as { any(s: AbortSignal[]): AbortSignal }).any
    const a = new AbortController()
    const b = new AbortController()
    const combined = any([a.signal, b.signal])
    expect(combined.aborted).toBe(false)
    b.abort('second')
    expect(combined.aborted).toBe(true)
    expect(combined.reason).toBe('second')
    expect(any([AbortSignal.abort('early')]).reason).toBe('early')
  })
})
