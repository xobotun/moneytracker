import { githubBranch } from './localState/providerConfig'

export const TOKEN_NAME_LIMIT = 40

const REPO_PATTERN = /^([A-Za-z0-9._-]+)\/([A-Za-z0-9._-]+)$/

/** `owner/repo` as the Repository field holds it, or null when it does not read so. */
export function parseGitHubRepo(text: string): { owner: string; repo: string } | null {
  const match = REPO_PATTERN.exec(text.trim())
  return match ? { owner: match[1]!, repo: match[2]! } : null
}

// The template URL of GitHub's fine-grained token page. GitHub's docs, "Pre-filling
// fine-grained personal access token details using URL parameters" (read 2026-12-13),
// list, after the base URL https://github.com/settings/personal-access-tokens/new:
//   name         the token's name, at most 40 characters, URL-encoded;
//   description  at most 1024 characters, URL-encoded;
//   target_name  the resource owner, a user or organization slug (the current user if omitted);
//   expires_in   an integer 1 to 366, or `none` (default 30 days, or less under a lifetime policy);
//                the docs say up to 366, but GitHub's form refused 366 on 2026-12-13, so 365 is used;
//   <permission> a permission's name with `read`, `write` or `admin` ("write" includes read);
//                `contents` takes read and write; Metadata: read is always included.
// The docs list no parameter that selects repositories, so the user picks the one
// repository on GitHub's page; the description says which.
export function githubTokenUrl(repoText: string, deviceName: string): string | null {
  const parsed = parseGitHubRepo(repoText)
  if (!parsed) return null
  const repo = `${parsed.owner}/${parsed.repo}`
  const params = new URLSearchParams({
    name: `Moneytracker sync · ${deviceName.trim()}`.slice(0, TOKEN_NAME_LIMIT).trimEnd(),
    description: `Syncs the Moneytracker app with ${repo}. Under "Repository access" select only ${repo}.`,
    target_name: parsed.owner,
    expires_in: '365',
    contents: 'write',
  })
  return `https://github.com/settings/personal-access-tokens/new?${params.toString()}`
}

/** The one line the README the "Create a README" page offers holds. */
export const README_LINE =
  "Data of a money tracker app, written by the app. Don't edit the data/ files by hand."

// GitHub's new-file page, https://github.com/<owner>/<repo>/new/<branch>, for the first
// commit of an empty repository, which the sync cannot make (MTKR-284). What was found
// on 2026-12-13 (web search, no GitHub docs page lists the page's parameters):
//   filename  pre-fills the file name: GitHub's blog, "Creating files on GitHub"
//             (2012-12-05): "Typing ?filename=yournewfile.txt at the end of the URL will
//             pre-fill the filename field";
//   value     pre-fills the content: not documented by GitHub; users report it working
//             (github.com/isaacs/github issue 1527, 2019-2020), and Gitea copied both
//             names "for compatibility with Github". Should GitHub ignore it, the user
//             types the content or commits the README empty, which is enough.
//   readme=1  Pavel's first idea (2026-12-13); the search found it in no GitHub docs
//             and no report, so it is left out: the two above name the file and its text.
// Not tried against GitHub: whether the page commits to a branch other than the
// repository's default one while the repository is still empty.
// Each path part is encoded; a branch's slashes stay, as in GitHub's own branch URLs.
// The branch is read as the stored setting reads it (`githubBranch`), so the page
// opens on the branch the sync uses (SYNC-01.17).
export function githubReadmeUrl(repoText: string, branchText: string): string | null {
  const parsed = parseGitHubRepo(repoText)
  if (!parsed) return null
  const branch = githubBranch(branchText).split('/').map(encodeURIComponent).join('/')
  const params = new URLSearchParams({ filename: 'README.md', value: README_LINE })
  return `https://github.com/${encodeURIComponent(parsed.owner)}/${encodeURIComponent(parsed.repo)}/new/${branch}?${params.toString()}`
}
