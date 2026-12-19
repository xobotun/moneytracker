import type { TransactionCreateInput } from '../db/repositories/TransactionsRepository'
import type { ShortId } from '../db/shortId'
import type { CategoryPart } from '../db/types'
import { feeSlotOf } from './keptEdit'
import type { FeePart, KeptEdit } from './types'

// The bulk edit of the import review (MTKR-350, STAGE-02.7 to 02.12): one edit for every selected
// line it can be made on. Each field is "Unchanged" unless given. A line takes the edit whole or
// is left as it is, with the reason counted: never half an edit, never a forced one.

/** What the bulk edit sets; a field left out is "Unchanged". Amounts and times are never offered. */
export interface BulkFields {
  category?: ShortId
  merchant?: ShortId
  /** The account of the "from" side, where that side is not the statement's own account. */
  from?: ShortId
  /** The account of the "to" side, where that side is not the statement's own account. */
  to?: ShortId
}

/** Why a line is left as it is. */
export type BulkSkip =
  | 'not_own' // not a new transaction of its own (a pair, an add to a row, a completion, seen before, combined, waiting on a choice)
  | 'category' // no main category to change: a transfer, or a line that is all fee
  | 'merchant' // a transfer has no merchant
  | 'account' // no other account on that side to change, or one of another currency

export const BULK_SKIP_WORDS: Readonly<Record<BulkSkip, string>> = {
  not_own: 'not a new transaction of its own (a pair, an add to your row, a completion, seen before, combined, or waiting for a choice)',
  category: 'no category to change (a transfer, or all fee)',
  merchant: 'a transfer has no merchant',
  account: 'no other account on that side to change, or one in another currency',
}

export function hasBulkFields(fields: BulkFields): boolean {
  return Object.values(fields).some((v) => v !== undefined)
}

/** The parts of `input` that wait on a first-time question, taken out as `KeptEdit.waiting` (the dialog's `waits`). */
export function withWaitingParts(input: TransactionCreateInput): {
  input: TransactionCreateInput
  waiting: FeePart[]
} {
  const waiting: FeePart[] = []
  const categories: CategoryPart[] = []
  for (const c of input.categories) {
    const slot = c.category_id === null ? null : feeSlotOf(c.category_id)
    if (slot === null) categories.push(c)
    else waiting.push({ slot, from: c.amount__from, to: c.amount__to })
  }
  return { input: { ...input, categories }, waiting }
}

export interface BulkContext {
  /** The line's own statement account. */
  own: ShortId | null
  /** The fee's and the tax's categories: never a main category. */
  skip: ReadonlySet<string>
  /** An account's currency; null when unknown. */
  currencyOf: (id: ShortId) => string | null
}

/**
 * `input` (the draft the line would write, stand-in fee parts included) with `fields` applied, or
 * the reason the line cannot take them. The category goes to the main part only (the largest one
 * that is not a fee part), a split's other parts stay.
 */
export function applyBulk(
  input: TransactionCreateInput,
  fields: BulkFields,
  ctx: BulkContext,
): { input: TransactionCreateInput } | { skip: BulkSkip } {
  const transfer = input.account_id__from !== null && input.account_id__to !== null
  let next = input
  if (fields.category !== undefined) {
    const size = (c: CategoryPart) => Math.abs(c.amount__from.value / 10 ** c.amount__from.scale)
    let main = -1
    input.categories.forEach((c, i) => {
      if (c.category_id !== null && (feeSlotOf(c.category_id) !== null || ctx.skip.has(c.category_id)))
        return
      if (main < 0 || size(c) > size(input.categories[main]!)) main = i
    })
    if (transfer || main < 0) return { skip: 'category' }
    next = {
      ...next,
      categories: next.categories.map((c, i) =>
        i === main ? { ...c, category_id: fields.category! } : c,
      ),
    }
  }
  if (fields.merchant !== undefined) {
    if (transfer) return { skip: 'merchant' }
    next = { ...next, merchant_id: fields.merchant }
  }
  for (const side of ['from', 'to'] as const) {
    const id = fields[side]
    if (id === undefined) continue
    const key = side === 'from' ? 'account_id__from' : 'account_id__to'
    const other = side === 'from' ? input.account_id__to : input.account_id__from
    const now = input[key]
    const amount = side === 'from' ? input.amount__from : input.amount__to
    // Only the far side of a transfer between two accounts: the statement's own account is where
    // the line is found and keyed, never changed here.
    if (!transfer || now === null || now === ctx.own || id === other) return { skip: 'account' }
    if (ctx.currencyOf(id) !== amount.currency) return { skip: 'account' }
    next = { ...next, [key]: id }
  }
  return { input: next }
}

/**
 * The kept edit for the line: `base` (an edit kept before) or a fresh one, with `input` and its
 * waiting parts. `follows` is left for the store (`withFollows`), as for a dialog's edit.
 */
export function editWith(
  base: KeptEdit | undefined,
  input: TransactionCreateInput,
  feeSlots: KeptEdit['fee_slots'],
): KeptEdit {
  const { input: plain, waiting } = withWaitingParts(input)
  const { follows: _follows, waiting: _waiting, ...rest } = base ?? { input, newTags: [] }
  return {
    ...rest,
    input: plain,
    newTags: base?.newTags ?? [],
    ...(waiting.length > 0 ? { waiting } : {}),
    ...(feeSlots === undefined ? {} : { fee_slots: [...feeSlots] }),
  }
}

/** The words after an Apply: how many lines changed, and how many were left as they were, with why. */
export function bulkWords(result: {
  changed: number
  skipped: Record<BulkSkip, number>
}): string {
  const lines = (n: number) => `${n} ${n === 1 ? 'line' : 'lines'}`
  const left = (Object.keys(BULK_SKIP_WORDS) as BulkSkip[]).filter((k) => result.skipped[k] > 0)
  const total = left.reduce((n, k) => n + result.skipped[k], 0)
  const head = result.changed === 0 ? 'Nothing changed.' : `Changed ${lines(result.changed)}.`
  if (total === 0) return head
  const why = left.map((k) => `${BULK_SKIP_WORDS[k]}: ${result.skipped[k]}`).join('; ')
  return `${head} ${lines(total)} left as ${total === 1 ? 'it was' : 'they were'}: ${why}.`
}
