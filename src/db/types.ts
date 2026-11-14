import type { MoneyAmount } from './MoneyAmount'
import type { LocalMoment } from './LocalMoment'
import type { UUID } from './uuid'
import type { ShortId } from './shortId'
import type { Icon } from '../icons/types'

// Domain entity types — these are what the rest of the app sees.
//
// PREFER MORE SPECIFIC TYPES OVER PRIMITIVES at this layer:
//   - identifiers      → `UUID` / `ShortId` (branded strings), not raw `string`
//   - instants         → `Date`, not raw `string`
//   - money            → `MoneyAmount`, not three loose fields
//   - civil moments    → `LocalMoment`, not raw `string`
//
// SQLite stores everything as TEXT/INTEGER/REAL/BLOB; the conversion happens
// at the repository boundary using helpers in `./columnMappers.ts`
// (`instantFromColumn`, `uuidFromColumn`, `shortIdFromColumn`, `moneyFromRow`,
// `localMomentFromRow`, `jsonArrayFromColumn`, …) on read and their
// `*ToColumn(s)` counterparts on write. Add new value types here and a
// matching pair of mappers there — repositories should never deal with raw
// `string` ISO timestamps or raw id strings if a richer type exists for the
// concept.

/**
 * What a tag answers on a transaction (see the category-vs-tag decisions):
 * what kind of spending (category), who was paid (merchant), where (location),
 * which trip (journey), or anything else (a plain tag, shown as `#tag`).
 * Fixed in code; a tag never changes its kind.
 */
export type TagKind = 'category' | 'merchant' | 'location' | 'journey' | 'tag'

export interface Tag {
  id: ShortId
  kind: TagKind
  name: string // unique among live tags of the same kind and parent, synonyms included (case-insensitive)
  parent_id: ShortId | null // a tag of the same kind; null = top level
  moved_at_utc: Date // when the user last set parent_id: on create, move, or a merge of the parent; repairs leave it
  description: string | null
  synonyms: string[] // extra names that find the tag; transactions show `name`
  retired_names: string[] // names that no longer find the tag through a tag merged into it (src/tags/otherNames.ts)
  colour: string | null // null = inherited from the parent (see src/tags/look.ts)
  icon: Icon | null // null = inherited from the parent (see src/tags/look.ts)
  is_income: boolean | null // categories only: null = inherited from the parent, top-level null = not income (src/tags/income.ts); other kinds null
  merged_into_id: ShortId | null // the tag this one was merged into (then also deleted); null = not merged
  archived_at_utc: Date | null // when it was archived: still live (on its transactions, found by name), no longer offered in pickers; null = active
  created_at_utc: Date
  updated_at_utc: Date
  deleted_at_utc: Date | null
}

/** Side data of a `location` tag: where it is, and the merchant a store belongs to. */
export interface LocationDetails {
  tag_id: ShortId
  address: string | null
  latitude: number | null // WGS84 degrees
  longitude: number | null // WGS84 degrees
  merchant_id: ShortId | null // a `merchant` tag; null = none
  radius_metres: number // whole metres around the position that count as this place (10 by default)
  auto_match: boolean // a transaction paid here gets this location by itself (on by default); off: only offered nearby
}

/** Side data of a `merchant` tag. */
export interface MerchantDetails {
  tag_id: ShortId
  default_category_id: ShortId | null // a `category` tag suggested for its transactions; null = none
  auto_match: boolean // an imported line (statement, receipt) naming it gets this merchant by itself (on by default)
}

/** Side data of a `journey` tag: dates the user typed over the derived ones, and its currency. */
export interface JourneyDetails {
  tag_id: ShortId
  start_date: string | null // 'YYYY-MM-DD'; null = derived from the journey's transactions
  end_date: string | null // 'YYYY-MM-DD'; null = derived from the journey's transactions
  currency: string | null // what its spending is offered in (a code, free-form); null = inherited from the parent (src/tags/journeys.ts)
}

/** A tag's details as one value set; a field its kind does not have stays null. */
export interface TagDetailValues {
  address: string | null
  position: { latitude: number; longitude: number } | null // the two coordinates as one value
  merchant_id: ShortId | null
  radius_metres: number | null // a location's radius (its default when unset); null for other kinds
  auto_match: boolean | null // a location's or merchant's automatic matching (on when unset); null for other kinds
  default_category_id: ShortId | null
  start_date: string | null
  end_date: string | null
  currency: string | null // a journey's own currency (null = inherited); null for other kinds
}
export type TagDetailField = keyof TagDetailValues
export interface TagDetailConflict<F extends TagDetailField = TagDetailField> {
  field: F
  source: TagDetailValues[F]
  target: TagDetailValues[F]
}

export interface Account {
  id: ShortId
  name: string
  balance: MoneyAmount
  is_cash: boolean // money in hand (a wallet), not in a bank; reports split cash from non-cash by it
  tags: ShortId[] // plain tags (kind 'tag')
  colour: string
  icon: Icon
  grouping_id: ShortId | null // the account's group; null = shown below all groups
  sort_order: number // position within its group; set by create(), update() of grouping_id and arrange()
  archived_at_utc: Date | null // when it was archived: out of the page and group totals, keeps its group and place; null = active
  created_at_utc: Date
  updated_at_utc: Date
  deleted_at_utc: Date | null
}

export interface ExchangeRate {
  id: UUID
  date: string // 'YYYY-MM-DD' calendar date, not an Instant
  base_currency: string
  rates: Record<string, number>
  provider: string
  created_at_utc: Date
  updated_at_utc: Date
  deleted_at_utc: Date | null
}

/**
 * The rate the app uses for one day and one currency pair — resolved from the
 * reference rates (`ExchangeRate`) or entered by hand (provider 'manual').
 * One row per (date, currency_a, currency_b) with currency_a < currency_b.
 */
export interface AppliedRate {
  id: UUID
  date: string // 'YYYY-MM-DD' the day the rate applies to
  currency_a: string
  currency_b: string
  rate: number | null // units of currency_b per 1 currency_a; null = none found
  provider: string | null // 'manual', a provider id, or 'p1+p2' for a cross over two; null = none found
  via: string | null // the intermediate currency of a cross rate; null = direct
  reference_date: string | null // 'YYYY-MM-DD' the data comes from; null = none found
  created_at_utc: Date
  updated_at_utc: Date
  deleted_at_utc: Date | null
}

/** A sub-unit of a currency, such as mBTC or sat. */
export interface CurrencyUnit {
  exponent: number // a negative integer: the unit is 10^exponent of the base unit (mBTC −3, sat −8)
  symbol: string // written with the amount: 'mBTC', 'sat'
}

/**
 * How amounts in one currency are written: the symbol, which side of the digits
 * it goes on, whether a no-break space separates them, the minimum decimals and
 * any sub-units. One synced row per currency; '*' is the default for a currency
 * without a row of its own (see src/format/currencyFormats.ts).
 */
export interface CurrencyFormat {
  id: UUID // nameBasedId('currency_formats', currency): every device has the same id
  currency: string // ISO 4217 or a custom tag; '*' = the default row
  symbol: string // '€', '$', 'zł', 'CHF', 'BTC'; '*' on the default row = the currency's code
  position: 'before' | 'after' // which side of the digits the symbol goes on
  space: boolean // a no-break space between the symbol and the digits
  decimals: number // the base unit's minimum decimals (EUR 2, JPY 0)
  units: CurrencyUnit[] // sub-units, largest first; [] = none
  created_at_utc: Date
  updated_at_utc: Date
  deleted_at_utc: Date | null
}

/** A currency's format without its id and timestamps: what the formatter reads. */
export type CurrencyFormatSpec = Pick<
  CurrencyFormat,
  'currency' | 'symbol' | 'position' | 'space' | 'decimals' | 'units'
>

/** The fields an override changes; the rest stay as they are. */
export type CurrencyFormatPatch = Partial<Omit<CurrencyFormatSpec, 'currency'>>

/** What an image holds: WebP pixels (PNG where the browser cannot write WebP) or SVG markup. */
export type ImageMediaType = 'image/webp' | 'image/png' | 'image/svg+xml'

/**
 * A picture an icon shows (docs/plans/2026-10-28-icons-design.md §3): an
 * upload, or a word the Text tab made. Never changes once written.
 */
export interface StoredImage {
  id: UUID // UUIDv5 of the content's SHA-256: the same picture is one row on every device
  media_type: ImageMediaType
  content: string // base64 for WebP and PNG, the cleaned markup for SVG
  width: number | null // pixels; null = unknown (an SVG without a size)
  height: number | null
  source: Record<string, unknown> | null // the Text tab's settings for a word; null for an upload
  created_at_utc: Date
  updated_at_utc: Date
  deleted_at_utc: Date | null
}

export interface AccountGrouping {
  id: ShortId
  name: string
  colour: string
  icon: Icon
  sort_order: number // position among the groups; set by create() and reorder() only
  created_at_utc: Date
  updated_at_utc: Date
  deleted_at_utc: Date | null
}

/**
 * One category's share of a transaction: its part of each side's amount, in
 * the transaction's currencies. Parts may carry more decimals than the
 * currency shows (1.005000 €); rounding is display-only.
 */
export interface CategoryPart {
  category_id: ShortId // a `category` tag
  amount__from: MoneyAmount
  amount__to: MoneyAmount
}

export interface Transaction {
  id: UUID
  account_id__from: ShortId | null
  account_id__to: ShortId | null
  amount__from: MoneyAmount
  amount__to: MoneyAmount
  transaction_at: LocalMoment
  date_override: LocalMoment | null
  tags: ShortId[] // plain tags (kind `tag`)
  categories: CategoryPart[] // at least one, each category once; each side adds up exactly to the transaction's amount
  merchant_id: ShortId | null // a `merchant` tag
  location_lat: number | null
  location_lon: number | null
  location_id: ShortId | null // a `location` tag
  journey_id: ShortId | null // a `journey` tag
  description__user: string | null // the user's free-text note
  description__auto: Record<string, unknown> | null // what an import read (OCR, bank API, statement, ...); null = entered by hand
  created_at_utc: Date
  updated_at_utc: Date
  deleted_at_utc: Date | null
}
