/**
 * Features pdf.js uses that the WebKit inside apps on macOS Ventura lacks,
 * whatever Safari version is installed: apps keep the system WebKit (older
 * than Safari 17.4), while Safari updates can bring Safari its own (#264).
 * pdf.js's legacy build polyfills many features, but not these. Each is
 * installed only when missing, so WebView2 on Windows keeps the native ones.
 *
 * Imported first by `main.ts`, and on Macs bundled into the pdf.js worker
 * too (`pdfWorkerEntry.js`, see `pdfWorkerTarget` in vite.config.ts): it
 * runs in its own scope. So no imports and no DOM: it must run in a worker.
 */

type Loose = Record<string, unknown>

// Safari 17.4.
if (typeof (Promise as unknown as Loose).withResolvers !== 'function') {
  ;(Promise as unknown as Loose).withResolvers = function withResolvers<T>(
    this: PromiseConstructor,
  ) {
    let resolve!: (value: T | PromiseLike<T>) => void
    let reject!: (reason?: unknown) => void
    const promise = new this<T>((res, rej) => {
      resolve = res
      reject = rej
    })
    return { promise, resolve, reject }
  }
}

// Safari 18: pdf.js fetches CMaps, standard fonts and wasm with `response.bytes()`.
for (const type of [globalThis.Response, globalThis.Blob]) {
  if (type && typeof (type.prototype as unknown as Loose).bytes !== 'function') {
    ;(type.prototype as unknown as Loose).bytes = async function bytes(this: Response | Blob) {
      return new Uint8Array(await this.arrayBuffer())
    }
  }
}

// Safari 17.4. A copy: the original isn't detached, which pdf.js doesn't rely on.
if (typeof (ArrayBuffer.prototype as unknown as Loose).transferToFixedLength !== 'function') {
  ;(ArrayBuffer.prototype as unknown as Loose).transferToFixedLength =
    function transferToFixedLength(this: ArrayBuffer, length = this.byteLength) {
      const copy = new ArrayBuffer(length)
      new Uint8Array(copy).set(new Uint8Array(this, 0, Math.min(length, this.byteLength)))
      return copy
    }
}

// Safari 17.4.
if (
  typeof AbortSignal !== 'undefined' &&
  typeof (AbortSignal as unknown as Loose).any !== 'function'
) {
  ;(AbortSignal as unknown as Loose).any = function any(signals: Iterable<AbortSignal>) {
    const controller = new AbortController()
    for (const signal of signals) {
      if (signal.aborted) {
        controller.abort(signal.reason)
        break
      }
      signal.addEventListener('abort', () => controller.abort(signal.reason), {
        once: true,
        signal: controller.signal,
      })
    }
    return controller.signal
  }
}

export {}
