// Reads spec files with the TypeScript compiler API: every `it` / `test` call (also `.each`,
// `.skip`, `.only`, `.todo`, `.fails`, `.skipIf(…)` …) with its describe chain, title, the story
// IDs at the title's start, its text and line range, the header of each enclosing describe, the
// title-less annotations of the file and of each enclosing describe, and the hooks of each
// describe. Used by `story-coverage.mjs`, `check-behaviour-change.mjs` and `tag-tests.mjs`.
// Contract: docs/plans/2026-12-10-stories-build-design.md §3.1–§3.2.
//
// Whose calls count: `it`, `test`, `describe` (`suite`) and the four hooks as Vitest exports them
// or Playwright's `test`: imported from `vitest`, `@playwright/test` or a module of the project (a
// relative import, such as the e2e helpers' `test`, or one through the `@/` alias), aliased, made with `<runner>.extend(…)`, or
// used as a global (no import or declaration of the name in the file). A function, variable,
// parameter or another package's export of that name, in the file or in a nested scope, is none.
//
// Playwright's calls on `test` are read for what they are:
// - `test.describe(…)` with `.skip`, `.only`, `.fixme`, `.serial`, `.parallel` (and an anonymous
//   `test.describe(() => …)`, titled '') is a describe with its header;
// - `test.beforeEach`, `afterEach`, `beforeAll`, `afterAll` (titled or not) are hooks;
// - `test.step(…)`, `test.info()`, `test.extend(…)`, `test.expect`, `test.setTimeout(…)` are no tests;
// - `test.skip`, `fixme`, `fail` and `slow` declare a test when they have a title (a literal first
//   argument, or a callback after a first argument that is no function); otherwise they are
//   annotations, as are `test.use(…)` and `test.describe.configure(…)`. An annotation at the file's
//   level or a describe's (outside any test or hook) applies to every test there, also to those
//   written above it; one inside a test or a hook is part of that call's text.

import { readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'
import ts from 'typescript'

/**
 * `headers` runs parallel to `describe`: each enclosing describe's callee with its modifiers and
 * the arguments besides its title and callback (`describe`, `describe.skip`,
 * `describe.skipIf(cond)`, `describe.each([[1], [2]])`, `describe({ timeout: 10 })`,
 * `test.describe.serial`). `annotations`: the text of each title-less annotation of the file and
 * of each enclosing describe, outermost first, in the order written (`test.skip()`,
 * `test.use({ locale: 'de-DE' })`).
 * @typedef {{ file: string, line: number, kind: 'it' | 'test', modifiers: string[],
 *   describe: string[], headers: string[], annotations: string[], title: string, ids: string[],
 *   text: string, textWithoutTitle: string, startLine: number, endLine: number,
 *   titleStart: number, titleEnd: number }} TestEntry
 * @typedef {{ file: string, describe: string[], name: 'beforeEach' | 'beforeAll' | 'afterEach' | 'afterAll',
 *   text: string, startLine: number, endLine: number }} HookEntry
 */

const HOOKS = new Set(['beforeEach', 'beforeAll', 'afterEach', 'afterAll'])
/** The runner names, each with what it is: Vitest's exports (`suite` is `describe`), Playwright's `test`. */
const RUNNERS = new Map([
  ['it', 'it'],
  ['test', 'test'],
  ['describe', 'describe'],
  ['suite', 'describe'],
  ...[...HOOKS].map((h) => /** @type {[string, string]} */ ([h, h])),
])
/** Property names that turn `it` into a modifier call, or into a call that returns the runner. */
const RUNNER_MAKERS = new Set(['each', 'skipIf', 'runIf', 'for'])
/** Calls on Playwright's `test` that are no test, describe, hook or annotation. */
const NOT_TESTS = new Set(['step', 'info', 'extend', 'expect', 'setTimeout'])
/** Playwright's calls that declare a test with a title, and annotate their scope without one. */
const TITLED_OR_NOT = new Set(['skip', 'fixme', 'fail', 'slow'])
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
 * What a call's callee says about it: `base` (the identifier at its root) and the property names
 * between (`['skip']`, `['each']`, `['describe', 'skip']`), or null when it is no such chain.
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

/** @param {ts.Node | undefined} node @returns {node is ts.ArrowFunction | ts.FunctionExpression} */
const isCallback = (node) => !!node && (ts.isArrowFunction(node) || ts.isFunctionExpression(node))

/**
 * What a call of a runner is, from what the runner is (`it`, `test`, `describe`, a hook), the
 * property names after it and its arguments; null when it is none of them (a step, `test.info()` …).
 * @param {string} runner
 * @param {string[]} modifiers
 * @param {ts.NodeArray<ts.Expression>} args
 * @param {ts.SourceFile} sf
 * @returns {'test' | 'describe' | 'hook' | 'annotation' | null}
 */
function callKind(runner, modifiers, args, sf) {
  if (runner === 'describe') return 'describe'
  if (HOOKS.has(runner)) return modifiers.length === 0 ? 'hook' : null
  const [first] = modifiers
  if (first === undefined) return 'test'
  if (first === 'describe') return modifiers[1] === 'configure' ? 'annotation' : 'describe'
  if (HOOKS.has(first)) return modifiers.length === 1 ? 'hook' : null
  if (NOT_TESTS.has(first)) return null
  if (first === 'use') return 'annotation'
  if (TITLED_OR_NOT.has(first)) {
    const [title, ...rest] = args
    const titled = !!title && !isCallback(title) && (literalTitle(title, sf) !== null || rest.some(isCallback))
    return titled ? 'test' : 'annotation'
  }
  return 'test'
}

/**
 * The names a binding (an identifier or a destructuring pattern) declares.
 * @param {ts.BindingName} name
 * @returns {string[]}
 */
function bindingNames(name) {
  if (ts.isIdentifier(name)) return [name.text]
  return name.elements.flatMap((e) => (ts.isOmittedExpression(e) ? [] : bindingNames(e.name)))
}

/**
 * What a variable's initializer makes of it: `<runner>.extend(…)` (also chained) gives that
 * runner (`it` or `test`), anything else null.
 * @param {ts.Expression | undefined} init
 * @param {Map<string, string>} runners
 * @returns {string | null}
 */
function extendOf(init, runners) {
  if (!init || !ts.isCallExpression(init) || !ts.isPropertyAccessExpression(init.expression)) return null
  if (init.expression.name.text !== 'extend') return null
  const target = init.expression.expression
  const runner = ts.isIdentifier(target) ? (runners.get(target.text) ?? null) : extendOf(target, runners)
  return runner === 'it' || runner === 'test' ? runner : null
}

/**
 * The names some statements declare directly (functions, classes, variables), each with the
 * runner it is (a `<runner>.extend(…)`, also of a runner declared before it) or null.
 * @param {readonly ts.Statement[]} statements
 * @param {Map<string, string>} runners
 * @returns {Map<string, string | null>}
 */
function declaredBy(statements, runners) {
  /** @type {Map<string, string | null>} */
  const names = new Map()
  let known = runners
  for (const s of statements) {
    if ((ts.isFunctionDeclaration(s) || ts.isClassDeclaration(s)) && s.name) names.set(s.name.text, null)
    else if (ts.isVariableStatement(s))
      for (const d of s.declarationList.declarations)
        if (ts.isIdentifier(d.name)) {
          const runner = extendOf(d.initializer, known)
          names.set(d.name.text, runner)
          if (runner !== null) known = redeclare(known, new Map([[d.name.text, runner]]))
        } else for (const n of bindingNames(d.name)) names.set(n, null)
  }
  return names
}

/**
 * The runners with some names declared over them: a name with a runner becomes it, one without
 * stops being a runner. The same map when nothing changes.
 * @param {Map<string, string>} runners
 * @param {Map<string, string | null>} names
 * @returns {Map<string, string>}
 */
function redeclare(runners, names) {
  let out = runners
  for (const [name, runner] of names) {
    if (runner === null ? !out.has(name) : out.get(name) === runner) continue
    if (out === runners) out = new Map(runners)
    if (runner === null) out.delete(name)
    else out.set(name, runner)
  }
  return out
}

/**
 * The runners of a file's top level, by local name: the imports from `vitest`, `@playwright/test`
 * (its `test` only) or a module of the project (relative, or `@/…`); the `<runner>.extend(…)` variables; and each runner
 * name the file neither imports nor declares (a global).
 * @param {ts.SourceFile} sf
 * @returns {Map<string, string>}
 */
function topLevelRunners(sf) {
  /** @type {Map<string, string>} */
  const runners = new Map()
  /** @type {Set<string>} */
  const imported = new Set()
  for (const s of sf.statements) {
    if (!ts.isImportDeclaration(s) || !s.importClause || s.importClause.isTypeOnly) continue
    const from = ts.isStringLiteral(s.moduleSpecifier) ? s.moduleSpecifier.text : ''
    const clause = s.importClause
    if (clause.name) imported.add(clause.name.text)
    const named = clause.namedBindings
    if (!named) continue
    if (ts.isNamespaceImport(named)) {
      imported.add(named.name.text)
      continue
    }
    for (const el of named.elements) {
      if (el.isTypeOnly) continue
      imported.add(el.name.text)
      const exported = (el.propertyName ?? el.name).text
      const runner = RUNNERS.get(exported)
      // A module of the project: a relative path, or `@/…` (the alias for `src/` in vite.config.ts and tsconfig.app.json).
      const fromProject = from.startsWith('.') || from.startsWith('@/')
      const fromRunner = from === 'vitest' || fromProject || (from === '@playwright/test' && exported === 'test')
      if (runner && fromRunner) runners.set(el.name.text, runner)
    }
  }
  const declared = declaredBy(sf.statements, runners)
  for (const [name, runner] of RUNNERS) if (!imported.has(name) && !declared.has(name)) runners.set(name, runner)
  return redeclare(runners, declared)
}

/**
 * The runners inside `node` when it opens a scope (a function's parameters, a block's
 * declarations, a loop's or a catch clause's variables); `runners` otherwise.
 * @param {ts.Node} node
 * @param {Map<string, string>} runners
 * @returns {Map<string, string>}
 */
function runnersIn(node, runners) {
  /** @type {Map<string, string | null>} */
  let names
  if (ts.isBlock(node) || ts.isModuleBlock(node)) names = declaredBy(node.statements, runners)
  else if (ts.isCaseBlock(node)) names = declaredBy(node.clauses.flatMap((c) => [...c.statements]), runners)
  else if (
    ts.isFunctionDeclaration(node) ||
    ts.isFunctionExpression(node) ||
    ts.isArrowFunction(node) ||
    ts.isMethodDeclaration(node) ||
    ts.isConstructorDeclaration(node) ||
    ts.isGetAccessorDeclaration(node) ||
    ts.isSetAccessorDeclaration(node)
  ) {
    names = new Map(node.parameters.flatMap((p) => bindingNames(p.name)).map((n) => [n, null]))
    if (ts.isFunctionExpression(node) && node.name) names.set(node.name.text, null)
  } else if ((ts.isForStatement(node) || ts.isForInStatement(node) || ts.isForOfStatement(node)) && node.initializer && ts.isVariableDeclarationList(node.initializer))
    names = new Map(node.initializer.declarations.flatMap((d) => bindingNames(d.name)).map((n) => [n, null]))
  else if (ts.isCatchClause(node) && node.variableDeclaration)
    names = new Map(bindingNames(node.variableDeclaration.name).map((n) => [n, null]))
  else return runners
  return redeclare(runners, names)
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
  /** @type {Map<TestEntry, string[][]>} each test's scopes' annotations, filled while the walk goes on */
  const scopesOf = new Map()

  /**
   * @typedef {{ chain: string[], headers: string[], scopes: string[][], runners: Map<string, string>,
   *   inCall: boolean }} Context
   *   `chain`: the enclosing describe titles; `headers`: their headers, parallel to `chain`;
   *   `scopes`: the annotations of the file and of each enclosing describe; `inCall`: inside a test
   *   or a hook, where an annotation is part of that call's text
   */
  /** @param {ts.Node} node @param {Context} outer */
  const visit = (node, outer) => {
    const runners = runnersIn(node, outer.runners)
    const ctx = runners === outer.runners ? outer : { ...outer, runners }
    if (ts.isCallExpression(node) && !makers.has(node)) {
      const info = chainOf(node.expression)
      // `it.each(table)` inside `it.each(table)(title, fn)` is not a test of its own.
      if (info?.viaMaker) makers.add(/** @type {ts.CallExpression} */ (node.expression))
      const runner = info ? ctx.runners.get(info.base) : undefined
      const kind = info && runner ? callKind(runner, info.modifiers, node.arguments, sf) : null
      const first = node.arguments[0]
      if (kind === 'test') {
        const title = literalTitle(first, sf)
        if (title === null || !first) dynamic.push(lineOf(node.getStart(sf)))
        else {
          const start = node.getStart(sf)
          const text = node.getText(sf)
          const titleStart = first.getStart(sf)
          const titleEnd = first.getEnd()
          /** @type {TestEntry} */
          const entry = {
            file,
            line: lineOf(start),
            kind: runner === 'it' ? 'it' : 'test',
            modifiers: info?.modifiers ?? [],
            describe: ctx.chain,
            headers: ctx.headers,
            annotations: [],
            title,
            ids: idsAtStart(title, prefixes),
            text,
            textWithoutTitle: `${text.slice(0, titleStart - start)}''${text.slice(titleEnd - start)}`,
            startLine: lineOf(start),
            endLine: lineOf(node.getEnd()),
            titleStart,
            titleEnd,
          }
          tests.push(entry)
          scopesOf.set(entry, ctx.scopes)
        }
        ts.forEachChild(node, (child) => visit(child, { ...ctx, inCall: true }))
        return
      }
      if (kind === 'describe') {
        // An anonymous Playwright describe (`test.describe(() => …)`) has no title.
        const title = literalTitle(first, sf) ?? (isCallback(first) ? '' : '<expr>')
        const extra = node.arguments
          .slice(1)
          .filter((a) => !isCallback(a))
          .map((a) => a.getText(sf))
        const callee = node.expression.getText(sf)
        const inner = {
          ...ctx,
          chain: [...ctx.chain, title],
          headers: [...ctx.headers, extra.length > 0 ? `${callee}(${extra.join(', ')})` : callee],
          scopes: [...ctx.scopes, []],
          inCall: false,
        }
        visit(node.expression, ctx)
        for (const arg of node.arguments) visit(arg, inner)
        return
      }
      if (kind === 'hook') {
        hooks.push({
          file,
          describe: ctx.chain,
          name: /** @type {HookEntry['name']} */ (runner && HOOKS.has(runner) ? runner : info?.modifiers[0]),
          text: node.getText(sf),
          startLine: lineOf(node.getStart(sf)),
          endLine: lineOf(node.getEnd()),
        })
        ts.forEachChild(node, (child) => visit(child, { ...ctx, inCall: true }))
        return
      }
      if (kind === 'annotation' && !ctx.inCall) ctx.scopes.at(-1)?.push(node.getText(sf))
    }
    ts.forEachChild(node, (child) => visit(child, ctx))
  }
  visit(sf, { chain: [], headers: [], scopes: [[]], runners: topLevelRunners(sf), inCall: false })
  for (const [entry, scopes] of scopesOf) entry.annotations = scopes.flat()
  return { tests, hooks, dynamic, parseErrors }
}
