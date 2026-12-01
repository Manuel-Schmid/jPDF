import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

/**
 * The ImageDecoder stand-in in the Mac pdf.js worker: pdf.js decodes JPEGs
 * with the browser when `ImageDecoder` exists, else with its own, slower
 * decoder (#264). jsdom has neither `ImageDecoder` nor `createImageBitmap`,
 * so the latter is stubbed.
 */
interface Shim {
  isTypeSupported(type: string): Promise<boolean>
  new (init: { data: BufferSource; type: string; desiredWidth?: number; desiredHeight?: number }): {
    decode(): Promise<{ image: unknown; complete: boolean }>
    close(): void
  }
}
const g = globalThis as { ImageDecoder?: unknown; createImageBitmap?: unknown }
const bitmap = { width: 2, height: 3 }
let created: Blob[] = []

async function load(): Promise<Shim | undefined> {
  vi.resetModules()
  await import('../../../src/core/viewer/imageDecoderShim')
  return g.ImageDecoder as Shim | undefined
}

beforeEach(() => {
  created = []
  delete g.ImageDecoder
  g.createImageBitmap = vi.fn(async (blob: Blob) => {
    created.push(blob)
    return bitmap
  })
})

afterEach(() => {
  delete g.ImageDecoder
  delete g.createImageBitmap
})

describe('ImageDecoder stand-in', () => {
  it('decodes a whole JPEG with createImageBitmap', async () => {
    const Decoder = (await load())!
    const decoder = new Decoder({ data: new Uint8Array([0xff, 0xd8, 0xff]), type: 'image/jpeg' })
    await expect(decoder.decode()).resolves.toEqual({ image: bitmap, complete: true })
    expect(created[0].type).toBe('image/jpeg')
    expect(created[0].size).toBe(3)
    decoder.close()
  })

  it('supports JPEG only, so pdf.js decodes other types itself', async () => {
    const Decoder = (await load())!
    await expect(Decoder.isTypeSupported('image/jpeg')).resolves.toBe(true)
    await expect(Decoder.isTypeSupported('image/bmp')).resolves.toBe(false)
    expect(() => new Decoder({ data: new Uint8Array(), type: 'image/bmp' })).toThrow()
  })

  it('refuses scaled decodes, which pdf.js then does itself', async () => {
    const Decoder = (await load())!
    expect(
      () =>
        new Decoder({
          data: new Uint8Array(),
          type: 'image/jpeg',
          desiredWidth: 100,
          desiredHeight: 100,
        }),
    ).toThrow()
  })

  it('leaves a real ImageDecoder alone, and installs nothing without createImageBitmap', async () => {
    const real = class {}
    g.ImageDecoder = real
    expect(await load()).toBe(real)
    delete g.ImageDecoder
    delete g.createImageBitmap
    expect(await load()).toBeUndefined()
  })
})
