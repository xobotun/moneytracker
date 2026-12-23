import { momentAt, wallOf } from '@/db/LocalMoment'
import { mergeChainEnd } from '@/db/mergeChain'
import { moneyToNumber, sumMoney, type MoneyAmount } from '@/db/MoneyAmount'
import type { ShortId } from '@/db/shortId'
import type { Account, CategoryPart, Tag, Transaction } from '@/db/types'
import type { TransactionListOrder } from '@/db/repositories/TransactionsRepository'
import { COLOUR_PRESETS } from '@/format/colours'
import { oneLine } from './oneLine'
import { effectiveLook, KIND_ICONS, type TagLook } from '@/tags/look'
import type { GroupNeighbours, TransactionRowStyle } from '@/stores/layout-types'

// What each row of the Transactions list shows, decided apart from the
// components (docs/plans/2026-10-28-transactions-list-design.md §3–§5).

export type TransactionKind = 'expense' | 'income' | 'transfer'

export function transactionKind(
  t: Pick<Transaction, 'account_id__from' | 'account_id__to'>,
): TransactionKind {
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

/** A part whose category is live: `categoryId` is the live tag (a merged category's target). */
type LivePart = CategoryPart & { categoryId: ShortId }

/** The parts that have a live category: a merged one stands for its live target, a deleted one and a part with none (a transfer's, MTKR-291) are skipped. */
function liveParts(t: Transaction, byId: ReadonlyMap<ShortId, Tag>): LivePart[] {
  const result: LivePart[] = []
  for (const p of t.categories) {
    const tag = liveTag(p.category_id, byId)
    if (tag) result.push({ ...p, categoryId: tag.id })
  }
  return result
}

/** The parts that have a category, live or not: what the part-by-part checks (an import's guess) read. */
function categorisedParts(t: Transaction): (CategoryPart & { category_id: ShortId })[] {
  return t.categories.filter((p): p is CategoryPart & { category_id: ShortId } => p.category_id !== null)
}

/** The largest live part by its account-side amount (TXLIST-02.5). */
function largestPart(t: Transaction, parts: LivePart[]): LivePart | undefined {
  let best: LivePart | undefined
  for (const p of parts) {
    if (!best || moneyToNumber(accountSide(t, p)) > moneyToNumber(accountSide(t, best))) best = p
  }
  return best
}

function largestCategory(t: Transaction, byId: ReadonlyMap<ShortId, Tag>): Tag | undefined {
  const part = largestPart(t, liveParts(t, byId))
  return part && byId.get(part.categoryId)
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
  /** Line 1; null for none (a continuation whose description is in line 2). */
  title: string | null
  description: string | null
  account: string | null
}

/** The account a row's amount is from: the receiving one of an income, the paying one of an expense or transfer. */
function accountSideId(t: Transaction): ShortId | null {
  return transactionKind(t) === 'income' ? t.account_id__to : t.account_id__from
}

/**
 * Lines 1 and 2 of a full row. A continuation (the neighbour rule) shows its
 * description by its group's `look` (`continuationLooks`): in line 2 under no
 * title, or as its title; and its account only when the group is on more than one.
 */
export function rowText(t: Transaction, ctx: RowContext): RowText & { title: string }
export function rowText(t: Transaction, ctx: RowContext, look: ContinuationLook | null): RowText
export function rowText(t: Transaction, ctx: RowContext, look: ContinuationLook | null = null) {
  const kind = transactionKind(t)
  const description = descriptionOf(t)
  const accountId = accountSideId(t)
  const account =
    kind === 'transfer' || accountId === null || accountId === ctx.viewAccountId
      ? null
      : (ctx.accountsById.get(accountId)?.name ?? null)
  if (look && description !== null) {
    const named = look.account ? account : null
    return look.description === 'title'
      ? { title: description, description: null, account: named }
      : { title: null, description, account: named }
  }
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
  /** How many other parts with a category the transaction has ("+2"). */
  extra: number
  /** The leading part's account-side amount; set only when a focus picked the part. */
  part: MoneyAmount | null
}

/**
 * The category chip of a row: the largest part by account-side amount. With a
 * `focus` (the categories filtered on) the first part in it leads instead, and
 * the amount is the account-side sum of every part in it (TXLIST-07.8), as the
 * day header adds them (`dayTotals`). A part with no category (a transfer's) or
 * with a deleted one neither leads nor counts in "+N"; a merged one stands for
 * its live target; null when no part has a live one (TXLIST-02.5, TAGS-07.2).
 */
export function categorySummary(
  t: Transaction,
  focus: ReadonlySet<ShortId> | null,
  byId: ReadonlyMap<ShortId, Tag>,
): CategorySummary | null {
  const parts = liveParts(t, byId)
  const inFocus =
    focus === null
      ? []
      : parts.filter((p) => focus.has(p.categoryId) || (p.category_id !== null && focus.has(p.category_id)))
  const focused = inFocus[0]
  const lead = focused ?? largestPart(t, parts)
  if (!lead) return null
  return {
    categoryId: lead.categoryId,
    extra: parts.length - 1,
    part: focused
      ? sumMoney(
          inFocus.map((p) => accountSide(t, p)),
          accountSide(t, focused).currency,
        )
      : null,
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

/**
 * The real moment lies after `now` (an override into the future does not count). A row with a date
 * only (`date`, its time made up) has happened all its day: not yet only while its day at its place
 * is after today there.
 */
export function notYetHappened(t: Transaction, now: Date): boolean {
  if (t.transaction_at_source === 'date') {
    return wallOf(t.transaction_at).day > wallOf(momentAt(now, t.transaction_at.zone)).day
  }
  return Date.parse(t.transaction_at.local) > now.getTime()
}

function categoryNames(t: Transaction, byId: ReadonlyMap<ShortId, Tag>): string | null {
  const summary = categorySummary(t, null, byId)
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

/**
 * Every tag of a row as ids — its categories, plain tags, merchant, location
 * and journey, a merged one as the tag it went into — for telling whether two
 * rows share them all (the neighbour rule).
 */
function tagsKey(t: Transaction, byId: ReadonlyMap<ShortId, Tag>): string {
  const resolve = (id: ShortId) => liveTag(id, byId)?.id ?? id
  const ids = (list: readonly ShortId[]) => list.map(resolve).sort().join(',')
  const one = (id: ShortId | null) => (id === null ? '' : resolve(id))
  return [
    ids(categorisedParts(t).map((p) => p.category_id)),
    ids(t.tags),
    one(t.merchant_id),
    one(t.location_id),
    one(t.journey_id),
  ].join('|')
}

function descriptionOf(t: Transaction): string | null {
  return t.description__user === null || t.description__user === ''
    ? null
    : oneLine(t.description__user)
}

/** Whether the "Group neighbouring transactions" setting applies the neighbour rule to rows of this density: the one place that decides, for full and compact rows alike. */
export function groupsNeighbours(setting: GroupNeighbours, density: TransactionRowStyle): boolean {
  return setting === 'always' || setting === density
}

/**
 * Pavel's neighbour rule: `t` has a description and the row directly above
 * (same day) has the same tags of every kind — categories, plain tags,
 * merchant, location and journey (merchants, places and journeys are tags
 * too; controller, 7L). compactText shows such a row's description alone.
 */
export function isContinuation(
  t: Transaction,
  above: Transaction | null,
  ctx: RowContext,
): boolean {
  if (above === null || descriptionOf(t) === null) return false
  return tagsKey(above, ctx.tagsById) === tagsKey(t, ctx.tagsById)
}

/**
 * Where the continuations of a group led by `first` show their descriptions:
 * where `first` shows its own. In line 2 (the subtext, under no title) when
 * `first`'s title is something else — a merchant, a place, a transfer's
 * accounts, a category —, as their title when its title is its description.
 */
export function descriptionSlot(first: Transaction, ctx: RowContext): 'line2' | 'title' {
  return descriptionOf(first) !== null && rowText(first, ctx).description === null
    ? 'title'
    : 'line2'
}

/** How a full row that continues the one above (the neighbour rule) shows, by its group. */
export interface ContinuationLook {
  /** Its description: in line 2 under no title, or as the title (`descriptionSlot`). */
  readonly description: 'line2' | 'title'
  /** Its account is named: false when every row of the group is on the same account. */
  readonly account: boolean
}

/**
 * The look of each of a day's `rows` (in order) that continues the row above
 * it (`isContinuation`), null for every other row. A group is a row that
 * continues none and the run of rows below it that continue it; its
 * continuations show their descriptions as its first row does, and name
 * their account only when the group is on more than one.
 */
export function continuationLooks(
  rows: readonly Transaction[],
  ctx: RowContext,
): (ContinuationLook | null)[] {
  const looks: (ContinuationLook | null)[] = []
  let start = 0
  while (start < rows.length) {
    let end = start + 1
    while (end < rows.length && isContinuation(rows[end]!, rows[end - 1]!, ctx)) end++
    const group = rows.slice(start, end)
    const look: ContinuationLook = {
      description: descriptionSlot(group[0]!, ctx),
      account: group.some((t) => accountSideId(t) !== accountSideId(group[0]!)),
    }
    looks.push(null, ...group.slice(1).map(() => look))
    start = end
  }
  return looks
}

/**
 * The one line of a compact row (§5). A description leads, followed by the
 * categories and tags unless the row `above` has the same tags of every kind
 * (`isContinuation`); without a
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
