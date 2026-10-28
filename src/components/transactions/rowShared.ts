import { computed, type ComputedRef } from 'vue'
import type { ShortId } from '@/db/shortId'
import type { Account } from '@/db/types'
import { useAccountsStore } from '@/stores/accounts'
import { useTagsStore } from '@/stores/tags'
import type { RowContext, TransactionKind } from '@/transactions/rowModel'

// What the rows of the Transactions list share.

/** What a row looks tags and accounts up in: the loaded stores. */
export function useRowContext(viewAccountId: () => ShortId | null): ComputedRef<RowContext> {
  const tags = useTagsStore()
  const accounts = useAccountsStore()
  const accountsById = computed(
    () => new Map<ShortId, Account>(accounts.accounts.map((a) => [a.id, a])),
  )
  return computed(() => ({
    tagsById: tags.byId,
    accountsById: accountsById.value,
    viewAccountId: viewAccountId(),
  }))
}

/** The colour of a row's amounts (design §4): an expense in normal text, an income green, a transfer grey. */
export const KIND_COLOUR: Record<TransactionKind, string | undefined> = {
  expense: undefined,
  income: 'text-green-600 dark:text-green-400',
  transfer: 'text-gray-500 dark:text-gray-400',
}

/** Secondary text: the time, line 2, the "+2" of a split, a missing rate. */
export const MUTED = 'text-gray-500 dark:text-gray-400'
