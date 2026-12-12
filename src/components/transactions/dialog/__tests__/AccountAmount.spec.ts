import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { defineComponent, h, nextTick, shallowRef } from 'vue'
import { mount, type VueWrapper } from '@vue/test-utils'
import { createPinia } from 'pinia'
import PrimeVue from 'primevue/config'
import Aura from '@primevue/themes/aura'
import { button, settle, stubBrowser } from '@/components/tags/__tests__/dom'
import { DERIVED_CLASS } from '@/components/derived'
import { localMoment } from '@/db/LocalMoment'
import { moneyAmount, type MoneyAmount } from '@/db/MoneyAmount'
import type { Transaction } from '@/db/types'
import { decimalSeparator, formatMoney } from '@/format/currency'
import { formatShortDate } from '@/format/date'
import { byId } from '@/tags/__tests__/fixtures'
import {
  draftFromInput,
  newDraft,
  resolveDraft,
  setPriceCurrency,
  typeAmount,
  type DraftContext,
  type TransactionDraft,
} from '@/transactions/draft'
import { ACCOUNTS, id, seedStores, txn } from '../../__tests__/fixtures'
import DialogFieldsPc from '../DialogFieldsPc.vue'
import DialogFieldsPhone from '../DialogFieldsPhone.vue'
import { formatRate } from '../rateLine'

// The second amount (UX7–8, §6.2) in both layouts, over a draft the host re-resolves on every
// change, as the dialog does: derived at the day's rate, empty without one, typed with its rate.
const OPENED = localMoment('2026-11-01T14:32:00.000+01:00', 'Europe/Berlin')
const TODAY = '2026-11-01'
const KASPI = id('Kaspi') // KZT
const REVOLUT = id('Revolut') // EUR

const kzt = (tiyn: number) => moneyAmount(tiyn, 2, 'KZT')
const gel = (tetri: number) => moneyAmount(tetri, 2, 'GEL')
const eur = (cents: number) => moneyAmount(cents, 2, 'EUR')
const amd = (luma: number) => moneyAmount(luma, 2, 'AMD')

type Rate = { rate: number; date: string }
/** A rate table with one pair: to = from × rate. */
const onePair =
  (from: string, to: string, rate: Rate): DraftContext['rate'] =>
  (_day, f, t) =>
    f === from && t === to ? rate : null

function context(over: Partial<DraftContext> = {}): DraftContext {
  return {
    accountsById: new Map(ACCOUNTS.map((a) => [a.id, a])),
    tagsById: byId(),
    details: new Map(),
    listAccountId: null,
    lastAccounts: { from: null, to: null },
    openedAt: OPENED,
    today: TODAY,
    baseCurrency: 'EUR',
    matchedPlace: null,
    journey: null,
    rate: () => null,
    ...over,
  }
}

/** A new expense from `account`, its price typed in another currency. */
function expense(price: MoneyAmount): TransactionDraft {
  const d = setPriceCurrency(newDraft('expense', OPENED), price.currency)
  return typeAmount(d, 'to', price)
}

describe('AccountAmount', () => {
  let wrapper: VueWrapper | null = null
  const draft = shallowRef<TransactionDraft | null>(null)

  beforeEach(() => {
    stubBrowser()
  })
  afterEach(() => {
    wrapper?.unmount()
    wrapper = null
    draft.value = null
    vi.unstubAllGlobals()
    document.body.innerHTML = ''
  })

  /** Mounts `layout` over `start`, applying its changes and resolving again, as the dialog does. */
  async function mountLayout(
    layout: object,
    start: TransactionDraft,
    ctx: DraftContext,
    stored: Transaction | null = null,
  ) {
    const pinia = createPinia()
    seedStores(pinia)
    draft.value = start
    const Host = defineComponent({
      setup: () => () =>
        h(layout, {
          draft: draft.value!,
          resolved: resolveDraft(draft.value!, ctx),
          stored,
          block: null,
          onChange: (edit: (d: TransactionDraft) => TransactionDraft) => {
            draft.value = edit(draft.value!)
          },
        }),
    })
    wrapper = mount(Host, {
      attachTo: document.body,
      global: { plugins: [pinia, [PrimeVue, { theme: { preset: Aura } }]] },
    })
    await settle()
  }
  const field = () =>
    document.getElementById('transaction-second-amount') as HTMLInputElement | null
  /** The dashed Button the phone shows for an amount not typed. */
  const dashed = () => document.querySelector<HTMLButtonElement>('button[data-amount-button]')
  /** The rate lines on show ("423.28 AMD per €", with the gap after it): exact, not a search of the page's text. */
  const rateLines = () =>
    [...document.querySelectorAll('span')]
      .filter((el) => el.children.length === 0 && / per /.test(el.textContent ?? ''))
      .map((el) => el.textContent)
  const text = () => (document.body.textContent ?? '').replace(/\s+/g, ' ')
  /** The derived value shown faint over the empty field; '' when there is none. */
  const derivedShown = () =>
    field()?.parentElement?.querySelector('[data-guide=derived]')?.textContent ?? ''
  /** What the field shows: its own text, or the derived value over it. */
  const shownValue = () => field()!.value || derivedShown()
  /** Whether the field shows a derived value: faint, over an empty input. */
  const isDerived = () =>
    field()!.value === '' &&
    derivedShown() !== '' &&
    field()!.parentElement!.querySelector('[data-guide=derived]')!.className.includes(DERIVED_CLASS)
  /** The faint format guide over the field, as it reads. */
  const guide = () =>
    field()?.parentElement?.querySelector('[data-amount-guide]')?.textContent ?? null
  /** The guide of an empty KZT field, in the separator `formatMoney` writes here. */
  const EMPTY_KZT = `000${decimalSeparator()}00₸`

  describe('a KZT card paying GEL at the rate of 1 Nov', () => {
    // 1 KZT = 0.005 GEL: 18.00 ₾ is 3,600.00 ₸.
    const atRate = context({
      lastAccounts: { from: KASPI, to: null },
      rate: onePair('KZT', 'GEL', { rate: 0.005, date: '2026-11-01' }),
    })
    const derived = kzt(360000)
    const source = `rate of ${formatShortDate('2026-11-01', TODAY)}`

    it('a derived amount is a dashed button that turns into a field', async () => {
      await mountLayout(DialogFieldsPhone, expense(gel(1800)), atRate)

      expect(field()).toBeNull()
      const shown = dashed()!
      expect(shown.textContent).toContain('≈')
      expect(shown.textContent).toContain(formatMoney(derived))
      expect(shown.textContent).toContain(`${source} · tap to type`)
      // Next to its account, before the merchant.
      const after = (a: Element, b: Element) =>
        Boolean(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING)
      expect(after(document.getElementById('transaction-account')!, shown)).toBe(true)
      expect(after(shown, document.getElementById('transaction-merchant')!)).toBe(true)

      shown.click()
      await settle()

      expect(dashed()).toBeNull()
      expect(document.activeElement).toBe(field())
      expect(shownValue()).toBe('3600.00')
      // Still derived: faint, its source named.
      expect(isDerived()).toBe(true)
      expect(field()!.closest('[title]')!.getAttribute('title')).toBe(source)

      // Typed over, it is the bank's charge: the price stays, the account amount is typed.
      field()!.value = '3650'
      field()!.dispatchEvent(new Event('input', { bubbles: true }))
      field()!.dispatchEvent(new Event('blur'))
      await settle()
      expect(draft.value!.amount).toEqual({ from: moneyAmount(3650, 0, 'KZT'), to: gel(1800) })
    })

    it('an opened field goes back to the dashed Button when left while derived', async () => {
      await mountLayout(DialogFieldsPhone, expense(gel(1800)), atRate)
      const leave = async () => {
        document.getElementById('transaction-merchant')!.focus()
        await settle()
      }
      const typeIn = async (value: string) => {
        field()!.value = value
        field()!.dispatchEvent(new Event('input', { bubbles: true }))
        await settle()
      }

      // Tapped and left untouched: still derived, so the Button again.
      dashed()!.click()
      await settle()
      await leave()
      expect(field()).toBeNull()
      expect(dashed()!.textContent).toContain(formatMoney(derived))

      // Typed, it stays a field; cleared, it is derived again.
      dashed()!.click()
      await settle()
      await typeIn('3650')
      await leave()
      expect(shownValue()).toBe('3650')
      field()!.focus()
      await typeIn('')
      await leave()
      expect(field()).toBeNull()
      expect(dashed()!.textContent).toContain(formatMoney(derived))

      // Text that does not parse stays, with its reason under it.
      dashed()!.click()
      await settle()
      await typeIn('12a')
      await leave()
      expect(shownValue()).toBe('12a')
      expect(document.getElementById('transaction-second-amount-error')?.textContent).toBe(
        'Not an amount',
      )
    })

    it('on the PC the derived amount is a faint field named by its rate', async () => {
      await mountLayout(DialogFieldsPc, expense(gel(1800)), atRate)

      expect(dashed()).toBeNull()
      expect(shownValue()).toBe('3600.00')
      expect(isDerived()).toBe(true)
      expect(field()!.closest('[title]')!.getAttribute('title')).toBe(source)
      expect(field()!.getAttribute('aria-label')).toBe('Amount in KZT')
      // Written in full like a placeholder, its symbol too.
      expect(field()!.parentElement!.querySelector('[data-guide=after]')!.textContent).toBe('₸')
    })

    it('on the PC a keystroke replaces the derived amount; erased, it is derived again', async () => {
      await mountLayout(DialogFieldsPc, expense(gel(1800)), atRate)
      expect(isDerived()).toBe(true)

      // "3" where 3,600.00 ₸ shows: the account amount is 3 KZT, not 36003.
      field()!.value = `${field()!.value}3`
      field()!.dispatchEvent(new Event('input', { bubbles: true }))
      field()!.dispatchEvent(new Event('blur'))
      await settle()
      expect(draft.value!.amount).toEqual({ from: moneyAmount(3, 0, 'KZT'), to: gel(1800) })
      expect(field()!.value).toBe('3')

      // Erased and left: the derived amount is back, over the empty field.
      field()!.value = ''
      field()!.dispatchEvent(new Event('input', { bubbles: true }))
      field()!.dispatchEvent(new Event('blur'))
      await settle()
      expect(draft.value!.amount.from).toBeNull()
      expect(isDerived()).toBe(true)
      expect(derivedShown()).toBe('3600.00')
    })
  })

  describe('with no rate', () => {
    const noRate = context({ lastAccounts: { from: KASPI, to: null } })

    it('with no rate the field is empty and asks for the amount', async () => {
      await mountLayout(DialogFieldsPhone, expense(gel(1800)), noRate)

      const shown = dashed()!
      expect(shown.textContent).toContain('Amount in KZT')
      expect(shown.textContent).toContain('no rate · type it')
      shown.click()
      await settle()
      expect(document.activeElement).toBe(field())
      expect(shownValue()).toBe('')
      // The field the Button turns into shows the faint guide, and is named by its currency.
      expect(guide()).toBe(EMPTY_KZT)
      expect(field()!.getAttribute('aria-label')).toBe('Amount in KZT')
    })

    it('on the PC: an empty field that says there is no rate', async () => {
      await mountLayout(DialogFieldsPc, expense(gel(1800)), noRate)

      expect(shownValue()).toBe('')
      expect(guide()).toBe(EMPTY_KZT)
      expect(field()!.getAttribute('aria-label')).toBe('Amount in KZT')
      expect(field()!.closest('[title]')!.getAttribute('title')).toBe('no rate · type it')
      expect(isDerived()).toBe(false)
    })

    it('a refusal at the second amount opens the dashed Button first', async () => {
      await mountLayout(DialogFieldsPhone, expense(gel(1800)), noRate)
      expect(field()).toBeNull()

      const fields = wrapper!.findComponent(DialogFieldsPhone).vm as unknown as {
        reveal(id: string): Promise<void>
      }
      await fields.reveal('transaction-second-amount')

      expect(field()).not.toBeNull()
      expect(dashed()).toBeNull()
    })
  })

  describe('both typed: a EUR card paying AMD, the bank’s charge typed', () => {
    const DAY = '2026-10-24'
    const atRate = context({
      lastAccounts: { from: REVOLUT, to: null },
      rate: onePair('EUR', 'AMD', { rate: 430.1, date: DAY }),
    })
    const price = amd(80000)
    const charge = eur(189)
    // What the day's rate makes of the price, and how far the bank's charge is from it.
    const dayAmount = eur(Math.round((800 / 430.1) * 100))
    const gap = Math.round((1.89 / (dayAmount.value / 100) - 1) * 1000) / 10
    const ownRate = `${formatRate(800 / 1.89)} AMD per €`
    const gapLine = `+${gap.toFixed(1)}% over the rate of ${formatShortDate(DAY, TODAY)}`
    const useTheRate = `Use the rate: ${formatMoney(dayAmount)}`
    const bothTyped = () => typeAmount(expense(price), 'from', charge)

    it('both typed show the rate, the gap and Use the rate', async () => {
      expect(gap).toBe(1.6)
      await mountLayout(DialogFieldsPc, bothTyped(), atRate)

      expect(shownValue()).toBe('1.89')
      expect(isDerived()).toBe(false)
      expect(text()).toContain(`${ownRate} · ${gapLine}`)
      const use = button(useTheRate)
      expect(use.querySelector('.pi-replay')).not.toBeNull()
      // Its name says what it sets, after the label it shows.
      expect(use.getAttribute('aria-label')).toBe(`${useTheRate} for the amount in EUR`)
      // "Use the rate" is the only way back by a Button: no reset beside the field.
      expect(() => button('Reset the account amount')).toThrow()
      // Under the account and its amount.
      const account = document.getElementById('transaction-account')!
      expect(account.compareDocumentPosition(use) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
      expect(field()!.compareDocumentPosition(use) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()

      use.click()
      await settle()

      expect(draft.value!.amount.from).toBeNull()
      expect(shownValue()).toBe('1.86')
      expect(isDerived()).toBe(true)
      expect(rateLines()).toEqual([])
      expect(() => button(useTheRate)).toThrow()
      // The focus stays in the field, not lost with the Button.
      expect(document.activeElement).toBe(field())
    })

    it('a charge typed as 0 can go back to the rate too', async () => {
      // 0 is a fine amount (§6.1), but there is no rate per 0: no own rate, still a reset.
      await mountLayout(DialogFieldsPc, typeAmount(expense(price), 'from', eur(0)), atRate)

      expect(shownValue()).toBe('0.00')
      expect(rateLines()).toEqual([])

      button(useTheRate).click()
      await settle()

      expect(draft.value!.amount.from).toBeNull()
      expect(shownValue()).toBe('1.86')
    })

    it('on the phone, Use the rate brings the dashed Button back', async () => {
      await mountLayout(DialogFieldsPhone, bothTyped(), atRate)

      // Typed: a field, with the rate under it.
      expect(dashed()).toBeNull()
      expect(shownValue()).toBe('1.89')
      expect(text()).toContain(`${ownRate} · ${gapLine}`)

      button(useTheRate).click()
      await settle()
      await nextTick()

      expect(field()).toBeNull()
      expect(dashed()!.textContent).toContain(formatMoney(dayAmount))
      expect(document.activeElement).toBe(dashed())
    })
  })

  it('edit shows only the own rate', async () => {
    // 2e: a saved transfer, 200.00 € to 104,000.00 ₸.
    const saved = txn({
      account_id__from: REVOLUT,
      account_id__to: KASPI,
      amount__from: eur(20000),
      amount__to: kzt(10400000),
      categories: [
        { category_id: id('Groceries'), amount__from: eur(20000), amount__to: kzt(10400000) },
      ],
    })
    const ctx = context({ rate: onePair('EUR', 'KZT', { rate: 500, date: TODAY }) })

    await mountLayout(DialogFieldsPc, draftFromInput(saved), ctx, saved)

    expect(shownValue()).toBe('104000.00')
    // The own rate alone: no gap after it, and no Use the rate.
    expect(rateLines()).toEqual([`${formatRate(520)} KZT per €`])
    expect([...document.querySelectorAll('button')].map((b) => b.textContent)).not.toContainEqual(
      expect.stringContaining('Use the rate'),
    )
  })
})
