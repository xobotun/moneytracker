import type { MoneyAmount } from './MoneyAmount'
import type { LocalMoment } from './LocalMoment'
import type { UUID } from './uuid'
import type { ShortId } from './shortId'
import type { Icon } from '../icons/types'
import type { DecisionLog } from '../import/types'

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
  sort_order?: number | null // (optional only so older test fixtures compile; the repository always sets it) position among its live siblings (same kind and parent), set by reorder() only; null = never placed, after the placed ones, by name (src/tags/tree.ts)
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
  is_online: boolean // an online shop with no physical place: its imported lines ignore city signals and never get a place derived (off by default)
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
  is_online: boolean | null // a merchant's online flag (off when unset); null for other kinds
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
 * currency shows (1.005000 €); rounding is display-only. A part whose
 * `category_id` is null has no category: only a transfer may hold one, and
 * at most one (category-optional design §2, MTKR-291).
 */
export interface CategoryPart {
  category_id: ShortId | null // a `category` tag; null = no category (a transfer only)
  amount__from: MoneyAmount
  amount__to: MoneyAmount
}

/**
 * Where a transaction's time came from: typed by the user, left to "now", read from a bank line, or
 * from a receipt; `date`: a date only, no real time, shown without one ("No exact time" in the
 * transaction dialog and a statement line dated by day only are saved at 12:00 local; a CSV line
 * booked at 00:00 UTC keeps that booking moment).
 */
export type TimeSource = 'typed' | 'now' | 'bank' | 'receipt' | 'date'

export interface Transaction {
  id: UUID
  account_id__from: ShortId | null
  account_id__to: ShortId | null
  amount__from: MoneyAmount
  amount__to: MoneyAmount
  transaction_at: LocalMoment
  transaction_at_source: TimeSource | null // where `transaction_at` came from; null = unknown (rows saved before it)
  date_override: LocalMoment | null
  tags: ShortId[] // plain tags (kind `tag`)
  categories: CategoryPart[] // at least one (a transfer with no category: one part with a null category), each category once; each side adds up exactly to the transaction's amount
  merchant_id: ShortId | null // a `merchant` tag
  location_lat: number | null
  location_lon: number | null
  location_id: ShortId | null // a `location` tag
  journey_id: ShortId | null // a `journey` tag
  description__user: string | null // the user's free-text note
  description__auto: Record<string, unknown> | null // what an import read (OCR, bank API, statement, ...); null = entered by hand
  /** An income's refund switch (migration 012): true = a refund, false = earnings, whatever its category; null = by category (`isIncomeCategory`). Null on an expense or a transfer; a row built without it (an import line, a test) is by category. */
  is_refund?: boolean | null
  created_at_utc: Date
  updated_at_utc: Date
  deleted_at_utc: Date | null
}

/**
 * A balance correction (migration 009; docs/plans/2026-11-29-balance-corrections-design.md): at
 * `corrected_at`, account `account_id` holds exactly `balance`, in its own currency. Not a
 * transaction: it sets the balance instead of adding to it, and nothing that counts spending,
 * income or savings reads it. The difference it makes is derived, never stored.
 */
export interface BalanceCorrection {
  id: UUID
  account_id: ShortId
  balance: MoneyAmount
  corrected_at: LocalMoment
  note: string | null // the user's note
  category_id: ShortId | null // a `category` tag, a label only: nothing counts it (MTKR-291); null = none
  created_at_utc: Date
  updated_at_utc: Date
  deleted_at_utc: Date | null
}

// Budgets: the rows of the budget tables (migration 008). § numbers refer to
// docs/plans/2026-11-10-budgets-design.md. The settings, period definitions
// and page orders kept per period are the expanded version types of
// src/budgets/types.ts, which re-exports these.

/** A budget itself: what is not kept per period (§7: names, colours and icons show everywhere). */
export interface Budget {
  id: ShortId
  name: string
  colour: string | null // null = derived from the rule's first tag
  icon: Icon | null // null = derived from the rule's first tag
  archived_at_utc: Date | null // when it was archived (§10.5): off the page and the pickers, history kept; null = active
  hidden_at_utc: Date | null // when an archived budget was hidden from "Archived budgets"; null = shown
  created_at_utc: Date
  updated_at_utc: Date
  deleted_at_utc: Date | null // never set by the app: budgets are archived, not deleted
}

/** A named period itself (§6.1); its definition is kept per period. */
export interface BudgetPeriod {
  id: ShortId
  name: string
  archived_at_utc: Date | null // an unused period can be archived (§10.5); null = active
  created_at_utc: Date
  updated_at_utc: Date
  deleted_at_utc: Date | null // never set by the app
}

/** A group's look; its place and switches are in the arrangement, kept per period (§5). */
export interface BudgetGroup {
  id: ShortId
  name: string
  icon: Icon
  colour: string
  created_at_utc: Date
  updated_at_utc: Date
  deleted_at_utc: Date | null // never set by the app: a group is ended by leaving the arrangement
}

/**
 * Money moved between piles (§9): between budgets, between periods of one
 * budget, or from or to Outside. A period is named by a day inside it, so a
 * move follows a change of the period's definition. Not a transaction: no
 * account or balance changes. Editable and removable (soft delete, Undo).
 */
export interface BudgetMove {
  id: UUID // UUIDv7
  made_on: string // 'YYYY-MM-DD' the day it was made: the conversion's rate date
  from_budget_id: ShortId | null // null = Outside
  from_date: string | null // a day inside the giving period; null with Outside
  to_budget_id: ShortId | null // null = Outside
  to_date: string | null // a day inside the receiving period; null with Outside
  amount: MoneyAmount // in the giving budget's currency; the receiving one's when from Outside
  note: string | null
  spread_of: UUID | null // the transaction a "Spread over periods" wrote it for; null = made by hand
  created_at_utc: Date
  updated_at_utc: Date
  deleted_at_utc: Date | null
}

/** A transaction counted in a budget whatever its rule, or left out of it (§4.7); removed by soft delete. */
export interface BudgetOverride {
  id: UUID // nameBasedId('budget_overrides', budget_id, transaction_id)
  budget_id: ShortId
  transaction_id: UUID
  force: 'in' | 'out'
  created_at_utc: Date
  updated_at_utc: Date
  deleted_at_utc: Date | null
}

/**
 * Why a budget whose rule matched a transaction (or that was forced to count
 * it) counted no part of it: left out on the budget's page, kept out by a
 * group above, or taken by an earlier budget of a "once" group.
 */
export type NotCountedWhy = 'left_out' | 'kept_out' | 'once'

/** What a transaction counted in (docs/plans/2026-11-14-budgets-data-design.md §5). */
export interface BudgetCountValues {
  counted: ShortId[] // budgets that counted a part of the transaction, by id
  not_counted: { budget_id: ShortId; why: NotCountedWhy }[] // matched or forced, counted no part, by budget_id
}

/**
 * A `budget_counts` row: derived, never shown in the app. Every device
 * computes the same rows; the GitHub history keeps what counted where.
 */
export interface BudgetCounts extends BudgetCountValues {
  id: UUID // the transaction's id
  created_at_utc: Date
  updated_at_utc: Date
  deleted_at_utc: Date | null // never set
}

// Import: the rows of the synced import tables (migration 010). § numbers refer
// to docs/plans/2026-11-28-import-design.md; the rest of the import's contract
// is in src/import/types.ts.

export type ImportLineState = 'imported' | 'joined' | 'skipped' | 'pending' | 'replaced' // internal; the screen says "Adds to your row", "Ignored"

/** A statement line seen and decided on (§6.1): what became of it, and why. */
export interface ImportLine {
  id: UUID // nameBasedId('import_line', source, account_id, line_key, occurrence)
  source: string
  account_id: ShortId
  line_key: string
  occurrence: number // 1, 2, … among the account's lines with the same key
  line_at_utc: Date // the line's bank moment
  state: ImportLineState
  replaced_by: UUID | null // a replaced pending line: the completed line's row; null otherwise
  transaction_id: UUID | null // null = ignored ('skipped')
  text_match: string
  kind: string
  raw: Record<string, unknown>
  written: Record<string, unknown> | null // the transactions columns this line wrote, and their values
  decision: DecisionLog | null
  created_at_utc: Date
  updated_at_utc: Date
  deleted_at_utc: Date | null
}

/**
 * Whose statement a part rule was answered for (MTKR-324): the statement's IBAN and its holders'
 * names, each hashed (`ibanKey`, `holderKey` in src/import/identity.ts), holders sorted; null or
 * empty where the file did not say. No name or IBAN is kept, only their hashes.
 */
export interface ImportRuleIdentity {
  iban: string | null
  holders: string[]
}

/** What a rule matches (§6.2). */
export type ImportRulePattern =
  // A part of a file (`PartKey`; for Revolut's CSV and account PDF the family's key, `revolut|…`,
  // `ruleKeyOf`) → an account, or ignore; with `identity`, only for the statement it names; with
  // `via`, kept from a CSV alone, the Current account of the statement it was answered for (a CSV
  // alone names no holder: its Current account, which its balance shows, is its statement, MTKR-330).
  | { type: 'part'; part: string; identity?: ImportRuleIdentity; via?: ShortId }
  | { type: 'text'; text: string; prefix: boolean; kind: string | null; sign: 1 | -1 | null }
  | { type: 'identifier'; identifier: string } // a masked card (`****1234`) or an IBAN → one of Pavel's accounts (Claude's call: identifiers kept as rules, design §6.2)
  | { type: 'cash'; currency: string }
  | { type: 'fee' }
  | { type: 'tax' }
  | { type: 'card'; card: string } // a top-up from an external card → the paying account
  | { type: 'ml_category'; name: string } // a MoneyLover category → an app category; outcome `{}` = no category, for a learned transfer category only (moneylover design §3.4)

/** What a rule gives (§6.2). */
export interface ImportRuleOutcome {
  account_id?: ShortId
  ignore?: true
  merchant_id?: ShortId | null
  category_id?: ShortId
  other_account_id?: ShortId
  /** A MoneyLover part rule's mode; `ruleId` leaves it out, so changing it updates the rule in place. */
  mode?: 'augment' | 'add'
}

/** A rule stated once (§6.2): one per question, the newer answer replacing the older. */
export interface ImportRule {
  id: UUID
  source: string | null // null = any
  account_id: ShortId | null // null = any
  pattern: ImportRulePattern
  outcome: ImportRuleOutcome
  created_at_utc: Date
  updated_at_utc: Date
  deleted_at_utc: Date | null
}
