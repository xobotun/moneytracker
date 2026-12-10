// Reads spec files with the TypeScript compiler API: every `it` / `test` call (also `.each`,
// `.skip`, `.only`, `.todo`, `.fails`, `.skipIf(…)` …) with its describe chain, title, the story
// IDs at the title's start, its text and line range, the header of each enclosing describe, and
// the hooks of each describe. Used by
// `story-coverage.mjs` and `check-behaviour-change.mjs`. Contract: docs/plans/2026-12-10-stories-build-design.md §3.1–§3.2.

import { readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'
import ts from 'typescript'

/**
 * `headers` runs parallel to `describe`: each enclosing describe's callee with its modifiers and
 * the arguments besides its title and callback (`describe`, `describe.skip`,
 * `describe.skipIf(cond)`, `describe.each([[1], [2]])`, `describe({ timeout: 10 })`).
 * @typedef {{ file: string, line: number, kind: 'it' | 'test', modifiers: string[],
 *   describe: string[], headers: string[], title: string, ids: string[], text: string,
 *   textWithoutTitle: string, startLine: number, endLine: number, titleStart: number,
 *   titleEnd: number }} TestEntry
 * @typedef {{ file: string, describe: string[], name: 'beforeEach' | 'beforeAll' | 'afterEach' | 'afterAll',
 *   text: string, startLine: number, endLine: number }} HookEntry
 */

const HOOKS = new Set(['beforeEach', 'beforeAll', 'afterEach', 'afterAll'])
/** Property names that turn `it` into a modifier call, or into a call that returns the runner. */
const RUNNER_MAKERS = new Set(['each', 'skipIf', 'runIf', 'for'])
const SKIP_DIRS = new Set(['node_modules', 'dist', '.claude'])
const ID_AT_START_RE = /^([A-Z]{2,6})-\d{2}\.\d+(?= |$)/

/**
 * The IDs `<PREFIX>-<NN>.<n>` at the very start of a title, each followed by a space or the end;
 * reading stops at the first other token. Only prefixes in `prefixes` count.
 * @param {string} title
 * @param {Set<string>} prefixes
 * @returns {string[]}
 */
export function idsAtStart(title, prefixes) {
  /** @type {string[]} */
  const ids = []
  let rest = title
  for (;;) {
    const m = ID_AT_START_RE.exec(rest)
    if (!m?.[1] || !prefixes.has(m[1])) break
    ids.push(m[0])
    rest = rest.slice(m[0].length + 1)
  }
  return ids
}

/**
 * The spec files (`*.spec.ts`) under `src/`, `scripts/` and `e2e/` of `root`, sorted, as paths
 * relative to `root`. `node_modules`, `dist` and `.claude` are skipped. Only files count: Playwright
 * keeps screenshots in folders named after their spec file (`e2e/__screenshots__/<platform>/<project>/
 * looks.spec.ts/`), which are walked like any folder.
 * @param {string} root
 * @returns {string[]}
 */
export function listSpecFiles(root) {
  /** @type {string[]} */
  const found = []
  /** @param {string} rel */
  const walk = (rel) => {
    /** @type {string[]} */
    let names
    try {
      names = readdirSync(join(root, rel))
    } catch {
      return
    }
    for (const name of names) {
      if (SKIP_DIRS.has(name)) continue
      const path = `${rel}/${name}`
      /** @type {import('node:fs').Stats} */
      let stats
      try {
        stats = statSync(join(root, path))
      } catch {
        continue // a link to nothing
      }
      if (stats.isDirectory()) walk(path)
      else if (stats.isFile() && name.endsWith('.spec.ts')) found.push(path)
    }
  }
  for (const top of ['src', 'scripts', 'e2e']) walk(top)
  return found.sort()
}

/**
 * What a call's callee says about it: `base` (`it`, `describe`, a hook …) and the property names
 * between (`['skip']`, `['each']`), or null when it is no such chain.
 * `it.each(table)(…)` and `it.skipIf(c)(…)` have a call as callee: the chain is the inner callee's.
 * @param {ts.Expression} callee
 * @returns {{ base: string, modifiers: string[], viaMaker: boolean } | null}
 */
function chainOf(callee) {
  /** @type {string[]} */
  const modifiers = []
  let viaMaker = false
  let node = callee
  if (ts.isCallExpression(node) || ts.isTaggedTemplateExpression(node)) {
    viaMaker = true
    node = ts.isCallExpression(node) ? node.expression : node.tag
  }
  while (ts.isPropertyAccessExpression(node)) {
    modifiers.unshift(node.name.text)
    node = node.expression
  }
  if (!ts.isIdentifier(node)) return null
  if (viaMaker && !modifiers.some((m) => RUNNER_MAKERS.has(m))) return null
  return { base: node.text, modifiers, viaMaker }
}

/**
 * The title of a call's first argument: a string or template literal gives its text (a template
 * literal its raw text), anything else null.
 * @param {ts.Expression | undefined} arg
 * @param {ts.SourceFile} sf
 * @returns {string | null}
 */
function literalTitle(arg, sf) {
  if (!arg) return null
  if (ts.isStringLiteral(arg) || ts.isNoSubstitutionTemplateLiteral(arg)) return arg.text
  if (ts.isTemplateExpression(arg)) return arg.getText(sf).slice(1, -1)
  return null
}

/**
 * Reads one spec file.
 * @param {string} source
 * @param {string} file
 * @param {Set<string>} prefixes the areas table's prefixes
 * @returns {{ tests: TestEntry[], hooks: HookEntry[], dynamic: number[], parseErrors: string[] }}
 */
export function readSpec(source, file, prefixes) {
  const sf = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS)
  /** @type {TestEntry[]} */
  const tests = []
  /** @type {HookEntry[]} */
  const hooks = []
  /** @type {number[]} */
  const dynamic = []
  // `parseDiagnostics` is internal to TypeScript's SourceFile type.
  const diagnostics = /** @type {ts.Diagnostic[]} */ (
    /** @type {{ parseDiagnostics?: ts.Diagnostic[] }} */ (/** @type {unknown} */ (sf)).parseDiagnostics ?? []
  )
  const parseErrors = diagnostics.map((d) => {
    const { line } = sf.getLineAndCharacterOfPosition(d.start ?? 0)
    return `${file}:${line + 1}: ${ts.flattenDiagnosticMessageText(d.messageText, ' ')}`
  })
  /** @type {Set<ts.Node>} */
  const makers = new Set()
  /** @param {number} pos */
  const lineOf = (pos) => sf.getLineAndCharacterOfPosition(pos).line + 1

  /**
   * @param {ts.Node} node
   * @param {string[]} chain the enclosing describe titles
   * @param {string[]} headers the enclosing describe headers, parallel to `chain`
   */
  const visit = (node, chain, headers) => {
    if (ts.isCallExpression(node) && !makers.has(node)) {
      const info = chainOf(node.expression)
      // `it.each(table)` inside `it.each(table)(title, fn)` is not a test of its own.
      if (info?.viaMaker) makers.add(/** @type {ts.CallExpression} */ (node.expression))
      const first = node.arguments[0]
      if (info && (info.base === 'it' || info.base === 'test')) {
        const title = literalTitle(first, sf)
        if (title === null || !first) dynamic.push(lineOf(node.getStart(sf)))
        else {
          const start = node.getStart(sf)
          const text = node.getText(sf)
          const titleStart = first.getStart(sf)
          const titleEnd = first.getEnd()
          tests.push({
            file,
            line: lineOf(start),
            kind: info.base,
            modifiers: info.modifiers,
            describe: chain,
            headers,
            title,
            ids: idsAtStart(title, prefixes),
            text,
            textWithoutTitle: `${text.slice(0, titleStart - start)}''${text.slice(titleEnd - start)}`,
            startLine: lineOf(start),
            endLine: lineOf(node.getEnd()),
            titleStart,
            titleEnd,
          })
        }
      } else if (info && info.base === 'describe') {
        const title = literalTitle(first, sf) ?? '<expr>'
        const inner = [...chain, title]
        const extra = node.arguments
          .slice(1)
          .filter((a) => !ts.isArrowFunction(a) && !ts.isFunctionExpression(a))
          .map((a) => a.getText(sf))
        const callee = node.expression.getText(sf)
        const innerHeaders = [...headers, extra.length > 0 ? `${callee}(${extra.join(', ')})` : callee]
        visit(node.expression, chain, headers)
        for (const arg of node.arguments) visit(arg, inner, innerHeaders)
        return
      } else if (info && !info.viaMaker && info.modifiers.length === 0 && HOOKS.has(info.base)) {
        hooks.push({
          file,
          describe: chain,
          name: /** @type {HookEntry['name']} */ (info.base),
          text: node.getText(sf),
          startLine: lineOf(node.getStart(sf)),
          endLine: lineOf(node.getEnd()),
        })
      }
    }
    ts.forEachChild(node, (child) => visit(child, chain, headers))
  }
  visit(sf, [], [])
  return { tests, hooks, dynamic, parseErrors }
}
