// What an import read for a transaction (`transactions.description__auto`: OCR, a bank API, a
// statement), as the dialog's read-only Auto note shows it in edit mode.
//
// PROVISIONAL: the importers' format is not decided yet. Until it is, any JSON object shows as
// its own lines; once the format is fixed, this is where its fields get their wording.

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
 * "key: value" line, in the object's order. Empty values are left out; null when nothing is left
 * to show (`{}`, or only empty values).
 */
export function autoNoteText(value: Record<string, unknown>): string | null {
  const text = typeof value.text === 'string' && !isEmpty(value.text) ? value.text : null
  const lines = Object.entries(value)
    .filter(([key, v]) => !(key === 'text' && typeof v === 'string') && !isEmpty(v))
    .map(([key, v]) => `${key}: ${valueText(v)}`)
  const all = text === null ? lines : [text, ...lines]
  return all.length === 0 ? null : all.join('\n')
}
