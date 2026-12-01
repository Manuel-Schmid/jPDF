// @ts-nocheck: pdf.js ships no types for its worker.
// The pdf.js worker as Mac builds ship it (see `pdfWorkerTarget` in
// vite.config.ts): the polyfills and the ImageDecoder stand-in first, as the
// worker runs in its own scope, then the worker with all its exports (pdf.js's
// main-thread fallback imports `WorkerMessageHandler`).
import './webkitPolyfills'
import './imageDecoderShim'
export * from 'pdfjs-dist/legacy/build/pdf.worker.mjs'
