import type { ShortId } from '@/db/shortId'
import type { PlacementReason } from './types'

// The counting policy (design §5): which budgets count a part of a
// transaction. Everything else (periods, limits, piles, the cache, pages)
// takes only its answer, so another policy can replace the groups one.

/** A budget active on the day, as the policy sees it. */
export interface PolicyCandidate {
  budget_id: ShortId
  matches: boolean // its rule matches the part
  forced: 'in' | 'out' | null // counted in / left out on the budget's page (§4.7)
}

/** One per candidate that matches or is forced, in policy order. */
export interface Placement {
  budget_id: ShortId
  counted: boolean
  reason: PlacementReason
}

export interface CountingPolicy {
  place(day: string, candidates: readonly PolicyCandidate[]): Placement[]
}
