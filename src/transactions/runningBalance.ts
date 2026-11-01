import type { MoneyAmount } from '@/db/MoneyAmount'
import { moneyAmount } from '@/db/MoneyAmount'
import type { AccountLeg } from '@/db/repositories/TransactionsRepository'
import type { UUID } from '@/db/uuid'

/**
 * The account's balance after each leg, oldest first, starting from zero.
 *
 * Exact: sums are BigInt, brought to the largest scale seen so far, as
 * `recalculateBalances` does. A leg in another currency leaves the balance
 * unchanged (and still gets an entry), like the cached account balance.
 */
export function runningBalances(
  legs: readonly AccountLeg[],
  currency: string,
): Map<UUID, MoneyAmount> {
  const result = new Map<UUID, MoneyAmount>()
  let total = 0n
  let scale = 0
  for (const leg of legs) {
    if (leg.currency === currency) {
      if (leg.scale > scale) {
        total *= 10n ** BigInt(leg.scale - scale)
        scale = leg.scale
      }
      total += BigInt(leg.value) * 10n ** BigInt(scale - leg.scale)
    }
    if (total > BigInt(Number.MAX_SAFE_INTEGER) || total < BigInt(Number.MIN_SAFE_INTEGER)) {
      throw new Error('Running balance is beyond the safe-integer range')
    }
    result.set(leg.id, moneyAmount(Number(total), scale, currency))
  }
  return result
}

/**
 * The account's balance at the end of each day: the running balance after that
 * day's last leg (`legs` oldest first, as `accountLegs` returns them).
 */
export function endOfDayBalances(
  legs: readonly AccountLeg[],
  balances: ReadonlyMap<UUID, MoneyAmount>,
): Map<string, MoneyAmount> {
  const result = new Map<string, MoneyAmount>()
  for (const leg of legs) {
    const balance = balances.get(leg.id)
    if (balance) result.set(leg.day, balance)
  }
  return result
}
