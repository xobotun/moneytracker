import type { ShortId } from '@/db/shortId'
import type { BudgetCountValues, NotCountedWhy } from '@/db/types'
import type { Placement } from './policy'
import type { PlacementReason } from './types'

// What a transaction counted in, for `budget_counts` (data design §5): the
// budgets that counted a part of it, and those whose rule matched (or that
// had it forced in or out) but counted no part, each with why. Every device
// computes the same values from the same placements: both lists are sorted
// by budget id.

/** Why a placement counts nothing; null for one that counts (by its rule, or counted in). */
export function whyOf(reason: PlacementReason): NotCountedWhy | null {
  switch (reason.kind) {
    case 'forced_out':
      return 'left_out'
    case 'kept_out':
      return 'kept_out'
    case 'once':
      return 'once'
    case 'rule':
    case 'forced_in':
    case 'no_category': // listed on the page only, never stored (MTKR-291 call 1)
      return null
  }
}

const byId = (a: ShortId, b: ShortId) => (a < b ? -1 : a > b ? 1 : 0)

/** One transaction's placements over all its parts, in part order: counted = every budget counting a part; not_counted = the others, with the first part's reason; both by budget id. */
export function countValuesOf(placements: Iterable<Placement>): BudgetCountValues {
  const counted = new Set<ShortId>()
  const why = new Map<ShortId, NotCountedWhy>()
  for (const { budget_id, counted: counts, reason } of placements) {
    if (counts) {
      counted.add(budget_id)
      continue
    }
    const because = whyOf(reason)
    if (because !== null && !why.has(budget_id)) why.set(budget_id, because)
  }
  return {
    counted: [...counted].sort(byId),
    not_counted: [...why.keys()]
      .filter((id) => !counted.has(id))
      .sort(byId)
      .map((budget_id) => ({ budget_id, why: why.get(budget_id)! })),
  }
}
