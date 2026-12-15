import type { ImportRuleIdentity } from '../db/types'
import { nameBasedId, type UUID } from '../db/uuid'
import { bridgesOf } from './bridges'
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
  return name
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim()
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
  identity: Map<UUID, FileIdentity | null>
  /** File id → the files of the review it is tied to (both ways), in file order. */
  tied: Map<UUID, UUID[]>
}

const ACCOUNT_STATEMENT: readonly FileFormat[] = ['revolut-csv', 'revolut-pdf']

/**
 * The files of a review that show one account's lines (MTKR-324), tied by lines that bridge
 * (`bridgesOf`), never by names alone:
 * - a Revolut CSV and an account PDF sharing a completed line (product, day, amount and balance:
 *   a `stmt` bridge);
 * - a savings statement and an account statement (CSV or PDF) naming its pocket and sharing a
 *   pocket's line (day and amount: a `pocket` bridge).
 * Files of two currencies are never tied. And each file's identity: its own (`ownIdentity`), a
 * CSV's the one of the account PDFs it is tied to, when they do not differ.
 */
export function fileIdentities(
  files: readonly IdentityFile[],
  lines: readonly { file_id: UUID; line: ParsedLine }[],
): FileIdentities {
  const keys = new Map<UUID, { stmt: Set<string>; pocket: Set<string> }>()
  for (const f of files) keys.set(f.id, { stmt: new Set(), pocket: new Set() })
  for (const { file_id, line } of lines) {
    const k = keys.get(file_id)
    if (k === undefined) continue
    for (const b of bridgesOf(line, '')) {
      if (b.startsWith('stmt|')) k.stmt.add(b)
      else if (b.startsWith('pocket|')) k.pocket.add(b)
    }
  }
  const shares = (a: Set<string>, b: Set<string>) => [...a].some((x) => b.has(x))
  const sameCurrency = (a: IdentityFile, b: IdentityFile) =>
    a.hints.currency === null || b.hints.currency === null || a.hints.currency === b.hints.currency
  const isTie = (a: IdentityFile, b: IdentityFile): boolean => {
    if (!sameCurrency(a, b)) return false
    const ka = keys.get(a.id)!
    const kb = keys.get(b.id)!
    if (ACCOUNT_STATEMENT.includes(a.format) && ACCOUNT_STATEMENT.includes(b.format))
      return a.format !== b.format && shares(ka.stmt, kb.stmt)
    const savings = a.format === 'revolut-savings-pdf' ? a : b
    const other = savings === a ? b : a
    if (savings.format !== 'revolut-savings-pdf' || !ACCOUNT_STATEMENT.includes(other.format))
      return false
    const pocket = savings.hints.pockets[0]
    return (
      pocket !== undefined &&
      other.hints.pockets.includes(pocket) &&
      shares(keys.get(savings.id)!.pocket, keys.get(other.id)!.pocket)
    )
  }
  const tied = new Map<UUID, UUID[]>(files.map((f) => [f.id, []]))
  files.forEach((a, i) => {
    for (const b of files.slice(i + 1)) {
      if (!isTie(a, b)) continue
      tied.get(a.id)!.push(b.id)
      tied.get(b.id)!.push(a.id)
    }
  })
  const own = new Map(files.map((f) => [f.id, ownIdentity(f)]))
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
  return { identity, tied }
}
