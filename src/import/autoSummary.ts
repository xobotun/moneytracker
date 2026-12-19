// What an import writes into `transactions.description__auto` (design §6.4): the bank's text and
// the few fields worth reading. `autoNoteText` (src/transactions/autoNote.ts) words these keys.

import type { MoneyAmount } from '../db/MoneyAmount'
import type { ParsedLine } from './types'

/** An amount as plain digits with every stored decimal: `-12.30`. */
export function plainAmount(m: MoneyAmount): string {
  const digits = Math.abs(m.value)
    .toString()
    .padStart(m.scale + 1, '0')
  const whole = digits.slice(0, digits.length - m.scale)
  const decimals = m.scale > 0 ? `.${digits.slice(digits.length - m.scale)}` : ''
  return `${m.value < 0 ? '-' : ''}${whole}${decimals}`
}

function sourceName(line: ParsedLine): string {
  switch (line.source) {
    case 'revolut-csv':
      return line.pdf ? 'Revolut CSV + PDF' : 'Revolut CSV'
    case 'revolut-pdf':
      return 'Revolut PDF'
    case 'revolut-savings-pdf':
      return 'Revolut savings statement'
    case 'moneylover-csv':
      return 'MoneyLover'
  }
}

/**
 * The summary of a line, in the order `autoNoteText` shows it; empty fields are left out. A linked
 * line (a CSV line with its PDF's extras) says so in `source`.
 */
export function autoSummary(line: ParsedLine): Record<string, unknown> {
  const pdf = line.pdf
  const fee = line.fee.value !== 0 ? line.fee : (pdf?.fee ?? null)
  const out: Record<string, unknown> = {
    text: line.text,
    source: sourceName(line),
    type: line.type,
    started: line.started,
    completed: line.completed,
    booked: line.date,
    fee: fee && fee.value !== 0 ? plainAmount(fee) : null,
    paid: pdf?.purchase ? `${plainAmount(pdf.purchase)} ${pdf.purchase.currency}` : null,
    rate: pdf?.rate ?? null,
    at: pdf ? [pdf.to, pdf.city].filter((p) => p && p.trim() !== '').join(', ') : null,
    card: pdf?.card ?? null,
    reference: pdf?.reference ?? null,
    iban: pdf?.iban ?? null,
  }
  for (const key of Object.keys(out)) {
    const v = out[key]
    if (v === null || v === undefined || (typeof v === 'string' && v.trim() === '')) delete out[key]
  }
  return out
}
