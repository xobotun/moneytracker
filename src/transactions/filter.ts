import type { LocationQuery } from 'vue-router'
import type { TagMatch, TransactionListFilter } from '@/db/repositories/TransactionsRepository'
import { asShortId, type ShortId } from '@/db/shortId'
import type { Account, Tag, TagKind, Transaction } from '@/db/types'
import type { UUID } from '@/db/uuid'
import { isCalendarDate } from '@/money/dates'
import { foldSearch, mergedNamesByTag } from '@/tags/otherNames'
import { subtreesOf } from '@/tags/subtrees'
import { liveTag } from './rowModel'

/** The tag kinds the list filters by, each its own picker, in the Filter panel's order. */
export const FILTER_KINDS: readonly TagKind[] = [
  'category',
  'merchant',
  'location',
  'journey',
  'tag',
]

/** The singular name of a kind: its picker's label and the start of its chips ("Category: Food"). */
export const KIND_TITLES: Readonly<Record<TagKind, string>> = {
  category: 'Category',
  merchant: 'Merchant',
  location: 'Location',
  journey: 'Journey',
  tag: 'Tag',
}

/** An account as the filter's picker and chips name it: archived ones marked (their history still matters). */
export function filterAccountLabel(a: Account): string {
  return a.archived_at_utc === null ? a.name : `${a.name} (archived)`
}

/**
 * What the list's filter bar holds; it lives in the URL (`FILTER_PARAMS`).
 * Within the accounts, and within one kind of tag, any of the picked ones
 * will do (OR); the accounts, every kind with a pick and the search must all
 * match (AND): (category A or B) and (journey J).
 */
export interface ListFilterState {
  /** Rows with a leg on any of them. Exactly one makes the list its statement (`statementAccountId`). */
  accountIds: readonly ShortId[]
  /** Per kind, the tags picked, each standing for itself and its sub-tags. */
  tagIds: Readonly<Record<TagKind, readonly ShortId[]>>
  q: string
  /**
   * The stamp of an import (`CommitResult.stamp`, an ISO instant): only the rows its lines wrote or
   * added to. Set by the import's result ("Show these in Transactions"); no picker sets it, its chip
   * clears it. It narrows the list like the rest (AND).
   */
  importedAt: string | null
}

export const EMPTY_FILTER: ListFilterState = {
  accountIds: [],
  tagIds: { category: [], merchant: [], location: [], journey: [], tag: [] },
  q: '',
  importedAt: null,
}

/**
 * The URL parameters of the filters: the accounts, one per tag kind (named
 * after it: `tag` holds the plain tags), each a comma-separated list of ids
 * (`?category=a1,b2&journey=c3`), and the search. Before the kinds had their
 * own, `tag` held one tag of any kind: `repairFilter` reads such a link.
 */
export const FILTER_PARAMS = ['account', ...FILTER_KINDS, 'q', 'imported'] as const

/**
 * The URL parameter of Jump to a date: the day ('YYYY-MM-DD') the list was
 * moved to. It filters nothing, so it is no part of the filter state.
 */
export const JUMP_PARAM = 'at'

function first(query: LocationQuery, key: string): string {
  const value = query[key]
  const text = Array.isArray(value) ? value[0] : value
  return text ?? ''
}

/** The ids of a parameter, comma-separated (or repeated), each once, in order. */
function idsOf(query: LocationQuery, key: string): ShortId[] {
  const value = query[key]
  const texts = Array.isArray(value) ? value : [value]
  const ids = texts.flatMap((text) => (text ?? '').split(',')).filter((id) => id !== '')
  return [...new Set(ids)].map(asShortId)
}

export function filterFromQuery(query: LocationQuery): ListFilterState {
  const tagIds: Record<TagKind, readonly ShortId[]> = { ...EMPTY_FILTER.tagIds }
  for (const kind of FILTER_KINDS) tagIds[kind] = idsOf(query, kind)
  return {
    accountIds: idsOf(query, 'account'),
    tagIds,
    q: first(query, 'q'),
    importedAt: importedFromQuery(query),
  }
}

/** The import stamp of `imported=`: an ISO instant as an import writes it; anything else is no filter. */
function importedFromQuery(query: LocationQuery): string | null {
  const stamp = first(query, 'imported')
  const at = new Date(stamp)
  return stamp !== '' && !Number.isNaN(at.getTime()) && at.toISOString() === stamp ? stamp : null
}

/** The state as URL query parameters; empty values are left out. */
export function filterToQuery(state: ListFilterState): Record<string, string> {
  const query: Record<string, string> = {}
  if (state.accountIds.length > 0) query.account = state.accountIds.join(',')
  for (const kind of FILTER_KINDS) {
    if (state.tagIds[kind].length > 0) query[kind] = state.tagIds[kind].join(',')
  }
  if (state.q !== '') query.q = state.q
  if (state.importedAt !== null) query.imported = state.importedAt
  return query
}

/** The day jumped to (`JUMP_PARAM`), or null when there is none or it is no calendar date. */
export function jumpFromQuery(query: LocationQuery): string | null {
  const day = first(query, JUMP_PARAM)
  return isCalendarDate(day) ? day : null
}

/**
 * Where a jump to `day` moves the list: that day when it is before `today`;
 * else null — today's list, the days after today in the future block (no jump).
 */
export function jumpTarget(day: string | null, today: string): string | null {
  return day !== null && day < today ? day : null
}

/**
 * The account the list is the statement of (§6: its order, running balances,
 * day ends, header): the one picked. Null with none or several, which show
 * the usual all-accounts list. Everything that differs in statement mode
 * asks this.
 */
export function statementAccountId(state: ListFilterState): ShortId | null {
  return state.accountIds.length === 1 ? state.accountIds[0]! : null
}

/** The one tag of `kind` the list is filtered to; null with none or several (TXN-03.16, TXN-03.17). */
export function singleTagId(state: ListFilterState, kind: TagKind): ShortId | null {
  return state.tagIds[kind].length === 1 ? state.tagIds[kind][0]! : null
}

/** The filters the "Filter" button counts: every account and tag picked; the search box is not one of them. */
export function activeFilterCount(state: ListFilterState): number {
  return FILTER_KINDS.reduce((n, kind) => n + state.tagIds[kind].length, state.accountIds.length)
}

/**
 * `state` as the URL should hold it, every id put right: a merged tag
 * becomes the live tag it went into; a tag goes under its own kind's
 * parameter (an old `tag` link named a tag of any kind); a deleted tag, an
 * unknown id or an account that is not there is dropped (no chip should
 * claim a filter that does nothing); each id is kept once, in its first place.
 */
export function repairFilter(
  state: ListFilterState,
  tagsById: ReadonlyMap<ShortId, Tag>,
  accountsById: ReadonlyMap<ShortId, unknown>,
): ListFilterState {
  const tagIds: Record<TagKind, ShortId[]> = {
    category: [],
    merchant: [],
    location: [],
    journey: [],
    tag: [],
  }
  for (const kind of FILTER_KINDS) {
    for (const id of state.tagIds[kind]) {
      const live = liveTag(id, tagsById)
      if (live && !tagIds[live.kind].includes(live.id)) tagIds[live.kind].push(live.id)
    }
  }
  const accountIds = [...new Set(state.accountIds)].filter((id) => accountsById.has(id))
  return { accountIds, tagIds, q: state.q, importedAt: state.importedAt }
}

/** The tags `ids` that are known, each with its sub-tags, every id once. */
function withSubtrees(ids: readonly ShortId[], tags: readonly Tag[]): ShortId[] {
  const subtrees = subtreesOf(tags)
  const all = new Set<ShortId>()
  for (const id of ids) {
    if (subtrees.kindOf(id) === null) continue
    for (const sub of subtrees.live(id)) all.add(sub)
  }
  return [...all]
}

/**
 * The repository filter for `state`: the accounts picked, and for each kind
 * with a pick the ids of every tag picked in it with its sub-tags. The
 * search finds descriptions containing the query and live tags whose own
 * names match it (not their sub-tags), and is left out for a blank query.
 * `fromDay` / `afterDay` are the list's own.
 */
export function toListFilter(
  state: ListFilterState,
  tags: readonly Tag[],
  descriptions: readonly { id: UUID; description: string }[],
): TransactionListFilter {
  const filter: TransactionListFilter = {}
  if (state.accountIds.length > 0) filter.accountIds = state.accountIds
  if (state.importedAt !== null) filter.importedAt = state.importedAt
  const picked: Partial<Record<TagKind, ShortId[]>> = {}
  for (const kind of FILTER_KINDS) {
    const ids = withSubtrees(state.tagIds[kind], tags)
    if (ids.length > 0) picked[kind] = ids
  }
  if (Object.keys(picked).length > 0) filter.tags = picked
  const query = state.q.trim()
  if (query !== '') {
    const folded = foldSearch(query)
    const merged = mergedNamesByTag(tags)
    const byKind = new Map<TagKind, ShortId[]>()
    for (const t of tags) {
      if (
        t.deleted_at_utc !== null ||
        ![t.name, ...t.synonyms, ...(merged.get(t.id) ?? [])].some((n) =>
          foldSearch(n).includes(folded),
        )
      )
        continue
      byKind.set(t.kind, [...(byKind.get(t.kind) ?? []), t.id])
    }
    filter.search = {
      ids: descriptions.filter((d) => foldSearch(d.description).includes(folded)).map((d) => d.id),
      tags: [...byKind].map(([kind, ids]) => ({ kind, ids })),
    }
  }
  return filter
}

/** The categories picked, with their sub-categories (the parts of a transaction to show), else null. */
export function focusCategories(
  state: ListFilterState,
  tags: readonly Tag[],
): ReadonlySet<ShortId> | null {
  const ids = withSubtrees(state.tagIds.category, tags)
  return ids.length > 0 ? new Set(ids) : null
}

/**
 * Whether `t` carries one of `match.ids` as a tag of its kind: a category
 * part, the merchant, location or journey, or a plain tag. The repository's
 * `tagMatchSql`, for a row held in memory.
 */
function carriesTag(t: Transaction, match: TagMatch): boolean {
  const ids = match.ids
  switch (match.kind) {
    case 'category':
      return t.categories.some((part) => part.category_id !== null && ids.includes(part.category_id))
    case 'merchant':
      return t.merchant_id !== null && ids.includes(t.merchant_id)
    case 'location':
      return t.location_id !== null && ids.includes(t.location_id)
    case 'journey':
      return t.journey_id !== null && ids.includes(t.journey_id)
    case 'tag':
      return t.tags.some((id) => ids.includes(id))
  }
}

/**
 * The same rows `TransactionsRepository.listPage` selects for `filter` (accounts, tags per kind with
 * AND across kinds, search), for a list held in memory. Day bounds are ignored, and so is
 * `importedAt`: the rows held here know nothing of import lines, and the one list held in memory
 * (Count a transaction in…) never sets it.
 */
export function matchesListFilter(t: Transaction, filter: TransactionListFilter): boolean {
  // listPage's WHERE, part by part (the parity test in filter.spec.ts holds them together).
  // Every filter key is taken apart here: a key added to TransactionListFilter and not handled below fails type-check.
  const {
    accountIds: accounts,
    tags,
    search,
    fromDay: _fromDay,
    afterDay: _afterDay,
    importedAt: _importedAt,
    ...unhandled
  } = filter
  unhandled satisfies Record<string, never>
  if (t.deleted_at_utc !== null) return false
  if (
    accounts !== undefined &&
    !accounts.some((id) => id === t.account_id__from || id === t.account_id__to)
  ) {
    return false
  }
  for (const [kind, ids] of Object.entries(tags ?? {}) as [TagKind, ShortId[]][]) {
    if (!carriesTag(t, { kind, ids })) return false
  }
  if (search && !search.ids.includes(t.id) && !search.tags.some((match) => carriesTag(t, match))) {
    return false
  }
  return true
}
