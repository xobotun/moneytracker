import type { ShortId } from '@/db/shortId'
import type { Tag } from '@/db/types'
import type { SetIcon } from '@/icons/types'
import { primeIcon } from '@/icons/sets'
import { ruleTagIds } from '@/aggregation/rule'
import type { RuleNode } from '@/aggregation/types'
import type { Budget } from '@/budgets/types'
import { effectiveLook, presetColourOf, type TagLook } from '@/tags/look'

/** A budget's icon when its rule names no tag, and what any budget icon falls back to. */
export const BUDGET_ICON: SetIcon = primeIcon('chart-pie')

/** A budget's look, with the tag each part comes from while it is derived (null: the budget's own, or the default). */
export interface BudgetLook extends TagLook {
  colourFrom: Tag | null
  iconFrom: Tag | null
}

/**
 * The colour and icon a budget shows (design §10.3): its own where set,
 * otherwise those of the first tag its rule names (as that tag shows them,
 * inherited from its parents or not). A rule naming no known tag gives
 * BUDGET_ICON and a preset colour picked by the budget's id, the same on
 * every device. `rule` is the budget's rule as shown (null: none).
 */
export function budgetLook(
  budget: Pick<Budget, 'id' | 'colour' | 'icon'>,
  rule: RuleNode | null,
  byId: ReadonlyMap<ShortId, Tag>,
): BudgetLook {
  const first =
    rule === null
      ? undefined
      : ruleTagIds(rule)
          .map((id) => byId.get(id))
          .find((t) => t !== undefined)
  const tagLook = first === undefined ? null : effectiveLook(first, byId)
  const fromTag = first ?? null
  return {
    colour: budget.colour ?? tagLook?.colour ?? presetColourOf(budget.id),
    icon: budget.icon ?? tagLook?.icon ?? BUDGET_ICON,
    fallback: budget.icon === null && tagLook !== null ? tagLook.fallback : BUDGET_ICON,
    colourFrom: budget.colour === null ? fromTag : null,
    iconFrom: budget.icon === null ? fromTag : null,
  }
}
