// @vitest-environment node
import { execFileSync, spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, describe, expect, it } from 'vitest'
import {
  ZONES,
  ZONE_INDEPENDENT,
  changedZoneFiles,
  isZoneSensitive,
  runZones,
  zoneSensitiveFiles,
} from '../test-zones.mjs'

const root = fileURLToPath(new URL('../..', import.meta.url))
const SCRIPT = join(root, 'scripts', 'test-zones.mjs')

const made: string[] = []
afterEach(() => {
  for (const dir of made.splice(0)) rmSync(dir, { recursive: true, force: true })
})

/** The environment of a child process, without the gate's own variables and git's. */
function childEnv(): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {}
  for (const [k, v] of Object.entries(process.env))
    if (k !== 'MT_TRAILERS' && k !== 'MT_TEST_TZ' && !k.startsWith('GATE_') && !k.startsWith('GIT_')) env[k] = v
  return env
}

function git(dir: string, ...args: string[]): string {
  return execFileSync('git', args, { cwd: dir, env: childEnv(), encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] })
}

/** Writes each file; `null` deletes it. */
function write(dir: string, files: Record<string, string | null>): void {
  for (const [path, text] of Object.entries(files)) {
    if (text === null) rmSync(join(dir, path), { force: true })
    else {
      mkdirSync(dirname(join(dir, path)), { recursive: true })
      writeFileSync(join(dir, path), text)
    }
  }
}

/** A git repository whose `main` holds `files`, checked out on a new branch `task`. */
function repo(files: Record<string, string>): string {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'zones-changed-')))
  made.push(dir)
  git(dir, 'init', '-q', '-b', 'main')
  git(dir, 'config', 'user.name', 'Test')
  git(dir, 'config', 'user.email', 'test@example.invalid')
  git(dir, 'config', 'commit.gpgsign', 'false')
  write(dir, { '.gitignore': 'node_modules\n', ...files })
  git(dir, 'add', '-A')
  git(dir, 'commit', '-q', '-m', 'base')
  git(dir, 'switch', '-q', '-c', 'task')
  return dir
}

/** A spec file whose text names a zone (so it is zone-sensitive), passing or failing. */
const zoneSpec = (pass: boolean) =>
  `import { expect, it } from 'vitest'\n\nit('reads the zone', () => {\n  const zone = 'UTC'\n  expect(zone).toBe(${pass ? "'UTC'" : "'nowhere'"})\n})\n`
const plainSpec = `import { expect, it } from 'vitest'\n\nit('adds', () => {\n  expect(1 + 1).toBe(3)\n})\n`

const changedCli = (dir: string, ...args: string[]) =>
  spawnSync(process.execPath, [SCRIPT, '--changed', ...args], { cwd: dir, env: childEnv(), encoding: 'utf8' })

describe('test-zones', () => {
  it('isZoneSensitive matches the design\'s pattern', () => {
    for (const line of [
      'const zone = 1',
      'a LocalMoment',
      'a localMoment',
      'momentAt(x)',
      'momentFromWall(x)',
      'todayLocal()',
      'd.getTimezoneOffset()',
      'd.toLocaleString()',
      'new Date(2026, 2, 1)',
    ]) {
      expect(isZoneSensitive(line), line).toBe(true)
    }
    expect(isZoneSensitive('expect(1 + 1).toBe(2)')).toBe(false)
    expect(isZoneSensitive('new Date(5, 2)')).toBe(false)
  })

  it('zoneSensitiveFiles counts the suite\'s files', () => {
    const files = zoneSensitiveFiles(root)
    expect(files.length).toBeGreaterThan(0)
    expect(files.every((f) => f.endsWith('.spec.ts'))).toBe(true)
  }, 30_000)

  it('no files prints skipped', () => {
    const run = spawnSync(process.execPath, ['scripts/test-zones.mjs', '--files'], { cwd: root, encoding: 'utf8' })
    expect(run.status).toBe(0)
    expect(run.stdout).toContain('skipped')
  }, 30_000)

  const cli = (...args: string[]) =>
    spawnSync(process.execPath, ['scripts/test-zones.mjs', ...args], { cwd: root, encoding: 'utf8' })

  it('an unknown flag exits 2 with a usage line, alone or beside others, and runs nothing', () => {
    for (const args of [['--bogus'], ['--bogus', '--files'], ['--files', '--bogus']]) {
      const run = cli(...args)
      expect(run.status, args.join(' ')).toBe(2)
      expect(run.stderr).toContain('unknown option')
      expect(run.stderr).toContain('usage: node scripts/test-zones.mjs')
      expect(run.stdout).toBe('')
    }
  }, 30_000)

  it('the spec files that spawn their own runs are left out of the zone-sensitive set', () => {
    const files = zoneSensitiveFiles(root)
    for (const f of ZONE_INDEPENDENT) expect(files).not.toContain(f)
    expect(files).toContain('src/test-utils/__tests__/zones.spec.ts')
  }, 30_000)

  it('the zones are the four of the design, in order', () => {
    expect(ZONES).toEqual(['Asia/Tbilisi', 'America/New_York', 'Pacific/Kiritimati', 'UTC'])
  })

  it('runZones runs the file once per zone, with that zone as MT_TEST_TZ, and tells a failing zone from a passing one', async () => {
    // zonePin.spec.ts expects MT_TEST_TZ to be the zone the run is in: a name the platform does not
    // know falls back to UTC, so that zone fails and the other one passes. Two zones are enough to
    // tell the two outcomes apart; each zone is a whole Vitest run (config, workers, transform), the
    // slow part of this test, so a third one only added load.
    const results = await runZones(['src/test-utils/__tests__/zonePin.spec.ts'], ['Nope/Zone', 'UTC'])
    expect(results.map((r) => r.zone)).toEqual(['Nope/Zone', 'UTC'])
    expect(results.map((r) => r.code === 0)).toEqual([false, true])
    expect(results[0].summary).toContain('1 failed')
    expect(results[1].summary).toContain('Tests 1 passed')
  }, 180_000) // two real Vitest runs one after the other: 40 s each seen on a machine loaded by other agents

  it('the CLI exits 1 and prints a line per zone when every zone fails (a file that does not exist)', () => {
    const run = cli('--files', 'src/test-utils/__tests__/no-such-file.spec.ts')
    expect(run.status).toBe(1)
    for (const zone of ZONES) expect(run.stdout).toMatch(new RegExp(`${zone}\\s+exit 1`))
    expect(run.stdout).toContain('1 spec files')
    // The missing file is named, and the zone line carries Vitest's own words, not only "no summary".
    expect(run.stdout).toContain('no such file: src/test-utils/__tests__/no-such-file.spec.ts')
    expect(run.stdout).toMatch(/No test files found|no-such-file/)
  }, 180_000) // four real Vitest runs, one per zone: 17 s each seen on a machine loaded by other agents

  it('runZones passes a run of files the config leaves out only with passWithNoTests (the --changed runs)', async () => {
    // The live specs are excluded by vitest.config.ts: Vitest finds no test file to run.
    const files = ['src/sync/__tests__/GitHubCsvBackend.live.spec.ts']
    const [strict] = await runZones(files, ['UTC'])
    const [lenient] = await runZones(files, ['UTC'], { passWithNoTests: true })
    expect(strict.code).toBe(1)
    expect(lenient.code, lenient.output).toBe(0)
  }, 120_000) // two real Vitest runs one after the other: 20 s or more each on a loaded machine

  it('--changed runs only the zone-sensitive changed files', () => {
    // Failing files that must not run: one changed but not zone-sensitive, one zone-sensitive but
    // unchanged, one that spawns its own runs (ZONE_INDEPENDENT). The two that run pass.
    const dir = repo({
      'src/a.spec.ts': zoneSpec(true),
      'src/b.spec.ts': plainSpec,
      'src/c.spec.ts': zoneSpec(false),
      [ZONE_INDEPENDENT[0]]: zoneSpec(false),
    })
    write(dir, {
      'src/a.spec.ts': `${zoneSpec(true)}\n`,
      'src/b.spec.ts': `${plainSpec}\n`,
      [ZONE_INDEPENDENT[0]]: `${zoneSpec(false)}\n`,
      'src/d.spec.ts': zoneSpec(true),
    })
    expect(changedZoneFiles(dir)).toEqual(['src/a.spec.ts', 'src/d.spec.ts'])
    symlinkSync(join(root, 'node_modules'), join(dir, 'node_modules'))
    const run = changedCli(dir)
    expect(run.status, run.stdout + run.stderr).toBe(0)
    expect(run.stdout).toContain('test-zones: 2 spec files')
    for (const zone of ZONES) expect(run.stdout).toMatch(new RegExp(`${zone}\\s+exit 0 .*Tests 2 passed \\(2\\)`))
    expect(run.stdout.trim().split('\n').at(-1)).toBe('test-zones: passed in 4 zones (2 spec files)')
  }, 180_000) // four real Vitest runs, one per zone: 57 s in all seen on a machine loaded by other agents

  it('--changed with none prints skipped', () => {
    const dir = repo({ 'src/a.spec.ts': zoneSpec(true), 'src/b.spec.ts': plainSpec, 'src/util.ts': 'export const zone = 1\n' })
    write(dir, { 'src/b.spec.ts': `${plainSpec}\n`, 'src/util.ts': 'export const zone = 2\n' })
    const run = changedCli(dir)
    expect(run.status, run.stdout + run.stderr).toBe(0)
    expect(run.stdout.trim()).toMatch(/^test-zones: skipped \(no zone-sensitive spec file changed since [0-9a-f]{7,}\)$/)
  }, 30_000)

  it('--changed ignores e2e, live, samples and deleted spec files', () => {
    const dir = repo({ 'src/gone.spec.ts': zoneSpec(true), 'src/folder.spec.ts': zoneSpec(true) })
    write(dir, {
      'src/gone.spec.ts': null,
      // a spec file replaced by a folder of its name (as Playwright names its screenshot folders)
      'src/folder.spec.ts': null,
      'src/folder.spec.ts/shot.png': 'png',
      'e2e/x.spec.ts': zoneSpec(true),
      'src/y.live.spec.ts': zoneSpec(true),
      'src/z.samples.spec.ts': zoneSpec(true),
    })
    expect(changedZoneFiles(dir)).toEqual([])
    const run = changedCli(dir)
    expect(run.status, run.stdout + run.stderr).toBe(0)
    expect(run.stdout).toContain('test-zones: skipped')
  }, 30_000)

  it('--changed takes no files and no --all', () => {
    const dir = repo({ 'src/a.spec.ts': zoneSpec(true) })
    for (const args of [['--all'], ['--files', 'src/a.spec.ts']]) {
      const run = changedCli(dir, ...args)
      expect(run.status, args.join(' ')).toBe(2)
      expect(run.stderr).toContain('test-zones: --changed takes no --all and no --files')
      expect(run.stderr).toContain('usage: node scripts/test-zones.mjs')
      expect(run.stdout).toBe('')
    }
  }, 30_000)
})
