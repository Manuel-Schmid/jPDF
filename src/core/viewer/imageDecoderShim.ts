/**
 * A stand-in for WebCodecs' `ImageDecoder`, for the pdf.js worker on Macs.
 * pdf.js decodes JPEGs (most scans) with the browser's decoder when
 * `ImageDecoder` exists, and with its own, much slower JavaScript decoder
 * when it doesn't. WebView2 has it; the WebKit in apps on macOS doesn't. This
 * covers the one use pdf.js makes of it (`JpegStream.getTransferableImage`):
 * decode a whole JPEG into a drawable, transferable image. `createImageBitmap`
 * gives an `ImageBitmap`, which pdf.js already draws and transfers.
 *
 * Anything it can't do throws, and pdf.js then falls back to its own decoder:
 * other types (`isTypeSupported` says no) and scaled decodes.
 */

interface DecoderInit {
  data: BufferSource
  type: string
  desiredWidth?: number
  desiredHeight?: number
}

if (
  typeof (globalThis as { ImageDecoder?: unknown }).ImageDecoder === 'undefined' &&
  typeof createImageBitmap === 'function'
) {
  class ImageDecoderShim {
    static isTypeSupported(type: string): Promise<boolean> {
      return Promise.resolve(type === 'image/jpeg')
    }

    private readonly init: DecoderInit

    constructor(init: DecoderInit) {
      if (init.type !== 'image/jpeg')
        throw new Error(`ImageDecoder stand-in: ${init.type} not supported`)
      if (init.desiredWidth || init.desiredHeight)
        throw new Error('ImageDecoder stand-in: no scaled decodes')
      this.init = init
    }

    async decode(): Promise<{ image: ImageBitmap; complete: boolean }> {
      const blob = new Blob([this.init.data], { type: this.init.type })
      return { image: await createImageBitmap(blob), complete: true }
    }

    close(): void {}
  }
  ;(globalThis as { ImageDecoder?: unknown }).ImageDecoder = ImageDecoderShim
}

export {}
