import type { Migration } from './index'
import type { CurrencyFormatSpec } from '../types'
import { nameBasedId } from '../uuid'

// How each currency is written (CurrencyFormat in ../types.ts): one synced row
// per currency, seeded here with every currency the app knows by default. The
// formatter reads the rows through the cache in src/format/currencyFormats.ts,
// whose initial content is CURRENCY_FORMAT_SEED below.

/** The created and updated time of every seed row: fixed, so every device's seed is identical, hashes the same and never conflicts. */
export const SEED_AT_UTC = '2026-10-30T00:00:00.000Z'

/** The currency of the default row: the format of a currency without a row of its own. */
export const DEFAULT_FORMAT_CURRENCY = '*'

/**
 * The rows this migration writes: FROZEN LITERALS. Never import them from app
 * code or compute them here (ICU differs between builds), and never edit them
 * once released: a migration must write the same rows forever. A currency added
 * later goes in a new migration, which must also add its rows to the cache's
 * initial seed (src/format/currencyFormats.ts).
 *
 * Source: generated once on Node 26.12 with ICU 78.3. Other ICU builds list
 * other codes and give other symbols and decimals (ICU 75.1 differs for COP,
 * HUF, IDR, PKR, RSD), so the rows are data and the tests pin them; nothing
 * compares them with the running Intl.
 *
 * Every ISO code Intl.supportedValuesOf('currency') listed there, as the app
 * showed it then at en-US: the narrow symbol, or the code where there is none;
 * the usual decimals; the symbol after the digits for the currencies whose
 * custom that is, before for every other one; a no-break space
 * when the symbol holds a letter (zł, CHF, R$, a code), none otherwise (€, $, ₸).
 * Then BTC, and the '*' default, now only for custom tags such as USDT.
 */
export const CURRENCY_FORMAT_SEED: readonly CurrencyFormatSpec[] = [
  { currency: 'AED', symbol: 'AED', position: 'before', space: true, decimals: 2, units: [] },
  { currency: 'AFN', symbol: '؋', position: 'before', space: false, decimals: 0, units: [] },
  { currency: 'ALL', symbol: 'ALL', position: 'before', space: true, decimals: 0, units: [] },
  { currency: 'AMD', symbol: '֏', position: 'after', space: false, decimals: 2, units: [] },
  { currency: 'ANG', symbol: 'ANG', position: 'before', space: true, decimals: 2, units: [] },
  { currency: 'AOA', symbol: 'Kz', position: 'before', space: true, decimals: 2, units: [] },
  { currency: 'ARS', symbol: '$', position: 'before', space: false, decimals: 2, units: [] },
  { currency: 'AUD', symbol: '$', position: 'before', space: false, decimals: 2, units: [] },
  { currency: 'AWG', symbol: 'AWG', position: 'before', space: true, decimals: 2, units: [] },
  { currency: 'AZN', symbol: '₼', position: 'after', space: false, decimals: 2, units: [] },
  { currency: 'BAM', symbol: 'KM', position: 'before', space: true, decimals: 2, units: [] },
  { currency: 'BBD', symbol: '$', position: 'before', space: false, decimals: 2, units: [] },
  { currency: 'BDT', symbol: '৳', position: 'before', space: false, decimals: 2, units: [] },
  { currency: 'BGN', symbol: 'BGN', position: 'after', space: true, decimals: 2, units: [] },
  { currency: 'BHD', symbol: 'BHD', position: 'before', space: true, decimals: 3, units: [] },
  { currency: 'BIF', symbol: 'BIF', position: 'before', space: true, decimals: 0, units: [] },
  { currency: 'BMD', symbol: '$', position: 'before', space: false, decimals: 2, units: [] },
  { currency: 'BND', symbol: '$', position: 'before', space: false, decimals: 2, units: [] },
  { currency: 'BOB', symbol: 'Bs', position: 'before', space: true, decimals: 2, units: [] },
  { currency: 'BRL', symbol: 'R$', position: 'before', space: true, decimals: 2, units: [] },
  { currency: 'BSD', symbol: '$', position: 'before', space: false, decimals: 2, units: [] },
  { currency: 'BTN', symbol: 'BTN', position: 'before', space: true, decimals: 2, units: [] },
  { currency: 'BWP', symbol: 'P', position: 'before', space: true, decimals: 2, units: [] },
  { currency: 'BYN', symbol: 'BYN', position: 'after', space: true, decimals: 2, units: [] },
  { currency: 'BZD', symbol: '$', position: 'before', space: false, decimals: 2, units: [] },
  { currency: 'CAD', symbol: '$', position: 'before', space: false, decimals: 2, units: [] },
  { currency: 'CDF', symbol: 'CDF', position: 'before', space: true, decimals: 2, units: [] },
  { currency: 'CHF', symbol: 'CHF', position: 'before', space: true, decimals: 2, units: [] },
  { currency: 'CLP', symbol: '$', position: 'before', space: false, decimals: 0, units: [] },
  { currency: 'CNY', symbol: '¥', position: 'before', space: false, decimals: 2, units: [] },
  { currency: 'COP', symbol: '$', position: 'before', space: false, decimals: 0, units: [] },
  { currency: 'CRC', symbol: '₡', position: 'before', space: false, decimals: 2, units: [] },
  { currency: 'CUC', symbol: '$', position: 'before', space: false, decimals: 2, units: [] },
  { currency: 'CUP', symbol: '$', position: 'before', space: false, decimals: 2, units: [] },
  { currency: 'CVE', symbol: 'CVE', position: 'before', space: true, decimals: 2, units: [] },
  { currency: 'CZK', symbol: 'Kč', position: 'after', space: true, decimals: 2, units: [] },
  { currency: 'DJF', symbol: 'DJF', position: 'before', space: true, decimals: 0, units: [] },
  { currency: 'DKK', symbol: 'kr', position: 'after', space: true, decimals: 2, units: [] },
  { currency: 'DOP', symbol: '$', position: 'before', space: false, decimals: 2, units: [] },
  { currency: 'DZD', symbol: 'DZD', position: 'before', space: true, decimals: 2, units: [] },
  { currency: 'EGP', symbol: 'E£', position: 'before', space: true, decimals: 2, units: [] },
  { currency: 'ERN', symbol: 'ERN', position: 'before', space: true, decimals: 2, units: [] },
  { currency: 'ETB', symbol: 'ETB', position: 'before', space: true, decimals: 2, units: [] },
  { currency: 'EUR', symbol: '€', position: 'after', space: false, decimals: 2, units: [] },
  { currency: 'FJD', symbol: '$', position: 'before', space: false, decimals: 2, units: [] },
  { currency: 'FKP', symbol: '£', position: 'before', space: false, decimals: 2, units: [] },
  { currency: 'GBP', symbol: '£', position: 'before', space: false, decimals: 2, units: [] },
  { currency: 'GEL', symbol: '₾', position: 'after', space: false, decimals: 2, units: [] },
  { currency: 'GHS', symbol: 'GH₵', position: 'before', space: true, decimals: 2, units: [] },
  { currency: 'GIP', symbol: '£', position: 'before', space: false, decimals: 2, units: [] },
  { currency: 'GMD', symbol: 'GMD', position: 'before', space: true, decimals: 2, units: [] },
  { currency: 'GNF', symbol: 'FG', position: 'before', space: true, decimals: 0, units: [] },
  { currency: 'GTQ', symbol: 'Q', position: 'before', space: true, decimals: 2, units: [] },
  { currency: 'GYD', symbol: '$', position: 'before', space: false, decimals: 2, units: [] },
  { currency: 'HKD', symbol: '$', position: 'before', space: false, decimals: 2, units: [] },
  { currency: 'HNL', symbol: 'L', position: 'before', space: true, decimals: 2, units: [] },
  { currency: 'HRK', symbol: 'kn', position: 'before', space: true, decimals: 2, units: [] },
  { currency: 'HTG', symbol: 'HTG', position: 'before', space: true, decimals: 2, units: [] },
  { currency: 'HUF', symbol: 'Ft', position: 'after', space: true, decimals: 0, units: [] },
  { currency: 'IDR', symbol: 'Rp', position: 'before', space: true, decimals: 0, units: [] },
  { currency: 'ILS', symbol: '₪', position: 'before', space: false, decimals: 2, units: [] },
  { currency: 'INR', symbol: '₹', position: 'before', space: false, decimals: 2, units: [] },
  { currency: 'IQD', symbol: 'IQD', position: 'before', space: true, decimals: 0, units: [] },
  { currency: 'IRR', symbol: 'IRR', position: 'before', space: true, decimals: 0, units: [] },
  { currency: 'ISK', symbol: 'kr', position: 'before', space: true, decimals: 0, units: [] },
  { currency: 'JMD', symbol: '$', position: 'before', space: false, decimals: 2, units: [] },
  { currency: 'JOD', symbol: 'JOD', position: 'before', space: true, decimals: 3, units: [] },
  { currency: 'JPY', symbol: '¥', position: 'before', space: false, decimals: 0, units: [] },
  { currency: 'KES', symbol: 'KES', position: 'before', space: true, decimals: 2, units: [] },
  { currency: 'KGS', symbol: '⃀', position: 'after', space: false, decimals: 2, units: [] },
  { currency: 'KHR', symbol: '៛', position: 'before', space: false, decimals: 2, units: [] },
  { currency: 'KMF', symbol: 'CF', position: 'before', space: true, decimals: 0, units: [] },
  { currency: 'KPW', symbol: '₩', position: 'before', space: false, decimals: 0, units: [] },
  { currency: 'KRW', symbol: '₩', position: 'before', space: false, decimals: 0, units: [] },
  { currency: 'KWD', symbol: 'KWD', position: 'before', space: true, decimals: 3, units: [] },
  { currency: 'KYD', symbol: '$', position: 'before', space: false, decimals: 2, units: [] },
  { currency: 'KZT', symbol: '₸', position: 'after', space: false, decimals: 2, units: [] },
  { currency: 'LAK', symbol: '₭', position: 'before', space: false, decimals: 0, units: [] },
  { currency: 'LBP', symbol: 'L£', position: 'before', space: true, decimals: 0, units: [] },
  { currency: 'LKR', symbol: 'Rs', position: 'before', space: true, decimals: 2, units: [] },
  { currency: 'LRD', symbol: '$', position: 'before', space: false, decimals: 2, units: [] },
  { currency: 'LSL', symbol: 'LSL', position: 'before', space: true, decimals: 2, units: [] },
  { currency: 'LYD', symbol: 'LYD', position: 'before', space: true, decimals: 3, units: [] },
  { currency: 'MAD', symbol: 'MAD', position: 'before', space: true, decimals: 2, units: [] },
  { currency: 'MDL', symbol: 'MDL', position: 'after', space: true, decimals: 2, units: [] },
  { currency: 'MGA', symbol: 'Ar', position: 'before', space: true, decimals: 0, units: [] },
  { currency: 'MKD', symbol: 'MKD', position: 'before', space: true, decimals: 2, units: [] },
  { currency: 'MMK', symbol: 'K', position: 'before', space: true, decimals: 0, units: [] },
  { currency: 'MNT', symbol: '₮', position: 'before', space: false, decimals: 2, units: [] },
  { currency: 'MOP', symbol: 'MOP', position: 'before', space: true, decimals: 2, units: [] },
  { currency: 'MRU', symbol: 'MRU', position: 'before', space: true, decimals: 2, units: [] },
  { currency: 'MUR', symbol: 'Rs', position: 'before', space: true, decimals: 2, units: [] },
  { currency: 'MVR', symbol: 'MVR', position: 'before', space: true, decimals: 2, units: [] },
  { currency: 'MWK', symbol: 'MWK', position: 'before', space: true, decimals: 2, units: [] },
  { currency: 'MXN', symbol: '$', position: 'before', space: false, decimals: 2, units: [] },
  { currency: 'MYR', symbol: 'RM', position: 'before', space: true, decimals: 2, units: [] },
  { currency: 'MZN', symbol: 'MZN', position: 'before', space: true, decimals: 2, units: [] },
  { currency: 'NAD', symbol: '$', position: 'before', space: false, decimals: 2, units: [] },
  { currency: 'NGN', symbol: '₦', position: 'before', space: false, decimals: 2, units: [] },
  { currency: 'NIO', symbol: 'C$', position: 'before', space: true, decimals: 2, units: [] },
  { currency: 'NOK', symbol: 'kr', position: 'after', space: true, decimals: 2, units: [] },
  { currency: 'NPR', symbol: 'Rs', position: 'before', space: true, decimals: 2, units: [] },
  { currency: 'NZD', symbol: '$', position: 'before', space: false, decimals: 2, units: [] },
  { currency: 'OMR', symbol: 'OMR', position: 'before', space: true, decimals: 3, units: [] },
  { currency: 'PAB', symbol: 'PAB', position: 'before', space: true, decimals: 2, units: [] },
  { currency: 'PEN', symbol: 'PEN', position: 'before', space: true, decimals: 2, units: [] },
  { currency: 'PGK', symbol: 'PGK', position: 'before', space: true, decimals: 2, units: [] },
  { currency: 'PHP', symbol: '₱', position: 'before', space: false, decimals: 2, units: [] },
  { currency: 'PKR', symbol: 'Rs', position: 'before', space: true, decimals: 0, units: [] },
  { currency: 'PLN', symbol: 'zł', position: 'after', space: true, decimals: 2, units: [] },
  { currency: 'PYG', symbol: '₲', position: 'before', space: false, decimals: 0, units: [] },
  { currency: 'QAR', symbol: 'QAR', position: 'before', space: true, decimals: 2, units: [] },
  { currency: 'RON', symbol: 'lei', position: 'after', space: true, decimals: 2, units: [] },
  { currency: 'RSD', symbol: 'RSD', position: 'after', space: true, decimals: 2, units: [] },
  { currency: 'RUB', symbol: '₽', position: 'after', space: false, decimals: 2, units: [] },
  { currency: 'RWF', symbol: 'RF', position: 'before', space: true, decimals: 0, units: [] },
  { currency: 'SAR', symbol: 'SAR', position: 'before', space: true, decimals: 2, units: [] },
  { currency: 'SBD', symbol: '$', position: 'before', space: false, decimals: 2, units: [] },
  { currency: 'SCR', symbol: 'SCR', position: 'before', space: true, decimals: 2, units: [] },
  { currency: 'SDG', symbol: 'SDG', position: 'before', space: true, decimals: 2, units: [] },
  { currency: 'SEK', symbol: 'kr', position: 'after', space: true, decimals: 2, units: [] },
  { currency: 'SGD', symbol: '$', position: 'before', space: false, decimals: 2, units: [] },
  { currency: 'SHP', symbol: '£', position: 'before', space: false, decimals: 2, units: [] },
  { currency: 'SLE', symbol: 'SLE', position: 'before', space: true, decimals: 2, units: [] },
  { currency: 'SLL', symbol: 'SLL', position: 'before', space: true, decimals: 0, units: [] },
  { currency: 'SOS', symbol: 'SOS', position: 'before', space: true, decimals: 0, units: [] },
  { currency: 'SRD', symbol: '$', position: 'before', space: false, decimals: 2, units: [] },
  { currency: 'SSP', symbol: '£', position: 'before', space: false, decimals: 2, units: [] },
  { currency: 'STN', symbol: 'Db', position: 'before', space: true, decimals: 2, units: [] },
  { currency: 'SVC', symbol: 'SVC', position: 'before', space: true, decimals: 2, units: [] },
  { currency: 'SYP', symbol: '£', position: 'before', space: false, decimals: 0, units: [] },
  { currency: 'SZL', symbol: 'SZL', position: 'before', space: true, decimals: 2, units: [] },
  { currency: 'THB', symbol: '฿', position: 'before', space: false, decimals: 2, units: [] },
  { currency: 'TJS', symbol: 'TJS', position: 'after', space: true, decimals: 2, units: [] },
  { currency: 'TMT', symbol: 'TMT', position: 'before', space: true, decimals: 2, units: [] },
  { currency: 'TND', symbol: 'TND', position: 'before', space: true, decimals: 3, units: [] },
  { currency: 'TOP', symbol: 'T$', position: 'before', space: true, decimals: 2, units: [] },
  { currency: 'TRY', symbol: '₺', position: 'after', space: false, decimals: 2, units: [] },
  { currency: 'TTD', symbol: '$', position: 'before', space: false, decimals: 2, units: [] },
  { currency: 'TWD', symbol: '$', position: 'before', space: false, decimals: 2, units: [] },
  { currency: 'TZS', symbol: 'TZS', position: 'before', space: true, decimals: 2, units: [] },
  { currency: 'UAH', symbol: '₴', position: 'after', space: false, decimals: 2, units: [] },
  { currency: 'UGX', symbol: 'UGX', position: 'before', space: true, decimals: 0, units: [] },
  { currency: 'USD', symbol: '$', position: 'before', space: false, decimals: 2, units: [] },
  { currency: 'UYU', symbol: '$', position: 'before', space: false, decimals: 2, units: [] },
  { currency: 'UZS', symbol: 'UZS', position: 'after', space: true, decimals: 2, units: [] },
  { currency: 'VES', symbol: 'VES', position: 'before', space: true, decimals: 2, units: [] },
  { currency: 'VND', symbol: '₫', position: 'before', space: false, decimals: 0, units: [] },
  { currency: 'VUV', symbol: 'VUV', position: 'before', space: true, decimals: 0, units: [] },
  { currency: 'WST', symbol: 'WST', position: 'before', space: true, decimals: 2, units: [] },
  { currency: 'XAF', symbol: 'FCFA', position: 'before', space: true, decimals: 0, units: [] },
  { currency: 'XCD', symbol: '$', position: 'before', space: false, decimals: 2, units: [] },
  { currency: 'XCG', symbol: 'Cg.', position: 'before', space: true, decimals: 2, units: [] },
  { currency: 'XDR', symbol: 'XDR', position: 'before', space: true, decimals: 2, units: [] },
  {
    currency: 'XOF',
    symbol: 'F\u202fCFA',
    position: 'before',
    space: true,
    decimals: 0,
    units: [],
  },
  { currency: 'XPF', symbol: 'CFPF', position: 'before', space: true, decimals: 0, units: [] },
  { currency: 'XSU', symbol: 'XSU', position: 'before', space: true, decimals: 2, units: [] },
  { currency: 'YER', symbol: 'YER', position: 'before', space: true, decimals: 0, units: [] },
  { currency: 'ZAR', symbol: 'R', position: 'before', space: true, decimals: 2, units: [] },
  { currency: 'ZMW', symbol: 'ZK', position: 'before', space: true, decimals: 2, units: [] },
  { currency: 'ZWG', symbol: 'ZWG', position: 'before', space: true, decimals: 2, units: [] },
  { currency: 'ZWL', symbol: 'ZWL', position: 'before', space: true, decimals: 2, units: [] },
  {
    currency: 'BTC',
    symbol: 'BTC',
    position: 'after',
    space: true,
    decimals: 2,
    units: [
      { exponent: -3, symbol: 'mBTC' },
      { exponent: -8, symbol: 'sat' },
    ],
  },
  {
    currency: '*',
    symbol: '*',
    position: 'before',
    space: true,
    decimals: 2,
    units: [],
  },
]

/** `text` as an SQL string literal. */
function sqlText(text: string): string {
  return `'${text.replace(/'/g, "''")}'`
}

/** One seed row as the VALUES tuple of the INSERT. */
function seedValues(row: CurrencyFormatSpec): string {
  const units = JSON.stringify(row.units.map(({ exponent, symbol }) => ({ exponent, symbol })))
  return `(${[
    sqlText(nameBasedId('currency_formats', row.currency)),
    sqlText(row.currency),
    sqlText(row.symbol),
    sqlText(row.position),
    row.space ? 1 : 0,
    row.decimals,
    sqlText(units),
    sqlText(SEED_AT_UTC),
    sqlText(SEED_AT_UTC),
  ].join(', ')})`
}

export const migration: Migration = {
  version: 5,
  up: `
    CREATE TABLE currency_formats (
      id             TEXT PRIMARY KEY,                                      -- UUIDv5 nameBasedId('currency_formats', currency): every device seeds and creates the same id
      currency       TEXT NOT NULL,                                         -- ISO 4217 or a custom tag; '*' = the default row for a currency without one
      symbol         TEXT NOT NULL,                                         -- written with the amount: '€', '$', 'zł', 'CHF', 'BTC'; '*' on the default row = the currency's code
      position       TEXT NOT NULL CHECK (position IN ('before', 'after')), -- which side of the digits the symbol goes on
      space          INTEGER NOT NULL DEFAULT 0 CHECK (space IN (0, 1)),    -- flag: a no-break space between symbol and digits
      decimals       INTEGER NOT NULL CHECK (decimals >= 0),                -- the base unit's minimum decimals, exact and approximate (EUR 2, JPY 0, BTC 2)
      units          TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(units)),  -- JSON array of sub-units, largest first: [{"exponent": -3, "symbol": "mBTC"}, …]
      created_at_utc TEXT NOT NULL,                                         -- ISO 8601 UTC instant
      updated_at_utc TEXT NOT NULL,                                         -- ISO 8601 UTC instant
      deleted_at_utc TEXT                                                   -- ISO 8601 UTC instant; NULL = live
    );
    INSERT INTO currency_formats
      (id, currency, symbol, position, space, decimals, units, created_at_utc, updated_at_utc)
    VALUES
      ${CURRENCY_FORMAT_SEED.map(seedValues).join(',\n      ')};
  `,
}
