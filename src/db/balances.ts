import type { SqlExecutor } from './Database'
import { moneyAmount, sumMoney, type MoneyAmount } from './MoneyAmount'
import { shortIdFromColumn } from './columnMappers'
import type { ShortId } from './shortId'

// accounts.balance_value / balance_scale cache each account's balance, so the
// accounts page need not sum every transaction to show it. The transactions
// and the balance corrections are the truth: the cache is for display and for
// adding up totals, never for deciding anything about money. It is rebuilt
// here in full — on every correction write, after every sync merge, in the
// import's bulk writes and on demand; a transaction write updates it from its
// own legs instead (`updateBalancesFromLegs`).
//
// A balance correction (docs/plans/2026-11-29-balance-corrections-design.md)
// sets the balance at its moment instead of adding to it. An account's history
// runs in the statement's order (`accountLegs`): the day at the place, then the
// instant; at the same day and instant the transactions come before a
// correction, and corrections go by id. So an account's balance is its last
// live correction's amount plus its legs after that correction, or, with no
// correction, the sum of all its legs.

/**
 * Every live leg of every transaction: what it brought to an account (+) or
 * took from one (−), in the leg's currency and scale, on the day it happened
 * there (the date of `transaction_at_local`, as `accountLegs` takes it), at its
 * instant (`jd`, for placing it against a correction).
 */
const LIVE_LEGS = `
  SELECT account_id__to AS account_id, amount_currency__to AS currency,
         amount_scale__to AS scale, amount_value__to AS value,
         substr(transaction_at_local, 1, 10) AS day, julianday(transaction_at_local) AS jd
  FROM transactions WHERE deleted_at_utc IS NULL AND account_id__to IS NOT NULL
  UNION ALL
  SELECT account_id__from, amount_currency__from,
         amount_scale__from, -amount_value__from,
         substr(transaction_at_local, 1, 10), julianday(transaction_at_local)
  FROM transactions WHERE deleted_at_utc IS NULL AND account_id__from IS NOT NULL`

/**
 * Every live correction in its account's currency (one in another currency is
 * left out, like a leg in another currency), with its day at the place and its
 * instant.
 */
const LIVE_CORRECTIONS = `
  SELECT c.id AS id, c.account_id AS account_id, c.balance_value AS value,
         c.balance_scale AS scale, substr(c.corrected_at_local, 1, 10) AS day,
         julianday(c.corrected_at_local) AS jd
  FROM balance_corrections c
  JOIN accounts a ON a.id = c.account_id AND a.balance_currency = c.balance_currency
  WHERE c.deleted_at_utc IS NULL`

/** An amount of one account's balance at one scale: its parts add up to the balance. */
type Part = {
  account_id: string
  scale: number
  value: number
}

/**
 * The parts of each account's balance (of `accountIds`, all when omitted),
 * counting only rows on or before `upToDay` when given: its last correction's
 * amount, and its legs after it, summed per scale. An account with nothing to
 * count has no part.
 */
async function balanceParts(
  db: SqlExecutor,
  accountIds: readonly ShortId[] | undefined,
  upToDay?: string,
): Promise<Part[]> {
  const ids = accountIds ? [...accountIds] : []
  const inIds = `IN (${ids.map(() => '?').join(', ')})`
  const correctionsWhere = [
    ...(accountIds ? [`account_id ${inIds}`] : []),
    ...(upToDay !== undefined ? ['day <= ?'] : []),
  ]
  const legsWhere = [
    '(c.account_id IS NULL OR (l.day, l.jd) > (c.day, c.jd))',
    ...(accountIds ? [`a.id ${inIds}`] : []),
    ...(upToDay !== undefined ? ['l.day <= ?'] : []),
  ]
  const day = upToDay !== undefined ? [upToDay] : []
  // The legs come first in the text and in the parameters: the covering-index
  // spec reads the plan of this query.
  return db.exec<Part>(
    `WITH last AS (
       SELECT account_id, day, jd, value, scale FROM (
         SELECT account_id, day, jd, value, scale,
                ROW_NUMBER() OVER (PARTITION BY account_id ORDER BY day DESC, jd DESC, id DESC) AS n
         FROM (${LIVE_CORRECTIONS})
         ${correctionsWhere.length > 0 ? `WHERE ${correctionsWhere.join(' AND ')}` : ''}
       ) WHERE n = 1
     )
     SELECT account_id, scale, SUM(value) AS value FROM (
       SELECT a.id AS account_id, l.scale AS scale, l.value AS value
       FROM accounts a
       JOIN (${LIVE_LEGS}) l ON l.account_id = a.id AND l.currency = a.balance_currency
       LEFT JOIN last c ON c.account_id = a.id
       WHERE ${legsWhere.join(' AND ')}
       UNION ALL
       SELECT account_id, scale, value FROM last
     )
     GROUP BY account_id, scale`,
    [...ids, ...day, ...ids, ...day],
  )
}

/** The exact sum of `parts`, at the largest scale among them; null with none. */
function sumParts(parts: readonly Part[]): { value: bigint; scale: number } | null {
  if (parts.length === 0) return null
  const scale = Math.max(...parts.map((p) => p.scale))
  const value = parts.reduce((sum, p) => sum + BigInt(p.value) * 10n ** BigInt(scale - p.scale), 0n)
  return { value, scale }
}

function byAccount(parts: readonly Part[]): Map<string, Part[]> {
  const result = new Map<string, Part[]>()
  for (const p of parts) result.set(p.account_id, [...(result.get(p.account_id) ?? []), p])
  return result
}

function safe(total: bigint, what: string): number {
  if (total > BigInt(Number.MAX_SAFE_INTEGER) || total < BigInt(Number.MIN_SAFE_INTEGER)) {
    throw new Error(`${what} is beyond the safe-integer range`)
  }
  return Number(total)
}

/**
 * Rebuilds the cached balance of `accountIds` (all accounts when omitted)
 * from their live transactions and corrections: the last correction's amount
 * plus what arrived minus what left after it, in the account's own currency
 * (legs and corrections in another currency are not its money and are left
 * out). Exact: amounts of different scales are brought to the largest.
 *
 * Writes only balances that changed, and never touches `updated_at_utc` — a
 * refreshed cache is not an edit, and must not win a sync merge against one.
 * Returns how many balances changed.
 */
export async function recalculateBalances(
  db: SqlExecutor,
  accountIds?: readonly ShortId[],
): Promise<number> {
  if (accountIds?.length === 0) return 0
  const only = accountIds ? `WHERE a.id IN (${accountIds.map(() => '?').join(', ')})` : ''

  const accounts = await db.exec<{ id: string; balance_value: number; balance_scale: number }>(
    `SELECT a.id, a.balance_value, a.balance_scale FROM accounts a ${only}`,
    accountIds ? [...accountIds] : [],
  )
  const parts = byAccount(await balanceParts(db, accountIds))

  let changed = 0
  for (const account of accounts) {
    // Nothing to count: zero, at the scale the cache already has.
    const sum = sumParts(parts.get(account.id) ?? []) ?? {
      value: 0n,
      scale: account.balance_scale,
    }
    const value = safe(sum.value, `Balance of account ${account.id}`)
    if (value === account.balance_value && sum.scale === account.balance_scale) continue
    await db.run('UPDATE accounts SET balance_value = ?, balance_scale = ? WHERE id = ?', [
      value,
      sum.scale,
      account.id,
    ])
    changed++
  }
  return changed
}

/** One live leg of a transaction, as `LIVE_LEGS` reads it: signed, with its day at the place and its instant. */
export type LegSnapshot = {
  account_id: ShortId
  currency: string
  scale: number
  value: number
  day: string
  jd: number
}

/** The live legs of transaction `id` now (none when it is deleted or gone). */
export async function legsOfTransaction(db: SqlExecutor, id: string): Promise<LegSnapshot[]> {
  const rows = await db.exec<LegSnapshot>(
    `SELECT account_id__to AS account_id, amount_currency__to AS currency,
            amount_scale__to AS scale, amount_value__to AS value,
            substr(transaction_at_local, 1, 10) AS day, julianday(transaction_at_local) AS jd
     FROM transactions WHERE id = ? AND deleted_at_utc IS NULL AND account_id__to IS NOT NULL
     UNION ALL
     SELECT account_id__from, amount_currency__from, amount_scale__from, -amount_value__from,
            substr(transaction_at_local, 1, 10), julianday(transaction_at_local)
     FROM transactions WHERE id = ? AND deleted_at_utc IS NULL AND account_id__from IS NOT NULL`,
    [id, id],
  )
  return rows.map((r) => ({ ...r, account_id: shortIdFromColumn(r.account_id) }))
}

/**
 * Brings the cached balance of every account a write touched up to date from
 * the transaction's legs before (`before`) and after (`after`) the write,
 * without reading the account's other rows: each leg in the account's own
 * currency and after its last live correction (in the statement's order: a
 * leg at the correction's own day and instant comes before it) is taken off,
 * resp. added; a leg at or before the correction changes nothing. The result
 * is exactly `recalculateBalances`'s, or that rebuild runs instead when it
 * could not be: a counted leg whose scale is not the cache's (the rebuild
 * takes the largest scale of the parts), a removed leg with no other part left
 * at the cache's scale (the rebuild's scale may fall), or a balance beyond the
 * safe-integer range. Returns how many balances changed. Never touches
 * `updated_at_utc`.
 */
export async function updateBalancesFromLegs(
  db: SqlExecutor,
  before: readonly LegSnapshot[],
  after: readonly LegSnapshot[],
): Promise<number> {
  const accountIds = [...new Set([...before, ...after].map((l) => l.account_id))]
  let changed = 0
  for (const id of accountIds) {
    const accounts = await db.exec<{
      currency: string
      balance_value: number
      balance_scale: number
    }>(
      'SELECT balance_currency AS currency, balance_value, balance_scale FROM accounts WHERE id = ?',
      [id],
    )
    const account = accounts[0]
    if (account === undefined) continue
    const mine = (legs: readonly LegSnapshot[]) =>
      legs.filter((l) => l.account_id === id && l.currency === account.currency)
    const old = mine(before)
    const now = mine(after)
    if (old.length === 0 && now.length === 0) continue

    const last = (
      await db.exec<{ day: string; jd: number; scale: number }>(
        `SELECT day, jd, scale FROM (${LIVE_CORRECTIONS}) WHERE account_id = ?
         ORDER BY day DESC, jd DESC, id DESC LIMIT 1`,
        [id],
      )
    )[0]
    const counts = (l: LegSnapshot) =>
      last === undefined || l.day > last.day || (l.day === last.day && l.jd > last.jd)
    const removed = old.filter(counts)
    const added = now.filter(counts)
    if (removed.length === 0 && added.length === 0) continue

    const s = account.balance_scale
    const value =
      account.balance_value +
      added.reduce((sum, l) => sum + l.value, 0) -
      removed.reduce((sum, l) => sum + l.value, 0)
    let exact = [...removed, ...added].every((l) => l.scale === s) && Number.isSafeInteger(value)
    if (exact && added.length === 0 && last?.scale !== s) {
      const witness = await db.exec(
        `SELECT 1 FROM (${LIVE_LEGS}) l
         WHERE l.account_id = ? AND l.currency = ? AND l.scale = ?
           ${last === undefined ? '' : 'AND (l.day, l.jd) > (?, ?)'} LIMIT 1`,
        [id, account.currency, s, ...(last === undefined ? [] : [last.day, last.jd])],
      )
      exact = witness.length > 0
    }
    if (!exact) {
      changed += await recalculateBalances(db, [id])
      continue
    }
    if (value !== account.balance_value) {
      await db.run('UPDATE accounts SET balance_value = ? WHERE id = ?', [value, id])
      changed++
    }
  }
  return changed
}

/**
 * What the rows dated after `day` ('YYYY-MM-DD', by the day each row happened
 * where it happened) change in each account's balance, in its own currency,
 * over the same rows as the cache. Exact. An account with no such row is left
 * out. A balance shown "up to today" is the cached one minus this (see the
 * accounts store's `shownBalance`); the cache itself keeps counting every row.
 *
 * With no correction after the day, that is the sum of the later legs (a day
 * comes before every later day, so they all lie after the last correction):
 * one range seek on the list index. An account with a correction after the
 * day gets its whole balance minus its balance up to the day instead.
 */
export async function sumsAfter(db: SqlExecutor, day: string): Promise<Map<ShortId, MoneyAmount>> {
  const rows = await db.exec<{
    account_id: string
    currency: string
    scale: number
    value: number
  }>(
    `SELECT a.id AS account_id, a.balance_currency AS currency, l.scale AS scale, SUM(l.value) AS value
     FROM accounts a
     JOIN (${LIVE_LEGS}) l ON l.account_id = a.id AND l.currency = a.balance_currency
     WHERE l.day > ?
     GROUP BY a.id, l.scale`,
    [day],
  )
  const parts = new Map<ShortId, MoneyAmount[]>()
  for (const row of rows) {
    const id = shortIdFromColumn(row.account_id)
    parts.set(id, [...(parts.get(id) ?? []), moneyAmount(row.value, row.scale, row.currency)])
  }
  const result = new Map(
    [...parts].map(([id, amounts]) => [id, sumMoney(amounts, amounts[0]!.currency)] as const),
  )

  const corrected = await db.exec<{ account_id: string; currency: string }>(
    `SELECT DISTINCT c.account_id AS account_id, a.balance_currency AS currency
     FROM (${LIVE_CORRECTIONS}) c JOIN accounts a ON a.id = c.account_id
     WHERE c.day > ?`,
    [day],
  )
  if (corrected.length === 0) return result
  const ids = corrected.map((c) => shortIdFromColumn(c.account_id))
  const [whole, upTo] = await Promise.all([
    balanceParts(db, ids).then(byAccount),
    balanceParts(db, ids, day).then(byAccount),
  ])
  for (const { account_id, currency } of corrected) {
    const a = sumParts(whole.get(account_id) ?? []) ?? { value: 0n, scale: 0 }
    const b = sumParts(upTo.get(account_id) ?? []) ?? { value: 0n, scale: 0 }
    const scale = Math.max(a.scale, b.scale)
    const change =
      a.value * 10n ** BigInt(scale - a.scale) - b.value * 10n ** BigInt(scale - b.scale)
    result.set(
      shortIdFromColumn(account_id),
      moneyAmount(safe(change, `The later rows of account ${account_id}`), scale, currency),
    )
  }
  return result
}

/**
 * An account's balance, in its own currency, just before the instant `at`: the
 * rule of `recalculateBalances` over the rows that happened before it, the
 * last live correction before it plus the legs after that correction (all
 * legs with none).
 */
export async function balanceBefore(
  db: SqlExecutor,
  accountId: ShortId,
  at: Date,
): Promise<MoneyAmount> {
  return (await balanceAndRowsBefore(db, accountId, at)).balance
}

/**
 * `balanceBefore`, and whether any live row (a transaction's leg or a correction) of the account
 * comes before `at`: with none, its 0.00 there is only for want of rows (the import's "no balance
 * to compare yet", MTKR-330). One query, as `balanceBefore`.
 */
export async function balanceAndRowsBefore(
  db: SqlExecutor,
  accountId: ShortId,
  at: Date,
): Promise<{ balance: MoneyAmount; rows: boolean }> {
  const accounts = await db.exec<{ currency: string; balance_scale: number }>(
    'SELECT balance_currency AS currency, balance_scale FROM accounts WHERE id = ?',
    [accountId],
  )
  if (accounts.length === 0) throw new Error(`Account ${accountId} not found`)
  const { currency, balance_scale } = accounts[0]!
  const instant = at.toISOString()
  const parts = await db.exec<Part>(
    `WITH last AS (
       SELECT day, jd, value, scale FROM (${LIVE_CORRECTIONS})
       WHERE account_id = ? AND jd < julianday(?)
       ORDER BY day DESC, jd DESC, id DESC LIMIT 1
     )
     SELECT ? AS account_id, scale, SUM(value) AS value FROM (
       SELECT l.scale AS scale, l.value AS value
       FROM (${LIVE_LEGS}) l
       LEFT JOIN last c ON 1 = 1
       WHERE l.account_id = ? AND l.currency = ? AND l.jd < julianday(?)
         AND (c.jd IS NULL OR (l.day, l.jd) > (c.day, c.jd))
       UNION ALL
       SELECT scale, value FROM last
     )
     GROUP BY scale`,
    [accountId, instant, accountId, accountId, currency, instant],
  )
  // No leg and no correction before `at`: the union is empty and so is every group.
  const sum = sumParts(parts) ?? { value: 0n, scale: balance_scale }
  return {
    balance: moneyAmount(safe(sum.value, `Balance of account ${accountId}`), sum.scale, currency),
    rows: parts.length > 0,
  }
}
