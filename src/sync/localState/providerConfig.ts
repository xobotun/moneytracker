import { jsonStore } from './storage'

// Sync-provider configuration. All three credential blocks are persisted
// regardless of which one is active, so the user can switch providers
// without losing settings. The realistic threat against tokens stored here
// is XSS, which already exfiltrates the entire SQLite database, so at-rest
// encryption of these fields would not raise the bar. See the design doc
// (docs/plans/2026-05-27-sync-settings-design.md, "Secrets stored
// plaintext in localStorage") for the full reasoning.

export type SyncProviderKind = 'none' | 'supabase' | 's3' | 'github'

export interface SupabaseConfig {
  url: string
  anonKey: string
  bucket: string
}

export interface S3Config {
  endpoint: string
  region: string
  accessKeyId: string
  secretKey: string
  bucket: string
  objectKey: string
}

export interface GitHubConfig {
  repo: string
  branch: string
  token: string
}

export interface ProviderConfig {
  active: SyncProviderKind
  supabase: SupabaseConfig
  s3: S3Config
  github: GitHubConfig
}

/** The branch GitHub sync uses when the Branch field is left empty (SYNC-01.4). */
export const DEFAULT_GITHUB_BRANCH = 'main'

/**
 * The branch the Branch field's text names: without its leading and trailing
 * spaces, and `main` when nothing is left (SYNC-01.17). The README link, the
 * stored setting and so the sync all read the field through this, so they
 * always name the same branch. A value that is not text (a damaged stored
 * setting) is read as `main` too. A git branch name holds no spaces, so
 * trimming never changes the branch of a remote that ever synced.
 */
export function githubBranch(text: unknown): string {
  return (typeof text === 'string' ? text.trim() : '') || DEFAULT_GITHUB_BRANCH
}

export const EMPTY_PROVIDER_CONFIG: ProviderConfig = {
  active: 'none',
  supabase: { url: '', anonKey: '', bucket: 'moneytracker' },
  s3: {
    endpoint: '',
    region: 'auto',
    accessKeyId: '',
    secretKey: '',
    bucket: 'moneytracker',
    objectKey: 'moneytracker.sqlite',
  },
  github: { repo: '', branch: DEFAULT_GITHUB_BRANCH, token: '' },
}

const slot = jsonStore<ProviderConfig>('providerConfig', EMPTY_PROVIDER_CONFIG)

const PROVIDER_KINDS: readonly SyncProviderKind[] = ['none', 'supabase', 's3', 'github']

export function loadProviderConfig(): ProviderConfig {
  const cfg = slot.load()
  // A value from a newer build, or a hand-edited one, must not select a
  // provider this build doesn't know.
  if (!PROVIDER_KINDS.includes(cfg.active)) cfg.active = 'none'
  // An earlier version stored the Branch field as it was typed, empty included.
  cfg.github.branch = githubBranch(cfg.github.branch)
  return cfg
}

/** Stores `config`, its GitHub branch as `githubBranch` reads it; `config` itself is not changed. */
export function saveProviderConfig(config: ProviderConfig): void {
  slot.save({ ...config, github: { ...config.github, branch: githubBranch(config.github.branch) } })
}
