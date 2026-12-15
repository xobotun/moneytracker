import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { defineComponent, h as vh } from 'vue'
import { pageText, settle } from '@/components/tags/__tests__/dom'
import { moneyAmount } from '@/db/MoneyAmount'
import type { UUID } from '@/db/uuid'
import { formatShortDate } from '@/format/date'
import type { BalanceCheck } from '@/import/types'
import { useImportStore, type StagedFileView } from '@/stores/importReview'
import ImportFileList from '../ImportFileList.vue'
import ReviewHeader from '../ReviewHeader.vue'
import { periodText } from '../fileLabels'
import {
  IMPORT_HARNESS_NOW,
  setupImportHarness,
  teardownImportHarness,
  type ImportHarness,
} from './harness'

vi.mock('@/db/init', async () => (await import('@/components/budgets/__tests__/dbInitMock')).dbInit)

let h: ImportHarness
beforeEach(async () => {
  h = await setupImportHarness()
})
afterEach(() => teardownImportHarness(h))

/** The header as the page gives it: the store's review and files, followed as they change. */
const Host = defineComponent({
  emits: ['addFiles', 'discarded'],
  setup(_, { emit }) {
    const store = useImportStore()
    return () =>
      store.review === null
        ? null
        : vh(ReviewHeader, {
            review: store.review,
            files: store.files,
            onAddFiles: () => emit('addFiles'),
            onDiscarded: () => emit('discarded'),
          })
  },
})

const header = () => document.querySelector<HTMLElement>('[data-review-header]')!
const today = IMPORT_HARNESS_NOW.toISOString().slice(0, 10)
function buttonNamed(text: string, root: ParentNode = document): HTMLButtonElement {
  const dialogs = document.querySelectorAll('[role=dialog]')
  const scope = root === document ? (dialogs[dialogs.length - 1] ?? document) : root
  const found = [...scope.querySelectorAll('button')].find(
    (b) => b.textContent?.trim() === text || b.getAttribute('aria-label') === text,
  )
  if (!found) throw new Error(`no button "${text}"`)
  return found
}
async function click(el: HTMLElement): Promise<void> {
  h.tick()
  el.click()
  await settle()
}

describe('ReviewHeader', () => {
  it('STAGE-07.13 names the files in one line, and each balance before Import', async () => {
    await h.month()
    await h.mount(Host)
    expect(header().querySelector('[data-files-line]')!.textContent).toBe(
      `Revolut CSV · ${periodText('2026-11-01', '2026-11-11')} · 10 lines`,
    )
    const balances = [...header().querySelectorAll('[data-balance-before]')].map((li) =>
      li.textContent!.replace(/\s+/g, ' ').trim(),
    )
    const rainy = balances.find((b) => b.startsWith('Rainy day'))
    // Revolut EUR: the statement starts from 970.01 €, the app holds what Pavel typed before.
    expect(balances[0]).toMatch(
      /^Revolut EUR \(CSV\): differs by .+ \(the statement starts from .+, your balance is .+\)$/,
    )
    // Rainy day: nothing in the app yet, nothing before the statement's first line on 6 Nov.
    expect(rainy).toBe(
      `Rainy day (Revolut EUR (CSV)) continues your balance of ${formatShortDate('2026-11-05', today)}`,
    )
  })

  it('STAGE-07.7 says what the balance lines are for and names no file as "the file"', async () => {
    await h.month()
    await h.mount(Host)
    const balances = [...header().querySelectorAll('[data-balance-before]')].map((li) =>
      li.textContent!.replace(/\s+/g, ' ').trim(),
    )
    expect(balances.length).toBeGreaterThan(0)
    for (const b of balances) expect(b).not.toContain('the file')
    expect(header().querySelector('[data-balances-help]')!.textContent).toContain(
      'a difference is only information and never stops the Import',
    )
  })

  /** The header over the month's review, with the checks and files the test gives (a PDF twin of the CSV). */
  async function mountFolded(
    before: (twin: UUID, csvId: UUID, savings: UUID) => Partial<BalanceCheck>[],
  ): Promise<string[]> {
    await h.month()
    const store = useImportStore()
    const csvFile = store.files[0]!
    const twin: StagedFileView = {
      ...csvFile,
      id: '0194a000-0000-7000-8000-0000000000d1' as UUID,
      name: 'account-statement.pdf',
      format: 'revolut-pdf',
    }
    const savings: StagedFileView = {
      ...csvFile,
      id: '0194a000-0000-7000-8000-0000000000e1' as UUID,
      name: 'savings_statement_2026.pdf',
      format: 'revolut-savings-pdf',
      hints: { ...csvFile.hints, pockets: ['Holiday'] },
    }
    const base = store.review!.before[0]!
    const review = {
      ...store.review!,
      before: before(twin.id, csvFile.id, savings.id).map((c) => ({ ...base, ...c })),
    }
    h.tick()
    await h.mount(
      defineComponent({
        setup: () => () => vh(ReviewHeader, { review, files: [csvFile, twin, savings] }),
      }),
    )
    return [...header().querySelectorAll('[data-balance-before]')].map((li) =>
      li.textContent!.replace(/\s+/g, ' ').trim(),
    )
  }
  const same = (app: number, statement: number) => ({
    app: moneyAmount(app, 2, 'EUR'),
    statement: moneyAmount(statement, 2, 'EUR'),
  })

  it('STAGE-07.13 a CSV and its PDF of one account give one line, with every account that continues the same day', async () => {
    const lines = await mountFolded((pdf, csv) => [
      {
        account_ids: [h.ids.revolut],
        files: [csv, pdf],
        first_day: '2026-11-01',
        ...same(100000, 100000),
      },
      {
        account_ids: [h.ids.holiday],
        files: [csv, pdf],
        first_day: '2026-11-01',
        product: 'Deposit',
        ...same(5000, 5000),
      },
      {
        account_ids: [h.ids.rainy],
        files: [csv],
        first_day: '2026-11-01',
        product: 'Deposit',
        ...same(2000, 2000),
      },
    ])
    expect(lines).toEqual([
      `All 3 accounts continue your balance of ${formatShortDate('2026-10-31', today)}: ` +
        'Revolut EUR (CSV and PDF), Holiday (Revolut EUR (CSV and PDF)), Rainy day (Revolut EUR (CSV))',
    ])
  })

  it('STAGE-07.13 a file named like the account needs no parentheses, and the full file names stay on hover', async () => {
    const lines = await mountFolded((pdf, csv, savings) => [
      {
        account_ids: [h.ids.revolut],
        files: [csv, pdf],
        first_day: '2026-11-01',
        ...same(100000, 100000),
      },
      {
        account_ids: [h.ids.holiday],
        files: [savings],
        first_day: '2026-11-01',
        product: 'Savings',
        ...same(5000, 5000),
      },
    ])
    expect(lines).toEqual([
      `Revolut EUR (CSV and PDF) and Holiday continue your balance of ${formatShortDate('2026-10-31', today)}`,
    ])
    expect(
      [...header().querySelectorAll('[data-balance-before] [title]')].map((e) =>
        e.getAttribute('title'),
      ),
    ).toEqual(['account-statement.csv, account-statement.pdf', 'savings_statement_2026.pdf'])
  })

  it('STAGE-07.13 an account that continues from another day gets its own day’s line', async () => {
    const lines = await mountFolded((pdf, csv) => [
      {
        account_ids: [h.ids.revolut],
        files: [csv, pdf],
        first_day: '2026-11-01',
        ...same(100000, 100000),
      },
      {
        account_ids: [h.ids.rainy],
        files: [csv],
        first_day: '2026-09-15',
        product: 'Deposit',
        ...same(2000, 2000),
      },
    ])
    expect(lines).toEqual([
      `Revolut EUR (CSV and PDF) continues your balance of ${formatShortDate('2026-10-31', today)}`,
      `Rainy day (Revolut EUR (CSV)) continues your balance of ${formatShortDate('2026-09-14', today)}`,
    ])
  })

  it('STAGE-07.13 a difference keeps a line of its own, naming its file', async () => {
    const lines = await mountFolded((pdf, csv) => [
      {
        account_ids: [h.ids.revolut],
        files: [csv, pdf],
        first_day: '2026-11-01',
        ...same(100000, 100000),
      },
      {
        account_ids: [h.ids.joint],
        files: [csv],
        first_day: '2026-11-01',
        ...same(122760, 124000),
      },
    ])
    expect(lines).toHaveLength(2)
    expect(lines[0]).toContain('continues your balance of')
    expect(lines[1]).toMatch(
      /^Joint EUR \(Revolut EUR \(CSV\)\): differs by 12\.40.?€ \(the statement starts from 1,240\.00.?€, your balance is 1,227\.60.?€\)$/,
    )
  })

  it('Files shows the file list, open while there is no line to review', async () => {
    await h.month()
    const w = await h.mount(Host)
    expect(w.findComponent(ImportFileList).exists()).toBe(false)
    const files = buttonNamed('Files', header())
    expect(files.getAttribute('aria-expanded')).toBe('false')
    await click(files)
    expect(w.findComponent(ImportFileList).exists()).toBe(true)
    expect(files.getAttribute('aria-expanded')).toBe('true')
    w.unmount()

    // A file with nothing to review: the list is open, and says so.
    await h.store.discard()
    await h.drop('a shopping list, not a statement', 'notes.txt')
    const again = await h.mount(Host)
    expect(again.findComponent(ImportFileList).exists()).toBe(true)
    expect(pageText()).toContain('Nothing to review in these files.')
  })

  it('Add files asks the page for its picker', async () => {
    await h.month()
    const w = await h.mount(Host)
    await click(buttonNamed('Add files', header()))
    expect(w.emitted('addFiles')).toHaveLength(1)
  })

  it('names the files leaving the device only while one is not imported', async () => {
    const m = await h.month()
    // Save now imports one line: the month's file is read by an Import, and stays on the device.
    h.tick()
    await h.store.saveNow(m.refs.lidl, h.editOf(h.lineOf(m.refs.lidl), h.ids.groceries), {
      always: false,
    })
    expect(h.store.deviceFiles.find((f) => f.id === m.file.id)!.imported_at).not.toBeNull()
    await h.mount(Host)
    await click(buttonNamed('Discard', header()))
    const question = document.querySelector('[role=dialog]')!.textContent!.replace(/\s+/g, ' ')
    expect(question).toContain(
      'Discard this review? Nothing is recorded, and a later import offers these lines again.',
    )
    expect(question).not.toContain('The files not imported leave this device too')
  })

  it('does not say nothing is recorded while some staged lines are recorded as ignored', async () => {
    const m = await h.month()
    h.tick()
    await h.store.setTicked([m.refs.lidl], true)
    await h.store.ignoreSelected()
    await h.mount(Host)
    await click(buttonNamed('Discard', header()))
    const question = document.querySelector('[role=dialog]')!.textContent!.replace(/\s+/g, ' ')
    expect(question).toContain(
      'Discard this review? Your ignores stay recorded; a later import offers the other lines again.',
    )
    expect(question).not.toContain('Nothing is recorded')
  })
})
