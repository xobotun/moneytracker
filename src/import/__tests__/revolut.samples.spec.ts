import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { beforeAll, describe, expect, it } from 'vitest'
import { asShortId, type ShortId } from '@/db/shortId'
import type { UUID } from '@/db/uuid'
import type { ImportLine } from '@/db/types'
import { aligned, compareDecimals, decimalOf, minus, type Decimal } from '../decimals'
import { readStatement, type ReadResult } from '../detect'
import { bridgeInReview, dayOf, pocketsNamedByMoves } from '../bridges'
import { assignOccurrences, isSyntheticTime, lineAt, lineKeyOf, lookUp } from '../keys'
import { fileIdentities, identitiesDiffer, sharedInCommonDays } from '../identity'
import { marksMeet, marksOf } from '../oneStatement'
import { pairTransfers, type PairLine } from '../pairs'
import type { PdfjsLike } from '../pdfText'
import { DEFAULT_TOLERANCES, tolerancesFor } from '../tolerances'
import type { KeyedLine, ParsedLine } from '../types'
import { NO_POCKETS, recordedAs } from './keyFixtures'

// A local-only check of the import's readers and engine pieces over Pavel's real bank
// statements. Run it with `npm run test:samples` (docs: CLAUDE.md, Commands). It is excluded
// from `test:unit` and CI, and every suite is skipped when the folder is absent.
//
// PRIVACY: the statements hold names, IBANs, card numbers and balances. Nothing below prints,
// logs or quotes a value from them: every assertion compares a count of offending lines or files
// with 0 (or states a boolean), so a failure shows no bank value. No count from the files is
// written into this spec. Files are found by pattern, never by name.

const DIR = process.env.MT_SAMPLES_DIR ?? join(process.cwd(), 'report-samples')
const present = existsSync(DIR)

// Revolut has named a savings statement both `savings_statement_…` and `savings-statement_…`.
const PATTERNS = {
  csv: /^account-statement_.*\.csv$/,
  pdf: /^account-statement_.*\.pdf$/,
  savings: /^savings[-_]statement_.*\.pdf$/,
  savingsCsv: /^savings[-_]statement_.*\.csv$/,
}

/** The format each kind of file must be read as: a savings statement's CSV is a savings statement too. */
const FORMAT_OF = {
  csv: 'revolut-csv',
  pdf: 'revolut-pdf',
  savings: 'revolut-savings-pdf',
  savingsCsv: 'revolut-savings-pdf',
} as const

/** The real pdf.js (its legacy build, as in the app) with its worker from node_modules. */
async function realPdfjs(): Promise<PdfjsLike> {
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs')
  const worker = join(process.cwd(), 'node_modules/pdfjs-dist/legacy/build/pdf.worker.min.mjs')
  pdfjs.GlobalWorkerOptions.workerSrc = `file://${worker}`
  return pdfjs as unknown as PdfjsLike
}

interface Sample {
  kind: keyof typeof PATTERNS
  file_id: UUID
  read: ReadResult
}

/** One account: its files, and the id every line of it is keyed under. */
interface Group {
  account: ShortId
  samples: Sample[]
}

const ids = (n: number): UUID => `0194a000-0000-7000-8000-${String(n).padStart(12, '0')}` as UUID

function plus(a: Decimal, b: Decimal): Decimal {
  const [x, y, scale] = aligned(a, b)
  return { value: x + y, scale }
}

/** The amount an account moved by: a CSV line's Amount minus its Fee, any other line's Amount. */
function netOfLine(line: ParsedLine): Decimal {
  const amount = decimalOf(line.amount)
  return line.source === 'revolut-csv' ? minus(amount, decimalOf(line.fee)) : amount
}

describe.skipIf(!present)('the real statements', () => {
  const samples: Sample[] = []
  const groups: Group[] = []
  // Pavel's statements are read in his home zone; the samples config pins Berlin.
  const zone = 'Europe/Berlin'

  /** The lines of a group, as key inputs (every file's lines, in file order). */
  function inputsOf(group: Group) {
    return group.samples.flatMap((s) =>
      s.read.lines.map((line) => ({
        ref: `${s.file_id}:${line.position}`,
        file_id: s.file_id,
        account_id: group.account,
        line,
        zone,
      })),
    )
  }

  /** The key set of a file's lines (`lineKeyOf`, occurrences ignored). */
  function keySet(s: Sample): Set<string> {
    return new Set(s.read.lines.map((l) => `${l.source}|${lineKeyOf(l, zone)}`))
  }

  beforeAll(async () => {
    const names = readdirSync(DIR).sort()
    let n = 0
    // A file whose bytes another file already has (macOS saves a re-export as "… 2.csv") is read
    // once, as the Import page adds it once (STMT-01.6); only how many were skipped is printed.
    const seen = new Set<string>()
    let copies = 0
    for (const kind of Object.keys(PATTERNS) as (keyof typeof PATTERNS)[]) {
      for (const name of names.filter((f) => PATTERNS[kind].test(f))) {
        const bytes = readFileSync(join(DIR, name))
        const buffer = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength)
        n += 1
        let read: ReadResult
        try {
          read = await readStatement({ name, bytes: buffer as ArrayBuffer }, realPdfjs)
        } catch (e) {
          // Never the error's message or the file's name: either may quote the statement.
          throw new Error(
            `reading ${kind} file number ${n} threw a ${e instanceof Error ? e.constructor.name : typeof e}`,
          )
        }
        if (seen.has(read.content_hash)) {
          copies += 1
          continue
        }
        seen.add(read.content_hash)
        samples.push({ kind, file_id: ids(n), read })
      }
    }
    console.log(`samples: ${copies} byte-identical cop${copies === 1 ? 'y' : 'ies'} skipped`)

    // Which files are one account's: CSV exports that share a line key, then every PDF and
    // savings statement with the CSV group whose lines it bridges to the most. A savings
    // statement joins only a group whose CSV names its pocket, as the app ties it
    // (`fileIdentities`): its lines bridge by day and amount alone, so a few meet another
    // account's by chance. One whose account's CSV lists none of the pocket's lines (an export
    // that shows a pocket's moves only as Current transfers, MTKR-344) joins the group whose CSVs'
    // Current lines name its pocket on the day and for the opposite amount of the most of its
    // moves, when they are at least two (`namedMoves`, counted here apart from the app's own rule).
    const csvs = samples.filter((s) => s.kind === 'csv' && s.read.format === 'revolut-csv')
    const parent = csvs.map((_, i) => i)
    const root = (i: number): number => (parent[i] === i ? i : (parent[i] = root(parent[i]!)))
    const keys = csvs.map(keySet)
    for (let i = 0; i < csvs.length; i++) {
      for (let j = i + 1; j < csvs.length; j++) {
        if ([...keys[i]!].some((k) => keys[j]!.has(k))) parent[root(j)] = root(i)
      }
    }
    const byRoot = new Map<number, Group>()
    csvs.forEach((s, i) => {
      let g = byRoot.get(root(i))
      if (!g) {
        g = { account: asShortId(`sampleAcct${byRoot.size + 1}`.padEnd(12, 'x')), samples: [] }
        byRoot.set(root(i), g)
        groups.push(g)
      }
      g.samples.push(s)
    })
    const bridgeSet = (s: Sample) =>
      new Set(
        assignOccurrences(
          s.read.lines.map((line) => ({
            ref: `${s.file_id}:${line.position}`,
            file_id: s.file_id,
            account_id: asShortId('overlapAcct1'),
            line,
            zone,
          })),
        ).keyed.flatMap((k) => k.bridges.filter((b) => !b.startsWith('stmt-pending'))),
      )
    /** A savings statement's moves that a CSV of the group shows as a Current line naming its pocket. */
    const namedMoves = (s: Sample, g: Group, pocket: string): number => {
      const current = g.samples
        .filter((c) => c.kind === 'csv')
        .flatMap((c) => c.read.lines)
        .filter((l) => l.product === 'Current' && /^(To|From) /.test(l.text) && l.text.endsWith(pocket))
        .map((l) => `${dayOf(l.started ?? '')}|${l.amount.value}|${l.amount.scale}`)
      return s.read.lines.filter(
        (l) =>
          l.kind === 'transfer' &&
          current.includes(`${l.date ?? ''}|${-l.amount.value}|${l.amount.scale}`),
      ).length
    }
    for (const s of samples.filter((x) => x.kind !== 'csv' && x.read.format !== 'unknown')) {
      const mine = bridgeSet(s)
      let best: Group | null = null
      let bestCount = 0
      const pocket = s.read.format === 'revolut-savings-pdf' ? s.read.hints.pockets[0] : undefined
      for (const g of groups) {
        const lists =
          pocket === undefined ||
          g.samples.some((c) => c.kind === 'csv' && c.read.hints.pockets.includes(pocket))
        const named = pocket === undefined || lists ? 0 : namedMoves(s, g, pocket)
        if (!lists && named < 2) continue
        const theirs = new Set(g.samples.flatMap((c) => [...bridgeSet(c)]))
        const count = lists ? [...mine].filter((b) => theirs.has(b)).length : named
        if (count > bestCount) {
          best = g
          bestCount = count
        }
      }
      if (best) best.samples.push(s)
      else {
        groups.push({
          account: asShortId(`sampleAcct${groups.length + 1}`.padEnd(12, 'x')),
          samples: [s],
        })
      }
    }
  })

  it('reads each file once: a byte-identical copy (a re-export saved as "… 2.csv") is skipped, as the app does', () => {
    const hashes = new Set(samples.map((s) => s.read.content_hash))
    expect(hashes.size).toBe(samples.length)
  })

  it('finds the statement files by pattern', () => {
    expect(samples.some((s) => s.kind === 'csv')).toBe(true)
    expect(samples.some((s) => s.kind === 'pdf')).toBe(true)
    expect(samples.some((s) => s.kind === 'savings')).toBe(true)
  })

  describe('reading', () => {
    it('every file is recognised as the format its pattern names, with no error', () => {
      const wrong = samples.filter(
        (s) =>
          s.read.error !== null ||
          s.read.format !== FORMAT_OF[s.kind],
      )
      expect(wrong.length).toBe(0)
    })

    it('every file holds lines, and every line parses into something a key can be made of', () => {
      let emptyFiles = 0
      let broken = 0
      for (const s of samples) {
        if (s.read.lines.length === 0) emptyFiles += 1
        for (const line of s.read.lines) {
          try {
            const ok =
              Number.isInteger(line.amount.value) &&
              Number.isInteger(line.fee.value) &&
              line.currency !== '' &&
              line.amount.currency === line.currency &&
              (line.started !== null || line.date !== null) &&
              (line.state !== 'completed' || line.balance !== null || s.kind === 'csv')
            lineAt(line, zone)
            lineKeyOf(line, zone)
            if (!ok) broken += 1
          } catch {
            broken += 1
          }
        }
      }
      expect(emptyFiles).toBe(0)
      expect(broken).toBe(0)
    })

    it('every completed line of the Revolut CSV and the PDFs prints a balance', () => {
      let without = 0
      for (const s of samples) {
        for (const l of s.read.lines) {
          if (l.state === 'completed' && l.balance === null) without += 1
        }
      }
      expect(without).toBe(0)
    })
  })

  describe('balances', () => {
    /**
     * Every completed line continues the balance of the line before it in its balance group
     * (the file's declared model: one chain per product for `per_line` and `shared_by_pockets`,
     * per pocket for `per_pocket`): balance = the previous balance + the net amount. A file
     * lists its lines in one direction, so a chain is read forwards or, if that breaks more,
     * backwards (a newest-first listing); breaks are counted in the better direction.
     */
    it('every completed line continues its balance, per its declared model', () => {
      let breaks = 0
      let chainsChecked = 0
      for (const s of samples) {
        const models = s.read.balance_models
        const chains = new Map<string, ParsedLine[]>()
        for (const line of s.read.lines) {
          if (line.state !== 'completed' || line.balance === null) continue
          const model = models[line.product] ?? 'none'
          if (model === 'none') continue
          const id =
            model === 'per_pocket'
              ? [line.product, line.currency, line.pocket ?? '']
              : [line.product, line.currency]
          const key = JSON.stringify(id)
          const chain = chains.get(key)
          if (chain) chain.push(line)
          else chains.set(key, [line])
        }
        for (const chain of chains.values()) {
          // forwards: balance = the line before's balance + its own net amount
          const forward = (list: ParsedLine[]) =>
            list.slice(1).filter((cur, i) => {
              const expected = plus(decimalOf(list[i]!.balance!), netOfLine(cur))
              return compareDecimals(expected, decimalOf(cur.balance!)) !== 0
            }).length
          const ahead = forward(chain)
          const behind = forward([...chain].reverse())
          breaks += Math.min(ahead, behind)
          chainsChecked += chain.length > 1 ? 1 : 0
        }
      }
      expect(chainsChecked > 0).toBe(true)
      expect(breaks).toBe(0)
    })
  })

  describe('keys', () => {
    it('every line gets a distinct id after occurrences, and none is lost', () => {
      let duplicateIds = 0
      let lost = 0
      let twins = 0
      const all = new Set<string>()
      for (const g of groups) {
        const inputs = inputsOf(g)
        const { keyed, copies } = assignOccurrences(inputs)
        lost += inputs.length - keyed.length - copies.length
        for (const k of keyed) {
          if (k.occurrence > 1) twins += 1
          if (all.has(k.id)) duplicateIds += 1
          all.add(k.id)
        }
        // The copies are lines of another file of the same source that a kept line stands for.
        const kept = new Set(keyed.map((k) => k.ref))
        if (copies.some((c) => kept.has(c))) lost += 1
      }
      // Lines sharing a key exist among the samples, so occurrences are exercised.
      expect(twins > 0).toBe(true)
      expect(lost).toBe(0)
      expect(duplicateIds).toBe(0)
    })

    it('importing one export of an account after another adds 0 lines over their overlap', () => {
      // No database commit exists yet, so: the first export alone is keyed and recorded as rows
      // (as a commit would write them), then the second export's lines are looked up in that
      // table. The overlap is by period, not by id: the days both exports cover, without the
      // first and last of them (where the exports' cutoffs can differ). Every second-export line
      // inside it must be found in the table: `seen` (an unchanged row), `changed` (the same row
      // with another Fee or Balance), or the completion of a pending row of the first export
      // (`completes`, `pending_reverted`). Never `new`, never left waiting, never `bridged` (one
      // source here), and no row is claimed by two lines.
      let overlapChecked = 0
      let added = 0
      let unplaced = 0
      let rowsClaimedTwice = 0
      const OK = new Set(['seen', 'changed', 'completes', 'pending_reverted'])
      const dayOfLine = (l: ParsedLine) => dayOf(l.completed ?? l.started ?? '')
      const nextDay = (d: string, n: number) =>
        new Date(Date.parse(`${d}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10)
      for (const g of groups) {
        const csvs = g.samples.filter((s) => s.read.format === 'revolut-csv')
        for (const a of csvs) {
          for (const b of csvs) {
            if (a === b) continue
            const days = (s: Sample) => s.read.lines.map(dayOfLine).sort()
            const da = days(a)
            const db = days(b)
            const from = nextDay([da[0]!, db[0]!].sort()[1]!, 1)
            const to = nextDay([da[da.length - 1]!, db[db.length - 1]!].sort()[0]!, -1)
            if (from > to) continue
            const mk = (s: Sample) =>
              assignOccurrences(
                s.read.lines.map((line) => ({
                  ref: `${s.file_id}:${line.position}`,
                  file_id: s.file_id,
                  account_id: g.account,
                  line,
                  zone,
                })),
              ).keyed
            const byRefA = new Map(a.read.lines.map((l) => [`${a.file_id}:${l.position}`, l]))
            const byRefB = new Map(b.read.lines.map((l) => [`${b.file_id}:${l.position}`, l]))
            const rows: ImportLine[] = mk(a).map((k) => recordedAs(k, byRefA.get(k.ref)!))
            const second = mk(b)
            const found = lookUp(second, byRefB, rows, DEFAULT_TOLERANCES, NO_POCKETS)
            const claimed = new Set<string>()
            for (const k of second) {
              const day = dayOfLine(byRefB.get(k.ref)!)
              if (day < from || day > to) continue
              overlapChecked += 1
              const r = found.get(k.ref)
              if (r === undefined || r.kind === 'new') added += 1
              else if (!OK.has(r.kind)) unplaced += 1
              else if ('row' in r) {
                if (claimed.has(r.row.id)) rowsClaimedTwice += 1
                claimed.add(r.row.id)
              }
            }
          }
        }
      }
      // Two exports of one account with days in common exist among the samples.
      expect(overlapChecked > 0).toBe(true)
      expect(added).toBe(0)
      expect(unplaced).toBe(0)
      expect(rowsClaimedTwice).toBe(0)
    })
  })

  describe('savings statements in two formats', () => {
    // MTKR-341: Revolut exports a pocket's savings statement as a PDF and as a CSV of the same
    // table. A CSV and a PDF of one pocket over the same days must give the same lines: the same
    // keys, so the second file adds nothing to the first.
    it('a savings CSV and a savings PDF of one pocket and period give the same line keys', () => {
      let pairs = 0
      let different = 0
      const keysOf = (s: Sample) => s.read.lines.map((l) => `${l.source}|${lineKeyOf(l, zone)}`)
      for (const c of samples.filter((s) => s.kind === 'savingsCsv')) {
        for (const p of samples.filter((s) => s.kind === 'savings')) {
          if (
            c.read.lines.length === 0 ||
            c.read.hints.pockets.length !== 1 ||
            c.read.hints.pockets[0] !== p.read.hints.pockets[0] ||
            c.read.period?.from !== p.read.period?.from ||
            c.read.period?.to !== p.read.period?.to
          )
            continue
          pairs += 1
          const a = keysOf(c).sort()
          const b = keysOf(p).sort()
          if (a.length !== b.length || a.some((k, i) => k !== b[i])) different += 1
        }
      }
      expect(pairs > 0).toBe(true)
      expect(different).toBe(0)
    })
  })

  describe('bridges', () => {
    /** The CSV days a group's CSV files cover: lines inside them have a CSV line to bridge to. */
    function csvCoverage(
      g: Group,
      only: (s: Sample) => boolean = () => true,
    ): { from: string; to: string }[] {
      return g.samples
        .filter((s) => s.read.format === 'revolut-csv' && only(s))
        .map((s) => {
          const days = s.read.lines.map((l) => dayOf(l.completed ?? l.started ?? '')).sort()
          return { from: days[0]!, to: days[days.length - 1]! }
        })
    }
    const covered = (cov: { from: string; to: string }[], day: string) =>
      cov.some((c) => day >= c.from && day <= c.to)

    function bridged(g: Group) {
      const { keyed } = assignOccurrences(inputsOf(g))
      const lineOf = new Map<string, ParsedLine>()
      for (const x of inputsOf(g)) lineOf.set(x.ref, x.line)
      return { keyed, lineOf, same: bridgeInReview(keyed, lineOf) }
    }

    it('every completed PDF line inside the CSV period bridges to exactly one CSV line', () => {
      let checked = 0
      let unbridged = 0
      let claimedTwice = 0
      let notCsv = 0
      for (const g of groups) {
        const cov = csvCoverage(g)
        if (cov.length === 0) continue
        const { keyed, lineOf, same } = bridged(g)
        const claimed = new Set<string>()
        for (const k of keyed) {
          const line = lineOf.get(k.ref)!
          if (k.source !== 'revolut-pdf' || line.state !== 'completed') continue
          if (!covered(cov, line.date ?? '')) continue
          checked += 1
          const to = same.get(k.ref)
          if (to === undefined) {
            unbridged += 1
            continue
          }
          if (lineOf.get(to)?.source !== 'revolut-csv') notCsv += 1
          if (claimed.has(to)) claimedTwice += 1
          claimed.add(to)
        }
      }
      expect(checked > 0).toBe(true)
      expect(unbridged).toBe(0)
      expect(notCsv).toBe(0)
      expect(claimedTwice).toBe(0)
    })

    it('every savings line inside the period of a CSV that lists Deposit lines bridges to one CSV Deposit line', () => {
      let checked = 0
      let unbridged = 0
      let notDeposit = 0
      let claimedTwice = 0
      for (const g of groups) {
        // An export with no Deposit lines has nothing to bridge to: its pocket's moves pair with
        // its Current lines instead (MATCH-08.6, below).
        const cov = csvCoverage(g, (s) => s.read.lines.some((l) => l.product === 'Deposit'))
        if (cov.length === 0) continue
        const { keyed, lineOf, same } = bridged(g)
        const claimed = new Set<string>()
        for (const k of keyed) {
          const line = lineOf.get(k.ref)!
          if (k.source !== 'revolut-savings-pdf') continue
          if (!covered(cov, line.date ?? '')) continue
          checked += 1
          const to = same.get(k.ref)
          if (to === undefined) {
            unbridged += 1
            continue
          }
          const target = lineOf.get(to)
          if (target?.source !== 'revolut-csv' || target.product !== 'Deposit') notDeposit += 1
          if (claimed.has(to)) claimedTwice += 1
          claimed.add(to)
        }
      }
      expect(checked > 0).toBe(true)
      expect(unbridged).toBe(0)
      expect(notDeposit).toBe(0)
      expect(claimedTwice).toBe(0)
    })
  })

  describe('transfers', () => {
    it('every pair pairTransfers finds has opposite amounts, in two lines used once', () => {
      // One account per group and pocket: a pocket move is a pair between the pocket and its
      // current account. Lines of the other statement sources stand for the same bank lines the
      // CSV has, so only the lines keyed (not copies) go in, each once.
      const lines: PairLine[] = []
      const accountIds = new Map<string, ShortId>()
      const accountOf = (base: ShortId, pocket: string | null): ShortId => {
        const key = `${base}|${pocket ?? ''}`
        let id = accountIds.get(key)
        if (!id) {
          id = asShortId(`pairAcct${String(accountIds.size).padStart(4, '0')}`)
          accountIds.set(key, id)
        }
        return id
      }
      for (const g of groups) {
        const inputs = inputsOf(g)
        const { keyed } = assignOccurrences(inputs)
        const lineOf = new Map(inputs.map((x) => [x.ref, x.line]))
        for (const k of keyed as KeyedLine[]) {
          const l = lineOf.get(k.ref)!
          const timed = l.started !== null && !isSyntheticTime(lineAt(l, zone))
          lines.push({
            ref: k.ref,
            file_id: inputs.find((x) => x.ref === k.ref)!.file_id,
            source: l.source,
            day: dayOf(l.started ?? l.date ?? ''),
            account_id: accountOf(g.account, l.pocket),
            product: l.product,
            at: k.line_at,
            timed,
            amount: l.amount,
            kind: l.kind,
            text: l.text,
            iban: null,
            id: k.id,
            pocket: l.pocket,
          })
        }
      }
      const pairs = pairTransfers(lines, [], () => null, tolerancesFor)
      const byRef = new Map(lines.map((l) => [l.ref, l]))
      const used = new Set<string>()
      let notOpposite = 0
      let reused = 0
      let unknown = 0
      for (const p of pairs) {
        const out = byRef.get(p.out)
        const into = byRef.get(p.in)
        if (!out || !into) {
          unknown += 1
          continue
        }
        const a = decimalOf(out.amount)
        const b = decimalOf(into.amount)
        const [x, y] = aligned(a, b)
        if (out.amount.currency !== into.amount.currency || x === 0n || x !== -y || x > 0n) {
          notOpposite += 1
        }
        for (const r of [p.out, p.in]) {
          if (used.has(r)) reused += 1
          used.add(r)
        }
      }
      expect(pairs.length > 0).toBe(true)
      expect(unknown).toBe(0)
      expect(notOpposite).toBe(0)
      expect(reused).toBe(0)
    })
  })

  describe('a pocket whose moves the export lists only as Current transfers', () => {
    // MTKR-344: an account CSV with no Deposit lines shows a pocket's moves as Current transfers
    // naming the pocket. Each move of the pocket's savings statement must pair with such a line,
    // so the two files give one transfer per move, not two rows.
    it('MATCH-08.6 nearly every move of the savings statement pairs with a Current line of that CSV', () => {
      let statements = 0
      let moves = 0
      let unpaired = 0
      let wrong = 0
      for (const g of groups) {
        const bare = g.samples.filter(
          (s) => s.kind === 'csv' && !s.read.lines.some((l) => l.product === 'Deposit'),
        )
        for (const csv of bare) {
          const days = csv.read.lines.map((l) => dayOf(l.started ?? '')).sort()
          const [from, to] = [days[0]!, days[days.length - 1]!]
          for (const savings of g.samples.filter((s) => s.read.format === 'revolut-savings-pdf')) {
            const pocketAccount = asShortId('pairPocket01')
            const inputs = [csv, savings].flatMap((s) =>
              s.read.lines.map((line) => ({
                ref: `${s.file_id}:${line.position}`,
                file_id: s.file_id,
                account_id: s === csv ? g.account : pocketAccount,
                line,
                zone,
              })),
            )
            const lineOf = new Map(inputs.map((x) => [x.ref, x]))
            const lines: PairLine[] = assignOccurrences(inputs).keyed.map((k) => {
              const { line, file_id } = lineOf.get(k.ref)!
              return {
                ref: k.ref,
                file_id,
                source: line.source,
                day: dayOf(line.started ?? line.date ?? ''),
                account_id: k.account_id,
                product: line.product,
                at: k.line_at,
                timed: line.started !== null && !isSyntheticTime(k.line_at),
                amount: line.amount,
                kind: line.kind,
                text: line.text,
                iban: null,
                id: k.id,
                pocket: line.pocket,
              }
            })
            const pairs = pairTransfers(lines, [], () => null, tolerancesFor)
            const paired = new Set(
              pairs.filter((p) => p.evidence === 'pocket_name').flatMap((p) => [p.out, p.in]),
            )
            // A pair is a savings line and a Current line of the CSV, never two of one file.
            wrong += pairs.filter(
              (p) =>
                p.evidence === 'pocket_name' &&
                lineOf.get(p.out)!.file_id === lineOf.get(p.in)!.file_id,
            ).length
            const inside = lines.filter(
              (l) =>
                l.source === 'revolut-savings-pdf' &&
                l.kind === 'transfer' &&
                l.day > from &&
                l.day < to,
            )
            if (inside.length === 0) continue
            statements += 1
            moves += inside.length
            unpaired += inside.filter((l) => !paired.has(l.ref)).length
          }
        }
      }
      // Such an export and its pocket's savings statement exist among the samples.
      expect(statements > 0).toBe(true)
      expect(wrong).toBe(0)
      // At most one move in ten has no Current line (a move from another product has none).
      expect(unpaired * 10 <= moves).toBe(true)
    })

    it("STMT-02.15 the pockets an export names only in its Current transfers are savings pockets, and an export with no Deposit lines names its pocket", () => {
      const savingsPockets = new Set(
        samples
          .filter((s) => s.read.format === 'revolut-savings-pdf')
          .flatMap((s) => s.read.hints.pockets),
      )
      let notPockets = 0
      let bare = 0
      let bareNaming = 0
      for (const s of samples.filter((x) => x.kind === 'csv' || x.kind === 'pdf')) {
        const lines = s.read.lines
        // As the files step asks with no savings statement dropped: only its own pockets are known.
        const names = pocketsNamedByMoves(lines, [...new Set(lines.flatMap((l) => l.pocket ?? []))])
        notPockets += names.filter((n) => !savingsPockets.has(n)).length
        if (!lines.some((l) => l.product === 'Deposit')) {
          bare += 1
          if (names.length > 0) bareNaming += 1
        }
      }
      expect(notPockets).toBe(0)
      expect(bare > 0).toBe(true)
      expect(bareNaming).toBe(bare)
    })
  })

  // MTKR-324: whose statement each file is, and which files the account question asks about
  // together. Counts and booleans only: no name, IBAN or hash is printed.
  describe('whose statement', () => {
    const groupOf = (s: Sample) => groups.findIndex((g) => g.samples.includes(s))
    const read = () => {
      const all = samples.filter((s) => s.read.format !== 'unknown')
      return {
        all,
        ...fileIdentities(
          all.map((s) => ({ id: s.file_id, format: s.read.format, hints: s.read.hints })),
          all.flatMap((s) => s.read.lines.map((line) => ({ file_id: s.file_id, line }))),
        ),
      }
    }

    it('every account PDF and savings statement PDF names its holders; no CSV does', () => {
      const isCsv = (s: Sample) => s.kind === 'csv' || s.kind === 'savingsCsv'
      const missing = samples.filter(
        (s) => !isCsv(s) && (s.read.hints.holders ?? []).length === 0,
      ).length
      const csvWithHolders = samples.filter(
        (s) => isCsv(s) && s.read.hints.holders !== undefined,
      ).length
      expect(missing).toBe(0)
      expect(csvWithHolders).toBe(0)
    })

    it("a savings statement's holder is among the holders of its account's PDFs", () => {
      const { identity } = read()
      let outside = 0
      for (const s of samples.filter((x) => x.kind === 'savings')) {
        const own = identity.get(s.file_id) ?? null
        const pdfs = groups[groupOf(s)]?.samples.filter((x) => x.kind === 'pdf') ?? []
        if (pdfs.some((p) => identitiesDiffer(own, identity.get(p.file_id) ?? null))) outside += 1
      }
      expect(outside).toBe(0)
    })

    it("files are tied only within one account's group, and each PDF to a CSV of its group", () => {
      const { all, tied, identity } = read()
      let across = 0
      let differ = 0
      for (const s of all)
        for (const t of tied.get(s.file_id) ?? []) {
          const other = all.find((x) => x.file_id === t)!
          if (groupOf(other) !== groupOf(s)) across += 1
          if (identitiesDiffer(identity.get(s.file_id) ?? null, identity.get(t) ?? null))
            differ += 1
        }
      const pdfsUntied = all.filter(
        (s) =>
          s.kind === 'pdf' &&
          groups[groupOf(s)]!.samples.some((x) => x.kind === 'csv') &&
          !(tied.get(s.file_id) ?? []).some(
            (t) => all.find((x) => x.file_id === t)!.kind === 'csv',
          ),
      ).length
      expect(across).toBe(0)
      expect(differ).toBe(0)
      expect(pdfsUntied).toBe(0)
    })

    it("STMT-03.28 a savings statement PDF is tied to its account's statements, also when they list its moves only as Current transfers", () => {
      const { all, tied } = read()
      // The PDFs: a savings statement's CSV export is checked against its PDF below.
      const accountFiles = (s: Sample) =>
        groups[groupOf(s)]!.samples.filter((x) => x.kind === 'pdf' || x.kind === 'csv')
      const pdfs = all.filter((s) => s.kind === 'savings' && accountFiles(s).length > 0)
      const untied = pdfs.filter((s) => (tied.get(s.file_id) ?? []).length === 0).length
      // Those whose account's statements list no Deposit line at all.
      const bare = pdfs.filter(
        (s) => !accountFiles(s).some((x) => x.read.lines.some((l) => l.product === 'Deposit')),
      )
      expect(bare.length > 0).toBe(true)
      expect(untied).toBe(0)
    })

    it('STMT-03.28 STMT-03.29 a savings statement CSV is tied to its PDF and to the account statements its PDF is tied to, and taken for their holder', () => {
      const { all, tied, identity, foldIdentity } = read()
      const kindOf = (id: UUID) => all.find((x) => x.file_id === id)!.kind
      let twins = 0
      let wrong = 0
      for (const c of all.filter((s) => s.kind === 'savingsCsv')) {
        const mine = tied.get(c.file_id) ?? []
        for (const p of all.filter(
          (s) =>
            s.kind === 'savings' &&
            s.read.hints.pockets[0] === c.read.hints.pockets[0] &&
            s.read.period?.from === c.read.period?.from &&
            s.read.period?.to === c.read.period?.to,
        )) {
          twins += 1
          const accounts = (tied.get(p.file_id) ?? []).filter(
            (t) => kindOf(t) === 'csv' || kindOf(t) === 'pdf',
          )
          const taken = foldIdentity.get(c.file_id) ?? null
          if (
            !mine.includes(p.file_id) ||
            accounts.length === 0 ||
            accounts.some((t) => !mine.includes(t)) ||
            identity.get(c.file_id) !== null ||
            taken === null ||
            identitiesDiffer(taken, identity.get(p.file_id) ?? null)
          )
            wrong += 1
        }
      }
      expect(twins > 0).toBe(true)
      expect(wrong).toBe(0)
    })

    it('STMT-03.33 a line a CSV and its tied account PDF share meets in both by its text, and no chance match of two untied ones does', () => {
      // Counts only. A shared line is one `stmt` bridge (day, amount, balance) in both files.
      const bridges = (s: Sample) => new Set(s.read.lines.flatMap(marksOf).map((m) => m.stmt))
      let tiedShared = 0
      let tiedApart = 0
      let chance = 0
      let chanceMeet = 0
      for (const c of samples.filter((s) => s.kind === 'csv')) {
        for (const p of samples.filter((s) => s.kind === 'pdf')) {
          const tied = sharedInCommonDays(bridges(c), bridges(p)) !== null
          const theirs = p.read.lines.flatMap(marksOf)
          for (const mark of c.read.lines.flatMap(marksOf)) {
            const same = theirs.filter((m) => m.stmt === mark.stmt)
            if (same.length === 0) continue
            const meets = same.some((m) => marksMeet(mark, m))
            if (tied) {
              tiedShared += 1
              if (!meets) tiedApart += 1
            } else {
              chance += 1
              if (meets) chanceMeet += 1
            }
          }
        }
      }
      console.log(
        `one statement: ${tiedShared} shared lines, ${tiedApart} apart; two accounts: ${chance} chance matches, ${chanceMeet} meeting`,
      )
      expect(tiedShared > 0).toBe(true)
      expect(tiedApart).toBe(0)
      expect(chanceMeet).toBe(0)
    })
  })
})

describe.skipIf(present)('the real statements (folder absent)', () => {
  it.todo('is skipped: set MT_SAMPLES_DIR to the folder holding the statements')
})
