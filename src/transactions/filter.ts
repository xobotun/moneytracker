import type { LocationQuery } from 'vue-router'
import type { TagMatch, TransactionListFilter } from '@/db/repositories/TransactionsRepository'
import { asShortId, type ShortId } from '@/db/shortId'
import type { Tag, TagKind } from '@/db/types'
import type { UUID } from '@/db/uuid'
import { isCalendarDate } from '@/money/dates'
import { foldCase, mergedNamesByTag } from '@/tags/otherNames'
import { subtreeIds, tagMatches } from '@/tags/tree'

/** What the list's filter bar holds; it lives in the URL (`account`, `tag`, `q`). */
export interface ListFilterState {
  accountId: ShortId | null
  tagId: ShortId | null
  q: string
}

export const EMPTY_FILTER: ListFilterState = { accountId: null, tagId: null, q: '' }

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

export function filterFromQuery(query: LocationQuery): ListFilterState {
  const account = first(query, 'account')
  const tag = first(query, 'tag')
  return {
    accountId: account === '' ? null : asShortId(account),
    tagId: tag === '' ? null : asShortId(tag),
    q: first(query, 'q'),
  }
}

/** The state as URL query parameters; empty values are left out. */
export function filterToQuery(state: ListFilterState): Record<string, string> {
  const query: Record<string, string> = {}
  if (state.accountId !== null) query.account = state.accountId
  if (state.tagId !== null) query.tag = state.tagId
  if (state.q !== '') query.q = state.q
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

/** The filters the "Filter" button counts: the search box is not one of them. */
export function activeFilterCount(state: ListFilterState): number {
  return [state.accountId, state.tagId].filter((v) => v !== null).length
}

/** The filter tag's kind and subtree (sub-tags are included), or undefined if there is no such tag. */
function tagFilter(tagId: ShortId | null, tags: readonly Tag[]): TagMatch | undefined {
  const filtered = tagId === null ? undefined : tags.find((t) => t.id === tagId)
  return filtered ? { kind: filtered.kind, ids: [...subtreeIds(filtered.id, tags)] } : undefined
}

/**
 * The repository filter for `state`. The search finds descriptions containing
 * the query and live tags whose own names match it (not their sub-tags), and
 * is left out for a blank query. `fromDay` / `afterDay` are the list's own.
 */
export function toListFilter(
  state: ListFilterState,
  tags: readonly Tag[],
  descriptions: readonly { id: UUID; description: string }[],
): TransactionListFilter {
  const filter: TransactionListFilter = {}
  if (state.accountId !== null) filter.accountIds = [state.accountId]
  const tag = tagFilter(state.tagId, tags)
  if (tag) filter.tags = [tag]
  const query = state.q.trim()
  if (query !== '') {
    const folded = foldCase(query)
    const merged = mergedNamesByTag(tags)
    const byKind = new Map<TagKind, ShortId[]>()
    for (const t of tags) {
      if (t.deleted_at_utc !== null || !tagMatches(t, query, merged.get(t.id) ?? [])) continue
      byKind.set(t.kind, [...(byKind.get(t.kind) ?? []), t.id])
    }
    filter.search = {
      ids: descriptions.filter((d) => foldCase(d.description).includes(folded)).map((d) => d.id),
      tags: [...byKind].map(([kind, ids]) => ({ kind, ids })),
    }
  }
  return filter
}

/** The category filter's subtree (the part of a transaction to show), else null. */
export function focusCategories(
  state: ListFilterState,
  tags: readonly Tag[],
): ReadonlySet<ShortId> | null {
  const filtered = state.tagId === null ? undefined : tags.find((t) => t.id === state.tagId)
  return filtered?.kind === 'category' ? subtreeIds(filtered.id, tags) : null
}
