// @vitest-environment node
// scripts/gate.sh: the step names GATE_ONLY accepts, and the summary's status of a step.
import { spawnSync } from 'node:child_process'
import { copyFileSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, describe, expect, it } from 'vitest'

const GATE = fileURLToPath(new URL('../gate.sh', import.meta.url))

const made: string[] = []
afterEach(() => {
  for (const dir of made.splice(0)) rmSync(dir, { recursive: true, force: true })
})

function gate(only: string, script = GATE) {
  const env: NodeJS.ProcessEnv = {}
  for (const [k, v] of Object.entries(process.env))
    if (k !== 'MT_TRAILERS' && !k.startsWith('GATE_')) env[k] = v
  return spawnSync('bash', [script], { env: { ...env, GATE_ONLY: only }, encoding: 'utf8' })
}

describe('gate.sh GATE_ONLY', () => {
  it('an unknown step name exits 2, names the valid steps (the new ones too) and runs nothing', () => {
    const r = gate('no-such-step')
    expect(r.status).toBe(2)
    expect(r.stderr).toContain('no step matched GATE_ONLY=no-such-step')
    for (const step of ['behaviour', 'stories', 'test-zones-changed']) expect(r.stderr).toContain(step)
    // Nothing ran: no "gate: <step> ..." line and no summary.
    expect(r.stdout).toBe('')
  })

  it('a step whose script reports itself skipped shows "skipped" in the summary, not "ok"', () => {
    // A copy of gate.sh beside stand-in scripts: one says it skipped, one that it passed.
    const root = realpathSync(mkdtempSync(join(tmpdir(), 'gate-')))
    made.push(root)
    mkdirSync(join(root, 'scripts'))
    copyFileSync(GATE, join(root, 'scripts', 'gate.sh'))
    writeFileSync(join(root, 'scripts', 'check-behaviour-change.mjs'), "console.log('behaviour: skipped (no changes since abc1234)')\n")
    writeFileSync(join(root, 'scripts', 'test-zones.mjs'), "console.log('test-zones: passed in 4 zones (1 spec files)')\n")
    const r = gate('behaviour,test-zones-changed', join(root, 'scripts', 'gate.sh'))
    expect(r.status).toBe(0)
    expect(r.stdout).toMatch(/^ +behaviour +skipped +\d+s +exit 0 +behaviour: skipped \(no changes since abc1234\)$/m)
    expect(r.stdout).toMatch(/^ +test-zones-changed +ok +\d+s +exit 0 +test-zones: passed in 4 zones/m)
    expect(r.stdout).toContain('gate: passed')
    // The hyphenated step: its script's own line starts with "test-zones:".
    writeFileSync(join(root, 'scripts', 'test-zones.mjs'), "console.log('test-zones: skipped (no zone-sensitive spec file changed since abc1234)')\n")
    const again = gate('test-zones-changed', join(root, 'scripts', 'gate.sh'))
    expect(again.status).toBe(0)
    expect(again.stdout).toMatch(/^ +test-zones-changed +skipped +\d+s +exit 0 +test-zones: skipped \(/m)
  }, 60_000) // three gate.sh runs, each a bash with Node steps: 13 s seen on a machine loaded by other agents
})
