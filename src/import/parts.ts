import type { UUID } from '../db/uuid'
import { identitiesDiffer, type FileIdentity } from './identity'
import type { ParsedLine, PartAnswer, PartKey, PartView } from './types'

/** What the account question shows of a part before it is answered (design §11.2). */
export type PartShape = Omit<PartView, 'answer' | 'answer_source' | 'ranked'>

/** The part a line belongs to: source, product, currency and pocket (`PartKey`). */
export function partKeyOf(line: ParsedLine): PartKey {
  return `${line.source}|${line.product}|${line.currency}|${line.pocket ?? ''}`
}

/** The parts of one file in the order their first line appears, each with its line count. */
export function partsOf(fileId: UUID, lines: readonly ParsedLine[]): PartShape[] {
  const parts = new Map<PartKey, PartShape>()
  for (const line of lines) {
    const key = partKeyOf(line)
    const part = parts.get(key)
    if (part) part.lines += 1
    else
      parts.set(key, {
        file_id: fileId,
        key,
        product: line.product,
        currency: line.currency,
        pocket: line.pocket,
        lines: 1,
      })
  }
  return [...parts.values()]
}

/**
 * Whether a part is the lines of a pocket product that name no pocket: its
 * product has pockets in the same file and this part names none. Those lines are
 * decided one by one (design §11.3), not asked as an account. A part of a
 * product with no pocket at all (Current) is an ordinary account question.
 * A savings statement's lines always name their pocket, so it has no such part.
 */
export function isLineByLine(part: PartShape, all: readonly PartShape[]): boolean {
  return (
    part.pocket === null &&
    all.some((p) => p !== part && p.product === part.product && p.pocket !== null)
  )
}

/**
 * The sources whose parts are one question (MTKR-324, Pavel 2026-12-15: "I'd say it should"):
 * Revolut's CSV and account PDF list the same products and pockets, so the rule an answer keeps
 * covers the part in either format.
 */
const FAMILY: Readonly<Record<string, string>> = {
  'revolut-csv': 'revolut',
  'revolut-pdf': 'revolut',
}

/**
 * The key a part rule keeps for a part (`ImportRulePattern` `part`): a Revolut CSV's or account
 * PDF's part under its family's key (`revolut|Current|EUR|`), any other part under its own. A rule
 * kept under a source's own key before (`revolut-csv|Current|EUR|`) is the same question.
 */
export function ruleKeyOf(key: PartKey): PartKey {
  const bar = key.indexOf('|')
  const family = FAMILY[key.slice(0, bar)]
  return family === undefined ? key : `${family}${key.slice(bar)}`
}

/** What the account question asks once across files: the product, currency and pocket of a part. */
export function foldKeyOf(key: PartKey): string {
  return key.slice(key.indexOf('|') + 1)
}

/** A file as the account question folds its parts. */
export interface FoldFile {
  id: UUID
  parts: readonly PartView[]
  identity: FileIdentity | null
  /**
   * Whose statement the question takes it for, when that is not `identity`: a savings statement
   * that does not say whose it is, tied to files that do (`FileIdentities.foldIdentity`, STMT-03.29).
   */
  fold_identity?: FileIdentity | null
  /** The files of the review this one is tied to (`fileIdentities`). */
  tied: readonly UUID[]
  /**
   * The files that are its statement in another format (`FileIdentities.twins`, MTKR-364): their
   * same part is one account's, so "Different accounts" never asks for them apart.
   */
  twins?: readonly UUID[]
}

/** One row of the account question: a part, or the same part of files the review ties together. */
export interface PartRow {
  /** Stable while its first part stays first: the fold key and the first part's file. */
  key: string
  members: { file_id: UUID; part: PartView }[]
}

/** The files the question shows under one heading (tied together), with their rows. */
export interface PartSection {
  file_ids: UUID[]
  rows: PartRow[]
}

/** The name of a part of a file in a "Different accounts" split (`PartRow` members kept apart). */
export function memberKey(fileId: UUID, part: PartKey): string {
  return `${fileId}\n${foldKeyOf(part)}`
}

/** Whether two answers are the same: one account, ignoring, or read line by line. */
export function sameAnswer(a: PartAnswer, b: PartAnswer): boolean {
  if ('account_id' in a) return 'account_id' in b && a.account_id === b.account_id
  if ('ignore' in a) return 'ignore' in b
  return 'line_by_line' in b
}

/**
 * The account question's sections and rows (MTKR-324): the files tied together (`tied`) under one
 * heading, and in it one row per part, which folds the same part (`foldKeyOf`) of several files
 * when:
 * - its file is tied to a file already in the row (a CSV and its PDF, a savings statement and the
 *   account statement of its pocket): never by the part's name alone; a part tied to two rows
 *   joins them both into one (two exports of one account, each tied only to a PDF dropped after
 *   them), so the rows do not depend on the order the files came in;
 * - its identity (`fold_identity` when given) does not differ from any of theirs
 *   (`identitiesDiffer`), and is known when theirs are and unknown when theirs are: another
 *   holder's or another IBAN's statement is never folded, nor a file that does not say whose it is
 *   with one that does, except a savings statement taken for the files it is tied to;
 * - its answer does not differ from theirs (an unanswered part joins any), and a part read line by
 *   line joins only parts read line by line;
 * - none of them is in `split` (`memberKey`: "Different accounts" asked for one row per file),
 *   except that the files of one statement in two formats (`twins`) stay one row (MTKR-364).
 * Files, rows and parts keep the files' order and their parts' order.
 */
export function foldPartRows(
  files: readonly FoldFile[],
  split: ReadonlySet<string> = new Set(),
): PartSection[] {
  // The files tied together, each group in file order, the groups by their first file. A tie to
  // a file not shown here is not followed.
  const byId = new Map(files.map((f) => [f.id as string, f]))
  const order = new Map(files.map((x, i) => [x.id as string, i]))
  const group = new Map<UUID, number>()
  const sections: PartSection[] = []
  for (const f of files) {
    if (group.has(f.id)) continue
    const index = sections.length
    const ids: UUID[] = []
    const queue = [f.id]
    while (queue.length > 0) {
      const id = queue.shift()!
      if (group.has(id)) continue
      group.set(id, index)
      ids.push(id)
      for (const t of byId.get(id)?.tied ?? []) if (byId.has(t) && !group.has(t)) queue.push(t)
    }
    ids.sort((a, b) => order.get(a)! - order.get(b)!)
    sections.push({ file_ids: ids, rows: [] })
  }
  type Member = PartRow['members'][number]
  const lineByLine = (m: Member) => isLineByLine(m.part, byId.get(m.file_id)?.parts ?? [])
  const apart = (m: Member) => split.has(memberKey(m.file_id, m.part.key))
  const identityOf = (m: Member) => {
    const f = byId.get(m.file_id)!
    return f.fold_identity !== undefined ? f.fold_identity : f.identity
  }
  /** Whether two parts are of files that are one statement in two formats. */
  const twins = (a: Member, b: Member) => byId.get(a.file_id)?.twins?.includes(b.file_id) === true
  /**
   * Whether two parts may be one row's: other files, not asked apart unless one statement's,
   * whose identities agree (both known and not differing, or both unknown) and whose answers agree.
   */
  const together = (a: Member, b: Member) =>
    ((!apart(a) && !apart(b)) || twins(a, b)) &&
    a.file_id !== b.file_id &&
    (identityOf(a) === null) === (identityOf(b) === null) &&
    !identitiesDiffer(identityOf(a), identityOf(b)) &&
    lineByLine(a) === lineByLine(b) &&
    (a.part.answer === null || b.part.answer === null || sameAnswer(a.part.answer, b.part.answer))
  const tiedTo = (m: Member, row: PartRow) =>
    row.members.some((r) => byId.get(m.file_id)!.tied.includes(r.file_id))
  for (const section of sections) {
    for (const fileId of section.file_ids) {
      for (const part of byId.get(fileId)!.parts) {
        const member: Member = { file_id: fileId, part }
        const fold = foldKeyOf(part.key)
        // Every row the part could join: it may tie two rows that were apart until now (two
        // exports of one account, each tied only to the PDF dropped after them).
        const joins = section.rows.filter(
          (r) =>
            foldKeyOf(r.members[0]!.part.key) === fold &&
            tiedTo(member, r) &&
            r.members.every((m) => together(m, member)),
        )
        const [row, ...more] = joins
        if (row === undefined) {
          section.rows.push({ key: `${fold}\n${fileId}`, members: [member] })
          continue
        }
        row.members.push(member)
        for (const other of more) {
          if (!other.members.every((o) => row.members.every((m) => together(o, m)))) continue
          row.members.push(...other.members)
          section.rows.splice(section.rows.indexOf(other), 1)
        }
        row.members.sort((a, b) => order.get(a.file_id)! - order.get(b.file_id)!)
      }
    }
  }
  return sections
}
