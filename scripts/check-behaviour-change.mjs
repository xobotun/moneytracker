// The behaviour-change check, the gate's `behaviour` step (docs/plans/2026-12-10-stories-build-design.md
// §3.4, decision table §4.1): a test that checks a rule may change only on purpose, and the purpose is
// recorded in a line
//
//   Behaviour-change: <ID>[, <ID>…] <what changed> (<the decision or call behind it>)
//
// in a commit message of the branch or in `MT_TRAILERS` (newline-separated; `merge-task.sh` fills it
// from its `--trailer` options).
//
//   node scripts/check-behaviour-change.mjs        (no arguments; run anywhere inside the repository)
//
// The base (`scripts/lib/gitBase.mjs`): HEAD during a merge (MERGE_HEAD exists), else
// `git merge-base main HEAD`; the new side is the working tree. Only the spec files (`*.spec.ts` under
// `src/`, `scripts/`, `e2e/`) changed since the base are read. The tests checked are the base side's
// tests whose titles start with rule IDs; a test that gains its first ID is not checked. A base test's
// counterpart is, in this order: the test with the same describe chain and title in the same file
// (following git's renames); the one in exactly one other changed spec file (a move); a test of the
// same file with the same tokens apart from its title whose IDs keep all the old ones (a retitle, which
// does not count); a test of the same file and describe chain whose title is the same once the IDs at
// its start are removed and whose IDs keep all the old ones (IDs added while the body changed). With no
// counterpart it counts as deleted (or retitled, when a test with its tokens lost an ID). With one, it
// does not count when the tokens apart from the title match (TypeScript's tokens, from its parser:
// comments and layout skipped, a string literal by its value whatever its quotes, no semicolons, no
// comma before a closing bracket), nor when everything outside its callback's body (the callee,
// options; a `timeout`, `retry` or `repeats` option, or a number argument, is left out as it changes
// no expectation) keeps its tokens, an `.each`/`.for` table written as an array keeps every old row unchanged
// (rows added are new checks), and the body's old trimmed lines are a subsequence of the new ones with
// no added line starting with `return` and no skip call added (`test.skip(…)`, `test.fixme()`,
// `test.fail()`, `test.info().skip()`, `<parameter>.skip()` such as Vitest's `ctx.skip()` or
// Playwright's `testInfo.skip()`, a destructured `skip()`); else it counts as modified. It also counts as
// modified when the headers of its enclosing describes change (`describe` → `describe.skip`, `.todo`,
// `.skipIf(…)`, `.each(…)`, an options argument other than `timeout`, `retry`, `repeats`;
// `test.describe` → `test.describe.skip`, `.fixme`, `.serial`; a plain `describe` or `test.describe`
// added or removed around it does not count), and when Playwright's title-less annotations of its file
// and enclosing describes change (`test.skip()`, `test.skip(condition, …)`, `test.fixme()`, `test.fail()`,
// `test.use(…)`, `test.describe.configure(…)` but for its `timeout` and `retries`, added, changed or
// removed; `test.slow()` does not count): disabling a tagged test is a change too. A
// hook (`beforeEach`, `beforeAll`, `afterEach`, `afterAll`, Vitest's or Playwright's `test.beforeEach`
// …) of a describe holding the test, or of the file's top level, counts for it when no hook of the same
// name that applies to the counterpart keeps all its old lines (its timeout left out: Vitest's number
// argument, Playwright's `test.setTimeout(…)`, `testInfo.setTimeout(…)`, `test.slow()` in it, and a trailing parameter such as `testInfo` that nothing else in the body uses), or when
// the hooks that apply to it hold more skip calls than before. `test.step(…)` is part of its test, and a call of a local function named
// `it` or `test` is no test (`scripts/stories/testTitles.mjs` says whose calls are tests).
//
// It passes when every ID of every counted test is named in such a line; an ID the catalogue lacks is
// a warning. A changed spec file that does not parse fails, naming the file. Exit 0 when skipped (no
// spec file changed) or passed, 1 when failed, 2 on bad use.
//
// Known limit: only a test's own call, its describes' headers and annotations and the hooks above it are compared. Helpers and fixture files
// outside spec files are not traced (a changed seed value in
// `src/components/budgets/__tests__/harness.ts` that changes what a tagged test means is not caught;
// review must), nor are constants and helper functions elsewhere in a spec file, nor an `it.each` table
// held in a variable.

import { readFileSync, statSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import ts from 'typescript'
import { branchMessages, changedFiles, diffBase, filesAtBase, renamedFiles, shortName, topLevel } from './lib/gitBase.mjs'
import { readAreas, readCatalogue } from './stories/catalogue.mjs'
import { readSpec } from './stories/testTitles.mjs'

/**
 * @typedef {import('./stories/testTitles.mjs').TestEntry} TestEntry
 * @typedef {import('./stories/testTitles.mjs').HookEntry} HookEntry
 * @typedef {'deleted' | 'retitled' | 'modified' | 'hook'} ChangeKind
 * @typedef {{ file: string, line: number, title: string, ids: string[], kind: ChangeKind,
 *   now: string | null, detail: string | null }} ChangedTest
 *   `detail`: the hook that lost a line, or the describe headers that changed
 * @typedef {{ status: 'skipped' | 'passed' | 'failed', mode: 'merge' | 'branch', base: string,
 *   short: string, files: string[], changed: ChangedTest[], missing: string[], warnings: string[],
 *   errors: string[] }} BehaviourResult
 */

const SKIP_DIRS = new Set(['node_modules', 'dist', '.claude'])
const SPEC_RE = /^(?:src|scripts|e2e)\/(?:.+\/)?[^/]+\.spec\.ts$/
const ID = '[A-Z]{2,6}-\\d{2}\\.\\d+'
const RECORD_RE = new RegExp(`^Behaviour-change: (${ID}(?:, ${ID})*) (\\S.*)$`)
const RECORD_FORM = 'Behaviour-change: <ID>[, <ID>…] <what changed> (<the decision behind it>)'
const CLOSERS = new Set([ts.SyntaxKind.CloseParenToken, ts.SyntaxKind.CloseBracketToken, ts.SyntaxKind.CloseBraceToken])

/**
 * Is this a spec file the check reads (the coverage report's set: `*.spec.ts` under `src/`,
 * `scripts/` or `e2e/`, outside `node_modules`, `dist` and `.claude`)?
 * @param {string} path relative to the repository root
 * @returns {boolean}
 */
export function isSpecPath(path) {
  return SPEC_RE.test(path) && !path.split('/').some((s) => SKIP_DIRS.has(s))
}

/**
 * The tokens of a snippet of TypeScript, from its syntax tree, joined into one key: trivia
 * (comments, whitespace) is skipped, a string literal is taken by its value, and semicolons and a
 * comma before a closing bracket are dropped, so a reformat keeps the key.
 * @param {string} text
 * @returns {string}
 */
export function tokenKey(text) {
  const sf = ts.createSourceFile('snippet.ts', text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS)
  /** @type {{ kind: ts.SyntaxKind, text: string }[]} */
  const tokens = []
  /** @param {ts.Node} node */
  const walk = (node) => {
    if (node.kind >= ts.SyntaxKind.FirstJSDocNode && node.kind <= ts.SyntaxKind.LastJSDocNode) return
    const children = node.getChildren(sf)
    if (children.length > 0) {
      for (const child of children) walk(child)
      return
    }
    if (node.getWidth(sf) === 0) return // the end of the file, an empty list
    tokens.push({ kind: node.kind, text: ts.isStringLiteral(node) ? JSON.stringify(node.text) : node.getText(sf) })
  }
  walk(sf)
  const kept = tokens.filter((t) => t.kind !== ts.SyntaxKind.SemicolonToken)
  return kept
    .filter((t, i) => !(t.kind === ts.SyntaxKind.CommaToken && CLOSERS.has(kept[i + 1]?.kind ?? ts.SyntaxKind.Unknown)))
    .map((t) => `${t.kind}:${t.text}`)
    .join('\u0001')
}

/**
 * Is there a regular file at `path`? A spec path git reports can be a folder on disk (a spec file
 * replaced by a folder of its name, as Playwright names its screenshot folders).
 * @param {string} path
 * @returns {boolean}
 */
const isFile = (path) => statSync(path, { throwIfNoEntry: false })?.isFile() ?? false

/** @param {string} text @returns {string[]} */
const linesOf = (text) =>
  text
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean)

/**
 * The new text's lines that are not the old text's, when the old trimmed lines are a subsequence of
 * the new ones; null when an old line is missing.
 * @param {string} oldText
 * @param {string} newText
 * @returns {string[] | null}
 */
function addedLines(oldText, newText) {
  const old = linesOf(oldText)
  /** @type {string[]} */
  const added = []
  let i = 0
  for (const line of linesOf(newText)) {
    if (i < old.length && line === old[i]) i++
    else added.push(line)
  }
  return i === old.length ? added : null
}

/**
 * Does the new text hold every old trimmed line (as many times as the old one does)?
 * @param {string} oldText
 * @param {string} newText
 * @returns {boolean}
 */
function keepsLines(oldText, newText) {
  /** @type {Map<string, number>} */
  const pool = new Map()
  for (const l of linesOf(newText)) pool.set(l, (pool.get(l) ?? 0) + 1)
  for (const l of linesOf(oldText)) {
    const n = pool.get(l) ?? 0
    if (n === 0) return false
    pool.set(l, n - 1)
  }
  return true
}

/**
 * Options that change no expectation (the manager's ruling, wave 4): a test's or a describe's
 * `timeout`, `retry` and `repeats`, and `retries` in Playwright's `test.describe.configure(…)`. A
 * number argument is Vitest's timeout. Any other option (`skip`, `todo`, `only`, `fails`,
 * `concurrent`, `sequential`, `shuffle`, Playwright's `tag` and `mode` …) and a spread count.
 */
const FREE_OPTIONS = new Set(['timeout', 'retry', 'repeats', 'retries'])
/** Property names after which a call returns the runner: its arguments are no options. */
const MAKERS = new Set(['each', 'for', 'skipIf', 'runIf'])

/**
 * An options argument without the options that change no expectation: null when none is left,
 * else its text (an object literal with only its other properties).
 * @param {ts.Expression} arg
 * @param {ts.SourceFile} sf
 * @returns {string | null}
 */
function countedOptions(arg, sf) {
  if (ts.isNumericLiteral(arg)) return null
  if (!ts.isObjectLiteralExpression(arg)) return arg.getText(sf)
  /** @param {ts.ObjectLiteralElementLike} p */
  const free = (p) =>
    (ts.isPropertyAssignment(p) || ts.isShorthandPropertyAssignment(p)) &&
    (ts.isIdentifier(p.name) || ts.isStringLiteral(p.name)) &&
    FREE_OPTIONS.has(p.name.text)
  const kept = arg.properties.filter((p) => !free(p))
  if (kept.length === 0) return null
  return kept.length === arg.properties.length ? arg.getText(sf) : `{ ${kept.map((p) => p.getText(sf)).join(', ')} }`
}

/**
 * The first statement of a snippet when it is a call.
 * @param {string} text
 * @returns {{ call: ts.CallExpression, sf: ts.SourceFile } | null}
 */
function callIn(text) {
  const sf = ts.createSourceFile('call.ts', text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS)
  const first = sf.statements[0]
  return first && ts.isExpressionStatement(first) && ts.isCallExpression(first.expression) ? { call: first.expression, sf } : null
}

/**
 * A describe header without the options that change no expectation: `describe({ timeout: 10 })`
 * is `describe`. A header whose last call makes a runner (`describe.each(table)`,
 * `describe.skipIf(c)`) holds no options and stays.
 * @param {string} header
 * @returns {string}
 */
function countedHeader(header) {
  const found = callIn(header)
  if (!found) return header
  const { call, sf } = found
  if (ts.isPropertyAccessExpression(call.expression) && MAKERS.has(call.expression.name.text)) return header
  const kept = call.arguments.map((a) => countedOptions(a, sf)).filter((t) => t !== null)
  const callee = call.expression.getText(sf)
  return kept.length > 0 ? `${callee}(${kept.join(', ')})` : callee
}

/**
 * A Playwright annotation as it counts: null for `test.slow(…)` (a timeout only) and for a
 * `test.describe.configure(…)` with only `timeout` and `retries`; else the call with its other
 * options.
 * @param {string} text
 * @returns {string | null}
 */
function countedAnnotation(text) {
  const found = callIn(text)
  if (!found || !ts.isPropertyAccessExpression(found.call.expression)) return text
  const { call, sf } = found
  const name = /** @type {ts.PropertyAccessExpression} */ (call.expression).name.text
  if (name === 'slow') return null
  if (name !== 'configure') return text
  const kept = call.arguments.map((a) => countedOptions(a, sf)).filter((t) => t !== null)
  return kept.length > 0 ? `${call.expression.getText(sf)}(${kept.join(', ')})` : null
}

/**
 * A test call split into its callback's body, the rows of its `.each`/`.for` table when that is an
 * array literal (each row's token key), and the rest (the callee, title and options, with the body
 * replaced by `{}` and the table by `[]`). The callback is the call's last function argument; with
 * none, the body is empty. A table that is no array literal (a variable, a tagged template) stays
 * in the rest.
 * `skips` counts the skip calls in the body (see `skipCalls`).
 * @param {string} text a test call
 * @returns {{ rest: string, body: string, rows: string[] | null, skips: number }}
 */
export function splitBody(text) {
  const sf = ts.createSourceFile('call.ts', text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS)
  const first = sf.statements[0]
  const call = first && ts.isExpressionStatement(first) && ts.isCallExpression(first.expression) ? first.expression : null
  /** @type {{ start: number, end: number, with: string }[]} the spans to cut out, in order */
  const cuts = []
  /** @type {string[] | null} */
  let rows = null
  const maker = call && ts.isCallExpression(call.expression) ? call.expression : null
  const table = maker?.arguments[0]
  if (
    maker &&
    ts.isPropertyAccessExpression(maker.expression) &&
    (maker.expression.name.text === 'each' || maker.expression.name.text === 'for') &&
    table &&
    ts.isArrayLiteralExpression(table)
  ) {
    rows = table.elements.map((e) => tokenKey(e.getText(sf)))
    cuts.push({ start: table.getStart(sf), end: table.getEnd(), with: '[]' })
  }
  const fn = call ? [...call.arguments].reverse().find((a) => ts.isArrowFunction(a) || ts.isFunctionExpression(a)) : undefined
  // Its options (the arguments after the title, besides the callback) without those that change
  // no expectation; an argument with none left goes with the comma before it.
  const args = call ? call.arguments : []
  for (let i = 1; i < args.length; i++) {
    const arg = /** @type {ts.Expression} */ (args[i])
    if (arg === fn) continue
    const kept = countedOptions(arg, sf)
    if (kept === null) cuts.push({ start: /** @type {ts.Expression} */ (args[i - 1]).getEnd(), end: arg.getEnd(), with: '' })
    else if (kept !== arg.getText(sf)) cuts.push({ start: arg.getStart(sf), end: arg.getEnd(), with: kept })
  }
  let body = ''
  let skips = 0
  if (fn && (ts.isArrowFunction(fn) || ts.isFunctionExpression(fn))) {
    const start = fn.body.getStart(sf)
    // Its timeout (`testInfo.setTimeout(…)`, `test.slow()`) changes no expectation: out of the body,
    // and a parameter only that used out of the callee.
    const { statements, params } = timeoutParts(fn, sf)
    body = text.slice(start, fn.body.getEnd())
    for (const cut of [...statements].sort((a, b) => b.start - a.start))
      body = `${body.slice(0, cut.start - start)}${body.slice(cut.end - start)}`
    for (const cut of params) cuts.push({ start: cut.start, end: cut.end, with: '' })
    cuts.push({ start, end: fn.body.getEnd(), with: '{}' })
    skips = skipCalls(fn, sf)
  }
  let rest = text
  for (const cut of [...cuts].sort((a, b) => b.start - a.start))
    rest = `${rest.slice(0, cut.start)}${cut.with}${rest.slice(cut.end)}`
  return { rest, body, rows, skips }
}

const SKIP_METHODS = new Set(['skip', 'fixme', 'fail'])

/** Calls that set only a timeout, as Playwright does inside a hook (`test.setTimeout(…)`, `test.slow()`). */
const TIMEOUT_METHODS = new Set(['setTimeout', 'slow'])

/**
 * A hook as it counts, without its timeout, which changes no expectation (the manager's ruling, wave
 * 4): Vitest's number argument (`beforeEach(fn, 20_000)`), and the statements of its callback that
 * call `setTimeout(…)` or `slow(…)` on `test`, `test.info()` or a parameter of the callback
 * (Playwright's `test.setTimeout(30_000)`, `testInfo.setTimeout(…)`, `test.slow()`).
 * @param {string} text a hook call
 * @returns {string}
 */
function countedHook(text) {
  const found = callIn(text)
  if (!found) return text
  const { call, sf } = found
  /** @type {{ start: number, end: number }[]} */
  const cuts = []
  call.arguments.forEach((arg, i) => {
    const before = call.arguments[i - 1]
    if (before && ts.isNumericLiteral(arg)) cuts.push({ start: before.getEnd(), end: arg.getEnd() })
  })
  const fn = [...call.arguments].reverse().find((a) => ts.isArrowFunction(a) || ts.isFunctionExpression(a))
  if (fn && (ts.isArrowFunction(fn) || ts.isFunctionExpression(fn))) {
    const { statements, params } = timeoutParts(fn, sf)
    cuts.push(...statements, ...params)
  }
  let out = text
  for (const cut of cuts.sort((a, b) => b.start - a.start)) out = `${out.slice(0, cut.start)}${out.slice(cut.end)}`
  return out
}

/**
 * The parts of a test or hook callback that only set its timeout: the statements calling
 * `setTimeout(…)` or `slow(…)` on `test`, `test.info()` or a parameter, and the trailing parameters
 * (a name, as `testInfo`) that nothing else in the body then uses, so a callback that gains a
 * `testInfo` only for its timeout reads as it was. Any other use of the parameter keeps it.
 * @param {ts.ArrowFunction | ts.FunctionExpression} fn
 * @param {ts.SourceFile} sf
 * @returns {{ statements: { start: number, end: number }[], params: { start: number, end: number }[] }}
 */
function timeoutParts(fn, sf) {
  const owners = new Set(['test', 'it', 'test.info()'])
  for (const p of fn.parameters) if (ts.isIdentifier(p.name)) owners.add(p.name.text)
  /** @type {ts.Node[]} */
  const cutNodes = []
  /** @param {ts.Node} node */
  const walk = (node) => {
    if (ts.isExpressionStatement(node)) {
      const e = ts.isAwaitExpression(node.expression) ? node.expression.expression : node.expression
      if (
        ts.isCallExpression(e) &&
        ts.isPropertyAccessExpression(e.expression) &&
        TIMEOUT_METHODS.has(e.expression.name.text) &&
        owners.has(e.expression.expression.getText(sf))
      ) {
        cutNodes.push(node)
        return
      }
    }
    ts.forEachChild(node, walk)
  }
  walk(fn.body)
  /** @param {string} name @returns {boolean} is the name used outside the cut statements */
  const usedElsewhere = (name) => {
    let used = false
    /** @param {ts.Node} node */
    const look = (node) => {
      if (used || cutNodes.includes(node)) return
      if (ts.isIdentifier(node) && node.text === name) used = true
      else ts.forEachChild(node, look)
    }
    look(fn.body)
    return used
  }
  /** @type {{ start: number, end: number }[]} */
  const params = []
  for (let i = fn.parameters.length - 1; i >= 0; i--) {
    const p = /** @type {ts.ParameterDeclaration} */ (fn.parameters[i])
    if (!ts.isIdentifier(p.name) || usedElsewhere(p.name.text)) break
    const before = fn.parameters[i - 1]
    params.push({ start: before ? before.getEnd() : p.getStart(sf), end: p.getEnd() })
  }
  return { statements: cutNodes.map((n) => ({ start: n.getStart(sf), end: n.getEnd() })), params }
}

/** @param {HookEntry[]} hooks @returns {number} the skip calls in their callbacks (see `skipCalls`) */
const skipsIn = (hooks) => hooks.reduce((n, h) => n + splitBody(h.text).skips, 0)

/**
 * The calls in a test callback's body that skip the test (or mark it as failing) from inside it:
 * `test.skip(…)`, `test.fixme(…)`, `test.fail(…)`, `it.skip(…)` and the like, `test.info().skip(…)`,
 * `<parameter>.skip(…)` on a parameter of the callback (Vitest's `ctx.skip()`, Playwright's
 * `testInfo.skip()`), and `skip(…)` destructured from a parameter (`({ skip }) => …`).
 * @param {ts.ArrowFunction | ts.FunctionExpression} fn
 * @param {ts.SourceFile} sf
 * @returns {number}
 */
function skipCalls(fn, sf) {
  const owners = new Set(['test', 'it', 'test.info()'])
  /** @type {Set<string>} */
  const bare = new Set()
  for (const p of fn.parameters) {
    if (ts.isIdentifier(p.name)) owners.add(p.name.text)
    else if (ts.isObjectBindingPattern(p.name))
      for (const el of p.name.elements) {
        const prop = el.propertyName && ts.isIdentifier(el.propertyName) ? el.propertyName.text : ts.isIdentifier(el.name) ? el.name.text : ''
        if (SKIP_METHODS.has(prop) && ts.isIdentifier(el.name)) bare.add(el.name.text)
      }
  }
  let n = 0
  /** @param {ts.Node} node */
  const walk = (node) => {
    if (ts.isCallExpression(node)) {
      const e = node.expression
      if (ts.isPropertyAccessExpression(e) && SKIP_METHODS.has(e.name.text) && owners.has(e.expression.getText(sf))) n++
      else if (ts.isIdentifier(e) && bare.has(e.text)) n++
    }
    ts.forEachChild(node, walk)
  }
  walk(fn.body)
  return n
}

/**
 * Does the new table keep every old row unchanged (rows added are new checks)?
 * @param {string[] | null} oldRows
 * @param {string[] | null} newRows
 * @returns {boolean}
 */
function keepsRows(oldRows, newRows) {
  if (oldRows === null || newRows === null) return oldRows === newRows
  /** @type {Map<string, number>} */
  const pool = new Map()
  for (const r of newRows) pool.set(r, (pool.get(r) ?? 0) + 1)
  for (const r of oldRows) {
    const n = pool.get(r) ?? 0
    if (n === 0) return false
    pool.set(r, n - 1)
  }
  return true
}

/** Plain describe headers (Vitest's, Playwright's): adding or removing one around a test changes nothing it runs. */
const PLAIN_DESCRIBES = new Set(['describe', 'test.describe'])

/** @param {TestEntry} t @returns {string[]} */
const effectiveHeaders = (t) => t.headers.map(countedHeader).filter((h) => !PLAIN_DESCRIBES.has(h))

/** @param {TestEntry} t @returns {string[]} its annotations that count (`countedAnnotation`) */
const effectiveAnnotations = (t) => t.annotations.map(countedAnnotation).filter((a) => a !== null)

/** @param {string[]} texts @returns {string} the token keys of some snippets, as one key */
const keysOf = (texts) => texts.map(tokenKey).join('\u0002')

/** @param {string[]} texts @param {string} none @returns {string} some snippets on one line each, for a report */
const shown = (texts, none) => texts.map((t) => t.replace(/\s+/g, ' ')).join('; ') || none

/** @param {TestEntry} t @returns {string} its title without the IDs at its start */
const bareTitle = (t) => (t.ids.length > 0 ? t.title.slice(t.ids.join(' ').length).replace(/^ /, '') : t.title)

/** @param {string[]} chain @param {string} title */
const testKey = (chain, title) => JSON.stringify([...chain, title])

/** @param {string[]} prefix @param {string[]} chain */
const isPrefix = (prefix, chain) => prefix.every((p, i) => chain[i] === p)

/**
 * The record lines of some messages: the IDs they name with a reason, and the lines that look like
 * a record but do not have its form. A record starts its line, as `merge-task.sh` copies only such
 * lines into the merge commit; an indented one does not count.
 * @param {string[]} texts
 * @returns {{ named: Set<string>, malformed: string[] }}
 */
export function readRecords(texts) {
  const named = new Set()
  /** @type {string[]} */
  const malformed = []
  for (const text of texts)
    for (const raw of text.split('\n')) {
      const line = raw.trimEnd()
      if (!line.trimStart().startsWith('Behaviour-change:')) continue
      const m = RECORD_RE.exec(line)
      if (!m?.[1]) malformed.push(line)
      else for (const id of m[1].split(', ')) named.add(id)
    }
  return { named, malformed }
}

/**
 * @param {{ root: string, trailers?: string | string[] }} options `root`: the repository's top;
 *   `trailers`: the `MT_TRAILERS` lines (the CLI passes the variable; this function reads no environment)
 * @returns {BehaviourResult}
 */
export function checkBehaviourChange({ root, trailers = '' }) {
  const { mode, base } = diffBase(root)
  const short = shortName(root, base)
  const files = changedFiles(root, base).filter(isSpecPath)
  /** @type {BehaviourResult} */
  const result = { status: 'skipped', mode, base, short, files, changed: [], missing: [], warnings: [], errors: [] }
  if (files.length === 0) return result

  const storiesDir = join(root, 'docs', 'stories')
  const catalogue = readCatalogue(storiesDir, join(storiesDir, 'README.md'))
  const README = 'docs/stories/README.md'
  const atBase = filesAtBase(root, base, [README, ...files])
  const baseReadme = atBase.get(README) ?? null
  const basePrefixes = baseReadme === null ? catalogue.prefixes : new Set(readAreas(baseReadme).map((a) => a.prefix))
  const renames = renamedFiles(root, base)

  /** @type {Map<string, { tests: TestEntry[], hooks: HookEntry[] }>} the base side, by base path */
  const before = new Map()
  /** @type {Map<string, { tests: TestEntry[], hooks: HookEntry[] }>} the new side, by path */
  const after = new Map()
  for (const file of files) {
    const old = atBase.get(file) ?? null
    if (old !== null) {
      const read = readSpec(old, file, basePrefixes)
      for (const e of read.parseErrors) result.warnings.push(`at the base ${short}: ${e}`)
      before.set(file, read)
    }
    if (isFile(join(root, file))) {
      const read = readSpec(readFileSync(join(root, file), 'utf8'), file, catalogue.prefixes)
      if (read.parseErrors.length > 0) result.errors.push(...read.parseErrors)
      after.set(file, read)
    }
  }
  if (result.errors.length > 0) {
    result.status = 'failed'
    return result
  }

  /** @type {Map<TestEntry, string>} */
  const keys = new Map()
  /** @param {TestEntry} t */
  const bodyKey = (t) => {
    let k = keys.get(t)
    if (k === undefined) keys.set(t, (k = tokenKey(t.textWithoutTitle)))
    return k
  }

  /** @type {{ test: TestEntry, file: string, target: string, match: TestEntry | null, how: 'same' | 'moved' | 'retitled' | 'tagged' | null }[]} */
  const checked = []
  for (const [file, read] of before)
    for (const test of read.tests)
      if (test.ids.length > 0) checked.push({ test, file, target: renames.get(file) ?? file, match: null, how: null })
  /** @type {Set<TestEntry>} */
  const taken = new Set()
  /** @type {Map<string, TestEntry[]>} the new side's tests by describe chain and title, in file order */
  const byKey = new Map()
  for (const read of after.values())
    for (const t of read.tests) {
      const key = testKey(t.describe, t.title)
      const list = byKey.get(key)
      if (list) list.push(t)
      else byKey.set(key, [t])
    }
  /** @param {TestEntry} test */
  const free = (test) => (byKey.get(testKey(test.describe, test.title)) ?? []).filter((t) => !taken.has(t))

  // 1. The same file (after a rename), the same describe chain and title; duplicates pair in order.
  for (const c of checked) {
    const m = free(c.test).find((t) => t.file === c.target)
    if (m) {
      c.match = m
      c.how = 'same'
      taken.add(m)
    }
  }
  // 2. A move: exactly one other changed spec file holds that chain and title.
  for (const c of checked) {
    if (c.match) continue
    const elsewhere = free(c.test).filter((t) => t.file !== c.target)
    const m = new Set(elsewhere.map((t) => t.file)).size === 1 ? elsewhere[0] : undefined
    if (m) {
      c.match = m
      c.how = 'moved'
      taken.add(m)
    }
  }
  // 3. A retitle: the same file, the same tokens but the title, and all the old IDs kept.
  for (const c of checked) {
    if (c.match) continue
    const body = bodyKey(c.test)
    const m = after
      .get(c.target)
      ?.tests.find((t) => !taken.has(t) && c.test.ids.every((id) => t.ids.includes(id)) && bodyKey(t) === body)
    if (m) {
      c.match = m
      c.how = 'retitled'
      taken.add(m)
    }
  }
  // 4. IDs added while the body changed: the same file and describe chain, the same title once the
  //    IDs at its start are removed, and all the old IDs kept. It is compared below like any other.
  for (const c of checked) {
    if (c.match) continue
    const key = testKey(c.test.describe, bareTitle(c.test))
    const m = after
      .get(c.target)
      ?.tests.find((t) => !taken.has(t) && testKey(t.describe, bareTitle(t)) === key && c.test.ids.every((id) => t.ids.includes(id)))
    if (m) {
      c.match = m
      c.how = 'tagged'
      taken.add(m)
    }
  }

  for (const c of checked) {
    /** @param {ChangeKind} kind @param {string | null} [detail] */
    const count = (kind, detail = null) =>
      result.changed.push({
        file: c.file,
        line: c.test.line,
        title: c.test.title,
        ids: c.test.ids,
        kind,
        now: c.match ? `${c.match.file}:${c.match.line}` : null,
        detail,
      })
    const match = c.match
    if (!match) {
      const body = bodyKey(c.test)
      const lostAnId = after.get(c.target)?.tests.some((t) => bodyKey(t) === body)
      count(lostAnId ? 'retitled' : 'deleted')
      continue
    }
    // Compared without their titles, which pass 1 and 2 matched and pass 3 and 4 allow to differ.
    const oldText = c.test.textWithoutTitle
    const newText = match.textWithoutTitle
    if (c.how !== 'retitled' && newText !== oldText && tokenKey(newText) !== tokenKey(oldText)) {
      // Lines added count as no change only inside the callback's body, and rows only added to an
      // `.each` table; elsewhere (options) any change counts, so `skip: true` on a line of its own does,
      // except a `timeout`, `retry` or `repeats` option, which `splitBody` leaves out.
      const old = splitBody(oldText)
      const now = splitBody(newText)
      const kept = tokenKey(old.rest) === tokenKey(now.rest) && keepsRows(old.rows, now.rows)
      const added = kept ? addedLines(old.body, now.body) : null
      if (added === null || added.some((l) => /^return(?![\w$])/.test(l))) {
        count('modified')
        continue
      }
      if (now.skips > old.skips) {
        count('modified', 'a skip call added in its body')
        continue
      }
    }
    const oldHeaders = effectiveHeaders(c.test)
    const newHeaders = effectiveHeaders(match)
    if (keysOf(oldHeaders) !== keysOf(newHeaders)) {
      count('modified', `${oldHeaders.join(' > ') || 'describe'} → ${newHeaders.join(' > ') || 'describe'}`)
      continue
    }
    // Playwright's title-less `test.skip(…)`, `test.use(…)` … of its file and describes, added,
    // changed or removed.
    const oldNotes = effectiveAnnotations(c.test)
    const newNotes = effectiveAnnotations(match)
    if (keysOf(oldNotes) !== keysOf(newNotes)) {
      count('modified', `${shown(oldNotes, 'none')} → ${shown(newNotes, 'none')}`)
      continue
    }
    const oldHooks = (before.get(c.file)?.hooks ?? []).filter((h) => isPrefix(h.describe, c.test.describe))
    const newHooks = (after.get(match.file)?.hooks ?? []).filter((h) => isPrefix(h.describe, match.describe))
    /** @type {Map<HookEntry, string>} */
    const hookTexts = new Map()
    /** @param {HookEntry} h */
    const hookText = (h) => {
      let t = hookTexts.get(h)
      if (t === undefined) hookTexts.set(h, (t = countedHook(h.text)))
      return t
    }
    const lost = oldHooks.find((h) => {
      const old = hookText(h)
      return !newHooks.some((n) => {
        const now = hookText(n)
        return n.name === h.name && (now === old || keepsLines(old, now) || tokenKey(now) === tokenKey(old))
      })
    })
    if (lost) count('hook', `${lost.name} at ${c.file}:${lost.startLine}`)
    else if (skipsIn(newHooks) > skipsIn(oldHooks)) count('hook', 'a skip call added in a hook')
  }

  const { named, malformed } = readRecords([...branchMessages(root, mode, base), ...[trailers].flat()])
  for (const line of malformed)
    result.warnings.push(`malformed record "${line}"; the form, at the start of a line, is: ${RECORD_FORM}`)
  const known = new Set(catalogue.rules.map((r) => r.id))
  for (const id of [...named].sort())
    if (!known.has(id)) result.warnings.push(`Behaviour-change names ${id}, which the catalogue lacks`)
  result.missing = [...new Set(result.changed.flatMap((c) => c.ids))].filter((id) => !named.has(id)).sort()
  result.status = result.missing.length > 0 ? 'failed' : 'passed'
  return result
}

/**
 * The CLI's report; its last line is the summary (`behaviour: …`), which the gate shows.
 * @param {BehaviourResult} r
 * @returns {string}
 */
export function formatResult(r) {
  /** @type {string[]} */
  const lines = []
  if (r.status === 'skipped') return `behaviour: skipped (no changes since ${r.short})`
  lines.push(`behaviour: ${r.files.length} spec files changed since ${r.short} (${r.mode === 'merge' ? 'the merge' : 'the merge base'})`)
  for (const e of r.errors) lines.push(e)
  for (const c of r.changed) {
    const where = c.detail ? ` (${c.detail})` : c.now && c.now !== `${c.file}:${c.line}` ? ` (now ${c.now})` : ''
    const label = c.kind === 'deleted' ? 'deleted (no test with its describe chain and title, nor one with its text keeping its IDs)' : c.kind
    lines.push(`  ${c.file}:${c.line} '${c.title}' [${c.ids.join(' ')}] ${label}${where}`)
  }
  for (const w of r.warnings) lines.push(`warning: ${w}`)
  if (r.errors.length > 0) {
    const files = [...new Set(r.errors.map((e) => e.slice(0, e.indexOf(':'))))]
    lines.push(`behaviour: failed (${files.join(', ')} ${files.length === 1 ? 'does' : 'do'} not parse)`)
  } else if (r.status === 'failed') {
    lines.push(`  name each ID in a commit of the branch or a merge-task.sh --trailer: ${RECORD_FORM}`)
    lines.push(`behaviour: failed (${r.changed.length} changed tagged tests; not named: ${r.missing.join(', ')})`)
  } else if (r.changed.length > 0) lines.push(`behaviour: passed (${r.changed.length} changed tagged tests, each ID named)`)
  else lines.push(`behaviour: passed (no tagged test changed)`)
  return lines.join('\n')
}

/** @param {string[]} argv @returns {number} */
function main(argv) {
  if (argv.length > 0) {
    console.error('usage: node scripts/check-behaviour-change.mjs   (no arguments; MT_TRAILERS adds record lines)')
    return 2
  }
  try {
    const result = checkBehaviourChange({ root: topLevel(process.cwd()), trailers: process.env.MT_TRAILERS ?? '' })
    console.log(formatResult(result))
    return result.status === 'failed' ? 1 : 0
  } catch (e) {
    console.log(`behaviour: failed (${e instanceof Error ? e.message : String(e)})`)
    return 1
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url))
  process.exitCode = main(process.argv.slice(2))
