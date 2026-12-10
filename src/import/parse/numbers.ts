// One number reader for every PDF parser (design §7.4). Digits become exact integers (value and
// scale, like MoneyAmount's unscaled value and scale), never through parseFloat. The separators
// are inferred once per file.
//
// Read: `1,234.56`, `1.234,56`, `1 234,56` (space, U+00A0, U+202F), `1'234.56`; a leading or
// trailing symbol (`€`, `$`, `֏`, `₸`) or ISO code; the signs `-`, `−` (U+2212), a trailing minus
// and parentheses.

export interface NumberStyle {
  decimal: '.' | ','
  group: '' | ',' | '.' | ' ' | "'"
}

export interface ParsedAmount {
  value: number
  scale: number
  currency: string | null
  negative: boolean
}

interface Split {
  core: string
  currency: string | null
  negative: boolean
}

const CORE = /\d(?:[\d\s'.,]*\d)?/
const CURRENCY = /^(?:\p{Sc}+|[A-Z]{3})$/u

/** Cuts a text into its digits (spaces of every kind folded to U+0020), currency and sign. */
function split(text: string, currencies: readonly string[] = []): Split | null {
  let s = text.trim()
  let negative = false
  const paren = /^\((.*)\)$/s.exec(s)
  if (paren) {
    negative = true
    s = paren[1]!.trim()
  }
  const match = CORE.exec(s)
  if (!match) return null
  const before = s.slice(0, match.index)
  const after = s.slice(match.index + match[0].length)
  if (/[-−]/.test(before) || /[-−]/.test(after)) negative = true
  const cleanBefore = before.replace(/[+\-−\s()]/g, '')
  const cleanAfter = after.replace(/[+\-−\s()]/g, '')
  if (cleanBefore !== '' && cleanAfter !== '') return null
  const currency = cleanBefore || cleanAfter || null
  if (currency !== null && !CURRENCY.test(currency) && !currencies.includes(currency)) return null
  return { core: match[0].replace(/\s/g, ' '), currency, negative }
}

function digitsToNumber(digits: string): number | null {
  const value = Number(digits)
  return Number.isSafeInteger(value) ? value : null
}

function readCore(
  core: string,
  style: NumberStyle,
): { value: number; scale: number } | 'tooLarge' | null {
  const other = style.decimal === '.' ? ',' : '.'
  const parts = core.split(style.decimal)
  if (parts.length > 2) return null
  const [intText, fracText = ''] = parts as [string, string?]
  if (!/^\d*$/.test(fracText)) return null
  let intDigits: string
  if (/^\d+$/.test(intText)) {
    intDigits = intText
  } else {
    if (style.group === '') return null
    const groups = intText.split(style.group)
    if (groups.some((g, i) => !(i === 0 ? /^\d{1,3}$/ : /^\d{3}$/).test(g))) return null
    intDigits = groups.join('')
  }
  if (style.group !== other && fracText.includes(other)) return null
  const value = digitsToNumber(intDigits + fracText)
  return value === null ? 'tooLarge' : { value, scale: fracText.length }
}

/**
 * Like `parseAmount`, but says why a text is not read. `currencies` lists the codes beyond the
 * three-uppercase-letter ones (and the currency symbols) that count as a currency.
 */
export function readAmount(
  text: string,
  style: NumberStyle,
  currencies: readonly string[] = [],
): { amount: ParsedAmount } | { error: string } {
  const parts = split(text, currencies)
  const read = parts ? readCore(parts.core, style) : null
  if (!parts || read === null) return { error: `Cannot read the number "${text}".` }
  if (read === 'tooLarge') return { error: `The number "${text}" is too large.` }
  return { amount: { ...read, currency: parts.currency, negative: parts.negative } }
}

export function parseAmount(
  text: string,
  style: NumberStyle,
  currencies: readonly string[] = [],
): ParsedAmount | null {
  const result = readAmount(text, style, currencies)
  return 'amount' in result ? result.amount : null
}

/**
 * One style for the whole file. A value with both separators decides (the last one is the
 * decimal); a space or apostrophe is a group; one separator followed by exactly three digits in
 * every sample is a group separator, otherwise a decimal one.
 */
export function inferNumberStyle(
  samples: readonly string[],
  currencies: readonly string[] = [],
): NumberStyle | { error: string; code?: 'unreadable' } {
  if (samples.length === 0) return { error: 'There are no numbers to read.' }
  const found: { decimal: '.' | ',' | null; group: NumberStyle['group'] | null } = {
    decimal: null,
    group: null,
  }
  const ambiguous = new Set<'.' | ','>()
  const conflict = { error: 'The numbers use more than one separator style.' }
  const setDecimal = (c: '.' | ','): boolean => {
    if (found.decimal !== null && found.decimal !== c) return false
    found.decimal = c
    return true
  }
  const setGroup = (c: NumberStyle['group']): boolean => {
    if (found.group !== null && found.group !== c) return false
    found.group = c
    return true
  }

  for (const sample of samples) {
    const parts = split(sample, currencies)
    // `code` says it for callers, so none matches the words.
    if (!parts) return { error: `Cannot read the number "${sample}".`, code: 'unreadable' }
    const { core } = parts
    const hasComma = core.includes(',')
    const hasDot = core.includes('.')
    const spaceGroup = core.includes(' ') ? ' ' : core.includes("'") ? "'" : null
    let ok = true
    if (hasComma && hasDot) {
      const d = core.lastIndexOf(',') > core.lastIndexOf('.') ? ',' : '.'
      ok = spaceGroup === null && setDecimal(d) && setGroup(d === ',' ? '.' : ',')
    } else if (hasComma || hasDot) {
      const c = hasComma ? ',' : '.'
      const count = core.split(c).length - 1
      const tail = core.slice(core.lastIndexOf(c) + 1)
      if (spaceGroup !== null) ok = count === 1 && setDecimal(c) && setGroup(spaceGroup)
      else if (count > 1) ok = setGroup(c)
      else if (tail.length === 3 && !core.startsWith('0')) ambiguous.add(c)
      else ok = setDecimal(c)
    } else if (spaceGroup !== null) {
      ok = setGroup(spaceGroup)
    }
    if (!ok) return conflict
  }

  if (ambiguous.size === 2 && found.decimal === null && found.group === null) return conflict
  for (const c of ambiguous) {
    const other = c === ',' ? '.' : ','
    if (found.decimal === c || found.group === c) continue
    if (found.decimal !== null || found.group !== null) {
      // One role is taken by another character: this one is the free role's.
      if (!(found.decimal === other ? setGroup(c) : setDecimal(c))) return conflict
    } else if (!setGroup(c) || !setDecimal(other)) {
      return conflict
    }
  }

  const style: NumberStyle = {
    decimal: found.decimal ?? (found.group === '.' ? ',' : '.'),
    group: found.group ?? '',
  }
  for (const sample of samples) {
    const result = readAmount(sample, style, currencies)
    if ('error' in result) return result
  }
  return style
}
