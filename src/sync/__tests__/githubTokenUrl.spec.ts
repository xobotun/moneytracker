import { describe, it, expect } from 'vitest'
import {
  githubReadmeUrl,
  githubTokenUrl,
  parseGitHubRepo,
  TOKEN_NAME_LIMIT,
} from '../githubTokenUrl'

describe('githubTokenUrl', () => {
  it('SYNC-01.14 builds the fine-grained token page URL with every field pre-filled', () => {
    const url = new URL(githubTokenUrl('acme-co/budget-data', 'Pixel 8')!)
    expect(url.origin + url.pathname).toBe('https://github.com/settings/personal-access-tokens/new')
    expect(url.searchParams.get('name')).toBe('Moneytracker sync · Pixel 8')
    expect(url.searchParams.get('description')).toContain('acme-co/budget-data')
    expect(url.searchParams.get('target_name')).toBe('acme-co')
    expect(url.searchParams.get('contents')).toBe('write')
    expect(url.searchParams.get('expires_in')).toBe('365')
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

describe('githubReadmeUrl', () => {
  const README_LINE =
    "Data of a money tracker app, written by the app. Don't edit the data/ files by hand."

  it("SYNC-01.16 opens GitHub's new-file page on the Branch field's branch with README.md and its one line pre-filled", () => {
    const url = new URL(githubReadmeUrl(' acme-co/budget-data ', 'data')!)
    expect(url.origin + url.pathname).toBe('https://github.com/acme-co/budget-data/new/data')
    expect([...url.searchParams.keys()]).toEqual(['filename', 'value'])
    expect(url.searchParams.get('filename')).toBe('README.md')
    expect(url.searchParams.get('value')).toBe(README_LINE)
  })

  it('SYNC-01.16 takes the branch main when the Branch field is empty', () => {
    for (const branch of ['', '  ']) {
      expect(new URL(githubReadmeUrl('me/data', branch)!).pathname).toBe('/me/data/new/main')
    }
  })

  it('SYNC-01.16 encodes the owner, the repository and each part of the branch', () => {
    const url = githubReadmeUrl('me.x/data_1-a', ' team data/2026 #1 ')!
    expect(url.split('?')[0]).toBe('https://github.com/me.x/data_1-a/new/team%20data/2026%20%231')
    expect(new URL(url).searchParams.get('filename')).toBe('README.md')
  })

  it('SYNC-01.16 gives no URL for an empty or malformed repository', () => {
    for (const repo of ['', 'owner', 'owner/', '/repo', 'a/b/c', 'a b/c']) {
      expect(githubReadmeUrl(repo, 'main')).toBeNull()
    }
  })
})
