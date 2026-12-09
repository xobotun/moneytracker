import type { ShortId } from '../db/shortId'
import type { UUID } from '../db/uuid'
import type { PartShape } from './parts'
import type { BalanceModel, PartKey, StagedFile } from './types'

export interface BalanceGroup {
  model: BalanceModel
  file_id: UUID
  product: string
  account_ids: ShortId[]
}

/**
 * The balances to compare for each file (design §11.2), as each format declared
 * them per product: `per_line` is one group per account, `shared_by_pockets` one
 * group per product and currency summing the accounts its parts were answered
 * with, `per_pocket` one group per pocket and currency, `none` no group. A part
 * left out or decided line by line has no account and joins no group. `parts`
 * are each file's parts (`partsOf`), read through their own fields. Nothing
 * here knows a bank.
 */
export function balanceGroups(
  files: readonly StagedFile[],
  models: Record<UUID, Record<string, BalanceModel>>,
  answers: (file: UUID, part: PartKey) => ShortId | null,
  parts: Record<UUID, readonly PartShape[]>,
): BalanceGroup[] {
  const groups: BalanceGroup[] = []
  for (const file of files) {
    const fileModels = models[file.id] ?? {}
    // Insertion order of the first part of each group is kept.
    const buckets = new Map<
      string,
      { product: string; model: BalanceModel; accounts: Set<ShortId> }
    >()
    for (const part of parts[file.id] ?? []) {
      const account = answers(file.id, part.key)
      const model = fileModels[part.product]
      if (account === null || !model || model === 'none') continue
      const bucket =
        model === 'shared_by_pockets'
          ? [part.product, part.currency]
          : model === 'per_line'
            ? [part.product, account]
            : [part.product, part.currency, part.pocket ?? '']
      const id = JSON.stringify(bucket)
      const entry = buckets.get(id) ?? { product: part.product, model, accounts: new Set() }
      entry.accounts.add(account)
      buckets.set(id, entry)
    }
    for (const { product, model, accounts } of buckets.values()) {
      groups.push({ model, file_id: file.id, product, account_ids: [...accounts] })
    }
  }
  return groups
}
