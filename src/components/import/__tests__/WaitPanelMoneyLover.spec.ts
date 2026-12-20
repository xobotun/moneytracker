import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { VueWrapper } from '@vue/test-utils'
import { held } from '@/components/budgets/__tests__/dbInitMock'
import { settle } from '@/components/tags/__tests__/dom'
import { csv } from '@/import/__tests__/csvFixtures'
import { moneyLoverPartRule } from '@/import/moneylover/accounts'
import { missingRef } from '@/import/moneylover/review'
import type { ImportRuleInput } from '@/db/repositories/ImportRulesRepository'
import type { ShortId } from '@/db/shortId'
import type { MoneyLoverLineView } from '@/import/moneylover/types'
import { coversWords, ML_WORDS } from '@/import/moneylover/words'
import type { LineChoice, MoneyLoverMode, ReviewLine } from '@/import/types'
import { defineComponent, h as vh } from 'vue'
import { useImportStore } from '@/stores/importReview'
import ImportPrompts from '../ImportPrompts.vue'
import ReviewList from '../ReviewList.vue'
import { useLayoutStore } from '@/stores/layout'
import WaitPanel from '../WaitPanel.vue'
import {
  cardPayment,
  CURRENT_PART,
  setupImportHarness,
  teardownImportHarness,
  type ImportHarness,
} from './harness'

vi.mock('@/db/init', async () => (await import('@/components/budgets/__tests__/dbInitMock')).dbInit)

// The panel under a MoneyLover line (moneylover plan, Task 24): its offers as Buttons that call
// the store's `decideMoneyLover`, the choices worded for a MoneyLover row, and "Go to the
// question". Every export, row and amount is made up.

let h: ImportHarness
beforeEach(async () => {
  h = await setupImportHarness()
})
afterEach(() => teardownImportHarness(h))

const HEADER = 'ID,Note,Amount,Category,Account,Currency,Date,Event,Exclude Report'
const mlRow = (
  id: number,
  note: string,
  amount: string,
  category: string,
  account: string,
  date: string,
) => `${id},${note},${amount},${category},${account},EUR,${date},,false`
const mlCsv = (...rows: string[]) => [HEADER, ...rows].join('\n') + '\n'
const partOf = (account: string) => `moneylover-csv|${account}|EUR|`

async function rules(...list: ImportRuleInput[]) {
  h.tick()
  const stamp = new Date().toISOString()
  await held.db!.transaction((tx) => held.importRules!.saveIn(tx, list, stamp))
}
const accountRule = (account: string, id: ShortId, mode: MoneyLoverMode) =>
  moneyLoverPartRule(partOf(account), { account_id: id, mode }, [])
const categoryRule = (name: string, id: ShortId | null): ImportRuleInput => ({
  source: 'moneylover-csv',
  account_id: null,
  pattern: { type: 'ml_category', name },
  outcome: id === null ? {} : { category_id: id },
})
/** "Main card" augments Revolut EUR, "Wallet" adds to Cash EUR; some categories mapped. */
async function answered() {
  await rules(
    accountRule('Main card', h.ids.revolut, 'augment'),
    accountRule('Wallet', h.ids.cash, 'add'),
    categoryRule('Groceries', h.ids.groceries),
    categoryRule('Household', h.ids.household),
    categoryRule('Garden', h.ids.groceries),
  )
}

type MlLine = ReviewLine & { ml: MoneyLoverLineView }
const mlLines = () => (h.store.review?.lines ?? []).filter((l): l is MlLine => l.ml !== undefined)
const refOf = (note: string) => h.store.moneyloverStaged.find((l) => l.line.text === note)!.ref
const mlLine = (note: string): MlLine => {
  const ref = refOf(note)
  return mlLines().find((l) => l.refs.includes(ref))!
}
const stagedChoice = async (ref: string): Promise<LineChoice | null> =>
  (await held.staging!.lines()).find((l) => l.ref === ref)?.choice ?? null
const text = (el: { text(): string }) => el.text().replace(/\s+/g, ' ').trim()

const panel = (line: ReviewLine) => h.mount(WaitPanel, { props: { line } })
const labels = (w: VueWrapper) => w.findAll('button').map((b) => text(b))
const button = (w: VueWrapper, label: string) => {
  const found = w.findAll('button').find((b) => text(b) === label)
  if (!found) throw new Error(`no button "${label}" in ${labels(w).join(' | ')}`)
  return found
}
const offerButtons = (w: VueWrapper) => w.findAll('[data-ml-offers] button')
const amount = (cents: number) => ({ value: cents, scale: 2, currency: 'EUR' })
/** Revolut EUR's statement reaches 20 Nov: an unmatched Main card row before it is asked. */
async function statementTo20Nov() {
  const file = await h.drop(csv(cardPayment('REWE.de', '2026-11-20 10:00:00', '-1.00')), 'bank.csv')
  await h.store.answerPart(file.id, CURRENT_PART, { account_id: h.ids.revolut })
  await h.store.importAllAsIs()
  h.store.dismissResult()
}

describe("a MoneyLover line's panel", () => {
  it("MLOVER-06.1 Use MoneyLover's and Keep both are offered beside his note, and an offer taken is stored and marked", async () => {
    await answered()
    await h.typed(-1240, '2026-11-03 18:00:00', h.ids.groceries, {
      description__user: 'Bread and milk',
    })
    await h.drop(mlCsv(mlRow(1, 'Bakery', '-12.40', 'Groceries', 'Main card', '03/11/2026')))
    const line = mlLine('Bakery')
    expect(line.ml.offers.map((o) => o.label)).toEqual([ML_WORDS.useMoneyLovers, ML_WORDS.keepBoth])
    const w = await panel(line)
    expect(offerButtons(w).map(text)).toEqual([ML_WORDS.useMoneyLovers, ML_WORDS.keepBoth])
    // None chosen: his note stays.
    expect(offerButtons(w).map((b) => b.attributes('aria-pressed'))).toEqual(['false', 'false'])
    await button(w, ML_WORDS.keepBoth).trigger('click')
    await settle()
    expect(await stagedChoice(refOf('Bakery'))).toEqual({ ml: { note: 'both' }, ticked: true })
    expect(mlLine('Bakery').ml.offers.find((o) => o.chosen)?.label).toBe(ML_WORDS.keepBoth)
    expect(w.emitted('close')).toHaveLength(1)
    // Reopened, the chosen one is marked.
    const again = await panel(mlLine('Bakery'))
    expect(button(again, ML_WORDS.keepBoth).attributes('aria-pressed')).toBe('true')
    expect(button(again, ML_WORDS.useMoneyLovers).attributes('aria-pressed')).toBe('false')
  })

  it('MLOVER-06.1 an offer the review refuses keeps the panel open and says why', async () => {
    await answered()
    await h.typed(-1240, '2026-11-03 18:00:00', h.ids.groceries, { description__user: 'Bread' })
    const file = await h.drop(
      mlCsv(mlRow(1, 'Bakery', '-12.40', 'Groceries', 'Main card', '03/11/2026')),
    )
    const w = await panel(mlLine('Bakery'))
    // The export goes away while the panel is open.
    await h.store.removeFile(file.id)
    await button(w, ML_WORDS.keepBoth).trigger('click')
    await settle()
    expect(w.emitted('close')).toBeUndefined()
    expect(w.find('[role="alert"]').exists()).toBe(true)
  })

  it('MLOVER-05.1 a split is confirmed from the panel: Add to this row decides every line of it', async () => {
    await answered()
    const typed = await h.typed(-1500, '2026-11-03 18:00:00', h.ids.groceries)
    await h.drop(
      mlCsv(
        mlRow(1, 'Bread', '-10.00', 'Groceries', 'Main card', '03/11/2026'),
        mlRow(2, 'Soap', '-5.00', 'Household', 'Main card', '03/11/2026'),
      ),
    )
    const line = mlLine('Bread')
    expect(line).toMatchObject({ group: 'waits', ml: { outcome: null } })
    const w = await panel(line)
    // Both of MoneyLover's rows are shown, each in one line under "MoneyLover's row".
    const rows = w.findAll('[data-ml-row]').map(text)
    expect(rows).toHaveLength(2)
    expect(rows[0]).toContain("MoneyLover's row")
    expect(rows[0]).toContain('"Bread"')
    expect(rows[1]).toContain('"Soap"')
    expect(w.text()).not.toContain('From the statement')
    // The gap of his row says whose day it is measured from.
    const gap = w.find('[data-candidate] [data-gap]').text()
    expect(gap).toContain("MoneyLover's day")
    expect(gap).not.toContain("bank's")
    await button(w, 'Add to this row').trigger('click')
    await settle()
    expect(mlLine('Bread').ml.outcome).toMatchObject({
      kind: 'augment',
      transaction_id: typed.id,
      refs: [refOf('Bread'), refOf('Soap')],
    })
    expect(w.emitted('close')).toHaveLength(1)
  })

  it("MLOVER-05.3 Keep mine is the default on his own split, and Use MoneyLover's split is offered", async () => {
    await answered()
    const typed = await h.typed(-3000, '2026-11-07 18:00:00', h.ids.household, {
      amount__from: amount(3000),
      amount__to: amount(3000),
      categories: [
        { category_id: h.ids.household, amount__from: amount(1800), amount__to: amount(1800) },
        { category_id: h.ids.groceries, amount__from: amount(1200), amount__to: amount(1200) },
      ],
    })
    await h.drop(
      mlCsv(
        mlRow(10, 'Garden centre', '-18.00', 'Household', 'Main card', '07/11/2026'),
        mlRow(11, 'Garden centre', '-12.00', 'Garden', 'Main card', '07/11/2026'),
      ),
    )
    // Confirmed as one charge, the split lands on a row he split himself: it waits.
    await h.store.decide(refOf('Garden centre'), {
      kind: 'add',
      transaction_id: typed.id,
      use_bank_amount: false,
    })
    const line = mlLines().find((l) => l.ml.offers.some((o) => o.label === ML_WORDS.useSplit))!
    expect(line).toMatchObject({ group: 'waits', ticked: false })
    expect(line.ml.offers.map((o) => [o.label, o.chosen])).toEqual([
      [ML_WORDS.keepMine, true],
      [ML_WORDS.useSplit, false],
    ])
    const w = await panel(line)
    expect(button(w, ML_WORDS.keepMine).attributes('aria-pressed')).toBe('true')
    expect(button(w, ML_WORDS.useSplit).attributes('aria-pressed')).toBe('false')
    await button(w, ML_WORDS.useSplit).trigger('click')
    await settle()
    const again = mlLines().find((l) => l.ml.offers.some((o) => o.label === ML_WORDS.useSplit))!
    expect(again.ml.offers.find((o) => o.chosen)?.label).toBe(ML_WORDS.useSplit)
  })

  it('MLOVER-05.4 a row covering several is confirmed by him from the panel, not by itself', async () => {
    await answered()
    await h.typed(-400, '2026-11-04 18:00:00', h.ids.groceries)
    await h.typed(-600, '2026-11-04 19:00:00', h.ids.groceries)
    await h.drop(mlCsv(mlRow(1, 'Market', '-10.00', 'Groceries', 'Main card', '04/11/2026')))
    const line = mlLine('Market')
    expect(line).toMatchObject({ group: 'waits', ml: { outcome: null } })
    expect(line.ml.offers.map((o) => [o.label, o.chosen])).toEqual([[coversWords(2), false]])
    const w = await panel(line)
    await button(w, coversWords(2)).trigger('click')
    await settle()
    expect(mlLine('Market').ml.outcome).not.toBeNull()
    expect((await stagedChoice(refOf('Market')))?.ml?.covers).toHaveLength(2)
  })

  it("MLOVER-05.4 with the panel open on a cover, the offer shows once: in the panel, not also in the row's Compare", async () => {
    await answered()
    await h.typed(-400, '2026-11-04 18:00:00', h.ids.groceries)
    await h.typed(-600, '2026-11-04 19:00:00', h.ids.groceries)
    await h.drop(mlCsv(mlRow(1, 'Market', '-10.00', 'Groceries', 'Main card', '04/11/2026')))
    const Host = defineComponent({
      setup() {
        const store = useImportStore()
        return () => (store.review === null ? null : vh(ReviewList, { review: store.review }))
      },
    })
    await h.mount(Host)
    const row = document.querySelector<HTMLElement>(`[data-ref="${mlLine('Market').ref}"]`)!
    expect(row.querySelectorAll('[data-ml-offers]')).toHaveLength(1)
    ;[...row.querySelectorAll('button')].find((b) => b.textContent?.trim() === 'Decide')!.click()
    await settle()
    expect(row.querySelectorAll('[data-ml-offers]')).toHaveLength(1)
    expect(row.querySelector('[role="region"] [data-ml-offers]')).not.toBeNull()
  })

  it('MLOVER-03.4 a row no longer in MoneyLover offers delete or keep, no default', async () => {
    await answered()
    await h.drop(
      mlCsv(
        mlRow(1, 'Bus', '-2.40', 'Household', 'Wallet', '02/11/2026'),
        mlRow(2, 'Tram', '-3.00', 'Household', 'Wallet', '04/11/2026'),
        mlRow(3, 'Ferry', '-6.00', 'Household', 'Wallet', '06/11/2026'),
      ),
      'export-1.csv',
    )
    await h.store.importAllAsIs()
    h.store.dismissResult()
    const tram = (await held.transactions!.list()).find((t) => t.amount__from.value === 300)!
    const recorded = (await held.importLines!.ofSource('moneylover-csv')).find(
      (l) => l.transaction_id === tram.id,
    )!
    const newer = await h.drop(
      mlCsv(
        mlRow(1, 'Bus', '-2.40', 'Household', 'Wallet', '02/11/2026'),
        mlRow(3, 'Ferry', '-6.00', 'Household', 'Wallet', '06/11/2026'),
        mlRow(4, 'Flowers', '-8.00', 'Gifts', 'Wallet', '05/11/2026'),
      ),
      'export-2.csv',
    )
    const ref = missingRef(newer.id, recorded.id)
    const line = mlLines().find((l) => l.ref === ref)!
    // Nothing is chosen and nothing is ticked: it waits for him.
    expect(line).toMatchObject({ group: 'waits', ticked: false, preselected: null })
    const w = await panel(line)
    expect(offerButtons(w).map(text)).toEqual([ML_WORDS.deleteRow, ML_WORDS.keepIt])
    expect(offerButtons(w).map((b) => b.attributes('aria-pressed'))).toEqual(['false', 'false'])
    await button(w, ML_WORDS.keepIt).trigger('click')
    await settle()
    const after = mlLines().find((l) => l.ref === ref)!
    expect(after.ml.offers.find((o) => o.chosen)?.label).toBe(ML_WORDS.keepIt)
  })

  it('MLOVER-03.5 a changed Add row offers the update, no default', async () => {
    await answered()
    await h.drop(
      mlCsv(mlRow(1, 'Tram', '-3.00', 'Household', 'Wallet', '04/11/2026')),
      'export-1.csv',
    )
    await h.store.importAllAsIs()
    h.store.dismissResult()
    await h.drop(
      mlCsv(mlRow(1, 'Tram', '-3.50', 'Household', 'Wallet', '04/11/2026')),
      'export-2.csv',
    )
    const line = mlLine('Tram')
    expect(line).toMatchObject({ group: 'waits', ticked: false, preselected: null })
    const w = await panel(line)
    expect(offerButtons(w).map(text)).toEqual(['Changed in MoneyLover: 3.00 → 3.50'])
    expect(offerButtons(w)[0]!.attributes('aria-pressed')).toBe('false')
    await offerButtons(w)[0]!.trigger('click')
    await settle()
    expect(mlLine('Tram').ml.outcome).not.toBeNull()
    expect(mlLine('Tram').ml.offers[0]!.chosen).toBe(true)
  })

  it('MLOVER-07.2 an unmatched Augment row offers Add as a new row, Pick and Ignore, nothing chosen', async () => {
    await answered()
    await statementTo20Nov()
    // A row of his near the day, of another amount, is what Pick offers.
    await h.typed(-900, '2026-11-02 18:00:00', h.ids.household)
    await h.drop(mlCsv(mlRow(1, 'Ink', '-7.00', 'Household', 'Main card', '02/11/2026')))
    const line = mlLine('Ink')
    expect(line).toMatchObject({ group: 'waits', preselected: null, ticked: false })
    const w = await panel(line)
    // The review's order stands (a row of his near the day comes first); each is worded for a MoneyLover row.
    expect(w.findAll('[data-choices] button').map(text).sort()).toEqual(
      ['Add as a new row', 'Ignore', 'Pick one of my rows…'].sort(),
    )
    expect(w.text()).not.toContain('Two separate transactions')
    // None is the primary Button: nothing is chosen.
    for (const b of w.findAll('[data-choices] button'))
      expect(b.classes()).toContain('p-button-outlined')
    await button(w, 'Add as a new row').trigger('click')
    await settle()
    expect(mlLine('Ink').ml.outcome).toMatchObject({ kind: 'create' })
    expect(await stagedChoice(refOf('Ink'))).toEqual({
      decision: { kind: 'separate' },
      ticked: true,
    })
  })

  it('MLOVER-07.2 Pick one of my rows… opens the picker over his rows of the account', async () => {
    await answered()
    await statementTo20Nov()
    await h.typed(-900, '2026-11-02 18:00:00', h.ids.household)
    await h.drop(mlCsv(mlRow(1, 'Ink', '-7.00', 'Household', 'Main card', '02/11/2026')))
    const w = await panel(mlLine('Ink'))
    await button(w, 'Pick one of my rows…').trigger('click')
    await settle()
    expect(document.body.textContent).toContain('Use this row')
    w.unmount()
  })

  it('MLOVER-04.6 a waiting Add row with a near row of his draws no row of its own, and still has Decide, which opens the panel', async () => {
    await answered()
    await h.typed(-800, '2026-11-10 18:00:00', h.ids.groceries, {
      description__user: 'Lunch with Sam',
    })
    await h.drop(mlCsv(mlRow(1, 'Lunch', '-8.00', 'Groceries', 'Wallet', '12/11/2026')))
    await rules(accountRule('Main card', h.ids.revolut, 'add'))
    await h.drop(
      mlCsv(mlRow(2, 'Soup', '-8.00', 'Groceries', 'Main card', '12/11/2026')),
      'second.csv',
    )
    const Host = defineComponent({
      setup() {
        const store = useImportStore()
        return () => (store.review === null ? null : vh(ReviewList, { review: store.review }))
      },
    })
    await h.mount(Host)
    const soup = document.querySelector<HTMLElement>(`[data-ref="${mlLine('Soup').ref}"]`)!
    const decide = [...soup.querySelectorAll('button')].find(
      (b) => b.textContent?.trim() === 'Decide',
    )
    expect(decide).toBeDefined()
    decide!.click()
    await settle()
    expect(soup.querySelector('[role="region"] [data-ml-row]')?.textContent).toContain(
      "MoneyLover's row",
    )
  })

  it("MLOVER-09.1 with two categories asked, Go to the question focuses the picker of the line's own category", async () => {
    await rules(accountRule('Wallet', h.ids.cash, 'add'))
    await h.drop(
      mlCsv(
        mlRow(1, 'Bus', '-2.40', 'Transport', 'Wallet', '02/11/2026'),
        mlRow(2, 'Kite', '-4.00', 'Hobby', 'Wallet', '03/11/2026'),
      ),
    )
    const Host = defineComponent({
      setup() {
        const store = useImportStore()
        return () =>
          store.review === null
            ? null
            : vh('div', [
                vh(ImportPrompts, { prompts: store.prompts }),
                vh(ReviewList, { review: store.review }),
              ])
      },
    })
    await h.mount(Host)
    const pickers = [
      ...document.querySelectorAll<HTMLElement>('input[id^="import-prompt-ml_category"]'),
    ]
    expect(pickers).toHaveLength(2)
    expect(new Set(pickers.map((p) => p.id)).size).toBe(2)
    const kite = mlLine('Kite')
    expect(kite.ml.waits_on).toEqual([{ kind: 'ml_category', name: 'Hobby' }])
    const hobby = document.getElementById(
      `import-prompt-ml_category-${encodeURIComponent('Hobby')}`,
    )!
    const transport = document.getElementById(
      `import-prompt-ml_category-${encodeURIComponent('Transport')}`,
    )!
    expect(hobby.closest('[data-ml-category]')?.textContent).toContain('Hobby')
    // The row's own button, then the panel's.
    const row = document.querySelector<HTMLElement>(`[data-ref="${kite.ref}"]`)!
    const goRow = [...row.querySelectorAll('button')].find((b) =>
      b.getAttribute('aria-label')?.startsWith('Go to the question'),
    )!
    expect(goRow.getAttribute('aria-label')).toContain('"Hobby"')
    goRow.click()
    await settle()
    expect(document.activeElement).toBe(hobby)
    transport.focus()
    const decide = [...row.querySelectorAll('button')].find(
      (b) => b.textContent?.trim() === 'Decide',
    )!
    decide.click()
    await settle()
    // Open, the panel has the one button; the row's own is hidden.
    const goes = [...row.querySelectorAll('button')].filter((b) =>
      b.getAttribute('aria-label')?.startsWith('Go to the question'),
    )
    expect(goes).toHaveLength(1)
    goes[0]!.click()
    await settle()
    expect(document.activeElement).toBe(hobby)
  })

  it("MLOVER-06.1 Compare's offers on a ticked line go through the real store, and are hidden while the panel is open", async () => {
    await answered()
    await h.typed(-1240, '2026-11-03 18:00:00', h.ids.groceries, { description__user: 'Bread' })
    await h.drop(mlCsv(mlRow(1, 'Bakery', '-12.40', 'Groceries', 'Main card', '03/11/2026')))
    const Host = defineComponent({
      setup() {
        const store = useImportStore()
        return () => (store.review === null ? null : vh(ReviewList, { review: store.review }))
      },
    })
    await h.mount(Host)
    const unfold = [...document.querySelectorAll('button')].find((b) =>
      b.getAttribute('aria-label')?.startsWith('Unfold '),
    )
    unfold?.click()
    await settle()
    const row = document.querySelector<HTMLElement>(`[data-ref="${mlLine('Bakery').ref}"]`)!
    const offers = () => [...row.querySelectorAll('[data-ml-offers] button')]
    expect(offers().map((b) => b.textContent?.trim())).toEqual([
      ML_WORDS.useMoneyLovers,
      ML_WORDS.keepBoth,
    ])
    ;(offers()[1] as HTMLElement).click()
    await settle()
    expect(await stagedChoice(refOf('Bakery'))).toEqual({ ml: { note: 'both' }, ticked: true })
    expect(
      [...row.querySelectorAll('[data-ml-offers] button')].map((b) =>
        b.getAttribute('aria-pressed'),
      ),
    ).toEqual(['false', 'true'])
  })

  it('MLOVER-07.2 a MoneyLover line words its choices and gaps as MoneyLover\'s, and new_transfer as "A new transfer"', async () => {
    await answered()
    await statementTo20Nov()
    await h.typed(-900, '2026-11-02 18:00:00', h.ids.household)
    await h.drop(mlCsv(mlRow(1, 'Ink', '-7.00', 'Household', 'Main card', '02/11/2026')))
    const line = mlLine('Ink')
    // A line the review does not hold, so the panel draws it as given.
    const w = await panel({
      ...line,
      ref: 'synthetic:0',
      refs: ['synthetic:0'],
      choices: [...line.choices, { kind: 'new_transfer' }],
    })
    expect(labels(w)).toContain('A new transfer')
    expect(labels(w)).not.toContain('A new transfer, not my row')
  })

  it("MLOVER-07.2 Pick one of my rows… speaks of MoneyLover's day and line, not the bank's", async () => {
    await answered()
    await statementTo20Nov()
    await h.typed(-900, '2026-11-02 18:00:00', h.ids.household)
    await h.drop(mlCsv(mlRow(1, 'Ink', '-7.00', 'Household', 'Main card', '02/11/2026')))
    const w = await panel(mlLine('Ink'))
    await button(w, 'Pick one of my rows…').trigger('click')
    await settle()
    const gap = document.querySelector('[data-pick-row] [data-gap]')!.textContent!
    expect(gap).toContain("MoneyLover's day")
    expect(gap).not.toContain("bank's")
    w.unmount()
  })

  it("STAGE-01.12 with Hide amounts on, the panel's MoneyLover row hides its amount", async () => {
    await answered()
    await h.drop(mlCsv(mlRow(1, 'Tram', '-3.50', 'Household', 'Wallet', '04/11/2026')))
    const w = await panel(mlLine('Tram'))
    expect(w.find('[data-ml-row]').text()).toContain('3.50')
    await useLayoutStore().setHideAmounts(true)
    await settle()
    expect(w.find('[data-ml-row]').text()).toContain('"Tram"')
    expect(w.find('[data-ml-row]').text()).not.toContain('3.50')
  })

  it('MLOVER-03.5 the "Changed in MoneyLover" offer hides its amounts under Hide amounts, aria-label included', async () => {
    await answered()
    await h.drop(
      mlCsv(mlRow(1, 'Tram', '-3.00', 'Household', 'Wallet', '04/11/2026')),
      'export-1.csv',
    )
    await h.store.importAllAsIs()
    h.store.dismissResult()
    await h.drop(
      mlCsv(mlRow(1, 'Tram', '-3.50', 'Household', 'Wallet', '04/11/2026')),
      'export-2.csv',
    )
    const w = await panel(mlLine('Tram'))
    expect(offerButtons(w)[0]!.text()).toBe('Changed in MoneyLover: 3.00 → 3.50')
    useLayoutStore().hideAmounts = true
    await settle()
    const hidden = offerButtons(w)[0]!
    expect(hidden.text()).toBe('Changed in MoneyLover: ••• → •••')
    expect(hidden.attributes('aria-label')).not.toMatch(/\d/)
  })
})
