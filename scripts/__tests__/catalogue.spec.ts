// @vitest-environment node
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { readAreas, readCatalogue } from '../stories/catalogue.mjs'

const made: string[] = []
afterEach(() => {
  for (const dir of made.splice(0)) rmSync(dir, { recursive: true, force: true })
})

const README = `| Prefix | File | Area | Holds | Not here |
|---|---|---|---|---|
| THG | [things.md](things.md) | Things | stuff | nothing |
| OTH | [others.md](others.md) | Other things | more | nothing |
`

const THINGS = `# Things

Prefix: THG
Mined: 2026-12-10
Sources: made up

## THG-01 First

- **THG-01.1** (calc) A plain rule.
  Example: one.
  Source: a.
- **THG-01.2** (screen) [gap] A gap.
  Example: two.
  Source: b.
- **THG-01.3** (data) [conflict] A conflict.
  Example: three.
  Source: c.
- **THG-01.4** (sync) [known defect] A defect.
  Example: four.
  Source: d. Defect: it breaks.
- **THG-01.5** (calc) [retired 2026-12-01: gone] Old.
  Example: five.
  Source: e.
- **THG-01.6** (calc) Missing a source.
  Example: six, see THG-09.1.

## Decided, not built yet

## Declined or undecided

## Gaps and conflicts

- THG-01.2, THG-01.3, THG-01.4.

## Boundary notes
`

/** A made-up stories folder holding README.md and things.md. */
function folder(): string {
  const dir = mkdtempSync(join(tmpdir(), 'catalogue-'))
  made.push(dir)
  mkdirSync(dir, { recursive: true })
  writeFileSync(join(dir, 'README.md'), README)
  writeFileSync(join(dir, 'things.md'), THINGS)
  return dir
}

describe('catalogue', () => {
  it("reads the areas table's prefixes and files", () => {
    expect(readAreas(README)).toEqual([
      { prefix: 'THG', file: 'things.md', area: 'Things' },
      { prefix: 'OTH', file: 'others.md', area: 'Other things' },
    ])
    const dir = folder()
    const catalogue = readCatalogue(dir, join(dir, 'README.md'))
    expect([...catalogue.prefixes]).toEqual(['THG', 'OTH'])
    expect(catalogue.areas.map((a) => a.file)).toEqual(['things.md', 'others.md'])
  })

  it('reads rules with level, marker and retired', () => {
    const dir = folder()
    const { rules } = readCatalogue(dir, join(dir, 'README.md'))
    expect(rules.map((r) => [r.id, r.story, r.level, r.marker, r.file, r.line])).toEqual([
      ['THG-01.1', 'THG-01', 'calc', '', 'things.md', 9],
      ['THG-01.2', 'THG-01', 'screen', 'gap', 'things.md', 12],
      ['THG-01.3', 'THG-01', 'data', 'conflict', 'things.md', 15],
      ['THG-01.4', 'THG-01', 'sync', 'known defect', 'things.md', 18],
      ['THG-01.5', 'THG-01', 'calc', 'retired', 'things.md', 21],
      ['THG-01.6', 'THG-01', 'calc', '', 'things.md', 24],
    ])
  })

  it('check-stories output is unchanged', () => {
    const dir = folder()
    let out = ''
    let status = 0
    try {
      out = execFileSync('node', ['scripts/check-stories.mjs', '--dir', dir], { encoding: 'utf8' })
    } catch (e) {
      const err = e as { stdout: string; status: number }
      out = err.stdout
      status = err.status
    }
    // What the script printed for this folder before its parsing moved to scripts/stories/catalogue.mjs.
    expect(out).toBe(
      [
        'things.md:24: THG-01.6: no "  Source:" line after the rule',
        'things.md:25: warning: THG-09.1 names no existing rule',
        'things.md: 1 stories, 6 rules (calc 3, data 1, screen 1, sync 1), 1 gaps, 1 conflicts, 1 known defects, 1 retired',
        'total: 1 files, 1 stories, 6 rules, 1 gaps, 1 conflicts, 1 known defects, 1 retired; 1 errors, 1 warnings',
        '',
      ].join('\n'),
    )
    expect(status).toBe(1)
  })
})
