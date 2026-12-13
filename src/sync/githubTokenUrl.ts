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
