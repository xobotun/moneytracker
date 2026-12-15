// The story coverage report: which rules of the catalogue (`docs/stories/`) a test names in its
// title (design: docs/plans/2026-12-10-stories-build-design.md §3.3). It only reports.
//
//   node scripts/story-coverage.mjs [--area ACCT] [--json] [--root <repo root>]
//
// Per area: the live rules, those named by at least one test (with the test files), those named
// by none (with their level), the `[known defect]` rules that have a test (expected to fail until
// the fix), and tests naming an unknown ID or a `[retired]` one. Also the number of tests read and
// of dynamic titles. Exit 0, or 1 when a spec file does not parse (the file is named).

import { readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { readCatalogue } from './stories/catalogue.mjs'
import { listSpecFiles, readSpec } from './stories/testTitles.mjs'

/**
 * @typedef {{ id: string, level: string, marker: string, files: string[] }} RuleCoverage
 * @typedef {{ id: string, kind: 'unknown' | 'retired', tests: { file: string, line: number }[] }} BadId
 * @typedef {{ prefix: string, area: string, file: string, live: number, named: RuleCoverage[],
 *   unnamed: RuleCoverage[], knownDefectsTested: RuleCoverage[], badIds: BadId[] }} AreaCoverage
 * @typedef {{ testsRead: number, specFiles: number, dynamic: { file: string, line: number }[],
 *   parseErrors: string[], areas: AreaCoverage[] }} Coverage
 */

/**
 * @param {string} root the repository root
 * @param {{ area?: string }} [options] `area`: only this prefix's lists
 * @returns {Coverage}
 */
export function coverage(root, options = {}) {
  const dir = join(root, 'docs', 'stories')
  const { areas, prefixes, rules } = readCatalogue(dir, join(dir, 'README.md'))
  const files = listSpecFiles(root)

  /** @type {Map<string, Set<string>>} rule ID to the spec files naming it */
  const named = new Map()
  /** @type {Map<string, { file: string, line: number }[]>} */
  const namedAt = new Map()
  /** @type {{ file: string, line: number }[]} */
  const dynamic = []
  /** @type {string[]} */
  const parseErrors = []
  let testsRead = 0
  for (const file of files) {
    const read = readSpec(readFileSync(join(root, file), 'utf8'), file, prefixes)
    parseErrors.push(...read.parseErrors)
    for (const line of read.dynamic) dynamic.push({ file, line })
    testsRead += read.tests.length
    for (const t of read.tests)
      for (const id of t.ids) {
        if (!named.has(id)) named.set(id, new Set())
        named.get(id)?.add(file)
        const at = namedAt.get(id) ?? []
        at.push({ file, line: t.line })
        namedAt.set(id, at)
      }
  }

  const ruleById = new Map(rules.map((r) => [r.id, r]))
  const selected = areas.filter((a) => !options.area || a.prefix === options.area)
  /** @type {AreaCoverage[]} */
  const out = selected.map((a) => {
    const mine = rules.filter((r) => r.id.startsWith(`${a.prefix}-`))
    /** @param {typeof mine[number]} r @returns {RuleCoverage} */
    const cover = (r) => ({ id: r.id, level: r.level, marker: r.marker, files: [...(named.get(r.id) ?? [])].sort() })
    const live = mine.filter((r) => r.marker !== 'retired').map(cover)
    /** @type {BadId[]} */
    const badIds = []
    for (const [id, tests] of [...namedAt].sort(([x], [y]) => x.localeCompare(y))) {
      if (!id.startsWith(`${a.prefix}-`)) continue
      const rule = ruleById.get(id)
      if (!rule) badIds.push({ id, kind: 'unknown', tests })
      else if (rule.marker === 'retired') badIds.push({ id, kind: 'retired', tests })
    }
    return {
      prefix: a.prefix,
      area: a.area,
      file: a.file,
      live: live.length,
      named: live.filter((r) => r.files.length > 0),
      unnamed: live.filter((r) => r.files.length === 0),
      knownDefectsTested: live.filter((r) => r.marker === 'known defect' && r.files.length > 0),
      badIds,
    }
  })
  return { testsRead, specFiles: files.length, dynamic, parseErrors, areas: out }
}

/**
 * @param {Coverage} c
 * @returns {string}
 */
export function formatCoverage(c) {
  /** @type {string[]} */
  const lines = []
  for (const a of c.areas) {
    lines.push(`${a.prefix} ${a.area} (${a.file}): ${a.live} live rules, ${a.named.length} named by a test, ${a.unnamed.length} by none`)
    lines.push(`  named:${a.named.length === 0 ? ' none' : ''}`)
    for (const r of a.named) lines.push(`    ${r.id} ${r.files.join(', ')}`)
    lines.push(`  not named:${a.unnamed.length === 0 ? ' none' : ''}`)
    for (const r of a.unnamed) lines.push(`    ${r.id} (${r.level})${r.marker ? ` [${r.marker}]` : ''}`)
    lines.push(`  known defects with a test:${a.knownDefectsTested.length === 0 ? ' none' : ''}`)
    for (const r of a.knownDefectsTested) lines.push(`    ${r.id} ${r.files.join(', ')}`)
    lines.push(`  unknown or retired IDs in titles:${a.badIds.length === 0 ? ' none' : ''}`)
    for (const b of a.badIds)
      lines.push(`    ${b.id} (${b.kind}) ${b.tests.map((t) => `${t.file}:${t.line}`).join(', ')}`)
  }
  lines.push(
    `read ${c.testsRead} tests in ${c.specFiles} spec files; ${c.dynamic.length} dynamic titles; ${c.parseErrors.length} parse errors`,
  )
  for (const e of c.parseErrors) lines.push(`parse error: ${e}`)
  return lines.join('\n')
}

/**
 * The command line, run in the process: the tests call it instead of starting a Node process each.
 * @param {string[]} argv
 * @returns {number} the exit code
 */
export function main(argv) {
  let root = resolve(fileURLToPath(new URL('..', import.meta.url)))
  /** @type {string | undefined} */
  let area
  let json = false
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]
    if (arg === '--area') area = argv[++i]
    else if (arg === '--root') root = resolve(argv[++i] ?? '')
    else if (arg === '--json') json = true
    else {
      console.log(`error: unknown argument ${arg}`)
      return 1
    }
  }
  const c = coverage(root, area ? { area } : {})
  if (area && c.areas.length === 0) {
    console.log(`error: ${area} is no prefix of the areas table`)
    return 1
  }
  console.log(json ? JSON.stringify(c, null, 2) : formatCoverage(c))
  return c.parseErrors.length > 0 ? 1 : 0
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url))
  process.exitCode = main(process.argv.slice(2))
