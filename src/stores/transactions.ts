import { ref } from 'vue'
import type { ShortId } from '@/db/shortId'
import { defineStore } from 'pinia'
import { getBalanceCorrectionsRepository, getTransactionsRepository } from '@/db/init'
import type {
  BalanceCorrectionInput,
  BalanceCorrectionPatch,
} from '@/db/repositories/BalanceCorrectionsRepository'
import type {
  NewTagInput,
  TransactionCreateInput,
  TransactionUpdateInput,
} from '@/db/repositories/TransactionsRepository'
import type { MoneyAmount } from '@/db/MoneyAmount'
import type { BalanceCorrection, Transaction } from '@/db/types'
import type { UUID } from '@/db/uuid'
import { useAccountsStore } from './accounts'
import { useTagsStore } from './tags'

/**
 * Writing one transaction, for the transaction dialog, or one balance
 * correction, for the correction dialog. The rows themselves
 * are read by the Transactions list (`useTransactionList`), page by page, so
 * this store holds none: it tells the list that something changed by bumping
 * `revision`.
 *
 * Write-through, like all financial data: each write goes to the repository
 * first (new tags in the same database transaction, the balances rebuilt in
 * it), then the accounts are re-read for their balances, the tags too when
 * the write made new ones, and then `revision` goes up. A failed write
 * rethrows and changes nothing; once the write landed, the call resolves.
 */
export const useTransactionsStore = defineStore('transactions', () => {
  /** Bumped after every write that landed: the list re-reads what it shows. */
  const revision = ref(0)
  /**
   * Bumped only by `markChanged`, after a sync merged rows (in this tab or another): an open edit
   * reads its row again to tell whether the sync changed or deleted it (TXN-12.8, TXN-12.10).
   * Never by this store's own writes, so the dialog's own Save is no change elsewhere.
   */
  const mergeRevision = ref(0)

  const accounts = useAccountsStore()
  const tags = useTagsStore()

  /**
   * Which transactions the writes since the last `takeChanged` named; `null` = unknown (a sync
   * merge, the import's bulk write: any row may have changed). Lets a reader that holds the
   * rows (the budgets store) read just those again (MTKR-188).
   */
  let changedIds: Set<UUID> | null = new Set()

  /** The ids of the transactions written since the last call, or `null` when any may have changed; starts the next collection. */
  function takeChanged(): UUID[] | null {
    const taken = changedIds === null ? null : [...changedIds]
    changedIds = new Set()
    return taken
  }

  /** Tells the list that rows changed without a write of this store (a sync merged some in): it re-reads. */
  function markChanged(): void {
    changedIds = null
    mergeRevision.value++
    revision.value++
  }

  /** The live transaction `id`; null when there is none (deleted, or never there). */
  function find(id: UUID): Promise<Transaction | null> {
    return getTransactionsRepository().findById(id)
  }

  /** The names of the budgets the purchase `id` is spread in (none for most): the dialog's note on an amount change. */
  function spreadBudgetNames(id: UUID): Promise<string[]> {
    return getTransactionsRepository().spreadBudgetNames(id)
  }

  /** The budgets the purchase `id` is spread in, by id and name: the dialog's note on a change that makes the spread stale. */
  function spreadBudgetsOf(id: UUID): Promise<{ id: ShortId; name: string }[]> {
    return getTransactionsRepository().spreadBudgetsOf(id)
  }

  /**
   * Re-reads what a landed write changed, then tells the list. A re-read that
   * fails is logged, not thrown: the row is written, and a caller told
   * otherwise would write it again.
   */
  async function written(madeTags: boolean, ...ids: UUID[]): Promise<void> {
    for (const id of ids) changedIds?.add(id)
    try {
      await Promise.all([accounts.load(), madeTags ? tags.load() : undefined])
    } catch (e) {
      console.warn('The transaction is saved, but the balances or tags could not be read again.', e)
    }
    revision.value++
  }

  /** Re-reads what a bulk write (the import's) changed and tells the list; `madeTags` when it made new tags. */
  function wroteMany(madeTags: boolean): Promise<void> {
    changedIds = null
    return written(madeTags)
  }

  async function create(
    input: TransactionCreateInput,
    newTags: readonly NewTagInput[] = [],
  ): Promise<Transaction> {
    const transaction = await getTransactionsRepository().create(input, newTags)
    await written(newTags.length > 0, transaction.id)
    return transaction
  }

  async function update(
    id: UUID,
    patch: TransactionUpdateInput,
    newTags: readonly NewTagInput[] = [],
  ): Promise<void> {
    await getTransactionsRepository().update(id, patch, newTags)
    await written(newTags.length > 0, id)
  }

  /** Soft-deletes the transaction; `restore` brings it back (Undo). */
  async function remove(id: UUID): Promise<void> {
    await getTransactionsRepository().softDelete(id)
    await written(false, id)
  }

  async function restore(id: UUID): Promise<void> {
    await getTransactionsRepository().restore(id)
    await written(false, id)
  }

  /**
   * Turns the live income `id` into a balance correction at its moment (the import's opening
   * money): the repository soft-deletes it, adds the correction and rebuilds the balances in one
   * database transaction; then what `written` does. `balance` is the amount the account holds
   * then, else the income's own amount. A refusal (not a live income) rethrows, nothing changed.
   */
  async function convertIncomeToCorrection(
    id: UUID,
    balance?: MoneyAmount,
  ): Promise<BalanceCorrection> {
    const correction = await getTransactionsRepository().convertIncomeToCorrection(id, balance)
    await written(false, id)
    return correction
  }

  // --- Balance corrections: written the same way, read by the same list ---

  /** The live correction `id`; null when there is none. */
  function findCorrection(id: UUID): Promise<BalanceCorrection | null> {
    return getBalanceCorrectionsRepository().findById(id)
  }

  async function createCorrection(input: BalanceCorrectionInput): Promise<BalanceCorrection> {
    const correction = await getBalanceCorrectionsRepository().create(input)
    await written(false)
    return correction
  }

  async function updateCorrection(id: UUID, patch: BalanceCorrectionPatch): Promise<void> {
    await getBalanceCorrectionsRepository().update(id, patch)
    await written(false)
  }

  /** Soft-deletes the correction; `restoreCorrection` brings it back (Undo). */
  async function removeCorrection(id: UUID): Promise<void> {
    await getBalanceCorrectionsRepository().softDelete(id)
    await written(false)
  }

  async function restoreCorrection(id: UUID): Promise<void> {
    await getBalanceCorrectionsRepository().restore(id)
    await written(false)
  }

  return {
    revision,
    mergeRevision,
    markChanged,
    takeChanged,
    wroteMany,
    find,
    spreadBudgetNames,
    spreadBudgetsOf,
    create,
    update,
    remove,
    restore,
    convertIncomeToCorrection,
    findCorrection,
    createCorrection,
    updateCorrection,
    removeCorrection,
    restoreCorrection,
  }
})
