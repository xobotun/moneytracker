import type { ShortId } from '@/db/shortId'
import type { ArrangedGroup, Arrangement, GroupBelow, GroupInside } from './types'

// The Budgets page's reorder mode gathers its changes as edits, then applies
// them to every arrangement version the chosen scope reaches (§5, §7), each
// version as it is: a version may lack a group, or list budgets in another
// order. An index is a place in the list as it is once the moved item has
// left it, and clamps to the list's ends.

export type ArrangementEdit =
  | { kind: 'add_group'; group_id: ShortId; index: number; inside: GroupInside; below: GroupBelow }
  | { kind: 'move_group'; group_id: ShortId; index: number }
  | { kind: 'set_switches'; group_id: ShortId; inside: GroupInside; below: GroupBelow }
  | { kind: 'end_group'; group_id: ShortId } // its budgets go to the top of `ungrouped`, in order; it leaves every keep_out list
  | { kind: 'move_budget'; budget_id: ShortId; group_id: ShortId | null; index: number } // null = ungrouped

function copyBelow(below: GroupBelow): GroupBelow {
  return below.kind === 'keep_out' ? { kind: 'keep_out', group_ids: [...below.group_ids] } : below
}

/** A copy sharing nothing with `a`: the store's versions must never change before a write lands. */
function copyOf(a: Arrangement): Arrangement {
  return {
    groups: a.groups.map((g) => ({
      group_id: g.group_id,
      inside: g.inside,
      below: copyBelow(g.below),
      budget_ids: [...g.budget_ids],
    })),
    ungrouped: [...a.ungrouped],
  }
}

function clamp(index: number, length: number): number {
  return Math.max(0, Math.min(Number.isNaN(index) ? length : Math.trunc(index), length))
}

function insertAt<T>(list: T[], index: number, item: T): void {
  list.splice(clamp(index, list.length), 0, item)
}

/** Applies one edit to `a` in place (a copy of the caller's). */
function apply(a: Arrangement, edit: ArrangementEdit): void {
  const at = a.groups.findIndex((g) => g.group_id === edit.group_id)
  const found: ArrangedGroup | undefined = a.groups[at]
  switch (edit.kind) {
    case 'add_group': {
      if (found !== undefined) return
      insertAt(a.groups, edit.index, {
        group_id: edit.group_id,
        inside: edit.inside,
        below: copyBelow(edit.below),
        budget_ids: [],
      })
      return
    }
    case 'move_group': {
      if (found === undefined) return
      a.groups.splice(at, 1)
      insertAt(a.groups, edit.index, found)
      return
    }
    case 'set_switches': {
      if (found === undefined) return
      found.inside = edit.inside
      found.below = copyBelow(edit.below)
      return
    }
    case 'end_group': {
      if (found === undefined) return
      a.groups.splice(at, 1)
      const moved = new Set(found.budget_ids)
      a.ungrouped = [...found.budget_ids, ...a.ungrouped.filter((id) => !moved.has(id))]
      for (const g of a.groups) {
        if (g.below.kind !== 'keep_out') continue
        const ids = g.below.group_ids.filter((id) => id !== edit.group_id)
        // Kept out of nothing is shared with every group below.
        g.below = ids.length > 0 ? { kind: 'keep_out', group_ids: ids } : { kind: 'shared' }
      }
      return
    }
    case 'move_budget': {
      const target = edit.group_id === null ? a.ungrouped : found?.budget_ids
      if (target === undefined) return
      const without = (ids: ShortId[]) => ids.filter((id) => id !== edit.budget_id)
      for (const g of a.groups) g.budget_ids = without(g.budget_ids)
      a.ungrouped = without(a.ungrouped)
      const list = edit.group_id === null ? a.ungrouped : found!.budget_ids
      insertAt(list, edit.index, edit.budget_id)
      return
    }
  }
}

/**
 * `edits` with the group `from` named `to` everywhere, keep-out lists
 * included: a group added under a stand-in id until it was created.
 */
export function renameGroup(
  edits: readonly ArrangementEdit[],
  from: ShortId,
  to: ShortId,
): ArrangementEdit[] {
  const id = (g: ShortId) => (g === from ? to : g)
  const below = (b: GroupBelow): GroupBelow =>
    b.kind === 'keep_out' ? { kind: 'keep_out', group_ids: b.group_ids.map(id) } : b
  return edits.map((e) => {
    switch (e.kind) {
      case 'add_group':
      case 'set_switches':
        return { ...e, group_id: id(e.group_id), below: below(e.below) }
      case 'move_group':
      case 'end_group':
        return { ...e, group_id: id(e.group_id) }
      case 'move_budget':
        return { ...e, group_id: e.group_id === null ? null : id(e.group_id) }
    }
  })
}

/**
 * `a` with `edits` applied in order, as a new arrangement (`a` is left as it
 * was). An edit naming a group `a` lacks is skipped (a budget moved into it
 * stays where it was); adding a group it has already is skipped too. Indexes
 * clamp to the list's ends.
 */
export function applyArrangementEdits(
  a: Arrangement,
  edits: readonly ArrangementEdit[],
): Arrangement {
  const out = copyOf(a)
  for (const edit of edits) apply(out, edit)
  return out
}
