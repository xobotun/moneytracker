import { mergeChainEnd } from '@/db/mergeChain'
import type { ShortId } from '@/db/shortId'
import type { Tag, TagKind, Transaction } from '@/db/types'
import type { RuleNode } from './types'

// Which split parts a rule counts (budgets design §4.1, §4.3): the rule is
// checked once per part; a category condition looks at the part's category,
// every other condition at the whole transaction.

/** A new budget's rule: a condition that matches everything (§4.1). */
export const ANY_TRANSACTION: RuleNode = {
  type: 'all',
  negated: false,
  children: [{ type: 'everything' }],
}

/** What matching needs to know beyond the transaction. */
export interface RuleContext {
  /** The tag's kind; null for an unknown tag. */
  tagKind(id: ShortId): TagKind | null
  /** The tag, the end of its merge chain and every tag of its kind under that one, deleted ones included. */
  subtree(id: ShortId): ReadonlySet<ShortId>
  /**
   * The budget's rule in effect on `day` (an archived budget's last rule
   * still applies); null when there is none.
   */
  budgetRule(id: ShortId, day: string): RuleNode | null
}

/**
 * A context over `tags` (deleted ones included: a rule naming a deleted tag
 * still matches the rows that carry it, §7.2). A subtree walks every tag by
 * its parent, deleted ones included, unlike the Tags page's live tree
 * (`subtreeIds`): a deleted tag keeps its parent and still counts there, so
 * deleting a leaf changes no budget's past (deleting a parent lifts its live
 * sub-tags out of it, and that does). Subtrees are worked out once per tag:
 * the engine asks once per part per rule.
 */
export function makeRuleContext(
  tags: readonly Tag[],
  budgetRule: RuleContext['budgetRule'],
): RuleContext {
  const byId = new Map(tags.map((t) => [t.id, t]))
  const children = new Map<ShortId, Tag[]>()
  for (const t of tags) {
    if (t.parent_id !== null) children.set(t.parent_id, [...(children.get(t.parent_id) ?? []), t])
  }
  const subtrees = new Map<ShortId, ReadonlySet<ShortId>>()
  return {
    tagKind: (id) => byId.get(id)?.kind ?? null,
    subtree(id) {
      let ids = subtrees.get(id)
      if (ids === undefined) {
        const end = mergeChainEnd(id, (x) => byId.get(x as ShortId)?.merged_into_id ?? null)
        const root = (end ?? id) as ShortId
        const kind = byId.get(root)?.kind
        const found = new Set<ShortId>([id, root])
        // A parent loop sync left behind is walked once.
        const visit = (parent: ShortId) => {
          for (const child of children.get(parent) ?? []) {
            if (child.kind !== kind || found.has(child.id)) continue
            found.add(child.id)
            visit(child.id)
          }
        }
        visit(root)
        ids = found
        subtrees.set(id, ids)
      }
      return ids
    },
    budgetRule,
  }
}

/** The tag ids the transaction carries for a condition on a tag of `kind`, at `part`. */
function carried(kind: TagKind, t: Transaction, part: number): readonly (ShortId | null)[] {
  switch (kind) {
    case 'category':
      return [t.categories[part]?.category_id ?? null]
    case 'merchant':
      return [t.merchant_id]
    case 'location':
      return [t.location_id]
    case 'journey':
      return [t.journey_id]
    case 'tag':
      return t.tags
  }
}

/**
 * Whether `rule` holds for part `part` of `t`, counted on `day` (the day that
 * picks the version of another budget's rule). `owner` is the budget whose
 * rule this is (null for a rule of no budget, such as a salary search). An
 * empty `all` or `any`, an unknown tag, a budget with no rule, and a budget
 * reached again inside its own evaluation (the owner included: a loop only
 * sync can make, plan call 8) each match nothing, before `negated` is applied.
 */
export function ruleMatches(
  rule: RuleNode,
  t: Transaction,
  part: number,
  day: string,
  ctx: RuleContext,
  owner: ShortId | null = null,
): boolean {
  const visiting = new Set<ShortId>(owner === null ? [] : [owner])
  const matches = (node: RuleNode): boolean => {
    if (node.type === 'everything') return true
    return holds(node) !== node.negated
  }
  const holds = (node: Exclude<RuleNode, { type: 'everything' }>): boolean => {
    switch (node.type) {
      case 'tag': {
        const kind = ctx.tagKind(node.id)
        if (kind === null) return false
        const subtree = ctx.subtree(node.id)
        return carried(kind, t, part).some((id) => id !== null && subtree.has(id))
      }
      case 'account':
        return t.account_id__from === node.id || t.account_id__to === node.id
      case 'budget': {
        if (visiting.has(node.id)) return false
        const other = ctx.budgetRule(node.id, day)
        if (other === null) return false
        visiting.add(node.id)
        const result = matches(other)
        visiting.delete(node.id)
        return result
      }
      case 'all':
        return node.children.length > 0 && node.children.every(matches)
      case 'any':
        return node.children.some(matches)
    }
  }
  return matches(rule)
}

/** The ids of the conditions of `type` in `rule`, distinct, in tree order. */
function namedIds(rule: RuleNode, type: 'tag' | 'budget'): ShortId[] {
  const ids = new Set<ShortId>()
  const visit = (node: RuleNode) => {
    if (node.type === type) ids.add(node.id)
    else if (node.type === 'all' || node.type === 'any') node.children.forEach(visit)
  }
  visit(rule)
  return [...ids]
}

/**
 * The way `rule`, saved as budget `budgetId`'s, reaches that budget again
 * through other budgets' rules (`rulesOf`: every version of one), as the
 * budget ids along it: ['A', 'B', 'A']. Null when it never does (§4.1: such
 * a rule is refused when saved). A loop between other budgets that does not
 * come back to `budgetId` is not its cycle.
 */
export function ruleCycle(
  budgetId: ShortId,
  rule: RuleNode,
  rulesOf: (id: ShortId) => readonly RuleNode[],
): ShortId[] | null {
  const explored = new Set<ShortId>()
  const walk = (rules: readonly RuleNode[], path: ShortId[]): ShortId[] | null => {
    for (const id of new Set(rules.flatMap((r) => namedIds(r, 'budget')))) {
      if (id === budgetId) return [...path, id]
      if (explored.has(id)) continue
      explored.add(id)
      const found = walk(rulesOf(id), [...path, id])
      if (found !== null) return found
    }
    return null
  }
  return walk([rule], [budgetId])
}

/** The tags `rule` names, distinct, in tree order. */
export function ruleTagIds(rule: RuleNode): ShortId[] {
  return namedIds(rule, 'tag')
}
