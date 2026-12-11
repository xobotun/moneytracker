import { describe, it, expect, afterEach, vi } from 'vitest'
import { startJourney, type Journey } from '@/test-utils/journey'
import { otherZone } from '@/test-utils/zones'
import { held } from '@/components/budgets/__tests__/dbInitMock'
import { choose, input, optionsOf, settle } from '@/components/tags/__tests__/dom'
import { localMoment, momentAt, momentFromWall, wallOf } from '@/db/LocalMoment'
import { moneyAmount } from '@/db/MoneyAmount'
import type { ShortId } from '@/db/shortId'
import type { TransactionCreateInput } from '@/db/repositories/TransactionsRepository'
import { formatMoney } from '@/format/currency'
import { formatDayHeader } from '@/format/date'
import { zoneName } from '@/format/zoneName'
import { useAccountsStore } from '@/stores/accounts'
import { useTagsStore } from '@/stores/tags'
import { useTransactionsStore } from '@/stores/transactions'

vi.mock('@/db/init', async () => (await import('@/components/budgets/__tests__/dbInitMock')).dbInit)

// TZ-01.5 through the pages (stories-build design §8.2, Pavel's pick C): a purchase typed later,
// back home, is given the zone it was made in with the dialog's zone picker. Its neighbours on the
// day are Berlin rows, seeded before the first page opens, one either side of its instant.

const JOURNEY_TIMEOUT = 20_000
const BERLIN = 'Europe/Berlin'
const eur = (cents: number) => moneyAmount(cents, 2, 'EUR')
const shown = (cents: number) => formatMoney(eur(cents)).replace(/\s+/g, ' ')

function expense(
  account: ShortId,
  category: ShortId,
  cents: number,
  at: TransactionCreateInput['transaction_at'],
): TransactionCreateInput {
  const amount = eur(cents)
  return {
    account_id__from: account,
    account_id__to: null,
    amount__from: amount,
    amount__to: amount,
    transaction_at: at,
    transaction_at_source: 'typed',
    date_override: null,
    tags: [],
    categories: [{ category_id: category, amount__from: amount, amount__to: amount }],
    location_lat: null,
    location_lon: null,
    location_id: null,
  }
}

describe('the zone picker, through the pages', () => {
  let j: Journey | null = null
  afterEach(async () => {
    await j?.unmount()
    j = null
  })

  it(
    'TZ-01.5 TZ-01.3 a purchase typed back home, given the zone it was made in, lands at its wall clock there and sorts by that instant',
    async () => {
      // Back home on 16 Jan; the purchase was made at 18:00 on 14 Jan in another zone (Tbilisi,
      // unless the run itself is there).
      j = await startJourney({ now: '2026-01-16T10:00:00Z' })
      const { zone } = otherZone(new Date('2026-01-14T12:00:00Z'))
      const made = momentFromWall('2026-01-14', '18:00', zone)
      const instant = new Date(made.local).getTime()
      const wallet = await j.seed.account({ name: 'Wallet', currency: 'EUR' })
      const food = (await held.tags!.create({ kind: 'category', name: 'Groceries' })).id
      // Two Berlin rows of 14 Jan, half an hour either side of the purchase's instant.
      const berlinAt = (ms: number) => momentAt(new Date(ms), BERLIN)
      const before = berlinAt(instant - 30 * 60_000)
      const after = berlinAt(instant + 30 * 60_000)
      expect([wallOf(before).day, wallOf(after).day]).toEqual(['2026-01-14', '2026-01-14'])
      await j.seed.transaction(expense(wallet.id, food, 111, before))
      await j.seed.transaction(expense(wallet.id, food, 333, after))
      // The app read its accounts and tags at its start, before these were seeded.
      await Promise.all([useAccountsStore().load(), useTagsStore().load()])

      await j.goTo(`/transactions?account=${wallet.id}&new=expense`)
      await j.waitFor('#transaction-amount')
      const field = input('transaction-amount')
      field.focus()
      await settle()
      field.value = '22,20'
      field.dispatchEvent(new Event('input', { bubbles: true }))
      await settle()
      const category = input('transaction-category')
      category.focus()
      await settle()
      category.value = 'gro'
      category.dispatchEvent(new Event('input', { bubbles: true }))
      await settle()
      const option = [
        ...document.querySelectorAll<HTMLElement>('.p-autocomplete-overlay [role=option]'),
      ].find((o) => (o.textContent ?? '').includes('Groceries'))!
      option.dispatchEvent(new MouseEvent('click', { bubbles: true }))
      await settle()
      expect(category.value).toBe('Groceries')
      await j.fill('When', '2026-01-14')
      const time = input('transaction-time')
      time.value = '18:00'
      time.dispatchEvent(new Event('input', { bubbles: true }))
      time.dispatchEvent(new Event('blur'))
      await settle()
      // The zone starts as this device's, faint; the purchase's own is picked.
      expect(document.querySelector('[data-zone-shown]')!.classList.contains('opacity-80')).toBe(
        true,
      )
      await choose('transaction-date-zone', `${zoneName(zone)} (${zoneOffset(made.local)})`)
      await j.click('Save')
      j.notSee('Save')

      const saved = (await held.transactions!.list()).find((t) => t.amount__from.value === 2220)!
      expect(saved.transaction_at).toEqual(localMoment(made.local, zone))
      expect(saved.transaction_at_source).toBe('typed')

      // Under 14 Jan, by instant, newest first: the later Berlin row, the purchase (18:00, its
      // wall clock there), the earlier Berlin row.
      await useTransactionsStore().markChanged()
      await j.goTo(`/transactions?account=${wallet.id}`, { remount: true })
      const rows = j.rowsUnder(formatDayHeader('2026-01-14', '2026-01-16'))
      expect(rows).toHaveLength(3)
      expect(rows[0]).toContain(shown(333))
      expect(rows[1]).toContain(shown(2220))
      expect(rows[1]).toContain('18:00')
      expect(rows[2]).toContain(shown(111))
    },
    JOURNEY_TIMEOUT,
  )

  it(
    'TZ-01.3 TZ-10.1 TXN-10.12 the dialog and the correction form offer one picker: the zones of the most rows lead the frequent group in each',
    async () => {
      j = await startJourney()
      const wallet = await j.seed.account({ name: 'Wallet', currency: 'EUR' })
      const food = (await held.tags!.create({ kind: 'category', name: 'Groceries' })).id
      // Most rows first: Lisbon 3, Tokyo 2, New York 1.
      const used: [string, number][] = [
        ['Europe/Lisbon', 3],
        ['Asia/Tokyo', 2],
        ['America/New_York', 1],
      ]
      for (const [zone, count] of used) {
        for (let i = 0; i < count; i++) {
          const at = momentFromWall(`2026-11-0${i + 1}`, '10:00', zone)
          await j.seed.transaction(expense(wallet.id, food, 100 + i, at))
        }
      }
      await Promise.all([useAccountsStore().load(), useTagsStore().load()])

      // The frequent group of the list the picker with `id` opens: its option texts, in order.
      const frequentOf = async (id: string) => {
        const options = await optionsOf(id)
        const texts = options
          .filter((o) => !o.classList.contains('p-select-option-group'))
          .map((o) => (o.textContent ?? '').trim())
        const start = texts.findIndex((t) => t.startsWith("This device's zone")) + 1
        const lead = texts.slice(start, start + 3).map((t) => t.replace(/ \(.*$/, ''))
        ;(input(id).closest('.p-select') as HTMLElement).click()
        await settle()
        return lead
      }
      const expected = ['Lisbon', 'Tokyo', 'New York']

      await j.goTo(`/transactions?account=${wallet.id}&new=expense`)
      await j.waitFor('#transaction-date-zone')
      expect(await frequentOf('transaction-date-zone')).toEqual(expected)

      await j.goTo('/accounts', { remount: true })
      await j.click('Correct the balance of Wallet')
      j.see('Correct the balance')
      expect(await frequentOf('correction-zone')).toEqual(expected)
    },
    JOURNEY_TIMEOUT,
  )
})

/** The offset a moment was written with, as the picker names it: "+09:00" → "UTC+9". */
function zoneOffset(local: string): string {
  const m = /([+-])(\d{2}):(\d{2})$/.exec(local)!
  const minutes = Number(m[3])
  return `UTC${m[1] === '-' ? '−' : '+'}${Number(m[2])}${minutes ? `:${m[3]}` : ''}`
}
