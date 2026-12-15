import { describe, it, expect } from 'vitest'
import { githubBranchProblem } from '../githubBranchName'

describe('githubBranchProblem', () => {
  it.each([
    ['my data', 'a space'],
    ['tab\there', 'a control character'],
    ['bell\u0007', 'a control character'],
    ['del\u007f', 'a control character'],
    ['wip~1', '"~"'],
    ['top^', '"^"'],
    ['team:data', '":"'],
    ['what?', '"?"'],
    ['all*', '"*"'],
    ['list[0]', '"["'],
    ['back\\slash', '"\\"'],
    ['a..b', '".."'],
    ['at@{yesterday}', '"@{"'],
    ['name.', 'end with "."'],
    ['/leading', 'start or end with "/"'],
    ['trailing/', 'start or end with "/"'],
    ['two//slashes', '"//"'],
    ['-dash', 'start with "-"'],
    ['feature/.hidden', 'start with "."'],
    ['.hidden', 'start with "."'],
    ['money.lock', 'end with ".lock"'],
    ['feature/money.lock/x', 'end with ".lock"'],
    ['@', '"@" alone'],
    ['HEAD', '"HEAD"'],
    ['', 'empty'],
  ])('SYNC-01.18 refuses %j and says why', (name, words) => {
    const problem = githubBranchProblem(name)
    expect(problem).not.toBeNull()
    expect(problem).toContain(words)
    expect(problem).toContain(`"${name}" is not a valid branch name`)
  })

  it.each([
    'main',
    'money',
    'feature/budget-data',
    'release/v1.0',
    'v1.2.3',
    'data_2026',
    'a@b',
    'Ünïcode',
    'lock',
    'x.lockfile',
    'a.b/c.d',
    'head',
  ])('SYNC-01.18 accepts %j', (name) => {
    expect(githubBranchProblem(name)).toBeNull()
  })
})
