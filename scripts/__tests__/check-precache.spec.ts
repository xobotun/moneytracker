// @vitest-environment node
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { checkPrecache } from '../check-precache.mjs'

const made: string[] = []
afterEach(() => {
  for (const dir of made.splice(0)) rmSync(dir, { recursive: true, force: true })
})

/**
 * A made-up `dist` folder: each of `files` (path → size in bytes) on disk, and an
 * `sw.js` whose precache manifest lists `listed`, in the minified shape
 * vite-plugin-pwa's generateSW writes (`{url:"…",revision:…}`).
 */
function dist(
  files: Record<string, number>,
  listed: string[] = Object.keys(files),
  options: { imports?: string[]; manifest?: object | null } = {},
): string {
  const dir = mkdtempSync(join(tmpdir(), 'precache-check-'))
  made.push(dir)
  for (const [path, size] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, path)), { recursive: true })
    writeFileSync(join(dir, path), 'x'.repeat(size))
  }
  const entries = listed
    .map(
      (url) =>
        `{url:"${url}",revision:${url.startsWith('assets/') ? 'null' : '"0123456789abcdef0123456789abcdef"'}}`,
    )
    .join(',')
  writeFileSync(
    join(dir, 'sw.js'),
    (options.imports ?? ['share-target-sw.js']).map((n) => `importScripts("${n}");`).join('') +
      'if(!self.define){self.define=()=>{}}define(["./workbox-0a1b2c3d"],function(s){"use strict";' +
      'self.addEventListener("message",s=>{s.data&&"SKIP_WAITING"===s.data.type&&self.skipWaiting()}),' +
      `s.precacheAndRoute([${entries}],{}),s.cleanupOutdatedCaches(),` +
      's.registerRoute(new s.NavigationRoute(s.createHandlerBoundToURL("index.html")))});',
  )
  if (options.manifest !== null) {
    writeFileSync(
      join(dir, 'manifest.webmanifest'),
      JSON.stringify(options.manifest ?? SHARE_MANIFEST),
    )
  }
  return dir
}

const SHARE_MANIFEST = {
  scope: '/moneytracker/',
  start_url: '/moneytracker/',
  share_target: {
    action: 'share-target',
    method: 'POST',
    enctype: 'multipart/form-data',
    params: {
      files: [{ name: 'statements', accept: ['text/csv', '.csv', 'application/pdf', '.pdf'] }],
    },
  },
}

const LIMIT = 1000

describe('checkPrecache', () => {
  it('passes when every file is under the limit and mustList is empty', () => {
    const dir = dist({
      'index.html': 120,
      'assets/index-AbC123.js': 900,
      'assets/index-AbC123.css': 1000,
    })

    expect(checkPrecache(dir, { maximumFileSizeToCacheInBytes: LIMIT, mustList: [] })).toEqual([])
  })

  it('fails on a file over the limit, naming it', () => {
    // A file no glob pattern takes: vite-plugin-pwa fails the build itself on
    // an oversized file a pattern takes, so only such a file reaches the check.
    const dir = dist({ 'index.html': 120, 'assets/scan-AbC123.png': 1001 }, ['index.html'])

    expect(checkPrecache(dir, { maximumFileSizeToCacheInBytes: LIMIT, mustList: [] })).toEqual([
      expect.stringContaining('assets/scan-AbC123.png is 1001 bytes'),
    ])
  })

  it('fails when a mustList pattern matches no manifest entry, naming the pattern', () => {
    // The worker is built, but the precache's globPatterns left `.mjs` out.
    const dir = dist(
      { 'index.html': 120, 'assets/pdfjs-AbC123.js': 900, 'assets/pdf.worker.min-XyZ789.mjs': 900 },
      ['index.html', 'assets/pdfjs-AbC123.js'],
    )

    expect(
      checkPrecache(dir, {
        maximumFileSizeToCacheInBytes: LIMIT,
        mustList: ['assets/pdfjs-*.js', '*pdf.worker*.mjs'],
      }),
    ).toEqual([expect.stringContaining('*pdf.worker*.mjs matches no entry')])
  })

  it('passes when every mustList pattern is listed', () => {
    const dir = dist({
      'index.html': 120,
      'assets/pdfjs-AbC123.js': 900,
      'assets/pdf.worker.min-XyZ789.mjs': 900,
      'assets/tz-Q1w2E3.js': 900,
    })

    expect(
      checkPrecache(dir, {
        maximumFileSizeToCacheInBytes: LIMIT,
        mustList: ['assets/pdfjs-*.js', '*pdf.worker*.mjs', 'assets/tz-*.js'],
      }),
    ).toEqual([])
  })

  it('matches a pattern against the whole entry', () => {
    const dir = dist({
      'index.html': 120,
      'assets/pdfjs-AbC123.js.map': 900,
      'legacy/assets/pdfjs-AbC123.js': 900,
    })

    expect(
      checkPrecache(dir, { maximumFileSizeToCacheInBytes: LIMIT, mustList: ['assets/pdfjs-*.js'] }),
    ).toEqual([expect.stringContaining('assets/pdfjs-*.js matches no entry')])
  })

  it('fails when sw.js holds no precache manifest', () => {
    const dir = dist({ 'index.html': 120 })
    writeFileSync(join(dir, 'sw.js'), 'self.addEventListener("fetch",()=>{});')

    expect(checkPrecache(dir, { maximumFileSizeToCacheInBytes: LIMIT, mustList: [] })).toEqual([
      expect.stringContaining('sw.js'),
    ])
  })

  it('fails when sw.js does not import the share handler, naming it', () => {
    const dir = dist({ 'index.html': 120 }, undefined, { imports: [] })

    expect(
      checkPrecache(dir, {
        maximumFileSizeToCacheInBytes: LIMIT,
        mustList: [],
        swImports: ['share-target-sw.js'],
      }),
    ).toEqual([expect.stringContaining('importScripts with share-target-sw.js')])
  })

  it('fails when the manifest has no share target, or its action is outside its scope, naming what is wrong', () => {
    const config = { maximumFileSizeToCacheInBytes: LIMIT, mustList: [], swImports: [] }
    const none = dist({ 'index.html': 120 }, undefined, { manifest: { scope: '/' } })
    const outside = dist({ 'index.html': 120 }, undefined, {
      manifest: {
        ...SHARE_MANIFEST,
        share_target: { ...SHARE_MANIFEST.share_target, action: '/share-target' },
      },
    })
    const get = dist({ 'index.html': 120 }, undefined, {
      manifest: {
        ...SHARE_MANIFEST,
        share_target: { ...SHARE_MANIFEST.share_target, method: 'GET', params: { files: [] } },
      },
    })

    expect(checkPrecache(none, config)).toEqual([expect.stringContaining('no share_target')])
    expect(checkPrecache(outside, config)).toEqual([
      expect.stringContaining("outside the manifest's scope"),
    ])
    expect(checkPrecache(get, config)).toEqual([
      expect.stringContaining('not POST'),
      expect.stringContaining("'statements'"),
      expect.stringContaining('accepts no .csv'),
      expect.stringContaining('accepts no .pdf'),
    ])
  })

  it('passes with the share target and the import', () => {
    const dir = dist({ 'index.html': 120, 'share-target-sw.js': 100 })

    expect(
      checkPrecache(dir, {
        maximumFileSizeToCacheInBytes: LIMIT,
        mustList: ['share-target-sw.js'],
        swImports: ['share-target-sw.js'],
      }),
    ).toEqual([])
  })

  it('fails when the files param is not the field the handler reads', () => {
    const dir = dist({ 'index.html': 120 }, undefined, {
      manifest: {
        ...SHARE_MANIFEST,
        share_target: {
          ...SHARE_MANIFEST.share_target,
          params: { files: [{ name: 'files', accept: ['.csv', '.pdf'] }] },
        },
      },
    })

    expect(
      checkPrecache(dir, { maximumFileSizeToCacheInBytes: LIMIT, mustList: [], swImports: [] }),
    ).toEqual([expect.stringContaining("'statements'")])
  })
})
