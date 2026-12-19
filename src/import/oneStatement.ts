import type { ShortId } from '../db/shortId'
import type { ImportLine } from '../db/types'
import type { UUID } from '../db/uuid'
import { bridgesOf, bridgesOfRecorded, recordedFieldsOf } from './bridges'
import { sharedInCommonDays } from './identity'
import { foldKeyOf, sameAnswer } from './parts'
import { textMatch } from './textMatch'
import type { ParsedLine, PartAnswer, PartKey, PartView } from './types'

// One statement, one account (MTKR-364). A Revolut statement may come as a CSV and as a PDF: the
// same lines with the same balances. Their lines are one bank line only on one account (the CSV
// and the PDF recognise each other within an account, STMT-07), so the same part of the two files
// is one account's, and so are the lines of it imported before, in either format: a line and its
// twin on two accounts are two rows. Pure.

/** The sources whose completed lines carry a `stmt` bridge: a Revolut CSV's and an account PDF's. */
const STATEMENT_FAMILY: readonly string[] = ['revolut-csv', 'revolut-pdf']

const stmtOf = (keys: readonly string[]) => keys.filter((k) => k.startsWith('stmt|'))

/**
 * One bank line's mark in either format: its `stmt` bridge (product, day, amount and balance) and
 * its text's match form (`textMatch`). The CSV and the PDF of one statement write the same text for
 * a line, and two accounts' lines that share day, amount and balance by chance do not. One format
 * may word a line longer ("Lidl Dienstleistung" against "Lidl"), so a text meets another that
 * starts with all its words; a line with no text is told by its bridge alone (`marksMeet`). Only
 * the first word would not do: two people's transfers that share day, amount and balance by chance
 * start alike ("Transfer to …").
 */
export interface LineMark {
  stmt: string
  /** `textMatch` of its text: its words, one space apart; '' when it has none. */
  text: string
}

const marksOfText = (stmt: readonly string[], text: string): LineMark[] =>
  stmt.map((k) => ({ stmt: k, text: textMatch(text) }))

/** Whether a text's words are the first words of another's (an empty text's are of any). */
const startsWith = (long: string, short: string) =>
  short === '' || long === short || long.startsWith(`${short} `)

/**
 * Whether two marks are one bank line's: the same bridge, and one text the start of the other,
 * word by word (no text at all on one side meets any).
 */
export function marksMeet(a: LineMark, b: LineMark): boolean {
  return a.stmt === b.stmt && (startsWith(a.text, b.text) || startsWith(b.text, a.text))
}

/** A staged line's marks; none for a line of another source than a CSV or an account PDF. */
export function marksOf(line: ParsedLine): LineMark[] {
  if (!STATEMENT_FAMILY.includes(line.source)) return []
  return marksOfText(stmtOf(bridgesOf(line, '')), line.text)
}

/** An account's recorded statement lines that still hold a row, by their `stmt` bridges. */
export interface RecordedStatement {
  /** Every `stmt` bridge of the account's such lines. */
  bridges: Set<string>
  /** The marks (`marksOf`) of the account's such lines: their texts by bridge. */
  twins: Map<string, Set<string>>
  /** Each such line's id and bridges. */
  lines: { id: UUID; stmt: string[] }[]
}

/**
 * The recorded lines of a Revolut CSV or account PDF that still hold a live row
 * (`transaction_id` in `live`), by account. A line recorded as ignored, or whose row was deleted
 * since, holds no row a twin could repeat.
 */
export function recordedStatements(
  recorded: readonly ImportLine[],
  live: (transactionId: UUID) => boolean,
): Map<ShortId, RecordedStatement> {
  const out = new Map<ShortId, RecordedStatement>()
  for (const r of recorded) {
    if (r.deleted_at_utc !== null || r.transaction_id === null || !live(r.transaction_id)) continue
    if (!STATEMENT_FAMILY.includes(r.source)) continue
    const stmt = stmtOf(bridgesOfRecorded(r))
    if (stmt.length === 0) continue
    let held = out.get(r.account_id)
    if (held === undefined) {
      held = { bridges: new Set(), twins: new Map(), lines: [] }
      out.set(r.account_id, held)
    }
    for (const k of stmt) held.bridges.add(k)
    for (const m of marksOfText(stmt, recordedFieldsOf(r)?.text ?? ''))
      held.twins.set(m.stmt, (held.twins.get(m.stmt) ?? new Set()).add(m.text))
    held.lines.push({ id: r.id, stmt })
  }
  return out
}

/**
 * The accounts a part's lines are recorded under already, in either format of its statement (a
 * Revolut CSV's or account PDF's part; none for any other): an account holding a line that left
 * staging from another file of its statement (`left`, an Import of this review took it) with one of the
 * part's `stmt` bridges, or one holding at least two, and at least half, of the part's bridges in
 * the days both cover (`sharedInCommonDays`, the majority that ties a CSV to its PDF: two accounts
 * share a few such lines by chance). Sorted.
 */
export function recordedOn(
  lines: readonly ParsedLine[],
  byAccount: ReadonlyMap<ShortId, RecordedStatement>,
  left: ReadonlySet<string>,
): ShortId[] {
  const part = new Set(
    lines
      .filter((l) => STATEMENT_FAMILY.includes(l.source))
      .flatMap((l) => stmtOf(bridgesOf(l, ''))),
  )
  if (part.size === 0) return []
  const out: ShortId[] = []
  for (const [account, held] of byAccount) {
    const fromLeft = held.lines.some((l) => left.has(l.id) && l.stmt.some((k) => part.has(k)))
    if (fromLeft || sharedInCommonDays(part, held.bridges) !== null) out.push(account)
  }
  return out.sort()
}

/**
 * The accounts holding, with its row, a line that is one of a part's lines in either format: the
 * same day, amount, balance and text (`marksMeet`). One line binds nothing (`recordedOn` does,
 * by the majority), but it makes the part asked, naming that account (`disagreeing`). Sorted.
 */
export function matchedOn(
  lines: readonly ParsedLine[],
  byAccount: ReadonlyMap<ShortId, RecordedStatement>,
): ShortId[] {
  const marks = lines.flatMap(marksOf)
  if (marks.length === 0) return []
  const out: ShortId[] = []
  for (const [account, held] of byAccount) {
    const meets = (m: LineMark) =>
      [...(held.twins.get(m.stmt) ?? [])].some((text) => marksMeet(m, { stmt: m.stmt, text }))
    if (marks.some(meets)) out.push(account)
  }
  return out.sort()
}

/**
 * The answers that disagree for the same part of the files that are one statement (MTKR-364), and
 * of its lines recorded already: the answers its files' parts have (the user's, a rule's, the
 * evidence's, one kept at a partial Import) when they are not one, or the accounts named for it
 * when they are not one: those answers' accounts, the accounts its lines are recorded under
 * already (`recorded`), and, where the statement shows it is an account's (`recorded`, or
 * `placed`: the account a CSV's opening and a rule place it on), the accounts the rules answering
 * it name (`ruled`): stored rules that disagree with where its lines are answer nothing. Ignoring
 * the lines adds nothing, so it never disagrees with where they are recorded. Null when they agree,
 * or say nothing: a part with no answer stays open, one a file leaves open is asked as before.
 * A line of it that another account holds, or another file of the review answered otherwise
 * (`matched`, `matchedOn`), names that account too, until the user answers it: his answer in every
 * file settles such single lines, one of which binds nothing. The user's answer in every file that
 * is Ignore or one of the accounts its lines are recorded under settles where they are: a statement recorded under two accounts already is answered by him, never asked
 * for ever (the rules answering it still count: his answer replaces the one of its statement).
 */
export function disagreeing(
  members: readonly Pick<PartView, 'answer' | 'answer_source'>[],
  recorded: readonly ShortId[],
  placed: readonly ShortId[],
  ruled: readonly ShortId[],
  matched: readonly ShortId[] = [],
): PartAnswer[] | null {
  const hand = members.find((m) => m.answer_source === 'asked')?.answer ?? null
  const byHand =
    hand !== null && members.every((m) => m.answer !== null && sameAnswer(m.answer, hand))
  const settled =
    byHand && ('ignore' in hand || ('account_id' in hand && recorded.includes(hand.account_id)))
  const found: PartAnswer[] = []
  const add = (answer: PartAnswer) => {
    if (!found.some((f) => sameAnswer(f, answer))) found.push(answer)
  }
  for (const m of members) if (m.answer !== null) add(m.answer)
  const answers = found.length
  for (const id of [...(settled ? [] : recorded), ...placed, ...(byHand ? [] : matched)])
    add({ account_id: id })
  if (recorded.length + placed.length + matched.length > 0)
    for (const id of ruled) add({ account_id: id })
  const accounts = found.filter((a) => 'account_id' in a).length
  return answers > 1 || accounts > 1 ? found : null
}

/** A file as `splitOf` reads it: its parts, and the files that are its statement in another format. */
export interface StatementFile {
  id: UUID
  name: string
  twins: readonly UUID[]
  parts: readonly Pick<PartView, 'key' | 'answer' | 'recorded_on'>[]
}

/**
 * Why answers would split one statement over two accounts (MTKR-364), in plain words; null when
 * they do not: the same part of two files of one statement with two answers, or a part answered
 * with an account other than the ones its lines are recorded under already. An Import refuses it.
 */
export function splitOf(
  files: readonly StatementFile[],
  nameOf: (account: ShortId) => string,
): string | null {
  const byId = new Map(files.map((f) => [f.id as string, f]))
  for (const file of files) {
    for (const part of file.parts) {
      const answer = part.answer
      if (answer === null || 'line_by_line' in answer) continue
      for (const twinId of file.twins) {
        const twin = byId.get(twinId)
        const other = twin?.parts.find((p) => foldKeyOf(p.key) === foldKeyOf(part.key))
        if (twin === undefined || other?.answer == null || 'line_by_line' in other.answer) continue
        if (!sameAnswer(answer, other.answer))
          return `${file.name} and ${twin.name} are one statement: ${partWords(part.key)} goes to one account, not two.`
      }
      const words = recordedRefusal(file.name, part, answer, nameOf)
      if (words !== null) return words
    }
  }
  return null
}

/** A part as a sentence names it: "Current · EUR", "Deposit · "Rainy day"". */
export function partWords(key: PartKey): string {
  const [product, currency, pocket] = foldKeyOf(key).split('|')
  return pocket ? `${product} · "${pocket}"` : `${product} · ${currency}`
}

/**
 * Why `answer` cannot hold for a part whose lines are recorded already under other accounts
 * (`recorded_on`): its lines would come in again, as rows of another account. Null when it can
 * (ignoring the lines adds nothing).
 */
export function recordedRefusal(
  fileName: string,
  part: Pick<PartView, 'key' | 'recorded_on'>,
  answer: PartAnswer,
  nameOf: (account: ShortId) => string,
): string | null {
  const on = part.recorded_on ?? []
  if (on.length === 0 || !('account_id' in answer) || on.includes(answer.account_id)) return null
  const names = on.map(nameOf)
  return `The ${partWords(part.key)} lines of ${fileName} were imported to ${names.join(' and ')} already: importing them to ${nameOf(answer.account_id)} would add them twice. Pick ${names.join(' or ')}, or delete those rows first.`
}
