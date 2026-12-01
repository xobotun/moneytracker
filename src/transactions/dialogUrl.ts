// The transaction dialog's place in the Transactions page's URL (design §4): `?new=expense`
// (or `income`, `transfer`) for a new transaction, `?edit=<id>` for a saved one.
import type { LocationQuery } from 'vue-router'
import { validate } from 'uuid'
import { asUuid } from '@/db/uuid'
import type { TransactionKind } from '@/transactions/rowModel'
import type { DialogTarget } from '@/views/useTransactionDialog'

/** A dialog the URL can name: a new transaction or a saved one (a line of the import's review never is). */
export type UrlDialogTarget = Exclude<DialogTarget, { mode: 'import' }>

/** The query parameters the dialog owns; the list's own parameters are left alone. */
export const DIALOG_PARAMS = ['new', 'edit'] as const

const KINDS: readonly TransactionKind[] = ['expense', 'income', 'transfer']

function first(value: LocationQuery[string] | undefined): string {
  const one = Array.isArray(value) ? value[0] : value
  return one ?? ''
}

/**
 * The dialog the URL asks for, or null for none. A saved transaction wins over a new one; `new=`
 * with anything but a kind is an expense; `edit=` that is not a UUID asks for nothing.
 */
export function dialogTargetFromQuery(query: LocationQuery): UrlDialogTarget | null {
  if ('edit' in query) {
    const id = first(query.edit)
    return validate(id) ? { mode: 'edit', id: asUuid(id) } : null
  }
  if ('new' in query) {
    const kind = first(query.new)
    return { mode: 'new', kind: KINDS.find((k) => k === kind) ?? 'expense' }
  }
  return null
}

/** The URL's parameters for `target`; the inverse of `dialogTargetFromQuery`. */
export function dialogQuery(target: UrlDialogTarget): Record<string, string> {
  return target.mode === 'new' ? { new: target.kind } : { edit: target.id }
}
