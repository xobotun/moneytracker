/**
 * Why GitHub's Branch field cannot name a branch, or `null` when it can (SYNC-01.18).
 * The rules are git's own for a branch name (`git check-ref-format --branch`,
 * https://git-scm.com/docs/git-check-ref-format), written out here so no network call is
 * needed. `name` is the field as `githubBranch` reads it (trimmed, `main` when empty). The
 * message says what is wrong, quoting the offending part, and is shown under the field.
 */
export function githubBranchProblem(name: string): string | null {
  const bad = (why: string): string => `"${name}" is not a valid branch name: ${why}.`
  if (name === '') return bad('it is empty')
  if (name === 'HEAD') return bad('"HEAD" cannot be a branch')
  if (name === '@') return bad('"@" alone cannot be a branch')
  if (name.startsWith('-')) return bad('it cannot start with "-"')
  if (name.startsWith('/') || name.endsWith('/')) return bad('it cannot start or end with "/"')
  if (name.includes('//')) return bad('it cannot hold "//" (an empty part between slashes)')
  if (name.endsWith('.')) return bad('it cannot end with "."')
  if (name.includes('..')) return bad('it cannot hold ".."')
  if (name.includes('@{')) return bad('it cannot hold "@{"')
  if (name.includes(' ')) return bad('it cannot hold a space')
   
  if (/[\u0000-\u001f\u007f]/.test(name)) return bad('it cannot hold a control character')
  const symbol = /[~^:?*[\\]/.exec(name)
  if (symbol) return bad(`it cannot hold "${symbol[0]}"`)
  for (const part of name.split('/')) {
    if (part.startsWith('.')) return bad('no part between slashes can start with "."')
    if (part.endsWith('.lock')) return bad('no part between slashes can end with ".lock"')
  }
  return null
}
