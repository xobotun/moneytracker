// What an import read for a transaction (`transactions.description__auto`: OCR, a bank API, a
// statement), as the dialog's read-only Auto note shows it in edit mode.
//
// The import's format is `autoSummary` (src/import/autoSummary.ts): `text`, then the keys
// worded in FIELD_LABELS, and `note`, Pavel's note from an edit he kept of an imported line he
// then added to one of his rows (`withNote`, src/import/reviewPatch.ts). A row the MoneyLover
// import added carries `source` and `category` (`addInput`, src/import/moneylover/transfers.ts).
// Any other key shows as "key: value" (OCR and the like).

/** The wording of the keys an import writes (design §6.4). */
const FIELD_LABELS: Readonly<Record<string, string>> = {
  source: 'Statement',
  type: 'Type',
  started: 'Started',
  completed: 'Completed',
  booked: 'Booked',
  fee: 'Fee',
  paid: 'Paid',
  rate: 'Rate',
  at: 'At',
  card: 'Card',
  reference: 'Reference',
  iban: 'IBAN',
  note: 'Note',
  category: 'Category', // MoneyLover's category of a row its Add made (moneylover design §7)
}

/** Nothing to show: null, a blank string, an empty array or object. 0 and false are values. */
function isEmpty(value: unknown): boolean {
  if (value === null || value === undefined) return true
  if (typeof value === 'string') return value.trim() === ''
  if (Array.isArray(value)) return value.length === 0
  if (typeof value === 'object') return Object.keys(value).length === 0
  return false
}

/** A string as it is; a number, a boolean or a nested value as compact JSON. */
function valueText(value: unknown): string {
  return typeof value === 'string' ? value : JSON.stringify(value)
}

/**
 * The auto note's text: a string `text` first, as it is, then every other top-level key as a
 * "Label: value" line (the wording of FIELD_LABELS, else the key itself), in the object's order.
 * Empty values are left out; null when nothing is left to show (`{}`, or only empty values).
 */
export function autoNoteText(value: Record<string, unknown>): string | null {
  const text = typeof value.text === 'string' && !isEmpty(value.text) ? value.text : null
  const lines = Object.entries(value)
    .filter(([key, v]) => !(key === 'text' && typeof v === 'string') && !isEmpty(v))
    .map(([key, v]) => `${FIELD_LABELS[key] ?? key}: ${valueText(v)}`)
  const all = text === null ? lines : [text, ...lines]
  return all.length === 0 ? null : all.join('\n')
}
