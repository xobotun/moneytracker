import { describe, it, expect, afterEach, vi } from 'vitest'
import { startJourney, type Journey } from '@/test-utils/journey'
import { held } from '@/components/budgets/__tests__/dbInitMock'
import { localMoment } from '@/db/LocalMoment'
import { moneyAmount } from '@/db/MoneyAmount'
import type { ShortId } from '@/db/shortId'
import type { TransactionCreateInput } from '@/db/repositories/TransactionsRepository'
import { formatMoney } from '@/format/currency'
import { useAccountsStore } from '@/stores/accounts'

vi.mock('@/db/init', async () => (await import('@/components/budgets/__tests__/dbInitMock')).dbInit)

// The Accounts page and the correction dialog as a person uses them: the whole app mounted
// over a real (in-memory) database, today 14 Nov 2026, 12:00 in Berlin.

const eur = (cents: number) => moneyAmount(cents, 2, 'EUR')
/** An amount as the page writes it, with whitespace collapsed as `pageText` collapses it. */
const shown = (cents: number) => formatMoney(eur(cents)).replace(/\s+/g, ' ')

/** An expense, or an income, of `cents` EUR on `account` at `time` (Berlin) on `day`. */
function entry(
  account: ShortId,
  category: ShortId,
  day: string,
  time: string,
  cents: number,
  income = false,
): TransactionCreateInput {
  return {
    account_id__from: income ? null : account,
    account_id__to: income ? account : null,
    amount__from: eur(cents),
    amount__to: eur(cents),
    transaction_at: localMoment(`${day}T${time}:00.000+01:00`, 'Europe/Berlin'),
    date_override: null,
    tags: [],
    categories: [{ category_id: category, amount__from: eur(cents), amount__to: eur(cents) }],
    location_lat: null,
    location_lon: null,
    location_id: null,
  }
}

describe('the accounts journeys', { timeout: 20_000 }, () => {
  let j: Journey | null = null
  afterEach(async () => {
    await j?.unmount()
    j = null
  })

  it('ACCT-04.2 the account dialog shows EUR read-only for Wallet with one correction', async () => {
    j = await startJourney()
    const wallet = await j.seed.account({ name: 'Wallet', currency: 'EUR' })
    await j.seed.correction({
      account_id: wallet.id,
      balance: eur(15000),
      corrected_at: localMoment('2026-11-13T09:00:00.000+01:00', 'Europe/Berlin'),
    })
    await j.goTo('/accounts')
    await j.click('Edit Wallet')
    // The currency is read-only text with what locks it, and there is no picker to type USD in.
    j.see('EUR')
    j.see('(1 correction)')
    j.notSee('Show currencies')
  })

  it('ACCT-04.2 the dialog refuses USD when a correction arrived after it opened', async () => {
    j = await startJourney()
    const wallet = await j.seed.account({ name: 'Wallet', currency: 'EUR' })
    await j.goTo('/accounts')
    await j.click('Edit Wallet')
    j.notSee('(1 correction)') // nothing uses Wallet yet: the picker is there
    // Another device's correction syncs in while the dialog is open.
    await j.seed.correction({
      account_id: wallet.id,
      balance: eur(15000),
      corrected_at: localMoment('2026-11-13T09:00:00.000+01:00', 'Europe/Berlin'),
    })
    await j.fill('Currency', 'USD')
    await j.click('Save')
    j.see(
      'Could not save the account. Its currency cannot change: 1 balance correction uses it in EUR.',
    )
    expect((await held.accounts!.list()).find((a) => a.id === wallet.id)?.balance.currency).toBe(
      'EUR',
    )
  })

  it('ACCT-04.2 an account nothing uses can still change its currency', async () => {
    j = await startJourney()
    const spare = await j.seed.account({ name: 'Spare', currency: 'EUR' })
    await j.goTo('/accounts')
    await j.click('Edit Spare')
    j.notSee('(1 correction)')
    await j.fill('Currency', 'USD')
    await j.click('Save')
    expect((await held.accounts!.list()).find((a) => a.id === spare.id)?.balance.currency).toBe('USD')
  })

  it('ACCT-07.1 ACCT-07.16 TXLIST-08.12 corrects a balance from the statement, in the new-transaction dialog; the Accounts page offers no Correct', async () => {
    j = await startJourney()
    const wallet = await j.seed.account({ name: 'Wallet', currency: 'EUR' })
    const food = (await held.tags!.create({ kind: 'category', name: 'Food' })).id
    await j.seed.transaction(entry(wallet.id, food, '2026-11-13', '09:00', 15000, true))
    await j.goTo('/accounts')
    j.see(shown(15000))
    // The row's "Correct" between the balance and Edit is gone (Pavel, 2026-12-16).
    expect(document.querySelector('button[aria-label="Correct the balance of Wallet"]')).toBeNull()
    expect(document.querySelector('button[aria-label="Edit Wallet"]')).not.toBeNull()

    // From the statement: the new-transaction dialog on Correction, Wallet's 150.00 in the app.
    await j.goTo(`/transactions?account=${wallet.id}`)
    await j.click('Correct balance')
    expect(j.address()).toContain('new=correction')
    j.see(`The app has ${shown(15000)} then`)
    await j.fill('I have', '123.79')
    j.see(`difference −${shown(2621)}`)
    await j.click('Save')
    expect(j.address()).not.toContain('new=')
    j.see('Balance correction')
    j.see(shown(12379))

    // An expense of 10.00 an hour before the correction changes its difference only.
    await j.seed.transaction(entry(wallet.id, food, '2026-11-14', '11:00', 1000))
    await useAccountsStore().load()
    await j.goTo(`/transactions?account=${wallet.id}`, { remount: true })
    j.see(`−${shown(1621)}`)
    j.notSee(`−${shown(2621)}`)
    await j.goTo('/accounts')
    j.see(shown(12379))
  })

  it('ACCT-07.17 TXN-03.21 Add, then Correction: Save writes a correction with the note typed before the switch, and no transaction', async () => {
    j = await startJourney()
    const wallet = await j.seed.account({ name: 'Wallet', currency: 'EUR' })
    await j.goTo('/transactions')
    await j.click('New expense')
    await j.fill('Note', 'counted the wallet')
    await j.click('Correction')
    expect(j.address()).toContain('new=correction')
    j.see('your only account')
    await j.fill('I have', '42')
    await j.click('Save')
    j.see('Balance correction')
    j.see('counted the wallet')
    const [saved] = await held.balanceCorrections!.list([wallet.id])
    expect(saved).toMatchObject({ balance: moneyAmount(42, 0, 'EUR'), note: 'counted the wallet' })
    const [count] = await held.db!.exec<{ n: number }>('SELECT COUNT(*) AS n FROM transactions')
    expect(count!.n).toBe(0)
  })

  it('ACCT-01.9 shows an error message box when the accounts cannot be loaded', async () => {
    j = await startJourney()
    vi.spyOn(held.accounts!, 'list').mockRejectedValue(new Error('the disk is full'))
    await j.goTo('/accounts')
    j.see('Could not load the accounts. the disk is full')
    expect(document.querySelector('[data-pc-name="message"]')?.textContent).toContain(
      'Could not load the accounts.',
    )
  })

  it('ACCT-07.19 TXN-02.14 a new correction is in the address and Back closes it; the dialog that edits one is not in the address', async () => {
    j = await startJourney()
    const wallet = await j.seed.account({ name: 'Wallet', currency: 'EUR' })
    await j.seed.correction({
      account_id: wallet.id,
      balance: eur(5000),
      corrected_at: localMoment('2026-11-13T09:00:00.000+01:00', 'Europe/Berlin'),
    })
    await j.goTo('/accounts') // reads the accounts seeded after the start
    await j.goTo(`/transactions?account=${wallet.id}`)
    await j.click('Correct balance')
    j.see('I have')
    // A reload opens the address again: it holds the new correction.
    expect(j.address()).toBe(`/transactions?account=${wallet.id}&new=correction`)
    // Back closes the dialog and stays on the statement.
    await j.back()
    expect(j.address()).toBe(`/transactions?account=${wallet.id}`)
    j.notSee('I have')

    // A saved correction, opened from its row: its own dialog, with nothing in the address.
    document.querySelector<HTMLButtonElement>('li[data-correction] [data-row-button]')!.click()
    await j.waitForText('Edit balance correction')
    expect(j.address()).toBe(`/transactions?account=${wallet.id}`)
  })

  it('ACCT-11.5 a deleted account is gone: no list of deleted accounts, no Restore', async () => {
    j = await startJourney()
    await j.seed.account({ name: 'Test', currency: 'EUR' })
    await j.seed.account({ name: 'Wallet', currency: 'EUR' })
    await j.goTo('/accounts')
    await j.click('Edit Test')
    await j.click('Delete account')
    j.see('Delete “Test”?')
    await j.click('Delete account')

    j.notSee('Test')
    j.see('Wallet')
    j.notSee('Restore')
    j.notSee('Deleted accounts')
    j.notSee('Show deleted')
    expect((await held.accounts!.list()).map((a) => a.name)).toEqual(['Wallet'])
  })
})
