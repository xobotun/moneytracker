import { type MoneyAmount, moneyAmount } from './MoneyAmount'
import { type LocalMoment, localMoment } from './LocalMoment'
import { type UUID, asUuid } from './uuid'
import { type ShortId, asShortId } from './shortId'
import type { BudgetCountValues, CategoryPart, NotCountedWhy } from './types'
import { iconFromJson, iconToJson, type Icon } from '../icons/types'
import type { HistoryEntry } from '../budgets/history'

// ---------- MoneyAmount ↔ three columns ----------

export function moneyToColumns(prefix: string, m: MoneyAmount): Record<string, number | string> {
  const { base, suffix } = splitDiscriminator(prefix)
  return {
    [`${base}_value${suffix}`]: m.value,
    [`${base}_scale${suffix}`]: m.scale,
    [`${base}_currency${suffix}`]: m.currency,
  }
}

export function moneyFromRow(prefix: string, row: Record<string, unknown>): MoneyAmount {
  const { base, suffix } = splitDiscriminator(prefix)
  return moneyAmount(
    row[`${base}_value${suffix}`] as number,
    row[`${base}_scale${suffix}`] as number,
    row[`${base}_currency${suffix}`] as string,
  )
}

// ---------- LocalMoment ↔ two columns (nullable as a pair) ----------

export function localMomentToColumns(
  prefix: string,
  lm: LocalMoment | null,
): Record<string, string | null> {
  return {
    [`${prefix}_local`]: lm?.local ?? null,
    [`${prefix}_zone`]: lm?.zone ?? null,
  }
}

export function localMomentFromRow(
  prefix: string,
  row: Record<string, unknown>,
): LocalMoment | null {
  const local = row[`${prefix}_local`] as string | null
  const zone = row[`${prefix}_zone`] as string | null
  if (local === null && zone === null) return null
  if (local === null || zone === null) {
    throw new Error(
      `Inconsistent LocalMoment in column ${prefix}_local/${prefix}_zone — one is null, the other is not`,
    )
  }
  return localMoment(local, zone)
}

// ---------- JSON array column ----------

export function jsonArrayToColumn<T>(arr: T[]): string {
  return JSON.stringify(arr)
}

export function jsonArrayFromColumn<T>(text: string): T[] {
  const parsed = JSON.parse(text) as unknown
  if (!Array.isArray(parsed)) throw new Error('Expected JSON array')
  return parsed as T[]
}

// ---------- JSON object column ----------

export function jsonObjectToColumn<V>(obj: Record<string, V>): string {
  return JSON.stringify(obj)
}

export function jsonObjectFromColumn<V>(text: string): Record<string, V> {
  const parsed = JSON.parse(text) as unknown
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('Expected JSON object')
  }
  return parsed as Record<string, V>
}

export function jsonObjectToNullableColumn<V>(obj: Record<string, V> | null): string | null {
  return obj === null ? null : jsonObjectToColumn(obj)
}

/**
 * `obj` as JSON with the keys of every object in it sorted, so the same value
 * is always the same text, whatever order its keys were set in. For JSON that
 * two devices must write identically (an image's `source`).
 */
export function jsonObjectToCanonicalNullableColumn<V>(
  obj: Record<string, V> | null,
): string | null {
  if (obj === null) return null
  return JSON.stringify(obj, (_key, value: unknown) =>
    value !== null && typeof value === 'object' && !Array.isArray(value)
      ? Object.fromEntries(Object.entries(value).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)))
      : value,
  )
}

export function jsonObjectFromNullableColumn<V>(text: string | null): Record<string, V> | null {
  return text === null ? null : jsonObjectFromColumn<V>(text)
}

// ---------- CategoryPart[] ↔ JSON array column ----------
//
// A transaction's category parts live in its `categories` column. Each part
// keeps its two amounts as value + scale; the currencies are the
// transaction's own and are not repeated. The key order is fixed, so the same
// parts are always the same text (the database hash and the CSV compare it).
// A part with no category (a transfer's, MTKR-291) writes the key as
// `"category_id":null`, never leaves it out: one meaning, one text.

type CategoryPartJson = {
  category_id: string | null
  amount_value__from: number
  amount_scale__from: number
  amount_value__to: number
  amount_scale__to: number
}

export function categoryPartsToColumn(parts: CategoryPart[]): string {
  return jsonArrayToColumn(
    parts.map(
      (p): CategoryPartJson => ({
        category_id: p.category_id,
        amount_value__from: p.amount__from.value,
        amount_scale__from: p.amount__from.scale,
        amount_value__to: p.amount__to.value,
        amount_scale__to: p.amount__to.scale,
      }),
    ),
  )
}

/** Reads the parts back, in the transaction's currencies `currencyFrom` / `currencyTo`. */
export function categoryPartsFromColumn(
  text: string,
  currencyFrom: string,
  currencyTo: string,
): CategoryPart[] {
  return jsonArrayFromColumn<CategoryPartJson>(text).map((p) => ({
    category_id: p.category_id === null ? null : asShortId(p.category_id),
    amount__from: moneyAmount(p.amount_value__from, p.amount_scale__from, currencyFrom),
    amount__to: moneyAmount(p.amount_value__to, p.amount_scale__to, currencyTo),
  }))
}

// ---------- HistoryEntry[] ↔ JSON array column ----------
//
// The cumulative `history` of a budget, a named period or a group (data
// design §2; the codec is src/budgets/history.ts). Reading checks only the
// shape, a list of {from: text, set: object}; the codec checks the days and
// the fields.

export function historyToColumn(entries: readonly HistoryEntry[]): string {
  return JSON.stringify(entries)
}

/** The entries of a `history` column; `what` names its row in the error (a budget's name). */
export function historyFromColumn(text: string, what: string): HistoryEntry[] {
  let parsed: unknown
  try {
    parsed = JSON.parse(text)
  } catch {
    parsed = null
  }
  const isObject = (v: unknown): v is Record<string, unknown> =>
    typeof v === 'object' && v !== null && !Array.isArray(v)
  if (
    !Array.isArray(parsed) ||
    !parsed.every((e) => isObject(e) && typeof e.from === 'string' && isObject(e.set))
  ) {
    throw new Error(`${what}: its history is not a list of entries`)
  }
  return parsed as HistoryEntry[]
}

// ---------- BudgetCountValues ↔ two JSON array columns ----------
//
// `budget_counts.counted` (budget ids) and `not_counted` ({budget_id, why}),
// written with one key order so every device writes the same text.

export function countValuesToColumns(v: BudgetCountValues): {
  counted: string
  not_counted: string
} {
  return {
    counted: jsonArrayToColumn(v.counted),
    not_counted: jsonArrayToColumn(v.not_counted.map(({ budget_id, why }) => ({ budget_id, why }))),
  }
}

export function countValuesFromRow(row: {
  counted: string
  not_counted: string
}): BudgetCountValues {
  return {
    counted: jsonArrayFromColumn<string>(row.counted).map(asShortId),
    not_counted: jsonArrayFromColumn<{ budget_id: string; why: NotCountedWhy }>(
      row.not_counted,
    ).map(({ budget_id, why }) => ({ budget_id: asShortId(budget_id), why })),
  }
}

// ---------- Icon ↔ JSON object column ----------
//
// Tags, accounts and account groups store their icon as a JSON object
// (src/icons/types.ts). Known kinds are written with a fixed key order, so
// the same icon is always the same text; an icon of a kind or shape this
// build does not know is written back exactly as it was read.

export function iconToColumn(icon: Icon): string {
  return iconToJson(icon)
}

export function iconFromColumn(text: string): Icon {
  return iconFromJson(text)
}

export function iconToNullableColumn(icon: Icon | null): string | null {
  return icon === null ? null : iconToJson(icon)
}

export function iconFromNullableColumn(text: string | null): Icon | null {
  return text === null ? null : iconFromJson(text)
}

// ---------- boolean ↔ INTEGER 0/1 column ----------
//
// SQLite has no boolean type (`BOOLEAN` silently resolves to NUMERIC), so flags
// are `INTEGER NOT NULL ... CHECK (col IN (0, 1))`.

export function booleanToColumn(b: boolean): number {
  return b ? 1 : 0
}

export function booleanFromColumn(n: number): boolean {
  return n === 1
}

/** A flag where NULL means "inherited" (`tags.is_income`), not false. */
export function booleanToNullableColumn(b: boolean | null): number | null {
  return b === null ? null : booleanToColumn(b)
}

export function booleanFromNullableColumn(n: number | null): boolean | null {
  return n === null ? null : booleanFromColumn(n)
}

// ---------- Date (Instant) ↔ ISO 8601 UTC TEXT column ----------
//
// SQLite stores `_utc` timestamps as ISO 8601 TEXT (e.g. '2026-03-15T14:30:00.000Z').
// Domain entities expose them as `Date` (the JS equivalent of java.time.Instant).
// Use these helpers at the repository boundary.

export function instantToColumn(d: Date): string {
  return d.toISOString()
}

export function instantToNullableColumn(d: Date | null): string | null {
  return d === null ? null : d.toISOString()
}

export function instantFromColumn(text: string): Date {
  return new Date(text)
}

export function instantFromNullableColumn(text: string | null): Date | null {
  return text === null ? null : new Date(text)
}

// ---------- optional free text → nullable TEXT column ----------
//
// An empty optional text field means "no value" and is stored as NULL. The
// GitHub sync stores rows as CSV, where an empty cell cannot tell '' from
// NULL; a stored '' would come back as NULL on every other device, and the
// content hashes would never agree.

export function optionalTextToColumn(text: string | null | undefined): string | null {
  return text === '' || text === undefined ? null : text
}

// ---------- UUID ↔ TEXT column ----------
//
// SQLite stores UUIDv7 ids as plain TEXT. Domain entities expose them as the
// branded `UUID` type so that raw strings cannot be mistakenly passed where a
// UUID is expected. The runtime representation is unchanged.

export function uuidFromColumn(text: string): UUID {
  return asUuid(text)
}

export function uuidFromNullableColumn(text: string | null): UUID | null {
  return text === null ? null : asUuid(text)
}

// ---------- ShortId ↔ TEXT column ----------
//
// Short random ids (tags) are plain TEXT too; the branded `ShortId` keeps them
// apart from UUIDs and raw strings at compile time.

export function shortIdFromColumn(text: string): ShortId {
  return asShortId(text)
}

export function shortIdFromNullableColumn(text: string | null): ShortId | null {
  return text === null ? null : asShortId(text)
}

// ---------- helpers ----------

/**
 * Split a prefix into a base and an optional `__discriminator` suffix.
 *
 * Examples:
 *   'balance'         → { base: 'balance',  suffix: '' }
 *   'amount__from'    → { base: 'amount',   suffix: '__from' }
 */
function splitDiscriminator(prefix: string): { base: string; suffix: string } {
  const idx = prefix.indexOf('__')
  if (idx === -1) return { base: prefix, suffix: '' }
  return { base: prefix.slice(0, idx), suffix: prefix.slice(idx) }
}
