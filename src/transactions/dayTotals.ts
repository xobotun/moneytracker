import { moneyToNumber, sumMoney, type MoneyAmount } from '@/db/MoneyAmount'
import type { ShortId } from '@/db/shortId'
import type { Transaction } from '@/db/types'
import type { RateTable } from '@/money/rates'
import { sumConverted, type BalanceView } from '@/money/totals'
import { happenedOn, transactionKind } from './rowModel'

/** `amount` in the base currency: exact when it already is, else converted; null without a rate. */
export function toBase(amount: MoneyAmount, base: string, table: RateTable): number | null {
  if (amount.currency === base) return moneyToNumber(amount)
  return table.convert(moneyToNumber(amount), amount.currency, base)
}

type Entry = { amount: MoneyAmount; inBase: number | null }

/**
 * The base amount of one pair of sides (design §8, exchange-rates decisions): a
 * side already in the base currency is used as it is, otherwise the account
 * side — `accountSide` — is converted.
 */
function entryOf(
  from: MoneyAmount,
  to: MoneyAmount,
  accountSide: 'from' | 'to',
  base: string,
  table: RateTable,
): Entry {
  const amount =
    from.currency === base ? from : to.currency === base ? to : accountSide === 'from' ? from : to
  return { amount, inBase: toBase(amount, base, table) }
}

/** The pairs of sides a row counts by: the whole transaction's, or with `focus` its matching category parts'. */
function sidesOf(
  t: Transaction,
  focus: ReadonlySet<ShortId> | null,
): { from: MoneyAmount; to: MoneyAmount }[] {
  return focus === null
    ? [{ from: t.amount__from, to: t.amount__to }]
    : t.categories
        .filter((c) => c.category_id !== null && focus.has(c.category_id))
        .map((c) => ({ from: c.amount__from, to: c.amount__to }))
}

/**
 * What a day's rows spent and earned, in the base currency, as positive
 * magnitudes (the caller adds the signs). Transfers count for neither. Each
 * row converts at the rate of the date it happened — never its override. With
 * `focus` (category ids), only the parts of a split in it count, each by the
 * same rule. Null for a kind the day has none of.
 */
export function dayTotals(
  rows: readonly Transaction[],
  base: string,
  tableFor: (day: string) => RateTable,
  focus: ReadonlySet<ShortId> | null,
): { spent: BalanceView | null; earned: BalanceView | null } {
  const spent: Entry[] = []
  const earned: Entry[] = []
  for (const t of rows) {
    const kind = transactionKind(t)
    if (kind === 'transfer') continue
    const side = kind === 'expense' ? 'from' : 'to'
    const table = tableFor(happenedOn(t))
    const sides = sidesOf(t, focus)
    const into = kind === 'expense' ? spent : earned
    for (const s of sides) into.push(entryOf(s.from, s.to, side, base, table))
  }
  return {
    spent: spent.length === 0 ? null : sumConverted(spent, base),
    earned: earned.length === 0 ? null : sumConverted(earned, base),
  }
}

/**
 * One account's money out and in over a day's rows, exact, in `currency`: an
 * expense or a transfer leaving it counts out, an income or a transfer
 * arriving counts in. With `focus` only the matching category parts count
 * (their account-side amounts). Amounts in another currency are skipped, as
 * `runningBalances` does. Null for a direction with nothing.
 */
export function accountDayFlow(
  rows: readonly Transaction[],
  accountId: ShortId,
  currency: string,
  focus: ReadonlySet<ShortId> | null,
): { outgoing: MoneyAmount | null; incoming: MoneyAmount | null } {
  const outgoing: MoneyAmount[] = []
  const incoming: MoneyAmount[] = []
  for (const t of rows) {
    const sides = sidesOf(t, focus)
    if (t.account_id__from === accountId) {
      for (const s of sides) if (s.from.currency === currency) outgoing.push(s.from)
    }
    if (t.account_id__to === accountId) {
      for (const s of sides) if (s.to.currency === currency) incoming.push(s.to)
    }
  }
  return {
    outgoing: outgoing.length === 0 ? null : sumMoney(outgoing, currency),
    incoming: incoming.length === 0 ? null : sumMoney(incoming, currency),
  }
}
