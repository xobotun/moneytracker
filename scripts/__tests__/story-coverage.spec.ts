// @vitest-environment node
import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { coverage, formatCoverage, main } from '../story-coverage.mjs'

const made: string[] = []
afterEach(() => {
  for (const dir of made.splice(0)) rmSync(dir, { recursive: true, force: true })
})

const README = `| Prefix | File | Area | Holds | Not here |
|---|---|---|---|---|
| THG | [things.md](things.md) | Things | stuff | nothing |
| OTH | [others.md](others.md) | Other things | more | nothing |
`

/** A story file of one story whose rules are given as [number, level, marker]. */
function story(prefix: string, rules: [number, string, string][]): string {
  const list = rules
    .map(
      ([n, level, marker]) =>
        `- **${prefix}-01.${n}** (${level})${marker ? ` ${marker}` : ''} Rule ${n}.\n  Example: e.\n  Source: s.${marker === '[known defect]' ? ' Defect: d.' : ''}\n`,
    )
    .join('')
  return `# ${prefix}\n\nPrefix: ${prefix}\nMined: 2026-12-10\nSources: made up\n\n## ${prefix}-01 Story\n\n${list}\n## Decided, not built yet\n\n## Declined or undecided\n\n## Gaps and conflicts\n\n## Boundary notes\n`
}

/** A made-up repository root: its catalogue and the spec files (path to source). */
function repo(specs: Record<string, string>): string {
  const root = mkdtempSync(join(tmpdir(), 'coverage-'))
  made.push(root)
  const files: Record<string, string> = {
    'docs/stories/README.md': README,
    'docs/stories/things.md': story('THG', [
      [1, 'calc', ''],
      [2, 'screen', ''],
      [3, 'data', '[known defect]'],
      [4, 'sync', '[retired 2026-12-01: gone]'],
      [5, 'calc', ''],
    ]),
    'docs/stories/others.md': story('OTH', [[1, 'calc', '']]),
    ...specs,
  }
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true })
    writeFileSync(join(root, path), text)
  }
  return root
}

/**
 * The command line, run in this process (a Node process per call took seconds under load): the
 * exit code and what it printed. `stderr` is what `console.error` got; the command prints none.
 */
function cli(...args: string[]): { status: number; stdout: string; stderr: string } {
  const out = vi.spyOn(console, 'log').mockImplementation(() => {})
  const err = vi.spyOn(console, 'error').mockImplementation(() => {})
  try {
    const status = main(args)
    return {
      status,
      stdout: out.mock.calls.map((c) => `${c.join(' ')}\n`).join(''),
      stderr: err.mock.calls.map((c) => `${c.join(' ')}\n`).join(''),
    }
  } finally {
    out.mockRestore()
    err.mockRestore()
  }
}

const SPECS = {
  'src/a.spec.ts': `it('THG-01.1 does a', () => {})\nit('THG-01.3 known defect test', () => {})\nit('THG-01.4 a retired one', () => {})\nit('THG-01.9 no such rule', () => {})\nit('no id here', () => {})`,
  'scripts/__tests__/b.spec.ts': `it('THG-01.1 THG-01.5 two ids', () => {})\nit('OTH-01.1 other area', () => {})`,
  'e2e/c.spec.ts': `test('THG-01.1 from e2e', () => {})`,
}

describe('story-coverage', () => {
  // The one test that starts the script as a Node process: the entry-point guard and the exit code.
  // Every other CLI test calls `main` in this process.
  it('runs as a Node process, printing the same text and exiting with the same code', () => {
    const root = repo({ ...SPECS, 'src/broken.spec.ts': `it('THG-01.1 x', () => {\n` })
    for (const args of [['--root', root, '--area', 'OTH'], ['--root', root]]) {
      const run = spawnSync(process.execPath, ['scripts/story-coverage.mjs', ...args], { encoding: 'utf8' })
      const here = cli(...args)
      expect(run.status).toBe(here.status)
      expect(run.stdout).toBe(here.stdout)
      expect(run.stderr).toBe('')
    }
  }, 30_000) // two Node starts: seconds when the machine is loaded

  it('lists named and unnamed rules per area with the test files', () => {
    const c = coverage(repo(SPECS))
    const thg = c.areas.find((a) => a.prefix === 'THG')!
    expect(thg.live).toBe(4)
    expect(thg.named.map((r) => [r.id, r.files])).toEqual([
      ['THG-01.1', ['e2e/c.spec.ts', 'scripts/__tests__/b.spec.ts', 'src/a.spec.ts']],
      ['THG-01.3', ['src/a.spec.ts']],
      ['THG-01.5', ['scripts/__tests__/b.spec.ts']],
    ])
    expect(thg.unnamed.map((r) => [r.id, r.level])).toEqual([['THG-01.2', 'screen']])
    const oth = c.areas.find((a) => a.prefix === 'OTH')!
    expect(oth.named.map((r) => r.id)).toEqual(['OTH-01.1'])
    expect(c.testsRead).toBe(8)
    expect(c.dynamic).toEqual([])
  })

  it('lists known-defect rules that have a test', () => {
    const thg = coverage(repo(SPECS)).areas.find((a) => a.prefix === 'THG')!
    expect(thg.knownDefectsTested.map((r) => r.id)).toEqual(['THG-01.3'])
  })

  it('lists unknown and retired IDs in titles', () => {
    const thg = coverage(repo(SPECS)).areas.find((a) => a.prefix === 'THG')!
    expect(thg.badIds.map((b) => [b.id, b.kind, b.tests])).toEqual([
      ['THG-01.4', 'retired', [{ file: 'src/a.spec.ts', line: 3 }]],
      ['THG-01.9', 'unknown', [{ file: 'src/a.spec.ts', line: 4 }]],
    ])
  })

  it('--area limits the output', () => {
    const root = repo(SPECS)
    expect(coverage(root, { area: 'OTH' }).areas.map((a) => a.prefix)).toEqual(['OTH'])
    const run = cli('--root', root, '--area', 'OTH')
    expect(run.status).toBe(0)
    expect(run.stdout).toContain('OTH Other things')
    expect(run.stdout).not.toContain('THG Things')
    expect(run.stdout).toContain('read 8 tests in 3 spec files; 0 dynamic titles; 0 parse errors')
  })

  it('--json gives the same lists', () => {
    const root = repo(SPECS)
    const run = cli('--root', root, '--json')
    expect(run.status).toBe(0)
    expect(JSON.parse(run.stdout)).toEqual(coverage(root))
    const text = cli('--root', root)
    expect(text.stdout.trim()).toBe(formatCoverage(coverage(root)))
  })

  it('exits 1 naming a file that does not parse', () => {
    const root = repo({ ...SPECS, 'src/broken.spec.ts': `it('THG-01.1 x', () => {\n` })
    const run = cli('--root', root)
    expect(run.status).toBe(1)
    expect(run.stdout).toMatch(/parse error: src\/broken\.spec\.ts:\d+: /)
    expect(run.stderr).toBe('')
  })

  it("reads past Playwright's screenshot folders, which are named like their spec file", () => {
    const root = repo({ ...SPECS, 'e2e/__screenshots__/darwin/phone/c.spec.ts/accounts.png': 'png' })
    const run = cli('--root', root)
    expect(run.stderr).toBe('')
    expect(run.status).toBe(0)
    expect(run.stdout).toContain('read 8 tests in 3 spec files; 0 dynamic titles; 0 parse errors')
  })

  it('counts dynamic titles', () => {
    const c = coverage(repo({ 'src/d.spec.ts': `const n = 'x'\nit(n, () => {})` }))
    expect(c.dynamic).toEqual([{ file: 'src/d.spec.ts', line: 2 }])
  })

  it('--root reads another repository root than its own', () => {
    const root = repo(SPECS)
    const run = cli('--root', root, '--area', 'THG')
    expect(run.status).toBe(0)
    expect(run.stdout).toContain('THG Things (things.md): 4 live rules, 3 named by a test, 1 by none')
    expect(run.stdout).toContain('read 8 tests in 3 spec files')
  })

  it('exits 1 for an unknown --area or argument, without a stack trace', () => {
    const root = repo(SPECS)
    const area = cli('--root', root, '--area', 'NOPE')
    expect(area.status).toBe(1)
    expect(area.stdout).toContain('NOPE is no prefix')
    expect(area.stderr).toBe('')
    const arg = cli('--root', root, '--bogus')
    expect(arg.status).toBe(1)
    expect(arg.stdout).toContain('unknown argument --bogus')
    expect(arg.stderr).toBe('')
  })

  it('names every file that does not parse and still exits 1 with --json and --area', () => {
    const root = repo({
      ...SPECS,
      'src/broken1.spec.ts': `it('THG-01.1 x', () => {\n`,
      'e2e/broken2.spec.ts': `describe('y', () => {\n`,
    })
    const text = cli('--root', root)
    expect(text.status).toBe(1)
    expect(text.stdout).toMatch(/parse error: src\/broken1\.spec\.ts:\d+: /)
    expect(text.stdout).toMatch(/parse error: e2e\/broken2\.spec\.ts:\d+: /)
    expect(text.stdout).toContain('2 parse errors')
    expect(text.stderr).toBe('')
    const json = cli('--root', root, '--json', '--area', 'OTH')
    expect(json.status).toBe(1)
    expect(JSON.parse(json.stdout).parseErrors).toHaveLength(2)
    expect(json.stderr).toBe('')
  })

  it('reads a skipped test and a todo as naming their rule, and ignores node_modules specs', () => {
    const c = coverage(
      repo({
        'src/s.spec.ts': `it.skip('THG-01.1 skipped', () => {})\nit.todo('THG-01.2 todo')`,
        'src/node_modules/x/n.spec.ts': `it('THG-01.5 hidden', () => {})`,
      }),
    )
    const thg = c.areas.find((a) => a.prefix === 'THG')!
    expect(thg.named.map((r) => r.id)).toEqual(['THG-01.1', 'THG-01.2'])
    expect(c.specFiles).toBe(1)
  })

  // R1a (seam review R1): only tests count; Playwright's describes, steps, hooks and in-body
  // annotations are none, nor is a local function named test.
  it("counts no test.describe, test.step or hook title, no in-body test.fail() and no local function named test", () => {
    const c = coverage(
      repo({
        'e2e/p.spec.ts': `import { expect, test } from './helpers'

test.describe('THG-01.2 a group', () => {
  test.beforeEach('THG-01.5 a hook', async () => {})
  test('THG-01.1 a test', async ({ page }) => {
    test.fail()
    await test.step('THG-01.3 a step', async () => {
      await expect(page).toHaveTitle(/Money/)
    })
  })
})
`,
        'src/l.spec.ts': `function test(name: string, run: () => void) {\n  run()\n}\ntest('OTH-01.1 a helper call', () => {})\n`,
      }),
    )
    expect(c.areas.flatMap((a) => a.named.map((r) => r.id))).toEqual(['THG-01.1'])
    expect(c.testsRead).toBe(1)
    expect(c.dynamic).toEqual([])
  })
})
