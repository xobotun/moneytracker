import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import bankCsv from '@/import/moneylover/__tests__/fixtures/bank-main-card.csv?raw'
import export1Csv from '@/import/moneylover/__tests__/fixtures/export-1.csv?raw'
import export2Csv from '@/import/moneylover/__tests__/fixtures/export-2.csv?raw'
import { startJourney, type Journey } from '@/test-utils/journey'
import { held } from '@/components/budgets/__tests__/dbInitMock'
import { pageText, settle } from '@/components/tags/__tests__/dom'
import { ML_WORLD } from '@/import/moneylover/__tests__/mlWorld'
import type { Account, Transaction } from '@/db/types'
import { useTagsStore } from '@/stores/tags'

vi.mock('@/db/init', async () => (await import('@/components/budgets/__tests__/dbInitMock')).dbInit)

// The MoneyLover import end to end (moneylover design §2–§10), driven by visible text over the whole
// App: a bank statement first, then two synthetic MoneyLover exports (`src/import/moneylover/__tests__/
// fixtures/`, invented values) answered and imported, the second one a changed export of the same
// books. The tests run in order and share one journey: each continues where the one before stopped.

/** The journey loads chunks and reads three files; a gate under load needs headroom over vitest's 5 s. */
const JOURNEY_TIMEOUT = 30_000

let j: Journey
const accounts: Record<string, Account> = {}

async function drop(name: string, text: string): Promise<void> {
  await j.waitFor('[data-testid=import-picker]')
  const picker = document.querySelector<HTMLInputElement>('[data-testid=import-picker]')!
  Object.defineProperty(picker, 'files', {
    value: [new File([text], name, { type: 'text/csv' })],
    configurable: true,
  })
  picker.dispatchEvent(new Event('change'))
  await settle()
}

/** Picks `query` in the TagPicker with input id `id`: types it and presses Enter. */
async function pickTag(id: string, query: string): Promise<void> {
  const input = () => document.getElementById(id) as HTMLInputElement
  input().focus()
  await settle()
  input().value = query
  input().dispatchEvent(new Event('input', { bubbles: true }))
  await settle()
  ;(document.activeElement ?? document.body).dispatchEvent(
    new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', bubbles: true, cancelable: true }),
  )
  await settle()
}

/** Answers the question "Which category is MoneyLover's "<ml>"?" with the app category `app`. */
async function answerCategory(ml: string, app: string): Promise<void> {
  const label = [...document.querySelectorAll('label')].find(
    (l) => l.textContent === `Which category is MoneyLover's "${ml}"?`,
  )
  if (!label) throw new Error(`no question for "${ml}"\n${pageText()}`)
  await pickTag(label.getAttribute('for')!, app)
}

/** The checkbox of a line, by the start of its label. */
function box(start: string): HTMLElement {
  const found = document.querySelector<HTMLElement>(`input[aria-label^="${start}"]`)
  if (!found) throw new Error(`no box "${start}"\n${pageText()}`)
  return found
}

const live = async (): Promise<Transaction[]> =>
  (await held.transactions!.list()).filter((t) => !t.deleted_at_utc)
const onAccount = (rows: Transaction[], name: string) =>
  rows.filter(
    (t) => t.account_id__from === accounts[name]!.id || t.account_id__to === accounts[name]!.id,
  )
const cents = (t: Transaction) => Math.abs(t.amount__from.value)
const noteOf = (t: Transaction) => t.description__user ?? ''
const onMain = (t: Transaction) => t.account_id__from === accounts['Main card']!.id

beforeAll(async () => {
  j = await startJourney({ now: '2026-11-14T11:00:00Z', path: '/tags' })
  for (const a of ML_WORLD.accounts) {
    accounts[a.name] = await j.seed.account({
      name: a.name,
      currency: a.balance.currency,
      is_cash: a.is_cash,
    })
  }
  for (const c of ML_WORLD.categories) await held.tags!.create({ kind: 'category', name: c.name })
  // The tags were made after the page read them.
  await useTagsStore().load()

  // 1. The bank's statement: Main card, the ATM withdrawals' cash account Wallet, Groceries on every
  // line (Edit selected), and "Hardware Hub" ignored: its 20.00 sits one day from MoneyLover's
  // 22.00 and from the garden rows, and would make the garden split one grouping among several.
  await j.goTo('/import')
  await drop('bank-main-card.csv', bankCsv)
  await j.waitForField('Account in the app')
  await j.choose('Account in the app', 'Main card')
  await j.click('Review 12 lines')
  await j.choose('Which cash account do ATM withdrawals in EUR go to?', 'Wallet')
  // The cash line is ticked by its answer: untick it, tick Hardware Hub, ignore it.
  box('Select Cash withdrawal').click()
  box('Select Hardware Hub').click()
  await settle()
  await j.click('Ignore selected')
  await j.waitForText('Ignored 1 line')
  document.querySelector<HTMLElement>('[aria-label^="Select every line of"]')!.click()
  await settle()
  await j.click('Edit selected…')
  await pickTag('bulk-category', 'Groceries')
  await j.click('Apply')
  await j.waitForText('takes the 11 lines')
  await j.click('Import all as is')
  await j.click('Import 11 lines')
  await j.waitForText('Imported 11 lines')

  // 2. Pavel types a note on the bank row of Corner Bakery, 2 Nov (W3), through the dialog.
  await j.goTo('/transactions')
  const row = [...document.querySelectorAll('li')].find(
    (l) =>
      l.textContent!.includes('7.00€') &&
      l.closest('section[data-day]')?.textContent!.includes('2 Nov'),
  )!
  row.querySelector<HTMLElement>('[data-row-button]')!.click()
  await settle()
  await j.fill('Note', ML_WORLD.edits[0].note)
  await j.click('Save')
  await j.goTo('/import', { remount: true })
  await j.click('Import more files')
}, JOURNEY_TIMEOUT)

afterAll(async () => {
  await j?.unmount()
})

describe('the MoneyLover import', () => {
  it(
    'MLOVER-02.2 MLOVER-02.1 MLOVER-02.6 the accounts are pre-picked and answered',
    async () => {
      await drop('export-1.csv', export1Csv)
      await j.waitForText('MoneyLover names its accounts')
      const modeOf = (name: string) => {
        const row = [...document.querySelectorAll('[data-ml-account]')].find((e) =>
          e.textContent!.startsWith(name),
        )!
        return [...row.querySelectorAll('[aria-pressed=true]')].map((b) => b.textContent!.trim())
      }
      // Main card has bank lines recorded: Augment; the cash accounts: Add; the others: Ignore.
      expect(modeOf('Main card')).toEqual(['Augment'])
      expect(modeOf('Wallet')).toEqual(['Add'])
      expect(modeOf('Kids wallet')).toEqual(['Add'])
      expect(modeOf('Old card')).toEqual([])
      expect(modeOf('Travel card')).toEqual([])
      // Old card and Travel card are only pre-picked Ignore: a suggestion, not an answer.
      j.see('Ignore is suggested: its rows would record nothing.')
      j.notSee('Ignored: its rows record nothing.')
      // Each Add answer says how many rows it creates once the categories are answered: Wallet's
      // Market is proposed onto Main card's Fresh Market (M6), so it is none of them.
      j.see('6 new rows on Wallet (6 need a category)')
      j.see('2 new rows on Kids wallet (2 need a category)')
      await j.click('Continue to the review')
      await j.waitForText("Which category is MoneyLover's")
    },
    JOURNEY_TIMEOUT,
  )

  it(
    'MLOVER-09.1 MLOVER-05.4 MLOVER-05.1 the categories are answered and the garden charge is confirmed',
    async () => {
      for (const [ml, app] of [
        ['Money out', 'Own moves'],
        ['Transport', 'Transport'],
        ['Household', 'Household'],
        ['Garden', 'Garden'],
        ['Gifts', 'Gifts'],
        ['Eating out', 'Eating out'],
        ['Groceries', 'Groceries'],
      ] as const) {
        await answerCategory(ml, app)
      }
      await j.click("No category for MoneyLover's Money in")
      await j.waitForText('Covers 2 of your rows')
      // MoneyLover's one taxi row covers the bank's two taxi rows of the day: confirm it.
      await j.click('Decide: Taxi to the airport')
      await j.click('Covers 2 of your rows')
      await j.waitForText('These rows are one charge')
      // The garden rows (18.00 + 12.00) are proposed as the split of the bank's 30.00: confirm.
      await j.click('Decide: Garden centre')
      await j.click('Add to this row')
      await j.waitForText('Adds to your row7')
      await j.click('Unfold Adds to your row')
      await j.waitForText('Splits your row by these MoneyLover rows.')
    },
    JOURNEY_TIMEOUT,
  )

  it(
    'MLOVER-06.1 MLOVER-06.7 Keep both keeps his note first, with both apps shown before',
    async () => {
      const line = [...document.querySelectorAll('li')].find((l) =>
        l.textContent!.includes('Bread and milk'),
      )!
      // His note (In the app) and MoneyLover's (In MoneyLover) side by side, and both choices offered.
      expect(line.textContent).toContain('In the appGroceriesBread and milk')
      expect(line.textContent).toContain('In MoneyLoverGroceriesBakery')
      expect(line.textContent).toContain("Use MoneyLover's")
      await j.click('Keep both')
      await j.click('Import selected')
      await j.waitForText('Imported 19 lines')
      const bakery = (await live()).find((t) => cents(t) === 700 && onMain(t))!
      expect(noteOf(bakery)).toBe('Bread and milk; Bakery')
    },
    JOURNEY_TIMEOUT,
  )

  it(
    'MLOVER-05.1 MLOVER-05.4 a confirmed split becomes the bank row’s parts',
    async () => {
      const rows = await live()
      const garden = rows.find((t) => cents(t) === 3000 && onMain(t))!
      const names = new Map((await held.tags!.list()).map((t) => [t.id, t.name]))
      expect(
        garden.categories
          .map((p) => [names.get(p.category_id!), Math.abs(p.amount__from.value)])
          .sort(),
      ).toEqual([
        ['Garden', 1200],
        ['Household', 1800],
      ])
      expect(garden.amount__from.value).toBe(3000)
      // The two bank taxi rows stay two rows, each with MoneyLover's note.
      expect(rows.filter((t) => noteOf(t) === 'Taxi to the airport')).toHaveLength(2)
      // MLOVER-02.1: the answers were saved with the Import, a rule per account that was Added or Ignored (an Augment is the bank's own answer).
      const parts = (await held.importRules!.list()).filter(
        (r) => r.pattern.type === 'part' && r.pattern.part.startsWith('moneylover-csv|'),
      )
      expect(parts).toHaveLength(4)
    },
    JOURNEY_TIMEOUT,
  )

  describe('the changed export', () => {
    let before: { main: number; wallet: number; kids: number }
    const counts = async () => {
      const rows = await live()
      return {
        main: onAccount(rows, 'Main card').length,
        wallet: onAccount(rows, 'Wallet').length,
        kids: onAccount(rows, 'Kids wallet').length,
      }
    }

    it(
      'MLOVER-03.3 MLOVER-06.3 the second export updates notes and adds no row twice',
      async () => {
        before = await counts()
        await j.click('Import more files')
        await drop('export-2.csv', export2Csv)
        await j.waitForText("Which category is MoneyLover's")
        // The one MoneyLover category the first export did not have: its question, answered.
        await answerCategory('Tools', 'Tools')
        await j.click('Unfold Adds to your row')
        await j.waitForText('Updates the note MoneyLover gave')
        j.see('Changed in MoneyLover: 4.50€ → 5.40€')
        j.see('No longer in MoneyLover')
        // The changed amount of a row Add made is taken; the row that disappeared is deleted.
        await j.click('Decide: Ice cream')
        await j.click('Changed in MoneyLover: 4.50 → 5.40')
        await j.click('No longer in MoneyLover: delete the row it made')
        await j.click('Import selected')
        await j.waitForText('Imported 6 lines')
        const rows = await live()
        const after = await counts()
        // Nothing seen before is added again: Main card and Kids wallet gained no row, Wallet lost the
        // bus ticket and gained the newspaper (the one row new in the export).
        expect(after.main).toBe(before.main)
        expect(after.kids).toBe(before.kids)
        expect(after.wallet).toBe(before.wallet)
        expect(rows.filter((t) => noteOf(t) === 'Newspaper')).toHaveLength(1)
        expect(rows.filter((t) => noteOf(t) === 'Bus ticket')).toHaveLength(0)
        expect(rows.filter((t) => noteOf(t) === 'Ice cream').map(cents)).toEqual([540])
        // The note MoneyLover gave is updated while the row still holds it.
        expect(noteOf(rows.find((t) => cents(t) === 1240 && onMain(t))!)).toBe('Bakery, rye bread')
      },
      JOURNEY_TIMEOUT,
    )

    it(
      'MLOVER-10.1 Undo puts the second Import back',
      async () => {
        await j.click('Undo this import')
        await j.waitForText('Waits for you 6')
        const rows = await live()
        expect(await counts()).toEqual(before)
        expect(rows.filter((t) => noteOf(t) === 'Newspaper')).toHaveLength(0)
        expect(rows.filter((t) => noteOf(t) === 'Bus ticket')).toHaveLength(1)
        expect(rows.filter((t) => noteOf(t) === 'Ice cream').map(cents)).toEqual([450])
        expect(noteOf(rows.find((t) => cents(t) === 1240 && onMain(t))!)).toBe('Bakery')
      },
      JOURNEY_TIMEOUT,
    )
  })
})
