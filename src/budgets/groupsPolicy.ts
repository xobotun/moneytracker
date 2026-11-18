import type { ShortId } from '@/db/shortId'
import type { CountingPolicy, Placement, PolicyCandidate } from './policy'
import type { Arrangement, GroupBelow, GroupInside } from './types'
import type { VersionInput } from './repository'
import { versionAt } from './versions'

// The groups counting policy (design §5), the only reader of groups.

interface Level {
  group_id: ShortId
  inside: GroupInside
  below: GroupBelow
  budget_ids: readonly ShortId[]
}

const UNGROUPED_ID = 'ungrouped' as ShortId

function levelsOf(
  arrangement: Arrangement | null,
  candidates: readonly PolicyCandidate[],
): Level[] {
  const levels: Level[] = (arrangement?.groups ?? []).map((g) => ({
    group_id: g.group_id,
    inside: g.inside,
    below: g.below,
    budget_ids: g.budget_ids,
  }))
  levels.push({
    group_id: UNGROUPED_ID,
    inside: 'shared',
    below: { kind: 'shared' },
    budget_ids: arrangement?.ungrouped ?? [],
  })
  // A budget in no list counts as the last of the ungrouped ones, in the given order.
  const listed = new Set(levels.flatMap((l) => l.budget_ids))
  const unlisted = candidates.map((c) => c.budget_id).filter((id) => !listed.has(id))
  levels[levels.length - 1]!.budget_ids = [...levels[levels.length - 1]!.budget_ids, ...unlisted]
  return levels
}

function keepsOut(below: GroupBelow, groupId: ShortId): boolean {
  return (
    below.kind === 'keep_out_all' ||
    (below.kind === 'keep_out' && below.group_ids.includes(groupId))
  )
}

export function groupsPolicy(arrangements: readonly VersionInput<Arrangement>[]): CountingPolicy {
  return {
    place(day, candidates) {
      const levels = levelsOf(versionAt(arrangements, day)?.value ?? null, candidates)
      const byId = new Map(candidates.map((c) => [c.budget_id, c]))
      const placements: Placement[] = []
      const seen = new Set<ShortId>()
      // Groups above that counted the part: who counted it first, and what they keep out.
      const counters: { level: Level; first: ShortId }[] = []

      for (const level of levels) {
        let first: ShortId | null = null // the first budget here that counted the part
        const keeper = counters.find((c) => keepsOut(c.level.below, level.group_id))
        for (const id of level.budget_ids) {
          const cand = byId.get(id)
          if (cand === undefined || seen.has(id) || (!cand.matches && cand.forced === null))
            continue
          seen.add(id)
          if (cand.forced === 'out') {
            placements.push({ budget_id: id, counted: false, reason: { kind: 'forced_out' } })
          } else if (cand.forced === 'in') {
            placements.push({ budget_id: id, counted: true, reason: { kind: 'forced_in' } })
            first ??= id
          } else if (keeper !== undefined) {
            placements.push({
              budget_id: id,
              counted: false,
              reason: {
                kind: 'kept_out',
                group_id: keeper.level.group_id,
                by_budget_id: keeper.first,
              },
            })
          } else if (level.inside === 'once' && first !== null) {
            placements.push({
              budget_id: id,
              counted: false,
              reason: { kind: 'once', by_budget_id: first },
            })
          } else {
            placements.push({ budget_id: id, counted: true, reason: { kind: 'rule' } })
            first ??= id
          }
        }
        if (first !== null) counters.push({ level, first })
      }
      return placements
    },
  }
}

/**
 * The arrangement with the budget in group `groupId` (null: below the
 * groups), out of every other list: appended to that group's budgets, or
 * kept in its place when it is there already. A group the arrangement does
 * not have puts it below the groups.
 */
export function placeInGroup(
  a: Arrangement,
  budgetId: ShortId,
  groupId: ShortId | null,
): Arrangement {
  const target = a.groups.some((g) => g.group_id === groupId) ? groupId : null
  const into = (ids: readonly ShortId[], here: boolean): ShortId[] => {
    if (!here) return ids.filter((id) => id !== budgetId)
    return ids.includes(budgetId) ? [...ids] : [...ids, budgetId]
  }
  return {
    groups: a.groups.map((g) => ({ ...g, budget_ids: into(g.budget_ids, g.group_id === target) })),
    ungrouped: into(a.ungrouped, target === null),
  }
}
