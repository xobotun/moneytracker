import type { Database, SqlExecutor } from '../Database'
import { legsOfTransaction, recalculateBalances, updateBalancesFromLegs } from '../balances'
import type {
  BalanceCorrection,
  BudgetCountValues,
  TagKind,
  TimeSource,
  Transaction,
} from '../types'
import type { MoneyAmount } from '../MoneyAmount'
import { BalanceCorrectionsRepository, insertCorrection } from './BalanceCorrectionsRepository'
import {
  booleanFromNullableColumn,
  booleanToNullableColumn,
  categoryPartsFromColumn,
  categoryPartsToColumn,
  instantFromColumn,
  instantFromNullableColumn,
  instantToColumn,
  jsonArrayFromColumn,
  jsonArrayToColumn,
  jsonObjectFromNullableColumn,
  jsonObjectToNullableColumn,
  localMomentFromRow,
  localMomentToColumns,
  moneyFromRow,
  moneyToColumns,
  optionalTextToColumn,
  shortIdFromColumn,
  shortIdFromNullableColumn,
  uuidFromColumn,
} from '../columnMappers'
import { newId, type UUID } from '../uuid'
import type { ShortId } from '../shortId'
import { assertTransactionRules, normalisedParts } from './transactionRules'
import { insertTag, type TagCreateInput } from './TagsRepository'
import { arrayHas, PART_CATEGORY_ID } from '../tagReferences'
import { EMPTY_COUNTS, writeCountsIn } from './budgets/counts'

export type TransactionRow = {
  id: string
  account_id__from: string | null
  account_id__to: string | null
  amount_value__from: number
  amount_scale__from: number
  amount_currency__from: string
  amount_value__to: number
  amount_scale__to: number
  amount_currency__to: string
  transaction_at_local: string
  transaction_at_zone: string
  transaction_at_source: string | null
  date_override_local: string | null
  date_override_zone: string | null
  tags: string
  categories: string
  merchant_id: string | null
  location_lat: number | null
  location_lon: number | null
  location_id: string | null
  journey_id: string | null
  description__user: string | null
  description__auto: string | null
  is_refund: number | null
  created_at_utc: string
  updated_at_utc: string
  deleted_at_utc: string | null
}

// The merchant, the journey and the descriptions may be left out of create() (none).
export type TransactionCreateInput = Omit<
  Transaction,
  | 'id'
  | 'merchant_id'
  | 'journey_id'
  | 'description__user'
  | 'description__auto'
  | 'transaction_at_source'
  | 'is_refund'
  | 'created_at_utc'
  | 'updated_at_utc'
  | 'deleted_at_utc'
> &
  Partial<
    Pick<
      Transaction,
      | 'merchant_id'
      | 'journey_id'
      | 'description__user'
      | 'description__auto'
      | 'transaction_at_source'
      | 'is_refund'
    >
  >

export type TransactionUpdateInput = Partial<
  Omit<Transaction, 'id' | 'created_at_utc' | 'updated_at_utc' | 'deleted_at_utc'>
>

/**
 * What a live transaction counts in (`budget_counts`, data design §5), as the
 * budgets store's engine places it. Called inside the database transaction
 * that writes it: synchronous, and reads nothing.
 */
export type BudgetCounter = (t: Transaction) => BudgetCountValues

/**
 * One write of `writeBatch`. A `create` on the id of a deleted row revives it:
 * every field comes from `input`. A revive leaves the moves of its spread
 * deleted (an import's revive is not an Undo), unless `withSpread` is set: the
 * import's Undo of a delete it made brings back the moves that went with that
 * delete, as `restore` does (PILE-08.9).
 */
export type BulkWrite =
  | { op: 'create'; id: UUID; input: TransactionCreateInput; withSpread?: boolean }
  | { op: 'update'; id: UUID; patch: TransactionUpdateInput }
  | { op: 'delete'; id: UUID }

/** What `writePlannedBatch` writes, as its plan works it out. */
export interface BatchPlan {
  writes: readonly BulkWrite[]
  newTags: readonly NewTagInput[]
}

/** The ids among `ids` of live transactions, read in `ex` (a batch's transaction). */
export async function liveTransactionIdsIn(
  ex: SqlExecutor,
  ids: readonly UUID[],
): Promise<Set<UUID>> {
  if (ids.length === 0) return new Set()
  const rows = await ex.exec<{ id: string }>(
    `SELECT id FROM transactions
     WHERE deleted_at_utc IS NULL AND id IN (SELECT value FROM json_each(?))`,
    [JSON.stringify(ids)],
  )
  return new Set(rows.map((r) => uuidFromColumn(r.id)))
}

/** The transactions among `ids` the table holds, live or deleted, by id, read in `ex` (a batch's transaction). */
export async function storedTransactionsIn(
  ex: SqlExecutor,
  ids: readonly UUID[],
): Promise<Map<UUID, Transaction>> {
  if (ids.length === 0) return new Map()
  const rows = await ex.exec<TransactionRow>(
    'SELECT * FROM transactions WHERE id IN (SELECT value FROM json_each(?))',
    [JSON.stringify(ids)],
  )
  return new Map(rows.map((r) => [uuidFromColumn(r.id), rowToTransaction(r)]))
}

/** A tag the dialog makes together with the transaction; `id` is minted by the caller (`newShortId`). */
export interface NewTagInput {
  id: ShortId
  input: TagCreateInput
}

/** Kinds in the order new tags are inserted: a merchant's default category and a place's merchant may be new too. */
export const NEW_TAG_KIND_ORDER: readonly TagKind[] = [
  'category',
  'tag',
  'journey',
  'merchant',
  'location',
]

/** Inserts `newTags` (kind order; within a kind a new parent before its new children, else given order) with the write's `now`; the caller holds the transaction. */
async function insertNewTags(
  tx: SqlExecutor,
  newTags: readonly NewTagInput[],
  now: string,
): Promise<void> {
  for (const kind of NEW_TAG_KIND_ORDER) {
    const ofKind = newTags.filter((t) => t.input.kind === kind)
    const newIds = new Set(ofKind.map((t) => t.id))
    const done = new Set<ShortId>()
    const insert = async (t: NewTagInput, path: ReadonlySet<ShortId>): Promise<void> => {
      if (done.has(t.id)) return
      const parent = t.input.parent_id
      if (parent && newIds.has(parent) && !path.has(parent)) {
        const parentTag = ofKind.find((p) => p.id === parent)!
        await insert(parentTag, new Set(path).add(t.id))
      }
      await insertTag(tx, t.id, t.input, now)
      done.add(t.id)
    }
    for (const t of ofKind) await insert(t, new Set())
  }
}

export function rowToTransaction(row: TransactionRow): Transaction {
  return {
    id: uuidFromColumn(row.id),
    account_id__from: shortIdFromNullableColumn(row.account_id__from),
    account_id__to: shortIdFromNullableColumn(row.account_id__to),
    amount__from: moneyFromRow('amount__from', {
      amount_value__from: row.amount_value__from,
      amount_scale__from: row.amount_scale__from,
      amount_currency__from: row.amount_currency__from,
    }),
    amount__to: moneyFromRow('amount__to', {
      amount_value__to: row.amount_value__to,
      amount_scale__to: row.amount_scale__to,
      amount_currency__to: row.amount_currency__to,
    }),
    transaction_at: localMomentFromRow('transaction_at', {
      transaction_at_local: row.transaction_at_local,
      transaction_at_zone: row.transaction_at_zone,
    })!,
    transaction_at_source: row.transaction_at_source as TimeSource | null,
    date_override: localMomentFromRow('date_override', {
      date_override_local: row.date_override_local,
      date_override_zone: row.date_override_zone,
    }),
    tags: jsonArrayFromColumn<string>(row.tags).map(shortIdFromColumn),
    categories: categoryPartsFromColumn(
      row.categories,
      row.amount_currency__from,
      row.amount_currency__to,
    ),
    merchant_id: shortIdFromNullableColumn(row.merchant_id),
    location_lat: row.location_lat,
    location_lon: row.location_lon,
    location_id: shortIdFromNullableColumn(row.location_id),
    journey_id: shortIdFromNullableColumn(row.journey_id),
    description__user: row.description__user,
    description__auto: jsonObjectFromNullableColumn<unknown>(row.description__auto),
    is_refund: booleanFromNullableColumn(row.is_refund),
    created_at_utc: instantFromColumn(row.created_at_utc),
    updated_at_utc: instantFromColumn(row.updated_at_utc),
    deleted_at_utc: instantFromNullableColumn(row.deleted_at_utc),
  }
}

/** `stored` with the fields `patch` sets: an undefined field keeps its value, null clears it. */
function withPatch(stored: Transaction, patch: TransactionUpdateInput): Transaction {
  const set = Object.fromEntries(Object.entries(patch).filter(([, value]) => value !== undefined))
  return { ...stored, ...set } as Transaction
}

/**
 * How transaction lists are ordered (newest first):
 * - `transaction_at`: when the transaction happened.
 * - `effective`: the date override when one is set, else `transaction_at`.
 */
export type TransactionSortMode = 'transaction_at' | 'effective'

/**
 * ORDER BY clause per sort mode. `julianday()` turns the offset-bearing local
 * ISO strings into comparable instants (plain text order is wrong across UTC
 * offsets). The expressions must stay identical to the index expressions in
 * 002_domain_schema, or SQLite won't use the indexes. `id` (UUIDv7) breaks ties. A row with a
 * date only (`transaction_at_source` `date`) is saved at noon of its day, so it sorts at noon
 * among the day's rows, and such rows on one day and zone tie there, broken by `id`; one from a
 * CSV line booked at 00:00 UTC keeps that moment, before the day's other rows, as the bank's
 * balances have it.
 */
export const TRANSACTION_ORDER_BY: Record<TransactionSortMode, string> = {
  transaction_at: 'julianday(transaction_at_local) DESC, id DESC',
  effective: 'julianday(COALESCE(date_override_local, transaction_at_local)) DESC, id DESC',
}

/** Which order the Transactions list shows: the date override counts (`effective`), or only when it was paid. */
export type TransactionListOrder = 'effective' | 'transaction_at'

/** Rows carrying any of `ids` as a tag of `kind` (a category part, the merchant, location or journey, or a plain tag). */
export interface TagMatch {
  kind: TagKind
  ids: readonly ShortId[]
}

/**
 * What the Transactions list selects; every part given is AND'ed with the
 * others. An empty `accountIds`, or a kind given with no id, matches nothing.
 */
export interface TransactionListFilter {
  accountIds?: readonly ShortId[] // a leg (either side) on any of them; a transfer between two counts once
  // Per kind, the tags a row must carry one of (OR: every selected tag of the
  // kind with its sub-tags); the kinds given are AND'ed: (category A or B) and
  // (journey J). One entry per kind, so a kind is always one OR-group.
  tags?: Partial<Record<TagKind, readonly ShortId[]>>
  search?: { ids: readonly UUID[]; tags: readonly TagMatch[] } // OR over all of them
  fromDay?: string // only rows whose day <= fromDay ('YYYY-MM-DD')
  afterDay?: string // only rows whose day > afterDay
  // Only the rows a live import line carries the stamp of (`import_lines.updated_at_utc`, the stamp
  // the Import wrote its lines with, `CommitResult.stamp`): the ones it created, added to or completed.
  importedAt?: string
}

/** The position of a list row: the next page starts strictly after it. */
export interface TransactionListCursor {
  day: string
  jd: number
  id: UUID
}

export interface TransactionListRow {
  transaction: Transaction
  day: string // the date at the place, in the list's order
  cursor: TransactionListCursor
}

/**
 * One entry of an account's history: a side of a transaction as it moves the account (+ into,
 * - out of it, in the leg's own currency), or a balance correction (`correction`), whose amount
 * is the balance it sets, not an amount it adds.
 */
export interface AccountLeg {
  /** The transaction's id, or the correction's. */
  id: UUID
  /** 'YYYY-MM-DD': transaction_at's local date (the day the list groups by in transaction_at order), overrides ignored. */
  day: string
  /** The local moment (offset-bearing ISO 8601), for placing a correction among the legs. */
  at: string
  value: number
  scale: number
  currency: string
  /** A balance correction: the account holds `value` at `scale` from here on. */
  correction: boolean
}

/**
 * Day and moment expressions per list order. They must match the list indexes
 * in 004_transaction_list character for character, or SQLite won't use them.
 * `compareInListOrder` (src/transactions/listOrder.ts) mirrors them in memory: a change here changes it too (and its parity test).
 */
const LIST_DAY: Record<TransactionListOrder, string> = {
  effective: 'substr(COALESCE(date_override_local, transaction_at_local), 1, 10)',
  transaction_at: 'substr(transaction_at_local, 1, 10)',
}
const LIST_MOMENT: Record<TransactionListOrder, string> = {
  effective: 'julianday(COALESCE(date_override_local, transaction_at_local))',
  transaction_at: 'julianday(transaction_at_local)',
}

/** SQL for "the row carries one of the ids (one JSON parameter, pushed to `params`) as a tag of this kind". */
// `matchesListFilter` (src/transactions/filter.ts) mirrors this in memory: a change here changes it too (and its parity test).
function tagMatchSql(match: TagMatch, params: unknown[]): string {
  params.push(JSON.stringify(match.ids))
  const inIds = 'IN (SELECT value FROM json_each(?))'
  switch (match.kind) {
    case 'category':
      return arrayHas('categories', `${PART_CATEGORY_ID} ${inIds}`)
    case 'merchant':
      return `merchant_id ${inIds}`
    case 'location':
      return `location_id ${inIds}`
    case 'journey':
      return `journey_id ${inIds}`
    case 'tag':
      return arrayHas('tags', `element.value ${inIds}`)
  }
}

/** A create input with its parts as stored (`normalisedParts`: no parts is one part with no category). */
function normalisedInput(input: TransactionCreateInput): TransactionCreateInput {
  const categories = normalisedParts(input)
  return categories === input.categories ? input : { ...input, categories }
}

/** The rules a new row (a create or a revive) must meet; the omitted merchant and journey are none. */
function assertCreateRules(tx: SqlExecutor, input: TransactionCreateInput): Promise<void> {
  return assertTransactionRules(
    tx,
    { ...input, merchant_id: input.merchant_id ?? null, journey_id: input.journey_id ?? null },
    null,
  )
}

/**
 * Soft-deletes the transaction `id` at `now`, and with it the live budget moves of its spread
 * (`spread_of` = `id`, PILE-08.9) with the same stamp, so `restore` can tell them from a move
 * deleted by hand. The one path of every transaction delete.
 */
async function softDeleteRow(tx: SqlExecutor, id: UUID, now: string): Promise<void> {
  await tx.run('UPDATE transactions SET deleted_at_utc = ?, updated_at_utc = ? WHERE id = ?', [
    now,
    now,
    id,
  ])
  await tx.run(
    'UPDATE budget_moves SET deleted_at_utc = ?, updated_at_utc = ? WHERE spread_of = ? AND deleted_at_utc IS NULL',
    [now, now, id],
  )
}

/**
 * Brings back the moves of the purchase `id`'s spread that its delete took (`softDeleteRow`
 * stamped them with the purchase's `deletedAt`), stamped `now`; a move deleted by hand
 * earlier, at another stamp, stays deleted (PILE-08.9). For an Undo only: `restore`, and the
 * import's Undo of a delete it made.
 */
async function restoreSpreadIn(
  tx: SqlExecutor,
  id: UUID,
  deletedAt: string,
  now: string,
): Promise<void> {
  await tx.run(
    'UPDATE budget_moves SET deleted_at_utc = NULL, updated_at_utc = ? WHERE spread_of = ? AND deleted_at_utc = ?',
    [now, id, deletedAt],
  )
}

/** The accounts the stored row `id` has a leg on (none when there is no such row). */
async function accountsOfRow(tx: SqlExecutor, id: UUID): Promise<ShortId[]> {
  const rows = await tx.exec<{ a: string | null; b: string | null }>(
    'SELECT account_id__from AS a, account_id__to AS b FROM transactions WHERE id = ?',
    [id],
  )
  return rows.flatMap((r) =>
    [r.a, r.b].filter((v): v is string => v !== null).map(shortIdFromColumn),
  )
}

/** Inserts the transaction `id` as `given` says, parts normalised, rules checked; `now` stamps both timestamps. */
async function insertTransaction(
  tx: SqlExecutor,
  id: UUID,
  given: TransactionCreateInput,
  now: string,
): Promise<void> {
  const input = normalisedInput(given)
  await assertCreateRules(tx, input)
  await tx.run(
    `INSERT INTO transactions (${TRANSACTION_COLUMNS.join(', ')}, created_at_utc, updated_at_utc)
     VALUES (${[...TRANSACTION_COLUMNS, 'created_at_utc', 'updated_at_utc'].map(() => '?').join(', ')})`,
    [id, ...inputColumnValues(input), now, now],
  )
}

/** The columns an insert fills from a create input, `id` first. */
const TRANSACTION_COLUMNS = [
  'id',
  'account_id__from',
  'account_id__to',
  'amount_value__from',
  'amount_scale__from',
  'amount_currency__from',
  'amount_value__to',
  'amount_scale__to',
  'amount_currency__to',
  'transaction_at_local',
  'transaction_at_zone',
  'transaction_at_source',
  'date_override_local',
  'date_override_zone',
  'tags',
  'categories',
  'merchant_id',
  'location_lat',
  'location_lon',
  'location_id',
  'journey_id',
  'description__user',
  'description__auto',
  'is_refund',
] as const

/** Whether the row is an income (no from account, a to account): the only kind that keeps `is_refund`. */
function isIncomeRow(t: Pick<Transaction, 'account_id__from' | 'account_id__to'>): boolean {
  return t.account_id__from === null && t.account_id__to !== null
}

/** The values of `TRANSACTION_COLUMNS` after `id`, from a create input. */
function inputColumnValues(input: TransactionCreateInput): unknown[] {
  const from = moneyToColumns('amount__from', input.amount__from)
  const to = moneyToColumns('amount__to', input.amount__to)
  const at = localMomentToColumns('transaction_at', input.transaction_at)
  const override = localMomentToColumns('date_override', input.date_override)
  return [
    input.account_id__from,
    input.account_id__to,
    from.amount_value__from,
    from.amount_scale__from,
    from.amount_currency__from,
    to.amount_value__to,
    to.amount_scale__to,
    to.amount_currency__to,
    at.transaction_at_local,
    at.transaction_at_zone,
    input.transaction_at_source ?? null,
    override.date_override_local,
    override.date_override_zone,
    jsonArrayToColumn(input.tags),
    categoryPartsToColumn(input.categories),
    input.merchant_id ?? null,
    input.location_lat,
    input.location_lon,
    input.location_id,
    input.journey_id ?? null,
    optionalTextToColumn(input.description__user),
    jsonObjectToNullableColumn(input.description__auto ?? null),
    // Only an income carries the switch (migration 012).
    booleanToNullableColumn(isIncomeRow(input) ? (input.is_refund ?? null) : null),
  ]
}

/** The `SET` parts and parameters (no `updated_at_utc`) for the fields `patch` sets. */
function updateColumns(patch: TransactionUpdateInput): { sets: string[]; params: unknown[] } {
  const sets: string[] = []
  const params: unknown[] = []

  if (patch.account_id__from !== undefined) {
    sets.push('account_id__from = ?')
    params.push(patch.account_id__from)
  }

  if (patch.account_id__to !== undefined) {
    sets.push('account_id__to = ?')
    params.push(patch.account_id__to)
  }

  if (patch.amount__from !== undefined) {
    const moneyColumns = moneyToColumns('amount__from', patch.amount__from)
    sets.push('amount_value__from = ?')
    params.push(moneyColumns.amount_value__from)
    sets.push('amount_scale__from = ?')
    params.push(moneyColumns.amount_scale__from)
    sets.push('amount_currency__from = ?')
    params.push(moneyColumns.amount_currency__from)
  }

  if (patch.amount__to !== undefined) {
    const moneyColumns = moneyToColumns('amount__to', patch.amount__to)
    sets.push('amount_value__to = ?')
    params.push(moneyColumns.amount_value__to)
    sets.push('amount_scale__to = ?')
    params.push(moneyColumns.amount_scale__to)
    sets.push('amount_currency__to = ?')
    params.push(moneyColumns.amount_currency__to)
  }

  if (patch.transaction_at !== undefined) {
    const localMomentColumns = localMomentToColumns('transaction_at', patch.transaction_at)
    sets.push('transaction_at_local = ?')
    params.push(localMomentColumns.transaction_at_local)
    sets.push('transaction_at_zone = ?')
    params.push(localMomentColumns.transaction_at_zone)
  }

  if (patch.transaction_at_source !== undefined) {
    sets.push('transaction_at_source = ?')
    params.push(patch.transaction_at_source)
  }

  if (patch.date_override !== undefined) {
    const localMomentColumns = localMomentToColumns('date_override', patch.date_override)
    sets.push('date_override_local = ?')
    params.push(localMomentColumns.date_override_local)
    sets.push('date_override_zone = ?')
    params.push(localMomentColumns.date_override_zone)
  }

  if (patch.tags !== undefined) {
    sets.push('tags = ?')
    params.push(jsonArrayToColumn(patch.tags))
  }

  if (patch.categories !== undefined) {
    sets.push('categories = ?')
    params.push(categoryPartsToColumn(patch.categories))
  }

  if (patch.merchant_id !== undefined) {
    sets.push('merchant_id = ?')
    params.push(patch.merchant_id)
  }

  if (patch.location_lat !== undefined) {
    sets.push('location_lat = ?')
    params.push(patch.location_lat)
  }

  if (patch.location_lon !== undefined) {
    sets.push('location_lon = ?')
    params.push(patch.location_lon)
  }

  if (patch.location_id !== undefined) {
    sets.push('location_id = ?')
    params.push(patch.location_id)
  }

  if (patch.journey_id !== undefined) {
    sets.push('journey_id = ?')
    params.push(patch.journey_id)
  }

  if (patch.description__user !== undefined) {
    sets.push('description__user = ?')
    params.push(optionalTextToColumn(patch.description__user))
  }

  if (patch.description__auto !== undefined) {
    sets.push('description__auto = ?')
    params.push(jsonObjectToNullableColumn(patch.description__auto))
  }

  if (patch.is_refund !== undefined) {
    sets.push('is_refund = ?')
    params.push(booleanToNullableColumn(patch.is_refund))
  }

  return { sets, params }
}

/** Brings the deleted transaction `id` back with every field from `given` (parts normalised); `now` is its `updated_at_utc`. */
async function reviveTransaction(
  tx: SqlExecutor,
  id: UUID,
  given: TransactionCreateInput,
  now: string,
): Promise<void> {
  const input = normalisedInput(given)
  await assertCreateRules(tx, input)
  await tx.run(
    `UPDATE transactions SET ${TRANSACTION_COLUMNS.slice(1)
      .map((c) => `${c} = ?`)
      .join(', ')}, updated_at_utc = ?, deleted_at_utc = NULL WHERE id = ?`,
    [...inputColumnValues(input), now, id],
  )
}

/**
 * Applies `given` to the live or deleted transaction `id`, rules checked on the row as it will be;
 * `now` is its `updated_at_utc`. Parts the patch sets are normalised over the totals after it (no
 * parts: one part with no category, `normalisedParts`).
 */
async function updateTransaction(
  tx: SqlExecutor,
  id: UUID,
  given: TransactionUpdateInput,
  now: string,
): Promise<void> {
  const rows = await tx.exec<TransactionRow>('SELECT * FROM transactions WHERE id = ?', [id])
  if (rows.length === 0) throw new Error(`Transaction ${id} not found`)
  const stored = rowToTransaction(rows[0]!)
  const patch =
    given.categories === undefined
      ? given
      : { ...given, categories: normalisedParts(withPatch(stored, given)) }
  const { sets, params } = updateColumns(patch)
  const after = withPatch(stored, patch)
  await assertTransactionRules(tx, after, stored)
  // A row that is no income (an income turned into a transfer) keeps no refund switch.
  if (!isIncomeRow(after) && (patch.is_refund != null || stored.is_refund != null)) {
    // `updateColumns` pushes the switch last, with one parameter.
    if (sets[sets.length - 1] === 'is_refund = ?') {
      sets.pop()
      params.pop()
    }
    sets.push('is_refund = NULL')
  }
  if (sets.length === 0) return
  await tx.run(
    `UPDATE transactions SET ${[...sets, 'updated_at_utc = ?'].join(', ')} WHERE id = ?`,
    [...params, now, id],
  )
}

/** `convertIncomeToCorrection` was given a row that is not a live income (gone, deleted, an expense or a transfer): nothing changed. */
export class NotAnIncomeError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'NotAnIncomeError'
  }
}

export class TransactionsRepository {
  private counter: BudgetCounter | null = null

  constructor(private db: Database) {}

  /**
   * Sets what each write stores in `budget_counts` for its transaction (the
   * budgets store, once it has read the budgets); null stores nothing.
   */
  setBudgetCounter(counter: BudgetCounter | null): void {
    this.counter = counter
  }

  async create(
    input: TransactionCreateInput,
    newTags: readonly NewTagInput[] = [],
  ): Promise<Transaction> {
    const id = newId()
    const now = instantToColumn(new Date())
    await this.writeRefreshingCaches(id, now, async (tx) => {
      await insertNewTags(tx, newTags, now)
      await insertTransaction(tx, id, input, now)
    })
    return (await this.findById(id))!
  }

  /**
   * Runs `write` on transaction `id`, then refreshes what is cached from it,
   * in one database transaction, so no cache lags behind a committed write:
   * the balance of every account it touches before or after (a moved leg
   * changes both), updated from the row's legs alone (`updateBalancesFromLegs`), and, with a counter set, its `budget_counts` row stamped
   * `now`.
   */
  private async writeRefreshingCaches(
    id: UUID,
    now: string,
    write: (tx: SqlExecutor) => Promise<unknown>,
    // The write also changes a correction, which the row's legs do not tell: rebuild.
    rebuild = false,
  ): Promise<void> {
    await this.db.transaction(async (tx) => {
      const before = await legsOfTransaction(tx, id)
      await write(tx)
      const after = await legsOfTransaction(tx, id)
      if (rebuild) {
        for (const a of new Set([...before, ...after].map((l) => l.account_id))) {
          await recalculateBalances(tx, [a])
        }
        await this.writeCounts(tx, id, now)
        return
      }
      // Incremental: the row's legs taken off and added (MTKR-144); the full
      // rebuild stays for bulk writes, merges and the manual button.
      await updateBalancesFromLegs(tx, before, after)
      await this.writeCounts(tx, id, now)
    })
  }

  /**
   * The transaction's `budget_counts` row, as the counter places the row as
   * written (live or not): empty lists for a deleted one. A counter that
   * throws writes nothing and stops no save: the budgets store's next check
   * writes the row.
   */
  private async writeCounts(tx: SqlExecutor, id: UUID, now: string): Promise<void> {
    const counter = this.counter
    if (counter === null) return
    const rows = await tx.exec<TransactionRow>('SELECT * FROM transactions WHERE id = ?', [id])
    const row = rows[0]
    if (row === undefined) return
    let values: BudgetCountValues
    if (row.deleted_at_utc !== null) {
      values = EMPTY_COUNTS
    } else {
      try {
        values = counter(rowToTransaction(row))
      } catch (e) {
        console.warn('Saved, but could not work out which budgets count the transaction.', e)
        return
      }
    }
    await writeCountsIn(tx, id, values, now)
  }

  /**
   * Many writes in one database transaction (the import's): the new tags, each
   * write (rules checked), `alsoIn`, then the balance of every account any
   * write touched, before or after, rebuilt once, and each written id's
   * `budget_counts` row through the counter. Every write is stamped `stamp`.
   * Any throw, `alsoIn`'s too, rolls the whole batch back.
   */
  async writeBatch(
    writes: readonly BulkWrite[],
    newTags: readonly NewTagInput[],
    stamp: string,
    alsoIn?: (tx: SqlExecutor) => Promise<void>,
  ): Promise<void> {
    await this.writePlannedBatch(async () => ({ writes, newTags }), stamp, alsoIn)
  }

  /**
   * `writeBatch`, its writes and new tags worked out by `plan` in the batch's
   * database transaction, before any is made: the import re-reads there
   * whether a row it adds to is still live, so a row deleted since its review
   * is never patched (import design §14).
   */
  async writePlannedBatch(
    plan: (tx: SqlExecutor) => Promise<BatchPlan>,
    stamp: string,
    alsoIn?: (tx: SqlExecutor) => Promise<void>,
  ): Promise<void> {
    await this.db.transaction(async (tx) => {
      const { writes, newTags } = await plan(tx)
      const touched = new Set<ShortId>()
      await insertNewTags(tx, newTags, stamp)
      for (const write of writes) {
        for (const a of await accountsOfRow(tx, write.id)) touched.add(a)
        switch (write.op) {
          case 'create': {
            const stored = await tx.exec<{ deleted_at_utc: string | null }>(
              'SELECT deleted_at_utc FROM transactions WHERE id = ?',
              [write.id],
            )
            if (stored.length === 0) {
              await insertTransaction(tx, write.id, write.input, stamp)
            } else if (stored[0]!.deleted_at_utc === null) {
              throw new Error(`Transaction ${write.id} exists`)
            } else {
              await reviveTransaction(tx, write.id, write.input, stamp)
              if (write.withSpread === true) {
                await restoreSpreadIn(tx, write.id, stored[0]!.deleted_at_utc, stamp)
              }
            }
            break
          }
          case 'update':
            await updateTransaction(tx, write.id, write.patch, stamp)
            break
          case 'delete': {
            const stored = await tx.exec<{ deleted_at_utc: string | null }>(
              'SELECT deleted_at_utc FROM transactions WHERE id = ?',
              [write.id],
            )
            if (stored.length === 0) throw new Error(`Transaction ${write.id} not found`)
            // A tombstone is not stamped again: a newer stamp could beat another device's revival.
            if (stored[0]!.deleted_at_utc === null) await softDeleteRow(tx, write.id, stamp)
            break
          }
        }
        for (const a of await accountsOfRow(tx, write.id)) touched.add(a)
      }
      await alsoIn?.(tx)
      await recalculateBalances(tx, [...touched])
      for (const id of new Set(writes.map((w) => w.id))) await this.writeCounts(tx, id, stamp)
    })
  }

  /** The live rows with a leg on any of `accountIds`, on `fromDay` ('YYYY-MM-DD', the day at the place) or later. */
  async listForImport(accountIds: readonly ShortId[], fromDay: string): Promise<Transaction[]> {
    if (accountIds.length === 0) return []
    const ids = JSON.stringify(accountIds)
    const rows = await this.db.exec<TransactionRow>(
      `SELECT * FROM transactions
       WHERE deleted_at_utc IS NULL
         AND (account_id__from IN (SELECT value FROM json_each(?))
              OR account_id__to IN (SELECT value FROM json_each(?)))
         AND ${LIST_DAY.transaction_at} >= ?
       ORDER BY ${TRANSACTION_ORDER_BY.transaction_at}`,
      [ids, ids, fromDay],
    )
    return rows.map(rowToTransaction)
  }

  /** The live rows of any account whose moment lies in `from` to `to`, both included. */
  async rowsAround(from: Date, to: Date): Promise<Transaction[]> {
    const rows = await this.db.exec<TransactionRow>(
      `SELECT * FROM transactions
       WHERE deleted_at_utc IS NULL
         AND ${LIST_MOMENT.transaction_at} BETWEEN julianday(?) AND julianday(?)
       ORDER BY ${TRANSACTION_ORDER_BY.transaction_at}`,
      [instantToColumn(from), instantToColumn(to)],
    )
    return rows.map(rowToTransaction)
  }

  /**
   * The zones of the live transactions, most used first, up to `limit` (ties by name): the zone
   * picker's frequent zones (stories-build design §8.2). Balance corrections are left out. No
   * index serves it, so the picker reads it once, when its list first opens.
   */
  async zoneCounts(limit: number): Promise<{ zone: string; count: number }[]> {
    return this.db.exec<{ zone: string; count: number }>(
      `SELECT transaction_at_zone AS zone, COUNT(*) AS count FROM transactions
       WHERE deleted_at_utc IS NULL
       GROUP BY transaction_at_zone
       ORDER BY count DESC, zone
       LIMIT ?`,
      [limit],
    )
  }

  async findById(id: UUID): Promise<Transaction | null> {
    const rows = await this.db.exec<TransactionRow>(
      'SELECT * FROM transactions WHERE id = ? AND deleted_at_utc IS NULL',
      [id],
    )
    return rows.length === 0 ? null : rowToTransaction(rows[0]!)
  }

  async list(sortBy: TransactionSortMode = 'transaction_at'): Promise<Transaction[]> {
    const rows = await this.db.exec<TransactionRow>(
      `SELECT * FROM transactions WHERE deleted_at_utc IS NULL ORDER BY ${TRANSACTION_ORDER_BY[sortBy]}`,
    )
    return rows.map(rowToTransaction)
  }

  /**
   * One page of the Transactions list, newest first by (day, moment, id). A
   * page down: the rows after `before` in the list (older), from the newest
   * when there is none. A page up: the `limit` rows nearest above `after`
   * (newer), read upwards — from the oldest row when `after` is null — and
   * returned newest first like every page. `day` is the date at the place, so
   * rows group by it even when moments of different zones cross.
   */
  async listPage(q: {
    filter: TransactionListFilter
    order: TransactionListOrder
    before?: TransactionListCursor | null
    after?: TransactionListCursor | null
    limit: number
  }): Promise<TransactionListRow[]> {
    const day = LIST_DAY[q.order]
    const moment = LIST_MOMENT[q.order]
    // `matchesListFilter` (src/transactions/filter.ts) mirrors this filter in memory: a change here changes it too (and its parity test).
    const where = ['deleted_at_utc IS NULL']
    const params: unknown[] = []
    const { filter, before, after } = q
    const up = after !== undefined
    if (up && before !== undefined) throw new Error('listPage: a page goes up or down, not both')
    if (filter.accountIds !== undefined) {
      const accounts = JSON.stringify(filter.accountIds)
      where.push(
        `(account_id__from IN (SELECT value FROM json_each(?))
          OR account_id__to IN (SELECT value FROM json_each(?)))`,
      )
      params.push(accounts, accounts)
    }
    for (const [kind, ids] of Object.entries(filter.tags ?? {}) as [TagKind, ShortId[]][]) {
      where.push(tagMatchSql({ kind, ids }, params))
    }
    if (filter.search) {
      const any = ['id IN (SELECT value FROM json_each(?))']
      params.push(JSON.stringify(filter.search.ids))
      for (const match of filter.search.tags) any.push(tagMatchSql(match, params))
      where.push(`(${any.join(' OR ')})`)
    }
    if (filter.importedAt !== undefined) {
      where.push(
        `id IN (SELECT transaction_id FROM import_lines
                WHERE updated_at_utc = ? AND deleted_at_utc IS NULL AND transaction_id IS NOT NULL)`,
      )
      params.push(filter.importedAt)
    }
    if (filter.fromDay !== undefined) {
      where.push(`${day} <= ?`)
      params.push(filter.fromDay)
    }
    if (filter.afterDay !== undefined) {
      where.push(`${day} > ?`)
      params.push(filter.afterDay)
    }
    if (before) {
      // The row value filters; the day bound, which it implies, lets SQLite seek
      // in the list index instead of scanning from the newest row.
      where.push(`(${day}, ${moment}, id) < (?, ?, ?) AND ${day} <= ?`)
      params.push(before.day, before.jd, before.id, before.day)
    }
    if (after) {
      // The same seek, upwards.
      where.push(`(${day}, ${moment}, id) > (?, ?, ?) AND ${day} >= ?`)
      params.push(after.day, after.jd, after.id, after.day)
    }
    params.push(q.limit)
    // Upwards the index is read the other way: the same expressions, ascending.
    const direction = up ? 'ASC' : 'DESC'
    const rows = await this.db.exec<TransactionRow & { list_day: string; list_jd: number }>(
      `SELECT *, ${day} AS list_day, ${moment} AS list_jd FROM transactions
       WHERE ${where.join(' AND ')}
       ORDER BY ${day} ${direction}, ${moment} ${direction}, id ${direction}
       LIMIT ?`,
      params,
    )
    if (up) rows.reverse()
    return rows.map((row) => {
      const transaction = rowToTransaction(row)
      return {
        transaction,
        day: row.list_day,
        cursor: { day: row.list_day, jd: row.list_jd, id: transaction.id },
      }
    })
  }

  /**
   * Every live leg on `accountId`, each in its own currency (the caller filters
   * by currency), and its live balance corrections, oldest first: the list's
   * `transaction_at` order turned round (day at the place, moment, id). Day
   * first, like the list, so each running balance steps by its own row even
   * where a later moment sits on an earlier day (Berlin 23:00 on the 26th,
   * below Tbilisi 01:00 on the 27th). At the same day and moment the legs come
   * before a correction, as in `recalculateBalances`: the amount counted
   * includes everything at that moment.
   */
  async accountLegs(accountId: ShortId): Promise<AccountLeg[]> {
    return this.db
      .exec<{
        id: string
        value: number
        scale: number
        currency: string
        day: string
        at: string
        correction: number
      }>(
        `SELECT id, value, scale, currency, day, at, correction FROM (
         SELECT id, -amount_value__from AS value, amount_scale__from AS scale,
                amount_currency__from AS currency,
                substr(transaction_at_local, 1, 10) AS day, julianday(transaction_at_local) AS jd,
                transaction_at_local AS at, 0 AS correction
         FROM transactions WHERE deleted_at_utc IS NULL AND account_id__from = ?
         UNION ALL
         SELECT id, amount_value__to, amount_scale__to, amount_currency__to,
                substr(transaction_at_local, 1, 10), julianday(transaction_at_local),
                transaction_at_local, 0
         FROM transactions WHERE deleted_at_utc IS NULL AND account_id__to = ?
         UNION ALL
         SELECT id, balance_value, balance_scale, balance_currency,
                substr(corrected_at_local, 1, 10), julianday(corrected_at_local),
                corrected_at_local, 1
         FROM balance_corrections WHERE deleted_at_utc IS NULL AND account_id = ?
       ) ORDER BY day, jd, correction, id`,
        [accountId, accountId, accountId],
      )
      .then((rows) =>
        rows.map(({ id, value, scale, currency, day, at, correction }) => ({
          id: uuidFromColumn(id),
          day,
          at,
          value,
          scale,
          currency,
          correction: correction === 1,
        })),
      )
  }

  /**
   * Every live transaction with a text of its own, for text search: the user's
   * note and the bank's text of an imported row (`description__auto.text`),
   * joined by a newline.
   */
  async descriptions(): Promise<{ id: UUID; description: string }[]> {
    const rows = await this.db.exec<{ id: string; description: string }>(
      `SELECT id, CASE
                WHEN description__user IS NOT NULL AND bank IS NOT NULL THEN description__user || char(10) || bank
                ELSE COALESCE(description__user, bank)
              END AS description
       FROM (SELECT id, description__user, json_extract(description__auto, '$.text') AS bank
             FROM transactions WHERE deleted_at_utc IS NULL)
       WHERE description__user IS NOT NULL OR bank IS NOT NULL`,
    )
    return rows.map((row) => ({ id: uuidFromColumn(row.id), description: row.description }))
  }

  /** How many live transactions have a leg on `accountId`. */
  async countByAccountId(accountId: ShortId): Promise<number> {
    const rows = await this.db.exec<{ n: number }>(
      `SELECT COUNT(*) AS n FROM transactions
       WHERE deleted_at_utc IS NULL AND (account_id__from = ? OR account_id__to = ?)`,
      [accountId, accountId],
    )
    return rows[0]!.n
  }

  async listByAccountId(
    accountId: ShortId,
    sortBy: TransactionSortMode = 'transaction_at',
  ): Promise<Transaction[]> {
    const rows = await this.db.exec<TransactionRow>(
      `SELECT * FROM transactions
       WHERE deleted_at_utc IS NULL
         AND (account_id__from = ? OR account_id__to = ?)
       ORDER BY ${TRANSACTION_ORDER_BY[sortBy]}`,
      [accountId, accountId],
    )
    return rows.map(rowToTransaction)
  }

  /**
   * Changes the given fields. The rules are checked on the row as it will be,
   * so a patch that changes an amount sends the category parts along (the
   * parts must keep adding up to it). `newTags` are created in the same
   * write (none when the patch is empty).
   */
  async update(
    id: UUID,
    patch: TransactionUpdateInput,
    newTags: readonly NewTagInput[] = [],
  ): Promise<void> {
    if (updateColumns(patch).sets.length === 0) return

    const now = instantToColumn(new Date())
    await this.writeRefreshingCaches(id, now, async (tx) => {
      await insertNewTags(tx, newTags, now)
      await updateTransaction(tx, id, patch, now)
    })
  }

  /**
   * The names of the budgets the purchase `id` has a live spread in (PILE-08.9), by name: the
   * dialog's note about an amount change. Empty for a purchase that was never spread.
   */
  async spreadBudgetNames(id: UUID): Promise<string[]> {
    return (await this.spreadBudgetsOf(id)).map((b) => b.name)
  }

  /** The budgets the purchase `id` has a live spread in, by id and name, by name (PILE-08.9, PILE-08.11). */
  async spreadBudgetsOf(id: UUID): Promise<{ id: ShortId; name: string }[]> {
    const rows = await this.db.exec<{ id: string; name: string }>(
      `SELECT DISTINCT b.id AS id, b.name AS name
       FROM budget_moves m JOIN budgets b ON b.id = m.budget_id__to
       WHERE m.spread_of = ? AND m.deleted_at_utc IS NULL AND b.deleted_at_utc IS NULL
       ORDER BY b.name, b.id`,
      [id],
    )
    return rows.map((r) => ({ id: r.id as ShortId, name: r.name }))
  }

  async softDelete(id: UUID): Promise<void> {
    const now = instantToColumn(new Date())
    await this.writeRefreshingCaches(id, now, (tx) => softDeleteRow(tx, id, now))
  }

  /**
   * Turns the live income `id` into a balance correction at its moment, for the
   * import's opening money (docs/plans/2026-11-29-balance-corrections-design.md
   * §8), in one database transaction: the income is soft-deleted (its
   * `budget_counts` row emptied, as on any delete) and a correction of its
   * account takes its place, holding `balance`, else the income's own amount
   * on the account, with the income's note. Its own amount, not the balance
   * after it: history imported from before the income would otherwise count
   * into the opening money. Refused for anything but a live income, and for an
   * amount in another currency than the account's; nothing changes then.
   */
  async convertIncomeToCorrection(id: UUID, balance?: MoneyAmount): Promise<BalanceCorrection> {
    const correctionId = newId()
    const now = instantToColumn(new Date())
    await this.writeRefreshingCaches(
      id,
      now,
      async (tx) => {
        const rows = await tx.exec<TransactionRow>(
          'SELECT * FROM transactions WHERE id = ? AND deleted_at_utc IS NULL',
          [id],
        )
        if (rows.length === 0) throw new NotAnIncomeError(`Transaction ${id} not found`)
        const income = rowToTransaction(rows[0]!)
        const accountId = income.account_id__to
        if (income.account_id__from !== null || accountId === null) {
          throw new NotAnIncomeError('Only an income can become a balance correction')
        }
        await softDeleteRow(tx, id, now)
        await insertCorrection(
          tx,
          correctionId,
          {
            account_id: accountId,
            balance: balance ?? income.amount__to,
            corrected_at: income.transaction_at,
            note: income.description__user,
          },
          now,
        )
      },
      true,
    )
    return (await new BalanceCorrectionsRepository(this.db).findById(correctionId))!
  }

  /**
   * Brings a soft-deleted transaction back (Undo). A live row is left as it
   * is, unstamped. Its references are its stored ones, so the rules are not
   * checked again.
   */
  async restore(id: UUID): Promise<void> {
    const now = instantToColumn(new Date())
    await this.writeRefreshingCaches(id, now, async (tx) => {
      const rows = await tx.exec<{ deleted_at_utc: string | null }>(
        'SELECT deleted_at_utc FROM transactions WHERE id = ?',
        [id],
      )
      if (rows.length === 0) throw new Error(`Transaction ${id} not found`)
      const deletedAt = rows[0]!.deleted_at_utc
      if (deletedAt === null) return
      await tx.run(
        'UPDATE transactions SET deleted_at_utc = NULL, updated_at_utc = ? WHERE id = ?',
        [now, id],
      )
      await restoreSpreadIn(tx, id, deletedAt, now)
    })
  }
}
