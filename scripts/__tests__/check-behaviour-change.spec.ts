// @vitest-environment node
// The behaviour-change check (docs/plans/2026-12-10-stories-build-design.md §3.4), one test per row
// of its decision table (§4.1 rows 1–18, the plan's rows 19–27), each over a temporary git
// repository with `main` and a branch `task`, the spec files written as text.
import { execFileSync, spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, describe, expect, it } from 'vitest'
import { checkBehaviourChange, formatResult } from '../check-behaviour-change.mjs'
import { branchMessages, changedFiles, diffBase } from '../lib/gitBase.mjs'

const SCRIPTS = fileURLToPath(new URL('..', import.meta.url))
const CHECK = join(SCRIPTS, 'check-behaviour-change.mjs')
const MERGE_TASK = join(SCRIPTS, 'merge-task.sh')

const made: string[] = []
afterEach(() => {
  for (const dir of made.splice(0)) rmSync(dir, { recursive: true, force: true })
})

/**
 * The environment of a child process: without the gate's own variables (the real gate exports
 * `MT_TRAILERS` into Vitest) and without git's, plus `extra`.
 */
function childEnv(extra: Record<string, string> = {}): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {}
  for (const [k, v] of Object.entries(process.env))
    if (k !== 'MT_TRAILERS' && !k.startsWith('GATE_') && !k.startsWith('GIT_')) env[k] = v
  return { ...env, ...extra }
}

function git(root: string, ...args: string[]): string {
  return execFileSync('git', args, { cwd: root, env: childEnv(), encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] })
}

/** Writes each file; `null` deletes it. */
function write(root: string, files: Record<string, string | null>): void {
  for (const [path, text] of Object.entries(files)) {
    const at = join(root, path)
    if (text === null) rmSync(at, { force: true })
    else {
      mkdirSync(dirname(at), { recursive: true })
      writeFileSync(at, text)
    }
  }
}

function commitAll(root: string, message: string): void {
  git(root, 'add', '-A')
  git(root, 'commit', '-q', '-m', message)
}

const README = `| Prefix | File | Area | Holds | Not here |
|---|---|---|---|---|
| THG | [things.md](things.md) | Things | stuff | nothing |
`

const STORY = `# Things

Prefix: THG
Mined: 2026-12-10
Sources: made up

## THG-01 Story

${[1, 2, 3, 4, 5, 6].map((n) => `- **THG-01.${n}** (calc) Rule ${n}.\n  Example: e.\n  Source: s.\n`).join('')}
## Decided, not built yet

## Declined or undecided

## Gaps and conflicts

## Boundary notes
`

/** A repository whose `main` holds a one-area catalogue and `files`, checked out on a new branch `task`. */
function repo(files: Record<string, string>): string {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'behaviour-')))
  made.push(root)
  git(root, 'init', '-q', '-b', 'main')
  git(root, 'config', 'user.name', 'Test')
  git(root, 'config', 'user.email', 'test@example.invalid')
  git(root, 'config', 'commit.gpgsign', 'false')
  write(root, { 'docs/stories/README.md': README, 'docs/stories/things.md': STORY, ...files })
  commitAll(root, 'base')
  git(root, 'switch', '-q', '-c', 'task')
  return root
}

// Line 9: THG-01.1; line 14: THG-01.2 THG-01.3; line 18: untagged; line 24: THG-01.5.
const A = `import { beforeEach, describe, expect, it } from 'vitest'

describe('adding', () => {
  let base = 0
  beforeEach(() => {
    base = 0
  })

  it('THG-01.1 adds two numbers', () => {
    const sum = base + 1 + 2
    expect(sum).toBe(3)
  })

  it('THG-01.2 THG-01.3 adds three numbers', () => {
    expect(base + 1 + 2 + 3).toBe(6)
  })

  it('subtracts', () => {
    expect(3 - 1).toBe(2)
  })
})

describe('halving', () => {
  it('THG-01.5 halves an even number', () => {
    expect(10 / 2).toBe(5)
  })
})
`

const THG_011 = `  it('THG-01.1 adds two numbers', () => {
    const sum = base + 1 + 2
    expect(sum).toBe(3)
  })

`
/** `A` without the THG-01.1 test. */
const A_WITHOUT_011 = A.replace(THG_011, '')

/** THG-01.1 alone in its describe, with or without the describe's beforeEach. */
function adding(withHook: boolean): string {
  const hook = withHook ? `  let base = 0\n  beforeEach(() => {\n    base = 0\n  })\n\n` : `  const base = 0\n\n`
  return `import { beforeEach, describe, expect, it } from 'vitest'\n\ndescribe('adding', () => {\n${hook}${THG_011.trimEnd()}\n})\n`
}

const check = (root: string, trailers = '') => checkBehaviourChange({ root, trailers })
const changedIds = (r: ReturnType<typeof check>) => [...new Set(r.changed.flatMap((c) => c.ids))].sort()

/** Without a record the check fails on exactly `ids`, each counted as `kind`; a line naming them passes it. */
function expectNeeds(root: string, ids: string[], kind: string): void {
  const without = check(root)
  expect(without.status).toBe('failed')
  expect(changedIds(without)).toEqual([...ids].sort())
  expect([...new Set(without.changed.map((c) => c.kind))]).toEqual([kind])
  const named = check(root, `Behaviour-change: ${ids.join(', ')} the expectation moved (a made-up call)`)
  expect(named.status).toBe('passed')
}

/** A spec file changed, and no tagged test counts. */
function expectNoCount(root: string): void {
  const r = check(root)
  expect(r.status).toBe('passed')
  expect(r.files.length).toBeGreaterThan(0)
  expect(r.changed).toEqual([])
}

function cli(root: string, ...args: string[]) {
  return spawnSync(process.execPath, [CHECK, ...args], { cwd: root, env: childEnv(), encoding: 'utf8' })
}

/** Runs `merge-task.sh task` from `main` in `root`, with the check alone as the gate. */
function mergeTask(root: string, ...args: string[]) {
  git(root, 'switch', '-q', 'main')
  return spawnSync('bash', [MERGE_TASK, 'task', ...args], {
    cwd: root,
    env: childEnv({ GATE_CMD: `node ${CHECK}` }),
    encoding: 'utf8',
  })
}

// Each test runs a dozen git commands or more; a loaded machine (the gate) slows them down.
describe('check-behaviour-change', { timeout: 30_000 }, () => {
  it('row 1: lines only added inside a tagged test do not count', () => {
    const root = repo({ 'src/a.spec.ts': A })
    write(root, { 'src/a.spec.ts': A.replace('    expect(sum).toBe(3)\n', '    expect(sum).toBe(3)\n    expect(sum).toBeGreaterThan(2)\n') })
    expectNoCount(root)
  })

  it('row 2: an added line that starts with return counts', () => {
    const root = repo({ 'src/a.spec.ts': A })
    write(root, { 'src/a.spec.ts': A.replace('    expect(sum).toBe(3)\n', '    return\n    expect(sum).toBe(3)\n') })
    expectNeeds(root, ['THG-01.1'], 'modified')
  })

  it('row 3: an expected value edited in a tagged test counts', () => {
    const root = repo({ 'src/a.spec.ts': A })
    write(root, { 'src/a.spec.ts': A.replace('toBe(3)', 'toBe(4)') })
    expectNeeds(root, ['THG-01.1'], 'modified')
  })

  it('row 4: a tagged test deleted counts', () => {
    const root = repo({ 'src/a.spec.ts': A })
    write(root, { 'src/a.spec.ts': A_WITHOUT_011 })
    expectNeeds(root, ['THG-01.1'], 'deleted')
  })

  it('row 5: one of two IDs dropped from a title counts, and the record must name both', () => {
    const root = repo({ 'src/a.spec.ts': A })
    write(root, { 'src/a.spec.ts': A.replace("'THG-01.2 THG-01.3 adds three numbers'", "'THG-01.2 adds three numbers'") })
    expectNeeds(root, ['THG-01.2', 'THG-01.3'], 'retitled')
    const one = check(root, 'Behaviour-change: THG-01.3 no longer checked here (a made-up call)')
    expect(one.status).toBe('failed')
    expect(one.missing).toEqual(['THG-01.2'])
  })

  it('row 6: a second ID added to a tagged title does not count', () => {
    const root = repo({ 'src/a.spec.ts': A })
    write(root, { 'src/a.spec.ts': A.replace("'THG-01.1 adds two numbers'", "'THG-01.1 THG-01.4 adds two numbers'") })
    expectNoCount(root)
  })

  it('row 7: its first ID added to an untagged test does not count', () => {
    const root = repo({ 'src/a.spec.ts': A })
    write(root, { 'src/a.spec.ts': A.replace("'subtracts'", "'THG-01.4 subtracts'") })
    expectNoCount(root)
  })

  it('row 8: a tagged test moved unchanged to another file, with its beforeEach, does not count', () => {
    const root = repo({ 'src/a.spec.ts': A })
    write(root, { 'src/a.spec.ts': A_WITHOUT_011, 'src/b.spec.ts': adding(true) })
    expectNoCount(root)
  })

  it('row 8 (hooks): a tagged test moved away from its describe\'s beforeEach counts as a hook change', () => {
    const root = repo({ 'src/a.spec.ts': A })
    write(root, { 'src/a.spec.ts': A_WITHOUT_011, 'src/b.spec.ts': adding(false) })
    expectNeeds(root, ['THG-01.1'], 'hook')
  })

  it('row 9: a renamed spec file does not count, its tests found through the rename', () => {
    const root = repo({ 'src/a.spec.ts': A })
    git(root, 'mv', 'src/a.spec.ts', 'src/b.spec.ts')
    // Another new file holds THG-01.1's describe and title too, so only the rename tells
    // where THG-01.1 went (a move needs exactly one such file).
    write(root, {
      'src/c.spec.ts': `import { describe, expect, it } from 'vitest'\n\ndescribe('adding', () => {\n  it('THG-01.1 adds two numbers', () => {\n    expect(2 + 2).toBe(4)\n  })\n})\n`,
    })
    commitAll(root, 'renamed')
    expectNoCount(root)
  })

  it('row 10: a lint-only reformat of a tagged test does not count', () => {
    const root = repo({ 'src/a.spec.ts': A })
    const reformatted = `  it(\n    "THG-01.1 adds two numbers",\n    () => {\n      // the sum of the two\n      const sum = base + 1 + 2;\n      expect(sum).toBe(3,);\n    },\n  )\n\n`
    write(root, { 'src/a.spec.ts': A.replace(THG_011, reformatted) })
    expectNoCount(root)
  })

  it('row 11: it( becoming it.skip( counts', () => {
    const root = repo({ 'src/a.spec.ts': A })
    write(root, { 'src/a.spec.ts': A.replace("it('THG-01.5", "it.skip('THG-01.5") })
    expectNeeds(root, ['THG-01.5'], 'modified')
  })

  it('row 12: an edited line of a beforeEach counts for each tagged test of its describe', () => {
    const root = repo({ 'src/a.spec.ts': A })
    write(root, { 'src/a.spec.ts': A.replace('    base = 0\n', '    base = 10\n') })
    expectNeeds(root, ['THG-01.1', 'THG-01.2', 'THG-01.3'], 'hook')
  })

  it('row 13: a record naming other IDs fails, listing the changed test', () => {
    const root = repo({ 'src/a.spec.ts': A })
    write(root, { 'src/a.spec.ts': A.replace('toBe(3)', 'toBe(4)') })
    const r = check(root, 'Behaviour-change: THG-01.5 halving changed (a made-up call)')
    expect(r.status).toBe('failed')
    expect(r.missing).toEqual(['THG-01.1'])
    const text = formatResult(r)
    expect(text).toContain("src/a.spec.ts:9 'THG-01.1 adds two numbers' [THG-01.1] modified")
    expect(text.trim().split('\n').at(-1)).toMatch(/^behaviour: failed/)
  })

  it('row 14: a record naming the ID with no reason fails', () => {
    const root = repo({ 'src/a.spec.ts': A })
    write(root, { 'src/a.spec.ts': A.replace('toBe(3)', 'toBe(4)') })
    for (const line of ['Behaviour-change: THG-01.1', 'Behaviour-change: THG-01.1   ']) {
      const r = check(root, line)
      expect(r.status, JSON.stringify(line)).toBe('failed')
      expect(r.missing).toEqual(['THG-01.1'])
      expect(r.warnings.join('\n')).toContain('malformed')
    }
  })

  it('row 15: the branch commit carries the record: the merge passes and its commit gets the line', () => {
    const root = repo({ 'src/a.spec.ts': A })
    write(root, { 'src/a.spec.ts': A.replace('toBe(3)', 'toBe(4)') })
    const line = 'Behaviour-change: THG-01.1 the sum is four now (a made-up call)'
    commitAll(root, `the sum is four\n\n${line}`)
    const run = mergeTask(root, '-m', 'the sum')
    expect(run.status, run.stdout + run.stderr).toBe(0)
    expect(git(root, 'log', '-1', '--format=%B', 'main').trim()).toBe(`Merge task: the sum\n\n${line}`)
  }, 30_000)

  it('row 16: merge-task.sh --trailer, given twice, carries the records', () => {
    const root = repo({ 'src/a.spec.ts': A })
    write(root, { 'src/a.spec.ts': A.replace('toBe(3)', 'toBe(4)').replace('toBe(5)', 'toBe(5.0)') })
    commitAll(root, 'two expectations')
    const before = git(root, 'rev-parse', 'main')
    const refused = mergeTask(root)
    expect(refused.status).toBe(1)
    expect(refused.stdout).toContain('THG-01.1')
    expect(git(root, 'rev-parse', 'main')).toBe(before)
    const one = 'Behaviour-change: THG-01.1 the sum is four now (a made-up call)'
    const two = 'Behaviour-change: THG-01.5 halving writes 5.0 (a made-up call)'
    const run = mergeTask(root, '--trailer', one, '--trailer', two, '-m', 'two')
    expect(run.status, run.stdout + run.stderr).toBe(0)
    expect(git(root, 'log', '-1', '--format=%B', 'main').trim()).toBe(`Merge task: two\n\n${one}\n${two}`)
  }, 30_000)

  it('merge-task.sh writes each line once: the --trailer lines first, then the branch\'s records', () => {
    const root = repo({ 'src/a.spec.ts': A })
    write(root, { 'src/a.spec.ts': A.replace('toBe(3)', 'toBe(4)') })
    const line = 'Behaviour-change: THG-01.1 the sum is four now (a made-up call)'
    commitAll(root, `the sum is four\n\n${line}`)
    write(root, { 'src/b.spec.ts': adding(true) })
    commitAll(root, `a second file\n\n${line}`)
    const run = mergeTask(root, '--trailer', 'Reviewed-by: someone', '--trailer', line, '-m', 'once')
    expect(run.status, run.stdout + run.stderr).toBe(0)
    expect(git(root, 'log', '-1', '--format=%B', 'main').trim()).toBe(`Merge task: once\n\nReviewed-by: someone\n${line}`)
  }, 30_000)

  it('row 17: a record naming an ID the catalogue lacks, beside the right one, passes with a warning', () => {
    const root = repo({ 'src/a.spec.ts': A })
    write(root, { 'src/a.spec.ts': A.replace('toBe(3)', 'toBe(4)') })
    const r = check(root, 'Behaviour-change: THG-01.1, THG-09.9 the sum is four now (a made-up call)')
    expect(r.status).toBe('passed')
    expect(r.warnings.filter((w) => w.includes('THG-09.9'))).toHaveLength(1)
    expect(r.warnings.some((w) => w.includes('THG-01.1'))).toBe(false)
  })

  it('row 18: a helper outside the spec files changing is not seen (the known limit)', () => {
    const root = repo({ 'src/a.spec.ts': A, 'src/sum.ts': 'export const two = 2\n' })
    write(root, { 'src/sum.ts': 'export const two = 3\n' })
    const r = check(root)
    expect(r.status).toBe('skipped')
    expect(r.changed).toEqual([])
  })

  it('row 19: a line deleted inside a tagged test counts', () => {
    const root = repo({ 'src/a.spec.ts': A })
    write(root, { 'src/a.spec.ts': A.replace('    expect(sum).toBe(3)\n', '') })
    expectNeeds(root, ['THG-01.1'], 'modified')
  })

  it('row 20: a tagged title reworded, its IDs kept and its body unchanged, does not count', () => {
    const root = repo({ 'src/a.spec.ts': A })
    write(root, { 'src/a.spec.ts': A.replace("'THG-01.1 adds two numbers'", "'THG-01.1 sums two numbers'") })
    expectNoCount(root)
  })

  it('row 21: a change inside an untagged test does not count', () => {
    const root = repo({ 'src/a.spec.ts': A })
    write(root, { 'src/a.spec.ts': A.replace('expect(3 - 1).toBe(2)', 'expect(3 - 1).toBe(5)') })
    expectNoCount(root)
  })

  it('row 22: the describe around tagged tests (and its beforeEach) renamed does not count', () => {
    const root = repo({ 'src/a.spec.ts': A })
    write(root, { 'src/a.spec.ts': A.replace("describe('adding'", "describe('summing'") })
    expectNoCount(root)
  })

  it('row 23: a case removed from a tagged it.each table counts', () => {
    const each = `import { expect, it } from 'vitest'\n\nit.each([\n  [1, 2],\n  [2, 4],\n  [3, 6],\n])('THG-01.6 doubles %i', (n, twice) => {\n  expect(n * 2).toBe(twice)\n})\n`
    const root = repo({ 'src/each.spec.ts': each })
    write(root, { 'src/each.spec.ts': each.replace('  [2, 4],\n', '') })
    expectNeeds(root, ['THG-01.6'], 'modified')
  })

  it('row 24: a tagged test an earlier merge changed on main is not charged to the branch, on the branch or during its merge', () => {
    const root = repo({ 'src/a.spec.ts': A })
    // The branch leaves THG-01.1 alone and changes the untagged test of the same file.
    write(root, { 'src/a.spec.ts': A.replace('expect(3 - 1).toBe(2)', 'expect(3 - 2).toBe(1)') })
    commitAll(root, 'subtracts otherwise')
    // main moves on: an earlier merge changed THG-01.1, with no record this branch can see.
    git(root, 'switch', '-q', 'main')
    write(root, { 'src/a.spec.ts': A.replace('toBe(3)', 'toBe(4)') })
    commitAll(root, 'an earlier merge')
    git(root, 'switch', '-q', 'task')

    const onBranch = check(root)
    expect(onBranch.mode).toBe('branch')
    expect(onBranch.files).toEqual(['src/a.spec.ts'])
    expect(onBranch.status).toBe('passed')
    expect(onBranch.changed).toEqual([])

    git(root, 'switch', '-q', 'main')
    git(root, 'merge', '-q', '--no-ff', '--no-commit', 'task')
    const merging = check(root)
    expect(merging.mode).toBe('merge')
    expect(merging.base).toBe(git(root, 'rev-parse', 'HEAD').trim())
    expect(merging.files).toEqual(['src/a.spec.ts'])
    expect(merging.status).toBe('passed')
    expect(merging.changed).toEqual([])
  })

  it('row 25: no change since the base is skipped', () => {
    const root = repo({ 'src/a.spec.ts': A })
    expect(check(root).status).toBe('skipped')
    const run = cli(root)
    expect(run.status).toBe(0)
    const base = git(root, 'rev-parse', '--short', 'main').trim()
    expect(run.stdout.trim()).toBe(`behaviour: skipped (no changes since ${base})`)
  })

  it('row 26: a changed spec file that does not parse fails, naming the file, with no stack trace', () => {
    const root = repo({ 'src/a.spec.ts': A })
    // A stray bracket after the last describe: every test still reads as before, so only the
    // parse error can fail the check.
    write(root, { 'src/a.spec.ts': `${A})\n` })
    const r = check(root)
    expect(r.status).toBe('failed')
    expect(r.changed).toEqual([])
    const run = cli(root)
    expect(run.status).toBe(1)
    expect(run.stdout).toMatch(/^src\/a\.spec\.ts:\d+: /m)
    expect(run.stdout.trim().split('\n').at(-1)).toBe('behaviour: failed (src/a.spec.ts does not parse)')
    expect(run.stdout + run.stderr).not.toMatch(/\n\s+at /)
  })

  it('row 27: an edited top-level beforeEach counts for every tagged test of the file', () => {
    const top = `import { beforeEach, describe, expect, it } from 'vitest'

let start = 0
beforeEach(() => {
  start = 1
})

describe('counting', () => {
  it('THG-01.1 counts from the start', () => {
    expect(start + 1).toBe(2)
  })
})

it('THG-01.5 starts at one', () => {
  expect(start).toBe(1)
})

it('counts nothing', () => {
  expect(0).toBe(0)
})
`
    const root = repo({ 'src/top.spec.ts': top })
    write(root, { 'src/top.spec.ts': top.replace('  start = 1\n', '  start = 2\n') })
    expectNeeds(root, ['THG-01.1', 'THG-01.5'], 'hook')
  })

  it('a spec file deleted whole counts each of its tagged tests as deleted; a new one has no base side', () => {
    const root = repo({ 'src/a.spec.ts': A })
    write(root, { 'src/a.spec.ts': null, 'src/new.spec.ts': `import { expect, it } from 'vitest'\n\nit('THG-01.4 is new', () => {\n  expect(1).toBe(1)\n})\n` })
    expectNeeds(root, ['THG-01.1', 'THG-01.2', 'THG-01.3', 'THG-01.5'], 'deleted')
  })

  it('an indented record does not count: merge-task.sh copies only lines that start with it', () => {
    const root = repo({ 'src/a.spec.ts': A })
    write(root, { 'src/a.spec.ts': A.replace('toBe(3)', 'toBe(4)') })
    const r = check(root, '  Behaviour-change: THG-01.1 the sum is four now (a made-up call)')
    expect(r.status).toBe('failed')
    expect(r.missing).toEqual(['THG-01.1'])
    expect(r.warnings.join('\n')).toContain('at the start of a line')
  })

  it('a prefix the branch adds to the areas table does not make a test tagged on main', () => {
    const news = `import { expect, it } from 'vitest'\n\nit('NEW-01.1 reads the news', () => {\n  expect(1).toBe(1)\n})\n`
    const root = repo({ 'src/news.spec.ts': news })
    write(root, {
      'docs/stories/README.md': `${README}| NEW | [news.md](news.md) | News | news | nothing |\n`,
      'docs/stories/news.md': STORY.replace(/THG/g, 'NEW').replace('# Things', '# News'),
      'src/news.spec.ts': news.replace('toBe(1)', 'toBe(2)'),
    })
    expectNoCount(root)
  })

  it('a spec file that does not parse at the base is a warning, so the branch that fixes it passes', () => {
    const root = repo({ 'src/a.spec.ts': `${A})\n` })
    write(root, { 'src/a.spec.ts': A })
    const r = check(root)
    expect(r.status).toBe('passed')
    expect(r.changed).toEqual([])
    expect(r.warnings.filter((w) => w.startsWith(`at the base ${r.short}: src/a.spec.ts:`))).not.toEqual([])
  })

  it("Playwright's screenshot folders, named like their spec file, are no spec files", () => {
    const root = repo({ 'src/a.spec.ts': A, 'e2e/looks.spec.ts': `import { test } from '@playwright/test'\n\ntest('looks', async () => {})\n` })
    write(root, { 'e2e/__screenshots__/darwin/phone/looks.spec.ts/accounts.png': 'png' })
    commitAll(root, 'screenshots')
    expect(check(root).status).toBe('skipped')
    // A spec file replaced by a folder of its name: its tagged tests are gone, and nothing throws.
    write(root, { 'src/a.spec.ts': null, 'src/a.spec.ts/shot.png': 'png' })
    expectNeeds(root, ['THG-01.1', 'THG-01.2', 'THG-01.3', 'THG-01.5'], 'deleted')
  })

  it('the CLI takes no arguments', () => {
    const root = repo({ 'src/a.spec.ts': A })
    const run = cli(root, '--base', 'main')
    expect(run.status).toBe(2)
    expect(run.stderr).toContain('usage: node scripts/check-behaviour-change.mjs')
  })
})

describe('gitBase', { timeout: 30_000 }, () => {
  it('changedFiles lists changed, deleted and untracked files; branchMessages reads the branch\'s commits', () => {
    const root = repo({ 'src/a.spec.ts': A, 'src/gone.ts': 'export {}\n', 'src/same.ts': 'export {}\n' })
    write(root, { 'src/a.spec.ts': A.replace('toBe(3)', 'toBe(4)'), 'src/gone.ts': null })
    commitAll(root, 'first\n\nwith a body')
    write(root, { 'src/b.spec.ts': adding(true), 'src/new.ts': 'export {}\n' })
    git(root, 'add', 'src/b.spec.ts')
    const { mode, base } = diffBase(root)
    expect(mode).toBe('branch')
    expect(base).toBe(git(root, 'rev-parse', 'main').trim())
    expect(changedFiles(root, base)).toEqual(['src/a.spec.ts', 'src/b.spec.ts', 'src/gone.ts', 'src/new.ts'])
    expect(branchMessages(root, mode, base)).toEqual(['first\n\nwith a body'])
  })
})

describe('records and changes beyond the table', { timeout: 30_000 }, () => {
  /** THG-01.1 and THG-01.5 both change. */
  function changedTwo(): string {
    const root = repo({ 'src/a.spec.ts': A })
    write(root, { 'src/a.spec.ts': A.replace('toBe(3)', 'toBe(4)').replace('toBe(5)', 'toBe(6)') })
    return root
  }

  it('one record line naming several IDs covers each; two lines naming one each do too', () => {
    const root = changedTwo()
    expect(check(root, 'Behaviour-change: THG-01.1, THG-01.5 both expectations moved (a made-up call)').status).toBe('passed')
    const two = 'Behaviour-change: THG-01.1 first moved (a made-up call)\nBehaviour-change: THG-01.5 second moved (a made-up call)'
    expect(check(root, two).status).toBe('passed')
    const partial = check(root, 'Behaviour-change: THG-01.1 first moved (a made-up call)')
    expect(partial.status).toBe('failed')
    expect(partial.missing).toEqual(['THG-01.5'])
  })

  it('records spread over several commits of the branch all count', () => {
    const root = repo({ 'src/a.spec.ts': A })
    write(root, { 'src/a.spec.ts': A.replace('toBe(3)', 'toBe(4)') })
    commitAll(root, 'one\n\nBehaviour-change: THG-01.1 the sum is four (a made-up call)')
    write(root, { 'src/a.spec.ts': A.replace('toBe(3)', 'toBe(4)').replace('toBe(5)', 'toBe(6)') })
    commitAll(root, 'two\n\nBehaviour-change: THG-01.5 half is six (a made-up call)')
    expect(check(root).status).toBe('passed')
  })

  it('odd spacing: a double space, a tab or a missing space after the colon is no record, with a warning', () => {
    const root = changedTwo()
    for (const line of [
      'Behaviour-change: THG-01.1,  THG-01.5 moved (a made-up call)',
      'Behaviour-change: THG-01.1, THG-01.5\tmoved',
      'Behaviour-change:THG-01.1, THG-01.5 moved',
    ]) {
      const r = check(root, line)
      expect(r.status, JSON.stringify(line)).toBe('failed')
      expect(r.warnings.join('\n'), JSON.stringify(line)).toContain('malformed')
    }
    // IDs without a comma: the second one is part of the reason, so only the first is named.
    const spaced = check(root, 'Behaviour-change: THG-01.1 THG-01.5 moved')
    expect(spaced.status).toBe('failed')
    expect(spaced.missing).toEqual(['THG-01.5'])
  })

  it('a tagged test moved to another file and edited counts', () => {
    const root = repo({ 'src/a.spec.ts': A })
    write(root, { 'src/a.spec.ts': A_WITHOUT_011, 'src/b.spec.ts': adding(true).replace('toBe(3)', 'toBe(4)') })
    const r = check(root)
    expect(r.status).toBe('failed')
    expect(changedIds(r)).toEqual(['THG-01.1'])
  })

  it('a tagged test only renamed (its ID kept) does not count, and one that loses its ID does', () => {
    const renamed = repo({ 'src/a.spec.ts': A })
    write(renamed, { 'src/a.spec.ts': A.replace('THG-01.1 adds two numbers', 'THG-01.1 sums two numbers') })
    expectNoCount(renamed)
    const lost = repo({ 'src/a.spec.ts': A })
    write(lost, { 'src/a.spec.ts': A.replace('THG-01.1 adds two numbers', 'adds two numbers') })
    expectNeeds(lost, ['THG-01.1'], 'retitled')
  })
})

// Fix round 1 (manager's ruling): disabling a tagged test is a behaviour change and needs a record,
// whether it comes from the test's own call, its options or an enclosing describe.
describe('disabling a tagged test', { timeout: 30_000 }, () => {
  const HALVING = "describe('halving', () => {"

  it('describe.skip around a tagged test counts for it', () => {
    const root = repo({ 'src/a.spec.ts': A })
    write(root, { 'src/a.spec.ts': A.replace(HALVING, "describe.skip('halving', () => {") })
    expectNeeds(root, ['THG-01.5'], 'modified')
  })

  it('describe.todo around a tagged test counts for it', () => {
    const root = repo({ 'src/a.spec.ts': A })
    write(root, { 'src/a.spec.ts': A.replace(HALVING, "describe.todo('halving', () => {") })
    expectNeeds(root, ['THG-01.5'], 'modified')
  })

  it('describe.skipIf around a tagged test counts for it', () => {
    const root = repo({ 'src/a.spec.ts': A })
    write(root, { 'src/a.spec.ts': A.replace(HALVING, "describe.skipIf(true)('halving', () => {") })
    expectNeeds(root, ['THG-01.5'], 'modified')
  })

  it('it.skip on a tagged test counts (as row 11), and so do it.skipIf and it.todo', () => {
    for (const to of ["it.skip('THG-01.5", "it.skipIf(true)('THG-01.5"]) {
      const root = repo({ 'src/a.spec.ts': A })
      write(root, { 'src/a.spec.ts': A.replace("it('THG-01.5", to) })
      expectNeeds(root, ['THG-01.5'], 'modified')
    }
    const root = repo({ 'src/a.spec.ts': A })
    write(root, {
      'src/a.spec.ts': A.replace("  it('THG-01.5 halves an even number', () => {\n    expect(10 / 2).toBe(5)\n  })", "  it.todo('THG-01.5 halves an even number')"),
    })
    expectNeeds(root, ['THG-01.5'], 'modified')
  })

  it('skip: true added on a line of its own in a tagged test\'s options counts', () => {
    const opts = `import { expect, it } from 'vitest'

it(
  'THG-01.1 adds two numbers',
  {
    timeout: 1000,
  },
  () => {
    expect(1 + 2).toBe(3)
  },
)
`
    const root = repo({ 'src/opts.spec.ts': opts })
    write(root, { 'src/opts.spec.ts': opts.replace('    timeout: 1000,\n', '    timeout: 1000,\n    skip: true,\n') })
    expectNeeds(root, ['THG-01.1'], 'modified')
  })

  it('a describe another merge skipped on main is not charged to the branch, on the branch or during its merge', () => {
    const root = repo({ 'src/a.spec.ts': A })
    write(root, { 'src/a.spec.ts': A.replace('expect(3 - 1).toBe(2)', 'expect(3 - 2).toBe(1)') })
    commitAll(root, 'subtracts otherwise')
    git(root, 'switch', '-q', 'main')
    write(root, { 'src/a.spec.ts': A.replace(HALVING, "describe.skip('halving', () => {") })
    commitAll(root, 'an earlier merge skipped halving')
    git(root, 'switch', '-q', 'task')
    const onBranch = check(root)
    expect(onBranch.mode).toBe('branch')
    expect(onBranch.status).toBe('passed')
    expect(onBranch.changed).toEqual([])
    git(root, 'switch', '-q', 'main')
    git(root, 'merge', '-q', '--no-ff', '--no-commit', 'task')
    const merging = check(root)
    expect(merging.mode).toBe('merge')
    expect(merging.status).toBe('passed')
    expect(merging.changed).toEqual([])
  })

  it('a describe turned into describe.each (its tests run once per row) counts for its tagged tests', () => {
    const root = repo({ 'src/a.spec.ts': A })
    write(root, { 'src/a.spec.ts': A.replace(HALVING, "describe.each([[1], [2]])('halving', () => {") })
    expectNeeds(root, ['THG-01.5'], 'modified')
  })

  it('tagged tests wrapped in a new plain describe do not count; in a new describe.skip they do', () => {
    const wrap = (header: string) =>
      A.replace(HALVING, `${header}('numbers', () => {\n${HALVING}`).replace(/\}\)\n$/, '})\n})\n')
    const plain = repo({ 'src/a.spec.ts': A })
    write(plain, { 'src/a.spec.ts': wrap('describe') })
    expectNoCount(plain)
    const skipped = repo({ 'src/a.spec.ts': A })
    write(skipped, { 'src/a.spec.ts': wrap('describe.skip') })
    expectNeeds(skipped, ['THG-01.5'], 'modified')
  })

  // Manager's ruling (fix round 1): a row added to a tagged .each table adds a check and needs no
  // record; a row changed or removed does, like any other change to a tagged expectation.
  const EACH = `import { expect, it, test } from 'vitest'\n\nit.each([\n  [1, 2],\n  [2, 4],\n])('THG-01.6 doubles %i', (n, twice) => {\n  expect(n * 2).toBe(twice)\n})\n\ntest.each([\n  [4, 2],\n  [6, 3],\n])('THG-01.5 halves %i', (n, half) => {\n  expect(n / 2).toBe(half)\n})\n`

  it('a row added to a tagged it.each table needs no record', () => {
    const root = repo({ 'src/each.spec.ts': EACH })
    write(root, { 'src/each.spec.ts': EACH.replace('  [2, 4],\n', '  [2, 4],\n  [3, 6],\n') })
    expectNoCount(root)
  })

  it('a row whose values change in a tagged it.each table needs a record', () => {
    const root = repo({ 'src/each.spec.ts': EACH })
    write(root, { 'src/each.spec.ts': EACH.replace('  [2, 4],\n', '  [2, 5],\n') })
    expectNeeds(root, ['THG-01.6'], 'modified')
  })

  it('a row removed from a tagged test.each table needs a record, even beside an added one', () => {
    const root = repo({ 'src/each.spec.ts': EACH })
    write(root, { 'src/each.spec.ts': EACH.replace('  [6, 3],\n', '  [8, 4],\n') })
    expectNeeds(root, ['THG-01.5'], 'modified')
  })

  it('the failure names the describe header that changed', () => {
    const root = repo({ 'src/a.spec.ts': A })
    write(root, { 'src/a.spec.ts': A.replace(HALVING, "describe.skip('halving', () => {") })
    expect(formatResult(check(root))).toContain("src/a.spec.ts:24 'THG-01.5 halves an even number' [THG-01.5] modified (describe → describe.skip)")
  })
})

describe('the move rule', { timeout: 30_000 }, () => {
  it('a tagged test moved unchanged into a describe.skip of another file counts', () => {
    const root = repo({ 'src/a.spec.ts': A })
    write(root, { 'src/a.spec.ts': A_WITHOUT_011, 'src/b.spec.ts': adding(true).replace("describe('adding'", "describe.skip('adding'") })
    expectNeeds(root, ['THG-01.1'], 'modified')
  })

  it('a tagged test whose copies sit in two other changed spec files is no move: it counts as deleted', () => {
    const root = repo({ 'src/a.spec.ts': A })
    write(root, {
      'src/a.spec.ts': A_WITHOUT_011,
      'src/b.spec.ts': adding(true),
      'src/c.spec.ts': adding(true).replace('toBe(3)', 'toBe(4)'),
    })
    expectNeeds(root, ['THG-01.1'], 'deleted')
  })
})

// Fix round 2 (manager's ruling "disabling a tagged test counts"): a skip call added inside a tagged
// test's body is a change, not an exempt added line.
describe('a skip call added inside a tagged test', { timeout: 30_000 }, () => {
  const E2E = `import { expect, test } from '@playwright/test'

test('THG-01.1 opens the page', async ({ page }) => {
  await page.goto('/')
  await expect(page).toHaveTitle(/Money/)
})
`
  const FIRST = "async ({ page }) => {\n"

  it("Playwright's test.skip(true, '…') in an e2e spec counts", () => {
    const root = repo({ 'e2e/home.spec.ts': E2E })
    write(root, { 'e2e/home.spec.ts': E2E.replace(FIRST, `${FIRST}  test.skip(true, 'not on phones')\n`) })
    expectNeeds(root, ['THG-01.1'], 'modified')
  })

  it("Playwright's test.skip() counts", () => {
    const root = repo({ 'e2e/home.spec.ts': E2E })
    write(root, { 'e2e/home.spec.ts': E2E.replace(FIRST, `${FIRST}  test.skip()\n`) })
    expectNeeds(root, ['THG-01.1'], 'modified')
  })

  it("Playwright's test.fixme() counts", () => {
    const root = repo({ 'e2e/home.spec.ts': E2E })
    write(root, { 'e2e/home.spec.ts': E2E.replace(FIRST, `${FIRST}  test.fixme()\n`) })
    expectNeeds(root, ['THG-01.1'], 'modified')
  })

  /** A Vitest test that already takes its context under `name`. */
  const withContext = (name: string) =>
    `import { expect, it } from 'vitest'\n\nit('THG-01.1 adds two numbers', (${name}) => {\n  expect(1 + 2).toBe(3)\n})\n`

  it("Vitest's ctx.skip() counts", () => {
    const root = repo({ 'src/ctx.spec.ts': withContext('ctx') })
    write(root, { 'src/ctx.spec.ts': withContext('ctx').replace('  expect(1 + 2)', '  ctx.skip()\n  expect(1 + 2)') })
    expectNeeds(root, ['THG-01.1'], 'modified')
  })

  it("Vitest's context.skip() counts, also behind an if", () => {
    const root = repo({ 'src/ctx.spec.ts': withContext('context') })
    write(root, {
      'src/ctx.spec.ts': withContext('context').replace('  expect(1 + 2)', '  if (process.env.SLOW) {\n    context.skip()\n  }\n  expect(1 + 2)'),
    })
    expectNeeds(root, ['THG-01.1'], 'modified')
  })

  it("a destructured skip() and Playwright's testInfo.skip() count", () => {
    const vitest = `import { expect, it } from 'vitest'\n\nit('THG-01.1 adds two numbers', ({ skip }) => {\n  expect(1 + 2).toBe(3)\n})\n`
    const one = repo({ 'src/ctx.spec.ts': vitest })
    write(one, { 'src/ctx.spec.ts': vitest.replace('  expect(1 + 2)', '  skip()\n  expect(1 + 2)') })
    expectNeeds(one, ['THG-01.1'], 'modified')
    const pw = E2E.replace('async ({ page }) =>', 'async ({ page }, testInfo) =>')
    const two = repo({ 'e2e/home.spec.ts': pw })
    write(two, { 'e2e/home.spec.ts': pw.replace('async ({ page }, testInfo) => {\n', "async ({ page }, testInfo) => {\n  testInfo.skip(true, 'later')\n") })
    expectNeeds(two, ['THG-01.1'], 'modified')
  })

  it('an added line calling skip on some other object still does not count', () => {
    const root = repo({ 'src/ctx.spec.ts': withContext('ctx') })
    write(root, {
      'src/ctx.spec.ts': withContext('ctx').replace('  expect(1 + 2)', '  const list = { skip: (n: number) => n }\n  expect(list.skip(1)).toBe(1)\n  expect(1 + 2)'),
    })
    expectNoCount(root)
  })

  it('the failure says a skip call was added', () => {
    const root = repo({ 'e2e/home.spec.ts': E2E })
    write(root, { 'e2e/home.spec.ts': E2E.replace(FIRST, `${FIRST}  test.skip()\n`) })
    expect(formatResult(check(root))).toContain("e2e/home.spec.ts:3 'THG-01.1 opens the page' [THG-01.1] modified (a skip call added in its body)")
  })

  it("Playwright's test.info().skip() and test.fail() count", () => {
    // One repository: each write replaces the last, and the check compares the working tree with main.
    const root = repo({ 'e2e/home.spec.ts': E2E })
    for (const call of ["test.info().skip(true, 'later')", 'test.fail()']) {
      write(root, { 'e2e/home.spec.ts': E2E.replace(FIRST, `${FIRST}  ${call}\n`) })
      expectNeeds(root, ['THG-01.1'], 'modified')
    }
  })
})

// R1a (seam review R1): Playwright's calls on `test` read for what they are. A title-less skip at
// file or describe scope, a changed describe header and a changed hook count for the tagged tests
// they cover; a step and a local function named `test` are no tests.
describe("Playwright's group-level calls", { timeout: 30_000 }, () => {
  // Line 8: THG-01.1 and line 12: THG-01.2, in 'group' after its beforeEach; line 17: THG-01.5.
  const PW = `import { expect, test } from './helpers'

test.describe('group', () => {
  test.beforeEach(async ({ page }) => {
    await page.goto('/')
  })

  test('THG-01.1 opens the page', async ({ page }) => {
    await expect(page).toHaveTitle(/Money/)
  })

  test('THG-01.2 shows the heading', async ({ page }) => {
    await expect(page.getByRole('heading')).toBeVisible()
  })
})

test('THG-01.5 opens the settings', async ({ page }) => {
  await page.goto('/settings')
  await test.step('THG-01.3 fills the name', async () => {
    await page.getByLabel('Name').fill('Ann')
  })
})
`
  const IMPORT = "import { expect, test } from './helpers'\n"
  const GROUP = "test.describe('group', () => {\n"
  const ALL = ['THG-01.1', 'THG-01.2', 'THG-01.5']

  it('row 31: a title-less test.skip, test.fixme or test.fail added at the file level counts for every tagged test of the file', () => {
    const root = repo({ 'e2e/pw.spec.ts': PW })
    for (const call of ["test.skip(({ isMobile }) => isMobile, 'phones later')", "test.skip(true, 'later')", 'test.fixme()', 'test.fail()']) {
      write(root, { 'e2e/pw.spec.ts': PW.replace(IMPORT, `${IMPORT}\n${call}\n`) })
      expectNeeds(root, ALL, 'modified')
    }
  })

  it('row 32: a test.skip() or test.skip(condition, …) added in a test.describe counts for its tagged tests, also those above it', () => {
    const root = repo({ 'e2e/pw.spec.ts': PW })
    for (const call of ['test.skip()', "test.skip(process.env.CI === 'true', 'later')"]) {
      write(root, { 'e2e/pw.spec.ts': PW.replace('  })\n})\n', `  })\n  ${call}\n})\n`) })
      expectNeeds(root, ['THG-01.1', 'THG-01.2'], 'modified')
    }
    // A tagged test wrapped in a new describe that starts with a bare test.skip() (R1's probe 12).
    write(root, {
      'e2e/pw.spec.ts': PW.replace("test('THG-01.5", "test.describe('later', () => {\ntest.skip()\ntest('THG-01.5").replace(/\}\)\n$/, '})\n})\n'),
    })
    expectNeeds(root, ['THG-01.5'], 'modified')
  })

  it('row 33: test.describe becoming test.describe.skip or test.describe.fixme counts for its tagged tests', () => {
    const root = repo({ 'e2e/pw.spec.ts': PW })
    for (const to of ['test.describe.skip', 'test.describe.fixme']) {
      write(root, { 'e2e/pw.spec.ts': PW.replace(GROUP, `${to}('group', () => {\n`) })
      expectNeeds(root, ['THG-01.1', 'THG-01.2'], 'modified')
    }
  })

  it('row 34: an edited line of a test.beforeEach counts for each tagged test of its describe', () => {
    const root = repo({ 'e2e/pw.spec.ts': PW })
    write(root, { 'e2e/pw.spec.ts': PW.replace("    await page.goto('/')\n", "    await page.goto('/accounts')\n") })
    expectNeeds(root, ['THG-01.1', 'THG-01.2'], 'hook')
  })

  it('row 35: tagged tests wrapped in a new plain test.describe do not count', () => {
    const root = repo({ 'e2e/pw.spec.ts': PW })
    write(root, { 'e2e/pw.spec.ts': PW.replace("test('THG-01.5", "test.describe('settings', () => {\ntest('THG-01.5").replace(/\}\)\n$/, '})\n})\n') })
    expectNoCount(root)
  })

  it("row 36: a skip call added in a hook counts for each tagged test it covers (Playwright's test.skip(), Vitest's ctx.skip())", () => {
    const pw = repo({ 'e2e/pw.spec.ts': PW })
    write(pw, { 'e2e/pw.spec.ts': PW.replace("    await page.goto('/')\n", "    await page.goto('/')\n    test.skip()\n") })
    expectNeeds(pw, ['THG-01.1', 'THG-01.2'], 'hook')
    // A new hook holding a skip call counts too.
    write(pw, { 'e2e/pw.spec.ts': PW.replace(GROUP, `${GROUP}  test.beforeAll(() => {\n    test.fixme()\n  })\n`) })
    expectNeeds(pw, ['THG-01.1', 'THG-01.2'], 'hook')
    const vitest = A.replace('  beforeEach(() => {\n', '  beforeEach((ctx) => {\n')
    const vt = repo({ 'src/a.spec.ts': vitest })
    write(vt, { 'src/a.spec.ts': vitest.replace('    base = 0\n', '    base = 0\n    ctx.skip()\n') })
    expectNeeds(vt, ['THG-01.1', 'THG-01.2', 'THG-01.3'], 'hook')
  })

  it('row 37: test.use or test.describe.configure added at the file or describe level counts for each tagged test there', () => {
    const root = repo({ 'e2e/pw.spec.ts': PW })
    write(root, { 'e2e/pw.spec.ts': PW.replace(IMPORT, `${IMPORT}\ntest.use({ viewport: { width: 400, height: 800 } })\n`) })
    expectNeeds(root, ALL, 'modified')
    write(root, { 'e2e/pw.spec.ts': PW.replace(GROUP, `${GROUP}  test.describe.configure({ mode: 'serial', retries: 2 })\n`) })
    expectNeeds(root, ['THG-01.1', 'THG-01.2'], 'modified')
  })

  it("row 38: a line changed in a test.step charges the test's IDs, not the step title's", () => {
    const root = repo({ 'e2e/pw.spec.ts': PW })
    write(root, { 'e2e/pw.spec.ts': PW.replace("fill('Ann')", "fill('Bob')") })
    expectNeeds(root, ['THG-01.5'], 'modified')
  })

  it('row 39: a call of a function named test declared in the spec file is no test: changing it does not count', () => {
    const local = `import { expect, it } from 'vitest'

function test(name: string, run: () => number): number {
  return run()
}

test('THG-01.1 adds two numbers', () => 1 + 2)

it('THG-01.5 halves an even number', () => {
  expect(10 / 2).toBe(5)
})
`
    const root = repo({ 'src/local.spec.ts': local })
    write(root, { 'src/local.spec.ts': local.replace('() => 1 + 2', '() => 1 + 3') })
    expectNoCount(root)
  })

  it('the failure names the file-level call that changed', () => {
    const root = repo({ 'e2e/pw.spec.ts': PW })
    write(root, { 'e2e/pw.spec.ts': PW.replace(IMPORT, `${IMPORT}\ntest.fixme()\n`) })
    expect(formatResult(check(root))).toContain("e2e/pw.spec.ts:17 'THG-01.5 opens the settings' [THG-01.5] modified (none → test.fixme())")
  })
})

// R1b (seam review R1, the manager's ruling): a tagged test whose title gains IDs while its body
// changes is the same test, compared as usual, not a deleted one.
describe('IDs added while the body changes', { timeout: 30_000 }, () => {
  const TITLE = "'THG-01.1 adds two numbers'"

  it('row 40: a second ID added and an expectation edited counts as modified, charging the old IDs', () => {
    const root = repo({ 'src/a.spec.ts': A })
    write(root, { 'src/a.spec.ts': A.replace(TITLE, "'THG-01.1 THG-01.4 adds two numbers'").replace('toBe(3)', 'toBe(4)') })
    expectNeeds(root, ['THG-01.1'], 'modified')
    const onlyNew = check(root, 'Behaviour-change: THG-01.4 the sum is four now (a made-up call)')
    expect(onlyNew.status).toBe('failed')
    expect(onlyNew.missing).toEqual(['THG-01.1'])
  })

  it('row 41: a second ID added, before or after the old one, while lines are only added does not count', () => {
    const root = repo({ 'src/a.spec.ts': A })
    for (const title of ["'THG-01.1 THG-01.4 adds two numbers'", "'THG-01.4 THG-01.1 adds two numbers'"]) {
      write(root, {
        'src/a.spec.ts': A.replace(TITLE, title).replace('    expect(sum).toBe(3)\n', '    expect(sum).toBe(3)\n    expect(sum).toBeGreaterThan(2)\n'),
      })
      expectNoCount(root)
    }
  })

  it('an ID dropped while the body changes still counts for every old ID; a reworded title is no such pairing', () => {
    const root = repo({ 'src/a.spec.ts': A })
    write(root, { 'src/a.spec.ts': A.replace("'THG-01.2 THG-01.3 adds three numbers'", "'THG-01.2 adds three numbers'").replace('toBe(6)', 'toBe(7)') })
    expectNeeds(root, ['THG-01.2', 'THG-01.3'], 'deleted')
    write(root, {
      'src/a.spec.ts': A.replace(TITLE, "'THG-01.1 THG-01.4 sums two numbers'").replace('    expect(sum).toBe(3)\n', '    expect(sum).toBe(3)\n    expect(sum).toBeGreaterThan(2)\n'),
    })
    expectNeeds(root, ['THG-01.1'], 'deleted')
  })
})

// The manager's ruling (wave 4): an option that changes no expectation (`timeout`, `retry`,
// `repeats`; Playwright's `retries` and `test.slow()`) needs no record, on a describe or on a tagged
// test; one that disables or changes what runs still does.
describe('options that change no expectation', { timeout: 30_000 }, () => {
  const HALVING = "describe('halving', () => {"
  const ADDING = "it('THG-01.1 adds two numbers', () => {"

  it("row 42: a describe's timeout, retry or repeats, added or changed, does not count", () => {
    const root = repo({ 'src/a.spec.ts': A })
    for (const header of [
      "describe('halving', { timeout: 20_000 }, () => {",
      "describe('halving', { retry: 2, repeats: 3 }, () => {",
    ]) {
      write(root, { 'src/a.spec.ts': A.replace(HALVING, header) })
      expectNoCount(root)
    }
    // Vitest's timeout as a number after the callback.
    write(root, { 'src/a.spec.ts': A.replace(/\}\)\n$/, '}, 20_000)\n') })
    expectNoCount(root)
    const timed = A.replace(HALVING, "describe('halving', { timeout: 10_000 }, () => {")
    const changed = repo({ 'src/a.spec.ts': timed })
    write(changed, { 'src/a.spec.ts': timed.replace('10_000', '20_000') })
    expectNoCount(changed)
  })

  it("row 43: a tagged test's own timeout, retry or repeats, added or changed, does not count", () => {
    const root = repo({ 'src/a.spec.ts': A })
    for (const call of ["it('THG-01.1 adds two numbers', { timeout: 5000 }, () => {", "it('THG-01.1 adds two numbers', { retry: 2, repeats: 1 }, () => {"]) {
      write(root, { 'src/a.spec.ts': A.replace(ADDING, call) })
      expectNoCount(root)
    }
    write(root, { 'src/a.spec.ts': A.replace('    expect(sum).toBe(3)\n  })\n', '    expect(sum).toBe(3)\n  }, 5000)\n') })
    expectNoCount(root)
    const opts = `import { expect, it } from 'vitest'

it(
  'THG-01.1 adds two numbers',
  {
    timeout: 1000,
  },
  () => {
    expect(1 + 2).toBe(3)
  },
)
`
    const changed = repo({ 'src/opts.spec.ts': opts })
    write(changed, { 'src/opts.spec.ts': opts.replace('    timeout: 1000,\n', '    timeout: 2000,\n    retry: 3,\n') })
    expectNoCount(changed)
  })

  const COUNTED = ['skip: true', 'todo: true', 'only: true', 'fails: true', 'concurrent: true', 'sequential: true', '...slow']

  it("skip, todo, only, fails, concurrent, sequential or a spread in a describe's options counts, beside a timeout too", () => {
    const root = repo({ 'src/a.spec.ts': A })
    for (const key of COUNTED) {
      write(root, { 'src/a.spec.ts': A.replace(HALVING, `describe('halving', { timeout: 20_000, ${key} }, () => {`) })
      expectNeeds(root, ['THG-01.5'], 'modified')
    }
  })

  it("skip, todo, only, fails, concurrent, sequential or a spread in a tagged test's options counts, beside a timeout too", () => {
    const root = repo({ 'src/a.spec.ts': A })
    for (const key of COUNTED) {
      write(root, { 'src/a.spec.ts': A.replace(ADDING, `it('THG-01.1 adds two numbers', { timeout: 5000, ${key} }, () => {`) })
      expectNeeds(root, ['THG-01.1'], 'modified')
    }
  })

  // The manager's ruling on hooks: a hook's own timeout changes no expectation either.
  it("row 44: a Vitest hook's timeout argument, added, changed or removed, does not count", () => {
    const root = repo({ 'src/a.spec.ts': A })
    const timed = (ms: string) => A.replace('    base = 0\n  })\n', `    base = 0\n  }, ${ms})\n`)
    write(root, { 'src/a.spec.ts': timed('20_000') })
    expectNoCount(root)
    const changed = repo({ 'src/a.spec.ts': timed('10_000') })
    for (const text of [timed('20_000'), A]) {
      write(changed, { 'src/a.spec.ts': text })
      expectNoCount(changed)
    }
    // Another edit of the same hook still counts.
    write(changed, { 'src/a.spec.ts': timed('20_000').replace('    base = 0\n', '    base = 10\n') })
    expectNeeds(changed, ['THG-01.1', 'THG-01.2', 'THG-01.3'], 'hook')
  })

  it("row 45: a Playwright hook's test.setTimeout, testInfo.setTimeout or test.slow, changed or removed, does not count", () => {
    const pw = `import { expect, test } from './helpers'

test.describe('group', () => {
  test.beforeEach(async ({ page }, testInfo) => {
    test.setTimeout(30_000)
    testInfo.setTimeout(30_000)
    test.slow()
    await page.goto('/')
  })

  test('THG-01.1 opens the page', async ({ page }) => {
    await expect(page).toHaveTitle(/Money/)
  })
})
`
    const root = repo({ 'e2e/pw.spec.ts': pw })
    for (const text of [
      pw.replace('    test.setTimeout(30_000)\n', '    test.setTimeout(60_000)\n'),
      pw.replace('    testInfo.setTimeout(30_000)\n', '    testInfo.setTimeout(60_000)\n'),
      pw.replace('    test.setTimeout(30_000)\n    testInfo.setTimeout(30_000)\n    test.slow()\n', ''),
    ]) {
      write(root, { 'e2e/pw.spec.ts': text })
      expectNoCount(root)
    }
    // Another edit of the same hook still counts.
    write(root, { 'e2e/pw.spec.ts': pw.replace('    test.setTimeout(30_000)\n', '    test.setTimeout(60_000)\n').replace("page.goto('/')", "page.goto('/accounts')") })
    expectNeeds(root, ['THG-01.1'], 'hook')
  })

  it('row 46: a Playwright test or hook that gains a testInfo parameter used only for setTimeout needs no record', () => {
    const before = `import { expect, test } from './helpers'

test.describe('group', () => {
  test.beforeEach(async ({ page }) => {
    await page.goto('/')
  })

  test('THG-01.1 opens the page', async ({ page }) => {
    await expect(page).toHaveTitle(/Money/)
  })
})
`
    const root = repo({ 'e2e/pw.spec.ts': before })
    const hooked = before.replace('async ({ page }) => {\n    await page.goto', 'async ({ page }, testInfo) => {\n    testInfo.setTimeout(30_000)\n    await page.goto')
    const tested = before.replace('async ({ page }) => {\n    await expect', 'async ({ page }, testInfo: TestInfo) => {\n    testInfo.setTimeout(60_000)\n    await expect')
    expect(hooked).not.toBe(before)
    expect(tested).not.toBe(before)
    for (const text of [hooked, tested]) {
      write(root, { 'e2e/pw.spec.ts': text })
      expectNoCount(root)
    }
    // Any other use of testInfo still counts: in a hook and in a test.
    write(root, { 'e2e/pw.spec.ts': hooked.replace('    testInfo.setTimeout(30_000)\n', "    testInfo.setTimeout(30_000)\n    testInfo.annotations.push({ type: 'x' })\n") })
    expectNeeds(root, ['THG-01.1'], 'hook')
    write(root, { 'e2e/pw.spec.ts': tested.replace('    testInfo.setTimeout(60_000)\n', '    testInfo.setTimeout(60_000)\n    expect(testInfo.retry).toBe(0)\n') })
    expectNeeds(root, ['THG-01.1'], 'modified')
    // A timeout and a skip through testInfo: the skip counts.
    write(root, { 'e2e/pw.spec.ts': tested.replace('    testInfo.setTimeout(60_000)\n', '    testInfo.setTimeout(60_000)\n    testInfo.skip()\n') })
    expectNeeds(root, ['THG-01.1'], 'modified')
  })

  it("row 46: a test's own testInfo timeout, changed or removed, does not count", () => {
    const pw = `import { expect, test } from './helpers'

test('THG-01.1 opens the page', async ({ page }, testInfo) => {
  testInfo.setTimeout(30_000)
  await expect(page).toHaveTitle(/Money/)
})
`
    const root = repo({ 'e2e/pw.spec.ts': pw })
    for (const text of [
      pw.replace('30_000', '60_000'),
      pw.replace('  testInfo.setTimeout(30_000)\n', '').replace('}, testInfo)', '})'),
    ]) {
      write(root, { 'e2e/pw.spec.ts': text })
      expectNoCount(root)
    }
  })

  it('row 46: a renamed parameter (info) behaves as testInfo; a destructured fixture plus testInfo used only for slow() needs no record', () => {
    const base = `import { expect, test } from './helpers'

test.describe('group', () => {
  test.beforeEach(async ({ page }) => {
    await page.goto('/')
  })

  test('THG-01.1 opens the page', async ({ page }) => {
    await expect(page).toHaveTitle(/Money/)
  })
})
`
    const root = repo({ 'e2e/pw.spec.ts': base })
    const hook = (decl: string, body: string) =>
      base.replace('async ({ page }) => {\n    await page.goto', `async ({ page }${decl}) => {\n${body}    await page.goto`)
    // Renamed: only its timeout, nothing counts; any other use counts.
    write(root, { 'e2e/pw.spec.ts': hook(', info', '    info.setTimeout(30_000)\n') })
    expectNoCount(root)
    write(root, { 'e2e/pw.spec.ts': hook(', info', '    info.setTimeout(30_000)\n    info.skip()\n') })
    expectNeeds(root, ['THG-01.1'], 'hook')
    // slow() only, through a destructured first parameter and a second named one.
    write(root, { 'e2e/pw.spec.ts': hook(', testInfo', '    testInfo.slow()\n') })
    expectNoCount(root)
    // The parameter used for the timeout and for something else (a read in an expression) still counts.
    write(root, { 'e2e/pw.spec.ts': hook(', testInfo', '    testInfo.setTimeout(30_000)\n    await page.goto(testInfo.title)\n') })
    expectNeeds(root, ['THG-01.1'], 'hook')
  })

  it('row 47: test.info().skip() and test.fail() in a hook count for the tests it covers', () => {
    const pw = `import { expect, test } from './helpers'

test.describe('group', () => {
  test.beforeEach(async ({ page }) => {
    await page.goto('/')
  })

  test('THG-01.1 opens the page', async ({ page }) => {
    await expect(page).toHaveTitle(/Money/)
  })
})
`
    const root = repo({ 'e2e/pw.spec.ts': pw })
    for (const call of ["test.info().skip(true, 'later')", 'test.fail()']) {
      write(root, { 'e2e/pw.spec.ts': pw.replace("    await page.goto('/')\n", `    ${call}\n    await page.goto('/')\n`) })
      expectNeeds(root, ['THG-01.1'], 'hook')
    }
  })

  it("Playwright's test.slow() and a describe.configure with only timeout or retries do not count", () => {
    const pw = `import { expect, test } from './helpers'

test.describe('group', () => {
  test('THG-01.1 opens the page', async ({ page }) => {
    await expect(page).toHaveTitle(/Money/)
  })
})
`
    const root = repo({ 'e2e/pw.spec.ts': pw })
    for (const call of ['test.slow()', 'test.describe.configure({ timeout: 20_000, retries: 2 })']) {
      write(root, { 'e2e/pw.spec.ts': pw.replace("test.describe('group', () => {\n", `test.describe('group', () => {\n  ${call}\n`) })
      expectNoCount(root)
    }
  })
})

// The test-writer's edge cases of the R1 fixes: Playwright's group forms, a nested skip, and a retitle
// that also moves or swaps IDs.
describe('edge cases of the R1 fixes', { timeout: 30_000 }, () => {
  const PW = `import { expect, test } from './helpers'

test.describe('group', () => {
  test('THG-01.1 opens the page', async ({ page }) => {
    await expect(page).toHaveTitle(/Money/)
    await test.step('fills the name', async () => {
      await page.getByLabel('Name').fill('Ann')
    })
  })
})
`
  const GROUP = "test.describe('group', () => {\n"
  const CONFIGURE = (arg: string) => `  test.describe.configure(${arg})\n`

  it("a describe.configure's mode counts, its timeout and retries do not, and a mode beside a timeout counts", () => {
    const root = repo({ 'e2e/pw.spec.ts': PW })
    write(root, { 'e2e/pw.spec.ts': PW.replace(GROUP, GROUP + CONFIGURE("{ mode: 'serial' }")) })
    expectNeeds(root, ['THG-01.1'], 'modified')
    write(root, { 'e2e/pw.spec.ts': PW.replace(GROUP, GROUP + CONFIGURE("{ mode: 'serial', timeout: 20_000 }")) })
    expectNeeds(root, ['THG-01.1'], 'modified')
    write(root, { 'e2e/pw.spec.ts': PW.replace(GROUP, GROUP + CONFIGURE('{ timeout: 20_000 }')) })
    expectNoCount(root)
    // Taking a mode away counts as well, and so does changing it.
    const serial = PW.replace(GROUP, GROUP + CONFIGURE("{ mode: 'serial' }"))
    const was = repo({ 'e2e/pw.spec.ts': serial })
    write(was, { 'e2e/pw.spec.ts': PW })
    expectNeeds(was, ['THG-01.1'], 'modified')
    write(was, { 'e2e/pw.spec.ts': serial.replace("'serial'", "'parallel'") })
    expectNeeds(was, ['THG-01.1'], 'modified')
  })

  it('test.describe becoming test.describe.serial or .parallel counts; wrapping tests in one does too, in a plain one does not', () => {
    const root = repo({ 'e2e/pw.spec.ts': PW })
    for (const to of ['test.describe.serial', 'test.describe.parallel']) {
      write(root, { 'e2e/pw.spec.ts': PW.replace(GROUP, `${to}('group', () => {\n`) })
      expectNeeds(root, ['THG-01.1'], 'modified')
    }
    const tail = (outer: string) => PW.replace("  test('THG-01.1", `  ${outer}('inner', () => {\n  test('THG-01.1`).replace(/\}\)\n$/, '})\n})\n')
    write(root, { 'e2e/pw.spec.ts': tail('test.describe.serial') })
    expectNeeds(root, ['THG-01.1'], 'modified')
    write(root, { 'e2e/pw.spec.ts': tail('test.describe') })
    expectNoCount(root)
  })

  it('test.step: a reworded step title or an edited call in its body counts for the test, a whole step added does not', () => {
    const root = repo({ 'e2e/pw.spec.ts': PW })
    write(root, { 'e2e/pw.spec.ts': PW.replace("'fills the name'", "'fills the first name'") })
    expectNeeds(root, ['THG-01.1'], 'modified')
    write(root, { 'e2e/pw.spec.ts': PW.replace("getByLabel('Name')", "getByLabel('Surname')") })
    expectNeeds(root, ['THG-01.1'], 'modified')
    // A step with a skip inside it is still a skip call added to the body.
    write(root, { 'e2e/pw.spec.ts': PW.replace("      await page.getByLabel('Name').fill('Ann')\n", "      test.skip()\n      await page.getByLabel('Name').fill('Ann')\n") })
    expectNeeds(root, ['THG-01.1'], 'modified')
    write(root, {
      'e2e/pw.spec.ts': PW.replace('    await expect(page).toHaveTitle(/Money/)\n', "    await expect(page).toHaveTitle(/Money/)\n    await test.step('looks around', async () => {\n      await page.mouse.move(1, 1)\n    })\n"),
    })
    expectNoCount(root)
  })

  it('test.use at the file level changed or removed counts for every tagged test of the file, one inside a describe only for its own', () => {
    const used = PW.replace("import { expect, test } from './helpers'\n", "import { expect, test } from './helpers'\n\ntest.use({ locale: 'de-DE' })\n")
    const root = repo({ 'e2e/pw.spec.ts': used })
    write(root, { 'e2e/pw.spec.ts': used.replace('de-DE', 'en-GB') })
    expectNeeds(root, ['THG-01.1'], 'modified')
    write(root, { 'e2e/pw.spec.ts': PW })
    expectNeeds(root, ['THG-01.1'], 'modified')
    // A tagged test outside the describe is not touched by a use() inside it.
    const two = `${PW}\ntest('THG-01.5 opens the settings', async ({ page }) => {\n  await page.goto('/settings')\n})\n`
    const both = repo({ 'e2e/pw.spec.ts': two })
    write(both, { 'e2e/pw.spec.ts': two.replace(GROUP, `${GROUP}  test.use({ locale: 'de-DE' })\n`) })
    expectNeeds(both, ['THG-01.1'], 'modified')
  })

  it('a describe skipped two levels above a tagged test counts for it, and so does a Playwright one', () => {
    const nested = `import { describe, expect, it } from 'vitest'

describe('outer', () => {
  describe('middle', () => {
    describe('inner', () => {
      it('THG-01.1 adds two numbers', () => {
        expect(1 + 2).toBe(3)
      })
    })
  })
})
`
    const root = repo({ 'src/n.spec.ts': nested })
    write(root, { 'src/n.spec.ts': nested.replace("describe('outer'", "describe.skip('outer'") })
    expectNeeds(root, ['THG-01.1'], 'modified')
    write(root, { 'src/n.spec.ts': nested.replace("describe('middle'", "describe.todo('middle'") })
    expectNeeds(root, ['THG-01.1'], 'modified')
    const pw = `import { expect, test } from './helpers'

test.describe('outer', () => {
  test.describe('middle', () => {
    test.describe('inner', () => {
      test('THG-01.1 opens the page', async ({ page }) => {
        await expect(page).toHaveTitle(/Money/)
      })
    })
  })
})
`
    const pwRoot = repo({ 'e2e/n.spec.ts': pw })
    write(pwRoot, { 'e2e/n.spec.ts': pw.replace("test.describe('outer'", "test.describe.fixme('outer'") })
    expectNeeds(pwRoot, ['THG-01.1'], 'modified')
    write(pwRoot, { 'e2e/n.spec.ts': pw.replace("test.describe('outer'", "test.describe.skip('outer'") })
    expectNeeds(pwRoot, ['THG-01.1'], 'modified')
  })

  it('a title that gains an ID and loses another counts for both old IDs, as retitled with the body unchanged and as deleted with it changed', () => {
    const root = repo({ 'src/a.spec.ts': A })
    const swapped = A.replace("'THG-01.2 THG-01.3 adds three numbers'", "'THG-01.2 THG-01.4 adds three numbers'")
    write(root, { 'src/a.spec.ts': swapped })
    expectNeeds(root, ['THG-01.2', 'THG-01.3'], 'retitled')
    write(root, { 'src/a.spec.ts': swapped.replace('toBe(6)', 'toBe(7)') })
    expectNeeds(root, ['THG-01.2', 'THG-01.3'], 'deleted')
  })

  it('a tagged test moved to another file while it gains an ID counts as deleted, with its body unchanged or edited; moved alone it does not', () => {
    const root = repo({ 'src/a.spec.ts': A })
    write(root, { 'src/a.spec.ts': A_WITHOUT_011, 'src/b.spec.ts': adding(true) })
    expectNoCount(root)
    const gained = adding(true).replace("'THG-01.1 adds", "'THG-01.1 THG-01.4 adds")
    write(root, { 'src/b.spec.ts': gained })
    expectNeeds(root, ['THG-01.1'], 'deleted')
    write(root, { 'src/b.spec.ts': gained.replace('toBe(3)', 'toBe(4)') })
    expectNeeds(root, ['THG-01.1'], 'deleted')
  })

  it("a number after an it.each table's callback is Vitest's timeout and does not count", () => {
    const each = `import { expect, it } from 'vitest'

it.each([[1, 2]])('THG-01.1 adds %i and %i', (a, b) => {
  expect(a + b).toBe(3)
})
`
    const root = repo({ 'src/each.spec.ts': each })
    write(root, { 'src/each.spec.ts': each.replace('toBe(3)\n})', 'toBe(3)\n}, 5000)') })
    expectNoCount(root)
  })
})
