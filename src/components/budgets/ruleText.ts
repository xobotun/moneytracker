import type { ShortId } from '@/db/shortId'
import type { TagKind } from '@/db/types'
import type { RuleNode } from '@/aggregation/types'
import { useAccountsStore } from '@/stores/accounts'
import { useBudgetsStore } from '@/stores/budgets'
import { useTagsStore } from '@/stores/tags'

// A rule in plain words (design §10.4): "Food, but not #work",
// "Food and (on Wallet or Eating out's rule)". Shown under the rule editor and
// on a budget's page.

/** What a summary needs to name the ids a rule holds; null for one it does not know. */
export interface RuleNames {
  tag(id: ShortId): { name: string; kind: TagKind; deleted: boolean } | null
  account(id: ShortId): string | null
  budget(id: ShortId): string | null
}

/** Names from the tags (deleted ones included), accounts and budgets stores, as they hold them now. */
export function useRuleNames(): RuleNames {
  const tags = useTagsStore()
  const accounts = useAccountsStore()
  const budgets = useBudgetsStore()
  return {
    tag(id) {
      const t = tags.byId.get(id)
      return t === undefined
        ? null
        : { name: t.name, kind: t.kind, deleted: t.deleted_at_utc !== null }
    },
    account: (id) => accounts.byId.get(id)?.name ?? null,
    budget: (id) => budgets.budgets.find((b) => b.id === id)?.name ?? null,
  }
}

interface Phrase {
  text: string
  /** Joins several conditions: bracketed inside another block. */
  compound: boolean
  /** Starts with a word of the summary's own ("not", "on", "any transaction"), not a name: capitalised first. */
  ours: boolean
}

const bracketed = (p: Phrase) => (p.compound ? `(${p.text})` : p.text)

function not(p: Phrase): Phrase {
  return { text: `not ${bracketed(p)}`, compound: false, ours: true }
}

const isNegated = (node: RuleNode) => node.type !== 'everything' && node.negated

function leaf(node: Exclude<RuleNode, { children: RuleNode[] }>, names: RuleNames): Phrase {
  switch (node.type) {
    case 'everything':
      return { text: 'any transaction', compound: false, ours: true }
    case 'tag': {
      const tag = names.tag(node.id)
      if (tag === null) return { text: 'an unknown tag', compound: false, ours: true }
      const name = `${tag.kind === 'tag' ? '#' : ''}${tag.name}${tag.deleted ? ' (deleted)' : ''}`
      return { text: name, compound: false, ours: false }
    }
    case 'account':
      return {
        text: `on ${names.account(node.id) ?? 'an unknown account'}`,
        compound: false,
        ours: true,
      }
    case 'budget': {
      const name = names.budget(node.id)
      return name === null
        ? { text: "an unknown budget's rule", compound: false, ours: true }
        : { text: `${name}'s rule`, compound: false, ours: false }
    }
  }
}

/** The node's own words, its `negated` left to the block holding it. */
function phrase(node: RuleNode, names: RuleNames): Phrase {
  if (!('children' in node)) return leaf(node, names)
  // "Any transaction" next to other conditions of an "all of" changes nothing.
  const everything = node.children.filter((c) => c.type === 'everything')
  const kids =
    node.type === 'all' && everything.length < node.children.length
      ? node.children.filter((c) => c.type !== 'everything')
      : node.children
  if (kids.length === 0) return { text: 'nothing', compound: false, ours: true }
  const parts = kids.map((k) => ({ negated: isNegated(k), phrase: phrase(k, names) }))
  if (parts.length === 1) {
    const only = parts[0]!
    return only.negated ? not(only.phrase) : only.phrase
  }
  if (node.type === 'any') {
    const first = parts[0]!
    return {
      text: parts.map((p) => (p.negated ? not(p.phrase).text : bracketed(p.phrase))).join(' or '),
      compound: true,
      ours: first.negated || first.phrase.ours,
    }
  }
  const positives = parts.filter((p) => !p.negated).map((p) => bracketed(p.phrase))
  const negatives = parts.filter((p) => p.negated).map((p) => not(p.phrase).text)
  const kept = positives.join(' and ')
  const left = negatives.join(' and ')
  const firstPositive = parts.find((p) => !p.negated)
  return {
    text: kept !== '' && left !== '' ? `${kept}, but ${left}` : kept || left,
    compound: true,
    ours: firstPositive === undefined || firstPositive.phrase.ours,
  }
}

/** The rule in plain words: 'Any transaction', 'Food, but not #work', 'Nothing' for an empty block. */
export function ruleSummary(rule: RuleNode, names: RuleNames): string {
  const own = phrase(rule, names)
  const p = isNegated(rule) ? not(own) : own
  return p.ours ? p.text.charAt(0).toUpperCase() + p.text.slice(1) : p.text
}
