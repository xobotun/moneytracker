import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { held } from '@/components/budgets/__tests__/dbInitMock'
import type { ImportRuleInput } from '@/db/repositories/ImportRulesRepository'
import {
  cardPayment,
  setupImportHarness,
  teardownImportHarness,
  type ImportHarness,
} from '@/components/import/__tests__/harness'
import { csv } from '@/import/__tests__/csvFixtures'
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
) {
  pagesOf.set(name, [
    [
      ...page(1, [row(date, 'Lidl', { out: '€12.34', balance, sub: ['Card: ******1234'] })]),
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

  it('STMT-03.16 STMT-03.20 in one review, his staged answer leaves her part open and the two are asked apart', async () => {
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

  it('STMT-03.16 STMT-03.17 STMT-03.20 two holders answered in one review keep a rule each; a CSV alone is asked after', async () => {
    const mine = await dropPdf('mine.pdf', ANNA, 'Jan 5, 2026', '€456.78')
    const hers = await dropPdf('hers.pdf', BEA, 'Jan 6, 2026', '€100.00')
    await h.store.answerParts([
      { parts: [{ fileId: mine.id, part: PDF_CURRENT }], answer: { account_id: h.ids.revolut } },
      { parts: [{ fileId: hers.id, part: PDF_CURRENT }], answer: { account_id: h.ids.joint } },
    ])
    await importAll()
    const partRules = h.store.rules.filter((r) => r.pattern.type === 'part')
    expect(partRules).toHaveLength(2)
    expect(JSON.stringify(partRules)).not.toMatch(/Anna|Bea|DE00/)

    await dropPdf('mine-feb.pdf', ANNA, 'Jan 7, 2026', '€444.44')
    await dropPdf('hers-feb.pdf', BEA, 'Jan 8, 2026', '€87.66')
    expect(partOf('mine-feb.pdf', PDF_CURRENT).answer).toEqual({ account_id: h.ids.revolut })
    expect(partOf('hers-feb.pdf', PDF_CURRENT).answer).toEqual({ account_id: h.ids.joint })
    // A CSV with no PDF of it says not whose it is: with rules of two holders, it is asked.
    await h.drop(
      csv(cardPayment('Lidl', '2026-01-09 10:00:00', '-1.00', { Balance: '9.00' })),
      'alone.csv',
    )
    expect(partOf('alone.csv', CSV_CURRENT).answer).toBeNull()
  })

  it('STMT-03.15 STMT-03.18 a CSV and its PDF are asked once; the rule then answers either format of that statement', async () => {
    await h.drop(
      csv(
        cardPayment('Lidl', '2026-01-04 18:41:07', '-12.34', {
          'Completed Date': '2026-01-05 11:20:45',
          Balance: '456.78',
        }),
      ),
      'mine.csv',
    )
    await dropPdf('mine.pdf', ANNA, 'Jan 5, 2026', '€456.78')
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
    // Next month's PDF alone, and a CSV alone (one holder's rules only), are answered.
    await dropPdf('mine-feb.pdf', ANNA, 'Feb 5, 2026', '€400.00')
    expect(partOf('mine-feb.pdf', PDF_CURRENT).answer).toEqual({ account_id: h.ids.revolut })
    await h.drop(
      csv(cardPayment('Lidl', '2026-02-09 10:00:00', '-1.00', { Balance: '399.00' })),
      'feb.csv',
    )
    expect(partOf('feb.csv', CSV_CURRENT).answer).toEqual({ account_id: h.ids.revolut })
  })
})
