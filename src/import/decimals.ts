import type { MoneyAmount } from '../db/MoneyAmount'

// Exact decimals for the import's keys and comparisons: an integer and its scale, never a float.
// Keys and bridges are persisted (in ids and in the table of lines), so `keyText` is frozen once
// written.

/** An exact decimal: an integer and its scale (-1234 at 2 → -12.34). */
export interface Decimal {
  readonly value: bigint
  readonly scale: number
}

export function decimalOf(amount: MoneyAmount): Decimal {
  return { value: BigInt(amount.value), scale: amount.scale }
}

/** '-12.34' → -1234 at 2; null for anything that is not a plain decimal. */
export function parseDecimal(text: string): Decimal | null {
  const m = /^(-?)(\d+)(?:\.(\d+))?$/.exec(text)
  if (!m) return null
  const fraction = m[3] ?? ''
  const value = BigInt(`${m[2]}${fraction}`)
  return { value: m[1] ? -value : value, scale: fraction.length }
}

/** The decimal at its own scale: -1234 at 2 → '-12.34', 0 at 2 → '0.00', -5 at 2 → '-0.05'. */
export function decimalText(d: Decimal): string {
  const negative = d.value < 0n
  const digits = (negative ? -d.value : d.value).toString().padStart(d.scale + 1, '0')
  const whole = digits.slice(0, digits.length - d.scale)
  const fraction = digits.slice(digits.length - d.scale)
  return `${negative ? '-' : ''}${whole}${d.scale > 0 ? `.${fraction}` : ''}`
}

/**
 * The decimal as a key writes it, whatever scale it was written at: at least two decimals,
 * more only where a digit needs them ('1500' and '1500.000' → '1500.00'; 0.125 → '0.125'). So
 * a source that writes an amount with other decimals than another still gives the same key.
 */
export function keyText(d: Decimal): string {
  let { value, scale } = d
  while (scale > 2 && value % 10n === 0n) {
    value /= 10n
    scale -= 1
  }
  if (scale < 2) {
    value *= 10n ** BigInt(2 - scale)
    scale = 2
  }
  return decimalText({ value, scale })
}

function atScale(d: Decimal, scale: number): bigint {
  return d.value * 10n ** BigInt(scale - d.scale)
}

/** The two decimals at their larger scale. */
export function aligned(a: Decimal, b: Decimal): [bigint, bigint, number] {
  const scale = Math.max(a.scale, b.scale)
  return [atScale(a, scale), atScale(b, scale), scale]
}

export function minus(a: Decimal, b: Decimal): Decimal {
  const [x, y, scale] = aligned(a, b)
  return { value: x - y, scale }
}

/** Below zero, zero or above zero, as -1, 0 or 1; the scale does not matter (1.5 = 1.50). */
export function compareDecimals(a: Decimal, b: Decimal): number {
  const [x, y] = aligned(a, b)
  return x < y ? -1 : x > y ? 1 : 0
}
