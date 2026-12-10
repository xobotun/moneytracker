// @vitest-environment node
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { isZoneSensitive, zoneSensitiveFiles } from '../test-zones.mjs'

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
})
