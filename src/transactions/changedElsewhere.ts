// An open edit and a sync that changed or deleted its row meanwhile (MTKR-171; TXN-12.8 to
// TXN-12.10). For now the last edit wins (Pavel, 2026-12-13): the dialog says the row changed on
// another device, and a Save of what was changed in the dialog writes the whole dialog over it.
import type { TransactionUpdateInput } from '@/db/repositories/TransactionsRepository'
import type { Transaction } from '@/db/types'

/** What happened to the row an edit opened on since it opened: null = nothing seen. */
export type Elsewhere = 'changed' | 'deleted' | null

/** Why Save and Delete refuse a row deleted elsewhere (TXN-12.10). */
export const DELETED_ELSEWHERE = 'This transaction was deleted on another device after you opened it.'

/**
 * `now`, the row as the database holds it now (null: deleted, or gone), against `opened`, the row
 * the edit opened on: changed when another edit stamped it since. A row only a sync's repair
 * touched (it keeps the row's stamps) is no change elsewhere.
 */
export function elsewhereOf(opened: Transaction, now: Transaction | null): Elsewhere {
  if (now === null) return 'deleted'
  return now.updated_at_utc.getTime() === opened.updated_at_utc.getTime() ? null : 'changed'
}

/**
 * Every field of the row but its id and stamps (a new column must be named here): true for those
 * the dialog shows, which the overwrite writes; false for those it has no field for, the position
 * and the auto note (TXN-12.4), which keep what the row holds now (an import on another device
 * may have added the bank's text to it).
 */
const FIELDS: Record<keyof TransactionUpdateInput, boolean> = {
  account_id__from: true,
  account_id__to: true,
  amount__from: true,
  amount__to: true,
  transaction_at: true,
  transaction_at_source: true,
  date_override: true,
  tags: true,
  categories: true,
  merchant_id: true,
  location_lat: false,
  location_lon: false,
  location_id: true,
  journey_id: true,
  description__user: true,
  description__auto: false,
  is_refund: true,
}

const asText = (value: unknown) => JSON.stringify(value ?? null)

/**
 * The patch that turns `now` into the row the dialog shows: `opened` with `edits` (the dialog's
 * patch against `opened`) on it, every field the dialog shows where that differs from `now`, those
 * not touched in the dialog too (TXN-12.9). Values are compared as their JSON text; a field that
 * reads alike is left out.
 */
export function overwritePatch(
  opened: Transaction,
  edits: TransactionUpdateInput,
  now: Transaction,
): TransactionUpdateInput {
  const patch: Record<string, unknown> = {}
  for (const field of Object.keys(FIELDS) as (keyof TransactionUpdateInput)[]) {
    if (!FIELDS[field]) continue
    const shown = edits[field] !== undefined ? edits[field] : opened[field]
    if (asText(shown) !== asText(now[field])) patch[field] = shown ?? null
  }
  return patch as TransactionUpdateInput
}
