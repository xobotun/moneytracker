import { describe, it, expect } from 'vitest'
import { githubTokenUrl, parseGitHubRepo, TOKEN_NAME_LIMIT } from '../githubTokenUrl'

describe('githubTokenUrl', () => {
  it('SYNC-01.14 builds the fine-grained token page URL with every field pre-filled', () => {
    const url = new URL(githubTokenUrl('acme-co/budget-data', 'Pixel 8')!)
    expect(url.origin + url.pathname).toBe('https://github.com/settings/personal-access-tokens/new')
    expect(url.searchParams.get('name')).toBe('Moneytracker sync · Pixel 8')
    expect(url.searchParams.get('description')).toContain('acme-co/budget-data')
    expect(url.searchParams.get('target_name')).toBe('acme-co')
    expect(url.searchParams.get('contents')).toBe('write')
    expect(url.searchParams.get('expires_in')).toBe('366')
  })

  it('SYNC-01.14 cuts the token name to the 40 characters GitHub allows', () => {
    const url = new URL(githubTokenUrl('me/data', 'A very long device name that goes on and on')!)
    const name = url.searchParams.get('name')!
    expect(name.length).toBe(TOKEN_NAME_LIMIT)
    expect(name.startsWith('Moneytracker sync · A very long')).toBe(true)
  })

  it('SYNC-01.14 gives no URL for an empty or malformed repository', () => {
    for (const repo of ['', 'owner', 'owner/', '/repo', 'a/b/c', 'a b/c']) {
      expect(githubTokenUrl(repo, 'Phone')).toBeNull()
      expect(parseGitHubRepo(repo)).toBeNull()
    }
    expect(parseGitHubRepo(' me/data ')).toEqual({ owner: 'me', repo: 'data' })
  })
})
