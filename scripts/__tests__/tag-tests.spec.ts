// @vitest-environment node
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { formatResult, tagTests } from '../stories/tag-tests.mjs'

const made: string[] = []
afterEach(() => {
  for (const dir of made.splice(0)) rmSync(dir, { recursive: true, force: true })
})

const README = `| Prefix | File | Area | Holds | Not here |
|---|---|---|---|---|
| THG | [things.md](things.md) | Things | stuff | nothing |
`

function story(rules: [number, string][]): string {
  const list = rules
    .map(
      ([n, marker]) =>
        `- **THG-01.${n}** (calc)${marker ? ` ${marker}` : ''} Rule ${n}.\n  Example: e.\n  Source: s.${marker === '[known defect]' ? ' Defect: d.' : ''}\n`,
    )
    .join('')
  return `# THG\n\nPrefix: THG\nMined: 2026-12-10\nSources: made up\n\n## THG-01 Story\n\n${list}\n## Decided, not built yet\n\n## Declined or undecided\n\n## Gaps and conflicts\n\n## Boundary notes\n`
}

/** Rows are [rule, status, tests cell]. */
function coverage(rows: [string, string, string][]): string {
  const body = rows
    .map(([id, status, tests]) => `| ${id} | ${status} | calc | ${tests} | src/x.ts:1 |  |`)
    .join('\n')
  return `# THG coverage\n\n| Rule | Status | Level | Tests | Code | Note |\n|---|---|---|---|---|---|\n${body}\n`
}

function repo(rows: [string, string, string][], spec: string): string {
  const root = mkdtempSync(join(tmpdir(), 'tag-tests-'))
  made.push(root)
  const files: Record<string, string> = {
    'docs/stories/README.md': README,
    'docs/stories/things.md': story([
      [1, ''],
      [2, ''],
      [3, '[gap]'],
      [4, ''],
      [5, ''],
    ]),
    'docs/stories/coverage/things.md': coverage(rows),
    'src/a.spec.ts': spec,
  }
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true })
    writeFileSync(join(root, path), text)
  }
  return root
}
const read = (root: string) => readFileSync(join(root, 'src/a.spec.ts'), 'utf8')
const cite = (title: string) => `\`src/a.spec.ts\` › "${title}"`

describe('tag-tests', () => {
  it('tags a cited test with its rule', () => {
    const root = repo(
      [['THG-01.1', 'tested', cite('does a')]],
      `it('does a', () => {})\nit('other', () => {})\n`,
    )
    const r = tagTests(root, { areas: ['THG'] })
    expect(r.tagged).toBe(1)
    expect(read(root)).toBe(`it('THG-01.1 does a', () => {})\nit('other', () => {})\n`)
  })

  it('adds a second rule after an ID already there', () => {
    const root = repo(
      [
        ['THG-01.2', 'partly', cite('does a')],
        ['THG-01.1', 'tested', cite('does a')],
      ],
      `it('THG-01.4 does a', () => {})\n`,
    )
    tagTests(root, { areas: ['THG'] })
    expect(read(root)).toBe(`it('THG-01.4 THG-01.1 THG-01.2 does a', () => {})\n`)
  })

  it('skips differs rows and marked rules', () => {
    const root = repo(
      [
        ['THG-01.1', 'differs', cite('does a')],
        ['THG-01.3', 'tested', cite('does b')],
        ['THG-01.2', 'untested', 'none'],
      ],
      `it('does a', () => {})\nit('does b', () => {})\n`,
    )
    const r = tagTests(root, { areas: ['THG'] })
    expect(r.tagged).toBe(0)
    expect(r.skippedByStatus.map((s) => s.rule)).toEqual(['THG-01.1'])
    expect(read(root)).toBe(`it('does a', () => {})\nit('does b', () => {})\n`)
  })

  it('keeps single quotes, double quotes and template literals valid', () => {
    const root = repo(
      [
        ['THG-01.1', 'tested', `${cite('single')}, "double", "tpl"`],
        ['THG-01.2', 'app: it counts', cite('quoted "x" inside')],
      ],
      `it('single', () => {})\nit("double", () => {})\ntest(\`tpl\`, () => {})\nit('quoted "x" inside', () => {})\n`,
    )
    tagTests(root, { areas: ['THG'] })
    expect(read(root)).toBe(
      `it('THG-01.1 single', () => {})\nit("THG-01.1 double", () => {})\ntest(\`THG-01.1 tpl\`, () => {})\nit('THG-01.2 quoted "x" inside', () => {})\n`,
    )
  })

  it('reports a citation not found and one matching two tests, and tags neither', () => {
    const root = repo(
      [
        ['THG-01.1', 'tested', cite('missing')],
        ['THG-01.2', 'tested', cite('twice')],
      ],
      `describe('x', () => { it('twice', () => {}) })\ndescribe('y', () => { it('twice', () => {}) })\n`,
    )
    const r = tagTests(root, { areas: ['THG'] })
    expect(r.tagged).toBe(0)
    expect(r.notFound.map((n) => n.title)).toEqual(['missing'])
    expect(r.ambiguous.map((n) => n.title)).toEqual(['twice'])
  })

  it('changes nothing outside the title literals', () => {
    const spec = `// a comment 'does a'\nconst s = 'does a'\nit('does a', () => {\n  expect('does a').toBe('does a')\n})\n`
    const root = repo([['THG-01.1', 'tested', cite('does a')]], spec)
    tagTests(root, { areas: ['THG'] })
    expect(read(root)).toBe(spec.replace(`it('does a'`, `it('THG-01.1 does a'`))
  })

  it('a second run tags nothing', () => {
    const root = repo([['THG-01.1', 'tested', cite('does a')]], `it('does a', () => {})\n`)
    expect(tagTests(root, { areas: ['THG'] }).tagged).toBe(1)
    const after = read(root)
    const second = tagTests(root, { areas: ['THG'] })
    expect(second.tagged).toBe(0)
    expect(second.notFound).toEqual([])
    expect(read(root)).toBe(after)
  })

  it('leaves excluded paths and dry runs alone', () => {
    const root = repo([['THG-01.1', 'tested', cite('does a')]], `it('does a', () => {})\n`)
    expect(tagTests(root, { areas: ['THG'], exclude: ['src/'] }).tagged).toBe(0)
    expect(tagTests(root, { areas: ['THG'], dryRun: true }).tagged).toBe(1)
    expect(read(root)).toBe(`it('does a', () => {})\n`)
  })
  it('leaves a title that already has the ID alone and merges a new one into it', () => {
    const root = repo(
      [
        ['THG-01.1', 'tested', cite('does a')],
        ['THG-01.2', 'tested', cite('does b')],
      ],
      `it('THG-01.1 does a', () => {})\nit('THG-01.1 does b', () => {})\n`,
    )
    const r = tagTests(root, { areas: ['THG'] })
    expect(r.tagged).toBe(1)
    expect(r.notFound).toEqual([])
    expect(read(root)).toBe(
      `it('THG-01.1 does a', () => {})\nit('THG-01.1 THG-01.2 does b', () => {})\n`,
    )
  })

  it('tags it.each and test.each titles, and a template literal with a substitution', () => {
    const root = repo(
      [
        ['THG-01.1', 'tested', `${cite('adds %s')}, "subtracts %s"`],
        ['THG-01.2', 'tested', cite('works for ${x}')],
      ],
      `it.each([1, 2])('adds %s', () => {})\ntest.each([1])("subtracts %s", () => {})\nit(\`works for \${x}\`, () => {})\n`,
    )
    const r = tagTests(root, { areas: ['THG'] })
    expect(r.notFound).toEqual([])
    expect(read(root)).toBe(
      `it.each([1, 2])('THG-01.1 adds %s', () => {})\ntest.each([1])("THG-01.1 subtracts %s", () => {})\nit(\`THG-01.2 works for \${x}\`, () => {})\n`,
    )
  })

  it('ignores a citation that names a line and no title, tagging nothing and not failing', () => {
    const root = repo(
      [['THG-01.1', 'tested', '`src/a.spec.ts` (lines 1-2); `src/a.spec.ts:999`']],
      `it('does a', () => {})\n`,
    )
    const r = tagTests(root, { areas: ['THG'] })
    expect(r.tagged).toBe(0)
    expect(r.notFound).toEqual([])
    expect(read(root)).toBe(`it('does a', () => {})\n`)
  })

  it('lists a citation with no quoted title, with its count, instead of ignoring it', () => {
    const root = repo(
      [
        ['THG-01.1', 'tested', '`src/a.spec.ts` (lines 1-2); `src/a.spec.ts:999`, `src/b.spec.ts`'],
        ['THG-01.2', 'tested', `${cite('does a')}; \`src/b.spec.ts\``],
      ],
      `it('does a', () => {})\n`,
    )
    const r = tagTests(root, { areas: ['THG'] })
    expect(r.untitled).toEqual([
      { file: 'src/a.spec.ts', text: '(lines 1-2)', rules: ['THG-01.1'] },
      { file: 'src/a.spec.ts', text: ':999', rules: ['THG-01.1'] },
      { file: 'src/b.spec.ts', text: '(no title)', rules: ['THG-01.1', 'THG-01.2'] },
    ])
    const out = formatResult(r, true)
    expect(out).toContain('cited without a title: 3')
    expect(out).toContain('  cited without a title: src/a.spec.ts › (lines 1-2) (THG-01.1)')
    expect(out).toContain('  cited without a title: src/b.spec.ts › (no title) (THG-01.1 THG-01.2)')
    expect(r.tagged).toBe(1) // the cited title is still tagged
  })

  it('writes the IDs of several citations of one test once, in catalogue order, single-spaced', () => {
    const root = repo(
      [
        ['THG-01.5', 'tested', `${cite('does a')}, "does a"`],
        ['THG-01.1', 'partly', cite('does a')],
        ['THG-01.4', 'defect fixed', cite('does a')],
      ],
      `it('does a', () => {})\n`,
    )
    const r = tagTests(root, { areas: ['THG'] })
    expect(r.tagged).toBe(1)
    expect(read(root)).toBe(`it('THG-01.1 THG-01.4 THG-01.5 does a', () => {})\n`)
  })

  it('never edits a file under an excluded prefix and still tags the others', () => {
    const root = repo(
      [['THG-01.1', 'tested', `${cite('does a')}; \`src/skip/b.spec.ts\` › "does b"`]],
      `it('does a', () => {})\n`,
    )
    mkdirSync(join(root, 'src/skip'), { recursive: true })
    writeFileSync(join(root, 'src/skip/b.spec.ts'), `it('does b', () => {})\n`)
    const r = tagTests(root, { areas: ['THG'], exclude: ['src/skip'] })
    expect(r.tagged).toBe(1)
    expect(r.excluded).toBe(1)
    expect(read(root)).toBe(`it('THG-01.1 does a', () => {})\n`)
    expect(readFileSync(join(root, 'src/skip/b.spec.ts'), 'utf8')).toBe(`it('does b', () => {})\n`)
    expect(tagTests(root, { areas: ['THG'], include: ['src/a'] }).tagged).toBe(0)
  })

  it('a dry run counts what it would tag and writes nothing', () => {
    const rows: [string, string, string][] = [['THG-01.1', 'tested', cite('does a')]]
    const root = repo(rows, `it('does a', () => {})\n`)
    const dry = tagTests(root, { areas: ['THG'], dryRun: true })
    expect(dry.files).toEqual(['src/a.spec.ts'])
    expect(read(root)).toBe(`it('does a', () => {})\n`)
    expect(tagTests(root, { areas: ['THG'] }).tagged).toBe(dry.tagged)
  })

  it('tags the one test whose title starts with a citation cut short, and reports a short one that fits two', () => {
    const root = repo(
      [
        ['THG-01.1', 'tested', cite('does a long')],
        ['THG-01.2', 'tested', cite('does b')],
      ],
      `it('does a long thing', () => {})\nit('does b one', () => {})\nit('does b two', () => {})\n`,
    )
    const r = tagTests(root, { areas: ['THG'] })
    expect(r.tagged).toBe(1)
    expect(r.ambiguous.map((n) => n.title)).toEqual(['does b'])
    expect(read(root)).toBe(
      `it('THG-01.1 does a long thing', () => {})\nit('does b one', () => {})\nit('does b two', () => {})\n`,
    )
  })
})
