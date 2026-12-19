import type { ImportRuleIdentity } from '../db/types'
import { nameBasedId, type UUID } from '../db/uuid'
import { bridgesOf, dayOf, fieldsOf, isCurrentMove, netOf, pocketMoveNamed } from './bridges'
import { keyText } from './decimals'
import type { AccountHints, FileFormat, ParsedLine } from './types'

// Whose statement a file is, and which files of a review show the same account (MTKR-324). Two
// people's Revolut statements carry the same part names ("Current · EUR"), so a part's answer is
// kept with the identity it was answered under, and the account question asks once for the parts
// of files the review ties together. Pure.

/**
 * Whose statement a file is, as far as it says: its IBAN and its holders, each hashed (`ibanKey`,
 * `holderKey`) so a part rule can keep it with no name or IBAN reaching the synced rules. The
 * same shape as a part rule's `identity`.
 */
export type FileIdentity = ImportRuleIdentity

/** A holder's name as compared: accents off, case folded, spaces collapsed. */
export function normaliseHolder(name: string): string {
  return name.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().replace(/\s+/g, ' ').trim()
}

/** A holder's name hashed (name-based, the same on every device). */
export function holderKey(name: string): string {
  return nameBasedId('import_holder', normaliseHolder(name))
}

/** An IBAN hashed, spaces dropped and in capitals. */
export function ibanKey(iban: string): string {
  return nameBasedId('import_iban', iban.replace(/\s+/g, '').toUpperCase())
}

/**
 * The identity a file states itself: an account PDF its IBAN and holders, a savings statement its
 * holder. A CSV states none (`fileIdentities` gives it its PDF's); null when nothing is read.
 */
export function ownIdentity(file: {
  format: FileFormat
  hints: Pick<AccountHints, 'iban' | 'holders'>
}): FileIdentity | null {
  if (file.format !== 'revolut-pdf' && file.format !== 'revolut-savings-pdf') return null
  const iban = file.format === 'revolut-pdf' && file.hints.iban ? ibanKey(file.hints.iban) : null
  const holders = [...new Set((file.hints.holders ?? []).map(holderKey))].sort()
  return iban === null && holders.length === 0 ? null : { iban, holders }
}

/**
 * Whether two identities are surely of different accounts: two IBANs that differ (an IBAN agreeing
 * settles it whatever the names), else two sets of holders neither of which holds the other (a
 * savings statement's one holder is among a joint account's). An identity not known never differs.
 */
export function identitiesDiffer(a: FileIdentity | null, b: FileIdentity | null): boolean {
  if (a === null || b === null) return false
  if (a.iban !== null && b.iban !== null) return a.iban !== b.iban
  if (a.holders.length === 0 || b.holders.length === 0) return false
  const within = (x: readonly string[], y: readonly string[]) => x.every((h) => y.includes(h))
  return !within(a.holders, b.holders) && !within(b.holders, a.holders)
}

/** One identity from several that do not differ: the first IBAN, every holder. Null when none says anything. */
export function mergeIdentities(list: readonly (FileIdentity | null)[]): FileIdentity | null {
  let iban: string | null = null
  const holders = new Set<string>()
  for (const i of list) {
    if (i === null) continue
    iban ??= i.iban
    for (const h of i.holders) holders.add(h)
  }
  return iban === null && holders.size === 0 ? null : { iban, holders: [...holders].sort() }
}

/** Whether two identities are the same, field by field (null only equals null). */
export function sameIdentity(a: FileIdentity | null, b: FileIdentity | null): boolean {
  if (a === null || b === null) return a === b
  return (
    a.iban === b.iban &&
    a.holders.length === b.holders.length &&
    a.holders.every((h, i) => b.holders[i] === h)
  )
}

/** A staged file as identities and ties read it. */
export interface IdentityFile {
  id: UUID
  format: FileFormat
  hints: Pick<AccountHints, 'iban' | 'holders' | 'currency' | 'pockets'>
}

/** What `fileIdentities` gives: each file's identity, and the files each is tied to. */
export interface FileIdentities {
  /** Whose statement each file is, as its part rules keep it (STMT-03.16). */
  identity: Map<UUID, FileIdentity | null>
  /** File id → the files of the review it is tied to (both ways), in file order. */
  tied: Map<UUID, UUID[]>
  /**
   * Whose statement the account question takes each file for when it folds parts (`foldPartRows`):
   * its identity, or for a savings statement that does not say whose it is (its CSV export) that of
   * the files it is tied to, when they do not differ and every account statement among them says
   * whose it is (STMT-03.29); otherwise null. Never kept with a rule.
   */
  foldIdentity: Map<UUID, FileIdentity | null>
  /**
   * File id → the files of the review that are the same statement in another format (MTKR-364):
   * a CSV and the account PDFs it is tied to (STMT-03.25), a savings statement's CSV export and its
   * PDF (STMT-03.29), taken together while no two of them differ in whose they are. Their same
   * part is one account's: its lines are the same lines. A savings statement tied to an account
   * statement is the pocket's own statement, not this one. In file order; empty for none.
   */
  twins: Map<UUID, UUID[]>
}

const ACCOUNT_STATEMENT: readonly FileFormat[] = ['revolut-csv', 'revolut-pdf']

/** The day a `stmt` bridge names: `stmt|<product>|<day>|<amount>|<balance>`. */
const stmtDay = (key: string): string => key.split('|')[2] ?? ''

/** Fewer shared lines than this never tie two files: one line in common may be chance. */
const MIN_SHARED = 2

/**
 * How many of a CSV's `stmt` bridges an account PDF shares, when they are at least two and at
 * least half of the CSV's bridges in the days both files' bridges span (STMT-03.25); null when
 * fewer, or the two span no common day. A tie not made only means the file is asked on its own.
 * The same count tells a part's lines already recorded under an account (`recordedOn`, MTKR-364).
 */
export function sharedInCommonDays(csv: Set<string>, pdf: Set<string>): number | null {
  const span = (keys: Set<string>): [string, string] | null => {
    const days = [...keys].map(stmtDay).sort()
    return days.length === 0 ? null : [days[0]!, days[days.length - 1]!]
  }
  const a = span(csv)
  const b = span(pdf)
  if (a === null || b === null) return null
  const from = a[0] > b[0] ? a[0] : b[0]
  const to = a[1] < b[1] ? a[1] : b[1]
  const inCommon = [...csv].filter((k) => stmtDay(k) >= from && stmtDay(k) <= to)
  const shared = inCommon.filter((k) => pdf.has(k)).length
  return shared >= MIN_SHARED && shared * 2 >= inCommon.length ? shared : null
}

/** The day a line was written on: the CSV's Started day, a PDF's or a savings line's date (the `pocket` bridge's day). */
const writtenDay = (line: ParsedLine): string =>
  line.started !== null ? dayOf(line.started) : (line.date ?? '')

function take(counts: Map<string, number>, key: string): boolean {
  const n = counts.get(key) ?? 0
  if (n === 0) return false
  counts.set(key, n - 1)
  return true
}

function add(counts: Map<string, number>, key: string): void {
  counts.set(key, (counts.get(key) ?? 0) + 1)
}

/** The days two files' lines both cover, as the files wrote them; null when they share none. */
function commonDays(
  a: readonly ParsedLine[],
  b: readonly ParsedLine[],
): { from: string; to: string } | null {
  const span = (lines: readonly ParsedLine[]): [string, string] | null => {
    const days = lines.map(writtenDay).filter((d) => d !== '').sort()
    return days.length === 0 ? null : [days[0]!, days[days.length - 1]!]
  }
  const x = span(a)
  const y = span(b)
  if (x === null || y === null) return null
  return { from: x[0] > y[0] ? x[0] : y[0], to: x[1] < y[1] ? x[1] : y[1] }
}

/** A savings line's `pocket` bridge (its day and amount), if it has one. */
const pocketKeyOf = (line: ParsedLine): string | undefined =>
  bridgesOf(line, '').find((k) => k.startsWith('pocket|'))

/**
 * How many of a savings statement's lines an account statement meets, when they are at least two
 * and at least half of those it could list in the days both files cover (STMT-03.28); null when
 * fewer, or the two cover no common day. A line is met, once, by
 * - a Deposit line of the same day and amount that names the pocket or none (the `pocket`
 *   bridge), in a statement that lists the pocket's own Deposit lines (`listsPocket`), or
 * - for a move, a Current transfer line of the same day and the opposite amount whose text names
 *   the pocket the right way round (`pocketMoveNamed`, MATCH-08.6).
 * The lines counted are the pocket's moves and, only against a statement that lists the pocket's
 * Deposit lines, its interest: an export with no Deposit lines never shows interest, and a
 * savings statement is mostly interest. Lines are counted, not keys: two moves of one day and
 * amount need two lines.
 */
function pocketLinesMet(
  savings: readonly ParsedLine[],
  other: readonly ParsedLine[],
  pocket: string,
  listsPocket: boolean,
): number | null {
  const days = commonDays(savings, other)
  if (days === null) return null
  const { from, to } = days
  const deposits = new Map<string, number>() // `pocket|<day>|<amount>` → its Deposit lines
  const currents = new Map<string, number>() // the same key, as the pocket saw the move → its Current lines
  for (const line of other) {
    if (listsPocket && (line.pocket === null || line.pocket === pocket)) {
      for (const key of bridgesOf(line, '')) if (key.startsWith('pocket|')) add(deposits, key)
    }
    if (!isCurrentMove(line) || line.state === 'reverted') continue
    const net = netOf(line.source, fieldsOf(line))
    if (net === null || net.value === 0n) continue
    const way = pocketMoveNamed(line.text, pocket, line.currency)
    if (way !== (net.value < 0n ? 'to' : 'from')) continue
    add(currents, `pocket|${writtenDay(line)}|${keyText({ ...net, value: -net.value })}`)
  }
  let counted = 0
  let met = 0
  for (const line of savings) {
    const day = writtenDay(line)
    const move = line.kind === 'transfer'
    if (day < from || day > to || !(move || listsPocket)) continue
    const key = pocketKeyOf(line)
    if (key === undefined) continue
    counted += 1
    if (take(deposits, key) || (move && take(currents, key))) met += 1
  }
  return met >= MIN_SHARED && met * 2 >= counted ? met : null
}

/**
 * How many of a savings statement's lines another savings statement of the same pocket holds (the
 * same day and amount, counted line by line), when they are at least two and at least half of its
 * lines in the days both cover (STMT-03.29): one statement as CSV and as PDF holds them all, two
 * people's pockets of one name a few by chance. Null when fewer, or the two cover no common day.
 */
function savingsLinesShared(
  savings: readonly ParsedLine[],
  other: readonly ParsedLine[],
): number | null {
  const days = commonDays(savings, other)
  if (days === null) return null
  const theirs = new Map<string, number>()
  for (const line of other) {
    const key = pocketKeyOf(line)
    if (key !== undefined) add(theirs, key)
  }
  let counted = 0
  let met = 0
  for (const line of savings) {
    const day = writtenDay(line)
    const key = pocketKeyOf(line)
    if (day < days.from || day > days.to || key === undefined) continue
    counted += 1
    if (take(theirs, key)) met += 1
  }
  return met >= MIN_SHARED && met * 2 >= counted ? met : null
}

/**
 * The files of a review that show one account's lines (MTKR-324), tied by lines that bridge
 * (`bridgesOf`), never by names alone:
 * - a Revolut CSV and an account PDF sharing completed lines (product, day, amount and balance:
 *   `stmt` bridges), when at least two, and at least half, of the CSV's such lines in the days
 *   both cover are the PDF's (STMT-03.25): one statement in two formats shares nearly all of them, two accounts only
 *   a few by chance. Of PDFs that qualify and differ in whose they are, the CSV is tied to those
 *   sharing the most; PDFs of one account (two months of it) all stay tied;
 * - a savings statement and an account statement (CSV or PDF), when at least two, and at least
 *   half, of the pocket's lines in the days both cover meet a line of the account statement
 *   (`pocketLinesMet`, STMT-03.28: its Deposit lines, or its Current transfer lines naming the
 *   pocket), and both say whose they are and do not differ, or neither says, or the savings
 *   statement does not say (its CSV export): a CSV alone is never tied to a savings statement
 *   naming its holder. Of account statements that qualify and differ in whose they are, the one
 *   meeting the most; statements of one account all stay tied;
 * - a savings statement that does not say whose it is and another savings statement of the same
 *   pocket, when at least two, and at least half, of its lines in the days both cover are the
 *   other's (`savingsLinesShared`, STMT-03.29): its CSV export and its PDF hold the same lines.
 * Files of two currencies are never tied. And each file's identity: its own (`ownIdentity`), a
 * CSV's the one of the account PDFs it is tied to, when they do not differ. A savings statement
 * keeps its own, none when it does not say: a rule kept for it never takes an account's IBAN or a
 * joint account's names (STMT-03.16). The account question takes it for whose the files it is
 * tied to are (`foldIdentity`).
 */
export function fileIdentities(
  files: readonly IdentityFile[],
  lines: readonly { file_id: UUID; line: ParsedLine }[],
): FileIdentities {
  const keys = new Map<UUID, { stmt: Set<string>; lines: ParsedLine[] }>()
  for (const f of files) keys.set(f.id, { stmt: new Set(), lines: [] })
  for (const { file_id, line } of lines) {
    const k = keys.get(file_id)
    if (k === undefined) continue
    k.lines.push(line)
    for (const b of bridgesOf(line, '')) if (b.startsWith('stmt|')) k.stmt.add(b)
  }
  const sameCurrency = (a: IdentityFile, b: IdentityFile) =>
    a.hints.currency === null || b.hints.currency === null || a.hints.currency === b.hints.currency
  const own = new Map(files.map((f) => [f.id, ownIdentity(f)]))
  const tied = new Map<UUID, UUID[]>(files.map((f) => [f.id, []]))
  const tie = (a: IdentityFile, b: IdentityFile) => {
    if (tied.get(a.id)!.includes(b.id)) return
    tied.get(a.id)!.push(b.id)
    tied.get(b.id)!.push(a.id)
  }
  /**
   * Ties `file` to those of `qualified` sharing the most lines with it, and to those that `alike`
   * takes for one of theirs' account (two months of one account): never to another holder's that
   * only shares fewer.
   */
  const tieMost = (
    file: IdentityFile,
    qualified: readonly { other: IdentityFile; count: number }[],
    whose: (f: IdentityFile) => FileIdentity | null,
    alike: (best: FileIdentity | null, theirs: FileIdentity | null) => boolean,
  ) => {
    const most = Math.max(0, ...qualified.map((m) => m.count))
    const best = qualified.filter((m) => m.count === most).map((m) => whose(m.other))
    for (const { other, count } of qualified) {
      const theirs = whose(other)
      if (count === most || best.some((b) => alike(b, theirs))) tie(file, other)
    }
  }
  /**
   * One account's for a savings statement's ties: both say whose they are and agree, or neither
   * says. A statement that says nothing is never kept beside one that does by a lesser count.
   */
  const sameStatement = (a: FileIdentity | null, b: FileIdentity | null) =>
    (a === null) === (b === null) && !identitiesDiffer(a, b)
  // First a CSV and an account PDF: one statement in two formats, the PDF saying whose it is.
  for (const csv of files.filter((f) => f.format === 'revolut-csv')) {
    const qualified = files
      .filter((pdf) => pdf.format === 'revolut-pdf' && sameCurrency(csv, pdf))
      .map((other) => ({
        other,
        count: sharedInCommonDays(keys.get(csv.id)!.stmt, keys.get(other.id)!.stmt),
      }))
      .filter((m): m is { other: IdentityFile; count: number } => m.count !== null)
    tieMost(csv, qualified, (f) => own.get(f.id) ?? null, (b, t) => !identitiesDiffer(b, t))
  }
  const identity = new Map<UUID, FileIdentity | null>()
  for (const f of files) {
    if (f.format !== 'revolut-csv') {
      identity.set(f.id, own.get(f.id) ?? null)
      continue
    }
    const pdfs = (tied.get(f.id) ?? [])
      .filter((id) => files.find((x) => x.id === id)?.format === 'revolut-pdf')
      .map((id) => own.get(id) ?? null)
    const agree = pdfs.every((a, i) => pdfs.slice(i + 1).every((b) => !identitiesDiffer(a, b)))
    identity.set(f.id, agree ? mergeIdentities(pdfs) : null)
  }
  // One statement in two formats (MTKR-364): a CSV and the account PDFs tied to it, when they do
  // not differ in whose they are (two people's PDFs tied by equal counts make it no one's twin).
  const sameLines: [UUID, UUID][] = files
    .filter((f) => f.format === 'revolut-csv')
    .flatMap((csv) => {
      const pdfs = (tied.get(csv.id) ?? []).filter(
        (id) => files.find((x) => x.id === id)?.format === 'revolut-pdf',
      )
      const whose = pdfs.map((id) => own.get(id) ?? null)
      const agree = whose.every((a, i) => whose.slice(i + 1).every((b) => !identitiesDiffer(a, b)))
      return agree ? pdfs.map((id): [UUID, UUID] => [csv.id, id]) : []
    })
  // Then a savings statement and the account statements that meet most of its pocket's lines, when
  // both say whose they are and agree, or neither does, or the savings statement does not say (its
  // CSV export, STMT-03.28): an account statement that does not say (a CSV alone) is never tied to
  // a savings statement that names a holder by lines in common, which two people's pockets of one
  // name may well have; one that says is tied to a savings statement that does not only by most of
  // its lines, and of statements that qualify and are not one account's (two people's, or one that
  // says and one that does not), to those meeting the most.
  const whoseOf = (f: IdentityFile) => identity.get(f.id) ?? null
  const savingsFiles = files.filter((f) => f.format === 'revolut-savings-pdf')
  for (const savings of savingsFiles) {
    const pocket = savings.hints.pockets[0]
    if (pocket === undefined) continue
    const whose = whoseOf(savings)
    const qualified = files
      .filter((other) => {
        const theirs = whoseOf(other)
        return (
          ACCOUNT_STATEMENT.includes(other.format) &&
          sameCurrency(savings, other) &&
          (whose === null || (theirs !== null && !identitiesDiffer(whose, theirs)))
        )
      })
      .map((other) => ({
        other,
        count: pocketLinesMet(
          keys.get(savings.id)!.lines,
          keys.get(other.id)!.lines,
          pocket,
          other.hints.pockets.includes(pocket),
        ),
      }))
      .filter((m): m is { other: IdentityFile; count: number } => m.count !== null)
    tieMost(savings, qualified, whoseOf, sameStatement)
  }
  // A savings statement that does not say whose it is and another statement of its pocket holding
  // most of its lines: its CSV export and its PDF (STMT-03.29).
  for (const savings of savingsFiles.filter((f) => whoseOf(f) === null)) {
    const pocket = savings.hints.pockets[0]
    if (pocket === undefined) continue
    const qualified = savingsFiles
      .filter(
        (other) =>
          other !== savings && other.hints.pockets[0] === pocket && sameCurrency(savings, other),
      )
      .map((other) => ({
        other,
        count: savingsLinesShared(keys.get(savings.id)!.lines, keys.get(other.id)!.lines),
      }))
      .filter((m): m is { other: IdentityFile; count: number } => m.count !== null)
    tieMost(savings, qualified, whoseOf, sameStatement)
    for (const { other } of qualified)
      if (tied.get(savings.id)!.includes(other.id)) sameLines.push([savings.id, other.id])
  }
  const order = new Map(files.map((f, i) => [f.id as string, i]))
  for (const list of tied.values()) list.sort((x, y) => order.get(x)! - order.get(y)!)
  // Whose the account question takes each file for: a savings statement that does not say, that of
  // the files it is tied to that say, when they do not differ and no account statement among them
  // leaves it unsaid (STMT-03.29); otherwise no one's.
  const formatOf = new Map(files.map((f) => [f.id as string, f.format]))
  const foldIdentity = new Map<UUID, FileIdentity | null>()
  for (const f of files) {
    const own = whoseOf(f)
    if (own !== null || f.format !== 'revolut-savings-pdf') {
      foldIdentity.set(f.id, own)
      continue
    }
    const ties = tied.get(f.id) ?? []
    const unsaid = ties.some(
      (id) => ACCOUNT_STATEMENT.includes(formatOf.get(id)!) && (identity.get(id) ?? null) === null,
    )
    const theirs = ties
      .map((id) => identity.get(id) ?? null)
      .filter((i): i is FileIdentity => i !== null)
    const agree = theirs.every((a, i) => theirs.slice(i + 1).every((b) => !identitiesDiffer(a, b)))
    foldIdentity.set(f.id, agree && !unsaid ? mergeIdentities(theirs) : null)
  }
  return { identity, tied, foldIdentity, twins: twinsOf(files, sameLines, whoseOf, order) }
}

/**
 * The files that are one statement in two formats, from the ties that say so (`sameLines`): taken
 * together, each group of them, only while no file of one group differs in whose it is from a file
 * of the other (a CSV tied to two people's PDFs by equal counts joins neither to the other).
 */
function twinsOf(
  files: readonly IdentityFile[],
  sameLines: readonly [UUID, UUID][],
  whoseOf: (f: IdentityFile) => FileIdentity | null,
  order: ReadonlyMap<string, number>,
): Map<UUID, UUID[]> {
  const groupOf = new Map<UUID, UUID[]>(files.map((f) => [f.id, [f.id]]))
  const byId = new Map(files.map((f) => [f.id as string, f]))
  const whose = (id: UUID) => whoseOf(byId.get(id)!)
  for (const [a, b] of sameLines) {
    const x = groupOf.get(a)!
    const y = groupOf.get(b)!
    if (x === y) continue
    if (x.some((i) => y.some((j) => identitiesDiffer(whose(i), whose(j))))) continue
    const joined = [...x, ...y]
    for (const id of joined) groupOf.set(id, joined)
  }
  const twins = new Map<UUID, UUID[]>()
  for (const f of files) {
    twins.set(
      f.id,
      groupOf
        .get(f.id)!
        .filter((id) => id !== f.id)
        .sort((p, q) => order.get(p)! - order.get(q)!),
    )
  }
  return twins
}
