import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { moneyAmount } from '@/db/MoneyAmount'
import type { ShortId } from '@/db/shortId'
import { asUuid, type UUID } from '@/db/uuid'
import type { ImportLine, ImportRule, Transaction } from '@/db/types'
import { TAGS, csv as _csv, expense, rule, wall } from '@/import/__tests__/reviewFixtures'
import type { ReviewSnapshot } from '../../reviewSetup'
import type { LineChoice, ParsedLine, StagedFile } from '../../types'
import { moneyloverCsv } from '../reader'
import { buildMoneyLoverReview, type MlReviewLine } from '../review'
import { ML_WORDS } from '../words'
import { eur, mlFile, mlRecorded, mlSnapshot, mlStaged } from './mlFixtures'
import { ML_ACCOUNTS, ML_CATEGORIES } from './mlWorld'

const dir = join(__dirname, 'fixtures')
async function read(name: string): Promise<ParsedLine[]> {
  const b = readFileSync(join(dir, name))
  const bytes = b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer
  const parsed = await moneyloverCsv.read(
    { name, bytes },
    new TextDecoder('utf-8').decode(bytes),
    null,
  )
  return parsed.lines
}

const MAIN = ML_ACCOUNTS.main.id
const WALLET = ML_ACCOUNTS.wallet.id
const KIDS = ML_ACCOUNTS.kids.id
const ANSWERS: StagedFile['answers'] = {
  'moneylover-csv|Main card|EUR|': { account_id: MAIN, mode: 'augment' },
  'moneylover-csv|Wallet|EUR|': { account_id: WALLET, mode: 'add' },
  'moneylover-csv|Kids wallet|EUR|': { account_id: KIDS, mode: 'add' },
  'moneylover-csv|Old card|EUR|': { ignore: true },
  'moneylover-csv|Travel card|USD|': { ignore: true },
}
// Every MoneyLover category the exports hold but Gifts (S6: a category no rule maps).
const MAPPED: [string, ShortId | null][] = [
  ['Groceries', ML_CATEGORIES.groceries.id],
  ['Eating out', ML_CATEGORIES.eatingOut.id],
  ['Household', ML_CATEGORIES.household.id],
  ['Garden', ML_CATEGORIES.garden.id],
  ['Tools', ML_CATEGORIES.tools.id],
  ['Transport', ML_CATEGORIES.transport.id],
  ['Fees', ML_CATEGORIES.fees.id],
  ['Money out', null],
  ['Money in', null],
]
const RULES = MAPPED.map(([name, id], i) =>
  rule(`ml${i}`, { type: 'ml_category', name }, id === null ? {} : { category_id: id }),
) as ImportRule[]

const BANK_TEXT = new Map<UUID, string>()

/** The bank's CSV rows on "Main card", as the app holds them (Pavel's W3 note on one). */
function bankRows(): Transaction[] {
  const at = (day: string) => `${day} 12:00:00`
  const row = (cents: number, day: string, over: Partial<Transaction> = {}) =>
    expense(cents, at(day), {
      account_id__from: MAIN,
      categories: [
        {
          category_id: ML_CATEGORIES.household.id,
          amount__from: eur(Math.abs(cents)),
          amount__to: eur(Math.abs(cents)),
        },
      ],
      ...over,
    })
  const texts = [
    'corner bakery',
    'fresh market',
    'corner bakery',
    'cafe luna',
    'cafe luna',
    'kiosk 24',
    'fine dining',
    'hardware hub',
    'garden centre',
    'city taxi',
    'city taxi',
  ]
  const out = [
    row(-700, '2026-11-02', { description__user: 'Bread and milk' }),
    row(-1500, '2026-11-02'),
    row(-1240, '2026-11-03'),
    row(-380, '2026-11-04'),
    row(-380, '2026-11-04'),
    row(-999, '2026-11-05'),
    row(-2500, '2026-11-06'),
    row(-2000, '2026-11-06'),
    row(-3000, '2026-11-07'),
    row(-1800, '2026-11-08'),
    row(-1200, '2026-11-08'),
  ]
  out.forEach((r, i) => BANK_TEXT.set(r.id, texts[i]!))
  const atm = row(-5000, '2026-11-10', {
    account_id__to: WALLET,
    amount__to: eur(5000),
    categories: [],
  })
  BANK_TEXT.set(atm.id, 'cash withdrawal')
  return [...out, atm]
}

interface Export {
  file: StagedFile
  lines: ParsedLine[]
}
let nextFile = 0xb1
async function exportOf(name: string): Promise<Export> {
  nextFile += 1
  const id = asUuid(`0194a000-0000-7000-8000-0000000000${nextFile.toString(16)}`)
  return {
    file: mlFile({ id, name, answers: ANSWERS, content_hash: name }),
    lines: await read(name),
  }
}

function worldOf(
  exports: Export[],
  rows: Transaction[],
  over: {
    recorded?: ImportLine[]
    choices?: Map<string, LineChoice>
    rules?: ImportRule[]
    stagedStatement?: Set<string>
  } = {},
): ReviewSnapshot {
  return mlSnapshot({
    accounts: Object.values(ML_ACCOUNTS),
    tags: [...TAGS, ...Object.values(ML_CATEGORIES)],
    rules: over.rules ?? RULES,
    moneylover: {
      files: exports.map((e) => e.file),
      lines: exports.flatMap((e) =>
        e.lines.map((l) =>
          mlStaged(e.file.id, l, over.choices?.get(`${e.file.id}:${l.position}`) ?? null),
        ),
      ),
      missingChoices: new Map(),
      recorded: over.recorded ?? [],
      rows,
      statementLines: new Map(
        rows
          .filter((r) => BANK_TEXT.has(r.id))
          .map((r) => [
            r.id,
            [
              mlRecorded({
                source: 'revolut-csv',
                transaction_id: r.id,
                account: MAIN,
                text_match: BANK_TEXT.get(r.id)!,
              }),
            ],
          ]),
      ),
      statementDays: new Map([[MAIN, '2026-11-10']]),
      stagedStatement: over.stagedStatement ?? new Set(),
      homeZone: 'Europe/Berlin',
    },
  })
}

const SAVED = new Date('2026-11-20T10:00:00.000Z')
const kindOf = (l: MlReviewLine) => l.ml.outcome?.kind ?? l.ml.fold ?? 'waits'
const idOf = (e: Export, ref: string) =>
  e.lines.find((l) => `${e.file.id}:${l.position}` === ref)!.raw.ID

/** What Import does with the ticked lines, as the commit records it: the rows written and the lines recorded. */
function record(
  e: Export,
  lines: readonly MlReviewLine[],
  rows: Transaction[],
): { rows: Transaction[]; recorded: ImportLine[] } {
  const out = rows.map((r) => ({ ...r }))
  const recorded: ImportLine[] = []
  const note = (
    l: MlReviewLine,
    ref: string,
    state: 'joined' | 'imported' | 'skipped',
    id: UUID | null,
    written: unknown,
  ) => {
    const k = l.ml.keys[ref]!
    const line = e.lines.find((p) => `${e.file.id}:${p.position}` === ref)!
    recorded.push({
      id: k.id,
      source: k.source,
      account_id: k.account_id,
      line_key: k.line_key,
      occurrence: k.occurrence,
      line_at_utc: k.line_at,
      state,
      replaced_by: null,
      transaction_id: id,
      text_match: k.text_match,
      kind: line.kind,
      raw: { ...line.raw },
      written: (written ?? null) as Record<string, unknown> | null,
      decision: null,
      created_at_utc: SAVED,
      updated_at_utc: SAVED,
      deleted_at_utc: null,
    })
  }
  for (const l of lines) {
    const o = l.ml.outcome
    if (!l.ticked || o === null) continue
    if (o.kind === 'augment') {
      const row = out.find((r) => r.id === o.transaction_id)!
      Object.assign(row, o.patch ?? {})
      for (const ref of o.refs) note(l, ref, 'joined', row.id, o.written[ref])
    } else if (o.kind === 'create') {
      out.push({
        ...expense(0, '2026-11-01 12:00:00'),
        ...(o.input as object),
        id: o.id,
      } as Transaction)
      for (const ref of o.refs) note(l, ref, 'imported', o.id, o.written[ref])
    } else if (o.kind === 'skip') {
      note(l, o.ref, 'skipped', null, null)
    }
  }
  return { rows: out, recorded }
}

/** A review line by its content, so the reviews of two files compare without their positions. */
function signature(e: Export, l: MlReviewLine) {
  return JSON.stringify([
    l.refs.map((ref) => {
      const p = e.lines.find((x) => `${e.file.id}:${x.position}` === ref)!
      return [p.product, p.text, p.date, p.amount.value]
    }),
    l.group,
    l.ticked,
    kindOf(l),
    l.why,
    l.ml.offers.map((o) => [o.label, o.chosen]),
    l.ml.waits_on,
    l.ml.compare.map((c) => [c.app.note, c.moneylover.map((m) => [m.category, m.note])]),
  ])
}

describe('the MoneyLover review of whole exports', () => {
  it("MLOVER-04.1 MLOVER-02.3 export-1 builds the outcome kinds of the design's rows, per account", async () => {
    const e = await exportOf('export-1.csv')
    const r = buildMoneyLoverReview(worldOf([e], bankRows()))
    const lines = r.lines as MlReviewLine[]
    const byId = new Map<string, MlReviewLine>()
    for (const l of lines) for (const ref of l.refs) byId.set(String(idOf(e, ref)), l)
    expect([...byId.keys()].sort()).toEqual(
      Array.from({ length: 28 }, (_, i) => String(i + 1)).sort(), // 29 is unreadable: no line
    )
    const expected: Record<string, string> = {
      1: 'waits_for_statement', // M14
      2: 'augment',
      3: 'augment', // T3, M12: both legs of the ATM row
      4: 'create',
      5: 'create', // T1: a pair of new rows
      6: 'waits',
      7: 'account_ignored', // T6: the send needs a category
      8: 'waits',
      10: 'waits',
      11: 'waits', // M10, M7: contested groupings
      9: 'waits', // the one-sided transfer needs a category
      12: 'waits', // M5a
      13: 'skip',
      17: 'skip', // M13
      14: 'waits',
      18: 'waits', // Gifts is not mapped (S6)
      15: 'account_ignored',
      19: 'account_ignored', // MLOVER-02.2
      16: 'waits', // M5
      20: 'augment',
      21: 'augment', // M2
      22: 'create',
      25: 'create', // M16
      23: 'augment', // M1
      24: 'waits', // M3a
      26: 'augment', // W3
      27: 'waits', // M6
      28: 'waits', // M15
    }
    for (const [id, kind] of Object.entries(expected))
      expect(kindOf(byId.get(id)!), `ID ${id}`).toBe(kind)
    const perAccount = new Map<string, Record<string, number>>()
    for (const l of lines) {
      for (const ref of l.refs) {
        const p = e.lines.find((x) => `${e.file.id}:${x.position}` === ref)!
        const c = perAccount.get(p.product) ?? {}
        c[kindOf(l)] = (c[kindOf(l)] ?? 0) + 1
        perAccount.set(p.product, c)
      }
    }
    expect(Object.fromEntries(perAccount)).toEqual({
      'Main card': { waits_for_statement: 1, augment: 5, waits: 7 },
      Wallet: { augment: 1, create: 3, skip: 1, waits: 4 },
      'Kids wallet': { create: 1, skip: 1, waits: 1 },
      'Old card': { account_ignored: 1 },
      'Travel card': { account_ignored: 2 },
    })
    expect(r.prompts).toEqual([{ kind: 'ml_category', name: 'Gifts' }])
    expect(r.suggestions.size).toBe(0)
    expect([...r.transferCategories].sort()).toEqual(['Money in', 'Money out'])
    // A line that waits or is folded is never ticked and writes nothing.
    const waiting = lines.filter((l) => l.group === 'waits')
    expect(waiting.length).toBeGreaterThan(10)
    expect(waiting.filter((l) => l.ticked || l.ml.outcome !== null || l.proposal !== null)).toEqual(
      [],
    )
  })

  it("MLOVER-06.7 export-1 shows both apps' category and note on every line beside an app row", async () => {
    const e = await exportOf('export-1.csv')
    const lines = buildMoneyLoverReview(worldOf([e], bankRows())).lines as MlReviewLine[]
    const compared = lines.filter((l) => l.ml.compare.length > 0)
    expect(compared.length).toBeGreaterThanOrEqual(10)
    for (const l of compared) {
      for (const c of l.ml.compare) {
        expect(c.app.categories, l.refs.join()).toBeInstanceOf(Array)
        expect(c.app.note === null || typeof c.app.note === 'string').toBe(true)
        expect(c.moneylover.length).toBeGreaterThan(0)
        for (const m of c.moneylover) {
          expect(m.category.length).toBeGreaterThan(0)
          expect(typeof m.note).toBe('string')
        }
      }
    }
    // Every matched, proposed or candidate line of the world is among them.
    for (const id of ['23', '20', '21', '26', '24', '16', '12', '27']) {
      const l = lines.find((x) => x.refs.some((ref) => String(idOf(e, ref)) === id))!
      expect(l.ml.compare.length, `ID ${id}`).toBeGreaterThan(0)
    }
  })

  it('MLOVER-04.2 export-1 holds a 3-day proposal back: Dinner waits with the row proposed', async () => {
    const e = await exportOf('export-1.csv')
    const rows = bankRows()
    const lines = buildMoneyLoverReview(worldOf([e], rows)).lines as MlReviewLine[]
    const dinner = lines.find((l) => l.refs.some((ref) => idOf(e, ref) === '24'))!
    expect(dinner.group).toBe('waits')
    expect(dinner.ticked).toBe(false)
    expect(dinner.proposal).toBeNull()
    expect(dinner.preselected).toMatchObject({ kind: 'add', transaction_id: rows[6]!.id })
    expect(dinner.ml.compare.map((c) => c.transaction_id)).toContain(rows[6]!.id)
  })

  it("MLOVER-06.1 export-1 keeps his note on the W3 row and offers MoneyLover's beside it", async () => {
    const e = await exportOf('export-1.csv')
    const rows = bankRows()
    const lines = buildMoneyLoverReview(worldOf([e], rows)).lines as MlReviewLine[]
    const bakery = lines.find((l) => l.refs.some((ref) => idOf(e, ref) === '26'))!
    expect(bakery.group).toBe('adds')
    expect(bakery.ticked).toBe(true)
    expect(bakery.ml.outcome).toMatchObject({
      kind: 'augment',
      transaction_id: rows[0]!.id,
      patch: {},
    })
    expect(bakery.ml.offers.map((o) => o.label)).toEqual([
      ML_WORDS.useMoneyLovers,
      ML_WORDS.keepBoth,
      ML_WORDS.useCategory,
    ])
    expect(bakery.ml.compare[0]!.app.note).toBe('Bread and milk')
    expect(bakery.ml.compare[0]!.moneylover[0]!.note).toBe('Bakery')
  })

  it('MLOVER-05.4 a taxi cover is proposed with its choice made, never ticked', async () => {
    const e = await exportOf('export-1.csv')
    e.lines = e.lines.filter((l) => l.raw.ID === '8')
    // Without the bank's 30.00 of 7 Nov, which also fits the taxi's amount a day away.
    const rows = bankRows().filter((r) => r.amount__from.value !== 3000)
    const l = (buildMoneyLoverReview(worldOf([e], rows)).lines as MlReviewLine[])[0]!
    expect(l.group).toBe('waits')
    expect(l.ticked).toBe(false)
    expect(l.ml.outcome).toBeNull()
    expect(l.preselected).toBeNull()
    expect(l.ml.offers.map((o) => [o.label, o.chosen])).toEqual([['Covers 2 of your rows', true]])
    expect(l.ml.compare.map((c) => c.transaction_id).sort()).toEqual(
      [rows[8]!.id, rows[9]!.id].sort(),
    )
  })

  it('MLOVER-03.3 export-1 built twice after recording ticks nothing and writes nothing', async () => {
    const e = await exportOf('export-1.csv')
    const rows = bankRows()
    const first = buildMoneyLoverReview(worldOf([e], rows)).lines as MlReviewLine[]
    const done = record(e, first, rows)
    expect(done.recorded.length).toBeGreaterThan(8)
    // The tickable lines were nine ticked review lines; each recorded line is paired on the next build.
    const again = buildMoneyLoverReview(worldOf([e], done.rows, { recorded: done.recorded }))
      .lines as MlReviewLine[]
    expect(again.filter((l) => l.ticked).map((l) => l.refs)).toEqual([])
    expect(again.filter((l) => l.ml.outcome !== null && l.group !== 'waits')).toEqual([])
    expect(again.filter((l) => l.group === 'waits' && l.ml.outcome !== null)).toEqual([])
    // The recorded lines are all seen; the others still wait as before.
    const seen = again.filter((l) => l.group === 'seen')
    expect(seen.reduce((n, l) => n + l.refs.length, 0)).toBe(done.recorded.length)
    const before = first.filter((l) => !l.ticked).map((l) => [l.refs, kindOf(l), l.why])
    expect(again.filter((l) => l.group !== 'seen').map((l) => [l.refs, kindOf(l), l.why])).toEqual(
      before,
    )
  })

  it('MLOVER-03.3 export-1 built twice from nothing gives the same review', async () => {
    const e = await exportOf('export-1.csv')
    const rows = bankRows()
    const a = buildMoneyLoverReview(worldOf([e], rows)).lines as MlReviewLine[]
    const b = buildMoneyLoverReview(worldOf([e], rows)).lines as MlReviewLine[]
    expect(a.map((l) => signature(e, l))).toEqual(b.map((l) => signature(e, l)))
    expect(a.map((l) => l.key?.id ?? null)).toEqual(b.map((l) => l.key?.id ?? null))
  })

  it('MLOVER-01.1 export-shuffled gives the review export-1 gives, line for line', async () => {
    const e1 = await exportOf('export-1.csv')
    const shuffled = await exportOf('export-shuffled.csv')
    const rows = bankRows()
    const one = (buildMoneyLoverReview(worldOf([e1], rows)).lines as MlReviewLine[]).map((l) =>
      signature(e1, l),
    )
    const other = (buildMoneyLoverReview(worldOf([shuffled], rows)).lines as MlReviewLine[]).map(
      (l) => signature(shuffled, l),
    )
    expect(other.length).toBe(one.length)
    expect([...other].sort()).toEqual([...one].sort())
  })

  it('MLOVER-03.2 export-2 after export-1 acts only on the rows that changed', async () => {
    const e1 = await exportOf('export-1.csv')
    const rows = bankRows()
    const first = buildMoneyLoverReview(worldOf([e1], rows)).lines as MlReviewLine[]
    const done = record(e1, first, rows)
    const e2 = await exportOf('export-2.csv')
    const r = buildMoneyLoverReview(worldOf([e2], done.rows, { recorded: done.recorded }))
    const lines = r.lines as MlReviewLine[]
    const noteOf = (l: MlReviewLine) =>
      l.refs.map((ref) =>
        String(e2.lines.find((p) => `${e2.file.id}:${p.position}` === ref)?.raw.Note),
      )
    // Only the two changed rows act: the edited note (R2) and the row added since.
    const ticked = lines.filter((l) => l.ticked)
    expect(ticked.map((l) => [noteOf(l), kindOf(l), l.group])).toEqual([
      [['Bakery, rye bread'], 'update', 'adds'],
      [['Newspaper'], 'create', 'new'],
    ])
    expect(ticked[0]!.why).toBe('Updates the note MoneyLover gave')
    // R8: the amount of "Ice cream" changed: asked, nothing chosen.
    const ice = lines.find((l) => noteOf(l).includes('Ice cream'))!
    expect(ice.group).toBe('waits')
    expect(ice.why).toBe('Changed in MoneyLover: 4.50 → 5.40')
    expect(ice.preselected).toBeNull()
    expect(ice.ml.outcome).toBeNull()
    // R14: the deleted "Bus ticket" is the one missing line; R15's deleted twin (R13) asks nothing.
    const missing = lines.filter((l) => l.refs.some((ref) => ref.includes(':missing-')))
    expect(missing).toHaveLength(1)
    expect(missing[0]!.group).toBe('waits')
    expect(missing[0]!.ticked).toBe(false)
    expect(missing[0]!.ml.compare[0]!.moneylover[0]!.note).toBe('Bus ticket')
    expect(missing[0]!.ml.offers.map((o) => [o.label, o.chosen])).toEqual([
      ['No longer in MoneyLover: delete the row it made', false],
      ['Keep it', false],
    ])
    expect(lines.filter((l) => noteOf(l).includes('Coffee')).map((l) => l.group)).toEqual(['seen'])
    // Everything else is as export-1 left it: seen, or still waiting on the same thing.
    const others = lines.filter((l) => !l.ticked && l.group !== 'waits')
    expect(others.filter((l) => l.group !== 'seen').map(noteOf)).toEqual([])
    expect(lines.filter((l) => l.group === 'waits' && l.ticked)).toEqual([])
  })

  it('MLOVER-03.4 a stray row is offered for deletion, unticked, though it has an outcome', async () => {
    const e1 = await exportOf('export-1.csv')
    const rows = bankRows()
    const first = buildMoneyLoverReview(worldOf([e1], rows)).lines as MlReviewLine[]
    const done = record(e1, first, rows)
    // Two devices recorded the Bus ticket's line differently: here it holds no row, its own stays.
    const bus = done.recorded.find((r) => r.raw.Note === 'Bus ticket')!
    const e2 = await exportOf('export-2.csv')
    const r = buildMoneyLoverReview(
      worldOf([e2], done.rows, {
        recorded: done.recorded.map((x) =>
          x === bus ? { ...x, state: 'skipped' as const, transaction_id: null } : x,
        ),
      }),
    )
    const lines = r.lines as MlReviewLine[]
    const stray = lines.filter((l) => l.refs.some((ref) => ref.includes(':stray-')))
    expect(stray).toHaveLength(1)
    expect(stray[0]!.group).toBe('waits')
    expect(stray[0]!.ticked).toBe(false)
    expect(stray[0]!.ml.outcome).not.toBeNull()
    expect(stray[0]!.proposal).not.toBeNull()
    expect(lines.filter((l) => l.ticked).map((l) => l.group)).toEqual(['adds', 'new'])
  })

  it("MLOVER-07.1 a statement line staged on 7 Nov folds Main card's lines within 2 days of it", async () => {
    const e = await exportOf('export-1.csv')
    const rows = bankRows()
    const r = buildMoneyLoverReview(
      worldOf([e], rows, { stagedStatement: new Set([`${MAIN}|2026-11-07`]) }),
    )
    const lines = r.lines as MlReviewLine[]
    const folded = lines.filter((l) => l.ml.fold === 'waits_for_statement')
    const days = folded.flatMap((l) =>
      l.refs.map((ref) => e.lines.find((x) => `${e.file.id}:${x.position}` === ref)!.date),
    )
    // Hardware (6th), Garden (7th, twice), Taxi (8th) and the Kiosk (5th) are within 2 days, the Lunch of 12 Nov by the statement's day.
    expect(days.sort()).toEqual(
      expect.arrayContaining([
        '2026-11-05',
        '2026-11-06',
        '2026-11-07',
        '2026-11-07',
        '2026-11-08',
        '2026-11-12',
      ]),
    )
    expect(folded.filter((l) => l.ticked || l.ml.outcome !== null)).toEqual([])
    // Lines of other accounts and days far from it go on as before.
    const bakery = lines.find((l) => l.refs.some((ref) => idOf(e, ref) === '23'))!
    expect(kindOf(bakery)).toBe('augment')
  })
})
