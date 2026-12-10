import { moneyToNumber, zeroMoney } from '@/db/MoneyAmount'
import type { ShortId } from '@/db/shortId'
import { redirectIds, redirectParts } from '@/db/tagReferences'
import type { Tag, Transaction } from '@/db/types'
import type { RuleNode, Total } from '@/aggregation/types'
import type { EngineResult } from './engine'
import type { PeriodRange } from './types'

// Tag edits that change budgets' past (design §7.2). Rules name tags by id and
// take each with its sub-tags as the tree is now, so merging tags, moving a tag
// under another parent and deleting a tag with sub-tags change what past
// periods counted. So does a category's income flag (GAUGE-02.7): it decides
// whether an income in it, or in a sub-category that inherits it, is earnings
// or a refund, past periods included. Before such an edit the Tags page works
// the budgets out twice, as they are and as they would be after it
// (`simulateTagEdit`), and lists the closed periods whose totals differ
// (`pastDifferences`). For a merge, a move or a delete it then offers to
// rewrite history (the edit as asked) or to keep it: the old tag is archived
// with a note (`historyNote`, `withNote`), a copy takes its place, and rules
// that named it name the copy too (`widenRule`). A flag change keeps no
// history (a copy under the same parent would take the tag's name): the page
// only asks to confirm it.

/** A Tags-page edit that can change budgets' past. A rename is not one: rules name tags by id. */
export type TagEdit =
  | { kind: 'merge'; source_id: ShortId; target_id: ShortId }
  | { kind: 'move'; id: ShortId; parent_id: ShortId | null }
  | { kind: 'delete'; id: ShortId }
  /** A category's own income flag set to `is_income` (null: inherit its parent's). */
  | { kind: 'income'; id: ShortId; is_income: boolean | null }

/** An income-flag change: confirmed or cancelled, never kept as history. */
export type IncomeEdit = Extract<TagEdit, { kind: 'income' }>

/**
 * One closed period whose total an edit changes, in the budget's currency then;
 * or whose total stays while its result changes (`result`): what is left (+) or
 * over (−), which what earlier periods carry into it feeds (the ledger's
 * `result`, BUDGET-05.9 row 12).
 */
export interface PastChange {
  period: PeriodRange
  currency: string
  before: Total
  after: Total
  /** Only when the total stays: the period's result before and after, in `currency`. */
  result?: { before: number; after: number }
  /**
   * The running period the closed one became part of (an edit moved a start
   * so it no longer ends before today); `after` is what that period has spent
   * so far, its rows up to today, as its gauge shows them (`spent`).
   */
  open?: PeriodRange
}

/** The closed periods of one budget that an edit changes, newest first. */
export interface BudgetImpact {
  budget_id: ShortId
  periods: PastChange[]
}

/** The tag the edit replaces: the one archived when history is kept (an income edit: its tag). */
export function editedTagId(edit: TagEdit): ShortId {
  return edit.kind === 'merge' ? edit.source_id : edit.id
}

/**
 * The tags and live transactions as they would be after `edit`, as the
 * repositories write it (`TagsRepository.move`, `softDelete`, `merge`, `save`),
 * at `now`. A merge points every reference to the source at the target (two
 * parts of one category added together, as `redirectTagReferences` does), puts
 * the source's sub-tags under the target and marks the source merged and
 * deleted; deleting lifts the tag's live sub-tags to its parent. An income
 * edit sets the flag on the tag alone: the sub-categories that inherit it
 * follow through `isIncomeCategory`. The inputs are not changed; rows and tags
 * the edit leaves alone stay the same objects.
 */
export function simulateTagEdit(
  tags: readonly Tag[],
  transactions: readonly Transaction[],
  edit: TagEdit,
  now: Date,
): { tags: Tag[]; transactions: Transaction[] } {
  const stamped = { updated_at_utc: now }
  switch (edit.kind) {
    case 'move':
      return {
        tags: tags.map((t) =>
          t.id === edit.id ? { ...t, parent_id: edit.parent_id, moved_at_utc: now, ...stamped } : t,
        ),
        transactions: transactions as Transaction[],
      }
    case 'delete': {
      const parent = tags.find((t) => t.id === edit.id)?.parent_id ?? null
      return {
        tags: tags.map((t) => {
          if (t.id === edit.id) return { ...t, deleted_at_utc: now, ...stamped }
          if (t.parent_id === edit.id && t.deleted_at_utc === null) {
            return { ...t, parent_id: parent, ...stamped }
          }
          return t
        }),
        transactions: transactions as Transaction[],
      }
    }
    case 'income':
      return {
        tags: tags.map((t) =>
          t.id === edit.id ? { ...t, is_income: edit.is_income, ...stamped } : t,
        ),
        transactions: transactions as Transaction[],
      }
    case 'merge': {
      const { source_id: source, target_id: target } = edit
      const redirects = new Map([[source, target]])
      const single = (ref: ShortId | null) => (ref === source ? target : ref)
      return {
        tags: tags.map((t) => {
          if (t.id === source) {
            return { ...t, merged_into_id: target, deleted_at_utc: now, ...stamped }
          }
          if (t.parent_id === source && t.id !== target) {
            return { ...t, parent_id: target, moved_at_utc: now, ...stamped }
          }
          return t
        }),
        transactions: transactions.map((t) =>
          t.merchant_id === source ||
          t.location_id === source ||
          t.journey_id === source ||
          t.tags.includes(source) ||
          t.categories.some((p) => p.category_id === source)
            ? {
                ...t,
                merchant_id: single(t.merchant_id),
                location_id: single(t.location_id),
                journey_id: single(t.journey_id),
                tags: redirectIds(t.tags, redirects),
                categories: redirectParts(t.categories, redirects),
              }
            : t,
        ),
      }
    }
  }
}

/** Whether two totals say the same: equal exact sums, or equal converted ones (to float noise). */
function sameTotal(a: Total, b: Total): boolean {
  if (a.exact !== null || b.exact !== null) {
    return (
      a.exact !== null &&
      b.exact !== null &&
      a.exact.currency === b.exact.currency &&
      moneyToNumber(a.exact) === moneyToNumber(b.exact)
    )
  }
  if (a.relation !== b.relation || a.missing_rates.join() !== b.missing_rates.join()) return false
  if (a.value === null || b.value === null) return a.value === b.value
  // Converted sums added in another order (two parts made one by a merge) may
  // differ in their last bits; that is no change to show.
  return Math.abs(a.value - b.value) <= 1e-9 * Math.max(1, Math.abs(a.value), Math.abs(b.value))
}

/** Whether two ledger results are the same, to float noise (as `sameTotal`'s converted sums). */
function sameResult(a: number, b: number): boolean {
  return Math.abs(a - b) <= 1e-9 * Math.max(1, Math.abs(a), Math.abs(b))
}

function holds(period: PeriodRange, day: string): boolean {
  return period.start <= day && (period.end === null || day <= period.end)
}

/**
 * The closed periods whose totals differ between `before` and `after` (the
 * same budgets worked out before and after an edit, with all their history
 * and today shown), per budget in the engine's order, newest first. Each
 * period is compared with the one holding its start after the edit: the same
 * range, unless the edit moved a salary that starts a payday month (a merge
 * into the salary's category), so that the rows between the two starts
 * changed periods. A period that became part of the running one (no closed
 * period holds its start after the edit, the shown one does) is always
 * listed, with that period (`open`) and what it has spent so far (up to today). One that no period
 * holds after the edit counts as having counted nothing. A period whose total stays is listed
 * too when its result changes (`PastChange.result`): an earlier period
 * carries more or less into it (BUDGET-05.9 row 12). A tag edit, an income
 * flag and a budget's own edits (the store's `pastChangeOf`) all list them.
 */
export function pastDifferences(before: EngineResult, after: EngineResult): BudgetImpact[] {
  const impacts: BudgetImpact[] = []
  for (const [budgetId, view] of before.budgets) {
    const afterView = after.budgets.get(budgetId)
    const later = afterView?.history ?? []
    const running = afterView?.shown ?? null
    const periods: PastChange[] = []
    for (const p of view.history) {
      const currency = p.settings.currency
      const q = later.find((v) => holds(v.period, p.period.start))
      if (q === undefined && running !== null && holds(running.period, p.period.start)) {
        // No longer closed: its rows count in the running period now.
        const open = running.period
        periods.push({ period: p.period, currency, before: p.by_end, after: running.spent, open })
        continue
      }
      const afterTotal: Total = q?.by_end ?? {
        value: 0,
        exact: zeroMoney(currency),
        relation: '≈',
        missing_rates: [],
      }
      if (sameTotal(p.by_end, afterTotal)) {
        if (q === undefined || sameResult(p.ledger.result, q.ledger.result)) continue
        const result = { before: p.ledger.result, after: q.ledger.result }
        periods.push({ period: p.period, currency, before: p.by_end, after: afterTotal, result })
        continue
      }
      periods.push({ period: p.period, currency, before: p.by_end, after: afterTotal })
    }
    if (periods.length > 0) impacts.push({ budget_id: budgetId, periods })
  }
  return impacts
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

/**
 * 'YYYY-MM-DD' as "14 Nov 2026": the note is stored and synced text, so it is
 * written the same on every device, whatever its locale and date display.
 */
function noteDay(day: string): string {
  const [year, month, date] = day.split('-').map(Number)
  return `${date} ${MONTHS[month! - 1]} ${year}`
}

/**
 * The note an archived tag gets when history is kept, on `day`
 * ('YYYY-MM-DD'): "Replaced by Coffee under Leisure on 14 Nov 2026" (a move;
 * the copy has the tag's name), "Replaced by Groceries on 14 Nov 2026" (a
 * merge), "Archived instead of deleted on 14 Nov 2026". An income edit keeps
 * no history; its words ("Marked as an income category on 14 Nov 2026") are
 * for completeness.
 */
export function historyNote(edit: TagEdit, byId: ReadonlyMap<ShortId, Tag>, day: string): string {
  const name = (id: ShortId) => byId.get(id)?.name ?? id
  const on = `on ${noteDay(day)}`
  switch (edit.kind) {
    case 'move': {
      const where = edit.parent_id === null ? 'at the top level' : `under ${name(edit.parent_id)}`
      return `Replaced by ${name(edit.id)} ${where} ${on}`
    }
    case 'merge':
      return `Replaced by ${name(edit.target_id)} ${on}`
    case 'delete':
      return `Archived instead of deleted ${on}`
    case 'income':
      if (edit.is_income === null) return `Set to inherit the income flag ${on}`
      return `Marked as ${edit.is_income ? 'an' : 'not an'} income category ${on}`
  }
}

/** `description` with `note` after it, never replacing it: "Beans\n\n<note>", or the note alone. */
export function withNote(description: string | null, note: string): string {
  const text = description?.trimEnd() ?? ''
  return text === '' ? note : `${text}\n\n${note}`
}

/**
 * `rule` with each condition on `oldId` made one on either tag: "Coffee"
 * becomes "any of Coffee, the new Coffee", and "not Coffee" "not any of" them.
 */
export function widenRule(rule: RuleNode, oldId: ShortId, newId: ShortId): RuleNode {
  switch (rule.type) {
    case 'tag':
      return rule.id !== oldId
        ? rule
        : {
            type: 'any',
            negated: rule.negated,
            children: [
              { type: 'tag', id: oldId, negated: false },
              { type: 'tag', id: newId, negated: false },
            ],
          }
    case 'all':
    case 'any':
      return { ...rule, children: rule.children.map((c) => widenRule(c, oldId, newId)) }
    default:
      return rule
  }
}
