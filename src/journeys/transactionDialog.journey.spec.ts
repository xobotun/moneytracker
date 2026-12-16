import { describe, it, expect, afterEach, vi } from 'vitest'
import { startJourney, type Journey } from '@/test-utils/journey'
import { held } from '@/components/budgets/__tests__/dbInitMock'
import { input } from '@/components/tags/__tests__/dom'
import { INPUT_IDS } from '@/components/transactions/dialog/inputIds'

vi.mock('@/db/init', async () => (await import('@/components/budgets/__tests__/dbInitMock')).dbInit)

// The new-transaction dialog as a person uses it, through the whole app: what a transfer and an
// income show of their rarely used fields (MTKR-314).

const MORE = 'More fields: merchant, category and place'

describe('the transaction dialog journeys', { timeout: 20_000 }, () => {
  let j: Journey | null = null
  afterEach(async () => {
    await j?.unmount()
    j = null
  })

  it('TXN-03.23 TXN-03.24 a transfer keeps Merchant, Category and Place under "More fields"; an income shows "Refund" once "+ Merchant" is pressed', async () => {
    j = await startJourney({ path: '/transactions' })
    await j.seed.account({ name: 'Card', currency: 'EUR' })
    await j.seed.account({ name: 'Savings', currency: 'EUR' })
    await held.tags!.create({ kind: 'category', name: 'Groceries' })
    await j.goTo('/accounts') // reads the accounts seeded after the start
    await j.goTo('/transactions')
    await j.click('New expense')
    await j.waitForField('Amount')

    // A transfer: Amount, From, To, When, Tags and Note in view; the rest behind "More fields".
    await j.click('Transfer')
    j.see('From')
    j.see('To')
    j.see('More fields')
    for (const id of [INPUT_IDS.merchant, INPUT_IDS.category, INPUT_IDS.place]) {
      expect(input(id)).toBeNull()
    }
    expect(input(INPUT_IDS.tags)).not.toBeNull()
    expect(input(INPUT_IDS.note)).not.toBeNull()
    await j.click(MORE)
    for (const id of [INPUT_IDS.merchant, INPUT_IDS.category, INPUT_IDS.place]) {
      expect(input(id)).not.toBeNull()
    }
    j.notSee('More fields')

    // An income: no "Refund" until a merchant is in the form.
    await j.click('Income')
    j.notSee('Refund')
    await j.click('Add a merchant')
    j.see('Refund')
    expect(input(INPUT_IDS.refund)).not.toBeNull()
  })
})
