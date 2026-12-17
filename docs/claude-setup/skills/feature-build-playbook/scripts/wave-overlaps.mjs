#!/usr/bin/env node
// wave-overlaps.mjs: for each wave of a plan, list the files and code names
// that two or more tasks of that wave both name. Tasks of one wave run in
// parallel worktrees, so each hit is a row the pre-flight scan must judge:
// a shared file (merge conflict), or a name one task makes and a sibling
// uses (the sibling's worktree will not have it).
//
// Usage:
//   node wave-overlaps.mjs <plan.md> [<plan.md> ...] [--wave "<name>: <id> <id> ..."]...
//
// Tasks are the "### Task <id>: ..." sections (ids like 7, 22a, P4, R1).
// Waves come from every plan's "## Wave <n>" headings (named "<plan file>
// <n>" when several plans are given), plus one wave per --wave: use it for
// a plan that lists its waves in prose, or for a wave that mixes plans.
// A task id may be written with or without a leading "T" (T7 = 7). When two
// plans use the same id, write it as <plan file name>:<id>.
//
// Per hit it prints the token and the tasks naming it. For a file, "*"
// marks a task that lists it in its own **Files:** block (it writes the
// file); for a name, a task whose code block declares it (it makes it).
// Paths are matched by full path, and a bare file name is resolved to the
// one full path in the plans with that name, when there is exactly one.
// Names are camelCase, PascalCase, snake_case or UPPER_CASE words, from
// backticks in the prose and from code blocks (comments skipped), minus
// built-in types. Capitalised prose words (quoted statement text, month
// names) come through as noise. The script lists; it does not judge, and
// it cannot see a rule in the plan's preamble that every task follows.
// Exit code 0 when it ran, 2 on bad arguments.

import { readFileSync } from 'node:fs'
import { basename } from 'node:path'

const args = process.argv.slice(2)
const planPaths = []
const waveArgs = []
for (let i = 0; i < args.length; i++) {
  if (args[i] === '--wave') waveArgs.push(args[++i] ?? '')
  else if (args[i] === '--help' || args[i] === '-h') usage(0)
  else planPaths.push(args[i])
}
if (planPaths.length === 0) usage(2)

function usage(code) {
  console.log('node wave-overlaps.mjs <plan.md> [<plan.md> ...] [--wave "<name>: <id> <id> ..."]...')
  process.exit(code)
}

const TASK_RE = /^###\s+Task\s+([A-Za-z]*\d+[a-z]?)\b/
const WAVE_RE = /^##\s+Wave\s+([\w.-]+)/i
const HEADING_RE = /^#{1,3}\s/
const BACKTICK_RE = /`([^`\n]+)`/g

const tasks = [] // { plan, id, wave, lines, filesLines, code }
for (const path of planPaths) {
  const plan = basename(path)
  const lines = readFileSync(path, 'utf8').split('\n')
  let wave = null
  let task = null
  let inFiles = false
  let inCode = false
  for (const line of lines) {
    if (/^\s*```/.test(line)) {
      inCode = !inCode
      if (task) task.code.push('')
      continue
    }
    if (inCode) {
      if (task) task.code.push(line)
      continue
    }
    const w = line.match(WAVE_RE)
    const t = line.match(TASK_RE)
    if (HEADING_RE.test(line)) {
      task = null
      inFiles = false
    }
    if (w) wave = w[1]
    if (t) {
      task = { plan, id: t[1], wave, lines: [], filesLines: [], code: [] }
      tasks.push(task)
      continue
    }
    if (!task) continue
    task.lines.push(line)
    if (/^\*\*Files:?\*\*/.test(line)) inFiles = true
    else if (inFiles && line.trim() === '') inFiles = false
    if (inFiles) task.filesLines.push(line)
  }
}

// Task keys: the bare id, or plan:id when two plans share an id.
const idCount = new Map()
for (const t of tasks) idCount.set(t.id, (idCount.get(t.id) ?? 0) + 1)
for (const t of tasks) t.key = idCount.get(t.id) > 1 ? `${t.plan}:${t.id}` : t.id
const byKey = new Map(tasks.map((t) => [t.key, t]))

function findTask(token) {
  for (const k of [token, token.replace(/^T(?=\d)/, '')]) if (byKey.has(k)) return byKey.get(k)
  return null
}

// Waves: every "## Wave" heading of every plan, plus each --wave on top.
// With several plans, a heading wave is named "<plan file> <n>", so two
// plans' "Wave 1" stay apart.
const waves = [] // { name, tasks }
const seen = new Map()
for (const t of tasks) {
  if (t.wave == null) continue
  const name = planPaths.length > 1 ? `${t.plan} ${t.wave}` : t.wave
  if (!seen.has(name)) {
    seen.set(name, { name, tasks: [] })
    waves.push(seen.get(name))
  }
  seen.get(name).tasks.push(t)
}
const listed = new Set()
for (const arg of waveArgs) {
  const [name, list = ''] = arg.includes(':') ? arg.split(/:(.*)/s) : [arg, '']
  const members = []
  for (const tok of list.split(/[\s,]+/).filter(Boolean)) {
    const t = findTask(tok)
    if (t) {
      members.push(t)
      listed.add(t.key)
    } else console.error(`unknown task "${tok}" in --wave "${arg}"`)
  }
  waves.push({ name: name.trim(), tasks: members })
}
const loose = tasks.filter((t) => t.wave == null && !listed.has(t.key)).map((t) => t.key)
if (loose.length) console.error(`tasks in no wave (no "## Wave" heading, no --wave): ${loose.join(' ')}`)

// Tokens.
function expandBraces(s) {
  const m = s.match(/^(.*)\{([^{}]+)\}(.*)$/)
  return m ? m[2].split(',').flatMap((p) => expandBraces(m[1] + p + m[3])) : [s]
}
const isPath = (s) =>
  /^[\w@.\/{},*-]+$/.test(s) && !/^https?:/.test(s) && (s.includes('/') || /\.[A-Za-z]{1,5}$/.test(s))
// Globals and built-in types that every task names; never a hit.
const STOP = new Set(
  ('Promise Array ArrayBuffer ReadonlyArray Readonly Record Partial Required Pick Omit Map Set WeakMap Date Error ' +
    'ReadonlyMap ReadonlySet TypeError RangeError Uint8Array Blob File JSON Math Number String Boolean Object Symbol BigInt Intl URL ' +
    'Response Request Headers TextDecoder TextEncoder Infinity NaN Function RegExp Exclude Extract NonNullable ' +
    'ReturnType Parameters Awaited Iterable AsyncIterable IterableIterator PromiseLike HTMLElement Event ' +
    'console window document navigator import_meta').split(' '),
)
const isName = (s) =>
  /^[A-Za-z_$][\w$]*$/.test(s) &&
  s.length >= 3 &&
  !STOP.has(s) &&
  !/^__.*__$/.test(s) &&
  (/[a-z][A-Z]/.test(s) ||
    /^[A-Z][a-z]/.test(s) ||
    /[a-z]_[a-z]/i.test(s) ||
    (/^[A-Z0-9_]+$/.test(s) && (s.includes('_') || s.length >= 6)))
const DECL_RE = /\b(?:function|interface|type|class|const|let|enum)\s+([A-Za-z_$][\w$]*)/g

function tokensOf(lines) {
  const paths = new Set()
  const names = new Set()
  for (const line of lines) {
    for (const [, raw] of line.matchAll(BACKTICK_RE)) {
      for (const piece of raw.trim().split(/\s+/)) {
        const s = piece.replace(/[(),;:]+$/, '')
        if (isPath(s)) for (const p of expandBraces(s)) paths.add(p.replace(/^\.\//, ''))
        // `Transaction.transaction_at_source`, `foo(x)`: take each code-like part.
        else for (const part of s.split(/[^\w$]+/)) if (isName(part)) names.add(part)
      }
    }
  }
  return { paths, names }
}

// Code blocks: every code-like word is named; declared ones are made here.
function codeNames(lines) {
  const names = new Set()
  const declared = new Set()
  for (const line of lines) {
    const code = line.replace(/\/\/.*$/, '') // comments are prose
    for (const [w] of code.matchAll(/[A-Za-z_$][\w$]*/g)) if (isName(w)) names.add(w)
    for (const [, d] of code.matchAll(DECL_RE)) if (isName(d)) declared.add(d)
  }
  return { names, declared }
}

for (const t of tasks) {
  t.all = tokensOf(t.lines)
  t.files = tokensOf(t.filesLines).paths
  const c = codeNames(t.code)
  for (const n of c.names) t.all.names.add(n)
  t.declared = c.declared
}

// A bare file name maps to the one full path with that name, if unique.
const fullByBase = new Map()
for (const t of tasks)
  for (const p of t.all.paths)
    if (p.includes('/')) {
      const b = basename(p)
      const set = fullByBase.get(b) ?? new Set()
      set.add(p)
      fullByBase.set(b, set)
    }
const resolve = (p) => {
  if (p.includes('/')) return p
  const set = fullByBase.get(p)
  return set && set.size === 1 ? [...set][0] : p
}

let total = 0
for (const wave of waves) {
  if (wave.tasks.length < 2) continue
  const pathHits = new Map()
  const nameHits = new Map()
  for (const t of wave.tasks) {
    const writes = new Set([...t.files].map(resolve))
    for (const p of new Set([...t.all.paths].map(resolve))) {
      const list = pathHits.get(p) ?? []
      list.push(writes.has(p) ? `${t.key}*` : t.key)
      pathHits.set(p, list)
    }
    for (const n of t.all.names) {
      const list = nameHits.get(n) ?? []
      list.push(t.declared.has(n) ? `${t.key}*` : t.key)
      nameHits.set(n, list)
    }
  }
  const shared = (m) =>
    [...m].filter(([, l]) => l.length > 1).sort((a, b) => b[1].length - a[1].length || a[0].localeCompare(b[0]))
  const writtenFirst = (rows) => [
    ...rows.filter(([, l]) => l.some((k) => k.endsWith('*'))),
    ...rows.filter(([, l]) => !l.some((k) => k.endsWith('*'))),
  ]
  const paths = writtenFirst(shared(pathHits))
  const names = writtenFirst(shared(nameHits))
  if (paths.length === 0 && names.length === 0) continue
  total += paths.length + names.length
  console.log(`\nWave ${wave.name} (tasks ${wave.tasks.map((t) => t.key).join(' ')})`)
  if (paths.length) {
    console.log('  files (* = in that task\'s Files block):')
    for (const [p, l] of paths) console.log(`    ${p}  ${l.join(' ')}`)
  }
  if (names.length) {
    console.log('  names (* = declared in that task\'s code block):')
    for (const [n, l] of names) console.log(`    ${n}  ${l.join(' ')}`)
  }
}
console.log(`\n${total} shared tokens in ${waves.length} waves, ${tasks.length} tasks.`)
