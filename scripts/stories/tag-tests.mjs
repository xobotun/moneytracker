// Tags the existing tests with the rule IDs a coverage snapshot cites for them (design:
// docs/plans/2026-12-10-stories-build-design.md §3.1).
//
//   node scripts/stories/tag-tests.mjs --areas ACCT,TZ [--include <path prefix>]…
//     [--exclude <path prefix>]… [--dry-run] [--root <repo root>]
//
// Reads each area's coverage file (`docs/stories/coverage/<area file>`) and the citations
// `<path> › "<title>"` of its Tests column. It tags the cited tests of rows whose status is
// `tested`, `partly` or `defect fixed`, and of `app: …` rows, unless the rule is marked
// [gap], [conflict], [known defect] or [retired …] in the catalogue or the title has the ID.
// The IDs go right after the title literal's opening quote, in catalogue order, after any IDs
// already there. Nothing outside a title literal changes.

import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { readCatalogue } from './catalogue.mjs'
import { readSpec } from './testTitles.mjs'

/**
 * @typedef {{ tagged: number, files: string[], notFound: { file: string, title: string, rules: string[] }[],
 *   ambiguous: { file: string, title: string, rules: string[], lines: number[] }[],
 *   skippedByStatus: { rule: string, status: string }[], excluded: number,
 *   untitled: { file: string, text: string, rules: string[] }[] }} TagResult
 */

const TAGGED_STATUS = /^(tested|partly|defect fixed)\b/
const CITATION_RE = /`([^`]+\.spec\.ts)` › /g
/** A spec file in backticks, with its line numbers if any, and not followed by `›` (so no quoted title follows). */
const UNTITLED_RE = /`([^`:]+\.spec\.ts)(:[\d,-]+)?`(?! › )([^;,|`]*)/g

/**
 * The citations of one Tests cell that name a spec file and no quoted title (`path:12`, `path (lines 1-2)`,
 * a bare path): nothing can be tagged from them, so they are listed instead of being ignored.
 * @param {string} cell
 * @returns {{ file: string, text: string }[]}
 */
export function untitledCitationsOf(cell) {
  return [...cell.matchAll(UNTITLED_RE)].map((m) => ({
    file: m[1] ?? '',
    text: `${m[2] ?? ''}${m[3] ?? ''}`.trim() || '(no title)',
  }))
}

/**
 * The citations of one Tests cell: each path followed by `›` and quoted titles separated by
 * commas. A title may hold quotes of its own, so a closing quote is a quote not followed by
 * another quote and followed by the end, `,`, `;`, `)` or a space; of the candidates the first
 * whose text names a test of the file wins (see `pick`).
 * @param {string} cell
 * @param {(file: string, text: string) => string | null} resolveTitle the cited text to the title it names, or null
 * @returns {{ file: string, title: string }[]}
 */
export function citationsOf(cell, resolveTitle) {
  /** @type {{ file: string, title: string }[]} */
  const out = []
  /** @type {{ file: string, from: number }[]} */
  const heads = []
  for (const m of cell.matchAll(CITATION_RE)) heads.push({ file: m[1] ?? '', from: (m.index ?? 0) + m[0].length })
  heads.forEach((h, i) => {
    const end = i + 1 < heads.length ? cell.lastIndexOf('`', (heads[i + 1]?.from ?? 0) - 1) : cell.length
    const seg = cell.slice(h.from, end)
    let pos = 0
    for (;;) {
      const open = seg.indexOf('"', pos)
      if (open < 0) break
      const cands = []
      for (let j = open + 1; j < seg.length; j++) {
        if (seg[j] !== '"' || seg[j + 1] === '"') continue
        const next = seg[j + 1]
        if (next === undefined || next === ',' || next === ';' || next === ')' || next === ' ') cands.push(j)
      }
      /** @type {{ title: string, at: number } | null} */
      let found = null
      for (const j of cands) {
        const title = resolveTitle(h.file, seg.slice(open + 1, j))
        if (title !== null) {
          found = { title: seg.slice(open + 1, j), at: j }
          break
        }
      }
      if (!found) {
        const j = cands[0]
        if (j === undefined) break
        found = { title: seg.slice(open + 1, j), at: j }
      }
      out.push({ file: h.file, title: found.title })
      pos = found.at + 1
    }
  })
  return out
}

/**
 * @param {string[]} argv
 * @returns {{ areas: string[], include: string[], exclude: string[], dryRun: boolean, root: string | null } | string}
 */
export function parseArgs(argv) {
  const opts = { areas: /** @type {string[]} */ ([]), include: /** @type {string[]} */ ([]), exclude: /** @type {string[]} */ ([]), dryRun: false, root: /** @type {string | null} */ (null) }
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    if (a === '--areas') opts.areas = (argv[++i] ?? '').split(',').filter(Boolean)
    else if (a === '--include') opts.include.push(argv[++i] ?? '')
    else if (a === '--exclude') opts.exclude.push(argv[++i] ?? '')
    else if (a === '--dry-run') opts.dryRun = true
    else if (a === '--root') opts.root = resolve(argv[++i] ?? '')
    else return `unknown argument ${a}`
  }
  if (opts.areas.length === 0) return 'give --areas <PREFIX,PREFIX>'
  return opts
}

/**
 * @param {string} root
 * @param {{ areas: string[], include?: string[], exclude?: string[], dryRun?: boolean }} opts
 * @returns {TagResult}
 */
export function tagTests(root, opts) {
  specCache.clear()
  const dir = join(root, 'docs', 'stories')
  const { areas, prefixes, rules } = readCatalogue(dir, join(dir, 'README.md'))
  const order = new Map(rules.map((r, i) => [r.id, i]))
  const marker = new Map(rules.map((r) => [r.id, r.marker]))
  const include = opts.include ?? []
  const exclude = opts.exclude ?? []
  /** @param {string} file */
  const wanted = (file) =>
    (include.length === 0 || include.some((p) => file.startsWith(p))) && !exclude.some((p) => file.startsWith(p))

  /** @type {TagResult} */
  const result = { tagged: 0, files: [], notFound: [], ambiguous: [], skippedByStatus: [], excluded: 0, untitled: [] }
  /** @type {Map<string, Map<string, Set<string>>>} file to cited title to rules */
  const wants = new Map()
  for (const prefix of opts.areas) {
    const area = areas.find((a) => a.prefix === prefix)
    if (!area) throw new Error(`${prefix} is no prefix of the areas table`)
    const covPath = join(dir, 'coverage', area.file)
    if (!existsSync(covPath)) throw new Error(`no coverage file ${covPath}`)
    for (const line of readFileSync(covPath, 'utf8').split('\n')) {
      const cells = line.split('|').map((c) => c.trim())
      const id = cells[1] ?? ''
      if (!new RegExp(`^${prefix}-\\d{2}\\.\\d+$`).test(id)) continue
      const status = cells[2] ?? ''
      const isApp = status.startsWith('app:')
      if (!isApp && !TAGGED_STATUS.test(status)) {
        if (/^(differs|defect confirmed)\b/.test(status)) result.skippedByStatus.push({ rule: id, status })
        continue
      }
      if (marker.get(id) !== '' || !order.has(id)) continue
      const cell = cells[4] ?? ''
      for (const u of untitledCitationsOf(cell)) {
        const same = result.untitled.find((x) => x.file === u.file && x.text === u.text)
        if (same) same.rules.push(id)
        else result.untitled.push({ ...u, rules: [id] })
      }
      for (const c of citationsOf(cell, (f, t) => (specTitleMatches(root, prefixes, f, t) ? t : null))) {
        if (!wanted(c.file)) {
          result.excluded++
          continue
        }
        const byTitle = wants.get(c.file) ?? new Map()
        const set = byTitle.get(c.title) ?? new Set()
        set.add(id)
        byTitle.set(c.title, set)
        wants.set(c.file, byTitle)
      }
    }
  }

  for (const [file, byTitle] of wants) {
    const path = join(root, file)
    if (!existsSync(path)) {
      for (const [title, set] of byTitle) result.notFound.push({ file, title, rules: [...set] })
      continue
    }
    const source = readFileSync(path, 'utf8')
    const read = readSpec(source, file, prefixes)
    /** @type {Map<number, { t: (typeof read.tests)[number], rules: Set<string> }>} */
    const perTest = new Map()
    for (const [title, set] of byTitle) {
      const hits = matchTests(read.tests, title)
      const ruleIds = [...set].sort((x, y) => (order.get(x) ?? 0) - (order.get(y) ?? 0))
      if (hits.length === 0) result.notFound.push({ file, title, rules: ruleIds })
      else if (hits.length > 1)
        result.ambiguous.push({ file, title, rules: ruleIds, lines: hits.map((t) => t.line) })
      else {
        const t = /** @type {(typeof read.tests)[number]} */ (hits[0])
        const entry = perTest.get(t.titleStart) ?? { t, rules: new Set() }
        for (const r of ruleIds) entry.rules.add(r)
        perTest.set(t.titleStart, entry)
      }
    }
    /** @type {{ at: number, text: string }[]} */
    const edits = []
    for (const { t, rules: ids } of perTest.values()) {
      const add = [...ids].filter((r) => !t.ids.includes(r)).sort((x, y) => (order.get(x) ?? 0) - (order.get(y) ?? 0))
      if (add.length === 0) continue
      if (t.ids.length > 0) edits.push({ at: t.titleStart + 1 + t.ids.join(' ').length, text: ` ${add.join(' ')}` })
      else edits.push({ at: t.titleStart + 1, text: `${add.join(' ')} ` })
    }
    edits.sort((x, y) => y.at - x.at)
    let out = source
    for (const e of edits) out = out.slice(0, e.at) + e.text + out.slice(e.at)
    if (edits.length > 0) {
      result.tagged += edits.length
      result.files.push(file)
      if (!opts.dryRun) writeFileSync(path, out)
    }
  }
  return result
}

/** @type {Map<string, ReturnType<typeof readSpec> | null>} */
const specCache = new Map()
/**
 * @param {string} root @param {Set<string>} prefixes @param {string} file
 */
function readCached(root, prefixes, file) {
  const key = `${root}\0${file}`
  if (!specCache.has(key)) {
    const p = join(root, file)
    specCache.set(key, existsSync(p) ? readSpec(readFileSync(p, 'utf8'), file, prefixes) : null)
  }
  return specCache.get(key) ?? null
}
/** @param {string} root @param {Set<string>} prefixes @param {string} file @param {string} text */
function specTitleMatches(root, prefixes, file, text) {
  const read = readCached(root, prefixes, file)
  return read ? matchTests(read.tests, text).length > 0 : false
}

/**
 * The tests whose title, without its leading IDs, is the cited text; failing that, those whose
 * title starts with it (a citation may be cut short).
 * @template {{ title: string, ids: string[] }} T
 * @param {T[]} tests
 * @param {string} cited
 * @returns {T[]}
 */
function matchTests(tests, cited) {
  /** @param {T} t */
  const bare = (t) => (t.ids.length > 0 ? t.title.slice(t.ids.join(' ').length + 1) : t.title)
  const exact = tests.filter((t) => bare(t) === cited)
  if (exact.length > 0) return exact
  return tests.filter((t) => bare(t).startsWith(cited))
}

/** @param {TagResult} r @param {boolean} dryRun */
export function formatResult(r, dryRun) {
  /** @type {string[]} */
  const lines = [`${dryRun ? 'would tag' : 'tagged'} ${r.tagged} tests in ${r.files.length} files`]
  for (const f of r.files) lines.push(`  ${f}`)
  lines.push(`citations not found: ${r.notFound.length}`)
  for (const n of r.notFound) lines.push(`  ${n.file} › "${n.title}" (${n.rules.join(' ')})`)
  lines.push(`citations matching several tests: ${r.ambiguous.length}`)
  for (const n of r.ambiguous) lines.push(`  ${n.file} › "${n.title}" (${n.rules.join(' ')}) lines ${n.lines.join(', ')}`)
  lines.push(`rows skipped by status: ${r.skippedByStatus.length}`)
  for (const s of r.skippedByStatus) lines.push(`  ${s.rule} ${s.status}`)
  lines.push(`citations in excluded or unselected files: ${r.excluded}`)
  lines.push(`cited without a title: ${r.untitled.length}`)
  for (const n of r.untitled) lines.push(`  cited without a title: ${n.file} › ${n.text} (${n.rules.join(' ')})`)
  return lines.join('\n')
}

/** @param {string[]} argv */
function main(argv) {
  const opts = parseArgs(argv)
  if (typeof opts === 'string') {
    console.log(`error: ${opts}`)
    return 1
  }
  const root = opts.root ?? resolve(fileURLToPath(new URL('../..', import.meta.url)))
  try {
    console.log(formatResult(tagTests(root, opts), opts.dryRun))
  } catch (e) {
    console.log(`error: ${e instanceof Error ? e.message : String(e)}`)
    return 1
  }
  return 0
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url))
  process.exitCode = main(process.argv.slice(2))
