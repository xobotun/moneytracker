// The precache check (import design §12), run after every `npm run build`
// (`postbuild`). A built file the service worker's precache leaves out loads
// only online. vite-plugin-pwa already fails the build on a file its
// `globPatterns` take that is over `maximumFileSizeToCacheInBytes`; a file no
// pattern takes is left out silently, whatever its size. This check adds:
// - any built file over the limit fails, named (in a real build only a file no
//   pattern takes gets this far, so the message says what to do with one);
// - a `mustList` pattern that matches no entry of the built `sw.js`'s precache
//   manifest fails, named. A pattern is matched against the whole entry (a URL
//   relative to the app, such as `assets/pdfjs-AbC123.js`); its `*` stands for
//   any characters, slashes included.
// - `sw.js` must call `importScripts` with each name of `swImports` (the share target's handler,
//   public/share-target-sw.js), and `manifest.webmanifest` must hold a `share_target` that takes a
//   multipart POST of `.csv` and `.pdf` files at an action inside the manifest's scope (design §12.1).
// The values live in precache.config.json, which vite.config.ts reads too.

import { existsSync, readdirSync, readFileSync, realpathSync, statSync } from 'node:fs'
import { join, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

/**
 * @typedef {{ maximumFileSizeToCacheInBytes: number, mustList: string[], swImports?: string[] }} PrecacheConfig
 */

/**
 * The URLs of the precache manifest in a generateSW `sw.js`: the array passed to
 * `precacheAndRoute`, in its minified (`url:"…"`) or JSON (`"url":"…"`) shape.
 * @param {string} source
 * @returns {string[]}
 */
function manifestUrls(source) {
  const list = /precacheAndRoute\(\s*\[([\s\S]*?)\]\s*[,)]/.exec(source)
  if (!list?.[1]) return []
  return [...list[1].matchAll(/["']?url["']?\s*:\s*(["'])(.*?)\1/g)].map((m) => m[2] ?? '')
}

/**
 * Every file under `dir`, as a path relative to it with `/` separators.
 * @param {string} dir
 * @returns {string[]}
 */
function filesUnder(dir) {
  return readdirSync(dir, { recursive: true, encoding: 'utf8' })
    .filter((path) => statSync(join(dir, path)).isFile())
    .map((path) => path.split(sep).join('/'))
}

/**
 * @param {string} pattern
 * @returns {RegExp}
 */
function patternToRegExp(pattern) {
  const parts = pattern.split('*').map((part) => part.replace(/[.+?^${}()|[\]\\]/g, '\\$&'))
  return new RegExp(`^${parts.join('.*')}$`)
}

/**
 * The problems of the manifest's `share_target`; none means it is as the Import page needs.
 * @param {string} distDir
 * @returns {string[]}
 */
function checkShareTarget(distDir) {
  const path = join(distDir, 'manifest.webmanifest')
  if (!existsSync(path)) return [`${path} is missing, so the app has no share target`]
  /** @type {any} */
  let manifest
  try {
    manifest = JSON.parse(readFileSync(path, 'utf8'))
  } catch {
    return [`manifest.webmanifest in ${distDir} is not valid JSON`]
  }
  const target = manifest.share_target
  if (!target) {
    return ['manifest.webmanifest has no share_target (VitePWA manifest in vite.config.ts)']
  }
  const problems = []
  if (String(target.method).toUpperCase() !== 'POST') {
    problems.push(`share_target.method is ${target.method}, not POST`)
  }
  if (target.enctype !== 'multipart/form-data') {
    problems.push(`share_target.enctype is ${target.enctype}, not multipart/form-data`)
  }
  // The manifest sits at the root of its scope (vite-plugin-pwa writes both under Vite's base).
  const scope = new URL(manifest.scope ?? '/', 'https://app.invalid/')
  const action = new URL(String(target.action ?? ''), new URL('manifest.webmanifest', scope))
  if (!action.href.startsWith(scope.href)) {
    problems.push(
      `share_target.action ${target.action} resolves to ${action.pathname}, outside the manifest's scope ${scope.pathname}`,
    )
  }
  /** @type {{ name?: string, accept?: string | string[] }[]} */
  const params = Array.isArray(target.params?.files) ? target.params.files : []
  const accepted = params.flatMap((p) => (Array.isArray(p.accept) ? p.accept : [p.accept ?? '']))
  if (!params.some((p) => p.name === 'statements')) {
    problems.push(
      "share_target.params.files has no field named 'statements', the one public/share-target-sw.js reads",
    )
  }
  for (const ext of ['.csv', '.pdf']) {
    if (!accepted.includes(ext)) {
      problems.push(`share_target.params.files accepts no ${ext} files`)
    }
  }
  return problems
}

/**
 * The problems of a built `dist` folder against the precache config; none means
 * it passes.
 * @param {string} distDir
 * @param {PrecacheConfig} config
 * @returns {string[]}
 */
export function checkPrecache(distDir, config) {
  const limit = config.maximumFileSizeToCacheInBytes
  const problems = []
  for (const path of filesUnder(distDir)) {
    const size = statSync(join(distDir, path)).size
    if (size > limit) {
      problems.push(
        `${path} is ${size} bytes, over the precache limit of ${limit} ` +
          '(maximumFileSizeToCacheInBytes in precache.config.json), and no globPatterns ' +
          'entry in vite.config.ts takes it, so it would not load offline. If it must work ' +
          'offline, add its type to globPatterns (and it to mustList) and raise the limit in ' +
          'precache.config.json, with the reason; otherwise keep it out of dist.',
      )
    }
  }

  const sw = join(distDir, 'sw.js')
  const swSource = existsSync(sw) ? readFileSync(sw, 'utf8') : ''
  for (const name of config.swImports ?? []) {
    const call = /importScripts\(([^)]*)\)/g
    const imported = [...swSource.matchAll(call)].some((m) => {
      const args = m[1] ?? ''
      return args.includes(`"${name}"`) || args.includes(`'${name}'`)
    })
    if (!imported) {
      problems.push(
        `sw.js does not call importScripts with ${name} (workbox.importScripts in vite.config.ts)`,
      )
    }
  }
  problems.push(...checkShareTarget(distDir))

  const urls = manifestUrls(swSource)
  if (urls.length === 0) {
    problems.push(
      `sw.js in ${distDir} holds no precache manifest (no precacheAndRoute([{ url: … }]) found)`,
    )
    return problems
  }
  for (const pattern of config.mustList) {
    const re = patternToRegExp(pattern)
    if (!urls.some((url) => re.test(url))) {
      problems.push(
        `mustList pattern ${pattern} matches no entry of the precache manifest in sw.js`,
      )
    }
  }
  return problems
}

/**
 * Whether Node runs this file itself (`node scripts/check-precache.mjs`), not an
 * importer. Compared as real paths: Node resolves a symlinked script's module
 * URL, but keeps argv[1] as typed.
 */
function invokedDirectly() {
  try {
    const script = process.argv[1]
    return (
      script !== undefined && realpathSync(script) === realpathSync(fileURLToPath(import.meta.url))
    )
  } catch {
    return false
  }
}

if (invokedDirectly()) {
  const root = fileURLToPath(new URL('..', import.meta.url))
  /** @type {PrecacheConfig} */
  const config = JSON.parse(readFileSync(join(root, 'precache.config.json'), 'utf8'))
  const problems = checkPrecache(join(root, 'dist'), config)
  if (problems.length > 0) {
    console.error(`Precache check failed:\n${problems.map((p) => `- ${p}`).join('\n')}`)
    process.exit(1)
  }
  console.log(
    `Precache check passed: every built file is within ${config.maximumFileSizeToCacheInBytes} bytes` +
      (config.mustList.length > 0 ? `, and ${config.mustList.join(', ')} are precached.` : '.'),
  )
}
