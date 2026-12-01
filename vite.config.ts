import { cpSync } from 'node:fs'
import { svelte } from '@sveltejs/vite-plugin-svelte'
import { defineConfig, type Plugin } from 'vite'

// Copies the pdf.js runtime assets (cmaps, fonts, wasm, ICC profiles) into
// public/pdfjs so text and images render offline in dev and in builds.
function pdfjsAssets(): Plugin {
  return {
    name: 'juliepdf:pdfjs-assets',
    buildStart() {
      for (const dir of ['cmaps', 'standard_fonts', 'wasm', 'iccs']) {
        cpSync(`node_modules/pdfjs-dist/${dir}`, `public/pdfjs/${dir}`, { recursive: true })
      }
    },
  }
}

/**
 * pdf.js's legacy build, for every `import … from 'pdfjs-dist'`. The modern
 * build needs Safari 26.2 (`Map.getOrInsertComputed` when rendering; the
 * global `Iterator`, Safari 18.4, as soon as it loads), and on a Mac the app draws in the installed Safari's WebKit: on macOS
 * Ventura (Safari 18.6 at most) no PDF rendered and the window stayed empty.
 * The legacy build is the same code with polyfills that install only when a
 * feature is missing, so WebView2 on Windows keeps its native code paths.
 * Types still come from 'pdfjs-dist' (identical API). The worker is chosen in
 * `src/core/viewer/pdfEngine.ts`.
 */
export const pdfjsAlias = { find: /^pdfjs-dist$/, replacement: 'pdfjs-dist/legacy/build/pdf.mjs' }

// https://vite.dev/config/
export default defineConfig({
  plugins: [svelte(), pdfjsAssets()],
  resolve: { alias: [pdfjsAlias] },
  clearScreen: false,
  server: { port: 1420, strictPort: true },
})
