import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { held } from '@/components/budgets/__tests__/dbInitMock'
import {
  cardPayment,
  setupImportHarness,
  teardownImportHarness,
  type ImportHarness,
} from '@/components/import/__tests__/harness'
import type { ShortId } from '@/db/shortId'
import type { ImportRuleOutcome, ImportRulePattern } from '@/db/types'
import { csv } from '@/import/__tests__/csvFixtures'
import { holderKey, ibanKey, type FileIdentity } from '@/import/identity'
import { fakePdfjs, page, row } from '@/import/__tests__/runFixtures'
import { compareRuns, type PdfjsLike } from '@/import/pdfText'
import { foldPartRows } from '@/import/parts'
import type { PartView, TextRun } from '@/import/types'

vi.mock('@/db/init', async () => (await import('@/components/budgets/__tests__/dbInitMock')).dbInit)

// A PDF is read by a fake pdf.js: each file's bytes name the made-up pages it holds.
const pdfs = vi.hoisted(() => ({ pdfjs: null as PdfjsLike | null }))
vi.mock('@/import/pdfText', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/import/pdfText')>()
  return {
    ...actual,
    loadPdfjs: async () => {
      if (pdfs.pdfjs === null) throw new Error('no pdf.js in this test')
      return pdfs.pdfjs
    },
  }
})
const pagesOf = new Map<string, TextRun[][]>()

// MTKR-364: a Revolut statement that came in as a CSV and as a PDF went to two accounts, and every
// line came in twice. One statement is one account's, in either format, also across Imports. Every
// name, IBAN and amount is made up; "Main" is the account Revolut EUR, "Joint" the account Joint EUR.

let h: ImportHarness
beforeEach(async () => {
  h = await setupImportHarness()
  pagesOf.clear()
  pdfs.pdfjs = {
    getDocument({ data }) {
      const name = new TextDecoder().decode(data).split('\n')[1]!
      return fakePdfjs(pagesOf.get(name) ?? []).getDocument({ data })
    },
  }
  // Lidl and Rewe are known, so their lines are complete and an Import writes them.
  for (const text of ['Lidl', 'Rewe'])
    await h.store.saveRule({
      source: null,
      account_id: null,
      pattern: { type: 'text', text, prefix: false, kind: null, sign: null },
      outcome: { category_id: h.ids.groceries },
    })
})
afterEach(() => teardownImportHarness(h))

const CSV_CURRENT = 'revolut-csv|Current|EUR|'
const PDF_CURRENT = 'revolut-pdf|Current|EUR|'
const ANNA = { name: 'Anna Example', iban: 'DE00 1111 2222 3333 4444 55' }
const BEA = { name: 'Bea Sample', iban: 'DE00 9999 8888 7777 6666 55' }
const whose = (p: typeof ANNA): FileIdentity => ({
  iban: ibanKey(p.iban),
  holders: [holderKey(p.name)],
})

const at = (text: string, x: number, y: number, size: number): TextRun => ({
  page: 1,
  x,
  y,
  size,
  width: text.length * size * 0.5,
  text,
})

/** An account PDF of `holder` with the table's `rows`. */
async function dropPdf(name: string, holder: typeof ANNA, rows: Parameters<typeof page>[1]) {
  pagesOf.set(name, [
    [
      ...page(1, rows),
      at('Revolut Bank UAB', 365, 760, 8),
      at(holder.name, 40, 752, 12),
      at('IBAN', 353, 742, 8),
      at(holder.iban, 376, 742, 8),
      at('Account transactions from January 1, 2026 to January 31, 2026', 40, 725, 12),
    ].sort(compareRuns),
  ])
  await h.store.addFiles([
    new File([new TextEncoder().encode(`%PDF-1.7\n${name}`)], name, { type: 'application/pdf' }),
  ])
  return h.store.files.find((f) => f.name === name)!
}

/** Anna's statement: Lidl −12.34 (456.78 after it), −6.78 (450.00) and −5.00 (445.00) on 5 to 7 Jan. */
const LIDL = [
  ['2026-01-04 18:41:07', '2026-01-05 11:20:45', '-12.34', '456.78'],
  ['2026-01-05 18:00:00', '2026-01-06 10:00:00', '-6.78', '450.00'],
  ['2026-01-06 18:00:00', '2026-01-07 10:00:00', '-5.00', '445.00'],
] as const
const lidlCsv = (...which: number[]) =>
  csv(
    ...which.map((i) => {
      const [started, completed, amount, balance] = LIDL[i]!
      return cardPayment('Lidl', started, amount, { 'Completed Date': completed, Balance: balance })
    }),
  )
const ANNA_CSV = lidlCsv(0, 1, 2)
const ANNA_PDF = [
  row('Jan 5, 2026', 'Lidl', { out: '€12.34', balance: '€456.78', sub: ['Card: ******1234'] }),
  row('Jan 6, 2026', 'Lidl', { out: '€6.78', balance: '€450.00', sub: ['Card: ******1234'] }),
  row('Jan 7, 2026', 'Lidl', { out: '€5.00', balance: '€445.00', sub: ['Card: ******1234'] }),
]
/** Bea's statement, the joint account's: Rewe −1.00 (99.00 after it) and −2.00 (97.00) on 5 and 6 Jan. */
const BEA_CSV = csv(
  cardPayment('Rewe', '2026-01-05 10:00:00', '-1.00', {
    'Completed Date': '2026-01-05 12:00:00',
    Balance: '99.00',
  }),
  cardPayment('Rewe', '2026-01-06 10:00:00', '-2.00', {
    'Completed Date': '2026-01-06 12:00:00',
    Balance: '97.00',
  }),
)
const BEA_PDF = [
  row('Jan 5, 2026', 'Rewe', { out: '€1.00', balance: '€99.00', sub: ['Card: ******9999'] }),
  row('Jan 6, 2026', 'Rewe', { out: '€2.00', balance: '€97.00', sub: ['Card: ******9999'] }),
]

/** A rule for the Current of Revolut's statements, kept for `pattern`'s statement (none: a CSV alone's). */
const currentRule = (pattern: Partial<ImportRulePattern>, outcome: ImportRuleOutcome) =>
  h.store.saveRule({
    source: null,
    account_id: null,
    pattern: { type: 'part', part: 'revolut|Current|EUR|', ...pattern } as ImportRulePattern,
    outcome,
  })

/** Main holds the 469.12 Anna's statement opens at: its CSV's opening continues it (STMT-03.22). */
const mainHoldsOpening = () => h.holds(h.ids.revolut, '469.12', '2026-01-04 12:00:00')

const partOf = (name: string, key: string): PartView =>
  h.store.files.find((f) => f.name === name)!.parts.find((p) => p.key === key)!
const answerOf = (name: string, key: string) => partOf(name, key).answer

/** The live rows on Main and on Joint. */
async function rows() {
  const live = (await held.transactions!.list()).filter((t) => t.deleted_at_utc === null)
  return {
    main: live.filter((t) => t.account_id__from === h.ids.revolut).length,
    joint: live.filter((t) => t.account_id__from === h.ids.joint).length,
  }
}

/** The live Current rules: whose statement each was kept for (Anna, Bea or none) and its account. */
async function currentRules() {
  const name = (id: ShortId | undefined) =>
    id === h.ids.revolut ? 'Main' : id === h.ids.joint ? 'Joint' : String(id)
  const of = (i: FileIdentity | undefined) =>
    i === undefined
      ? 'none'
      : i.iban === ibanKey(ANNA.iban)
        ? 'Anna'
        : i.iban === ibanKey(BEA.iban)
          ? 'Bea'
          : 'other'
  return (await held.importRules!.list())
    .flatMap((r) =>
      r.pattern.type === 'part' && r.pattern.part === 'revolut|Current|EUR|'
        ? [`${of(r.pattern.identity)} → ${name(r.outcome.account_id)}`]
        : [],
    )
    .sort()
}

async function importAll() {
  await h.store.importSelected()
  h.store.dismissResult()
}

/** The Current row of the account question that holds `name`'s part, answered with `account`. */
async function answerCurrentRow(name: string, account: ShortId) {
  const row = foldPartRows(h.store.files)
    .flatMap((s) => s.rows)
    .find((r) =>
      r.members.some((m) => h.store.files.find((f) => f.id === m.file_id)!.name === name),
    )!
  await h.store.answerParts([
    {
      parts: row.members.map((m) => ({ fileId: m.file_id, part: m.part.key })),
      answer: { account_id: account },
    },
  ])
}

describe('a CSV and its PDF are one statement on one account', () => {
  it("STMT-03.32 a CSV answered by hand, then its PDF that its holder's rule answers otherwise, is asked for both and goes to one account", async () => {
    await currentRule({ identity: whose(ANNA) }, { account_id: h.ids.joint })
    const alone = await h.drop(ANNA_CSV, 'anna.csv')
    await h.store.answerPart(alone.id, CSV_CURRENT, { account_id: h.ids.revolut })
    await dropPdf('anna.pdf', ANNA, ANNA_PDF)

    expect(h.store.phase).toBe('accounts')
    for (const [name, key] of [
      ['anna.csv', CSV_CURRENT],
      ['anna.pdf', PDF_CURRENT],
    ] as const) {
      expect(partOf(name, key)).toMatchObject({
        answer: null,
        conflict: [{ account_id: h.ids.revolut }, { account_id: h.ids.joint }],
      })
    }
    // One row for both, as one statement.
    expect(foldPartRows(h.store.files)[0]!.rows.map((r) => r.members.length)).toEqual([2])

    await answerCurrentRow('anna.csv', h.ids.revolut)
    expect(h.store.phase).toBe('review')
    await importAll()
    // Each line once, on Main; the holder's rule naming Joint is replaced, nothing else is kept.
    expect(await rows()).toEqual({ main: 3, joint: 0 })
    expect(await currentRules()).toEqual(['Anna → Main'])
  })

  it("STMT-03.32 a CSV whose lines are recorded on Main and its PDF that its holder's rule answers Joint are asked, beside the joint account's own CSV and PDF", async () => {
    await currentRule({ identity: whose(ANNA) }, { account_id: h.ids.joint })
    await currentRule({ identity: whose(BEA) }, { account_id: h.ids.joint })
    // An earlier export with Anna's first line, imported to Main.
    const early = await h.drop(lidlCsv(0), 'early.csv')
    await h.store.answerPart(early.id, CSV_CURRENT, { account_id: h.ids.revolut })
    await importAll()

    await h.drop(ANNA_CSV, 'anna.csv')
    await dropPdf('anna.pdf', ANNA, ANNA_PDF)
    await h.drop(BEA_CSV, 'bea.csv')
    await dropPdf('bea.pdf', BEA, BEA_PDF)
    expect(answerOf('anna.csv', CSV_CURRENT)).toBeNull()
    expect(answerOf('anna.pdf', PDF_CURRENT)).toBeNull()
    expect(partOf('anna.pdf', PDF_CURRENT).conflict).toEqual([
      { account_id: h.ids.revolut },
      { account_id: h.ids.joint },
    ])
    // The joint account's own statement is answered by its holder's rule, as before.
    expect(answerOf('bea.csv', CSV_CURRENT)).toEqual({ account_id: h.ids.joint })
    expect(answerOf('bea.pdf', PDF_CURRENT)).toEqual({ account_id: h.ids.joint })

    await answerCurrentRow('anna.pdf', h.ids.revolut)
    await importAll()
    expect(await rows()).toEqual({ main: 3, joint: 2 })
    // The rule kept from the earlier export alone stays beside them.
    expect(await currentRules()).toEqual(['Anna → Main', 'Bea → Joint', 'none → Main'])
  })

  it('STMT-03.32 a PDF answered by hand, then its CSV whose opening continues another account, is asked for both', async () => {
    await mainHoldsOpening()
    await currentRule({}, { account_id: h.ids.revolut })
    const pdf = await dropPdf('anna.pdf', ANNA, ANNA_PDF)
    await h.store.answerPart(pdf.id, PDF_CURRENT, { account_id: h.ids.joint })
    await h.drop(ANNA_CSV, 'anna.csv')
    expect(h.store.phase).toBe('accounts')
    expect(partOf('anna.csv', CSV_CURRENT)).toMatchObject({ answer: null })
    expect(partOf('anna.pdf', PDF_CURRENT)).toMatchObject({ answer: null })
    expect(partOf('anna.pdf', PDF_CURRENT).conflict).toContainEqual({ account_id: h.ids.revolut })
    expect(partOf('anna.pdf', PDF_CURRENT).conflict).toContainEqual({ account_id: h.ids.joint })
  })

  it("STMT-03.32 an answer to one file's part moves the same part of its PDF, also from an account given before, and Ignore too", async () => {
    const lone = await h.drop(ANNA_CSV, 'anna.csv')
    const pdf = await dropPdf('anna.pdf', ANNA, ANNA_PDF)
    await h.store.answerPart(pdf.id, PDF_CURRENT, { account_id: h.ids.joint })
    await h.store.answerPart(lone.id, CSV_CURRENT, { account_id: h.ids.revolut })
    expect(answerOf('anna.pdf', PDF_CURRENT)).toEqual({ account_id: h.ids.revolut })
    expect(answerOf('anna.csv', CSV_CURRENT)).toEqual({ account_id: h.ids.revolut })
    await h.store.answerPart(lone.id, CSV_CURRENT, { ignore: true })
    expect(answerOf('anna.pdf', PDF_CURRENT)).toEqual({ ignore: true })
    await h.store.answerPart(pdf.id, PDF_CURRENT, { account_id: h.ids.revolut })
    await importAll()
    expect(await rows()).toEqual({ main: 3, joint: 0 })
    expect(await currentRules()).toEqual(['Anna → Main'])
  })

  it('STMT-03.32 two different answers for one statement in one step are refused, and nothing is written', async () => {
    const lone = await h.drop(ANNA_CSV, 'anna.csv')
    const pdf = await dropPdf('anna.pdf', ANNA, ANNA_PDF)
    await expect(
      h.store.answerParts([
        { parts: [{ fileId: lone.id, part: CSV_CURRENT }], answer: { account_id: h.ids.revolut } },
        { parts: [{ fileId: pdf.id, part: PDF_CURRENT }], answer: { account_id: h.ids.joint } },
      ]),
    ).rejects.toThrow(
      'anna.csv and anna.pdf are one statement: its Current · EUR lines go to one account, not two.',
    )
    expect(answerOf('anna.csv', CSV_CURRENT)).toBeNull()
    expect(answerOf('anna.pdf', PDF_CURRENT)).toBeNull()
    expect((await held.staging!.value<unknown[]>('rules')) ?? []).toEqual([])
  })

  it('STMT-03.32 two different answers left in staging by an older app are asked again, naming both', async () => {
    const lone = await h.drop(ANNA_CSV, 'anna.csv')
    const pdf = await dropPdf('anna.pdf', ANNA, ANNA_PDF)
    await held.staging!.updateFile(lone.id, {
      answers: { [CSV_CURRENT]: { account_id: h.ids.revolut } },
    })
    await held.staging!.updateFile(pdf.id, {
      answers: { [PDF_CURRENT]: { account_id: h.ids.joint } },
    })
    await h.store.load()
    expect(h.store.phase).toBe('accounts')
    expect(partOf('anna.csv', CSV_CURRENT).conflict).toEqual([
      { account_id: h.ids.revolut },
      { account_id: h.ids.joint },
    ])
  })

  it('STMT-03.32 a savings statement as CSV and as PDF, answered on one, answers the other', async () => {
    const SAVINGS = 'revolut-savings-pdf|Deposit|EUR|Holiday'
    const savingsCsv = await h.drop(
      [
        'Date,Description,Gross Interest,Money in,Money out,Balance',
        `"Jan 6, 2026",Deposit to 'Holiday',,"€200.00",,"€200.00"`,
        `"Jan 8, 2026",Deposit to 'Holiday',,"€150.00",,"€350.00"`,
      ].join('\n'),
      'holiday.csv',
    )
    pagesOf.set('holiday.pdf', [
      [
        ...page(
          1,
          [
            row('Jan 6, 2026', 'Deposit to "Holiday"', { in: '€200.00', balance: '€200.00' }),
            row('Jan 8, 2026', 'Deposit to "Holiday"', { in: '€150.00', balance: '€350.00' }),
          ],
          [
            { name: 'Date', x: 40 },
            { name: 'Description', x: 110 },
            { name: 'Gross interest', x: 300 },
            { name: 'Money in', x: 380 },
            { name: 'Money out', x: 450 },
            { name: 'Balance', x: 520 },
          ],
        ),
        at('Savings Statement', 360, 759, 22),
        at('© 2026 Revolut Bank UAB', 48, 40, 9),
        at(ANNA.name, 40, 745, 9),
      ].sort(compareRuns),
    ])
    await h.store.addFiles([
      new File([new TextEncoder().encode('%PDF-1.7\nholiday.pdf')], 'holiday.pdf', {
        type: 'application/pdf',
      }),
    ])
    expect(savingsCsv.id).toBeDefined()
    await h.store.answerPart(h.store.files.find((f) => f.name === 'holiday.csv')!.id, SAVINGS, {
      account_id: h.ids.holiday,
    })
    expect(answerOf('holiday.pdf', SAVINGS)).toEqual({ account_id: h.ids.holiday })
  })

  // A guard: it holds on main too, and must keep holding.
  it('STMT-03.15 STMT-03.34 two Current rules kept with no statement, one per holder, are asked for a CSV and its PDF, and both stay', async () => {
    await currentRule({}, { account_id: h.ids.revolut })
    await currentRule({}, { account_id: h.ids.joint })
    await h.drop(ANNA_CSV, 'anna.csv')
    await dropPdf('anna.pdf', ANNA, ANNA_PDF)
    expect(h.store.phase).toBe('accounts')
    expect(answerOf('anna.csv', CSV_CURRENT)).toBeNull()
    await answerCurrentRow('anna.csv', h.ids.revolut)
    await importAll()
    expect(await currentRules()).toEqual(['Anna → Main', 'none → Joint', 'none → Main'])
  })
})

describe("a statement's lines recorded already", () => {
  it('STMT-03.33 after a partial Import of a CSV to Main, its PDF is not answered Joint by its rule, and Joint is refused', async () => {
    await currentRule({ identity: whose(ANNA) }, { account_id: h.ids.joint })
    const lone = await h.drop(ANNA_CSV, 'anna.csv')
    await h.store.answerPart(lone.id, CSV_CURRENT, { account_id: h.ids.revolut })
    await h.store.setTicked([`${lone.id}:1`, `${lone.id}:2`], false)
    await importAll()
    expect(await rows()).toEqual({ main: 1, joint: 0 })

    await dropPdf('anna.pdf', ANNA, ANNA_PDF)
    expect(h.store.phase).toBe('accounts')
    expect(partOf('anna.pdf', PDF_CURRENT)).toMatchObject({
      answer: null,
      recorded_on: [h.ids.revolut],
    })
    await expect(answerCurrentRow('anna.pdf', h.ids.joint)).rejects.toThrow(
      'The Current · EUR lines of anna.csv were imported to Revolut EUR already: importing them to Joint EUR would add them twice. Pick Revolut EUR, or delete those rows first.',
    )
    await answerCurrentRow('anna.pdf', h.ids.revolut)
    await h.store.setTicked(
      h.store.staged.map((l) => l.ref),
      true,
    )
    await importAll()
    expect(await rows()).toEqual({ main: 3, joint: 0 })
  })

  it('STMT-03.33 after a partial Import its balance answered, its PDF goes to the same account, and changing it is refused', async () => {
    await mainHoldsOpening()
    await currentRule({}, { account_id: h.ids.revolut })
    const lone = await h.drop(ANNA_CSV, 'anna.csv')
    expect(answerOf('anna.csv', CSV_CURRENT)).toEqual({ account_id: h.ids.revolut })
    await h.store.setTicked([`${lone.id}:1`, `${lone.id}:2`], false)
    await importAll()

    await dropPdf('anna.pdf', ANNA, ANNA_PDF)
    expect(h.store.phase).toBe('review')
    expect(answerOf('anna.pdf', PDF_CURRENT)).toEqual({ account_id: h.ids.revolut })
    await expect(answerCurrentRow('anna.pdf', h.ids.joint)).rejects.toThrow('would add them twice')
    expect(answerOf('anna.pdf', PDF_CURRENT)).toEqual({ account_id: h.ids.revolut })
  })

  it('STMT-03.33 a CSV alone whose PDF was imported to Joint is asked, Main is refused, and once those rows are deleted Main is taken', async () => {
    await mainHoldsOpening()
    await currentRule({}, { account_id: h.ids.revolut })
    const pdf = await dropPdf('anna.pdf', ANNA, ANNA_PDF)
    await h.store.answerPart(pdf.id, PDF_CURRENT, { account_id: h.ids.joint })
    await importAll()
    expect(await rows()).toEqual({ main: 0, joint: 3 })

    const lone = await h.drop(ANNA_CSV, 'anna.csv')
    expect(h.store.phase).toBe('accounts')
    expect(partOf('anna.csv', CSV_CURRENT)).toMatchObject({
      answer: null,
      recorded_on: [h.ids.joint],
      conflict: [{ account_id: h.ids.revolut }, { account_id: h.ids.joint }],
    })
    await expect(
      h.store.answerPart(lone.id, CSV_CURRENT, { account_id: h.ids.revolut }),
    ).rejects.toThrow(
      'The Current · EUR lines of anna.csv were imported to Joint EUR already: importing them to Revolut EUR would add them twice. Pick Joint EUR, or delete those rows first.',
    )
    // Joint is taken, and its lines are seen through the PDF's: nothing comes in twice.
    await h.store.answerPart(lone.id, CSV_CURRENT, { account_id: h.ids.joint })
    expect(h.store.review!.lines.every((l) => l.group === 'seen')).toBe(true)

    // The rows the PDF wrote are deleted: the CSV may go to Main.
    for (const t of await held.transactions!.list())
      if (t.deleted_at_utc === null) await held.transactions!.softDelete(t.id)
    await h.store.load()
    await h.store.answerPart(lone.id, CSV_CURRENT, { account_id: h.ids.revolut })
    await importAll()
    expect(await rows()).toEqual({ main: 3, joint: 0 })
  })
})

describe('rules that disagree for one statement', () => {
  it("STMT-03.34 a CSV's opening and a rule place it on Main while its holder's rule names Joint: asked; Main replaces the holder's rule, the other stays", async () => {
    await mainHoldsOpening()
    await currentRule({ identity: whose(ANNA) }, { account_id: h.ids.joint })
    await currentRule({}, { account_id: h.ids.revolut })
    await h.drop(ANNA_CSV, 'anna.csv')
    await dropPdf('anna.pdf', ANNA, ANNA_PDF)
    expect(h.store.phase).toBe('accounts')
    expect(partOf('anna.csv', CSV_CURRENT)).toMatchObject({
      answer: null,
      conflict: [{ account_id: h.ids.revolut }, { account_id: h.ids.joint }],
    })
    await answerCurrentRow('anna.csv', h.ids.revolut)
    await importAll()
    expect(await rows()).toEqual({ main: 3, joint: 0 })
    expect(await currentRules()).toEqual(['Anna → Main', 'none → Main'])
  })

  // A guard: it holds on main too, and must keep holding.
  it("STMT-03.34 answering the holder's rule's account keeps the rule kept with no statement", async () => {
    await mainHoldsOpening()
    await currentRule({ identity: whose(ANNA) }, { account_id: h.ids.joint })
    await currentRule({}, { account_id: h.ids.revolut })
    await h.drop(ANNA_CSV, 'anna.csv')
    await dropPdf('anna.pdf', ANNA, ANNA_PDF)
    await answerCurrentRow('anna.csv', h.ids.joint)
    await importAll()
    expect(await rows()).toEqual({ main: 0, joint: 3 })
    expect(await currentRules()).toEqual(['Anna → Joint', 'none → Main'])
  })

  // A guard: it holds on main too, and must keep holding.
  it("STMT-03.16 STMT-03.34 with nothing placing the CSV on Main, its holder's rule answers both files", async () => {
    await currentRule({ identity: whose(ANNA) }, { account_id: h.ids.joint })
    await currentRule({}, { account_id: h.ids.revolut })
    await h.drop(ANNA_CSV, 'anna.csv')
    await dropPdf('anna.pdf', ANNA, ANNA_PDF)
    expect(h.store.phase).toBe('review')
    expect(answerOf('anna.csv', CSV_CURRENT)).toEqual({ account_id: h.ids.joint })
    expect(answerOf('anna.pdf', PDF_CURRENT)).toEqual({ account_id: h.ids.joint })
  })
})

/** Anna's CSV with Lidl and 200.00 then 150.00 moved into "Rainy day" on 6 and 8 Jan (Current and Deposit lines). */
function pocketCsv(): string {
  const move = (product: string, day: string, amount: string, balance: string) =>
    cardPayment('To EUR Rainy day', `${day} 09:00:00`, amount, {
      Type: 'Transfer',
      Product: product,
      'Completed Date': `${day} 09:00:00`,
      Balance: balance,
    })
  return csv(
    cardPayment('Lidl', '2026-01-04 18:41:07', '-12.34', {
      'Completed Date': '2026-01-05 11:20:45',
      Balance: '456.78',
    }),
    move('Current', '2026-01-06', '-200.00', '256.78'),
    move('Deposit', '2026-01-06', '200.00', '200.00'),
    move('Current', '2026-01-08', '-150.00', '106.78'),
    move('Deposit', '2026-01-08', '150.00', '350.00'),
  )
}

/** Its account PDF: the same lines, the pocket's in the Deposit section on page 2. */
async function dropPocketPdf(name: string) {
  const on2 = (text: string, x: number, y: number, size: number): TextRun => ({
    ...at(text, x, y, size),
    page: 2,
  })
  pagesOf.set(name, [
    [
      ...page(1, [
        row('Jan 5, 2026', 'Lidl', {
          out: '€12.34',
          balance: '€456.78',
          sub: ['Card: ******1234'],
        }),
        row('Jan 6, 2026', 'To EUR Rainy day', { out: '€200.00', balance: '€256.78' }),
        row('Jan 8, 2026', 'To EUR Rainy day', { out: '€150.00', balance: '€106.78' }),
      ]),
      at('Revolut Bank UAB', 365, 760, 8),
      at(ANNA.name, 40, 752, 12),
      at('IBAN', 353, 742, 8),
      at(ANNA.iban, 376, 742, 8),
      at('Account transactions from January 1, 2026 to January 31, 2026', 40, 725, 12),
    ].sort(compareRuns),
    [
      ...page(2, [
        row('Jan 6, 2026', 'To EUR Rainy day', { in: '€200.00', balance: '€200.00' }),
        row('Jan 8, 2026', 'To EUR Rainy day', { in: '€150.00', balance: '€350.00' }),
      ]),
      on2('Revolut Bank UAB', 365, 760, 8),
      on2('Deposit transactions from January 1, 2026 to January 31, 2026', 40, 725, 12),
    ].sort(compareRuns),
  ])
  await h.store.addFiles([
    new File([new TextEncoder().encode(`%PDF-1.7\n${name}`)], name, { type: 'application/pdf' }),
  ])
  return h.store.files.find((f) => f.name === name)!
}

const CSV_RAINY = 'revolut-csv|Deposit|EUR|Rainy day'
const PDF_RAINY = 'revolut-pdf|Deposit|EUR|Rainy day'
const RAINY_FAMILY = 'revolut|Deposit|EUR|Rainy day'

/** The live rows moving money into `account`. */
const into = async (account: ShortId) =>
  (await held.transactions!.list()).filter(
    (t) => t.deleted_at_utc === null && t.account_id__to === account,
  ).length

describe("a statement's pockets", () => {
  it("STMT-03.32 a CSV's pocket answered by hand and its PDF's pocket that its holder's rule answers otherwise are asked for both", async () => {
    await h.store.saveRule({
      source: null,
      account_id: null,
      pattern: { type: 'part', part: RAINY_FAMILY, identity: whose(ANNA) },
      outcome: { account_id: h.ids.holiday },
    })
    const lone = await h.drop(pocketCsv(), 'anna.csv')
    await h.store.answerParts([
      { parts: [{ fileId: lone.id, part: CSV_CURRENT }], answer: { account_id: h.ids.revolut } },
      { parts: [{ fileId: lone.id, part: CSV_RAINY }], answer: { account_id: h.ids.rainy } },
    ])
    await dropPocketPdf('anna.pdf')
    expect(partOf('anna.pdf', PDF_RAINY)).toMatchObject({
      answer: null,
      conflict: [{ account_id: h.ids.rainy }, { account_id: h.ids.holiday }],
    })
    expect(answerOf('anna.csv', CSV_RAINY)).toBeNull()
    const rowOf = (key: string) =>
      foldPartRows(h.store.files)
        .flatMap((s) => s.rows)
        .find((r) => r.members.some((m) => m.part.key === key))!
    const partsOf = (key: string) =>
      rowOf(key).members.map((m) => ({ fileId: m.file_id, part: m.part.key }))
    expect(partsOf(PDF_RAINY)).toHaveLength(2)
    await h.store.answerParts([
      { parts: partsOf(PDF_CURRENT), answer: { account_id: h.ids.revolut } },
      { parts: partsOf(PDF_RAINY), answer: { account_id: h.ids.rainy } },
    ])
    await importAll()
    expect([await into(h.ids.rainy), await into(h.ids.holiday)]).toEqual([2, 0])
  })

  it("STMT-03.33 a CSV alone's pocket filed by the rule kept with its Current account, then its PDF alone whose holder's rule names another pocket, is asked", async () => {
    await mainHoldsOpening()
    await currentRule({}, { account_id: h.ids.revolut })
    await h.store.saveRule({
      source: null,
      account_id: null,
      pattern: { type: 'part', part: RAINY_FAMILY, via: h.ids.revolut },
      outcome: { account_id: h.ids.rainy },
    })
    await h.drop(pocketCsv(), 'anna.csv')
    expect(answerOf('anna.csv', CSV_RAINY)).toEqual({ account_id: h.ids.rainy })
    await importAll()
    expect(await into(h.ids.rainy)).toBe(2)

    await h.store.saveRule({
      source: null,
      account_id: null,
      pattern: { type: 'part', part: RAINY_FAMILY, identity: whose(ANNA) },
      outcome: { account_id: h.ids.holiday },
    })
    const pdf = await dropPocketPdf('anna.pdf')
    expect(partOf('anna.pdf', PDF_RAINY)).toMatchObject({
      answer: null,
      recorded_on: [h.ids.rainy],
      conflict: [{ account_id: h.ids.rainy }, { account_id: h.ids.holiday }],
    })
    await expect(
      h.store.answerPart(pdf.id, PDF_RAINY, { account_id: h.ids.holiday }),
    ).rejects.toThrow('would add them twice')
    await h.store.answerPart(pdf.id, PDF_RAINY, { account_id: h.ids.rainy })
    await importAll()
    expect([await into(h.ids.rainy), await into(h.ids.holiday)]).toEqual([2, 0])
  })
})

describe('a statement recorded under two accounts already', () => {
  it('STMT-03.32 STMT-03.33 is asked, naming both, and the account the user picks of them settles it with nothing new', async () => {
    const lone = await h.drop(ANNA_CSV, 'anna.csv')
    await h.store.answerPart(lone.id, CSV_CURRENT, { account_id: h.ids.revolut })
    await importAll()
    // Its rows on Main deleted, its PDF goes to Joint; then the rows on Main come back.
    const onMain = (await held.transactions!.list()).filter((t) => t.deleted_at_utc === null)
    for (const t of onMain) await held.transactions!.softDelete(t.id)
    const pdf = await dropPdf('anna.pdf', ANNA, ANNA_PDF)
    await h.store.answerPart(pdf.id, PDF_CURRENT, { account_id: h.ids.joint })
    await importAll()
    for (const t of onMain) await held.transactions!.restore(t.id)
    expect(await rows()).toEqual({ main: 3, joint: 3 })

    // The same lines again, in files of other bytes.
    await h.drop(`${ANNA_CSV}\n`, 'again.csv')
    await dropPdf('again.pdf', ANNA, ANNA_PDF)
    expect(h.store.phase).toBe('accounts')
    expect(partOf('again.pdf', PDF_CURRENT).recorded_on).toHaveLength(2)
    expect(partOf('again.pdf', PDF_CURRENT).answer).toBeNull()
    await answerCurrentRow('again.pdf', h.ids.revolut)
    expect(h.store.phase).toBe('review')
    expect(h.store.review!.lines.every((l) => l.group === 'seen')).toBe(true)
    await importAll()
    expect(await rows()).toEqual({ main: 3, joint: 3 })
  })
})

describe('a single line of a statement on another account', () => {
  it("STMT-03.33 a one-line statement as CSV and PDF: the CSV answered Main by hand makes the PDF its holder's rule answers Joint asked, naming both", async () => {
    await currentRule({}, { account_id: h.ids.revolut })
    await currentRule({ identity: whose(ANNA) }, { account_id: h.ids.joint })
    const one = await h.drop(lidlCsv(0), 'one.csv')
    const pdf = await dropPdf('one.pdf', ANNA, [ANNA_PDF[0]!])
    // One line in common is too few to tie them (STMT-03.25).
    expect(h.store.files.map((f) => f.twins)).toEqual([[], []])
    await h.store.answerPart(one.id, CSV_CURRENT, { account_id: h.ids.revolut })
    expect(h.store.phase).toBe('accounts')
    expect(partOf('one.pdf', PDF_CURRENT)).toMatchObject({
      answer: null,
      conflict: [{ account_id: h.ids.joint }, { account_id: h.ids.revolut }],
    })
    await h.store.answerPart(pdf.id, PDF_CURRENT, { account_id: h.ids.revolut })
    await importAll()
    expect(await rows()).toEqual({ main: 1, joint: 0 })
    expect(await currentRules()).toEqual(['Anna → Main', 'none → Main'])
  })

  it('STMT-03.33 a one-line statement whose PDF words the line longer is still one line: the PDF is asked', async () => {
    await currentRule({ identity: whose(ANNA) }, { account_id: h.ids.joint })
    const one = await h.drop(lidlCsv(0), 'one.csv')
    await dropPdf('one.pdf', ANNA, [
      row('Jan 5, 2026', 'LIDL Dienstleistung', {
        out: '€12.34',
        balance: '€456.78',
        sub: ['Card: ******1234'],
      }),
    ])
    await h.store.answerPart(one.id, CSV_CURRENT, { account_id: h.ids.revolut })
    expect(partOf('one.pdf', PDF_CURRENT)).toMatchObject({
      answer: null,
      conflict: [{ account_id: h.ids.joint }, { account_id: h.ids.revolut }],
    })
  })

  it('STMT-03.33 one line binds nothing: the account the user answers stands', async () => {
    await currentRule({ identity: whose(ANNA) }, { account_id: h.ids.joint })
    const one = await h.drop(lidlCsv(0), 'one.csv')
    const pdf = await dropPdf('one.pdf', ANNA, [ANNA_PDF[0]!])
    await h.store.answerPart(one.id, CSV_CURRENT, { account_id: h.ids.revolut })
    await h.store.answerPart(pdf.id, PDF_CURRENT, { account_id: h.ids.joint })
    expect(h.store.phase).toBe('review')
    expect(answerOf('one.pdf', PDF_CURRENT)).toEqual({ account_id: h.ids.joint })
  })

  it("STMT-03.33 one line of a CSV imported to Main, the review discarded, then its PDF that its holder's rule answers Joint: asked, naming both", async () => {
    await currentRule({ identity: whose(ANNA) }, { account_id: h.ids.joint })
    const lone = await h.drop(ANNA_CSV, 'anna.csv')
    await h.store.answerPart(lone.id, CSV_CURRENT, { account_id: h.ids.revolut })
    await h.store.setTicked([`${lone.id}:1`, `${lone.id}:2`], false)
    await importAll()
    await h.store.discard()
    expect(await rows()).toEqual({ main: 1, joint: 0 })

    const pdf = await dropPdf('anna.pdf', ANNA, ANNA_PDF)
    expect(h.store.phase).toBe('accounts')
    expect(partOf('anna.pdf', PDF_CURRENT)).toMatchObject({ answer: null })
    expect(partOf('anna.pdf', PDF_CURRENT).conflict).toContainEqual({ account_id: h.ids.revolut })
    expect(partOf('anna.pdf', PDF_CURRENT).conflict).toContainEqual({ account_id: h.ids.joint })
    await h.store.answerPart(pdf.id, PDF_CURRENT, { account_id: h.ids.revolut })
    await importAll()
    expect(await rows()).toEqual({ main: 3, joint: 0 })
  })
})

describe('an Import refuses one statement on two accounts', () => {
  it('STMT-03.33 two answers left in staging for a CSV and its PDF: Import selected refuses, writing nothing', async () => {
    const lone = await h.drop(ANNA_CSV, 'anna.csv')
    const pdf = await dropPdf('anna.pdf', ANNA, ANNA_PDF)
    await held.staging!.updateFile(lone.id, {
      answers: { [CSV_CURRENT]: { account_id: h.ids.revolut } },
    })
    await held.staging!.updateFile(pdf.id, {
      answers: { [PDF_CURRENT]: { account_id: h.ids.joint } },
    })
    await h.store.load()
    await expect(h.store.importSelected()).rejects.toThrow(
      'anna.csv and anna.pdf are one statement: Current · EUR goes to one account, not two.',
    )
    expect(await rows()).toEqual({ main: 0, joint: 0 })
  })

  it("STMT-03.32 one file's part given two answers in one step is refused, saying its lines go to one account", async () => {
    const lone = await h.drop(ANNA_CSV, 'anna.csv')
    await expect(
      h.store.answerParts([
        { parts: [{ fileId: lone.id, part: CSV_CURRENT }], answer: { account_id: h.ids.revolut } },
        { parts: [{ fileId: lone.id, part: CSV_CURRENT }], answer: { account_id: h.ids.joint } },
      ]),
    ).rejects.toThrow("anna.csv's Current · EUR lines go to one account, not two.")
  })
})
