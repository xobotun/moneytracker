import { afterEach, describe, expect, it } from 'vitest'
import { getBudgetRepositories, setBudgetRepositories } from '../init'
import { createMemoryBudgetRepositories } from '../memoryRepositories'
import { newId } from '@/db/uuid'
import { describeBudgetRepositories } from './repositoryContract'

describeBudgetRepositories('in memory', async (now) => ({
  repos: createMemoryBudgetRepositories(now),
  newTransactionId: async () => newId(),
}))

describe('getBudgetRepositories', () => {
  afterEach(() => setBudgetRepositories(null))

  it('hands out one set until it is reset, then a new empty one', async () => {
    const first = getBudgetRepositories()
    expect(getBudgetRepositories()).toBe(first)
    await first.periods.create('Month', '2026-11-14', { kind: 'month_weeks' })
    setBudgetRepositories(null)
    const second = getBudgetRepositories()
    expect(second).not.toBe(first)
    expect(await second.periods.list()).toEqual([])
  })
})
