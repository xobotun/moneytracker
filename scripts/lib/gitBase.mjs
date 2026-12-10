// What a branch changed, and against which base (docs/plans/2026-12-10-stories-build-design.md §3.4):
// during `merge-task.sh` (MERGE_HEAD exists) the base is HEAD, `main` before the merge, and the new
// side is the working tree holding the merge result; on a branch the base is `git merge-base main HEAD`.
// Used by `check-behaviour-change.mjs` and `test-zones.mjs --changed`.

import { execFileSync } from 'node:child_process'

/**
 * Runs git in `root` and returns its stdout; throws with git's own message when it fails.
 * @param {string} root
 * @param {string[]} args
 * @returns {string}
 */
export function git(root, args) {
  try {
    return execFileSync('git', ['-c', 'core.quotePath=false', '-c', 'log.showSignature=false', ...args], {
      cwd: root,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
      maxBuffer: 256 * 1024 * 1024,
    })
  } catch (e) {
    const stderr = /** @type {{ stderr?: string }} */ (e).stderr
    throw new Error(`git ${args.join(' ')}: ${String(stderr ?? e).trim()}`, { cause: e })
  }
}

/**
 * The top of the git working tree that holds `cwd`.
 * @param {string} cwd
 * @returns {string}
 */
export function topLevel(cwd) {
  return git(cwd, ['rev-parse', '--show-toplevel']).trim()
}

/**
 * @param {string} root
 * @returns {{ mode: 'merge' | 'branch', base: string }}
 */
export function diffBase(root) {
  let merging = false
  try {
    git(root, ['rev-parse', '-q', '--verify', 'MERGE_HEAD'])
    merging = true
  } catch {
    merging = false
  }
  if (merging) return { mode: 'merge', base: git(root, ['rev-parse', 'HEAD']).trim() }
  return { mode: 'branch', base: git(root, ['merge-base', 'main', 'HEAD']).trim() }
}

/** @param {string} out @returns {string[]} */
const nulSplit = (out) => out.split('\0').filter(Boolean)

/**
 * The files changed in the working tree against `base` (tracked: changed, added, deleted, each side
 * of a rename), plus the untracked files git does not ignore; sorted paths relative to `root`.
 * @param {string} root
 * @param {string} base
 * @returns {string[]}
 */
export function changedFiles(root, base) {
  const tracked = nulSplit(git(root, ['diff', '--name-only', '--no-renames', '-z', base, '--']))
  const untracked = nulSplit(git(root, ['ls-files', '--others', '--exclude-standard', '--full-name', '-z']))
  return [...new Set([...tracked, ...untracked])].sort()
}

/**
 * The renames git finds between `base` and the working tree's tracked files: old path to new path.
 * @param {string} root
 * @param {string} base
 * @returns {Map<string, string>}
 */
export function renamedFiles(root, base) {
  const fields = nulSplit(git(root, ['diff', '--name-status', '-M', '-z', base, '--']))
  /** @type {Map<string, string>} */
  const renames = new Map()
  for (let i = 0; i < fields.length; ) {
    const status = fields[i] ?? ''
    if (status.startsWith('R') || status.startsWith('C')) {
      const from = fields[i + 1]
      const to = fields[i + 2]
      if (status.startsWith('R') && from && to) renames.set(from, to)
      i += 3
    } else i += 2
  }
  return renames
}

/**
 * The commit messages a branch brings: `HEAD..MERGE_HEAD` during a merge, `base..HEAD` on a branch.
 * @param {string} root
 * @param {'merge' | 'branch'} mode
 * @param {string} base
 * @returns {string[]}
 */
export function branchMessages(root, mode, base) {
  const range = mode === 'merge' ? 'HEAD..MERGE_HEAD' : `${base}..HEAD`
  return git(root, ['log', '--format=%B%x00', range])
    .split('\0')
    .map((m) => m.trim())
    .filter(Boolean)
}

/**
 * The files' texts at `base`, read in one `git cat-file --batch`: null for a file that does not
 * exist there.
 * @param {string} root
 * @param {string} base
 * @param {string[]} paths relative to `root`
 * @returns {Map<string, string | null>}
 */
export function filesAtBase(root, base, paths) {
  /** @type {Map<string, string | null>} */
  const texts = new Map()
  if (paths.length === 0) return texts
  /** @type {Buffer} */
  let out
  try {
    out = execFileSync('git', ['cat-file', '--batch'], {
      cwd: root,
      input: paths.map((p) => `${base}:${p}\n`).join(''),
      stdio: ['pipe', 'pipe', 'pipe'],
      maxBuffer: 1024 * 1024 * 1024,
    })
  } catch (e) {
    const stderr = /** @type {{ stderr?: Buffer }} */ (e).stderr
    throw new Error(`git cat-file --batch: ${String(stderr ?? e).trim()}`, { cause: e })
  }
  let at = 0
  for (const path of paths) {
    const end = out.indexOf(0x0a, at)
    const header = out.toString('utf8', at, end)
    at = end + 1
    const m = /^[0-9a-f]+ (\w+) (\d+)$/.exec(header)
    if (!m) {
      // "<object> missing" (or ambiguous): no such file at the base
      texts.set(path, null)
      continue
    }
    const size = Number(m[2])
    texts.set(path, m[1] === 'blob' ? out.toString('utf8', at, at + size) : null)
    at += size + 1
  }
  return texts
}

/**
 * A file's text at `base`, or null when it does not exist there.
 * @param {string} root
 * @param {string} base
 * @param {string} path relative to `root`
 * @returns {string | null}
 */
export function fileAtBase(root, base, path) {
  return filesAtBase(root, base, [path]).get(path) ?? null
}

/**
 * The abbreviated name of a commit.
 * @param {string} root
 * @param {string} rev
 * @returns {string}
 */
export function shortName(root, rev) {
  return git(root, ['rev-parse', '--short', rev]).trim()
}
