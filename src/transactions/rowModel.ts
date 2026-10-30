import { mergeChainEnd } from '@/db/mergeChain'
import { moneyToNumber, type MoneyAmount } from '@/db/MoneyAmount'
import type { ShortId } from '@/db/shortId'
import type { Account, CategoryPart, Tag, Transaction } from '@/db/types'
import type { TransactionListOrder } from '@/db/repositories/TransactionsRepository'
import { COLOUR_PRESETS } from '@/format/colours'
import { effectiveLook, KIND_ICONS, type TagLook } from '@/tags/look'
import type { GroupNeighbours, TransactionRowStyle } from '@/stores/layout-types'

// What each row of the Transactions list shows, decided apart from the
// components (docs/plans/2026-10-28-transactions-list-design.md §3–§5).

export type TransactionKind = 'expense' | 'income' | 'transfer'

export function transactionKind(t: Transaction): TransactionKind {
  if (t.account_id__from !== null && t.account_id__to !== null) return 'transfer'
  return t.account_id__from === null ? 'income' : 'expense'
}

/** The calendar date the transaction happened, at its place: 'YYYY-MM-DD' (the rate date). */
export function happenedOn(t: Transaction): string {
  return t.transaction_at.local.slice(0, 10)
}

export interface AmountCell {
  amount: MoneyAmount
  sign: '−' | '+' | ''
  /** The cell's currency is the base currency, so no ≈ line is needed under it. */
  inBase: boolean
}

/**
 * The amounts on the right of a row: the account side first, then the other
 * side when its currency differs. An expense is `−`, an income `+`, a transfer
 * unsigned — unless `viewAccountId` is one side of it, which then comes first
 * with `−` (money leaves it) or `+` (arrives), as that is what moves its balance.
 */
export function amountCells(
  t: Transaction,
  base: string,
  viewAccountId: ShortId | null,
): AmountCell[] {
  const kind = transactionKind(t)
  const fromFirst = !(
    kind === 'income' ||
    (kind === 'transfer' && viewAccountId !== null && viewAccountId === t.account_id__to)
  )
  const [first, second] = fromFirst
    ? [t.amount__from, t.amount__to]
    : [t.amount__to, t.amount__from]
  let sign: AmountCell['sign'] = ''
  if (kind === 'expense') sign = '−'
  else if (kind === 'income') sign = '+'
  else if (viewAccountId !== null && viewAccountId === t.account_id__from) sign = '−'
  else if (viewAccountId !== null && viewAccountId === t.account_id__to) sign = '+'
  const cell = (amount: MoneyAmount, s: AmountCell['sign']): AmountCell => ({
    amount,
    sign: s,
    inBase: amount.currency === base,
  })
  const cells = [cell(first, sign)]
  if (second.currency !== first.currency) cells.push(cell(second, ''))
  return cells
}

export interface RowContext {
  tagsById: ReadonlyMap<ShortId, Tag>
  accountsById: ReadonlyMap<ShortId, Account>
  viewAccountId: ShortId | null
}

/** The live tag `id` stands for: a merged one resolves to the tag it went into; deleted or unknown ones to undefined. */
export function liveTag(id: ShortId | null, byId: ReadonlyMap<ShortId, Tag>): Tag | undefined {
  if (id === null) return undefined
  const end = mergeChainEnd(id, (x) => byId.get(x as ShortId)?.merged_into_id ?? null)
  const found = end === null ? undefined : byId.get(end as ShortId)
  return found && found.deleted_at_utc === null ? found : undefined
}

/** The part's amount on the account side: the paid side for an expense or transfer, the received one for an income. */
function accountSide(t: Transaction, p: CategoryPart): MoneyAmount {
  return transactionKind(t) === 'income' ? p.amount__to : p.amount__from
}

function largestPart(t: Transaction): CategoryPart | undefined {
  let best: CategoryPart | undefined
  for (const p of t.categories) {
    if (!best || moneyToNumber(accountSide(t, p)) > moneyToNumber(accountSide(t, best))) best = p
  }
  return best
}

function largestCategory(t: Transaction, byId: ReadonlyMap<ShortId, Tag>): Tag | undefined {
  const part = largestPart(t)
  return part && liveTag(part.category_id, byId)
}

/** "Merchant · Location", either alone, or null when neither resolves. */
function placeText(t: Transaction, byId: ReadonlyMap<ShortId, Tag>): string | null {
  const names = [liveTag(t.merchant_id, byId), liveTag(t.location_id, byId)]
    .filter((x): x is Tag => x !== undefined)
    .map((x) => x.name)
  return names.length > 0 ? names.join(' · ') : null
}

function transferText(t: Transaction, ctx: RowContext): string {
  const name = (id: ShortId | null) => (id === null ? '' : (ctx.accountsById.get(id)?.name ?? ''))
  return `${name(t.account_id__from)} → ${name(t.account_id__to)}`
}

export interface RowText {
  title: string
  description: string | null
  account: string | null
}

/** Lines 1 and 2 of a full row. A `continuation` (the neighbour rule) shows its description as the title, none in line 2. */
export function rowText(t: Transaction, ctx: RowContext, continuation = false): RowText {
  const kind = transactionKind(t)
  const description = descriptionOf(t)
  const accountId = kind === 'income' ? t.account_id__to : t.account_id__from
  const account =
    kind === 'transfer' || accountId === null || accountId === ctx.viewAccountId
      ? null
      : (ctx.accountsById.get(accountId)?.name ?? null)
  if (continuation && description !== null)
    return { title: description, description: null, account }
  if (kind === 'transfer') return { title: transferText(t, ctx), description, account: null }
  const place = placeText(t, ctx.tagsById)
  if (place !== null) return { title: place, description, account }
  if (description !== null) return { title: description, description: null, account }
  return { title: largestCategory(t, ctx.tagsById)?.name ?? '', description: null, account }
}

const FALLBACK_LOOK: TagLook = {
  colour: COLOUR_PRESETS[0]!,
  icon: KIND_ICONS.category,
  fallback: KIND_ICONS.category,
}

/** The badge of a row: the merchant's look, else the location's, else the largest category's; a transfer shows ⇄. */
export function rowLook(t: Transaction, ctx: RowContext): TagLook | 'transfer' {
  if (transactionKind(t) === 'transfer') return 'transfer'
  const source =
    liveTag(t.merchant_id, ctx.tagsById) ??
    liveTag(t.location_id, ctx.tagsById) ??
    largestCategory(t, ctx.tagsById)
  return source ? effectiveLook(source, ctx.tagsById) : FALLBACK_LOOK
}

export interface CategorySummary {
  categoryId: ShortId
  /** How many other parts the transaction has ("+2"). */
  extra: number
  /** The leading part's account-side amount; set only when a focus picked the part. */
  part: MoneyAmount | null
}

/**
 * The category chip of a row: the largest part by account-side amount. With a
 * `focus` (the categories filtered on) the first part in it leads instead and
 * shows its own amount.
 */
export function categorySummary(
  t: Transaction,
  focus: ReadonlySet<ShortId> | null,
): CategorySummary | null {
  const focused = focus === null ? undefined : t.categories.find((p) => focus.has(p.category_id))
  const lead = focused ?? largestPart(t)
  if (!lead) return null
  return {
    categoryId: lead.category_id,
    extra: t.categories.length - 1,
    part: focused ? accountSide(t, focused) : null,
  }
}

/** The "accounted for / paid" note of a row that has a date override, or null. */
export function overrideMarker(
  t: Transaction,
  order: TransactionListOrder,
  formatDate: (day: string) => string,
): { text: string; title: string } | null {
  if (t.date_override === null) return null
  const accounted = formatDate(t.date_override.local.slice(0, 10))
  const paid = formatDate(happenedOn(t))
  return {
    text: order === 'transaction_at' ? `accounted for ${accounted}` : `paid ${paid}`,
    title: `Date override: accounted for ${accounted}, paid on ${paid}`,
  }
}

/** The real moment lies after `now` (an override into the future does not count). */
export function notYetHappened(t: Transaction, now: Date): boolean {
  return Date.parse(t.transaction_at.local) > now.getTime()
}

function categoryNames(t: Transaction, byId: ReadonlyMap<ShortId, Tag>): string | null {
  const summary = categorySummary(t, null)
  const name = summary && liveTag(summary.categoryId, byId)?.name
  if (!summary || !name) return null
  return summary.extra > 0 ? `${name} +${summary.extra}` : name
}

function tagNames(t: Transaction, byId: ReadonlyMap<ShortId, Tag>): string | null {
  const names = t.tags
    .map((id) => liveTag(id, byId))
    .filter((x): x is Tag => x !== undefined)
    .map((x) => `#${x.name}`)
  return names.length > 0 ? names.join(' ') : null
}

/** The categories and tags of a row as ids, for telling whether two rows share them. */
function categoryTagKey(t: Transaction, byId: ReadonlyMap<ShortId, Tag>): string {
  const resolve = (id: ShortId) => liveTag(id, byId)?.id ?? id
  const ids = (list: readonly ShortId[]) => list.map(resolve).sort().join(',')
  return `${ids(t.categories.map((p) => p.category_id))}|${ids(t.tags)}`
}

function descriptionOf(t: Transaction): string | null {
  return t.description__user === null || t.description__user === '' ? null : t.description__user
}

/** Whether the "Group neighbouring transactions" setting applies the neighbour rule to rows of this density: the one place that decides, for full and compact rows alike. */
export function groupsNeighbours(setting: GroupNeighbours, density: TransactionRowStyle): boolean {
  return setting === 'always' || setting === density
}

/** Pavel's neighbour rule: `t` has a description and the row directly above (same day) has the same categories and tags. compactText shows such a row's description alone. */
export function isContinuation(
  t: Transaction,
  above: Transaction | null,
  ctx: RowContext,
): boolean {
  if (above === null || descriptionOf(t) === null) return false
  return categoryTagKey(above, ctx.tagsById) === categoryTagKey(t, ctx.tagsById)
}

/**
 * The one line of a compact row (§5). A description leads, followed by the
 * categories and tags unless the row `above` has the same ones; without a
 * description the merchant (or location, or both accounts of a transfer)
 * leads. `above` is the row directly above in the same day, null at the day's first row.
 */
export function compactText(t: Transaction, above: Transaction | null, ctx: RowContext): string {
  const byId = ctx.tagsById
  const description = descriptionOf(t)
  const lead =
    description ?? (transactionKind(t) === 'transfer' ? transferText(t, ctx) : placeText(t, byId))
  if (lead !== null && isContinuation(t, above, ctx)) return lead
  return [lead, categoryNames(t, byId), tagNames(t, byId)]
    .filter((x): x is string => x !== null)
    .join(' · ')
}

/** A PC compact row's text column: the full row's title, then its description (lighter); a continuation shows its description alone. */
export function compactWideText(
  t: Transaction,
  above: Transaction | null,
  ctx: RowContext,
): { title: string; description: string | null; continuation: boolean } {
  const { title, description } = rowText(t, ctx)
  if (isContinuation(t, above, ctx)) {
    return { title: descriptionOf(t) ?? title, description: null, continuation: true }
  }
  return { title, description, continuation: false }
}
