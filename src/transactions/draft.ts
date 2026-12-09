// The transaction dialog's draft (docs/plans/2026-11-01-transaction-dialog-design.md §5–§8).
//
// The draft holds only what the user typed. Everything the dialog fills in by
// itself (the account, the price's currency, the second amount, the place,
// merchant, category and journey, the time) is derived from the draft and a
// context on every read (`resolveDraft`), so a rate or a position that arrives
// late can only fill what is still derived (decisions §2.3). A saved
// transaction opens as an edit draft with every field typed, and an edit draft
// derives nothing (§5). Pure and immutable: every edit returns a new draft.
import { momentFromWall, wallOf, type LocalMoment } from '@/db/LocalMoment'
import { moneyAmount, moneyToNumber, type MoneyAmount } from '@/db/MoneyAmount'
import { newShortId, type ShortId } from '@/db/shortId'
import type { Account, CategoryPart, Tag, TagDetailValues, TagKind, Transaction } from '@/db/types'
import { DEFAULT_LOCATION_RADIUS_METRES, noDetails } from '@/db/repositories/TagDetailsRepository'
import type { TagCreateInput } from '@/db/repositories/TagsRepository'
import type {
  NewTagInput,
  TransactionCreateInput,
  TransactionUpdateInput,
} from '@/db/repositories/TransactionsRepository'
import { sameNumber } from '@/db/repositories/transactionRules'
import { formatMoney } from '@/format/currency'
import { formatShortDate } from '@/format/date'
import { emptySplit, recompute, typeTotal, type Side } from '@/money/split'
import { effectiveCurrency } from '@/tags/journeys'
import { newTagLook } from '@/tags/look'
import {
  amountEdit,
  mainSide,
  other,
  PRICE_SIDE,
  sameAmount,
  savedSides,
  SIDES,
  zeroIn,
} from './draftAmounts'
import { splitView, type SplitView } from './draftSplit'
import { liveTag, transactionKind, type TransactionKind } from './rowModel'

/** A value the user typed (null inside included: "none"); null when not typed, and the app's value shows. */
export type UserValue<T> = { value: T } | null

/** A tag typed by name in the dialog; created on Save, with the transaction (§7). */
export interface NewTag {
  id: ShortId
  kind: TagKind
  name: string
}

/** One category's share of a split; an amount null where the user typed none. */
export interface DraftPart {
  key: string
  categoryId: ShortId
  amount: Record<Side, MoneyAmount | null>
}

export interface TransactionDraft {
  mode: 'new' | 'edit'
  kind: TransactionKind
  account: Record<Side, UserValue<ShortId | null>>
  /** The typed totals only. One currency is one amount, kept on the price side (a transfer's From). */
  amount: Record<Side, MoneyAmount | null>
  /** The world side's currency (expense: to, income: from). */
  priceCurrency: UserValue<string>
  category: UserValue<ShortId | null>
  /** A split: the parts stand for the category. An edit draft splits a row of 2+ parts. */
  split: boolean
  parts: DraftPart[]
  merchant: UserValue<ShortId | null>
  place: UserValue<ShortId | null>
  /** Kept on a transfer (hidden, saved as none) for switching back. */
  journey: UserValue<ShortId | null>
  tags: ShortId[]
  description: string
  when: UserValue<{ day: string; time: string }>
  /**
   * "No exact time": a date only, saved at `DATE_ONLY_TIME` of the day in `zone` with source
   * `date` (a saved date only keeps its moment while its day stays). `when` keeps the time shown
   * before it was ticked, which shows again when unticked.
   */
  dateOnly: boolean
  zone: string
  overrideDay: string | null
  position: { lat: number; lon: number } | null
  newTags: NewTag[]
  /**
   * The last amount edit (a total: key null; a part: its key) and the draft before it, for
   * "Undo last edit" (draftSplit.ts). `undo.undo` is always null. `hasChanges` and `toPatch`
   * ignore both.
   */
  lastEdit: { key: string | null; side: Side } | null
  undo: TransactionDraft | null
}

export interface DraftContext {
  accountsById: ReadonlyMap<ShortId, Account>
  tagsById: ReadonlyMap<ShortId, Tag>
  /** The tags store's detailsById. */
  details: ReadonlyMap<ShortId, TagDetailValues>
  /** The list's one account (statement mode), else null. */
  listAccountId: ShortId | null
  lastAccounts: Record<Side, ShortId | null>
  openedAt: LocalMoment
  today: string
  baseCurrency: string
  /** The place whose circle holds the position. */
  matchedPlace: ShortId | null
  /** The journey under way, while On a journey is on. */
  journey: ShortId | null
  /** The applied rate of `day` or the newest before it: to = from × rate. */
  rate(day: string, from: string, to: string): { rate: number; date: string } | null
}

/**
 * A field's value as the dialog shows it: typed, or derived with its source named. In an edit
 * draft every value shows as saved: typed, no source.
 */
export interface Shown<T> {
  value: T
  typed: boolean
  source: string | null
}

export type DraftField = 'account' | 'amount' | 'category' | 'parts'

/** The single-tag fields of the dialog. */
export type DraftTagField = 'category' | 'merchant' | 'place' | 'journey'

export interface ResolvedDraft {
  account: Record<Side, Shown<ShortId | null>>
  currency: Record<Side, string>
  /** The world's side, whose amount is the price; null on a transfer. */
  priceSide: Side | null
  /** The second amount's side: expense from, income to, transfer to. */
  second: Side
  /** The way back to derived is `priceCurrencyOffer`, picked in the currency's list. */
  priceCurrency: Shown<string>
  /**
   * The currency the price would follow (the journey's, else the account's, else the base),
   * typed over or not: picking it in the currency field follows it again. Null in an edit.
   */
  priceCurrencyOffer: string | null
  /** A value null is empty. */
  amount: Record<Side, Shown<MoneyAmount | null>>
  twoCurrencies: boolean
  rate: {
    /** The day's applied rate (new drafts only). */
    day: { rate: number; date: string } | null
    /** The day's rate as a source names it: "rate of 1 Nov" (new drafts with a day rate only). */
    source: string | null
    /** Price ÷ account amount (transfer: to ÷ from), once both are typed. */
    own: number | null
    /** The typed second amount over `dayAmount`, in percent to one decimal (new drafts only). */
    gapPercent: number | null
    /**
     * The second amount at the day's rate (new drafts only): what "Use the rate", offered while
     * the second amount is typed, brings back.
     */
    dayAmount: MoneyAmount | null
  }
  category: Shown<ShortId | null>
  merchant: Shown<ShortId | null>
  place: Shown<ShortId | null>
  journey: Shown<ShortId | null>
  when: Shown<{ day: string; time: string }>
  /** What Save writes as transaction_at. */
  moment: LocalMoment
  /** The split's parts, notes and gap fixes, while the category is split. */
  split: SplitView | null
  /**
   * What keeps Save from writing, first that applies; side: which account or amount (parts: the
   * side with the gap), null for a category.
   */
  blocked: { field: DraftField; side: Side | null; reason: string } | null
}

// --- sides (SIDES, PRICE_SIDE and mainSide are draftAmounts.ts's) ----------------------------

/** The sides that are the user's accounts, the kind's own account side first (decisions §2.8). */
export const ACCOUNT_SIDES: Record<TransactionKind, readonly Side[]> = {
  expense: ['from'],
  income: ['to'],
  transfer: ['from', 'to'],
}

/** The wall time a transaction with a date only is saved at (source `date`): noon, its day's middle. */
export const DATE_ONLY_TIME = '12:00'

/** The day whose rate a new draft's second amount uses: the transaction's, never after today. */
export function rateDayOf(day: string, today: string): string {
  return day < today ? day : today
}

function swapped<T>(r: Record<Side, T>): Record<Side, T> {
  return { from: r.to, to: r.from }
}

// --- making a draft ------------------------------------------------------------------------

export function newDraft(kind: TransactionKind, openedAt: LocalMoment): TransactionDraft {
  return {
    mode: 'new',
    kind,
    account: { from: null, to: null },
    amount: { from: null, to: null },
    priceCurrency: null,
    category: null,
    split: false,
    parts: [],
    merchant: null,
    place: null,
    journey: null,
    tags: [],
    description: '',
    when: null,
    dateOnly: false,
    zone: openedAt.zone,
    overrideDay: null,
    position: null,
    newTags: [],
    lastEdit: null,
    undo: null,
  }
}

/**
 * A transaction as an edit draft: every field typed, a row of 2+ parts as a split. A saved
 * `Transaction` is one (it has every field of the input); so is the transaction an import line
 * would make, which the dialog edits before it is kept for the import.
 */
export function draftFromInput(t: TransactionCreateInput): TransactionDraft {
  const kind = transactionKind(t)
  const priceSide = PRICE_SIDE[kind]
  const main = mainSide(kind)
  const sides = (from: MoneyAmount, to: MoneyAmount) => savedSides(from, to, main)
  const split = t.categories.length > 1
  return {
    mode: 'edit',
    kind,
    account: { from: { value: t.account_id__from }, to: { value: t.account_id__to } },
    amount: sides(t.amount__from, t.amount__to),
    priceCurrency:
      priceSide === null
        ? null
        : { value: (priceSide === 'from' ? t.amount__from : t.amount__to).currency },
    category: { value: split ? null : (t.categories[0]?.category_id ?? null) },
    split,
    parts: split
      ? t.categories.map((p) => ({
          key: p.category_id,
          categoryId: p.category_id,
          amount: sides(p.amount__from, p.amount__to),
        }))
      : [],
    merchant: { value: t.merchant_id ?? null },
    place: { value: t.location_id },
    journey: { value: t.journey_id ?? null },
    tags: [...t.tags],
    description: t.description__user ?? '',
    when: { value: wallOf(t.transaction_at) },
    dateOnly: t.transaction_at_source === 'date',
    zone: t.transaction_at.zone,
    overrideDay: t.date_override === null ? null : wallOf(t.date_override).day,
    position:
      t.location_lat !== null && t.location_lon !== null
        ? { lat: t.location_lat, lon: t.location_lon }
        : null,
    newTags: [],
    lastEdit: null,
    undo: null,
  }
}

// --- editing -------------------------------------------------------------------------------

/**
 * Another kind, keeping every value that still fits (§6.1). Expense ↔ income swaps the sides
 * (accounts, amounts, parts). To or from a transfer the sides stay, and the account that
 * stays is the expense's or income's own:
 * - to a transfer, a lone typed amount (one currency's one amount) moves onto that account;
 * - from a transfer, the other account goes, its side becomes the world's, and its amount is
 *   the price, in the currency it was typed in (a typed price currency); a lone amount on the
 *   account that stays moves there.
 * Amounts that both stay keep their sides, so nothing is relabelled. The last amount edit can no
 * longer be undone: its amounts were on the old sides.
 */
export function switchKind(d: TransactionDraft, kind: TransactionKind): TransactionDraft {
  if (kind === d.kind) return d
  const noUndo = { lastEdit: null, undo: null }
  if (kind !== 'transfer' && d.kind !== 'transfer') {
    return {
      ...d,
      ...noUndo,
      kind,
      account: swapped(d.account),
      amount: swapped(d.amount),
      parts: d.parts.map((p) => ({ ...p, amount: swapped(p.amount) })),
    }
  }
  if (kind === 'transfer') {
    const kept = ACCOUNT_SIDES[d.kind][0]!
    return { ...d, ...noUndo, kind, ...withLoneMoved(d, other(kept), kept) }
  }
  const kept = ACCOUNT_SIDES[kind][0]!
  const world = other(kept)
  const moved = withLoneMoved(d, kept, world)
  const price = moved.amount[world]
  return {
    ...d,
    ...noUndo,
    kind,
    account: { ...d.account, [world]: null },
    ...moved,
    priceCurrency: price === null ? d.priceCurrency : { value: price.currency },
  }
}

/** The amounts with a lone total typed on `from` moved to `to`, the parts' alike. */
function withLoneMoved(
  d: TransactionDraft,
  from: Side,
  to: Side,
): Pick<TransactionDraft, 'amount' | 'parts'> {
  if (d.amount[from] === null || d.amount[to] !== null) return { amount: d.amount, parts: d.parts }
  const move = (r: Record<Side, MoneyAmount | null>): Record<Side, MoneyAmount | null> =>
    r[from] !== null && r[to] === null
      ? ({ [from]: null, [to]: r[from] } as Record<Side, MoneyAmount | null>)
      : r
  return { amount: move(d.amount), parts: d.parts.map((p) => ({ ...p, amount: move(p.amount) })) }
}

export function setAccount(d: TransactionDraft, side: Side, id: ShortId | null): TransactionDraft {
  return { ...d, account: { ...d.account, [side]: { value: id } } }
}

/**
 * Types a total; null clears it, and the derived value (if any) shows again. In a new draft,
 * typing the price (a transfer's From) drops an amount typed on the other side in the same
 * currency. An amount edit (`amountEdit`): "Undo last edit" can take it back.
 *
 * Typing the price also pins its currency (Pavel, 2026-11-02): while the price's currency is still
 * derived, the one it shows (the amount's) becomes typed in the same edit, so another account or
 * a journey joined later leaves "123 EUR" as typed and makes the transaction two-currency. Clearing
 * the price keeps the currency; the way back is picking the derived one (`resetPriceCurrency`).
 */
export function typeAmount(
  d: TransactionDraft,
  side: Side,
  amount: MoneyAmount | null,
): TransactionDraft {
  const pins = amount !== null && side === PRICE_SIDE[d.kind] && d.priceCurrency === null
  return amountEdit(d, null, side, d.amount, amount, (typed) => ({
    ...d,
    amount: typed,
    ...(pins ? { priceCurrency: { value: amount.currency } } : {}),
  }))
}

export function resetAmount(d: TransactionDraft, side: Side): TransactionDraft {
  return typeAmount(d, side, null)
}

export function setPriceCurrency(d: TransactionDraft, code: string): TransactionDraft {
  return { ...d, priceCurrency: { value: code } }
}

export function resetPriceCurrency(d: TransactionDraft): TransactionDraft {
  return { ...d, priceCurrency: null }
}

export function setTag(
  d: TransactionDraft,
  field: DraftTagField,
  id: ShortId | null,
): TransactionDraft {
  return { ...d, [field]: { value: id } }
}

/** A new tag by name, pending until Save; the caller puts its id in a field. */
export function createTag(
  d: TransactionDraft,
  kind: TagKind,
  name: string,
): { draft: TransactionDraft; id: ShortId } {
  const id = newShortId()
  return { draft: { ...d, newTags: [...d.newTags, { id, kind, name }] }, id }
}

/**
 * The name a tag shows under in the dialog: a saved tag's own (as its picker holds it, merged or
 * deleted ones included), else a new one's made in this draft; null for an id neither knows.
 */
export function shownTagName(
  d: TransactionDraft,
  id: ShortId,
  tagsById: ReadonlyMap<ShortId, Tag>,
): string | null {
  return tagsById.get(id)?.name ?? d.newTags.find((t) => t.id === id)?.name ?? null
}

export function setWhen(
  d: TransactionDraft,
  when: { day: string; time: string },
): TransactionDraft {
  return { ...d, when: { value: when } }
}

/**
 * Ticks or unticks "No exact time". Unticked, the time comes back typed: what `when` held, else
 * `shown` (the day and time the dialog shows), so Save stamps it `typed`.
 */
export function setDateOnly(
  d: TransactionDraft,
  on: boolean,
  shown: { day: string; time: string },
): TransactionDraft {
  if (on) return { ...d, dateOnly: true }
  return { ...d, dateOnly: false, when: { value: d.when?.value ?? shown } }
}

export function setOverride(d: TransactionDraft, day: string | null): TransactionDraft {
  return { ...d, overrideDay: day }
}

export function setTags(d: TransactionDraft, ids: readonly ShortId[]): TransactionDraft {
  return { ...d, tags: [...ids] }
}

export function setDescription(d: TransactionDraft, text: string): TransactionDraft {
  return { ...d, description: text }
}

export function setPosition(
  d: TransactionDraft,
  position: { lat: number; lon: number } | null,
): TransactionDraft {
  return { ...d, position }
}

// --- resolving -----------------------------------------------------------------------------

type Derived<T> = { value: T; source: string } | null

function typedValue<T>(value: T | null): UserValue<T> {
  return value === null ? null : { value }
}

/** `empty` shows when nothing is typed or derived (in an edit draft: when nothing is typed). */
function shown<T>(derive: boolean, typed: UserValue<T>, derived: Derived<T>, empty: T): Shown<T> {
  if (!derive) return { value: typed === null ? empty : typed.value, typed: true, source: null }
  if (typed !== null) return { value: typed.value, typed: true, source: null }
  if (derived !== null) return { value: derived.value, typed: false, source: derived.source }
  return { value: empty, typed: false, source: null }
}

function usableAccount(id: ShortId, ctx: DraftContext): boolean {
  const account = ctx.accountsById.get(id)
  return (
    account !== undefined && account.archived_at_utc === null && account.deleted_at_utc === null
  )
}

/** The account a new draft fills in on `side`: the list's (the kind's own side), else the last used; never `avoid`. */
function accountOffer(
  kind: TransactionKind,
  side: Side,
  ctx: DraftContext,
  avoid: ShortId | null,
): Derived<ShortId | null> {
  const offers: [ShortId | null, string][] = [
    ...(ACCOUNT_SIDES[kind][0] === side
      ? [[ctx.listAccountId, "the list's account"] as [ShortId | null, string]]
      : []),
    [ctx.lastAccounts[side], 'last used'],
  ]
  for (const [id, source] of offers) {
    if (id !== null && id !== avoid && usableAccount(id, ctx)) return { value: id, source }
  }
  return null
}

function accountCurrency(id: ShortId | null, ctx: DraftContext): string | null {
  return id === null ? null : (ctx.accountsById.get(id)?.balance.currency ?? null)
}

/** A live, unarchived tag of `kind` (a merged one: the tag it went into), offered with `source`. */
function tagOffer(
  id: ShortId | null,
  kind: TagKind,
  ctx: DraftContext,
  source: string,
): Derived<ShortId | null> {
  const tag = liveTag(id, ctx.tagsById)
  return tag && tag.kind === kind && tag.archived_at_utc === null ? { value: tag.id, source } : null
}

/**
 * A typed amount as it stands on its side now. The price keeps its digits in the side's
 * currency, wherever that came from; an account side's counts only in its account's currency.
 */
function fit(
  amount: MoneyAmount | null,
  side: Side,
  priceSide: Side | null,
  currency: string,
): MoneyAmount | null {
  if (amount === null || amount.currency === currency) return amount
  return side === priceSide ? moneyAmount(amount.value, amount.scale, currency) : null
}

/**
 * Both sides' typed amounts as they stand. One currency is one amount on both sides, except
 * in an edit draft with both sides typed: a saved fee (100.00 € → 99.50 €) shows as saved.
 */
function typedSides(
  amount: Record<Side, MoneyAmount | null>,
  currency: Record<Side, string>,
  priceSide: Side | null,
  mode: TransactionDraft['mode'],
): Record<Side, MoneyAmount | null> {
  const typed = {
    from: fit(amount.from, 'from', priceSide, currency.from),
    to: fit(amount.to, 'to', priceSide, currency.to),
  }
  if (currency.from !== currency.to) return typed
  if (mode === 'edit' && typed.from !== null && typed.to !== null) return typed
  const main = priceSide ?? 'from'
  const one = typed[main] ?? typed[other(main)]
  return { from: one, to: one }
}

/** The other side of `amount` (typed on `side`) at `rate`, as the split calculator rounds it. */
function atRate(
  amount: MoneyAmount,
  side: Side,
  currency: Record<Side, string>,
  rate: number,
): MoneyAmount {
  const state = typeTotal(emptySplit(currency.from, currency.to), side, amount)
  return recompute(state, rate).state.total[other(side)]
}

function usableRate(
  rate: { rate: number; date: string } | null,
): { rate: number; date: string } | null {
  return rate !== null && Number.isFinite(rate.rate) && rate.rate > 0 ? rate : null
}

export function resolveDraft(d: TransactionDraft, ctx: DraftContext): ResolvedDraft {
  const derive = d.mode === 'new'
  const kind = d.kind
  const priceSide = PRICE_SIDE[kind]
  const main = mainSide(kind)
  const second = other(main)
  const accountSides = ACCOUNT_SIDES[kind]

  // Accounts. A transfer's two sides never get the same account by themselves.
  const noAccount = shown<ShortId | null>(derive, null, null, null)
  const typedTo = kind === 'transfer' ? (d.account.to?.value ?? null) : null
  const fromAccount = accountSides.includes('from')
    ? shown(derive, d.account.from, derive ? accountOffer(kind, 'from', ctx, typedTo) : null, null)
    : noAccount
  const avoidTo = kind === 'transfer' ? fromAccount.value : null
  const toAccount = accountSides.includes('to')
    ? shown(derive, d.account.to, derive ? accountOffer(kind, 'to', ctx, avoidTo) : null, null)
    : noAccount
  const account = { from: fromAccount, to: toAccount }

  // Tags: the place from the position (a new expense), the merchant from the place, the
  // category from the merchant, the journey under way (not on a transfer).
  const place = shown(
    derive,
    d.place,
    derive && kind === 'expense'
      ? tagOffer(ctx.matchedPlace, 'location', ctx, 'from your position')
      : null,
    null,
  )
  const placeMerchant =
    place.value === null ? null : (ctx.details.get(place.value)?.merchant_id ?? null)
  const merchant = shown(
    derive,
    d.merchant,
    derive ? tagOffer(placeMerchant, 'merchant', ctx, 'from the place') : null,
    null,
  )
  const merchantTag = merchant.value === null ? undefined : ctx.tagsById.get(merchant.value)
  const defaultCategory =
    merchant.value === null ? null : (ctx.details.get(merchant.value)?.default_category_id ?? null)
  const category = shown(
    derive,
    d.category,
    derive && !d.split && merchantTag
      ? tagOffer(defaultCategory, 'category', ctx, `${merchantTag.name}'s default`)
      : null,
    null,
  )
  const journey =
    kind === 'transfer'
      ? shown<ShortId | null>(derive, null, null, null)
      : shown(
          derive,
          d.journey,
          derive ? tagOffer(ctx.journey, 'journey', ctx, 'under way') : null,
          null,
        )

  // Currencies. The price's: typed, else the journey's, else the account's, else the base.
  const journeyTag = derive ? liveTag(journey.value, ctx.tagsById) : undefined
  const journeyCurrency = journeyTag
    ? effectiveCurrency(journeyTag, ctx.tagsById, ctx.details).currency
    : null
  const ownAccountCurrency = accountCurrency(account[accountSides[0]!].value, ctx)
  const priceOffer: NonNullable<Derived<string>> =
    journeyTag && journeyCurrency !== null
      ? { value: journeyCurrency, source: `from ${journeyTag.name}` }
      : ownAccountCurrency !== null
        ? { value: ownAccountCurrency, source: "the account's currency" }
        : { value: ctx.baseCurrency, source: 'the base currency' }
  const priceCurrency = shown(derive, d.priceCurrency, priceOffer, priceOffer.value)
  // An account side's: its account's; with no account known (none picked yet) the currency of
  // the amount typed there, so it is not dropped, else the base.
  const currency = {} as Record<Side, string>
  for (const side of SIDES) {
    currency[side] =
      side === priceSide
        ? priceCurrency.value
        : (accountCurrency(account[side].value, ctx) ??
          d.amount[side]?.currency ??
          ctx.baseCurrency)
  }
  const twoCurrencies = currency.from !== currency.to

  // When.
  const now = wallOf(ctx.openedAt)
  const when = shown(derive, d.when, { value: now, source: 'now' }, now)
  const moment = d.dateOnly
    ? momentFromWall(when.value.day, DATE_ONLY_TIME, d.zone)
    : derive && d.when === null
      ? ctx.openedAt
      : momentFromWall(when.value.day, when.value.time, d.zone)
  const rateDay = rateDayOf(when.value.day, ctx.today)

  // Amounts. One currency: one amount, never through a rate. Two: an untyped side at the
  // day's rate, in a new draft.
  const typed = typedSides(d.amount, currency, priceSide, d.mode)
  const rate: ResolvedDraft['rate'] = {
    day: null,
    source: null,
    own: null,
    gapPercent: null,
    dayAmount: null,
  }
  let amount: Record<Side, Shown<MoneyAmount | null>>
  if (!twoCurrencies) {
    amount = {
      from: shown<MoneyAmount | null>(derive, typedValue(typed.from), null, null),
      to: shown<MoneyAmount | null>(derive, typedValue(typed.to), null, null),
    }
  } else {
    const day = derive ? usableRate(ctx.rate(rateDay, currency.from, currency.to)) : null
    const source = day && `rate of ${formatShortDate(day.date, ctx.today)}`
    /** The side opposite `side`, from the amount typed on `side` at the day's rate. */
    const offerFrom = (side: Side): Derived<MoneyAmount | null> => {
      const typedHere = typed[side]
      return day && source && typedHere
        ? { value: atRate(typedHere, side, currency, day.rate), source }
        : null
    }
    amount = {
      from: shown(derive, typedValue(typed.from), offerFrom('to'), null),
      to: shown(derive, typedValue(typed.to), offerFrom('from'), null),
    }
    rate.day = day
    rate.source = source
    rate.dayAmount = offerFrom(main)?.value ?? null
    const [over, under] = priceSide === null ? [typed.to, typed.from] : [typed[main], typed[second]]
    if (over && under && under.value !== 0) rate.own = moneyToNumber(over) / moneyToNumber(under)
    const typedSecond = typed[second]
    if (typedSecond && rate.dayAmount && rate.dayAmount.value !== 0) {
      const gap = moneyToNumber(typedSecond) / moneyToNumber(rate.dayAmount) - 1
      rate.gapPercent = Math.round(gap * 1000) / 10 + 0 // + 0: never −0
    }
  }

  // The split: each part's typed amounts as they stand, like the totals'; the rest derived.
  const split = d.split
    ? splitView({
        parts: d.parts.map((p) => ({
          key: p.key,
          categoryId: p.categoryId,
          typed: typedSides(p.amount, currency, priceSide, d.mode),
        })),
        totals: { from: amount.from.value, to: amount.to.value },
        currency,
        main,
        twoCurrencies,
        derive,
        lastEditKey: d.lastEdit?.key ?? null,
        nameOf: (id) => shownTagName(d, id, ctx.tagsById) ?? id,
      })
    : null

  return {
    account,
    currency,
    priceSide,
    second,
    priceCurrency,
    priceCurrencyOffer: derive ? priceOffer.value : null,
    amount,
    twoCurrencies,
    rate,
    category,
    merchant,
    place,
    journey,
    when,
    moment,
    split,
    blocked: blockedBy(d, account, amount, currency, category.value, split),
  }
}

function blockedBy(
  d: TransactionDraft,
  account: Record<Side, Shown<ShortId | null>>,
  amount: Record<Side, Shown<MoneyAmount | null>>,
  currency: Record<Side, string>,
  category: ShortId | null,
  split: SplitView | null,
): ResolvedDraft['blocked'] {
  const transfer = d.kind === 'transfer'
  for (const side of ACCOUNT_SIDES[d.kind]) {
    if (account[side].value !== null) continue
    const reason = !transfer
      ? 'Pick an account to save'
      : `Pick the account to transfer ${side === 'from' ? 'from' : 'to'}`
    return { field: 'account', side, reason }
  }
  if (transfer && account.from.value === account.to.value) {
    return { field: 'account', side: 'to', reason: 'Pick two different accounts' }
  }
  const main = mainSide(d.kind)
  const second = other(main)
  if (amount[main].value === null) {
    return { field: 'amount', side: main, reason: 'Type the amount to save' }
  }
  if (amount[second].value === null) {
    return {
      field: 'amount',
      side: second,
      reason: `Type the amount in ${currency[second]} to save`,
    }
  }
  if (split === null ? category === null : split.parts.length === 0) {
    return { field: 'category', side: null, reason: 'Pick a category to save' }
  }
  const gap = split?.notes.find((n) => n.kind === 'gap')
  if (split && gap?.kind === 'gap') {
    return {
      field: 'parts',
      side: gap.side,
      reason: `Parts must add up to ${formatMoney(split.total[gap.side])}`,
    }
  }
  return null
}

// --- changes -------------------------------------------------------------------------------

/**
 * Whether closing would lose anything. New: only what the user typed counts, never a
 * pre-filled value. Edit: `toPatch` would not be empty (the same comparison), or a total or
 * the categories cannot be written yet (an amount or the category cleared).
 */
export function hasChanges(
  d: TransactionDraft,
  r: ResolvedDraft,
  stored: Transaction | null,
): boolean {
  if (d.mode === 'new' || stored === null) return typedAnything(d)
  const { patch, complete } = editPatch(d, r, stored)
  return !complete || Object.keys(patch).length > 0
}

function typedAnything(d: TransactionDraft): boolean {
  return (
    SIDES.some((side) => d.account[side] !== null || d.amount[side] !== null) ||
    d.priceCurrency !== null ||
    d.category !== null ||
    d.split ||
    d.parts.length > 0 ||
    d.merchant !== null ||
    d.place !== null ||
    d.journey !== null ||
    d.tags.length > 0 ||
    d.description !== '' ||
    d.when !== null ||
    d.dateOnly ||
    d.overrideDay !== null
  )
}

function sameIds(a: readonly ShortId[], b: readonly ShortId[]): boolean {
  return a.length === b.length && a.every((x, i) => x === b[i])
}

function sameWall(
  a: { day: string; time: string } | null,
  b: { day: string; time: string } | null,
): boolean {
  if (a === null || b === null) return a === b
  return a.day === b.day && a.time === b.time
}

/** The wall clock Save writes: the one shown, or with a date only, `DATE_ONLY_TIME` of its day. */
function savedWall(d: TransactionDraft, r: ResolvedDraft): { day: string; time: string } {
  return d.dateOnly ? { day: r.when.value.day, time: DATE_ONLY_TIME } : r.when.value
}

/**
 * Whether Save would leave `saved`'s moment as it is: the same wall clock to the minute; with a
 * date only on both, the same day (a date only from a statement may keep the bank's booking time,
 * 00:00 UTC, which only a new day turns into noon).
 */
function sameSaved(
  d: TransactionDraft,
  r: ResolvedDraft,
  saved: Pick<TransactionCreateInput, 'transaction_at' | 'transaction_at_source'>,
): boolean {
  const wall = wallOf(saved.transaction_at)
  if (d.dateOnly && saved.transaction_at_source === 'date') return r.when.value.day === wall.day
  return sameWall(savedWall(d, r), wall)
}

/** Where a time the dialog writes came from: a date only, else typed. */
const editedSource = (d: TransactionDraft) => (d.dateOnly ? 'date' : 'typed')

// --- saving --------------------------------------------------------------------------------

const NO_CATEGORIES =
  'The transaction cannot be saved yet: no category, or parts that do not add up'

/** The totals Save writes; throws while something blocks it. */
function savedTotals(r: ResolvedDraft): Record<Side, MoneyAmount> {
  const from = r.amount.from.value
  const to = r.amount.to.value
  if (r.blocked !== null || from === null || to === null) {
    throw new Error(
      `The transaction cannot be saved yet: ${r.blocked?.reason ?? 'an amount is missing'}`,
    )
  }
  return { from, to }
}

/**
 * One category takes both totals, and so does a split of one part; a split of more writes its
 * parts as `r.split` shows them, derived ones at their full precision, an empty side (an edit's
 * part not typed there) as the zero it counts as. Null while it cannot be written: no category,
 * or parts that do not add up.
 */
function categoriesOf(r: ResolvedDraft, totals: Record<Side, MoneyAmount>): CategoryPart[] | null {
  const whole = (category: ShortId): CategoryPart[] => [
    { category_id: category, amount__from: totals.from, amount__to: totals.to },
  ]
  if (r.split === null) return r.category.value === null ? null : whole(r.category.value)
  const { parts, notes } = r.split
  if (parts.length === 0 || notes.some((n) => n.kind === 'gap')) return null
  if (parts.length === 1) return whole(parts[0]!.categoryId)
  return parts.map((p) => ({
    category_id: p.categoryId,
    amount__from: p.amount.from.value ?? zeroIn(r.currency.from),
    amount__to: p.amount.to.value ?? zeroIn(r.currency.to),
  }))
}

/** The same number in the same currency, whatever the scales (100.00 € and 100.000000 €). */
const sameInCurrency = (a: MoneyAmount, b: MoneyAmount) =>
  a.currency === b.currency && sameNumber(a, b)

/**
 * Whether two lists of parts say the same, part by part: amounts compared as numbers, so a part
 * stored at another scale than the totals (a Tags-page merge or sync's tag repair sums two parts
 * at the larger scale: 100.000000 € of 100.00 €) is no change. The totals keep their scale.
 */
function sameCategories(a: readonly CategoryPart[], b: readonly CategoryPart[]): boolean {
  return (
    a.length === b.length &&
    a.every((p, i) => {
      const s = b[i]!
      return (
        p.category_id === s.category_id &&
        sameInCurrency(p.amount__from, s.amount__from) &&
        sameInCurrency(p.amount__to, s.amount__to)
      )
    })
  )
}

/** The override day at the transaction's wall time, in its zone (Plan's call, §11). */
function overrideAt(day: string | null, moment: LocalMoment): LocalMoment | null {
  return day === null ? null : momentFromWall(day, wallOf(moment).time, moment.zone)
}

function descriptionOf(d: TransactionDraft): string | null {
  return d.description === '' ? null : d.description
}

/** The one category a new merchant takes as its default: none in a split of several. */
function singleCategory(d: TransactionDraft, r: ResolvedDraft): ShortId | null {
  if (!d.split) return r.category.value
  return d.parts.length === 1 ? d.parts[0]!.categoryId : null
}

/**
 * The new tags the row refers to, top level with their kind's look (§7): a place takes the
 * position and the merchant, a merchant the category when there is a single one.
 */
function newTagsOf(d: TransactionDraft, r: ResolvedDraft): NewTagInput[] {
  const used = new Set<ShortId | null>([
    ...(d.split ? d.parts.map((p) => p.categoryId) : [r.category.value]),
    r.merchant.value,
    r.place.value,
    r.journey.value,
    ...d.tags,
  ])
  return d.newTags
    .filter((t) => used.has(t.id))
    .map((t) => {
      const input: TagCreateInput = {
        kind: t.kind,
        name: t.name,
        parent_id: null,
        ...newTagLook(t.kind),
      }
      // A category created on an income is where earnings go (stored, not derived: a call).
      if (t.kind === 'category' && d.kind === 'income') input.is_income = true
      if (t.kind === 'location') {
        input.details = {
          ...noDetails(),
          // Rounded already, as the fix came (`useGeolocation`).
          position: d.position && { latitude: d.position.lat, longitude: d.position.lon },
          merchant_id: r.merchant.value,
          radius_metres: DEFAULT_LOCATION_RADIUS_METRES,
        }
      } else if (t.kind === 'merchant') {
        input.details = { ...noDetails(), default_category_id: singleCategory(d, r) }
      }
      return { id: t.id, input }
    })
}

/**
 * Whether two drafts say the same: every value, the new tags and the parts, never the undo trail
 * (`lastEdit`, `undo`). What "Discard your changes?" asks of an imported line, which opens as an
 * edit draft with every field typed, so nothing counts as typed there.
 */
export function sameDraft(a: TransactionDraft, b: TransactionDraft): boolean {
  const plain = (d: TransactionDraft) => JSON.stringify({ ...d, lastEdit: null, undo: null })
  return plain(a) === plain(b)
}

/**
 * An imported line's draft as the edit kept for it (`KeptEdit.input`): what `toCreate` writes,
 * except that a clock, a day it is accounted for and a note left as they were stay the line's own
 * (its seconds, where the time came from, what the import read); a typed one is stamped `typed`,
 * and one with a date only ("No exact time", ticked or unticked unlike the line) `date`.
 */
export function toKeptEdit(
  d: TransactionDraft,
  r: ResolvedDraft,
  line: TransactionCreateInput,
): { input: TransactionCreateInput; newTags: NewTagInput[] } {
  const made = toCreate(d, r)
  const input: TransactionCreateInput = { ...made.input }
  if (
    d.dateOnly === (line.transaction_at_source === 'date') &&
    sameSaved(d, r, line) &&
    r.moment.zone === line.transaction_at.zone
  ) {
    input.transaction_at = line.transaction_at
    input.transaction_at_source = line.transaction_at_source ?? null
  } else {
    input.transaction_at_source = editedSource(d)
  }
  const lineOverride = line.date_override === null ? null : wallOf(line.date_override).day
  if (d.overrideDay === lineOverride) input.date_override = line.date_override
  if (line.description__auto !== undefined) input.description__auto = line.description__auto
  return { input, newTags: made.newTags }
}

/** A new draft as the row Save creates, with its new tags; throws while something blocks it. */
export function toCreate(
  d: TransactionDraft,
  r: ResolvedDraft,
): { input: TransactionCreateInput; newTags: NewTagInput[] } {
  const totals = savedTotals(r)
  const categories = categoriesOf(r, totals)
  if (categories === null) throw new Error(NO_CATEGORIES)
  const expense = d.kind === 'expense'
  return {
    input: {
      account_id__from: r.account.from.value,
      account_id__to: r.account.to.value,
      amount__from: totals.from,
      amount__to: totals.to,
      transaction_at: r.moment,
      transaction_at_source: d.dateOnly ? 'date' : r.when.typed ? 'typed' : 'now',
      date_override: overrideAt(d.overrideDay, r.moment),
      tags: [...d.tags],
      categories,
      merchant_id: r.merchant.value,
      location_lat: expense ? (d.position?.lat ?? null) : null,
      location_lon: expense ? (d.position?.lon ?? null) : null,
      location_id: r.place.value,
      journey_id: r.journey.value,
      description__user: descriptionOf(d),
    },
    newTags: newTagsOf(d, r),
  }
}

/**
 * An edit draft as the fields that differ from `stored` ({} when none), with its new tags;
 * throws while something blocks it.
 */
export function toPatch(
  d: TransactionDraft,
  r: ResolvedDraft,
  stored: Transaction,
): { patch: TransactionUpdateInput; newTags: NewTagInput[] } {
  savedTotals(r)
  const { patch, complete } = editPatch(d, r, stored)
  if (!complete) throw new Error(NO_CATEGORIES)
  return { patch, newTags: newTagsOf(d, r) }
}

/**
 * The fields of an edit draft that differ from `stored`: what `toPatch` writes and what
 * `hasChanges` asks about. The time is left out while its wall clock is the stored one
 * (seconds and zone stay) and "No exact time" is as stored; a changed one is stamped `typed`, or
 * `date` with a date only (ticking alone writes the noon and `date`, unticking alone `typed`); the override while its day is, a saved transfer's journey while
 * it stays a transfer (the dialog shows none there); the position never changes in an edit.
 * Not complete while a total or the categories cannot be written; those are left out.
 */
function editPatch(
  d: TransactionDraft,
  r: ResolvedDraft,
  stored: Transaction,
): { patch: TransactionUpdateInput; complete: boolean } {
  const patch: TransactionUpdateInput = {}
  let complete = true
  if (r.account.from.value !== stored.account_id__from)
    patch.account_id__from = r.account.from.value
  if (r.account.to.value !== stored.account_id__to) patch.account_id__to = r.account.to.value
  const from = r.amount.from.value
  const to = r.amount.to.value
  if (from === null || to === null) {
    complete = false
  } else {
    if (!sameAmount(from, stored.amount__from)) patch.amount__from = from
    if (!sameAmount(to, stored.amount__to)) patch.amount__to = to
    const categories = categoriesOf(r, { from, to })
    if (categories === null) complete = false
    else if (!sameCategories(categories, stored.categories)) patch.categories = categories
  }
  const wallChanged = !sameSaved(d, r, stored)
  if (wallChanged) patch.transaction_at = r.moment
  const source = editedSource(d)
  if (
    (wallChanged || d.dateOnly !== (stored.transaction_at_source === 'date')) &&
    source !== stored.transaction_at_source
  ) {
    patch.transaction_at_source = source
  }
  const storedOverride = stored.date_override === null ? null : wallOf(stored.date_override).day
  if (d.overrideDay !== storedOverride) patch.date_override = overrideAt(d.overrideDay, r.moment)
  if (!sameIds(d.tags, stored.tags)) patch.tags = [...d.tags]
  if (r.merchant.value !== stored.merchant_id) patch.merchant_id = r.merchant.value
  if (r.place.value !== stored.location_id) patch.location_id = r.place.value
  const staysTransfer = d.kind === 'transfer' && transactionKind(stored) === 'transfer'
  if (!staysTransfer && r.journey.value !== stored.journey_id) patch.journey_id = r.journey.value
  const description = descriptionOf(d)
  if (description !== stored.description__user) patch.description__user = description
  return { patch, complete }
}
