import type { ShortId } from '@/db/shortId'
import type { Tag } from '@/db/types'

// Income categories (budgets design §4.2): income booked under an income
// category is earnings (a salary), under any other a refund. A category's own
// `is_income` wins; null inherits the nearest ancestor's, and a top-level null
// is not income (like `colour` / `icon`, src/tags/look.ts).

/** What a category under `parentId` inherits, and from which tag (null = the default, not income). */
export function inheritedIncome(
  parentId: ShortId | null,
  byId: ReadonlyMap<ShortId, Tag>,
): { value: boolean; from: Tag | null } {
  // Sync can leave a parent loop until it is repaired; never walk one twice.
  const seen = new Set<ShortId>()
  for (let id = parentId; id !== null && !seen.has(id); ) {
    seen.add(id)
    const tag = byId.get(id)
    if (!tag || tag.kind !== 'category') break
    if (tag.is_income !== null) return { value: tag.is_income, from: tag }
    id = tag.parent_id
  }
  return { value: false, from: null }
}

/** Whether the category `id` is an income category: its own flag, else its nearest ancestor's. Unknown, non-category or looped: false. */
export function isIncomeCategory(id: ShortId, byId: ReadonlyMap<ShortId, Tag>): boolean {
  const tag = byId.get(id)
  if (!tag || tag.kind !== 'category') return false
  return tag.is_income ?? inheritedIncome(tag.parent_id, byId).value
}
