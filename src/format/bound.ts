import type { Relation } from '@/money/totals'
import { roundsToZero } from '@/format/currency'

/**
 * Where the comparison sign of a partly-known total goes (a device setting, 'layout.boundStyle'):
 * 'at-least' — "≥ −10.00€", the magnitude is at least this much, before the minus (default);
 * 'value' — "≤ −10.00€", the exact relation of the signed value, before the minus;
 * 'after-sign' — "−≥10.00€", the magnitude's relation after the minus.
 */
export const BOUND_STYLES = ['at-least', 'value', 'after-sign'] as const
export type BoundStyle = (typeof BOUND_STYLES)[number]

/** ≥ and ≤ turn into each other; ≈ stays. */
export function flipRelation(r: Relation): Relation {
  return r === '≥' ? '≤' : r === '≤' ? '≥' : r
}

export interface BoundedParts {
  sign: '' | '−' | '+'
  symbol: Relation | undefined
  /** The sign comes before the symbol (and the two touch the amount with no space). */
  signFirst: boolean
}

/**
 * How a signed amount with a relation reads. `relation` relates the true value to the shown `value`
 * (as sumConverted returns it for signed sums). 'at-least' and 'after-sign' show the relation of the
 * magnitude ("at least this much": flipped for a negative value); 'value' shows it as given. ≈ never
 * flips. The sign goes before the relation for 'after-sign', after it otherwise. `plus` writes "+"
 * before a positive value. A converted amount (`currency` given) that rounds to zero reads as a
 * plain zero: no sign, and its relation is not flipped (RATES-02.13).
 */
export function boundedParts(
  value: number,
  relation: Relation | undefined,
  plus: boolean,
  style: BoundStyle,
  currency?: string,
): BoundedParts {
  if (currency !== undefined && roundsToZero({ value, currency })) {
    return { sign: '', symbol: relation, signFirst: style === 'after-sign' }
  }
  const sign = value < 0 ? '−' : value > 0 && plus ? '+' : ''
  const symbol = relation && value < 0 && style !== 'value' ? flipRelation(relation) : relation
  return { sign, symbol, signFirst: style === 'after-sign' }
}

/**
 * What stands before the digits: "≥ −", "−≥", "≈ ", "−". The sign is left out when `showSign` is
 * false (a hidden amount keeps it only when asked to). The space follows the symbol, except after
 * a sign that comes first ("−≥10.00€").
 */
export function boundLead(parts: BoundedParts, showSign: boolean): string {
  const sign = showSign ? parts.sign : ''
  if (!parts.symbol) return sign
  if (parts.signFirst) return sign ? `${sign}${parts.symbol}` : `${parts.symbol} `
  return `${parts.symbol} ${sign}`
}
