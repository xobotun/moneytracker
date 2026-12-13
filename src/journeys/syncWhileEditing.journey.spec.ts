import { describe, it, expect, afterEach, vi } from 'vitest'
import { startJourney, type Journey } from '@/test-utils/journey'
import { held } from '@/components/budgets/__tests__/dbInitMock'
import { localMoment } from '@/db/LocalMoment'
import { moneyAmount } from '@/db/MoneyAmount'
import type { Transaction } from '@/db/types'
import type { UUID } from '@/db/uuid'
import { readAgainAfterSync } from '@/syncRefresh'

vi.mock('@/db/init', async () => (await import('@/components/budgets/__tests__/dbInitMock')).dbInit)

// An edit open on the phone while the laptop changes or deletes the same row, and a sync merges
// that in (MTKR-171): the whole app over an in-memory database. The laptop's write goes through
// the repository a few minutes later (its own stamp), as a merge writes it; `readAgainAfterSync`
// is what Settings runs after a sync, and what a tab runs when another tab announces one.

const eur = (cents: number) => moneyAmount(cents, 2, 'EUR')
const CHANGED = 'This transaction was changed on another device after you opened it.'
const DELETED = 'This transaction was deleted on another device after you opened it.'

describe('an open edit and a sync', { timeout: 20_000 }, () => {
  let j: Journey | null = null
  afterEach(async () => {
    await j?.unmount()
    j = null
  })

  /** Lunch, 12.50 € from the Wallet in Food at 09:12 today, its edit dialog open. */
  async function openLunch(): Promise<Transaction> {
    j = await startJourney()
    const wallet = await j.seed.account({ name: 'Wallet', currency: 'EUR' })
    const food = (await held.tags!.create({ kind: 'category', name: 'Food' })).id
    const lunch = await j.seed.transaction({
      account_id__from: wallet.id,
      account_id__to: null,
      amount__from: eur(1250),
      amount__to: eur(1250),
      transaction_at: localMoment('2026-11-14T09:12:00.000+01:00', 'Europe/Berlin'),
      date_override: null,
      tags: [],
      categories: [{ category_id: food, amount__from: eur(1250), amount__to: eur(1250) }],
      location_lat: null,
      location_lon: null,
      location_id: null,
      description__user: 'lunch',
    })
    await j.goTo(`/transactions?edit=${lunch.id}`)
    await j.waitForField('Note')
    j.see('Edit expense')
    return lunch
  }

  /** The row as the database holds it, its tombstone too. */
  const rawRow = async (id: UUID) =>
    (
      await held.db!.exec<{
        description__user: string | null
        amount_value__from: number
        deleted_at_utc: string | null
        updated_at_utc: string
      }>(
        'SELECT description__user, amount_value__from, deleted_at_utc, updated_at_utc FROM transactions WHERE id = ?',
        [id],
      )
    )[0]!

  it('TXN-12.8 TXN-12.9 a row changed on another device while its dialog is open: the dialog says so, and Save writes what it shows over it', async () => {
    const lunch = await openLunch()
    j!.notSee(CHANGED)

    vi.setSystemTime(new Date('2026-11-14T11:05:00Z'))
    await held.transactions!.update(lunch.id, {
      amount__from: eur(1500),
      amount__to: eur(1500),
      categories: [{ ...lunch.categories[0]!, amount__from: eur(1500), amount__to: eur(1500) }],
      description__user: 'from the laptop',
    })
    await readAgainAfterSync()
    await j!.waitForText(CHANGED)
    j!.see('Saving your changes replaces that version with what you see here.')
    // The dialog still shows the row as it opened.
    expect((document.getElementById('transaction-note') as HTMLInputElement).value).toBe('lunch')

    await j!.fill('Note', 'lunch with Anna')
    await j!.click('Save')
    await j!.waitForText('lunch with Anna')
    j!.notSee(CHANGED)
    const after = await rawRow(lunch.id)
    expect(after.description__user).toBe('lunch with Anna')
    expect(after.amount_value__from).toBe(1250)
  })

  it('TXN-12.10 a row deleted on another device while its dialog is open: the dialog says so, Delete goes and Save refuses', async () => {
    const lunch = await openLunch()
    expect(document.getElementById('transaction-delete')).not.toBeNull()

    vi.setSystemTime(new Date('2026-11-14T11:05:00Z'))
    await held.transactions!.softDelete(lunch.id)
    await readAgainAfterSync()
    await j!.waitForText(DELETED)
    j!.see('It can no longer be saved; close to leave it deleted.')
    expect(document.getElementById('transaction-delete')).toBeNull()
    const tombstone = await rawRow(lunch.id)

    await j!.fill('Note', 'lunch with Anna')
    await j!.click('Save')
    await j!.waitForText(`Could not save. ${DELETED}`)
    j!.see('Edit expense') // still open, with what was typed
    expect(await rawRow(lunch.id)).toEqual(tombstone)
  })
})
