// @vitest-environment node
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { ZONES, isZoneSensitive, runZones, zoneSensitiveFiles } from '../test-zones.mjs'

const root = fileURLToPath(new URL('../..', import.meta.url))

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
  })

  it('no files prints skipped', () => {
    const run = spawnSync(process.execPath, ['scripts/test-zones.mjs', '--files'], { cwd: root, encoding: 'utf8' })
    expect(run.status).toBe(0)
    expect(run.stdout).toContain('skipped')
  })

  const cli = (...args: string[]) =>
    spawnSync(process.execPath, ['scripts/test-zones.mjs', ...args], { cwd: root, encoding: 'utf8' })

  it('an unknown flag is ignored: it does not make --files without files run anything', () => {
    const run = cli('--bogus', '--files')
    expect(run.status).toBe(0)
    expect(run.stdout).toContain('skipped')
  })

  it('--files with only flags after it names no files and is skipped', () => {
    const run = cli('--files', '--bogus')
    expect(run.status).toBe(0)
    expect(run.stdout).toContain('skipped')
  })

  it('the zones are the four of the design, in order', () => {
    expect(ZONES).toEqual(['Asia/Tbilisi', 'America/New_York', 'Pacific/Kiritimati', 'UTC'])
  })

  it('runZones runs the file once per zone, with that zone as MT_TEST_TZ, and tells a failing zone from a passing one', async () => {
    // zonePin.spec.ts expects MT_TEST_TZ to be the zone the run is in: a name the platform does not
    // know falls back to UTC, so that zone fails and the other two pass.
    const results = await runZones(['src/test-utils/__tests__/zonePin.spec.ts'], ['Asia/Tokyo', 'Nope/Zone', 'UTC'])
    expect(results.map((r) => r.zone)).toEqual(['Asia/Tokyo', 'Nope/Zone', 'UTC'])
    expect(results.map((r) => r.code === 0)).toEqual([true, false, true])
    expect(results[0].summary).toContain('Tests 1 passed')
    expect(results[1].summary).toContain('1 failed')
  }, 60_000)

  it('the CLI exits 1 and prints a line per zone when every zone fails (a file that does not exist)', () => {
    const run = cli('--files', 'src/test-utils/__tests__/no-such-file.spec.ts')
    expect(run.status).toBe(1)
    for (const zone of ZONES) expect(run.stdout).toMatch(new RegExp(`${zone}\\s+exit 1`))
    expect(run.stdout).toContain('1 spec files')
  }, 90_000)
})
