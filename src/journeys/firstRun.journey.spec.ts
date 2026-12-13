import { describe, it, expect, afterEach, vi } from 'vitest'
import { startJourney, type Journey } from '@/test-utils/journey'
import { input, pageText, settle } from '@/components/tags/__tests__/dom'
import { INPUT_IDS } from '@/components/transactions/dialog/inputIds'

vi.mock('@/db/init', async () => (await import('@/components/budgets/__tests__/dbInitMock')).dbInit)

// A new user's first expense: nothing exists yet, not even an account.

/** A Button by its text, wherever it sits: an open list's footer is outside the dialog. */
function buttonAnywhere(text: string): HTMLButtonElement {
  const found = [...document.querySelectorAll('button')].find((b) => b.textContent?.trim() === text)
  if (!found) throw new Error(`no button "${text}":\n${pageText()}`)
  return found
}

describe('the first-run journeys', { timeout: 20_000 }, () => {
  let j: Journey | null = null
  afterEach(async () => {
    await j?.unmount()
    j = null
  })

  it('TXN-03.14 an empty account list offers "Add an account"; saving it picks the account and keeps the amount', async () => {
    j = await startJourney({ path: '/transactions' })
    await j.waitForText('No transactions yet')
    await j.click('New expense')
    await j.waitForField('Amount')
    await j.fill('Amount', '12,50')
    const amount = input(INPUT_IDS.amount).value

    // The account list has nothing but the way to make one.
    ;(input(INPUT_IDS.account).closest('.p-select') as HTMLElement).click()
    await settle()
    buttonAnywhere('Add an account').click()
    await settle()
    j.see('New account')

    await j.fill('Name', 'Wallet')
    await j.fill('Currency', 'EUR')
    await j.click('Add account')
    await settle()

    j.notSee('New account')
    expect(pageText()).toContain('Wallet')
    expect(input(INPUT_IDS.amount).value).toBe(amount)
    // Picked, not derived: no source is named.
    expect(pageText()).not.toContain('your only account')
  })

  it('TXN-03.15 with one account and nothing else to go by, a new expense opens on it as derived', async () => {
    j = await startJourney({ path: '/transactions' })
    await j.seed.account({ name: 'Wallet', currency: 'EUR' })
    await j.goTo('/accounts')
    await j.goTo('/transactions')
    await j.waitForText('No transactions yet')
    await j.click('New expense')
    await j.waitForField('Amount')
    j.see('Wallet')
    j.see('your only account')
    j.notSee('Pick an account')
  })
})
