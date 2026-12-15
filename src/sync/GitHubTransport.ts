import type { GitHubConfig } from './localState/providerConfig'
import { withSyncFetchPolicy } from './fetchPolicy'
import { githubBranchProblem } from './githubBranchName'

/** Injectable fetch — defaults to global fetch, overrideable for tests. */
export type GitHubFetch = (url: string, init?: RequestInit) => Promise<Response>

/**
 * GitHub refused the branch's name ("Validation failed" on a ref write). Retrying cannot help, so the
 * sync fails at once with this message, which is what Settings shows (SYNC-01.18).
 */
export class GitHubInvalidBranchError extends Error {
  constructor(
    readonly branch: string,
    readonly detail: string,
  ) {
    super(
      `GitHub refused the branch name "${branch}". Change the Branch field in Settings → GitHub to a valid git branch name, then sync again.`,
    )
    this.name = 'GitHubInvalidBranchError'
  }
}

/**
 * GitHub kept answering "Reference update failed" to creating the branch. That is the answer to a
 * branch whose path runs through another branch, in either direction ("money" and "money/2026"
 * cannot both exist; a recorded probe, sapientpants/software-factory PR #31), which no retry
 * fixes, though GitHub also gives it intermittently with no cause (rest-api-description#4887). So
 * after as many tries as a sync makes, the sync fails with this message (SYNC-01.18). It does not
 * guess which branch is in the way: the response does not say.
 */
export class GitHubBranchBlockedError extends Error {
  constructor(readonly branch: string) {
    super(
      `GitHub could not create the branch "${branch}": another branch's name runs through it (for example "money" and "money/2026" cannot both exist). Choose another Branch name in Settings → GitHub, or delete or rename that branch on GitHub.`,
    )
    this.name = 'GitHubBranchBlockedError'
  }
}

/** Tries of creating the branch that GitHub answers "Reference update failed" to before it is given up (a sync's own attempt limit). */
const BLOCKED_AFTER = 5

export interface TreeEntry {
  path: string
  sha: string
}

export interface CommitParams {
  message: string
  tree: string
  parents: string[]
  authorName: string
  authorEmail: string
  /** ISO 8601 UTC, also used as committer.date. */
  atUtc: string
}

/**
 * The repository has no commit at all. GitHub's Git Data API, which every sync
 * reads and writes through, answers 409 "Git Repository is empty." there
 * (https://docs.github.com/en/rest/guides/using-the-rest-api-to-interact-with-your-git-database:
 * "The REST API will return a `409 Conflict` if the Git repository is empty or
 * unavailable"), and a branch cannot be created in it
 * (https://docs.github.com/en/rest/git/refs: "You are unable to create new
 * references for empty repositories"). The user makes the first commit on
 * GitHub, a README (Pavel, 2026-12-13, MTKR-284); the message, shown as the
 * sync's error, says so and names Settings' "Create a README" button.
 */
export class GitHubEmptyRepositoryError extends Error {
  constructor() {
    super(
      'The GitHub repository is empty. Add a first commit on GitHub (Settings → GitHub → Create a README), then sync again.',
    )
    this.name = 'GitHubEmptyRepositoryError'
  }
}

/**
 * Typed wrapper over the GitHub REST data API. Knows about authentication
 * and JSON encoding; knows nothing about CAS strategy — composing the
 * blob → tree → commit → ref-update sequence is the backend's job.
 *
 * 404 (not found) and 422 (non-fast-forward, or branch already exists) are
 * translated to null / false so the backend can branch on them; a 422 that
 * says the branch name is invalid throws (`lostOrInvalid`). A 409 "Git
 * Repository is empty." on the ref read throws GitHubEmptyRepositoryError.
 * Other non-2xx statuses throw with the response body for diagnostics.
 */
export class GitHubTransport {
  private readonly fetch: GitHubFetch
  /** Creations of the branch in a row that GitHub answered "Reference update failed". */
  private blockedTries = 0

  constructor(
    private readonly cfg: GitHubConfig,
    fetchFn: GitHubFetch = globalThis.fetch.bind(globalThis),
  ) {
    this.fetch = withSyncFetchPolicy(fetchFn)
  }

  /** Where the data lives, without the token: see `SyncBackend.remoteId`. */
  get remoteId(): string {
    return `github:${this.cfg.repo}@${this.cfg.branch}`
  }

  /** Reaches the repository with the token; says whether GitHub lists it as private. */
  async validate(): Promise<{ private: boolean }> {
    const res = await this.req(`/repos/${this.cfg.repo}`, { method: 'GET' })
    if (!res.ok) throw await asError(res, 'validate')
    const json = (await res.json()) as { private?: boolean }
    return { private: json.private === true }
  }

  /** Every file (blob) in the tree, recursively. Throws if GitHub truncated the listing. */
  async listTree(treeSha: string): Promise<TreeEntry[]> {
    const res = await this.req(`/repos/${this.cfg.repo}/git/trees/${treeSha}?recursive=1`, {
      method: 'GET',
    })
    if (!res.ok) throw await asError(res, 'listTree')
    const json = (await res.json()) as {
      tree: Array<{ path: string; type: string; sha: string }>
      truncated: boolean
    }
    if (json.truncated) throw new Error('GitHubTransport.listTree: tree listing truncated')
    return json.tree.filter((e) => e.type === 'blob').map((e) => ({ path: e.path, sha: e.sha }))
  }

  async getBlob(sha: string): Promise<string> {
    const res = await this.req(`/repos/${this.cfg.repo}/git/blobs/${sha}`, { method: 'GET' })
    if (!res.ok) throw await asError(res, 'getBlob')
    const json = (await res.json()) as { content: string; encoding: string }
    if (json.encoding !== 'base64') {
      throw new Error(`GitHubTransport.getBlob: unexpected encoding "${json.encoding}"`)
    }
    return decodeBase64Utf8(json.content)
  }

  /**
   * The branch's head commit; null when the branch does not exist in a
   * repository that has commits (404). Throws GitHubEmptyRepositoryError when
   * the repository has no commit at all (409 "Git Repository is empty.").
   */
  async getRef(): Promise<string | null> {
    const res = await this.req(
      `/repos/${this.cfg.repo}/git/refs/heads/${encodeURIComponent(this.cfg.branch)}`,
      { method: 'GET' },
    )
    if (res.status === 404) return null
    if (res.status === 409) {
      // A 409 also means a repository GitHub is still creating: only the empty one gets the advice.
      const body = await res.text().catch(() => '')
      if (body.includes('Git Repository is empty')) throw new GitHubEmptyRepositoryError()
      throw new Error(`GitHubTransport.getRef: ${res.status} ${res.statusText} — ${body}`)
    }
    if (!res.ok) throw await asError(res, 'getRef')
    const json = (await res.json()) as { object: { sha: string } }
    return json.object.sha
  }

  async getCommitTreeSha(commitSha: string): Promise<string> {
    const res = await this.req(`/repos/${this.cfg.repo}/git/commits/${commitSha}`, {
      method: 'GET',
    })
    if (!res.ok) throw await asError(res, 'getCommitTreeSha')
    const json = (await res.json()) as { tree: { sha: string } }
    return json.tree.sha
  }

  async createBlob(content: string): Promise<string> {
    const res = await this.req(`/repos/${this.cfg.repo}/git/blobs`, {
      method: 'POST',
      body: JSON.stringify({ content: encodeBase64Utf8(content), encoding: 'base64' }),
    })
    if (!res.ok) throw await asError(res, 'createBlob')
    return ((await res.json()) as { sha: string }).sha
  }

  async createTree(entries: TreeEntry[], baseTree: string | undefined): Promise<string> {
    const res = await this.req(`/repos/${this.cfg.repo}/git/trees`, {
      method: 'POST',
      body: JSON.stringify({
        ...(baseTree ? { base_tree: baseTree } : {}),
        tree: entries.map((e) => ({
          path: e.path,
          mode: '100644',
          type: 'blob',
          sha: e.sha,
        })),
      }),
    })
    if (!res.ok) throw await asError(res, 'createTree')
    return ((await res.json()) as { sha: string }).sha
  }

  async createCommit(p: CommitParams): Promise<string> {
    const res = await this.req(`/repos/${this.cfg.repo}/git/commits`, {
      method: 'POST',
      body: JSON.stringify({
        message: p.message,
        tree: p.tree,
        parents: p.parents,
        author: { name: p.authorName, email: p.authorEmail, date: p.atUtc },
        committer: { name: p.authorName, email: p.authorEmail, date: p.atUtc },
      }),
    })
    if (!res.ok) throw await asError(res, 'createCommit')
    return ((await res.json()) as { sha: string }).sha
  }

  async updateRef(newSha: string): Promise<boolean> {
    const res = await this.req(
      `/repos/${this.cfg.repo}/git/refs/heads/${encodeURIComponent(this.cfg.branch)}`,
      { method: 'PATCH', body: JSON.stringify({ sha: newSha, force: false }) },
    )
    if (res.ok) {
      this.blockedTries = 0
      return true
    }
    if (res.status === 422) return await this.lostOrInvalid(res, false)
    throw await asError(res, 'updateRef')
  }

  /** Creates the branch. Returns false (422) when it already exists — another device created it first. Throws when the name is invalid. */
  async createRef(newSha: string): Promise<boolean> {
    const res = await this.req(`/repos/${this.cfg.repo}/git/refs`, {
      method: 'POST',
      body: JSON.stringify({ ref: `refs/heads/${this.cfg.branch}`, sha: newSha }),
    })
    if (res.ok) {
      this.blockedTries = 0
      return true
    }
    if (res.status === 422) return await this.lostOrInvalid(res, true)
    throw await asError(res, 'createRef')
  }

  /**
   * What a 422 on a branch write means. GitHub's docs give no body for it; the answers reported
   * are "Update is not a fast forward" (PATCH) and "Reference already exists" (POST), both a lost
   * race (false, the sync starts over); "<ref> is not a valid ref name." for a name it refuses;
   * and "Reference update failed", which rest-api-description#4887 reports intermittently with no
   * cause, and which creating a branch whose path runs through another one ("money/2026" with
   * "money", or the other way round) gets for good (a recorded probe, sapientpants/software-factory
   * PR #31). Creating: a name git refuses (`githubBranchProblem`) or a body that says so is
   * invalid whatever else the body reads, and a valid name is never taken for invalid: the sync
   * fails at once with `GitHubInvalidBranchError` (SYNC-01.18). An update runs only after the read
   * found the branch, so GitHub holds that name and no 422 on it is about the name. "Reference
   * update failed" on a creation is retried like a lost race, but after `BLOCKED_AFTER` in a row
   * it throws `GitHubBranchBlockedError`. Any other 422 is taken as a lost race.
   */
  private async lostOrInvalid(res: Response, creating: boolean): Promise<false> {
    const body = await res.text().catch(() => '')
    const branch = this.cfg.branch
    if (creating && (githubBranchProblem(branch) !== null || /not a valid ref name/i.test(body))) {
      throw new GitHubInvalidBranchError(branch, `GitHubTransport.createRef: 422 — ${body}`)
    }
    if (creating && /reference update failed/i.test(body)) {
      if (++this.blockedTries >= BLOCKED_AFTER) {
        this.blockedTries = 0
        throw new GitHubBranchBlockedError(branch)
      }
    } else {
      this.blockedTries = 0
    }
    return false
  }

  private req(path: string, init: RequestInit): Promise<Response> {
    return this.fetch(`https://api.github.com${path}`, {
      ...init,
      headers: {
        Authorization: `Bearer ${this.cfg.token}`,
        Accept: 'application/vnd.github+json',
        'X-GitHub-Api-Version': '2022-11-28',
        ...(init.method && init.method !== 'GET' ? { 'Content-Type': 'application/json' } : {}),
        ...(init.headers as Record<string, string> | undefined),
      },
    })
  }
}

async function asError(res: Response, op: string): Promise<Error> {
  const body = await res.text().catch(() => '')
  return new Error(`GitHubTransport.${op}: ${res.status} ${res.statusText} — ${body}`)
}

function encodeBase64Utf8(text: string): string {
  // btoa alone throws on non-Latin-1 — go through UTF-8 bytes first.
  const bytes = new TextEncoder().encode(text)
  let binary = ''
  for (const b of bytes) binary += String.fromCharCode(b)
  return btoa(binary)
}

function decodeBase64Utf8(b64: string): string {
  // GitHub's contents API base64 can contain newlines; strip them.
  const binary = atob(b64.replace(/\s+/g, ''))
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i)
  return new TextDecoder().decode(bytes)
}
