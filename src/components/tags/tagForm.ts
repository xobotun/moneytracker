import type { ShortId } from '@/db/shortId'
import type { Tag, TagDetailValues, TagKind } from '@/db/types'
import type { TagCreateInput, TagSaveInput } from '@/db/repositories/TagsRepository'
import {
  DEFAULT_LOCATION_RADIUS_METRES,
  journeyCurrencyToColumn,
} from '@/db/repositories/TagDetailsRepository'
import { currencyCodeError } from '@/format/currency'
import { newTagLook } from '@/tags/look'
import type { Icon } from '@/icons/types'
import { cleanOtherNames } from '@/tags/otherNames'

// Form logic of the tag editor, kept out of the component so it can be tested
// without mounting PrimeVue.

/** What the editor edits; the detail fields of other kinds stay empty. */
export interface TagDraft {
  name: string
  parent_id: ShortId | null
  /** Synonyms, then merged names (src/tags/otherNames.ts). */
  otherNames: string[]
  description: string
  colour: string | null // null = inherited
  icon: Icon | null // null = inherited
  is_income: boolean | null // a category's; null = inherited (src/tags/income.ts)
  address: string
  latitude: number | null
  longitude: number | null
  radius_metres: number | null // a location's; empty = the default
  auto_match: boolean | null // a location's or merchant's; null for other kinds
  is_online: boolean | null // a merchant's; null for other kinds
  merchant_id: ShortId | null
  default_category_id: ShortId | null
  start_date: string | null // 'YYYY-MM-DD'; null = derived from the journey's transactions
  end_date: string | null
  currency: string | null // a journey's; null = inherited, '' (cleared) is saved as inherited
}

export interface TagDraftErrors {
  name?: string
  position?: string
  radius?: string
  dates?: string
  currency?: string
}

/** The singular word for a kind, as headings and buttons use it. */
export const KIND_NOUNS: Record<TagKind, string> = {
  category: 'category',
  merchant: 'merchant',
  location: 'location',
  journey: 'journey',
  tag: 'tag',
}

/** The plural word for a kind, as sentences use it ("Its sub-categories move…"). */
export const KIND_PLURALS: Record<TagKind, string> = {
  category: 'categories',
  merchant: 'merchants',
  location: 'locations',
  journey: 'journeys',
  tag: 'tags',
}

/**
 * A new tag under `parentId`: a top-level one starts with a random preset
 * colour and its kind's icon (decisions §2.1), a child inherits both.
 */
export function newTagDraft(
  kind: TagKind,
  parentId: ShortId | null,
  random: () => number = Math.random,
): TagDraft {
  const look = parentId === null ? newTagLook(kind, random) : { colour: null, icon: null }
  return {
    name: '',
    parent_id: parentId,
    otherNames: [],
    description: '',
    colour: look.colour,
    icon: look.icon,
    is_income: null,
    address: '',
    latitude: null,
    longitude: null,
    radius_metres: kind === 'location' ? DEFAULT_LOCATION_RADIUS_METRES : null,
    auto_match: kind === 'location' || kind === 'merchant' ? true : null,
    is_online: kind === 'merchant' ? false : null,
    merchant_id: null,
    default_category_id: null,
    start_date: null,
    end_date: null,
    currency: null,
  }
}

type DetailDraft = Pick<
  TagDraft,
  | 'address'
  | 'latitude'
  | 'longitude'
  | 'radius_metres'
  | 'auto_match'
  | 'is_online'
  | 'merchant_id'
  | 'default_category_id'
  | 'start_date'
  | 'end_date'
  | 'currency'
>

/** The detail fields of a draft (they are read after the tag's own fields). */
export function detailDraft(details: TagDetailValues): DetailDraft {
  return {
    address: details.address ?? '',
    latitude: details.position?.latitude ?? null,
    longitude: details.position?.longitude ?? null,
    radius_metres: details.radius_metres,
    auto_match: details.auto_match,
    is_online: details.is_online,
    merchant_id: details.merchant_id,
    default_category_id: details.default_category_id,
    start_date: details.start_date,
    end_date: details.end_date,
    currency: details.currency,
  }
}

/** The draft of a stored tag; `merged`: its merged names. */
export function draftFromTag(
  tag: Tag,
  details: TagDetailValues,
  merged: readonly string[],
): TagDraft {
  return {
    name: tag.name,
    parent_id: tag.parent_id,
    otherNames: [...tag.synonyms, ...merged],
    description: tag.description ?? '',
    colour: tag.colour,
    icon: tag.icon,
    is_income: tag.is_income,
    ...detailDraft(details),
  }
}

/** What is wrong with a typed radius: a whole number of metres, at least 1 (empty is the default). */
export function radiusError(radius: number | null): string | undefined {
  if (radius === null || (Number.isInteger(radius) && radius >= 1)) return undefined
  return 'The radius is a whole number of metres, at least 1.'
}

/** What is wrong with a typed position: both coordinates or neither, each in range. */
export function positionError(
  latitude: number | null,
  longitude: number | null,
): string | undefined {
  if ((latitude === null) !== (longitude === null)) return 'Enter both coordinates or neither.'
  if (
    latitude !== null &&
    longitude !== null &&
    (Math.abs(latitude) > 90 || Math.abs(longitude) > 180)
  ) {
    return 'Latitude goes from −90 to 90, longitude from −180 to 180.'
  }
  return undefined
}

export function validateDraft(draft: TagDraft): TagDraftErrors {
  const errors: TagDraftErrors = {}
  if (draft.name.trim() === '') errors.name = 'Give the tag a name.'
  const position = positionError(draft.latitude, draft.longitude)
  if (position) errors.position = position
  const radius = radiusError(draft.radius_metres)
  if (radius) errors.radius = radius
  if (draft.start_date !== null && draft.end_date !== null && draft.start_date > draft.end_date) {
    errors.dates = 'The journey cannot end before it starts.'
  }
  if (draft.currency !== null && draft.currency.trim() !== '') {
    const currency = currencyCodeError(draft.currency)
    if (currency) errors.currency = currency
  }
  return errors
}

function detailsFromDraft(draft: TagDraft): TagDetailValues {
  const { latitude, longitude } = draft
  return {
    address: draft.address.trim() || null,
    position: latitude !== null && longitude !== null ? { latitude, longitude } : null,
    merchant_id: draft.merchant_id,
    radius_metres: draft.radius_metres,
    auto_match: draft.auto_match,
    is_online: draft.is_online,
    default_category_id: draft.default_category_id,
    start_date: draft.start_date,
    end_date: draft.end_date,
    currency: journeyCurrencyToColumn(draft.currency),
  }
}

/** What saving the draft of a stored tag sends; `shown`: its other names when the editor opened. */
export function saveInputFromDraft(draft: TagDraft, shown: readonly string[]): TagSaveInput {
  return {
    name: draft.name.trim(),
    parent_id: draft.parent_id,
    description: draft.description.trim() || null,
    otherNames: { shown: [...shown], kept: [...draft.otherNames] },
    colour: draft.colour,
    icon: draft.icon,
    is_income: draft.is_income,
    details: detailsFromDraft(draft),
  }
}

export function createInputFromDraft(kind: TagKind, draft: TagDraft): TagCreateInput {
  const name = draft.name.trim()
  return {
    kind,
    name,
    parent_id: draft.parent_id,
    description: draft.description.trim() || null,
    synonyms: cleanOtherNames(name, draft.otherNames),
    colour: draft.colour,
    icon: draft.icon,
    is_income: draft.is_income,
    details: detailsFromDraft(draft),
  }
}
