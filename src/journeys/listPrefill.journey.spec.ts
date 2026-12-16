import { describe, it, expect, afterEach, vi } from 'vitest'
import { startJourney, type Journey } from '@/test-utils/journey'
import { held } from '@/components/budgets/__tests__/dbInitMock'
import { noDetails } from '@/db/repositories/TagDetailsRepository'
import type { TagDetailValues, TagKind } from '@/db/types'
import type { ShortId } from '@/db/shortId'
import { useAccountsStore } from '@/stores/accounts'
import { useTagsStore } from '@/stores/tags'

vi.mock('@/db/init', async () => (await import('@/components/budgets/__tests__/dbInitMock')).dbInit)

// A new transaction from a Transactions list filtered to one merchant or one category (TXN-03.25,
// TXN-03.17), as a person gets it: the whole app over an in-memory database.

async function tag(
  kind: TagKind,
  name: string,
  details?: Partial<TagDetailValues>,
): Promise<ShortId> {
  const made = await held.tags!.create({
    kind,
    name,
    details: details && { ...noDetails(), ...details },
  })
  return made.id
}

/** The text a field of the open dialog shows. */
const fieldValue = (id: string) => (document.getElementById(id) as HTMLInputElement | null)?.value

describe('a new transaction from a filtered list', { timeout: 20_000 }, () => {
  let j: Journey | null = null
  afterEach(async () => {
    await j?.unmount()
    j = null
  })

  /** Opens a new `kind` from the list at `query`, once the tags and accounts are read. */
  async function openNew(query: string, kind: 'expense' | 'income') {
    await Promise.all([useAccountsStore().load(), useTagsStore().load()])
    await j!.goTo(`/transactions?${query}&new=${kind}`)
    await j!.waitFor('#transaction-amount')
  }

  it('TXN-03.25 a list filtered to one merchant opens a new expense with that merchant and its category', async () => {
    j = await startJourney()
    await j.seed.account({ name: 'Wallet', currency: 'EUR' })
    const groceries = await tag('category', 'Groceries')
    const rewe = await tag('merchant', 'Rewe', { default_category_id: groceries })
    await openNew(`merchant=${rewe}`, 'expense')
    expect(fieldValue('transaction-merchant')).toBe('Rewe')
    expect(fieldValue('transaction-category')).toBe('Groceries')
  })

  it('TXN-03.25 a list with two merchants picked fills none', async () => {
    j = await startJourney()
    await j.seed.account({ name: 'Wallet', currency: 'EUR' })
    const rewe = await tag('merchant', 'Rewe')
    const dm = await tag('merchant', 'Drogerie Markt')
    await openNew(`merchant=${rewe},${dm}`, 'expense')
    expect(fieldValue('transaction-merchant')).toBe('')
  })

  it('TXN-03.17 a list filtered to one category opens a new expense in it, not a new income', async () => {
    j = await startJourney()
    await j.seed.account({ name: 'Wallet', currency: 'EUR' })
    const groceries = await tag('category', 'Groceries')
    await openNew(`category=${groceries}`, 'expense')
    expect(fieldValue('transaction-category')).toBe('Groceries')
    await j.unmount()

    j = await startJourney()
    await j.seed.account({ name: 'Wallet', currency: 'EUR' })
    const again = await tag('category', 'Groceries')
    await openNew(`category=${again}`, 'income')
    expect(fieldValue('transaction-category')).toBe('')
  })
})
