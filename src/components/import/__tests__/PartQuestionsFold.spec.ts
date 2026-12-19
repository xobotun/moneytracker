import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { defineComponent, h as vh } from 'vue'
import type { VueWrapper } from '@vue/test-utils'
import { held } from '@/components/budgets/__tests__/dbInitMock'
import type { ImportRuleInput } from '@/db/repositories/ImportRulesRepository'
import { csv } from '@/import/__tests__/csvFixtures'
import { fakePdfjs, page, row } from '@/import/__tests__/runFixtures'
import { compareRuns, type PdfjsLike } from '@/import/pdfText'
import type { TextRun } from '@/import/types'
import { useImportStore } from '@/stores/importReview'
import { choose, optionsOf, pageText, settle } from '@/components/tags/__tests__/dom'
import PartQuestions from '../PartQuestions.vue'
import { matchWords, namingFrom } from '../ruleWords'
import {
  cardPayment,
  setupImportHarness,
  teardownImportHarness,
  type ImportHarness,
} from './harness'

vi.mock('@/db/init', async () => (await import('@/components/budgets/__tests__/dbInitMock')).dbInit)

// A PDF is read by a fake pdf.js holding the made-up page of the test.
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

// MTKR-324: the account question asks once for the same part of the files the review ties
// together (a CSV and its PDF), and "Different accounts" asks for each file on its own. Every
// name, IBAN and amount is made up.

let h: ImportHarness
beforeEach(async () => {
  h = await setupImportHarness()
})
afterEach(() => {
  pdfs.pdfjs = null
  return teardownImportHarness(h)
})

const Host = defineComponent({
  emits: ['done'],
  setup(_, { emit }) {
    const store = useImportStore()
    return () => vh(PartQuestions, { files: store.files, onDone: () => emit('done') })
  },
})

const at = (text: string, x: number, y: number, size: number): TextRun => ({
  page: 1,
  x,
  y,
  size,
  width: text.length * size * 0.5,
  text,
})

/**
 * Lidl −12.34, booked 5 Jan with 456.78 after it, and Aldi −6.78, booked 6 Jan with 450.00 after
 * it, in a CSV and in its account PDF of Anna Example: two lines in common tie them (STMT-03.25).
 */
async function csvAndPdf() {
  await dropCsv()
  await dropPdf()
}

async function dropCsv() {
  await h.drop(
    csv(
      cardPayment('Lidl', '2026-01-04 18:41:07', '-12.34', {
        'Completed Date': '2026-01-05 11:20:45',
        Balance: '456.78',
      }),
      cardPayment('Aldi', '2026-01-05 18:00:00', '-6.78', {
        'Completed Date': '2026-01-06 10:00:00',
        Balance: '450.00',
      }),
    ),
    'statement.csv',
  )
}

async function dropPdf() {
  pdfs.pdfjs = fakePdfjs([
    [
      ...page(1, [
        row('Jan 5, 2026', 'Lidl', {
          out: '€12.34',
          balance: '€456.78',
          sub: ['Card: ******1234'],
        }),
        row('Jan 6, 2026', 'Aldi', {
          out: '€6.78',
          balance: '€450.00',
          sub: ['Card: ******1234'],
        }),
      ]),
      at('Revolut Bank UAB', 365, 760, 8),
      at('Anna Example', 40, 752, 12),
      at('IBAN', 353, 742, 8),
      at('DE00 1111 2222 3333 4444 55', 376, 742, 8),
      at('Account transactions from January 1, 2026 to January 31, 2026', 40, 725, 12),
    ].sort(compareRuns),
  ])
  await h.store.addFiles([
    new File([new TextEncoder().encode('%PDF-1.7\nstatement')], 'statement.pdf', {
      type: 'application/pdf',
    }),
  ])
}

const pickers = () => [...document.querySelectorAll<HTMLElement>('[id^=part-account-]')]
const buttonLabel = (w: VueWrapper, label: string) =>
  w.findAll('button').find((b) => b.text() === label || b.attributes('aria-label') === label)!
const answerOf = (name: string) =>
  h.store.files.find((f) => f.name === name)!.parts.find((p) => p.product === 'Current')!.answer

describe('the account question over a CSV and its PDF', () => {
  it('STMT-03.25 asks once for the part both files show, and its answer goes to both, kept for both formats', async () => {
    await csvAndPdf()
    expect(h.store.files.map((f) => f.format)).toEqual(['revolut-csv', 'revolut-pdf'])
    const w = await h.mount(Host)
    expect(pickers()).toHaveLength(1)
    const text = pageText()
    expect(text).toContain('Revolut EUR (CSV), Revolut EUR (PDF)')
    expect(text).toContain('In Revolut EUR (CSV), Revolut EUR (PDF)')
    await choose(pickers()[0]!.id, 'Revolut EUR')
    await buttonLabel(w, 'Review 4 lines').trigger('click')
    await settle()
    expect(w.emitted('done')).toHaveLength(1)
    expect(answerOf('statement.csv')).toEqual({ account_id: h.ids.revolut })
    expect(answerOf('statement.pdf')).toEqual({ account_id: h.ids.revolut })
    // One rule for the question, for this statement only, naming no one.
    const rules = (await held.staging!.value<ImportRuleInput[]>('rules')) ?? []
    expect(rules).toHaveLength(1)
    expect(rules[0]!.pattern).toMatchObject({
      type: 'part',
      part: 'revolut|Current|EUR|',
      identity: h.store.files[1]!.identity,
    })
    expect(JSON.stringify(rules)).not.toMatch(/Anna|DE00/)
    // The rules list names it for both formats.
    expect(matchWords(rules[0]!, namingFrom(new Map(), new Map()))).toBe('Revolut · Current · EUR')
  })

  it('STMT-03.35 a CSV and its PDF are one statement: their row offers no "Different accounts"', async () => {
    await csvAndPdf()
    const w = await h.mount(Host)
    expect(pickers()).toHaveLength(1)
    expect(w.find('button[aria-label^="Different accounts"]').exists()).toBe(false)
  })

  it('STMT-03.32 STMT-03.33 a statement named for two accounts says so and pre-picks none; an account its lines are not recorded under is refused in plain words', async () => {
    for (const text of ['Lidl', 'Aldi'])
      await h.store.saveRule({
        source: null,
        account_id: null,
        pattern: { type: 'text', text, prefix: false, kind: null, sign: null },
        outcome: { category_id: h.ids.groceries },
      })
    // The CSV's opening, 469.12, continues Revolut EUR, which a rule kept from a CSV alone names.
    await h.store.saveRule({
      source: null,
      account_id: null,
      pattern: { type: 'part', part: 'revolut|Current|EUR|' },
      outcome: { account_id: h.ids.revolut },
    })
    await h.holds(h.ids.revolut, '469.12', '2026-01-04 12:00:00')
    // Its PDF was imported to Joint EUR before.
    await dropPdf()
    await h.store.answerPart(h.store.files[0]!.id, 'revolut-pdf|Current|EUR|', {
      account_id: h.ids.joint,
    })
    await h.store.importSelected()
    h.store.dismissResult()
    await dropCsv()
    const w = await h.mount(Host)
    expect(pageText()).toContain(
      'Revolut EUR and Joint EUR are both answers for these lines. One statement goes to one account: pick which.',
    )
    const shown = pickers()[0]!.closest('.p-select') as HTMLElement
    for (const name of ['Revolut EUR', 'Joint EUR']) expect(shown.textContent).not.toContain(name)
    // Both are offered first, each with its reasons.
    const options = await optionsOf(pickers()[0]!.id)
    const joint = options.find((o) => o.textContent!.trim().startsWith('Joint EUR'))!
    expect(joint.textContent).toContain('Lines of this part are already recorded under it')
    const revolut = options.find((o) => o.textContent!.trim().startsWith('Revolut EUR'))!
    revolut.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }))
    await settle()
    await buttonLabel(w, 'Review 2 lines').trigger('click')
    await settle()
    expect(w.find('[data-refusal]').text()).toContain(
      'The Current · EUR lines of statement.csv were imported to Joint EUR already: importing them to Revolut EUR would add them twice. Pick Joint EUR, or delete those rows first.',
    )
    expect(answerOf('statement.csv')).toBeNull()
  })

  it('STMT-03.32 a statement its files answer with an account and with Ignore names both answers', async () => {
    await csvAndPdf()
    const [csvFile, pdfFile] = h.store.files
    await held.staging!.updateFile(csvFile!.id, {
      answers: { 'revolut-csv|Current|EUR|': { ignore: true } },
    })
    await held.staging!.updateFile(pdfFile!.id, {
      answers: { 'revolut-pdf|Current|EUR|': { account_id: h.ids.revolut } },
    })
    await h.store.load()
    await h.mount(Host)
    expect(pageText()).toContain(
      '"Ignore these lines" and Revolut EUR are both answers for these lines. One statement goes to one account: pick which.',
    )
  })
})
