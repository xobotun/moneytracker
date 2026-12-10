// @vitest-environment node
import { spawnSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { afterAll, describe, expect, it } from 'vitest'

const root = fileURLToPath(new URL('../../..', import.meta.url))
const dir = mkdtempSync(join(tmpdir(), 'mt-zone-configs-'))
const script = join(dir, 'load.mjs')
// Loads a Vitest config file the way Vitest does (running its top-level code) and prints the TZ it left.
writeFileSync(
  script,
  `import { loadConfigFromFile } from ${JSON.stringify(pathToFileURL(join(root, 'node_modules/vite/dist/node/index.js')).href)}
await loadConfigFromFile({ command: 'serve', mode: 'test' }, process.argv[2])
console.log('TZ=' + process.env.TZ)
`,
)
afterAll(() => rmSync(dir, { recursive: true, force: true }))

/** The TZ a config leaves in a process whose runner set `runnerTz` and whose MT_TEST_TZ is `mtTestTz`. */
function zoneAfterLoading(config: string, mtTestTz: string | undefined, runnerTz: string): string {
  const env: Record<string, string | undefined> = { ...process.env, TZ: runnerTz, MT_TEST_TZ: mtTestTz }
  if (mtTestTz === undefined) delete env.MT_TEST_TZ
  const run = spawnSync(process.execPath, [script, join(root, config)], { cwd: root, env, encoding: 'utf8' })
  expect(run.status, run.stderr).toBe(0)
  return /TZ=(.*)/.exec(run.stdout)?.[1] ?? ''
}

// Each test starts a child node process; a loaded gate machine needs more than Vitest's 5 s.
describe('the three Vitest configs pin the zone', { timeout: 30_000 }, () => {
  for (const config of ['vitest.config.ts', 'vitest.live.config.ts', 'vitest.samples.config.ts']) {
    it(`${config} follows MT_TEST_TZ`, () => {
      expect(zoneAfterLoading(config, 'Asia/Tokyo', 'UTC')).toBe('Asia/Tokyo')
    })

    it(`${config} runs in Berlin when MT_TEST_TZ is unset, even if the runner sets TZ`, () => {
      expect(zoneAfterLoading(config, undefined, 'UTC')).toBe('Europe/Berlin')
    })
  }
})
