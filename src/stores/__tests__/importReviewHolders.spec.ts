import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { held } from '@/components/budgets/__tests__/dbInitMock'
import type { ImportRuleInput } from '@/db/repositories/ImportRulesRepository'
import {
  cardPayment,
  setupImportHarness,
  teardownImportHarness,
  type ImportHarness,
} from '@/components/import/__tests__/harness'
import { ruleId } from '@/db/repositories/ImportRulesRepository'
import type { ShortId } from '@/db/shortId'
import type { ImportRule } from '@/db/types'
import { partRulesFor } from '@/import/accounts'
import { csv, row as csvRow } from '@/import/__tests__/csvFixtures'
import { holderKey, ibanKey } from '@/import/identity'
import { fakePdfjs, page, row, type Column } from '@/import/__tests__/runFixtures'
import { compareRuns, type PdfjsLike } from '@/import/pdfText'
import { foldPartRows, type PartRow } from '@/import/parts'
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

// MTKR-324: two people's Revolut statements carry the same part names; Pavel's wife's account
// statement "will state a different name on it. Different IBAN for sure." A part's answer is kept
// for the statement it was answered for. Every name, IBAN and amount is made up.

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
  // Lidl is known, so its lines are complete and an Import writes them (and saves the rules).
  await h.store.saveRule({
    source: null,
    account_id: null,
    pattern: { type: 'text', text: 'Lidl', prefix: false, kind: null, sign: null },
    outcome: { category_id: h.ids.groceries },
  })
})
afterEach(() => teardownImportHarness(h))

const PDF_CURRENT = 'revolut-pdf|Current|EUR|'
const CSV_CURRENT = 'revolut-csv|Current|EUR|'
const ANNA = { name: 'Anna Example', iban: 'DE00 1111 2222 3333 4444 55' }
const BEA = { name: 'Bea Sample', iban: 'DE00 9999 8888 7777 6666 55' }

const at = (text: string, x: number, y: number, size: number): TextRun => ({
  page: 1,
  x,
  y,
  size,
  width: text.length * size * 0.5,
  text,
})

/** An account PDF of `holder` booking Lidl −12.34 on `date` with `balance` after it. */
async function dropPdf(
  name: string,
  holder: { name: string; iban: string },
  date: string,
  balance: string,
  extra: TextRun[] = [],
) {
  return dropPdfRows(
    name,
    holder,
    [row(date, 'Lidl', { out: '€12.34', balance, sub: ['Card: ******1234'] })],
    extra,
  )
}

/** Lidl −12.34 on 5 Jan (456.78 after it) and −6.78 on 6 Jan (450.00 after it), as an account PDF books them. */
const TWO_LIDL = [
  row('Jan 5, 2026', 'Lidl', { out: '€12.34', balance: '€456.78', sub: ['Card: ******1234'] }),
  row('Jan 6, 2026', 'Lidl', { out: '€6.78', balance: '€450.00', sub: ['Card: ******1234'] }),
]

/**
 * `holder`'s account PDF of `csvWithPocket(pocket)`: its Lidl and its two Current moves into the
 * pocket, the lines in common with the CSV that tie the two files (STMT-03.25).
 */
async function dropPdfOfPocketCsv(
  name: string,
  holder: { name: string; iban: string },
  pocket: string,
  extra: TextRun[] = [],
) {
  return dropPdfRows(
    name,
    holder,
    [
      row('Jan 5, 2026', 'Lidl', { out: '€12.34', balance: '€456.78', sub: ['Card: ******1234'] }),
      row('Jan 6, 2026', `To EUR ${pocket}`, { out: '€200.00', balance: '€256.78' }),
      row('Jan 8, 2026', `To EUR ${pocket}`, { out: '€150.00', balance: '€106.78' }),
    ],
    extra,
  )
}

/** An account PDF of `holder` with the table's `rows`. */
async function dropPdfRows(
  name: string,
  holder: { name: string; iban: string },
  rows: Parameters<typeof page>[1],
  extra: TextRun[] = [],
) {
  pagesOf.set(name, [
    [
      ...page(1, rows),
      ...extra,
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

const SAVINGS_COLUMNS: readonly Column[] = [
  { name: 'Date', x: 40 },
  { name: 'Description', x: 110 },
  { name: 'Gross interest', x: 300 },
  { name: 'Money in', x: 380 },
  { name: 'Money out', x: 450 },
  { name: 'Balance', x: 520 },
]

/**
 * A savings statement of `holder` for `pocket`: the two deposits of `csvWithPocket(pocket)`, 200.00
 * on 6 Jan and 150.00 on 8 Jan, the lines in common that tie it to that account (STMT-03.28).
 */
async function dropSavings(name: string, holder: string, pocket: string) {
  pagesOf.set(name, [
    [
      ...page(
        1,
        [
          row('Jan 6, 2026', `Deposit to "${pocket}"`, { in: '€200.00', balance: '€200.00' }),
          row('Jan 8, 2026', `Deposit to "${pocket}"`, { in: '€150.00', balance: '€350.00' }),
        ],
        SAVINGS_COLUMNS,
      ),
      at('Savings Statement', 360, 759, 22),
      at('© 2026 Revolut Bank UAB', 48, 40, 9),
      at(holder, 40, 745, 9),
    ].sort(compareRuns),
  ])
  await h.store.addFiles([
    new File([new TextEncoder().encode(`%PDF-1.7\n${name}`)], name, { type: 'application/pdf' }),
  ])
  return h.store.files.find((f) => f.name === name)!
}

/**
 * A CSV with Lidl −12.34 booked 5 Jan (456.78 after it), 200.00 moved into "<pocket>" on 6 Jan and
 * 150.00 more on 8 Jan.
 */
function csvWithPocket(pocket: string): string {
  const move = (product: string, amount: string, balance: string, day = '2026-01-06') =>
    csvRow({
      Type: 'Transfer',
      Product: product,
      Description: `To EUR ${pocket}`,
      'Started Date': `${day} 09:00:00`,
      'Completed Date': `${day} 09:00:00`,
      Amount: amount,
      Balance: balance,
    })
  return csv(
    cardPayment('Lidl', '2026-01-04 18:41:07', '-12.34', {
      'Completed Date': '2026-01-05 11:20:45',
      Balance: '456.78',
    }),
    move('Current', '-200.00', '256.78'),
    move('Deposit', '200.00', '200.00'),
    move('Current', '-150.00', '106.78', '2026-01-08'),
    move('Deposit', '150.00', '350.00', '2026-01-08'),
  )
}

/** The part rules staged so far. */
async function stagedPartRules(): Promise<ImportRuleInput[]> {
  const staged = (await held.staging!.value<ImportRuleInput[]>('rules')) ?? []
  return staged.filter((r) => r.pattern.type === 'part')
}

/** A staged rule as the rules hold it once saved. */
const saved = (r: ImportRuleInput): ImportRule => ({
  ...r,
  id: ruleId(r),
  created_at_utc: new Date(0),
  updated_at_utc: new Date(0),
  deleted_at_utc: null,
})

/** Every row of the account question answered at once, as "Review" does. */
async function answerRows(accountOf: (row: PartRow) => ShortId | null) {
  const rows = foldPartRows(h.store.files).flatMap((s) => s.rows)
  await h.store.answerParts(
    rows.flatMap((r) => {
      const id = accountOf(r)
      return id === null || r.members.some((m) => m.part.answer && 'line_by_line' in m.part.answer)
        ? []
        : [
            {
              parts: r.members.map((m) => ({ fileId: m.file_id, part: m.part.key })),
              answer: { account_id: id },
            },
          ]
    }),
  )
}

const MONTHS: Record<string, { full: string; short: string; last: number }> = {
  '01': { full: 'January', short: 'Jan', last: 31 },
  '02': { full: 'February', short: 'Feb', last: 28 },
  '03': { full: 'March', short: 'Mar', last: 31 },
}

/** Anna's account PDF of month `mm`: Lidl −12.34 on the 5th, 200.00 into "Rainy day" on the 6th. */
async function annaMonthPdf(mm: string, b1: string, b2: string, pocket: string) {
  const m = MONTHS[mm]!
  const span = `from ${m.full} 1, 2026 to ${m.full} ${m.last}, 2026`
  const on =
    (n: number) =>
    (text: string, x: number, y: number, size: number): TextRun => ({
      ...at(text, x, y, size),
      page: n,
    })
  const name = `anna-${mm}.pdf`
  pagesOf.set(name, [
    [
      ...page(1, [
        row(`${m.short} 5, 2026`, 'Lidl', {
          out: '€12.34',
          balance: `€${b1}`,
          sub: ['Card: ******1234'],
        }),
        row(`${m.short} 6, 2026`, 'To EUR Rainy day', { out: '€200.00', balance: `€${b2}` }),
      ]),
      at('Revolut Bank UAB', 365, 760, 8),
      at(ANNA.name, 40, 752, 12),
      at('IBAN', 353, 742, 8),
      at(ANNA.iban, 376, 742, 8),
      at(`Account transactions ${span}`, 40, 725, 12),
    ].sort(compareRuns),
    [
      ...page(2, [
        row(`${m.short} 6, 2026`, 'To EUR Rainy day', { in: '€200.00', balance: `€${pocket}` }),
      ]),
      on(2)('Revolut Bank UAB', 365, 760, 8),
      on(2)(`Deposit transactions ${span}`, 40, 725, 12),
    ].sort(compareRuns),
  ])
  await h.store.addFiles([
    new File([new TextEncoder().encode(`%PDF-1.7\n${name}`)], name, { type: 'application/pdf' }),
  ])
  return h.store.files.find((f) => f.name === name)!
}

const PDF_RAINY = 'revolut-pdf|Deposit|EUR|Rainy day'

const partOf = (name: string, key: string): PartView =>
  h.store.files.find((f) => f.name === name)!.parts.find((p) => p.key === key)!

async function importAll() {
  await h.store.importSelected()
  h.store.dismissResult()
}

describe("a part's answer and whose statement it is", () => {
  it("STMT-03.16 a second holder's PDF is asked, never filed into the first holder's account by his rule", async () => {
    const mine = await dropPdf('mine.pdf', ANNA, 'Jan 5, 2026', '€456.78')
    await h.store.answerPart(mine.id, PDF_CURRENT, { account_id: h.ids.revolut })
    await importAll()
    expect(h.store.files).toHaveLength(0)

    await dropPdf('hers.pdf', BEA, 'Jan 6, 2026', '€100.00')
    expect(h.store.phase).toBe('accounts')
    const hers = partOf('hers.pdf', PDF_CURRENT)
    expect(hers.answer).toBeNull()
    // His rule does not even suggest his account for her part.
    expect(hers.ranked.find((r) => r.account_id === h.ids.revolut)!.score).toBe(0)
    // His next statement is answered at once.
    await dropPdf('mine-feb.pdf', ANNA, 'Jan 7, 2026', '€444.44')
    expect(partOf('mine-feb.pdf', PDF_CURRENT)).toMatchObject({
      answer: { account_id: h.ids.revolut },
      answer_source: 'rule',
    })
  })

  it('STMT-03.16 STMT-03.23 in one review, his staged answer leaves her part open and the two are asked apart', async () => {
    const mine = await dropPdf('mine.pdf', ANNA, 'Jan 5, 2026', '€456.78')
    await dropPdf('hers.pdf', BEA, 'Jan 6, 2026', '€100.00')
    await h.store.answerPart(mine.id, PDF_CURRENT, { account_id: h.ids.revolut })
    expect(h.store.phase).toBe('accounts')
    const hers = partOf('hers.pdf', PDF_CURRENT)
    expect(hers.answer).toBeNull()
    expect(hers.ranked.find((r) => r.account_id === h.ids.revolut)!.score).toBe(0)
    const sections = foldPartRows(h.store.files)
    expect(sections.flatMap((s) => s.rows).every((r) => r.members.length === 1)).toBe(true)
    // Her answer, given after his, keeps his staged rule: each statement has its own.
    await h.store.answerPart(partOf('hers.pdf', PDF_CURRENT).file_id, PDF_CURRENT, {
      account_id: h.ids.joint,
    })
    const staged = (await held.staging!.value<ImportRuleInput[]>('rules')) ?? []
    expect(
      staged.filter((r) => r.pattern.type === 'part').map((r) => r.outcome.account_id),
    ).toEqual([h.ids.revolut, h.ids.joint])
  })

  it('STMT-03.16 STMT-03.22 STMT-03.23 two holders answered in one review keep a rule each; a CSV alone is asked after', async () => {
    const mine = await dropPdf('mine.pdf', ANNA, 'Jan 5, 2026', '€456.78')
    const hers = await dropPdf('hers.pdf', BEA, 'Jan 6, 2026', '€100.00')
    await h.store.answerParts([
      { parts: [{ fileId: mine.id, part: PDF_CURRENT }], answer: { account_id: h.ids.revolut } },
      // One account for both: only the holders tell the two rules apart.
      { parts: [{ fileId: hers.id, part: PDF_CURRENT }], answer: { account_id: h.ids.revolut } },
    ])
    await importAll()
    const partRules = h.store.rules.filter((r) => r.pattern.type === 'part')
    expect(partRules).toHaveLength(2)
    expect(JSON.stringify(partRules)).not.toMatch(/Anna|Bea|DE00/)

    await dropPdf('mine-feb.pdf', ANNA, 'Jan 7, 2026', '€444.44')
    await dropPdf('hers-feb.pdf', BEA, 'Jan 8, 2026', '€87.66')
    expect(partOf('mine-feb.pdf', PDF_CURRENT).answer).toEqual({ account_id: h.ids.revolut })
    expect(partOf('hers-feb.pdf', PDF_CURRENT).answer).toEqual({ account_id: h.ids.revolut })
    // A CSV with no PDF of it says not whose it is, and its opening (10.00) continues no account:
    // it is asked, though both rules name one account.
    await h.drop(
      csv(cardPayment('Lidl', '2026-01-09 10:00:00', '-1.00', { Balance: '9.00' })),
      'alone.csv',
    )
    expect(partOf('alone.csv', CSV_CURRENT).answer).toBeNull()
  })

  it('STMT-03.23 STMT-03.22 an account PDF whose Current its balance answered keeps a rule for its own statement', async () => {
    // Lidl −12.34 leaves 456.78: Revolut EUR holds the 469.12 before it.
    await h.holds(h.ids.revolut, '469.12', '2026-01-04 12:00:00')
    const mine = await dropPdf('mine.pdf', ANNA, 'Jan 5, 2026', '€456.78')
    expect(partOf('mine.pdf', PDF_CURRENT)).toMatchObject({
      answer: { account_id: h.ids.revolut },
      answer_source: 'balance',
    })
    await importAll()
    expect(h.store.rules.filter((r) => r.pattern.type === 'part')).toMatchObject([
      {
        pattern: { type: 'part', part: 'revolut|Current|EUR|', identity: mine.identity },
        outcome: { account_id: h.ids.revolut },
      },
    ])
  })

  it('STMT-03.15 STMT-03.25 a CSV and its PDF are asked once; the rule then answers either format of that statement', async () => {
    await h.drop(
      csv(
        cardPayment('Lidl', '2026-01-04 18:41:07', '-12.34', {
          'Completed Date': '2026-01-05 11:20:45',
          Balance: '456.78',
        }),
        cardPayment('Lidl', '2026-01-05 18:00:00', '-6.78', {
          'Completed Date': '2026-01-06 10:00:00',
          Balance: '450.00',
        }),
      ),
      'mine.csv',
    )
    await dropPdfRows('mine.pdf', ANNA, TWO_LIDL)
    const [csvFile, pdfFile] = h.store.files
    expect(csvFile!.tied).toEqual([pdfFile!.id])
    expect(csvFile!.identity).toEqual(pdfFile!.identity)
    // Pavel's two-people label: the CSV says whose it is through its PDF.
    expect(csvFile!.holder).toBe(ANNA.name)
    const [row] = foldPartRows(h.store.files)[0]!.rows
    expect(row!.members.map((m) => m.part.key)).toEqual([CSV_CURRENT, PDF_CURRENT])
    await h.store.answerParts([
      {
        parts: row!.members.map((m) => ({ fileId: m.file_id, part: m.part.key })),
        answer: { account_id: h.ids.revolut },
      },
    ])
    expect(h.store.phase).toBe('review')
    await importAll()
    // One rule for the question, kept for his statement.
    expect(h.store.rules.filter((r) => r.pattern.type === 'part')).toMatchObject([
      { pattern: { type: 'part', part: 'revolut|Current|EUR|', identity: pdfFile!.identity } },
    ])
    // Next month's PDF alone is answered, and so is a CSV alone whose opening continues the rule's
    // account: Revolut EUR holds −19.12 after January's two Lidl payments (STMT-03.22).
    await dropPdf('mine-feb.pdf', ANNA, 'Feb 5, 2026', '€400.00')
    expect(partOf('mine-feb.pdf', PDF_CURRENT).answer).toEqual({ account_id: h.ids.revolut })
    await h.drop(
      csv(cardPayment('Lidl', '2026-02-09 10:00:00', '-1.00', { Balance: '-20.12' })),
      'feb.csv',
    )
    expect(partOf('feb.csv', CSV_CURRENT).answer).toEqual({ account_id: h.ids.revolut })
  })

  it("STMT-03.28 STMT-03.16 a CSV alone never folds with another holder's savings statement, and its rule never takes her name", async () => {
    await h.drop(csvWithPocket('Rainy day'), 'anna.csv')
    const bea = await dropSavings('bea-rainy.pdf', BEA.name, 'Rainy day')
    const annaCsv = h.store.files.find((f) => f.name === 'anna.csv')!
    // The CSV says not whose it is; the savings statement does: their lines in common tie nothing.
    expect(annaCsv.tied).toEqual([])
    const rows = foldPartRows(h.store.files).flatMap((s) => s.rows)
    const rainy = rows.find((r) =>
      r.members.some((m) => m.part.key === 'revolut-csv|Deposit|EUR|Rainy day'),
    )!
    expect(rainy.members).toHaveLength(1)
    await answerRows((r) =>
      r.members.some((m) => m.part.pocket === 'Rainy day') ? h.ids.rainy : h.ids.revolut,
    )
    const family = (await stagedPartRules()).find(
      (r) => r.pattern.type === 'part' && r.pattern.part === 'revolut|Deposit|EUR|Rainy day',
    )!
    expect(family.pattern.type === 'part' && family.pattern.identity).toBeFalsy()
    // Bea's own account PDF is never answered by the rule of Anna's CSV pocket.
    const beaPdf = { iban: ibanKey(BEA.iban), holders: [holderKey(BEA.name)] }
    expect(
      partRulesFor([saved(family)], 'revolut-pdf|Deposit|EUR|Rainy day', beaPdf).answering,
    ).toHaveLength(0)
    expect(bea.identity).toEqual({ iban: null, holders: [holderKey(BEA.name)] })
  })

  it("STMT-03.16 each part's rule keeps its own file's identity: a joint account's never reaches one holder's pocket statement", async () => {
    // A joint account's CSV and PDF (both holders named), and Anna's statement of its pocket.
    await h.drop(csvWithPocket('Holiday'), 'joint.csv')
    await dropPdfOfPocketCsv('joint.pdf', { name: ANNA.name, iban: BEA.iban }, 'Holiday', [
      at(`Account name ${ANNA.name} & ${BEA.name}`, 353, 756, 8),
    ])
    await dropSavings('holiday.pdf', ANNA.name, 'Holiday')
    const holiday = foldPartRows(h.store.files)
      .flatMap((s) => s.rows)
      .find((r) => r.members.some((m) => m.part.pocket === 'Holiday'))!
    expect(holiday.members.map((m) => m.part.key)).toEqual([
      'revolut-csv|Deposit|EUR|Holiday',
      'revolut-savings-pdf|Deposit|EUR|Holiday',
    ])
    await answerRows((r) => (r === holiday ? h.ids.holiday : h.ids.joint))
    const staged = await stagedPartRules()
    const savingsRule = staged.find(
      (r) => r.pattern.type === 'part' && r.pattern.part.startsWith('revolut-savings-pdf|'),
    )!
    // Its own identity: Anna's name, no IBAN; never the joint account's IBAN and both names.
    expect(savingsRule.pattern).toMatchObject({
      identity: { iban: null, holders: [holderKey(ANNA.name)] },
    })
    const familyRule = staged.find(
      (r) => r.pattern.type === 'part' && r.pattern.part === 'revolut|Deposit|EUR|Holiday',
    )!
    expect(familyRule.pattern).toMatchObject({
      identity: {
        iban: ibanKey(BEA.iban),
        holders: [holderKey(ANNA.name), holderKey(BEA.name)].sort(),
      },
    })
    // Bea's own pocket of the same name is not answered by Anna's pocket rule.
    const beaSavings = { iban: null, holders: [holderKey(BEA.name)] }
    expect(
      partRulesFor([saved(savingsRule)], 'revolut-savings-pdf|Deposit|EUR|Holiday', beaSavings)
        .answering,
    ).toHaveLength(0)
  })

  it('STMT-03.32 STMT-03.23 an account on one file of a statement, then Ignore on the other, ignores both: one rule is kept, and it answers the next statement', async () => {
    await h.drop(csvWithPocket('Rainy day'), 'mine.csv')
    const pdf = await dropPdfOfPocketCsv('mine.pdf', ANNA, 'Rainy day')
    const csvFile = h.store.files.find((f) => f.name === 'mine.csv')!
    await h.store.answerParts([
      { parts: [{ fileId: pdf.id, part: PDF_CURRENT }], answer: { account_id: h.ids.revolut } },
    ])
    await h.store.answerParts([
      { parts: [{ fileId: csvFile.id, part: CSV_CURRENT }], answer: { ignore: true } },
    ])
    expect((await stagedPartRules()).map((r) => r.outcome)).toEqual([{ ignore: true }])
    expect(partOf('mine.pdf', PDF_CURRENT).answer).toEqual({ ignore: true })
    await answerRows((r) =>
      r.members.some((m) => m.part.pocket === 'Rainy day') ? h.ids.rainy : null,
    )
    await importAll()
    await dropPdf('feb.pdf', ANNA, 'Feb 5, 2026', '€400.00')
    expect(partOf('feb.pdf', PDF_CURRENT)).toMatchObject({
      answer: { ignore: true },
      answer_source: 'rule',
    })
  })

  it('STMT-03.15 old rules of one question that disagree, one ignoring and one naming an account, ask', async () => {
    await h.store.saveRule({
      source: 'revolut-csv',
      account_id: null,
      pattern: { type: 'part', part: CSV_CURRENT },
      outcome: { account_id: h.ids.revolut },
    })
    await h.store.saveRule({
      source: 'revolut-pdf',
      account_id: null,
      pattern: { type: 'part', part: PDF_CURRENT },
      outcome: { ignore: true },
    })
    await h.drop(
      csv(cardPayment('Lidl', '2026-01-09 10:00:00', '-1.00', { Balance: '9.00' })),
      'lone.csv',
    )
    expect(h.store.phase).toBe('accounts')
    expect(partOf('lone.csv', CSV_CURRENT).answer).toBeNull()
  })

  it('STMT-03.23 a part answered again replaces the rule staged for it, also once its PDF joined the review', async () => {
    const lone = await h.drop(csvWithPocket('Rainy day'), 'mine.csv')
    await h.store.answerPart(lone.id, CSV_CURRENT, { account_id: h.ids.joint })
    await dropPdfOfPocketCsv('mine.pdf', ANNA, 'Rainy day')
    const current = foldPartRows(h.store.files)
      .flatMap((s) => s.rows)
      .find((r) => r.members.some((m) => m.part.key === CSV_CURRENT))!
    expect(current.members).toHaveLength(2)
    await h.store.answerParts([
      {
        parts: current.members.map((m) => ({ fileId: m.file_id, part: m.part.key })),
        answer: { account_id: h.ids.revolut },
      },
    ])
    const rules = (await stagedPartRules()).filter(
      (r) => r.pattern.type === 'part' && r.pattern.part === 'revolut|Current|EUR|',
    )
    expect(rules.map((r) => r.outcome)).toEqual([{ account_id: h.ids.revolut }])
  })

  it('STMT-03.6 STMT-03.15 a part a saved rule answered, changed to "Ignore these lines", stays ignored the month after', async () => {
    const jan = await annaMonthPdf('01', '456.78', '256.78', '200.00')
    await h.store.answerPart(jan.id, PDF_CURRENT, { account_id: h.ids.revolut })
    await h.store.answerPart(jan.id, PDF_RAINY, { account_id: h.ids.rainy })
    await importAll()
    const feb = await annaMonthPdf('02', '443.10', '243.10', '400.00')
    expect(partOf(feb.name, PDF_RAINY)).toMatchObject({
      answer: { account_id: h.ids.rainy },
      answer_source: 'rule',
    })
    // Change → "Ignore these lines".
    await h.store.answerPart(feb.id, PDF_RAINY, { ignore: true })
    await importAll()
    // The saved rule naming Rainy day for this statement is replaced, not kept beside the new one.
    const rainyRules = h.store.rules.filter(
      (r) => r.pattern.type === 'part' && r.pattern.part === 'revolut|Deposit|EUR|Rainy day',
    )
    expect(rainyRules.map((r) => r.outcome)).toEqual([{ ignore: true }])
    const mar = await annaMonthPdf('03', '430.76', '230.76', '600.00')
    expect(partOf(mar.name, PDF_RAINY)).toMatchObject({
      answer: { ignore: true },
      answer_source: 'rule',
    })
    expect(h.store.phase).toBe('review')
  })

  it('STMT-03.6 STMT-03.23 a replaced rule stops answering at once, in the same review', async () => {
    const jan = await annaMonthPdf('01', '456.78', '256.78', '200.00')
    await h.store.answerPart(jan.id, PDF_CURRENT, { account_id: h.ids.revolut })
    await h.store.answerPart(jan.id, PDF_RAINY, { account_id: h.ids.rainy })
    await importAll()
    const feb = await annaMonthPdf('02', '443.10', '243.10', '400.00')
    const mar = await annaMonthPdf('03', '430.76', '230.76', '600.00')
    await h.store.answerPart(feb.id, PDF_RAINY, { ignore: true })
    expect(partOf(mar.name, PDF_RAINY)).toMatchObject({
      answer: { ignore: true },
      answer_source: 'rule',
    })
  })

  it('STMT-03.23 a part a saved rule answered, changed to another account, takes the new account the month after', async () => {
    const jan = await annaMonthPdf('01', '456.78', '256.78', '200.00')
    await h.store.answerPart(jan.id, PDF_CURRENT, { account_id: h.ids.revolut })
    await h.store.answerPart(jan.id, PDF_RAINY, { account_id: h.ids.rainy })
    await importAll()
    const feb = await annaMonthPdf('02', '443.10', '243.10', '400.00')
    await h.store.answerPart(feb.id, PDF_RAINY, { account_id: h.ids.holiday })
    await importAll()
    const mar = await annaMonthPdf('03', '430.76', '230.76', '600.00')
    expect(partOf(mar.name, PDF_RAINY).answer).toEqual({ account_id: h.ids.holiday })
  })

  it('STMT-03.23 a CSV alone answered with another account keeps both rules: the personal and the joint account can both have a Current', async () => {
    const personal = await h.drop(
      csv(cardPayment('Lidl', '2026-01-09 10:00:00', '-1.00', { Balance: '9.00' })),
      'personal.csv',
    )
    await h.store.answerPart(personal.id, CSV_CURRENT, { account_id: h.ids.revolut })
    await importAll()
    const joint = await h.drop(
      csv(cardPayment('Lidl', '2026-01-10 10:00:00', '-2.00', { Balance: '70.00' })),
      'joint.csv',
    )
    await h.store.answerPart(joint.id, CSV_CURRENT, { account_id: h.ids.joint })
    await importAll()
    expect(
      h.store.rules.filter((r) => r.pattern.type === 'part').map((r) => r.outcome.account_id),
    ).toEqual(expect.arrayContaining([h.ids.revolut, h.ids.joint]))
  })

  /** The part rules saved, deleted ones too: the account each names, and deleted or not. */
  const partRuleRows = async () =>
    (
      await held.db!.exec<{ outcome: string; deleted: number }>(
        `SELECT outcome, deleted_at_utc IS NOT NULL AS deleted FROM import_rules
         WHERE json_extract(pattern, '$.type') = 'part' ORDER BY created_at_utc, id`,
      )
    ).map((r) => [JSON.parse(r.outcome).account_id ?? null, r.deleted === 1])

  it("STMT-03.23 a Current its balance answered keeps no rule that would replace the user's rule for that statement", async () => {
    // Her rule for her statement says Current → Joint EUR; her PDF's opening continues Revolut EUR.
    await h.store.saveRule({
      source: null,
      account_id: null,
      pattern: {
        type: 'part',
        part: 'revolut|Current|EUR|',
        identity: { iban: ibanKey(ANNA.iban), holders: [holderKey(ANNA.name)] },
      },
      outcome: { account_id: h.ids.joint },
    })
    await h.holds(h.ids.revolut, '469.12', '2026-01-04 12:00:00')
    await dropPdf('mine.pdf', ANNA, 'Jan 5, 2026', '€456.78')
    expect(partOf('mine.pdf', PDF_CURRENT)).toMatchObject({
      answer: { account_id: h.ids.revolut },
      answer_source: 'balance',
    })
    await importAll()
    // A one-time balance never removes her answer, nor stands beside it.
    expect(await partRuleRows()).toEqual([[h.ids.joint, false]])
  })

  it('STMT-03.23 a part whose opening is exactly 0.00 keeps no rule from its balance, also in a PDF that says whose it is', async () => {
    // Revolut EUR was emptied; every other EUR account holds something, so only it continues 0.00.
    await h.holds(h.ids.revolut, '0.00', '2026-01-04 12:00:00')
    for (const other of [h.ids.rainy, h.ids.holiday, h.ids.joint, h.ids.cash])
      await h.holds(other, '5.00', '2026-01-04 12:00:00')
    await dropPdfRows('mine.pdf', ANNA, [
      row('Jan 5, 2026', 'Top-up by *5678', { in: '€50.00', balance: '€50.00' }),
      row('Jan 6, 2026', 'Lidl', { out: '€12.34', balance: '€37.66', sub: ['Card: ******1234'] }),
    ])
    expect(partOf('mine.pdf', PDF_CURRENT)).toMatchObject({
      answer: { account_id: h.ids.revolut },
      answer_source: 'balance',
      zero_opening: true,
    })
    await importAll()
    // Lidl went in (the top-up, with no category, waits): the Import took lines of the file.
    expect(h.store.staged.map((l) => l.line.text)).toEqual(['Top-up by *5678'])
    expect(await partRuleRows()).toEqual([])
  })
})

// MTKR-346: a pocket's savings statement exported as CSV names no holder. Every name, IBAN and
// amount is made up.

const SAVINGS_HEADER = 'Date,Description,Gross Interest,Money in,Money out,Balance'

/**
 * The savings statement of `pocket` as its CSV export writes it: the two deposits of
 * `csvWithPocket(pocket)`, 200.00 on 6 Jan and 150.00 on 8 Jan (the lines of `dropSavings`).
 */
function savingsCsvOf(pocket: string): string {
  return [
    SAVINGS_HEADER,
    `"Jan 6, 2026",Deposit to '${pocket}',,"€200.00",,"€200.00"`,
    `"Jan 8, 2026",Deposit to '${pocket}',,"€150.00",,"€350.00"`,
  ].join('\n')
}

/**
 * A Current-only export (MTKR-344): Lidl −12.34 booked 5 Jan (456.78 after it), and the two moves
 * into "<pocket>" on 6 and 8 Jan as Current transfers naming it, with no Deposit lines.
 */
function csvCurrentOnly(pocket: string): string {
  const move = (day: string, amount: string, balance: string) =>
    csvRow({
      Type: 'Transfer',
      Description: `To ${pocket}`,
      'Started Date': `${day} 09:00:00`,
      'Completed Date': `${day} 09:00:00`,
      Amount: amount,
      Balance: balance,
    })
  return csv(
    cardPayment('Lidl', '2026-01-04 18:41:07', '-12.34', {
      'Completed Date': '2026-01-05 11:20:45',
      Balance: '456.78',
    }),
    move('2026-01-06', '-200.00', '256.78'),
    move('2026-01-08', '-150.00', '106.78'),
  )
}

const SAVINGS_PART = (pocket: string) => `revolut-savings-pdf|Deposit|EUR|${pocket}`

describe("a pocket's savings statement exported as CSV, which names no holder", () => {
  it("STMT-03.28 STMT-03.29 STMT-03.16 is asked once with its account's CSV and PDF, and its rule never takes their IBAN or names", async () => {
    // A joint account's CSV and PDF, and the CSV export of its pocket's savings statement.
    await h.drop(csvWithPocket('Holiday'), 'joint.csv')
    await dropPdfOfPocketCsv('joint.pdf', { name: ANNA.name, iban: BEA.iban }, 'Holiday', [
      at(`Account name ${ANNA.name} & ${BEA.name}`, 353, 756, 8),
    ])
    const savings = await h.drop(savingsCsvOf('Holiday'), 'holiday.csv')
    const [jointCsv, jointPdf] = h.store.files
    expect(savings.tied).toEqual([jointCsv!.id, jointPdf!.id])
    const sections = foldPartRows(h.store.files)
    expect(sections).toHaveLength(1)
    const holiday = sections[0]!.rows.find((r) => r.members.some((m) => m.part.pocket === 'Holiday'))!
    expect(holiday.members.map((m) => m.part.key)).toEqual([
      'revolut-csv|Deposit|EUR|Holiday',
      SAVINGS_PART('Holiday'),
    ])
    await answerRows((r) =>
      r.members.some((m) => m.part.pocket === 'Holiday') ? h.ids.holiday : h.ids.joint,
    )
    expect(h.store.phase).toBe('review')
    // Its rule keeps no one's name (STMT-03.16): the CSV says not whose it is.
    const savingsRule = (await stagedPartRules()).find(
      (r) => r.pattern.type === 'part' && r.pattern.part === SAVINGS_PART('Holiday'),
    )!
    expect(savingsRule.pattern.type === 'part' && savingsRule.pattern.identity).toBeFalsy()
    // So Bea's own pocket of that name, in her savings statement, is not answered by it.
    const beaSavings = { iban: null, holders: [holderKey(BEA.name)] }
    expect(
      partRulesFor([saved(savingsRule)], SAVINGS_PART('Holiday'), beaSavings).answering,
    ).toHaveLength(0)
    // Next month's CSV export of the pocket is answered by it.
    await importAll()
    await h.drop(
      [SAVINGS_HEADER, `"Feb 3, 2026",Deposit to 'Holiday',,"€50.00",,"€400.00"`].join('\n'),
      'holiday-feb.csv',
    )
    expect(partOf('holiday-feb.csv', SAVINGS_PART('Holiday')).answer).toEqual({
      account_id: h.ids.holiday,
    })
  })

  it('STMT-03.29 STMT-03.28 the savings statement of a Current-only export, dropped as PDF and as CSV, is asked once', async () => {
    await h.drop(csvCurrentOnly('Rainy day'), 'anna.csv')
    await dropPdfRows('anna.pdf', ANNA, [
      row('Jan 5, 2026', 'Lidl', { out: '€12.34', balance: '€456.78', sub: ['Card: ******1234'] }),
      row('Jan 6, 2026', 'To Rainy day', { out: '€200.00', balance: '€256.78' }),
      row('Jan 8, 2026', 'To Rainy day', { out: '€150.00', balance: '€106.78' }),
    ])
    await dropSavings('rainy.pdf', ANNA.name, 'Rainy day')
    await h.drop(savingsCsvOf('Rainy day'), 'rainy.csv')
    const sections = foldPartRows(h.store.files)
    expect(sections).toHaveLength(1)
    expect(sections[0]!.rows.map((r) => r.members.map((m) => m.part.key))).toEqual([
      [CSV_CURRENT, PDF_CURRENT],
      [SAVINGS_PART('Rainy day'), SAVINGS_PART('Rainy day')],
    ])
    await answerRows((r) =>
      r.members.some((m) => m.part.pocket === 'Rainy day') ? h.ids.rainy : h.ids.revolut,
    )
    expect(h.store.phase).toBe('review')
    // Each file's rule keeps its own file's identity: the PDF's holder, and none for the CSV.
    const kept = (await stagedPartRules())
      .filter((r) => r.pattern.type === 'part' && r.pattern.part === SAVINGS_PART('Rainy day'))
      .map((r) => (r.pattern.type === 'part' ? (r.pattern.identity ?? null) : undefined))
    expect(kept).toEqual([{ iban: null, holders: [holderKey(ANNA.name)] }, null])
  })
})
