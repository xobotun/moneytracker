import type { Database, SqlExecutor } from '../Database'
import type {
  CurrencyFormat,
  CurrencyFormatPatch,
  CurrencyFormatSpec,
  CurrencyUnit,
} from '../types'
import {
  booleanFromColumn,
  booleanToColumn,
  instantFromColumn,
  instantFromNullableColumn,
  instantToColumn,
  jsonArrayFromColumn,
  jsonArrayToColumn,
  uuidFromColumn,
} from '../columnMappers'
import { nameBasedId, type UUID } from '../uuid'
import { CURRENCY_FORMAT_SEED, DEFAULT_FORMAT_CURRENCY } from '../migrations/005_currency_formats'
import { SEED_DEFAULT_FORMAT, formatFromDefault } from '../currencyFormatDefaults'

type CurrencyFormatRow = {
  id: string
  currency: string
  symbol: string
  position: string
  space: number
  decimals: number
  units: string
  created_at_utc: string
  updated_at_utc: string
  deleted_at_utc: string | null
}

/**
 * The id is derived from the currency, so every device seeds and creates the
 * same row for a currency, and sync merges two devices' edits of it as one row.
 */
export function currencyFormatId(currency: string): UUID {
  return nameBasedId('currency_formats', currency)
}

function rowToCurrencyFormat(row: CurrencyFormatRow): CurrencyFormat {
  return {
    id: uuidFromColumn(row.id),
    currency: row.currency,
    symbol: row.symbol,
    position: row.position as CurrencyFormat['position'],
    space: booleanFromColumn(row.space),
    decimals: row.decimals,
    units: jsonArrayFromColumn<CurrencyUnit>(row.units),
    created_at_utc: instantFromColumn(row.created_at_utc),
    updated_at_utc: instantFromColumn(row.updated_at_utc),
    deleted_at_utc: instantFromNullableColumn(row.deleted_at_utc),
  }
}

/** The units as JSON with a fixed key order, so the same units are always the same text (the merge and the hash compare it). */
function unitsToColumn(units: CurrencyUnit[]): string {
  return jsonArrayToColumn(units.map(({ exponent, symbol }) => ({ exponent, symbol })))
}

/** The most fraction digits a format may show (Intl accepts 20 on every engine). */
export const MAX_DECIMALS = 20

/** Throws when `format` is not one the formatter can write. */
function validate(format: CurrencyFormatSpec): void {
  const { currency, symbol, position, space, decimals, units } = format
  if (typeof symbol !== 'string' || symbol.trim() === '') {
    throw new Error(`The symbol of ${currency} cannot be empty.`)
  }
  if (position !== 'before' && position !== 'after') {
    throw new Error(`The symbol of ${currency} goes before or after the digits, not "${position}".`)
  }
  if (typeof space !== 'boolean') throw new Error(`The space of ${currency} is not a flag.`)
  if (!Number.isInteger(decimals) || decimals < 0 || decimals > MAX_DECIMALS) {
    throw new Error(`The decimals of ${currency} must be a whole number from 0 to ${MAX_DECIMALS}.`)
  }
  if (!Array.isArray(units)) throw new Error(`The units of ${currency} are not a list.`)
  let previous = 0
  for (const unit of units) {
    if (!Number.isInteger(unit.exponent) || unit.exponent >= previous) {
      throw new Error(
        `The units of ${currency} need negative whole exponents, largest first (got ${unit.exponent}).`,
      )
    }
    if (typeof unit.symbol !== 'string' || unit.symbol.trim() === '') {
      throw new Error(`A unit of ${currency} has no symbol.`)
    }
    previous = unit.exponent
  }
}

/** The patch without the fields it leaves unset. */
function setFields(patch: CurrencyFormatPatch): CurrencyFormatPatch {
  return Object.fromEntries(Object.entries(patch).filter(([, value]) => value !== undefined))
}

/**
 * How each currency is written: one synced row per currency, seeded by
 * migration 005; the '*' row is the default for a currency without a row.
 * The overrides API: `save` changes or adds a currency's format, `delete`
 * drops it so the currency falls back to the default.
 */
export class CurrencyFormatsRepository {
  constructor(private db: Database) {}

  /** The live rows, by currency. */
  async list(): Promise<CurrencyFormat[]> {
    const rows = await this.db.exec<CurrencyFormatRow>(
      'SELECT * FROM currency_formats WHERE deleted_at_utc IS NULL ORDER BY currency',
    )
    return rows.map(rowToCurrencyFormat)
  }

  /** The currency's live row, or null. */
  async get(currency: string): Promise<CurrencyFormat | null> {
    return this.find(this.db, currency.trim(), { live: true })
  }

  /**
   * Upsert by id: a live row gets the patch. A currency without one starts
   * from what it showed meanwhile, then gets the patch: its seed row if the
   * seed has it, else `formatFromDefault(code, <the live '*' row>)`. A
   * soft-deleted row comes back that way, keeping its id and creation time,
   * never with the values it was deleted with. Bumps updated_at_utc. Throws,
   * writing nothing, when the result is not a valid format.
   */
  async save(currency: string, patch: CurrencyFormatPatch): Promise<CurrencyFormat> {
    const code = currency.trim()
    if (code === '') throw new Error('Enter a currency code, e.g. EUR or BTC.')
    const id = currencyFormatId(code)
    return this.db.transaction(async (tx) => {
      const existing = await this.find(tx, code, { live: false })
      const { symbol, position, space, decimals, units } =
        existing !== null && existing.deleted_at_utc === null
          ? existing
          : (CURRENCY_FORMAT_SEED.find((r) => r.currency === code) ??
            formatFromDefault(
              code,
              (await this.find(tx, DEFAULT_FORMAT_CURRENCY, { live: true })) ?? SEED_DEFAULT_FORMAT,
            ))
      const format: CurrencyFormatSpec = {
        symbol,
        position,
        space,
        decimals,
        units,
        ...setFields(patch),
        currency: code,
      }
      validate(format)
      const now = instantToColumn(new Date())
      const values = [
        format.symbol,
        format.position,
        booleanToColumn(format.space),
        format.decimals,
        unitsToColumn(format.units),
      ]
      if (existing) {
        await tx.run(
          `UPDATE currency_formats
           SET symbol = ?, position = ?, space = ?, decimals = ?, units = ?,
               updated_at_utc = ?, deleted_at_utc = NULL
           WHERE id = ?`,
          [...values, now, id],
        )
      } else {
        await tx.run(
          `INSERT INTO currency_formats
             (id, currency, symbol, position, space, decimals, units, created_at_utc, updated_at_utc)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [id, code, ...values, now, now],
        )
      }
      return (await this.find(tx, code, { live: true }))!
    })
  }

  /** Soft delete: the currency falls back to the '*' row. Refuses '*'. */
  async delete(currency: string): Promise<void> {
    const code = currency.trim()
    if (code === DEFAULT_FORMAT_CURRENCY) {
      throw new Error('The default currency format cannot be deleted.')
    }
    const now = instantToColumn(new Date())
    await this.db.run(
      `UPDATE currency_formats SET deleted_at_utc = ?, updated_at_utc = ?
       WHERE id = ? AND deleted_at_utc IS NULL`,
      [now, now, currencyFormatId(code)],
    )
  }

  private async find(
    sql: SqlExecutor,
    currency: string,
    { live }: { live: boolean },
  ): Promise<CurrencyFormat | null> {
    const rows = await sql.exec<CurrencyFormatRow>(
      `SELECT * FROM currency_formats WHERE id = ?${live ? ' AND deleted_at_utc IS NULL' : ''}`,
      [currencyFormatId(currency)],
    )
    return rows.length === 0 ? null : rowToCurrencyFormat(rows[0]!)
  }
}
