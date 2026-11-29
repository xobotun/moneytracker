import type { ShortId } from '../db/shortId'
import type { UUID } from '../db/uuid'
import type { BalanceModel, PartKey, StagedFile } from './types'

export interface BalanceGroup {
  model: BalanceModel
  file_id: UUID
  product: string
  account_ids: ShortId[]
}

/** The product and pocket a part key names (`source|product|currency|pocket`). */
function splitKey(key: PartKey): { product: string; pocket: string } {
  const [, product = '', , ...pocket] = key.split('|')
  return { product, pocket: pocket.join('|') }
}

/**
 * The balances to compare for each file (design §11.2), as each format declared
 * them per product: `per_line` is one group per account, `shared_by_pockets` one
 * group summing the accounts the product's parts were answered with,
 * `per_pocket` one group per pocket, `none` no group. A part left out or decided
 * line by line has no account and joins no group. Nothing here knows a bank.
 */
export function balanceGroups(
  files: readonly StagedFile[],
  models: Record<UUID, Record<string, BalanceModel>>,
  answers: (file: UUID, part: PartKey) => ShortId | null,
): BalanceGroup[] {
  const groups: BalanceGroup[] = []
  for (const file of files) {
    const fileModels = models[file.id] ?? {}
    const byProduct = new Map<string, { key: PartKey; pocket: string; account: ShortId }[]>()
    for (const key of Object.keys(file.answers)) {
      const account = answers(file.id, key)
      if (account === null) continue
      const { product, pocket } = splitKey(key)
      const list = byProduct.get(product) ?? []
      list.push({ key, pocket, account })
      byProduct.set(product, list)
    }
    for (const [product, parts] of byProduct) {
      const model = fileModels[product]
      if (!model || model === 'none') continue
      const push = (account_ids: ShortId[]) =>
        groups.push({ model, file_id: file.id, product, account_ids })
      if (model === 'shared_by_pockets') {
        push([...new Set(parts.map((p) => p.account))])
      } else if (model === 'per_line') {
        for (const account of new Set(parts.map((p) => p.account))) push([account])
      } else {
        const seen = new Set<string>()
        for (const p of parts) {
          if (seen.has(p.pocket)) continue
          seen.add(p.pocket)
          push([...new Set(parts.filter((q) => q.pocket === p.pocket).map((q) => q.account))])
        }
      }
    }
  }
  return groups
}
