// The story catalogue's parser (contract: docs/stories/README.md): the areas table, and every
// story file's stories, rules (level, marker, `[retired …]`) and format problems. Used by
// `check-stories.mjs` (the format check) and `story-coverage.mjs` (the coverage report).

import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

/**
 * @typedef {{ file: string, line: number, level: 'error' | 'warning', message: string }} Problem
 * @typedef {{ id: string, line: number, level: string, marker: string }} Rule
 * @typedef {{ name: string, prefix: string | null, stories: Map<string, number>, rules: Rule[], problems: Problem[], refs: { line: number, token: string }[] }} Parsed
 */

/**
 * @typedef {{ prefix: string, file: string, area: string }} Area
 * @typedef {{ id: string, story: string, level: 'calc' | 'data' | 'screen' | 'sync',
 *   marker: '' | 'gap' | 'conflict' | 'known defect' | 'retired', file: string, line: number }} CatalogueRule
 */

export const LISTED = ['gap', 'conflict', 'known defect']
export const LEVELS = ['calc', 'data', 'screen', 'sync']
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
 * The areas table of README.md: one row per prefix, with its file and area name.
 * @param {string} readmeText
 * @returns {Area[]}
 */
export function readAreas(readmeText) {
  /** @type {Area[]} */
  const areas = []
  for (const line of readmeText.split('\n')) {
    const m = /^\|\s*([A-Z]{2,6})\s*\|\s*\[[^\]]+\]\(([^)]+)\)\s*\|\s*([^|]*?)\s*\|/.exec(line)
    if (m?.[1] && m[2]) areas.push({ prefix: m[1], file: m[2], area: m[3] ?? '' })
  }
  return areas
}

/**
 * The areas of a README file; none when it does not exist.
 * @param {string} readmePath
 * @returns {Area[]}
 */
export function readAreasFile(readmePath) {
  return existsSync(readmePath) ? readAreas(readFileSync(readmePath, 'utf8')) : []
}

/**
 * Area files to prefixes, the shape `parseFile` takes.
 * @param {Area[]} areas
 * @returns {Map<string, string>}
 */
export function prefixByFile(areas) {
  return new Map(areas.map((a) => [a.file, a.prefix]))
}

/**
 * The names of the story files of a folder (every `*.md` but README.md), sorted.
 * @param {string} dir
 * @returns {string[]}
 */
export function storyFileNames(dir) {
  return existsSync(dir)
    ? readdirSync(dir)
        .filter((f) => f.endsWith('.md') && f !== 'README.md')
        .sort()
    : []
}

/**
 * @param {string} name
 * @param {string} text
 * @param {Map<string, string>} areas
 * @returns {Parsed}
 */
export function parseFile(name, text, areas) {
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

/**
 * Parses every story file of a folder and adds the catalogue-wide problems: duplicate rule IDs
 * and references to stories or rules that do not exist.
 * @param {string} dir
 * @param {Area[]} areas
 * @returns {Parsed[]}
 */
export function parseCatalogueFiles(dir, areas) {
  const byFile = prefixByFile(areas)
  const parsed = storyFileNames(dir).map((n) => parseFile(n, readFileSync(join(dir, n), 'utf8'), byFile))
  /** @type {Map<string, string>} */
  const ruleOwner = new Map()
  const storyIds = new Set(parsed.flatMap((p) => [...p.stories.keys()]))
  for (const p of parsed)
    for (const r of p.rules) {
      const first = ruleOwner.get(r.id)
      if (first) p.problems.push({ file: p.name, line: r.line, level: 'error', message: `rule ${r.id} is a duplicate (first in ${first})` })
      else ruleOwner.set(r.id, p.name)
    }
  const prefixes = new Set(areas.map((a) => a.prefix))
  for (const p of parsed)
    for (const { line, token } of p.refs) {
      const prefix = token.slice(0, token.indexOf('-'))
      if (!prefixes.has(prefix)) continue
      const exists = token.includes('.') ? ruleOwner.has(token) : storyIds.has(token)
      if (!exists)
        p.problems.push({ file: p.name, line, level: 'warning', message: `${token} names no existing ${token.includes('.') ? 'rule' : 'story'}` })
    }
  return parsed
}

/**
 * The catalogue as the coverage report reads it: the areas, their prefixes and every rule.
 * @param {string} dir the stories folder
 * @param {string} readmePath
 * @returns {{ areas: Area[], prefixes: Set<string>, rules: CatalogueRule[] }}
 */
export function readCatalogue(dir, readmePath) {
  const areas = readAreasFile(readmePath)
  /** @type {CatalogueRule[]} */
  const rules = []
  for (const p of parseCatalogueFiles(dir, areas)) {
    for (const r of p.rules) {
      rules.push({
        id: r.id,
        story: r.id.slice(0, r.id.indexOf('.')),
        level: /** @type {CatalogueRule['level']} */ (r.level),
        marker: /** @type {CatalogueRule['marker']} */ (r.marker),
        file: p.name,
        line: r.line,
      })
    }
  }
  return { areas, prefixes: new Set(areas.map((a) => a.prefix)), rules }
}
