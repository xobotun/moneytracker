import type { SqlExecutor } from '../Database'
import type { CategoryPart, TagKind, Transaction } from '../types'
import type { ShortId } from '../shortId'
import { sumMoney, type MoneyAmount } from '../MoneyAmount'
import { shortIdFromColumn } from '../columnMappers'
import type { Side } from '@/money/split'
import {
  CurrencyMismatchError,
  DeletedTagError,
  DuplicateReferenceError,
  NoCategoryError,
  PartsSumError,
  TagKindMismatchError,
  TagNotFoundError,
} from '../errors'

/** What the rules look at: a transaction's amounts and its tag references. */
export type TransactionRuleFields = Pick<
  Transaction,
  | 'account_id__from'
  | 'account_id__to'
  | 'amount__from'
  | 'amount__to'
  | 'categories'
  | 'merchant_id'
  | 'location_id'
  | 'journey_id'
  | 'tags'
>

const SIDES: readonly Side[] = ['from', 'to']

function amountOn(x: { amount__from: MoneyAmount; amount__to: MoneyAmount }, side: Side) {
  return side === 'from' ? x.amount__from : x.amount__to
}

/** Whether two amounts are the same number, whatever their scales (2.01 = 2.010000). */
export function sameNumber(a: MoneyAmount, b: MoneyAmount): boolean {
  if (a.scale === b.scale) return a.value === b.value
  const scale = Math.max(a.scale, b.scale)
  const units = (m: MoneyAmount) => BigInt(m.value) * 10n ** BigInt(scale - m.scale)
  return units(a) === units(b)
}

/** The amount with every stored decimal, for messages: `2.010000 EUR`. */
function exactText(m: MoneyAmount): string {
  const digits = Math.abs(m.value)
    .toString()
    .padStart(m.scale + 1, '0')
  const whole = digits.slice(0, digits.length - m.scale)
  const decimals = m.scale > 0 ? `.${digits.slice(digits.length - m.scale)}` : ''
  return `${m.value < 0 ? '-' : ''}${whole}${decimals} ${m.currency}`
}

/** Whether the row is a transfer: an account on both sides (the one kind that may have no category). */
function isTransfer(t: Pick<Transaction, 'account_id__from' | 'account_id__to'>): boolean {
  return t.account_id__from !== null && t.account_id__to !== null
}

/**
 * The parts as they are stored (category-optional design §2, MTKR-291): an empty list becomes one
 * part with no category covering both totals, so "no category" has one shape, whatever wrote it.
 * Any other list is returned as it is. The repository applies it on every write, before the rules.
 */
export function normalisedParts(
  t: Pick<Transaction, 'amount__from' | 'amount__to' | 'categories'>,
): CategoryPart[] {
  if (t.categories.length > 0) return t.categories
  return [{ category_id: null, amount__from: t.amount__from, amount__to: t.amount__to }]
}

/**
 * The rules on the category parts (decisions §2.2, §2.4; category-optional design §2): at least
 * one part; a part with no category only on a transfer, and one at most; in the transaction's
 * currencies, each side's parts adding up exactly to that side's amount. (Each category once is
 * checked with the references, to name the category.)
 */
function assertParts(t: TransactionRuleFields): void {
  if (t.categories.length === 0) {
    throw new NoCategoryError('A transaction needs at least one part')
  }
  const none = t.categories.filter((part) => part.category_id === null).length
  if (none > 0 && !isTransfer(t)) {
    throw new NoCategoryError('An expense or an income needs a category')
  }
  if (none > 1) {
    throw new DuplicateReferenceError(
      'Category: no category is there twice; a category takes one part',
    )
  }
  for (const side of SIDES) {
    const total = amountOn(t, side)
    const amounts = t.categories.map((part) => amountOn(part, side))
    const stranger = amounts.find((a) => a.currency !== total.currency)
    if (stranger) {
      throw new CurrencyMismatchError(
        `Category parts on the ${side} side must be in ${total.currency}, like the transaction, not in ${stranger.currency}`,
      )
    }
    const sum = sumMoney(amounts, total.currency)
    if (!sameNumber(sum, total)) {
      throw new PartsSumError(
        `Category parts on the ${side} side add up to ${exactText(sum)}, not to the transaction's ${exactText(total)}`,
      )
    }
  }
}

/** One tag a row refers to, and whether the stored row already has it there. */
export interface TagReference {
  id: ShortId
  kind: TagKind
  role: string
  stored: boolean
}

/** The reference of a single-tag field (none when `id` is null); `storedId` is the stored row's value. */
export function singleReference(
  id: ShortId | null,
  kind: TagKind,
  role: string,
  storedId: ShortId | null,
): TagReference[] {
  return id === null ? [] : [{ id, kind, role, stored: storedId === id }]
}

/** The references of a list of plain tags; `storedIds` is the stored row's list (null on create). */
export function plainTagReferences(
  ids: readonly ShortId[],
  storedIds: readonly ShortId[] | null,
): TagReference[] {
  return ids.map((id) => ({
    id,
    kind: 'tag' as const,
    role: 'Tag',
    stored: storedIds?.includes(id) ?? false,
  }))
}

/** The categories of the parts that have one. */
function categoryIdsOf(t: Pick<Transaction, 'categories'>): ShortId[] {
  return t.categories.flatMap((part) => (part.category_id === null ? [] : [part.category_id]))
}

function referencesOf(
  t: TransactionRuleFields,
  stored: TransactionRuleFields | null,
): TagReference[] {
  // A deleted category stays on the row that holds it, unless a transfer becomes an expense or an
  // income: a transfer may keep one its delete left there, an expense or an income may not take it
  // (category-optional design §2, §7). An expense that held it before stays held: Undo of a delete
  // (`restore`) revives a row without the rules, after its category may have been deleted.
  const held =
    stored !== null && (isTransfer(t) || !isTransfer(stored)) ? categoryIdsOf(stored) : []
  return [
    ...categoryIdsOf(t).map((id) => ({
      id,
      kind: 'category' as const,
      role: 'Category',
      stored: held.includes(id),
    })),
    ...singleReference(t.merchant_id, 'merchant', 'Merchant', stored?.merchant_id ?? null),
    ...singleReference(t.location_id, 'location', 'Location', stored?.location_id ?? null),
    ...singleReference(t.journey_id, 'journey', 'Journey', stored?.journey_id ?? null),
    ...plainTagReferences(t.tags, stored?.tags ?? null),
  ]
}

/**
 * Every referenced tag must exist and be of its field's kind, and be live
 * unless the stored row already refers to it there: a deleted tag stays on
 * its rows (restoring it brings it back), but nothing new can use it.
 * Returns the names of the referenced tags by id, for messages.
 */
export async function assertTagReferences(
  ex: SqlExecutor,
  refs: readonly TagReference[],
): Promise<Map<ShortId, string>> {
  if (refs.length === 0) return new Map()
  const rows = await ex.exec<{
    id: string
    kind: string
    name: string
    deleted_at_utc: string | null
  }>(
    'SELECT id, kind, name, deleted_at_utc FROM tags WHERE id IN (SELECT value FROM json_each(?))',
    [JSON.stringify(refs.map((ref) => ref.id))],
  )
  const tags = new Map(rows.map((row) => [row.id, row]))
  for (const ref of refs) {
    const tag = tags.get(ref.id)
    if (!tag) throw new TagNotFoundError(`${ref.role}: tag ${ref.id} not found`)
    if (tag.kind !== ref.kind) {
      throw new TagKindMismatchError(
        `${ref.role}: expected a ${ref.kind}, but "${tag.name}" is a ${tag.kind}`,
      )
    }
    if (tag.deleted_at_utc !== null && !ref.stored) {
      throw new DeletedTagError(`${ref.role}: "${tag.name}" is deleted`)
    }
  }
  return new Map(rows.map((row) => [shortIdFromColumn(row.id), row.name]))
}

/** Throws a DuplicateReferenceError when `ids` lists a tag twice (`names` from `assertTagReferences`). */
export function assertListedOnce(
  ids: readonly ShortId[],
  names: ReadonlyMap<ShortId, string>,
  role: string,
  why: string,
): void {
  const seen = new Set<ShortId>()
  for (const id of ids) {
    if (seen.has(id)) {
      throw new DuplicateReferenceError(`${role}: "${names.get(id) ?? id}" is there twice; ${why}`)
    }
    seen.add(id)
  }
}

/**
 * The references must pass `assertTagReferences`; a category takes one part
 * only, and a plain tag is listed once.
 */
async function assertReferences(
  ex: SqlExecutor,
  t: TransactionRuleFields,
  stored: TransactionRuleFields | null,
): Promise<void> {
  const names = await assertTagReferences(ex, referencesOf(t, stored))
  assertListedOnce(
    categoryIdsOf(t),
    names,
    'Category',
    'a category takes one part',
  )
  assertListedOnce(t.tags, names, 'Tag', 'a tag is on a transaction once')
}

/**
 * Checks a transaction as it will be written (`t`), against the row stored
 * before the write (`stored`; null on create). Run it inside the write's
 * database transaction, so the tags it reads cannot change before the write.
 */
export async function assertTransactionRules(
  ex: SqlExecutor,
  t: TransactionRuleFields,
  stored: TransactionRuleFields | null,
): Promise<void> {
  assertParts(t)
  await assertReferences(ex, t, stored)
}
