import { describe, expect, it } from 'vitest'
import jsQR from 'jsqr'
import { decodeSharedSetup } from '../shareApp'
import { makeSetupCode } from '../shareQr'

// The real encoder and the real decoder, no mock: a code the app draws must be one the scanner reads.
async function scanned(setup: { repo: string; branch: string; token: string }): Promise<string> {
  const code = await makeSetupCode(setup)
  const scale = 6
  const pad = 4
  const side = (code.size + 2 * pad) * scale
  const data = new Uint8ClampedArray(side * side * 4).fill(255)
  for (let y = 0; y < code.size; y++) {
    for (let x = 0; x < code.size; x++) {
      if (!code.get(x, y)) continue
      for (let dy = 0; dy < scale; dy++) {
        for (let dx = 0; dx < scale; dx++) {
          const i = (((y + pad) * scale + dy) * side + (x + pad) * scale + dx) * 4
          data[i] = data[i + 1] = data[i + 2] = 0
        }
      }
    }
  }
  return jsQR(data, side, side)?.data ?? ''
}

describe('the setup code, drawn by lean-qr and read by jsQR', () => {
  const BASE = { repo: 'acme-co/budget-data', branch: 'main', token: 'github_pat_FAKE0123456789' }

  it('SYNC-14.2 a setup reads back through the real libraries', async () => {
    expect(decodeSharedSetup(await scanned(BASE))).toEqual({ ok: true, setup: BASE })
  })

  it('SYNC-14.2 a branch or token with Latin-1 letters, other letters or an emoji reads back unchanged', async () => {
    for (const extra of [
      { branch: 'café' },
      { branch: 'Übersicht' },
      { branch: 'geld-ü' },
      { token: 'abcé' },
      { branch: '日本', token: 'a"b\\c d:e€😀' },
    ]) {
      const setup = { ...BASE, ...extra }
      expect(decodeSharedSetup(await scanned(setup)), JSON.stringify(Object.keys(extra))).toEqual({
        ok: true,
        setup,
      })
    }
  })
})
