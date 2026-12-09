// Format check of the user-story catalogue `docs/stories/` (contract: docs/stories/README.md,
// "Areas", "A file", "Rules for writing"). Not part of the gate yet.
//
//   node scripts/check-stories.mjs [file] [--dir <stories folder>] [--readme <README path>]
//
// Every `*.md` in the folder except README.md is read (so IDs are unique across the catalogue and
// cross-references can be resolved); with a `file` only that file's problems are reported.
// Errors fail the run (exit 1), warnings do not. Checked per file:
// - it is in README's areas table and its `Prefix:` header matches; `Prefix:`, `Mined:`, `Sources:` exist;
// - story headings `## <PREFIX>-<NN> <title>`: two digits, unique, the file's prefix;
// - rule lines `- **<PREFIX>-<NN>.<n>** (<level>) [marker] text`: the NN is the story they sit under,
//   IDs unique across the catalogue, marker `[gap]`, `[conflict]`, `[known defect]` (with a `  Defect:` line after Source, or `Defect:` in it) or `[retired YYYY-MM-DD: why]`;
// - each rule is followed by `  Example:` and then `  Source:` (two-space indent);
// - the end sections `## Decided, not built yet`, `## Declined or undecided`, `## Gaps and conflicts`,
//   `## Boundary notes`, in this order, and
//   the gaps list naming exactly the rules marked `[gap]`, `[conflict]` or `[known defect]`;
// - (warning) an ID naming a known prefix but no existing story or rule.

import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { basename, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

/**
 * @typedef {{ file: string, line: number, level: 'error' | 'warning', message: string }} Problem
 * @typedef {{ id: string, line: number, level: string, marker: string }} Rule
 * @typedef {{ name: string, prefix: string | null, stories: Map<string, number>, rules: Rule[], problems: Problem[], refs: { line: number, token: string }[] }} Parsed
 */

const LISTED = ['gap', 'conflict', 'known defect']
const LEVELS = ['calc', 'data', 'screen', 'sync']
const END_SECTIONS = [
  'Decided, not built yet',
  'Declined or undecided',
  'Gaps and conflicts',
  'Boundary notes',
]
const RULE_RE =
  /^- \*\*([A-Z]{2,6})-(\d{2})\.(\d+)\*\* \((calc|data|screen|sync)\)(?: (\[gap\]|\[conflict\]|\[known defect\]|\[retired \d{4}-\d{2}-\d{2}: [^\]]+\]))?(?! \[)(?: .*)?$/
const RULE_LIKE_RE = /^- \*\*[A-Z]{2,6}-/
const ID_RE = /\b([A-Z]{2,6})-(\d{2})(\.\d+)?\b/g

/**
 * @param {string[]} argv
 * @returns {{ dir: string, readme: string, file: string | null }}
 */
function parseArgs(argv) {
  const root = resolve(fileURLToPath(new URL('..', import.meta.url)))
  let dir = join(root, 'docs', 'stories')
  /** @type {string | null} */
  let readme = null
  /** @type {string | null} */
  let file = null
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i] ?? ''
    if (arg === '--dir') dir = resolve(argv[++i] ?? '')
    else if (arg === '--readme') readme = resolve(argv[++i] ?? '')
    else file = resolve(arg)
  }
  return { dir, readme: readme ?? join(dir, 'README.md'), file }
}

/**
 * The areas table: file name to prefix.
 * @param {string} readmePath
 * @returns {Map<string, string>}
 */
function readAreas(readmePath) {
  /** @type {Map<string, string>} */
  const areas = new Map()
  if (!existsSync(readmePath)) return areas
  for (const line of readFileSync(readmePath, 'utf8').split('\n')) {
    const m = /^\|\s*([A-Z]{2,6})\s*\|\s*\[[^\]]+\]\(([^)]+)\)/.exec(line)
    if (m?.[1] && m[2]) areas.set(m[2], m[1])
  }
  return areas
}

/**
 * @param {string} name
 * @param {string} text
 * @param {Map<string, string>} areas
 * @returns {Parsed}
 */
function parseFile(name, text, areas) {
  const lines = text.split('\n')
  /** @type {Parsed} */
  const out = { name, prefix: null, stories: new Map(), rules: [], problems: [], refs: [] }
  /** @param {number} line @param {string} message @param {'error' | 'warning'} [level] */
  const report = (line, message, level = 'error') =>
    out.problems.push({ file: name, line, level, message })

  const expected = areas.get(name)
  if (!areas.has(name)) report(1, `file is not listed in README's areas table`)

  /** @type {Set<string>} */
  const seenEnd = new Set()
  /** @type {{ title: string, line: number }[]} */
  const endOrder = []
  /** @type {string | null} */
  let section = null
  /** @type {string | null} */
  let story = null
  let sawStory = false
  /** @type {Map<string, string>} header line values */
  const header = new Map()
  /** @type {Map<string, number>} */
  const gapMentions = new Map()

  /**
   * @param {number} i index of the rule line
   * @param {string} id
   * @param {string} marker
   */
  const checkBlock = (i, id, marker) => {
    let example = -1
    let source = -1
    let j = i + 1
    for (; j < lines.length; j++) {
      const l = lines[j] ?? ''
      if (l.trim() === '') continue
      if (!/^ {2}/.test(l)) break
      if (example < 0 && /^ {2}Example:/.test(l)) example = j
      else if (source < 0 && /^ {2}Source:/.test(l)) source = j
    }
    const firstText = lines.slice(i + 1, j).find((l) => l.trim() !== '') ?? ''
    if (example < 0) report(i + 1, `${id}: no "  Example:" line after the rule`)
    else if (!firstText.startsWith('  Example:'))
      report(example + 1, `${id}: "  Example:" must come right after the rule line`)
    if (source < 0) report(i + 1, `${id}: no "  Source:" line after the rule`)
    else if (example >= 0 && source < example)
      report(source + 1, `${id}: "  Source:" comes before "  Example:"`)
    if (marker === 'known defect' && source >= 0) {
      if (!lines.slice(source, j).some((l) => /^ {2}(Source:.*)?\s*Defect:|^ {3,}.*Defect:/.test(l)))
        report(source + 1, `${id}: a [known defect] rule's Source must contain "Defect:"`)
    }
    // Cross-references in the rule's text, example and source (not the rule's own ID).
    const own = lines[i] ?? ''
    const block = [own.replace(/^- \*\*[^*]*\*\*/, ''), ...lines.slice(i + 1, j)]
    block.forEach((l, k) => {
      for (const m of l.matchAll(ID_RE)) out.refs.push({ line: i + 1 + k, token: m[0] })
    })
  }

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i] ?? ''
    const n = i + 1
    if (line.startsWith('## ')) {
      const title = line.slice(3).trim()
      if (END_SECTIONS.includes(title)) {
        section = title
        story = null
        if (seenEnd.has(title)) report(n, `section "${title}" appears twice`)
        seenEnd.add(title)
        endOrder.push({ title, line: n })
        continue
      }
      const sm = /^## ([A-Z]{2,6})-(\d{2}) \S/.exec(line)
      if (!sm) {
        report(n, `heading is neither "## <PREFIX>-<NN> <title>" (two-digit NN) nor an end section`)
        continue
      }
      if (section) report(n, `story ${sm[1]}-${sm[2]} comes after the end section "${section}"`)
      sawStory = true
      const storyId = `${sm[1]}-${sm[2]}`
      if (expected && sm[1] !== expected)
        report(n, `story ${storyId} has prefix ${sm[1]}, the file's is ${expected}`)
      if (out.stories.has(storyId))
        report(n, `story ${storyId} is a duplicate (first at line ${out.stories.get(storyId)})`)
      else out.stories.set(storyId, n)
      story = storyId
      continue
    }
    if (!sawStory && !section) {
      const hm = /^(Prefix|Mined|Sources):\s*(.*)$/.exec(line)
      if (hm?.[1]) header.set(hm[1], (hm[2] ?? '').trim())
      continue
    }
    if (section === 'Gaps and conflicts') {
      for (const m of line.matchAll(/\b[A-Z]{2,6}-\d{2}\.\d+\b/g))
        if (!gapMentions.has(m[0])) gapMentions.set(m[0], n)
    }
    if (section || !RULE_LIKE_RE.test(line)) continue
    const m = RULE_RE.exec(line)
    if (!m) {
      report(
        n,
        `line looks like a rule but is not "- **<ID>** (calc|data|screen|sync) [marker] text"` +
          ` (a marker is [gap], [conflict], [known defect] or [retired YYYY-MM-DD: why])`,
      )
      continue
    }
    const id = `${m[1]}-${m[2]}.${m[3]}`
    if (!story) {
      report(n, `rule ${id} sits outside any story`)
    } else if (story !== `${m[1]}-${m[2]}`) {
      report(n, `rule ${id} sits under story ${story}`)
    }
    if (expected && m[1] !== expected) report(n, `rule ${id} has prefix ${m[1]}, the file's is ${expected}`)
    out.rules.push({ id, line: n, level: m[4] ?? '', marker: (m[5] ?? '').replace(/^\[(known defect|\w+).*$/, '$1') })
    checkBlock(i, id, out.rules[out.rules.length - 1]?.marker ?? '')
  }

  // Header lines.
  for (const key of ['Prefix', 'Mined', 'Sources'])
    if (!header.get(key)) report(1, `header line "${key}:" is missing or empty before the first story`)
  const prefix = header.get('Prefix')
  if (prefix) {
    out.prefix = prefix
    if (expected && prefix !== expected)
      report(1, `Prefix: ${prefix} does not match README's table (${expected})`)
  }

  // End sections: all present, in order.
  for (const title of END_SECTIONS)
    if (!seenEnd.has(title)) report(lines.length, `end section "## ${title}" is missing`)
  const order = endOrder.filter((e) => seenEnd.has(e.title))
  order.forEach((e, k) => {
    const prev = order[k - 1]
    if (prev && END_SECTIONS.indexOf(prev.title) > END_SECTIONS.indexOf(e.title))
      report(e.line, `end section "${e.title}" comes after "${prev.title}"; the order is ${END_SECTIONS.join(', ')}`)
  })

  // Gaps and conflicts list against the markers.
  if (seenEnd.has('Gaps and conflicts')) {
    for (const r of out.rules)
      if (LISTED.includes(r.marker) && !gapMentions.has(r.id))
        report(r.line, `${r.id} is marked [${r.marker}] but not listed in "Gaps and conflicts"`)
    for (const [id, n] of gapMentions) {
      const r = out.rules.find((x) => x.id === id)
      if (!r) report(n, `"Gaps and conflicts" names ${id}, which is not a rule of this file`)
      else if (!LISTED.includes(r.marker))
        report(n, `"Gaps and conflicts" names ${id}, which is not marked [gap], [conflict] or [known defect]`)
    }
  }
  return out
}

function main() {
  const { dir, readme, file } = parseArgs(process.argv.slice(2))
  const areas = readAreas(readme)
  const names = existsSync(dir)
    ? readdirSync(dir)
        .filter((f) => f.endsWith('.md') && f !== 'README.md')
        .sort()
    : []
  if (names.length === 0) {
    console.log(`No story files in ${dir}.`)
    return 0
  }
  const parsed = names.map((n) => parseFile(n, readFileSync(join(dir, n), 'utf8'), areas))

  // Catalogue-wide: unique rule IDs, then references.
  /** @type {Map<string, string>} */
  const ruleOwner = new Map()
  const storyIds = new Set(parsed.flatMap((p) => [...p.stories.keys()]))
  for (const p of parsed)
    for (const r of p.rules) {
      const first = ruleOwner.get(r.id)
      if (first) p.problems.push({ file: p.name, line: r.line, level: 'error', message: `rule ${r.id} is a duplicate (first in ${first})` })
      else ruleOwner.set(r.id, p.name)
    }
  const prefixes = new Set(areas.values())
  for (const p of parsed)
    for (const { line, token } of p.refs) {
      const prefix = token.slice(0, token.indexOf('-'))
      if (!prefixes.has(prefix)) continue
      const exists = token.includes('.') ? ruleOwner.has(token) : storyIds.has(token)
      if (!exists)
        p.problems.push({ file: p.name, line, level: 'warning', message: `${token} names no existing ${token.includes('.') ? 'rule' : 'story'}` })
    }

  const shown = file ? parsed.filter((p) => p.name === basename(file)) : parsed
  if (file && shown.length === 0) {
    console.log(`error: ${file} is not a story file of ${dir}`)
    return 1
  }
  let errors = 0
  let warnings = 0
  for (const p of shown)
    for (const pr of p.problems.sort((a, b) => a.line - b.line)) {
      console.log(`${pr.file}:${pr.line}: ${pr.level === 'warning' ? 'warning: ' : ''}${pr.message}`)
      if (pr.level === 'error') errors++
      else warnings++
    }
  const total = { stories: 0, rules: 0, gap: 0, conflict: 0, defect: 0, retired: 0 }
  for (const p of shown) {
    const count = (/** @type {string} */ m) => p.rules.filter((r) => r.marker === m).length
    const perLevel = LEVELS.map((l) => `${l} ${p.rules.filter((r) => r.level === l).length}`).join(', ')
    console.log(
      `${p.name}: ${p.stories.size} stories, ${p.rules.length} rules (${perLevel}), ` +
        `${count('gap')} gaps, ${count('conflict')} conflicts, ${count('known defect')} known defects, ${count('retired')} retired`,
    )
    total.stories += p.stories.size
    total.rules += p.rules.length
    total.gap += count('gap')
    total.conflict += count('conflict')
    total.defect += count('known defect')
    total.retired += count('retired')
  }
  console.log(
    `total: ${shown.length} files, ${total.stories} stories, ${total.rules} rules, ${total.gap} gaps, ` +
      `${total.conflict} conflicts, ${total.defect} known defects, ${total.retired} retired; ${errors} errors, ${warnings} warnings`,
  )
  return errors > 0 ? 1 : 0
}

process.exitCode = main()
