import { githubBranch } from './localState/providerConfig'
import { githubBranchProblem } from './githubBranchName'
import { parseGitHubRepo } from './githubTokenUrl'

// The text a "Share QR code" code holds (SYNC-14): the GitHub repository, branch and token of
// this device, so another phone can connect to the same data. Plain text, by Pavel's decision
// (MTKR-355, option A): the screen shows it only after a warning and hides it again.
//
// Form: `<PREFIX><version>:<JSON>`. The prefix marks the code as this app's; anything else a
// camera reads is refused. The text, and the setup it holds, must never reach a log or an
// error message: nothing here throws or returns the input text.

const PREFIX = 'moneytracker-setup:'
const VERSION = 1

export interface SharedSetup {
  repo: string
  branch: string
  token: string
}

export type DecodedSetup =
  | { ok: true; setup: SharedSetup }
  | { ok: false; reason: 'foreign' | 'version' | 'incomplete' }

export function encodeSharedSetup(setup: SharedSetup): string {
  const { repo, branch, token } = setup
  return `${PREFIX}${VERSION}:${JSON.stringify({ repo, branch, token })}`
}

/** What the scanned `text` holds, or why it is not a setup this app can take. */
export function decodeSharedSetup(text: string): DecodedSetup {
  if (!text.startsWith(PREFIX)) return { ok: false, reason: 'foreign' }
  const rest = text.slice(PREFIX.length)
  const colon = rest.indexOf(':')
  const version = colon > 0 ? rest.slice(0, colon) : ''
  if (!/^[0-9]+$/.test(version)) return { ok: false, reason: 'foreign' }
  if (Number(version) !== VERSION) return { ok: false, reason: 'version' }
  let body: unknown
  try {
    body = JSON.parse(rest.slice(colon + 1))
  } catch {
    return { ok: false, reason: 'incomplete' }
  }
  if (typeof body !== 'object' || body === null || Array.isArray(body)) {
    return { ok: false, reason: 'incomplete' }
  }
  const { repo, branch, token } = body as Record<string, unknown>
  if (typeof repo !== 'string' || typeof token !== 'string') return { ok: false, reason: 'incomplete' }
  if (branch !== undefined && typeof branch !== 'string') return { ok: false, reason: 'incomplete' }
  if (parseGitHubRepo(repo) === null || token.trim() === '') return { ok: false, reason: 'incomplete' }
  const branchName = githubBranch(branch)
  if (githubBranchProblem(branchName) !== null) return { ok: false, reason: 'incomplete' }
  return { ok: true, setup: { repo: repo.trim(), branch: branchName, token } }
}
