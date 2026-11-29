import type { MoneyAmount } from '@/db/MoneyAmount'
import { moneyAmount } from '@/db/MoneyAmount'
import type { AccountLeg } from '@/db/repositories/TransactionsRepository'
import type { UUID } from '@/db/uuid'

/**
 * An account's balance as its history is walked, oldest first: a leg adds to it, a balance
 * correction sets it. Exact: sums are BigInt, brought to the largest scale seen since the last
 * correction (a correction starts again at its own scale), as `recalculateBalances` does, so the
 * walk ends where the cache stands. A leg or correction in another currency leaves it unchanged.
 */
class Walk {
  private total = 0n
  private scale = 0

  constructor(private readonly currency: string) {}

  step(leg: AccountLeg): void {
    if (leg.currency !== this.currency) return
    if (leg.correction) {
      this.total = BigInt(leg.value)
      this.scale = leg.scale
      return
    }
    if (leg.scale > this.scale) {
      this.total *= 10n ** BigInt(leg.scale - this.scale)
      this.scale = leg.scale
    }
    this.total += BigInt(leg.value) * 10n ** BigInt(this.scale - leg.scale)
    if (
      this.total > BigInt(Number.MAX_SAFE_INTEGER) ||
      this.total < BigInt(Number.MIN_SAFE_INTEGER)
    ) {
      throw new Error('Running balance is beyond the safe-integer range')
    }
  }

  get balance(): MoneyAmount {
    return moneyAmount(Number(this.total), this.scale, this.currency)
  }
}

/**
 * The account's balance after each entry of its history (`legs`, oldest first, as
 * `accountLegs` returns them), starting from zero; and, for each correction, the balance just
 * before it, which its difference is worked out from (`before`). A leg in another currency
 * leaves the balance unchanged and still gets an entry, like the cached account balance.
 */
export function walkBalances(
  legs: readonly AccountLeg[],
  currency: string,
): { after: Map<UUID, MoneyAmount>; before: Map<UUID, MoneyAmount> } {
  const walk = new Walk(currency)
  const after = new Map<UUID, MoneyAmount>()
  const before = new Map<UUID, MoneyAmount>()
  for (const leg of legs) {
    if (leg.correction) before.set(leg.id, walk.balance)
    walk.step(leg)
    after.set(leg.id, walk.balance)
  }
  return { after, before }
}

/** The account's balance after each entry of its history: see `walkBalances`. */
export function runningBalances(
  legs: readonly AccountLeg[],
  currency: string,
): Map<UUID, MoneyAmount> {
  return walkBalances(legs, currency).after
}

/** Where a correction sits in an account's history: its local moment, and its id once saved. */
export interface CorrectionPlace {
  /** The local moment, offset-bearing ISO 8601 ('2026-11-29T11:00:00.000+01:00'). */
  at: string
  /** The saved correction itself (left out, with what comes after it); null for a new one. */
  id: UUID | null
}

/** Whether `leg` (not the correction itself) comes before a correction at `place`, in `accountLegs`' order. */
function comesBefore(leg: AccountLeg, place: CorrectionPlace): boolean {
  const day = place.at.slice(0, 10)
  if (leg.day !== day) return leg.day < day
  // Never compare offset-bearing local text: the instants decide.
  const legInstant = Date.parse(leg.at)
  const instant = Date.parse(place.at)
  if (legInstant !== instant) return legInstant < instant
  // The same moment: every leg counts before a correction; corrections go by id, and a new
  // one (no id yet: a UUIDv7 minted later) comes after them all.
  if (!leg.correction) return true
  return place.id === null || leg.id < place.id
}

/**
 * The account's balance just before a correction at `place`: what the correction's difference
 * is worked out from, and what the correction dialog shows as "the app has". `legs` are the
 * account's history, oldest first (`accountLegs`). A saved correction is left out wherever it
 * stands now: the dialog may be moving it to another moment.
 */
export function balanceBefore(
  legs: readonly AccountLeg[],
  currency: string,
  place: CorrectionPlace,
): MoneyAmount {
  const walk = new Walk(currency)
  for (const leg of legs) {
    if (leg.id === place.id) continue
    if (!comesBefore(leg, place)) break
    walk.step(leg)
  }
  return walk.balance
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
