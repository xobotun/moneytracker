import { describe, it, expect } from 'vitest'
import { EMPTY_PROVIDER_CONFIG, type ProviderConfig } from '../localState'
import { isProviderComplete } from '../syncAfterConnect'

const cfg = (patch: Partial<ProviderConfig>): ProviderConfig => ({
  ...structuredClone(EMPTY_PROVIDER_CONFIG),
  ...patch,
})

describe('isProviderComplete', () => {
  const github = { repo: 'me/data', branch: 'main', token: 'tok' }
  const supabase = { url: 'https://x.example.test', anonKey: 'key', bucket: 'b' }
  const s3 = {
    endpoint: 'https://s3.example.test',
    region: 'auto',
    accessKeyId: 'id',
    secretKey: 'secret',
    bucket: 'b',
    objectKey: 'o.sqlite',
  }

  it('SYNC-14.4 no provider is never complete', () => {
    expect(isProviderComplete(cfg({ active: 'none', github, supabase, s3 }))).toBe(false)
  })

  it('SYNC-14.4 GitHub needs a repository and a token, and the branch may be empty', () => {
    expect(isProviderComplete(cfg({ active: 'github', github }))).toBe(true)
    expect(isProviderComplete(cfg({ active: 'github', github: { ...github, branch: '' } }))).toBe(true)
    expect(isProviderComplete(cfg({ active: 'github', github: { ...github, repo: ' ' } }))).toBe(false)
    expect(isProviderComplete(cfg({ active: 'github', github: { ...github, token: '' } }))).toBe(false)
  })

  it('SYNC-14.4 Supabase needs an address, a key and a bucket', () => {
    expect(isProviderComplete(cfg({ active: 'supabase', supabase }))).toBe(true)
    for (const field of ['url', 'anonKey', 'bucket'] as const) {
      expect(isProviderComplete(cfg({ active: 'supabase', supabase: { ...supabase, [field]: '' } })), field).toBe(false)
    }
  })

  it('SYNC-14.4 S3 needs an endpoint, both keys, a bucket and an object key; the region is optional', () => {
    expect(isProviderComplete(cfg({ active: 's3', s3 }))).toBe(true)
    expect(isProviderComplete(cfg({ active: 's3', s3: { ...s3, region: '' } }))).toBe(true)
    for (const field of ['endpoint', 'accessKeyId', 'secretKey', 'bucket', 'objectKey'] as const) {
      expect(isProviderComplete(cfg({ active: 's3', s3: { ...s3, [field]: '' } })), field).toBe(false)
    }
  })

  it('SYNC-14.4 only the active provider counts', () => {
    expect(isProviderComplete(cfg({ active: 'github', github: { ...github, token: '' }, supabase, s3 }))).toBe(false)
  })
})
