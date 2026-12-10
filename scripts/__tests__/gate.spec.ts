// @vitest-environment node
// scripts/gate.sh: the step names GATE_ONLY accepts.
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

const GATE = fileURLToPath(new URL('../gate.sh', import.meta.url))

function gate(only: string) {
  const env: NodeJS.ProcessEnv = {}
  for (const [k, v] of Object.entries(process.env))
    if (k !== 'MT_TRAILERS' && !k.startsWith('GATE_')) env[k] = v
  return spawnSync('bash', [GATE], { env: { ...env, GATE_ONLY: only }, encoding: 'utf8' })
}

describe('gate.sh GATE_ONLY', () => {
  it('an unknown step name exits 2, names the valid steps (the new ones too) and runs nothing', () => {
    const r = gate('no-such-step')
    expect(r.status).toBe(2)
    expect(r.stderr).toContain('no step matched GATE_ONLY=no-such-step')
    for (const step of ['behaviour', 'stories', 'test-zones-changed']) expect(r.stderr).toContain(step)
    expect(r.stdout).not.toContain('PASS')
  })
})
