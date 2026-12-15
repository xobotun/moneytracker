import type { Database } from '@/db/Database'
import { primeIcon } from '@/icons/sets'
import { AccountsRepository } from '@/db/repositories/AccountsRepository'
import { BalanceCorrectionsRepository } from '@/db/repositories/BalanceCorrectionsRepository'
import { TransactionsRepository } from '@/db/repositories/TransactionsRepository'
import { moneyAmount, zeroMoney } from '@/db/MoneyAmount'
import { localMoment } from '@/db/LocalMoment'
import type { ShortId } from '@/db/shortId'

// Rows that use tags, so the dialogs have uses to count.

/** A EUR account with the plain `tags`. */
export async function addAccount(db: Database, tags: ShortId[] = []): Promise<ShortId> {
  const account = await new AccountsRepository(db).create({
    name: 'Cash',
    balance: zeroMoney('EUR'),
    tags,
    grouping_id: null,
    colour: '#3b82f6',
    icon: primeIcon('wallet'),
  })
  return account.id
}

/** Records a 5 € expense from `accountId` in `categoryId` with the plain `tags`. */
export async function spend(
  db: Database,
  accountId: ShortId,
  categoryId: ShortId,
  tags: ShortId[] = [],
): Promise<void> {
  const amount = moneyAmount(500, 2, 'EUR')
  await new TransactionsRepository(db).create({
    account_id__from: accountId,
    account_id__to: null,
    amount__from: amount,
    amount__to: amount,
    categories: [{ category_id: categoryId, amount__from: amount, amount__to: amount }],
    location_id: null,
    location_lat: null,
    location_lon: null,
    tags,
    transaction_at: localMoment('2026-07-01T12:00:00.000+02:00', 'Europe/Berlin'),
    date_override: null,
  })
}

/** Records a 5 € transfer from `from` to `to`, wholly in `categoryId`. */
export async function transfer(
  db: Database,
  from: ShortId,
  to: ShortId,
  categoryId: ShortId,
): Promise<void> {
  const amount = moneyAmount(500, 2, 'EUR')
  await new TransactionsRepository(db).create({
    account_id__from: from,
    account_id__to: to,
    amount__from: amount,
    amount__to: amount,
    categories: [{ category_id: categoryId, amount__from: amount, amount__to: amount }],
    location_id: null,
    location_lat: null,
    location_lon: null,
    tags: [],
    transaction_at: localMoment('2026-07-01T12:00:00.000+02:00', 'Europe/Berlin'),
    date_override: null,
  })
}

/** Corrects `accountId` to 123.79 € with the category `categoryId` (a label only). */
export async function correct(db: Database, accountId: ShortId, categoryId: ShortId): Promise<void> {
  await new BalanceCorrectionsRepository(db).create({
    account_id: accountId,
    balance: moneyAmount(12379, 2, 'EUR'),
    corrected_at: localMoment('2026-07-02T12:00:00.000+02:00', 'Europe/Berlin'),
    category_id: categoryId,
  })
}
