import { cpSync } from 'node:fs'
import { svelte } from '@sveltejs/vite-plugin-svelte'
import { build, defineConfig, type Plugin } from 'vite'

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
 * global `Iterator`, Safari 18.4, as soon as it loads), and on a Mac the app
 * draws in the system WebKit: on macOS Ventura (older than Safari 17.4, even
 * with Safari 18.6 installed) the window stayed empty. The legacy build is the
 * same code with polyfills that install only when a feature is missing, so
 * WebView2 on Windows keeps its native code paths. Types still come from
 * 'pdfjs-dist' (identical API). The worker is chosen in
 * `src/core/viewer/pdfEngine.ts`.
 */
export const pdfjsAlias = { find: /^pdfjs-dist$/, replacement: 'pdfjs-dist/legacy/build/pdf.mjs' }

/**
 * The build target for the platform Tauri builds for (`TAURI_ENV_PLATFORM`,
 * set for `beforeBuildCommand`); undefined keeps Vite's default.
 *
 * macOS: Safari 14.1, so private class members (`#field`, `#method()`) are
 * rewritten into plain functions. In the system WebKit on macOS Ventura
 * (older than Safari 17.4) pdf.js's `PDFWorker` constructor found its private method
 * `#initialize` undefined, so no PDF opened (#264). Costs some speed in
 * pdf.js's private field access, on Macs only. Windows (WebView2) keeps
 * native private members.
 */
export function buildTarget(platform: string | undefined): string | undefined {
  return platform === 'darwin' ? 'safari14.1' : undefined
}

/** The pdf.js worker as `?url` emits it (see pdfEngine.ts). */
export const PDF_WORKER_ASSET = /(^|\/)pdf\.worker\.min-[\w-]+\.mjs$/

/**
 * Applies the build target to the pdf.js worker too. It is shipped as a file
 * (`?url`), which Vite copies without transforming; bundling it as a worker
 * instead would drop its exports, which pdf.js's main-thread fallback
 * imports. So the asset is replaced by a library build of the same worker
 * with the WebKit polyfills in front (`src/core/viewer/pdfWorkerEntry.js`):
 * exports kept, the transform's helpers bundled in. Only when there is a
 * target, so Windows ships pdf.js's file as it is.
 */
function pdfWorkerTarget(target: string | undefined): Plugin {
  return {
    name: 'juliepdf:pdf-worker-target',
    apply: 'build',
    async generateBundle(_options, bundle) {
      if (!target) return
      const workers = Object.values(bundle).filter(
        (f) => f.type === 'asset' && PDF_WORKER_ASSET.test(f.fileName),
      )
      if (workers.length === 0)
        this.error('pdf.js worker asset not found: the build target would not reach it')
      const result = await build({
        configFile: false,
        logLevel: 'warn',
        build: {
          write: false,
          target,
          lib: {
            entry: 'src/core/viewer/pdfWorkerEntry.js',
            formats: ['es'],
            fileName: 'pdf.worker',
          },
          rolldownOptions: { output: { minify: true } },
        },
      })
      const output = (Array.isArray(result) ? result[0] : result) as {
        output: { type: string; code?: string }[]
      }
      const chunks = output.output.filter((o) => o.type === 'chunk')
      if (chunks.length !== 1)
        this.error(`pdf.js worker build gave ${chunks.length} chunks, expected 1`)
      for (const file of workers) if (file.type === 'asset') file.source = chunks[0].code!
    },
  }
}

const target = buildTarget(process.env.TAURI_ENV_PLATFORM)

// https://vite.dev/config/
export default defineConfig({
  plugins: [svelte(), pdfjsAssets(), pdfWorkerTarget(target)],
  resolve: { alias: [pdfjsAlias] },
  ...(target && { build: { target } }),
  clearScreen: false,
  server: { port: 1420, strictPort: true },
})
