import type { ShortId } from '@/db/shortId'
import type { RuleNode } from './types'

// The ids a rule tree names, for the places that keep references whole: a
// tag merge and the sync repairs point tag conditions at the merge's target
// (src/db/tagReferences.ts), and an account a rule names cannot be deleted
// (src/db/budgetReferences.ts). The trees come from stored JSON: a node of an
// unknown shape is left as it is and names nothing.

/**
 * `rule` with each tag condition's id replaced by its redirect, at any depth,
 * negation kept. Account and budget conditions are left alone, whatever their
 * id. The same object when nothing is redirected; otherwise the untouched
 * branches stay the same objects and keys keep their order, so the rewritten
 * tree serialises alike on every device.
 */
export function redirectRuleTags(
  rule: RuleNode,
  redirects: ReadonlyMap<ShortId, ShortId>,
): RuleNode {
  if (!isObject(rule)) return rule
  switch (rule.type) {
    case 'tag': {
      const to = redirects.get(rule.id)
      return to === undefined || to === rule.id ? rule : { ...rule, id: to }
    }
    case 'all':
    case 'any': {
      if (!Array.isArray(rule.children)) return rule
      const children = rule.children.map((child) => redirectRuleTags(child, redirects))
      return children.every((child, i) => child === rule.children[i]) ? rule : { ...rule, children }
    }
    default:
      return rule
  }
}

/** Whether `rule` has a condition on the account, negated or not, at any depth. */
export function ruleNamesAccount(rule: RuleNode, accountId: ShortId): boolean {
  if (!isObject(rule)) return false
  switch (rule.type) {
    case 'account':
      return rule.id === accountId
    case 'all':
    case 'any':
      return (
        Array.isArray(rule.children) &&
        rule.children.some((child) => ruleNamesAccount(child, accountId))
      )
    default:
      return false
  }
}

function isObject(value: unknown): boolean {
  return typeof value === 'object' && value !== null
}
