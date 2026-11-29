import { mount } from '@vue/test-utils'
import type { Pinia } from 'pinia'
import PrimeVue from 'primevue/config'
import Aura from '@primevue/themes/aura'
import { localMoment } from '@/db/LocalMoment'
import { moneyAmount } from '@/db/MoneyAmount'
import { asShortId } from '@/db/shortId'
import { asUuid } from '@/db/uuid'
import type { Account, AppliedRate, CategoryPart, Tag, Transaction } from '@/db/types'
import { useAccountsStore } from '@/stores/accounts'
import { useTagsStore } from '@/stores/tags'

// Rows for the Transactions list components: the §4 examples (base EUR).

export const id = asShortId
const AT = new Date('2026-10-26T00:00:00.000Z')

/** The day the rows happened on, the day the list is looked at, and a moment that day. */
export const DAY = '2026-10-26'
export const TODAY = '2026-10-28'
export const NOW = new Date('2026-10-28T12:00:00.000Z')
/** The zone of the device the list is looked at on (the list reads it once for all rows). */
export const DEVICE_ZONE = 'Europe/Berlin'

export const HIDDEN = 'button[aria-label="Amount hidden, show it"]'

export function account(name: string, currency: string): Account {
  return {
    id: id(name),
    name,
    balance: moneyAmount(0, 2, currency),
    is_cash: false,
    tags: [],
    colour: '#000000',
    icon: { kind: 'set', set: 'prime', name: 'wallet' },
    grouping_id: null,
    sort_order: 0,
    archived_at_utc: null,
    created_at_utc: AT,
    updated_at_utc: AT,
    deleted_at_utc: null,
  }
}

export const ACCOUNTS = [
  account('Kaspi', 'KZT'),
  account('Revolut', 'EUR'),
  account('Cash', 'EUR'),
  account('Ledger', 'BTC'),
]

export function part(category: string, from: number, to = from, cur = 'EUR'): CategoryPart {
  return {
    category_id: id(category),
    amount__from: moneyAmount(from, 2, cur),
    amount__to: moneyAmount(to, 2, cur),
  }
}

/** Kaspi (KZT) paying GEL on 26 Oct, 14:30 in Tbilisi: −₸12,500 for ₾65.00 by default. */
export function txn(over: Partial<Transaction> = {}): Transaction {
  return {
    id: asUuid('tx'),
    account_id__from: id('Kaspi'),
    account_id__to: null,
    amount__from: moneyAmount(1250000, 2, 'KZT'),
    amount__to: moneyAmount(6500, 2, 'GEL'),
    transaction_at: localMoment(`${DAY}T14:30:00.000+04:00`, 'Asia/Tbilisi'),
    transaction_at_source: null,
    date_override: null,
    tags: [],
    categories: [part('Groceries', 1250000, 6500, 'KZT')],
    merchant_id: null,
    location_lat: null,
    location_lon: null,
    location_id: null,
    journey_id: null,
    description__user: null,
    description__auto: null,
    created_at_utc: AT,
    updated_at_utc: AT,
    deleted_at_utc: null,
    ...over,
  }
}

/** A EUR expense of `cents` from Revolut. */
export function euros(name: string, cents: number, over: Partial<Transaction> = {}): Transaction {
  const amount = moneyAmount(cents, 2, 'EUR')
  return txn({
    id: asUuid(name),
    account_id__from: id('Revolut'),
    amount__from: amount,
    amount__to: amount,
    categories: [part('Groceries', cents)],
    ...over,
  })
}

export function applied(date: string, a: string, b: string, rate: number): AppliedRate {
  return {
    id: asUuid(`${date}-${a}-${b}`),
    date,
    currency_a: a,
    currency_b: b,
    rate,
    provider: 'test',
    via: null,
    reference_date: date,
    created_at_utc: AT,
    updated_at_utc: AT,
    deleted_at_utc: null,
  }
}

/** The §4 rates on `date`: ₸12,500 = €23.40, ₾65.00 = €23.10. */
export function ratesOn(date: string): AppliedRate[] {
  return [applied(date, 'EUR', 'KZT', 12500 / 23.4), applied(date, 'EUR', 'GEL', 65 / 23.1)]
}

/** The accounts above and `tags` in the stores, as the page has them loaded. */
export function seedStores(pinia: Pinia, tags: Tag[] = []): void {
  useAccountsStore(pinia).accounts = ACCOUNTS
  useTagsStore(pinia).tags = tags
}

export function mountWith<P extends object>(component: object, props: P, pinia: Pinia) {
  return mount(component, {
    props,
    global: { plugins: [pinia, [PrimeVue, { theme: { preset: Aura } }]] },
  })
}
