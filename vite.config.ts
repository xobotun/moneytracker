import { execSync } from 'node:child_process'
import { copyFileSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath, URL } from 'node:url'

import { defineConfig, type Plugin } from 'vite'
import vue from '@vitejs/plugin-vue'
import vueDevTools from 'vite-plugin-vue-devtools'
import tailwindcss from '@tailwindcss/vite'
import { VitePWA } from 'vite-plugin-pwa'

/**
 * GitHub Pages answers unknown paths with 404.html. A copy of index.html there
 * lets the SPA router handle deep links (e.g. reloading /moneytracker/settings)
 * instead of showing GitHub's "not found" page.
 */
function spaFallback404(): Plugin {
  let outDir = 'dist'
  return {
    name: 'spa-fallback-404',
    apply: 'build',
    configResolved(config) {
      outDir = resolve(config.root, config.build.outDir)
    },
    closeBundle() {
      copyFileSync(resolve(outDir, 'index.html'), resolve(outDir, '404.html'))
    },
  }
}

/**
 * The precache's size limit and `mustList` (the files that must be precached),
 * which scripts/check-precache.mjs checks the build against after every
 * `npm run build`.
 */
const precache = JSON.parse(
  readFileSync(fileURLToPath(new URL('./precache.config.json', import.meta.url)), 'utf8'),
) as { maximumFileSizeToCacheInBytes: number; mustList: string[]; swImports: string[] }

/**
 * The commit this build is made from, for Settings' "Version" line (MTKR-308):
 * the Deploy workflow's `GITHUB_SHA`, else the local `git rev-parse HEAD`, else
 * "unknown". A local build also tells whether its working tree had changes.
 */
function gitOutput(command: string): string | null {
  try {
    return execSync(command, { stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim()
  } catch {
    return null
  }
}
const inCI = Boolean(process.env.GITHUB_SHA)
const appCommit = process.env.GITHUB_SHA || gitOutput('git rev-parse HEAD') || 'unknown'
const appCommitDirty = !inCI && (gitOutput('git status --porcelain') ?? '') !== ''

// https://vite.dev/config/
export default defineConfig({
  define: {
    __APP_COMMIT__: JSON.stringify(appCommit),
    __APP_COMMIT_DIRTY__: JSON.stringify(appCommitDirty),
    __APP_BUILT_AT__: JSON.stringify(new Date().toISOString()),
  },
  base: process.env.BASE_URL || '/',
  plugins: [
    vue(),
    vueDevTools(),
    tailwindcss(),
    spaFallback404(),
    VitePWA({
      registerType: 'prompt',
      workbox: {
        // The share target's handler (public/share-target-sw.js): the generated
        // service worker imports it before its own listeners. scripts/check-precache.mjs
        // fails the build when sw.js lacks one of `swImports`.
        importScripts: precache.swImports,
        // Workbox's default plus what must be there offline: JSON for the
        // emoji picker's data (src/icons/emojiPicker.ts), WOFF2 for the
        // PrimeIcons font (every browser the app runs in reads WOFF2), MJS for
        // the pdf.js worker (src/import/pdfText.ts).
        globPatterns: ['**/*.{js,mjs,wasm,css,html,json,woff2}'],
        // vite-plugin-pwa fails the build on a file these patterns take that
        // is bigger; the postbuild check (scripts/check-precache.mjs) also
        // fails on any other built file over it, and on a `mustList` file
        // the precache lacks.
        maximumFileSizeToCacheInBytes: precache.maximumFileSizeToCacheInBytes,
      },
      manifest: {
        name: 'Moneytracker',
        short_name: 'Moneytracker',
        description: 'Personal money tracker',
        // The light green of the icon's tile (MTKR-139); background_color stays the same
        // so the splash screen matches the icon.
        theme_color: '#e8f5ea',
        background_color: '#e8f5ea',
        // Android's "Send to": a POST of the statement files, which the service
        // worker keeps for the Import page (design §12.1). Relative, so it holds
        // under the base `/moneytracker/` and resolves inside the manifest's scope.
        share_target: {
          action: 'share-target',
          method: 'POST',
          enctype: 'multipart/form-data',
          params: {
            files: [
              {
                name: 'statements',
                accept: [
                  'text/csv',
                  'text/comma-separated-values',
                  'application/csv',
                  '.csv',
                  'application/pdf',
                  '.pdf',
                ],
              },
            ],
          },
        },
        shortcuts: [
          {
            name: 'New expense',
            short_name: 'Expense',
            // Relative, so it holds under the base `/moneytracker/`.
            url: 'transactions?new=expense',
            icons: [{ src: 'pwa-192x192.png', sizes: '192x192', type: 'image/png' }],
          },
        ],
        icons: [
          {
            src: 'pwa-192x192.png',
            sizes: '192x192',
            type: 'image/png',
          },
          {
            src: 'pwa-512x512.png',
            sizes: '512x512',
            type: 'image/png',
          },
          {
            src: 'pwa-maskable-512x512.png',
            sizes: '512x512',
            type: 'image/png',
            purpose: 'maskable',
          },
        ],
      },
    }),
  ],
  resolve: {
    alias: {
      '@': fileURLToPath(new URL('./src', import.meta.url)),
    },
  },
  optimizeDeps: {
    exclude: ['wa-sqlite'],
  },
  build: {
    rollupOptions: {
      output: {
        // pdf.js in a chunk of its own (`assets/pdfjs-*.js`), loaded when a PDF
        // is read and precached like the rest, so it reads offline. A function,
        // not `{ pdfjs: ['pdfjs-dist'] }`: that form emits an empty chunk while
        // nothing imports pdf.js.
        //
        // The offline time-zone boundary lookup (src/import/zones.ts) is loaded on
        // demand too, in a chunk named `tz` for the precache check.
        manualChunks: (id) => {
          if (id.includes('/node_modules/pdfjs-dist/')) return 'pdfjs'
          if (id.includes('/node_modules/@photostructure/tz-lookup/')) return 'tz'
          return undefined
        },
      },
    },
  },
})
