import { describe, it, expect, afterEach, vi } from 'vitest'
import { startJourney, type Journey } from '@/test-utils/journey'
import { held } from '@/components/budgets/__tests__/dbInitMock'
import { input, optionsOf, settle } from '@/components/tags/__tests__/dom'
import { zoneName } from '@/format/zoneName'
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
  describe('ACCT-07.13 a correction typed in the new-transaction dialog is guarded like the other kinds', () => {
    const closers: Record<string, (j: Journey) => Promise<void>> = {
      Cancel: (j) => j.click('Cancel'),
      '✕': (j) => j.click('Close the dialog'),
      Escape: async () => {
        document.activeElement?.dispatchEvent(
          new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', bubbles: true }),
        )
      },
      Back: (j) => j.back(),
    }
    for (const [name, close] of Object.entries(closers)) {
      it(`ACCT-07.13 Add, Correction, 80, Expense, Correction, then ${name} asks "Discard your changes?"`, async () => {
        j = await startJourney({ path: '/transactions' })
        await j.seed.account({ name: 'Card', currency: 'EUR' })
        await j.goTo('/accounts')
        await j.goTo('/transactions')
        await j.click('New expense')
        await j.waitForField('Amount')
        await j.click('Correction')
        await j.fill('I have', '80')
        await j.click('Expense')
        await j.click('Correction')
        await close(j)
        await j.waitForText('Discard your changes?')
      })
    }

    it('ACCT-07.13 a correction opened and left untouched closes without asking', async () => {
      j = await startJourney({ path: '/transactions' })
      await j.seed.account({ name: 'Card', currency: 'EUR' })
      await j.goTo('/accounts')
      await j.goTo('/transactions')
      await j.click('New expense')
      await j.waitForField('Amount')
      await j.click('Correction')
      await j.click('Expense')
      await j.click('Correction')
      await j.click('Cancel')
      await vi.waitFor(() => expect(document.querySelectorAll('[role=dialog]').length).toBe(0))
      j.notSee('Discard your changes?')
    })
  })
  it('TXN-03.21 ACCT-07.23 TXN-11.15 Enter in Correction\'s Note is a newline and saves nothing; Save writes the correction', async () => {
    j = await startJourney({ path: '/transactions' })
    const wallet = await j.seed.account({ name: 'Wallet', currency: 'EUR' })
    await j.goTo('/accounts')
    await j.goTo('/transactions')
    await j.click('New expense')
    await j.waitForField('Amount')
    await j.click('Correction')
    await j.fill('I have', '42')
    const note = document.getElementById('correction-note') as HTMLTextAreaElement
    note.focus()
    await j.fill('Note', 'counted')
    const enter = () => {
      const event = new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })
      note.dispatchEvent(event)
      return event.defaultPrevented
    }
    expect(enter()).toBe(false)
    expect(enter()).toBe(false)
    await new Promise((r) => setTimeout(r, 300))
    expect(await held.balanceCorrections!.list([wallet.id])).toHaveLength(0)
    await j.click('Save')
    await vi.waitFor(async () =>
      expect(await held.balanceCorrections!.list([wallet.id])).toHaveLength(1),
    )
  })
  describe('the zone follows the kind switch (TXN-03.2)', () => {
    const shownZone = () =>
      (document.querySelector('[data-zone-shown]')?.textContent ?? '').replace(/\s+/g, ' ')
    /** Picks the zone whose name starts the option, whatever its offset. */
    async function pickZone(id: string, zone: string): Promise<void> {
      const option = (await optionsOf(id)).find((o) => (o.textContent ?? '').startsWith(zoneName(zone)))
      if (!option) throw new Error(`no option for ${zone}`)
      option.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }))
      await settle()
    }
    async function openExpense(): Promise<Journey> {
      const started = await startJourney({ path: '/transactions' })
      await started.seed.account({ name: 'Card', currency: 'EUR' })
      await started.goTo('/accounts')
      await started.goTo('/transactions')
      await started.click('New expense')
      await started.waitForField('Amount')
      return started
    }

    it('TXN-03.2 ACCT-07.23 a zone picked on the expense is the correction\'s when Correction is chosen', async () => {
      j = await openExpense()
      await pickZone('transaction-date-zone', 'Asia/Tbilisi')
      await j.click('Correction')
      expect(shownZone()).toContain(zoneName('Asia/Tbilisi'))
    })

    it('TXN-03.2 ACCT-07.23 a zone picked on the correction goes back to the expense when it is chosen again', async () => {
      j = await openExpense()
      await j.click('Correction')
      await pickZone('correction-zone', 'America/New_York')
      expect(shownZone()).toContain(zoneName('America/New_York'))
      await j.click('Expense')
      expect(shownZone()).toContain(zoneName('America/New_York'))
    })
  })

  it('TXN-02.14 ACCT-07.23 an address with ?new=correction opened cold shows the correction with its account and Save writes it', async () => {
    j = await startJourney({ path: '/accounts' })
    const wallet = await j.seed.account({ name: 'Wallet', currency: 'EUR' })
    await j.goTo('/accounts') // reads the account seeded after the start
    await j.goTo('/transactions?new=correction')
    await j.waitForField('I have')
    j.see('your only account')
    expect(input('correction-amount')).not.toBeNull()
    expect(input('transaction-amount')).toBeNull()
    await j.fill('I have', '12')
    await j.click('Save')
    expect(await held.balanceCorrections!.list([wallet.id])).toHaveLength(1)
    expect(j.address()).not.toContain('new=')
  })
})
