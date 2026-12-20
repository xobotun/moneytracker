import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { defineComponent, h as vh } from 'vue'
import type { VueWrapper } from '@vue/test-utils'
import { csv, row } from '@/import/__tests__/csvFixtures'
import { held } from '@/components/budgets/__tests__/dbInitMock'
import { useImportStore } from '@/stores/importReview'
import { button, choose, optionsOf, pageText, settle } from '@/components/tags/__tests__/dom'
import PartQuestions from '../PartQuestions.vue'
import {
  cardPayment,
  CURRENT_PART,
  RAINY_PART,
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

/** The question as the page gives it: the store's files, followed as they change. */
const Host = defineComponent({
  emits: ['done', 'cancel'],
  setup(_, { emit }) {
    const store = useImportStore()
    return () =>
      vh(PartQuestions, {
        files: store.files,
        onDone: () => emit('done'),
        onCancel: () => emit('cancel'),
      })
  },
})
const mountQuestions = () => h.mount(Host)

const pocketLine = (pocket: string) =>
  row({
    Type: 'Transfer',
    Product: 'Deposit',
    Description: `To EUR ${pocket}`,
    'Started Date': '2026-11-06 09:00:00',
    'Completed Date': '2026-11-06 09:00:00',
    Amount: '-200.00',
  })
const kiosk = (product = 'Current') =>
  cardPayment('Kiosk', '2026-11-04 12:00:00', '-5.00', { Product: product })

const selects = () => [...document.querySelectorAll<HTMLElement>('[id^=part-account-]')]
const buttonLabel = (w: VueWrapper, label: string) =>
  w.findAll('button').find((b) => b.text() === label || b.attributes('aria-label') === label)!

describe('PartQuestions', () => {
  it('asks for each part with its line count', async () => {
    await h.drop(
      csv(
        cardPayment('Lidl', '2026-11-03 18:41:07', '-12.34'),
        kiosk(),
        pocketLine('Rainy day'),
        cardPayment('Naming none', '2026-11-07 12:00:00', '-1.00', { Product: 'Deposit' }),
      ),
    )
    await mountQuestions()
    const text = pageText()
    expect(text).toContain(
      'This file does not say which of your accounts it belongs to. For each part of it, pick the account in the app; the answers are remembered for the next import.',
    )
    expect(text).toContain('In the file')
    expect(text).toContain('Account in the app')
    expect(text).toContain('Why')
    expect(text).toContain('Current · EUR')
    expect(text).toContain('2 lines')
    expect(text).toContain('Deposit · "Rainy day"')
    expect(text).toContain('Deposit · lines naming no pocket')
    expect(text).toContain('Decided line by line in the review')
    const none = h.store.files[0]!.parts.find((p) => p.pocket === null && p.product === 'Deposit')!
    expect(none).toMatchObject({ answer: { line_by_line: true }, answer_source: null })
    expect(text).toContain('Ignored lines are remembered and not offered again.')
  })

  it('STAGE-07.12 speaks of several files in the plural', async () => {
    await h.drop(csv(kiosk()), 'a.csv')
    await h.drop(csv(cardPayment('Lidl', '2026-11-03 18:41:07', '-12.34')), 'b.csv')
    expect(h.store.files).toHaveLength(2)
    await mountQuestions()
    const text = pageText()
    expect(text).toContain(
      'These files do not say which of your accounts they belong to. For each part of a file, pick the account in the app; the answers are remembered for the next import.',
    )
    expect(text).not.toContain('This file does not say')
  })

  it('lists the ranked accounts first with their reasons, the top one derived', async () => {
    await h.drop(csv(pocketLine('Rainy day'), kiosk('Deposit')))
    const file = h.store.files[0]!
    const part = file.parts.find((p) => p.pocket === 'Rainy day')!
    expect(part.ranked[0]).toMatchObject({ account_id: h.ids.rainy })
    expect(part.ranked[0]!.reasons.length).toBeGreaterThan(0)
    await mountQuestions()
    const shown = selects()[0]!.closest('.p-select') as HTMLElement
    expect(shown.textContent).toContain('Rainy day')
    // The pre-picked top account is a guess: faint, with its source as the title.
    expect(shown.querySelector('.opacity-80')).not.toBeNull()
    expect(shown.parentElement!.getAttribute('title')).toContain(part.ranked[0]!.reasons[0]!)
    expect(pageText()).toContain(part.ranked[0]!.reasons.join(', '))
    // The Why column says it; the picker's own text does not repeat the sentence.
    expect(shown.textContent).not.toContain('Suggested because')
    shown.click()
    await settle()
    const options = [...document.querySelectorAll('.p-select-overlay [role=option]')].map((o) =>
      o.textContent!.trim(),
    )
    // The ranked group's header row is empty (and hidden), then the ranked account with its
    // reasons, then the others: no "Most likely" heading.
    expect(options).not.toContain('Most likely')
    expect(options[0]).toBe('')
    expect(options[1]).toContain('Rainy day')
    expect(options[1]).toContain(part.ranked[0]!.reasons[0]!)
    expect(options.indexOf('Other accounts')).toBeGreaterThan(1)
  })

  it('"New account" creates the pocket\'s account and answers the part', async () => {
    const file = await h.drop(csv(pocketLine('Savings pot')))
    const w = await mountQuestions()
    await buttonLabel(w, 'New account for Deposit · "Savings pot"').trigger('click')
    await settle()
    expect((document.getElementById('account-name') as HTMLInputElement).value).toBe('Savings pot')
    button('Add account').click()
    await settle()
    const made = h.store.files[0]!.parts.find((p) => p.pocket === 'Savings pot')!
    expect(made.answer).toMatchObject({ account_id: expect.any(String) })
    const id = (made.answer as { account_id: string }).account_id
    expect(file.id).toBe(h.store.files[0]!.id)
    const accounts = (await import('@/stores/accounts')).useAccountsStore()
    expect(accounts.byId.get(id as never)?.name).toBe('Savings pot')
  })

  it('"Ignore these lines" answers ignore', async () => {
    await h.drop(csv(kiosk(), pocketLine('Rainy day')))
    const w = await mountQuestions()
    await buttonLabel(w, 'Ignore the lines of Current · EUR').trigger('click')
    await settle()
    const part = h.store.files[0]!.parts.find((p) => p.key === CURRENT_PART)!
    expect(part.answer).toEqual({ ignore: true })
    expect(pageText()).toContain('Ignored')
    // Under Change the ignored part offers no guess: the picker is empty.
    await buttonLabel(w, 'Change the account of Current · EUR').trigger('click')
    await settle()
    const shown = selects()[0]!.closest('.p-select') as HTMLElement
    expect(shown.textContent).toContain('Pick an account')
    expect(shown.querySelector('.opacity-80')).toBeNull()
  })

  it('a kept answer reads as kept and derived; a part answered with an archived account names it', async () => {
    await h.drop(csv(kiosk(), pocketLine('Rainy day')))
    await h.store.answerPart(h.store.files[0]!.id, CURRENT_PART, { account_id: h.ids.revolut })
    const accounts = (await import('@/stores/accounts')).useAccountsStore()
    await accounts.archive(h.ids.holiday)
    const file = h.store.files[0]!
    const files = [
      {
        ...file,
        parts: file.parts.map((p) =>
          p.key === RAINY_PART
            ? { ...p, answer: { account_id: h.ids.holiday }, answer_source: 'kept' as const }
            : { ...p, answer: null, answer_source: null },
        ),
      },
    ]
    const w = await h.mount(PartQuestions, { props: { files } })
    const answer = w.find('[data-answer]')
    expect(answer.text()).toContain('Holiday')
    expect(answer.find('.opacity-80').exists()).toBe(true)
    expect(answer.find('span').attributes('title')).toBe(
      'Kept from when some of its lines were imported.',
    )
    expect(pageText()).toContain('the answer this part had when some of its lines were imported')
    expect(pageText()).not.toMatch(/from its lines/)
  })

  it('STAGE-07.6 names the file in the sentence that says why an account was taken', async () => {
    await h.drop(csv(kiosk(), pocketLine('Rainy day')), 'march-statement.csv')
    const file = h.store.files[0]!
    const files = [
      {
        ...file,
        parts: file.parts.map((p) =>
          p.key === RAINY_PART
            ? { ...p, answer: { account_id: h.ids.holiday }, answer_source: 'identifier' as const }
            : { ...p, answer: { account_id: h.ids.revolut }, answer_source: 'balance' as const },
        ),
      },
    ]
    const w = await h.mount(PartQuestions, { props: { files } })
    const text = pageText()
    expect(text).toContain('Revolut EUR (CSV) names this account')
    expect(text).toContain('the first balance in Revolut EUR (CSV) continues')
    expect(text).not.toMatch(/the file (names|continues)|the file's first/)
    const titles = w.findAll('[data-answer] span[title]').map((e) => e.attributes('title'))
    expect(titles).toContain('Taken because Revolut EUR (CSV) names this account.')
    // The heading names the file by its short name, the full one on hover.
    const heading = w.find('h3 span')
    expect(heading.text()).toBe('Revolut EUR (CSV)')
    expect(heading.attributes('title')).toBe('march-statement.csv')
  })

  it('"Review" refuses while a part has no account, naming it', async () => {
    await h.drop(csv(kiosk()))
    const w = await mountQuestions()
    expect(h.store.files[0]!.parts[0]!.ranked.every((r) => r.score === 0)).toBe(true)
    await buttonLabel(w, 'Review 1 line').trigger('click')
    await settle()
    expect(w.find('[data-refusal]').text()).toBe('Current · EUR still needs an account')
    expect(w.emitted('done')).toBeUndefined()
    expect(h.store.phase).toBe('accounts')
  })

  it('STMT-03.22 a CSV alone whose opening balance continues two accounts pre-picks no part and says why once; Review refuses until each is picked', async () => {
    for (const [part, account] of [
      ['revolut|Current|EUR|', h.ids.revolut],
      ['revolut|Deposit|EUR|Rainy day', h.ids.rainy],
    ] as const)
      await h.store.saveRule({
        source: null,
        account_id: null,
        pattern: { type: 'part', part },
        outcome: { account_id: account },
      })
    for (const account of [h.ids.revolut, h.ids.joint])
      await h.holds(account, '1000.00', '2026-10-31 12:00:00')
    await h.drop(
      csv(
        cardPayment('Lidl', '2026-11-03 18:41:07', '-12.34', { Balance: '987.66' }),
        pocketLine('Rainy day'),
      ),
    )
    expect(h.store.files[0]!.parts.map((p) => [p.answer, p.cannot_tell])).toEqual([
      [null, true],
      [null, true],
    ])
    const w = await mountQuestions()
    // No picker holds an account: the Current's, nor the pocket's that its rule would suggest.
    for (const select of selects()) {
      const shown = select.closest('.p-select') as HTMLElement
      for (const name of ['Revolut EUR', 'Joint EUR', 'Rainy day'])
        expect(shown.textContent).not.toContain(name)
    }
    const why =
      'This file does not say whose it is, and its opening balance cannot tell which account it is: pick each account yourself.'
    expect(pageText().split(why)).toHaveLength(2)
    await buttonLabel(w, 'Review 2 lines').trigger('click')
    await settle()
    expect(w.find('[data-refusal]').text()).toContain('still needs an account')
    // Both continuing accounts are offered first, each with its reasons.
    const options = await optionsOf(selects()[0]!.id)
    const joint = options.find((o) => o.textContent!.trim().startsWith('Joint EUR'))!
    expect(joint.textContent).toContain("The file's opening balance continues its balance")
    joint.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }))
    await settle()
    // The Current's pick says whose the file is: answered at once, and the pocket alone is open.
    expect(h.store.files[0]!.parts[0]!.answer).toEqual({ account_id: h.ids.joint })
    expect(pageText().split(why)).toHaveLength(1)
    expect(selects()).toHaveLength(1)
    await choose(selects()[0]!.id, 'Holiday')
    await buttonLabel(w, 'Review 2 lines').trigger('click')
    await settle()
    expect(h.store.files[0]!.parts.map((p) => p.answer)).toEqual([
      { account_id: h.ids.joint },
      { account_id: h.ids.holiday },
    ])
  })

  it("STMT-03.22 a CSV alone whose balance cannot tell is settled by one pick: its Current is answered at once, and its pockets follow that account's rules", async () => {
    await h.store.saveRule({
      source: null,
      account_id: null,
      pattern: { type: 'part', part: 'revolut|Deposit|EUR|Rainy day', via: h.ids.revolut },
      outcome: { account_id: h.ids.rainy },
    })
    // Emptied at the end of last month: a 0.00 opening cannot tell whose the file is.
    await h.holds(h.ids.revolut, '0.00', '2026-10-31 12:00:00')
    await h.drop(
      csv(
        cardPayment('Lidl', '2026-11-03 18:41:07', '-12.34', { Balance: '-12.34' }),
        pocketLine('Rainy day'),
      ),
    )
    expect(h.store.files[0]!.parts.map((p) => p.cannot_tell)).toEqual([true, true])
    const w = await mountQuestions()
    const revolut = (await optionsOf(selects()[0]!.id)).find((o) =>
      o.textContent!.trim().startsWith('Revolut EUR'),
    )!
    revolut.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }))
    await settle()
    const parts = h.store.files[0]!.parts
    expect(parts.find((p) => p.key === CURRENT_PART)).toMatchObject({
      answer: { account_id: h.ids.revolut },
      answer_source: 'asked',
    })
    expect(parts.find((p) => p.key === RAINY_PART)).toMatchObject({
      answer: { account_id: h.ids.rainy },
      answer_source: 'rule',
    })
    expect(pageText()).not.toContain('its opening balance cannot tell which account it is')
    await buttonLabel(w, 'Review 2 lines').trigger('click')
    await settle()
    expect(w.emitted('done')).toHaveLength(1)
  })

  it('STMT-03.22 a pocket picked before the Current of a CSV alone that cannot tell keeps its pick when the Current settles the file', async () => {
    // Revolut EUR's statement keeps "Rainy day" → Rainy day; this month the user puts it in Holiday.
    await h.store.saveRule({
      source: null,
      account_id: null,
      pattern: { type: 'part', part: 'revolut|Deposit|EUR|Rainy day', via: h.ids.revolut },
      outcome: { account_id: h.ids.rainy },
    })
    await h.holds(h.ids.revolut, '0.00', '2026-10-31 12:00:00')
    await h.drop(
      csv(
        cardPayment('Lidl', '2026-11-03 18:41:07', '-12.34', { Balance: '-12.34' }),
        pocketLine('Rainy day'),
      ),
    )
    await mountQuestions()
    const keys = h.store.files[0]!.parts.map((p) => p.key)
    await choose(selects()[keys.indexOf(RAINY_PART)]!.id, 'Holiday')
    expect(h.store.files[0]!.parts.find((p) => p.key === RAINY_PART)!.answer).toBeNull()
    const revolut = (await optionsOf(selects()[keys.indexOf(CURRENT_PART)]!.id)).find((o) =>
      o.textContent!.trim().startsWith('Revolut EUR'),
    )!
    revolut.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }))
    await settle()
    // His pick wins over the rule of the account the Current settled.
    expect(h.store.files[0]!.parts.find((p) => p.key === RAINY_PART)).toMatchObject({
      answer: { account_id: h.ids.holiday },
      answer_source: 'asked',
    })
  })

  it('"Review" answers the picked parts, the derived guess too, and says done', async () => {
    await h.drop(csv(kiosk(), pocketLine('Rainy day')))
    const w = await mountQuestions()
    await choose(selects()[0]!.id, 'Revolut EUR')
    await buttonLabel(w, 'Review 2 lines').trigger('click')
    await settle()
    expect(w.emitted('done')).toHaveLength(1)
    const parts = h.store.files[0]!.parts
    expect(parts.find((p) => p.key === CURRENT_PART)!.answer).toEqual({
      account_id: h.ids.revolut,
    })
    expect(parts.find((p) => p.key === RAINY_PART)!.answer).toEqual({ account_id: h.ids.rainy })
    expect(h.store.phase).toBe('review')
  })

  it('STMT-03.14 "Review" answers every part of every file in one step: the review is built once', async () => {
    await h.drop(csv(kiosk(), pocketLine('Rainy day')), 'one.csv')
    await h.drop(csv(cardPayment('Lidl', '2026-11-03 18:41:07', '-12.34')), 'two.csv')
    const w = await mountQuestions()
    const pickers = selects()
    expect(pickers).toHaveLength(3)
    await choose(pickers[0]!.id, 'Revolut EUR')
    await choose(pickers[2]!.id, 'Joint EUR')
    // Each build of the review reads the staged lines once.
    const reads = vi.spyOn(held.staging!, 'lines')
    await buttonLabel(w, 'Review 3 lines').trigger('click')
    await settle()
    expect(w.emitted('done')).toHaveLength(1)
    expect(reads).toHaveBeenCalledTimes(1)
    const [one, two] = h.store.files
    expect(one!.parts.find((p) => p.key === CURRENT_PART)!.answer).toEqual({
      account_id: h.ids.revolut,
    })
    expect(one!.parts.find((p) => p.key === RAINY_PART)!.answer).toEqual({
      account_id: h.ids.rainy,
    })
    expect(two!.parts.find((p) => p.key === CURRENT_PART)!.answer).toEqual({
      account_id: h.ids.joint,
    })
    expect(h.store.phase).toBe('review')
  })

  it('Cancel removes the files still unanswered', async () => {
    await h.drop(csv(pocketLine('Savings pot')), 'one.csv')
    const answered = await h.drop(
      csv(cardPayment('Lidl', '2026-11-03 18:41:07', '-12.34')),
      'two.csv',
    )
    await h.store.answerPart(answered.id, CURRENT_PART, { account_id: h.ids.revolut })
    const w = await mountQuestions()
    await buttonLabel(w, 'Cancel').trigger('click')
    await settle()
    // Asks first: the kept copy may be the only one.
    expect(pageText()).toContain('Remove Revolut EUR (CSV), 6 Nov 2026 from this device?')
    expect(w.emitted('cancel')).toBeUndefined()
    expect(h.store.files).toHaveLength(2)
    button('Remove').click()
    await settle()
    expect(w.emitted('cancel')).toHaveLength(1)
    expect(h.store.files.map((f) => f.name)).toEqual(['two.csv'])
  })

  it('a part the evidence answered shows its source and can be changed', async () => {
    // The CSV alone opens at 461.78, which Revolut EUR holds: its Current is the rule's account,
    // so the pocket's rule may answer it (STMT-03.22).
    await h.holds(h.ids.revolut, '461.78', '2026-10-31 12:00:00')
    await h.store.saveRule({
      source: null,
      account_id: null,
      pattern: { type: 'part', part: 'revolut|Current|EUR|' },
      outcome: { account_id: h.ids.revolut },
    })
    const file = await h.drop(csv(kiosk(), pocketLine('Rainy day')))
    // The pocket is answered by a rule kept from a CSV alone of Revolut EUR.
    await h.store.saveRule({
      source: 'revolut-csv',
      account_id: null,
      pattern: { type: 'part', part: RAINY_PART, via: h.ids.revolut },
      outcome: { account_id: h.ids.rainy },
    })
    expect(h.store.files[0]!.parts.find((p) => p.key === RAINY_PART)).toMatchObject({
      answer: { account_id: h.ids.rainy },
      answer_source: 'rule',
    })
    const w = await mountQuestions()
    const answer = w.findAll('[data-answer]').find((a) => a.text().includes('Rainy day'))!
    expect(answer.text()).toContain('Rainy day')
    expect(answer.find('.opacity-80').exists()).toBe(true)
    expect(answer.find('span').attributes('title')).toContain('your rule')
    expect(pageText()).toContain('your rule')
    const change = buttonLabel(w, 'Change the account of Deposit · "Rainy day"')
    expect(change.classes().join(' ')).toContain('p-button-outlined')
    await change.trigger('click')
    await settle()
    await choose(selects()[selects().length - 1]!.id, 'Holiday')
    const part = h.store.files[0]!.parts.find((p) => p.key === RAINY_PART)!
    expect(part.answer).toEqual({ account_id: h.ids.holiday })
    expect(part.answer_source).toBe('asked')
    expect(file.id).toBe(h.store.files[0]!.id)
  })
})

describe('PartQuestions beside a MoneyLover export', () => {
  it('MLOVER-02.1 a MoneyLover export dropped beside a Revolut CSV gets no empty heading', async () => {
    await h.drop(
      'ID,Note,Amount,Category,Account,Currency,Date,Event,Exclude Report\n' +
        '1,Bus,-1.00,Transport,Wallet,EUR,04/11/2026,,false\n',
      'moneylover.csv',
    )
    await h.drop(csv(kiosk()))
    await mountQuestions()
    const headings = [...document.querySelectorAll('[data-file] h3')].map((e) => e.textContent)
    expect(headings).toHaveLength(1)
    expect(headings.join()).not.toContain('moneylover.csv')
  })
})
