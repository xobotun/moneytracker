// Runs the unit tests once per time zone (docs/plans/2026-12-10-stories-build-design.md §3.7).
// The suite is pinned to Europe/Berlin (vitest.config.ts); here `MT_TEST_TZ` moves it, one zone per run.
//
//   node scripts/test-zones.mjs [--all | --changed | --files <file>…]
//
// With no files and no --all it runs the zone-sensitive spec files (`isZoneSensitive`); with no
// files at all it prints "skipped" and exits 0. `--changed` (the gate's `test-zones-changed` step)
// runs only the zone-sensitive spec files under `src/` or `scripts/` that the branch changed or
// added against its base (`scripts/lib/gitBase.mjs`: HEAD during a merge, else the merge base with
// main), read in the git working tree that holds the current directory. The last line sums up.
// Exit 1 when any zone failed, 2 on bad use.
import { spawn } from 'node:child_process'
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { changedFiles, diffBase, shortName, topLevel } from './lib/gitBase.mjs'

export const ZONES = ['Asia/Tbilisi', 'America/New_York', 'Pacific/Kiritimati', 'UTC']

// The design's pattern, §3.7.
const SENSITIVE =
  /zone|LocalMoment|localMoment|momentAt|momentFromWall|todayLocal|getTimezoneOffset|toLocale|new Date\(20\d\d, /

// Spec files whose text matches the pattern (they spawn runs and name zones) but whose outcome
// does not depend on the zone the run is in: they set the zone of each child run themselves.
// Running them under four zones would only repeat their nested runs.
export const ZONE_INDEPENDENT = ['scripts/__tests__/test-zones.spec.ts', 'src/test-utils/__tests__/zoneConfigs.spec.ts']

/**
 * Does a spec file's text look as if its outcome could depend on the zone?
 * @param {string} text
 * @returns {boolean}
 */
export function isZoneSensitive(text) {
  return SENSITIVE.test(text)
}

/**
 * @param {string} dir
 * @param {string[]} [out]
 * @returns {string[]}
 */
function specFiles(dir, out = []) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name)
    if (entry.isDirectory()) specFiles(path, out)
    else if (entry.name.endsWith('.spec.ts')) out.push(path)
  }
  return out
}

/**
 * The `*.spec.ts` files under `<root>/src` whose text is zone-sensitive, as paths relative to `root`.
 * @param {string} root
 * @returns {string[]}
 */
export function zoneSensitiveFiles(root) {
  return specFiles(join(root, 'src'))
    .filter((f) => isZoneSensitive(readFileSync(f, 'utf8')))
    .map((f) => relative(root, f))
    .filter((f) => !ZONE_INDEPENDENT.includes(f))
    .sort()
}

/**
 * The zone-sensitive spec files the working tree of `root` changed or added against its base
 * (`diffBase`): on disk, under `src/` or `scripts/`, not live or samples specs (Vitest's config
 * leaves those out, and an e2e spec is Playwright's), not `ZONE_INDEPENDENT`; sorted.
 * @param {string} root the top of a git working tree
 * @returns {string[]}
 */
export function changedZoneFiles(root) {
  return changedFiles(root, diffBase(root).base)
    .filter((f) => /^(?:src|scripts)\//.test(f) && f.endsWith('.spec.ts'))
    .filter((f) => !f.endsWith('.live.spec.ts') && !f.endsWith('.samples.spec.ts'))
    // a file on disk: not deleted, and not replaced by a folder of its name
    .filter((f) => !ZONE_INDEPENDENT.includes(f) && (statSync(join(root, f), { throwIfNoEntry: false })?.isFile() ?? false))
    .filter((f) => isZoneSensitive(readFileSync(join(root, f), 'utf8')))
}

const ANSI = new RegExp(`${String.fromCharCode(27)}\\[[0-9;]*m`, 'g')

/**
 * Vitest's own count lines ("Test Files 1 passed (1)", "Tests 3 passed (3)"), on one line.
 * @param {string} output
 * @returns {string}
 */
function summarise(output) {
  const lines = output.replace(ANSI, '').split('\n')
  /** @param {string} label */
  const pick = (label) => {
    const l = lines.find((/** @type {string} */ x) => x.trim().startsWith(label))
    return l ? l.trim().replace(/\s+/g, ' ') : ''
  }
  return [pick('Test Files'), pick('Tests')].filter(Boolean).join('; ') || 'no Vitest summary'
}

/**
 * @typedef {{ zone: string, code: number, summary: string, output: string }} ZoneRun
 * @typedef {{ passWithNoTests?: boolean, cwd?: string }} RunOptions
 * @param {string[]} files
 * @param {string} zone
 * @param {RunOptions} options
 * @returns {Promise<ZoneRun>}
 */
function runOne(files, zone, options) {
  const extra = options.passWithNoTests ? ['--passWithNoTests'] : []
  return new Promise((done) => {
    const child = spawn('npx', ['vitest', 'run', ...extra, ...files], {
      cwd: options.cwd ?? process.cwd(),
      env: { ...process.env, MT_TEST_TZ: zone },
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    let output = ''
    child.stdout.on('data', (d) => (output += d))
    child.stderr.on('data', (d) => (output += d))
    child.on('error', (e) => done({ zone, code: 1, summary: String(e), output }))
    child.on('close', (code) => done({ zone, code: code ?? 1, summary: summarise(output), output }))
  })
}

/**
 * Runs `npx vitest run <files>` once per zone, one after the other (the machine's load matters).
 * `passWithNoTests` (the `--changed` runs) adds Vitest's `--passWithNoTests`, so a set of files
 * none of which Vitest's config includes passes; a file named with `--files` that does not exist
 * still fails each zone.
 * @param {string[]} files
 * @param {string[]} [zones]
 * @param {RunOptions} [options]
 * @returns {Promise<ZoneRun[]>}
 */
export async function runZones(files, zones = ZONES, options = {}) {
  const results = []
  for (const zone of zones) results.push(await runOne(files, zone, options))
  return results
}

const KNOWN_FLAGS = ['--all', '--changed', '--files']
const USAGE = 'usage: node scripts/test-zones.mjs [--all | --changed | --files <spec file>…]'

/**
 * @param {string[]} argv
 * @returns {Promise<number>}
 */
async function main(argv) {
  const root = resolve(fileURLToPath(new URL('..', import.meta.url)))
  const unknown = argv.filter((a) => a.startsWith('--') && !KNOWN_FLAGS.includes(a))
  if (unknown.length) {
    console.error(`test-zones: unknown option ${unknown.join(' ')}`)
    console.error(USAGE)
    return 2
  }
  const all = argv.includes('--all')
  const changed = argv.includes('--changed')
  const at = argv.indexOf('--files')
  if (changed && (all || at !== -1)) {
    console.error('test-zones: --changed takes no --all and no --files')
    console.error(USAGE)
    return 2
  }
  /** @type {string[]} */
  let files
  let base = root
  if (changed) {
    try {
      base = topLevel(process.cwd())
      files = changedZoneFiles(base)
      if (files.length === 0) {
        console.log(`test-zones: skipped (no zone-sensitive spec file changed since ${shortName(base, diffBase(base).base)})`)
        return 0
      }
    } catch (e) {
      console.log(`test-zones: failed (${e instanceof Error ? e.message : String(e)})`)
      return 1
    }
  } else {
    const named = at === -1 ? null : argv.slice(at + 1).filter((a) => !a.startsWith('--'))
    files = named ?? (all ? [] : zoneSensitiveFiles(root))
  }
  if (!all && files.length === 0) {
    console.log('test-zones: skipped (no zone-sensitive spec files)')
    return 0
  }
  for (const f of files) if (!existsSync(resolve(base, f))) console.log(`test-zones: no such file: ${f}`)
  const what = all ? 'the whole suite' : `${files.length} spec files`
  console.log(`test-zones: ${what}`)
  let failed = 0
  for (const zone of ZONES) {
    const [r] = await runZones(files, [zone], changed ? { passWithNoTests: true, cwd: base } : {})
    console.log(`${zone.padEnd(20)} exit ${r.code}  ${r.summary}`)
    if (r.code !== 0) {
      failed++
      const bad = r.output
        .replace(ANSI, '')
        .split('\n')
        .filter((l) => /^\s*(FAIL|×)/.test(l))
      const lines = r.output.replace(ANSI, '').split('\n').filter((l) => l.trim())
      // Vitest failed before running a test (a missing file, a config error): show why.
      console.log((bad.length ? bad.slice(0, 40) : lines.slice(-8)).join('\n'))
    }
  }
  console.log(
    failed
      ? `test-zones: failed in ${failed} of ${ZONES.length} zones (${what})`
      : `test-zones: passed in ${ZONES.length} zones (${what})`,
  )
  return failed ? 1 : 0
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exit(await main(process.argv.slice(2)))
}
