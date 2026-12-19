import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { defineComponent, h, shallowRef } from 'vue'
import { mount, type VueWrapper } from '@vue/test-utils'
import { createPinia, setActivePinia, type Pinia } from 'pinia'
import PrimeVue from 'primevue/config'
import Aura from '@primevue/themes/aura'
import { button, input, pageText, settle, stubBrowser } from '@/components/tags/__tests__/dom'
import { DERIVED_CLASS } from '@/components/derived'
import type { Database } from '@/db/Database'
import { localMoment } from '@/db/LocalMoment'
import { moneyAmount, zeroMoney, type MoneyAmount } from '@/db/MoneyAmount'
import { AccountsRepository } from '@/db/repositories/AccountsRepository'
import { AccountGroupingsRepository } from '@/db/repositories/AccountGroupingsRepository'
import { AppliedRatesRepository } from '@/db/repositories/AppliedRatesRepository'
import { SettingsRepository } from '@/db/repositories/SettingsRepository'
import { TagDetailsRepository, noDetails } from '@/db/repositories/TagDetailsRepository'
import { TagsRepository } from '@/db/repositories/TagsRepository'
import { TransactionsRepository } from '@/db/repositories/TransactionsRepository'
import type { ShortId } from '@/db/shortId'
import type { TagDetailValues, Transaction } from '@/db/types'
import { asUuid } from '@/db/uuid'
import { decimalSeparator, formatMoney } from '@/format/currency'
import { primeIcon } from '@/icons/sets'
import { useLayoutStore } from '@/stores/layout'
import { newMigratedDb } from '@/sync/__tests__/helpers'
import { byId, tag as tagFixture } from '@/tags/__tests__/fixtures'
import {
  draftFromInput,
  newDraft,
  resolveDraft,
  setPriceCurrency,
  setTag,
  toPatch,
  typeAmount,
  type DraftContext,
  type TransactionDraft,
} from '@/transactions/draft'
import { NO_CATEGORY_KEY, addPart, startSplit } from '@/transactions/draftSplit'
import type { DialogTarget } from '@/views/useTransactionDialog'
import { ACCOUNTS, id, part, seedStores, txn } from '../../__tests__/fixtures'
import DialogFieldsPc from '../DialogFieldsPc.vue'
import DialogFieldsPhone from '../DialogFieldsPhone.vue'
import TransactionDialog from '../TransactionDialog.vue'
import { partInputId, partPickerId, type SaveBlock } from '../inputIds'
import { provideTypedHere } from '../typedHere'

// The split (2c; §6.5, UX13–15) in both layouts: the category turned into parts, each with its
// amount, the gap between the parts and the total with its one-tap fixes, and every split note in
// one box under the parts. The layouts are mounted over a draft the host resolves again on every
// change, as the dialog does; the refused Save is the dialog's, over a real database.
const OPENED = localMoment('2026-11-01T14:32:00.000+01:00', 'Europe/Berlin')
const TODAY = '2026-11-01'
const REVOLUT = id('Revolut') // EUR
const KASPI = id('Kaspi') // KZT
const fmt = formatMoney

const eur = (cents: number) => moneyAmount(cents, 2, 'EUR')
const gel = (tetri: number) => moneyAmount(tetri, 2, 'GEL')
const kzt = (tiyn: number) => moneyAmount(tiyn, 2, 'KZT')
const amd = (dram: number) => moneyAmount(dram, 0, 'AMD')

const amazon = tagFixture('Amazon', { kind: 'merchant' })
const clothing = tagFixture('Clothing')
const office = tagFixture('Office')
const groceries = tagFixture('Groceries')
const gifts = tagFixture('Gifts')
const TAGS = [amazon, clothing, office, groceries, gifts]

function context(over: Partial<DraftContext> = {}): DraftContext {
  return {
    accountsById: new Map(ACCOUNTS.map((a) => [a.id, a])),
    tagsById: byId(...TAGS),
    details: new Map<ShortId, TagDetailValues>([
      [amazon.id, { ...noDetails(), default_category_id: clothing.id }],
    ]),
    listAccountId: null,
    lastAccounts: { from: REVOLUT, to: null },
    openedAt: OPENED,
    today: TODAY,
    baseCurrency: 'EUR',
    matchedPlace: null,
    journey: null,
    rate: () => null,
    ...over,
  }
}

/** One pair's rate: to = from × rate. */
const onePair =
  (from: string, to: string, rate: number): DraftContext['rate'] =>
  (_day, f, t) =>
    f === from && t === to ? { rate, date: TODAY } : null

/** A new expense of `total` from the account used last (Revolut, unless the context differs). */
function expense(total: MoneyAmount): TransactionDraft {
  return typeAmount(setPriceCurrency(newDraft('expense', OPENED), total.currency), 'to', total)
}

/** `d` split over `categories`, no part typed. */
function splitOver(d: TransactionDraft, ctx: DraftContext, ...categories: ShortId[]) {
  let split = startSplit(d, resolveDraft(d, ctx))
  for (const category of categories) split = addPart(split, category)
  return split
}

/** The amount input of a part: its main side, or the second one. */
const partField = (key: string, second = false) => input(partInputId(key, second))
/** The derived value shown faint over a part's empty amount; '' when there is none. */
const derivedOf = (key: string, second = false) =>
  partField(key, second).parentElement!.querySelector('[data-guide=derived]')!
/** What a part's amount shows: its typed text, or the derived value over the empty input. */
const shownPart = (key: string, second = false) =>
  partField(key, second).value ||
  `${partField(key, second).parentElement!.querySelector('[data-guide=minus]')!.textContent}${derivedOf(key, second).textContent}`
/** Whether a part's amount shows a derived value: faint, over the empty input. */
const isDerivedPart = (key: string, second = false) =>
  partField(key, second).value === '' &&
  (derivedOf(key, second).textContent ?? '') !== '' &&
  derivedOf(key, second).className.includes(DERIVED_CLASS)
/** The icon before a part's name: its category's badge. */
const partIcon = (key: string) =>
  document.querySelector(`[data-part-icon="${key}"] .p-badge, [data-part-icon="${key}"] > *`)
/** The faint suffix the format guide adds to a part's amount. */
const guideAfter = (key: string, second = false) =>
  partField(key, second).parentElement!.querySelector('[data-guide=after]')!.textContent
/** The box of split notes under the parts. */
const box = () => document.querySelector<HTMLElement>('[data-split-notes]')
/** The box's notes, one per line. */
const noteLines = () =>
  [...(box()?.querySelectorAll('[data-split-note]') ?? [])].map((n) => n.textContent?.trim())
/** The totals row, as its text reads. */
const totals = () =>
  (document.querySelector('[data-split-total]')?.textContent ?? '').replace(/\s+/g, ' ')
/** The classes of the label of the Remove Button of `name`, PrimeVue's own left out. */
const removeLabel = (name: string) =>
  [...(button(`Remove ${name}`).querySelector('.p-button-label')?.classList ?? [])].filter(
    (c) => c !== 'p-button-label',
  )
/** The options the open picker lists. */
const options = () =>
  [...document.querySelectorAll<HTMLElement>('.p-autocomplete-overlay [role=option]')].map((o) =>
    o.textContent?.trim(),
  )

describe('SplitEditor', () => {
  let wrapper: VueWrapper | null = null
  const draft = shallowRef<TransactionDraft | null>(null)
  const layoutNow = shallowRef<object>(DialogFieldsPc)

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
    block: SaveBlock | null = null,
  ) {
    const pinia = createPinia()
    seedStores(pinia, TAGS)
    draft.value = start
    layoutNow.value = layout
    const Host = defineComponent({
      setup: () => {
        provideTypedHere()
        return () =>
          h(layoutNow.value, {
            draft: draft.value!,
            resolved: resolveDraft(draft.value!, ctx),
            stored,
            block,
            onChange: (edit: (d: TransactionDraft) => TransactionDraft) => {
              draft.value = edit(draft.value!)
            },
          })
      },
    })
    wrapper = mount(Host, {
      attachTo: document.body,
      global: { plugins: [pinia, [PrimeVue, { theme: { preset: Aura } }]] },
    })
    await settle()
  }

  /** Types `text` into the input `inputId` and leaves it: committed, as on Tab. */
  async function typeAndLeave(inputId: string, text: string) {
    const field = input(inputId)
    field.value = text
    field.dispatchEvent(new Event('input', { bubbles: true }))
    field.dispatchEvent(new Event('blur'))
    await settle()
  }
  const typePart = (key: string, text: string, second = false) =>
    typeAndLeave(partInputId(key, second), text)

  it('Split moves the category into the first part and opens Add a category', async () => {
    const ctx = context()
    await mountLayout(DialogFieldsPc, setTag(expense(eur(14000)), 'category', office.id), ctx)
    expect(button('Split').getAttribute('aria-label')).toBe('Split the category')

    button('Split').click()
    await settle()

    expect(draft.value!.split).toBe(true)
    expect(draft.value!.parts.map((p) => p.categoryId)).toEqual([office.id])
    // The part holds the whole amount, derived: what is left.
    expect(shownPart(office.id)).toBe('140.00')
    expect(isDerivedPart(office.id)).toBe(true)
    expect(partField(office.id).getAttribute('aria-label')).toBe('Office amount in EUR')
    // Derived, it reads like a placeholder, written in full with its symbol.
    expect(partField(office.id).value).toBe('')
    expect(guideAfter(office.id)).toBe('€')
    expect(button('Remove Office')).toBeTruthy()
    expect(() => button('Split')).toThrow()
    // Each part shows its category's icon, in the column before its name.
    expect(partIcon(office.id)).not.toBeNull()
    // Add a category stands where the category was, focused, listing what the split lacks.
    expect(document.activeElement).toBe(input('transaction-category'))
    expect(input('transaction-category').placeholder).toBe('Add a category')
    expect(input('transaction-category').getAttribute('aria-expanded')).toBe('true')
    expect(options()).toContain('Clothing')
    expect(options()).not.toContain('Office')
  })

  it('Split moves a derived category into the first part too', async () => {
    const ctx = context()
    await mountLayout(DialogFieldsPhone, setTag(expense(eur(14000)), 'merchant', amazon.id), ctx)
    // Amazon's default, faint.
    expect(input('transaction-category').value).toBe('Clothing')
    expect(input('transaction-category').closest(`.${DERIVED_CLASS}`)).not.toBeNull()

    button('Split').click()
    await settle()

    expect(draft.value!.parts.map((p) => p.categoryId)).toEqual([clothing.id])
    expect(button('Remove Clothing')).toBeTruthy()
    expect(shownPart(clothing.id)).toBe('140.00')
    expect(document.activeElement).toBe(input('transaction-category'))
    expect(input('transaction-category').placeholder).toBe('Add a category')
    // The split holds the category now, not the merchant's default.
    expect(pageText()).not.toContain("Amazon's default")
  })

  it.each([
    ['the PC', DialogFieldsPc],
    ['the phone', DialogFieldsPhone],
  ])(
    'TXN-06.18 a part that has a category changes it in its own picker, amounts and place kept (%s)',
    async (_, layout) => {
      const ctx = context()
      await mountLayout(layout, splitOver(expense(eur(14000)), ctx, clothing.id, office.id), ctx)
      await settle()
      const pickerOf = (key: string) => input(partPickerId(key))
      // Every part has a picker, its category shown in it.
      expect(pickerOf(clothing.id).value).toBe('Clothing')
      expect(pickerOf(office.id).value).toBe('Office')

      const field = pickerOf(clothing.id)
      field.focus()
      field.value = 'gro'
      field.dispatchEvent(new Event('input', { bubbles: true }))
      await settle()
      // The other part's category is not offered; Clothing's own is not a second copy.
      expect(options()).not.toContain('Office')
      field.dispatchEvent(
        new KeyboardEvent('keydown', {
          key: 'Enter',
          code: 'Enter',
          bubbles: true,
          cancelable: true,
        }),
      )
      await settle()

      expect(draft.value!.parts.map((p) => p.categoryId)).toEqual([groceries.id, office.id])
      expect(pickerOf(groceries.id).value).toBe('Groceries')
      expect(button('Remove Groceries')).toBeTruthy()
    },
  )

  it("TXN-06.18 a pick that changes nothing (a category another part holds) leaves the focus where it is", async () => {
    const ctx = context()
    await mountLayout(DialogFieldsPc, splitOver(expense(eur(14000)), ctx, clothing.id, office.id), ctx)
    await settle()
    input(partPickerId(clothing.id)).focus()
    // The picker never offers Office; its event is sent as a stale list could.
    const pickers = wrapper!.findAllComponents({ name: 'TagPicker' })
    const first = pickers.find((c) => c.props('inputId') === partPickerId(clothing.id))!
    first.vm.$emit('update:modelValue', office.id)
    await settle()
    expect(draft.value!.parts.map((p) => p.categoryId)).toEqual([clothing.id, office.id])
    expect(document.activeElement).toBe(input(partPickerId(clothing.id)))
  })

  it.each([
    ['the PC', DialogFieldsPc],
    ['the phone', DialogFieldsPhone],
  ])("TXN-06.19 tabbing onto a part's picker opens no list, and its name tells which part it is (%s)", async (_, layout) => {
    const ctx = context()
    await mountLayout(
      DialogFieldsPc,
      splitOver(expense(eur(14000)), ctx, clothing.id, office.id),
      ctx,
    )
    await settle()
    const field = input(partPickerId(clothing.id))
    field.focus()
    await settle()
    expect(field.getAttribute('aria-expanded')).not.toBe('true')
    expect(options()).toEqual([])
    expect(field.getAttribute('aria-label')).toBe('Pick a category for part 1')
    expect(input(partPickerId(office.id)).getAttribute('aria-label')).toBe(
      'Pick a category for part 2',
    )
    // Typing still lists the categories.
    field.value = 'g'
    field.dispatchEvent(new Event('input', { bubbles: true }))
    await settle()
    expect(options()).toContain('Groceries')
    })

  it.each([
    ['the PC', DialogFieldsPc],
    ['the phone', DialogFieldsPhone],
  ])('TXN-06.20 a refused Save marks the picker of the part with no category (%s)', async (_, layout) => {
    const ctx = context()
    const d = splitOver(expense(eur(14000)), ctx, clothing.id, office.id)
    const bare: TransactionDraft = {
      ...d,
      parts: d.parts.map((p) =>
        p.categoryId === office.id ? { ...p, key: NO_CATEGORY_KEY, categoryId: null } : p,
      ),
    }
    const picker = partPickerId(NO_CATEGORY_KEY)
    await mountLayout(layout, bare, ctx, null, {
      inputId: picker,
      reason: 'Pick a category to save',
      own: false,
    })
    expect(input(picker).getAttribute('aria-invalid')).toBe('true')
    expect(input(partPickerId(clothing.id)).getAttribute('aria-invalid')).not.toBe('true')
  })

  it('a category picked or created in Add a category becomes a part', async () => {
    const ctx = context()
    await mountLayout(DialogFieldsPc, splitOver(expense(eur(14000)), ctx, clothing.id), ctx)
    /** Types `text` into Add a category and presses Enter on the first option. */
    async function addCategory(text: string) {
      const add = input('transaction-category')
      add.focus()
      add.value = text
      add.dispatchEvent(new Event('input', { bubbles: true }))
      await settle()
      add.dispatchEvent(
        new KeyboardEvent('keydown', {
          key: 'Enter',
          code: 'Enter',
          bubbles: true,
          cancelable: true,
        }),
      )
      await settle()
    }

    await addCategory('off')

    expect(draft.value!.parts.map((p) => p.categoryId)).toEqual([clothing.id, office.id])
    expect(pageText()).toContain('Split into 2 categories')
    expect(input('transaction-category').value).toBe('')

    await addCategory('Books')

    // Made on Save, with the transaction.
    const [made] = draft.value!.newTags
    expect(made).toMatchObject({ kind: 'category', name: 'Books' })
    expect(draft.value!.parts.map((p) => p.categoryId)).toEqual([clothing.id, office.id, made!.id])
    expect(button('Remove Books')).toBeTruthy()
    expect(pageText()).toContain('Split into 3 categories')
    // Created, the name does not stay in the field either.
    expect(input('transaction-category').value).toBe('')
  })

  it.each([
    ['the PC', DialogFieldsPc],
    ['the phone', DialogFieldsPhone],
  ])(
    'Add a category clears after a pick from its list, keeping the focus (%s)',
    async (_, layout) => {
      const ctx = context()
      await mountLayout(layout, splitOver(expense(eur(14000)), ctx, clothing.id), ctx)
      // Focused with nothing typed, it lists the categories; one is picked with a tap.
      const add = input('transaction-category')
      add.focus()
      await settle()
      expect(add.getAttribute('aria-expanded')).toBe('true')
      const option = [
        ...document.querySelectorAll<HTMLElement>('.p-autocomplete-overlay [role=option]'),
      ].find((o) => o.textContent?.trim() === 'Office')!
      option.click()
      await settle()

      expect(draft.value!.parts.map((p) => p.categoryId)).toEqual([clothing.id, office.id])
      expect(button('Remove Office')).toBeTruthy()
      // Back to its placeholder, focused for the next one, its list shut.
      expect(input('transaction-category').value).toBe('')
      expect(input('transaction-category').placeholder).toBe('Add a category')
      expect(document.activeElement).toBe(input('transaction-category'))
      expect(input('transaction-category').getAttribute('aria-expanded')).not.toBe('true')
    },
  )

  it.each([
    ['the PC', DialogFieldsPc],
    ['the phone', DialogFieldsPhone],
  ])(
    'typed parts short of the total show the gap and the fixes, and a fix closes it (%s)',
    async (_, layout) => {
      // Amazon, 140.00 € = Clothing 60.00 € + Office, typed short (2c).
      const ctx = context()
      await mountLayout(layout, splitOver(expense(eur(14000)), ctx, clothing.id, office.id), ctx)
      expect(pageText()).toContain('Split into 2 categories')
      expect(totals()).toContain(fmt(eur(14000)))

      await typePart(clothing.id, '60.00')
      // Office takes what is left until it is typed.
      expect(shownPart(office.id)).toBe('80.00')
      expect(box()).toBeNull()
      await typePart(office.id, '78.00')

      // Shown at once: Save was never pressed.
      expect(noteLines()).toEqual([`Parts are ${fmt(eur(200))} short of ${fmt(eur(14000))}`])
      expect(button(`Add ${fmt(eur(200))} to Office`)).toBeTruthy()
      expect(button('Add to Clothing')).toBeTruthy()
      // Nothing is marked before a press, and Undo last edit goes with the rates note only.
      expect(partField(office.id).getAttribute('aria-invalid')).not.toBe('true')
      expect(() => button('Undo last edit')).toThrow()
      // A polite status, not an alert: it follows every edit.
      const status = box()!.querySelector('[role]')!
      expect([status.getAttribute('role'), status.getAttribute('aria-live')]).toEqual([
        'status',
        'polite',
      ])
      // Beside one amount Remove is labelled from md up.
      expect(removeLabel('Office')).toEqual(['hidden', 'md:inline'])

      button(`Add ${fmt(eur(200))} to Office`).click()
      await settle()

      expect(box()).toBeNull()
      expect(shownPart(office.id)).toBe('80.00')
      expect(draft.value!.parts.map((p) => p.amount.to)).toEqual([eur(6000), eur(8000)])
    },
  )

  it('on the PC the focus goes from a fix to the amount it changed; the phone leaves it', async () => {
    const ctx = context()
    const start = splitOver(expense(eur(14000)), ctx, clothing.id, office.id)
    await mountLayout(DialogFieldsPc, start, ctx)
    await typePart(clothing.id, '60.00')
    await typePart(office.id, '78.00')

    const fix = button(`Add ${fmt(eur(200))} to Office`)
    fix.focus()
    fix.click()
    await settle()

    // The box went with the Button; Enter saves from the amount.
    expect(box()).toBeNull()
    expect(document.activeElement).toBe(partField(office.id))

    wrapper!.unmount()
    document.body.innerHTML = ''
    await mountLayout(DialogFieldsPhone, start, ctx)
    await typePart(clothing.id, '60.00')
    await typePart(office.id, '78.00')
    button('Add to Clothing').focus()
    button('Add to Clothing').click()
    await settle()

    // The Button went with the box, and the focus with it: no amount takes it (no keyboard).
    expect(box()).toBeNull()
    expect(document.activeElement).toBe(document.body)
  })

  it('a derived part reads like a placeholder: a keystroke replaces it', async () => {
    const ctx = context()
    await mountLayout(
      DialogFieldsPc,
      splitOver(expense(eur(14000)), ctx, clothing.id, office.id),
      ctx,
    )
    expect(partField(clothing.id).value).toBe('')
    expect(shownPart(clothing.id)).toBe('70.00')

    // "3" where 70.00 shows: the part is 3, not 30 or 70.003, and Office takes the rest.
    await typePart(clothing.id, `${partField(clothing.id).value}3`)

    expect(partField(clothing.id).value).toBe('3')
    expect(isDerivedPart(clothing.id)).toBe(false)
    expect(shownPart(office.id)).toBe('137.00')
  })

  it('Backspace over a derived part makes its shown digits the text, less the last', async () => {
    const ctx = context()
    await mountLayout(
      DialogFieldsPc,
      splitOver(expense(eur(10000)), ctx, clothing.id, office.id, gifts.id),
      ctx,
    )
    // A third of 100.00 €, shown at the currency's decimals.
    expect(shownPart(clothing.id)).toBe('33.33')

    const backspace = new KeyboardEvent('keydown', {
      key: 'Backspace',
      bubbles: true,
      cancelable: true,
    })
    partField(clothing.id).dispatchEvent(backspace)
    await settle()
    expect(partField(clothing.id).value).toBe('33.3')
    expect(guideAfter(clothing.id)).toBe('0€')

    partField(clothing.id).dispatchEvent(new Event('blur'))
    await settle()
    expect(draft.value!.parts[0]!.amount.to).toEqual(moneyAmount(333, 1, 'EUR'))
    expect(isDerivedPart(clothing.id)).toBe(false)
  })

  it('clearing a typed part in a new draft brings its derived share back', async () => {
    const ctx = context()
    await mountLayout(
      DialogFieldsPc,
      splitOver(expense(eur(14000)), ctx, clothing.id, office.id),
      ctx,
    )
    await typePart(clothing.id, '60')
    expect(shownPart(office.id)).toBe('80.00')

    await typePart(clothing.id, '')

    expect(isDerivedPart(clothing.id)).toBe(true)
    expect(shownPart(clothing.id)).toBe('70.00')
    expect(shownPart(office.id)).toBe('70.00')
  })

  it('the other part takes the gap with its fix', async () => {
    const ctx = context()
    await mountLayout(
      DialogFieldsPc,
      splitOver(expense(eur(14000)), ctx, clothing.id, office.id),
      ctx,
    )
    await typePart(clothing.id, '60.00')
    await typePart(office.id, '78.00')

    button('Add to Clothing').click()
    await settle()

    expect(box()).toBeNull()
    expect(shownPart(clothing.id)).toBe('62.00')
    expect(shownPart(office.id)).toBe('78.00')
  })

  it.each([
    ['the PC', DialogFieldsPc],
    ['the phone', DialogFieldsPhone],
  ])('two currencies show both amounts per part (%s)', async (_, layout) => {
    // A KZT card paying 18.00 GEL; 1 KZT = 0.005 GEL, so 3,600.00 ₸.
    const ctx = context({
      lastAccounts: { from: KASPI, to: null },
      rate: onePair('KZT', 'GEL', 0.005),
    })
    await mountLayout(layout, splitOver(expense(gel(1800)), ctx, groceries.id, gifts.id), ctx)

    // What is left, shared on both sides, faint.
    for (const key of [groceries.id, gifts.id]) {
      expect(shownPart(key)).toBe('9.00')
      expect(shownPart(key, true)).toBe('1800.00')
      expect(isDerivedPart(key)).toBe(true)
      expect(isDerivedPart(key, true)).toBe(true)
    }
    expect(partField(groceries.id).getAttribute('aria-label')).toBe('Groceries amount in GEL')
    expect(partField(groceries.id, true).getAttribute('aria-label')).toBe('Groceries amount in KZT')
    // The totals row: the transaction's own amounts.
    expect(totals()).toContain(fmt(gel(1800)))
    expect(totals()).toContain(fmt(kzt(360000)))

    // Gifts typed at 12.00 GEL: its KZT follows at the transaction's rate; Groceries takes the rest.
    await typePart(gifts.id, '12.00')
    expect(isDerivedPart(gifts.id)).toBe(false)
    // Typed, the faint guide adds the symbol after the decimals typed.
    expect(guideAfter(gifts.id)).toBe('₾')
    expect(shownPart(gifts.id, true)).toBe('2400.00')
    expect(shownPart(groceries.id)).toBe('6.00')
    expect(shownPart(groceries.id, true)).toBe('1200.00')
    // Typed over a derived value, no reset: erasing it is the way back (a stray tap must not
    // undo a typed amount).
    expect(() => button('Reset the Gifts amount in GEL')).toThrow()
    expect(
      document.querySelector('button[aria-label^="Reset the"][aria-label*=" amount"]'),
    ).toBeNull()
    // Beside two amounts Remove is an icon only, on the PC too: there is no room for its label.
    expect(removeLabel('Groceries')).toEqual(['hidden'])
  })

  it('removing down to one part returns to the category field', async () => {
    const ctx = context()
    await mountLayout(
      DialogFieldsPhone,
      splitOver(expense(eur(14000)), ctx, clothing.id, office.id, gifts.id),
      ctx,
    )

    button('Remove Office').click()
    await settle()

    // Still split; the focus goes on to the next part's Remove.
    expect(pageText()).toContain('Split into 2 categories')
    expect(document.activeElement).toBe(button('Remove Gifts'))

    button('Remove Gifts').click()
    await settle()

    expect(draft.value!.split).toBe(false)
    expect(input('transaction-category').value).toBe('Clothing')
    expect(input('transaction-category').placeholder).toBe('Category')
    expect(document.getElementById(partInputId(clothing.id))).toBeNull()
    // The focus stays in the form, on the Split Button where the parts were.
    expect(document.activeElement).toBe(button('Split'))
  })

  it('removing the only part leaves an empty split, the focus at Add a category', async () => {
    const ctx = context()
    await mountLayout(
      DialogFieldsPc,
      splitOver(setTag(expense(eur(14000)), 'category', office.id), ctx),
      ctx,
    )

    button('Remove Office').click()
    await settle()

    expect(draft.value!.split).toBe(true)
    expect(draft.value!.parts).toEqual([])
    expect(pageText()).toContain('Split into categories')
    expect(document.activeElement).toBe(input('transaction-category'))
    expect(input('transaction-category').placeholder).toBe('Add a category')
  })

  it('a part typed with more decimals than its currency keeps them, and the gap matches', async () => {
    const ctx = context()
    await mountLayout(
      DialogFieldsPc,
      splitOver(expense(eur(14000)), ctx, clothing.id, office.id),
      ctx,
    )

    await typePart(clothing.id, '60.005')
    await typePart(office.id, '78')

    // As typed, not rounded: the gap is what the fields show it to be.
    expect(shownPart(clothing.id)).toBe('60.005')
    const gap = moneyAmount(1995, 3, 'EUR')
    expect(noteLines()).toEqual([`Parts are ${fmt(gap)} short of ${fmt(eur(14000))}`])

    button(`Add ${fmt(gap)} to Office`).click()
    await settle()

    expect(box()).toBeNull()
    expect(shownPart(office.id)).toBe('79.995')
    expect(draft.value!.parts.map((p) => p.amount.to)).toEqual([
      moneyAmount(60005, 3, 'EUR'),
      moneyAmount(79995, 3, 'EUR'),
    ])
  })

  it('an edited row shows a part saved at six decimals rounded, and keeps a value typed over it', async () => {
    // Saved split three ways and edited down to two: 100.00 € = 33.333334 € + 66.666666 €.
    const micro = (value: number) => moneyAmount(value, 6, 'EUR')
    const stored = txn({
      id: asUuid('thirds'),
      account_id__from: REVOLUT,
      amount__from: eur(10000),
      amount__to: eur(10000),
      categories: [
        { category_id: clothing.id, amount__from: micro(33333334), amount__to: micro(33333334) },
        { category_id: office.id, amount__from: micro(66666666), amount__to: micro(66666666) },
      ],
    })
    const ctx = context()
    await mountLayout(DialogFieldsPc, draftFromInput(stored), ctx, stored)
    // Shown at the currency's decimals: the rounding is display-only.
    expect(shownPart(clothing.id)).toBe('33.33')
    expect(shownPart(office.id)).toBe('66.67')
    expect(box()).toBeNull()

    // What it shows, typed, is not what it holds: it is kept, as typed.
    await typePart(clothing.id, '33,33')
    expect(draft.value!.parts[0]!.amount.to).toEqual(eur(3333))
    expect(shownPart(clothing.id)).toBe('33,33')
    expect(noteLines()).toEqual([`Parts are ${fmt(micro(3334))} short of ${fmt(eur(10000))}`])

    await typePart(clothing.id, '33.34')
    expect(draft.value!.parts[0]!.amount.to).toEqual(eur(3334))
    expect(shownPart(clothing.id)).toBe('33.34')
    // The part not typed in this dialog stays rounded.
    expect(shownPart(office.id)).toBe('66.67')
  })

  it('TXN-06.15 an edit keeps a part typed here unrounded across a layout swap', async () => {
    const micro = (value: number) => moneyAmount(value, 6, 'EUR')
    const stored = txn({
      id: asUuid('thirds-swap'),
      account_id__from: REVOLUT,
      amount__from: eur(10000),
      amount__to: eur(10000),
      categories: [
        { category_id: clothing.id, amount__from: micro(33333334), amount__to: micro(33333334) },
        { category_id: office.id, amount__from: micro(66666666), amount__to: micro(66666666) },
      ],
    })
    const ctx = context()
    await mountLayout(DialogFieldsPc, draftFromInput(stored), ctx, stored)
    await typePart(clothing.id, '33.333')
    expect(shownPart(clothing.id)).toBe('33.333')

    // A phone turning across md: the other layout mounts the editor again.
    layoutNow.value = DialogFieldsPhone
    await settle()
    expect(shownPart(clothing.id)).toBe('33.333')
    // The part not typed in this dialog stays rounded.
    expect(shownPart(office.id)).toBe('66.67')

    layoutNow.value = DialogFieldsPc
    await settle()
    expect(shownPart(clothing.id)).toBe('33.333')
  })

  it('erasing a part in an edit shows it empty, the guide over it, and saves it as 0', async () => {
    const stored = txn({
      id: asUuid('amazon'),
      account_id__from: REVOLUT,
      amount__from: eur(14000),
      amount__to: eur(14000),
      categories: [part('Clothing', 6000), part('Office', 8000)],
    })
    const ctx = context()
    await mountLayout(DialogFieldsPc, draftFromInput(stored), ctx, stored)

    await typePart(clothing.id, '')
    // Nothing derives in an edit: the part is empty, with the guide, not a share.
    expect(partField(clothing.id).value).toBe('')
    expect(isDerivedPart(clothing.id)).toBe(false)
    expect(guideAfter(clothing.id)).toBe(`000${decimalSeparator()}00€`)

    // The total retyped to what is left: it saves the empty part as 0.
    await typeAndLeave('transaction-amount', '80.00')
    const r = resolveDraft(draft.value!, ctx)
    expect(r.blocked).toBeNull()
    const { patch } = toPatch(draft.value!, r, stored)
    expect(patch.categories?.map((p) => p.amount__to)).toEqual([eur(0), eur(8000)])
  })

  it('an edited split offers the fixes once its total changes', async () => {
    // A saved Amazon order: 140.00 € = Clothing 60.00 € + Office 80.00 €.
    const stored = txn({
      id: asUuid('amazon'),
      account_id__from: REVOLUT,
      amount__from: eur(14000),
      amount__to: eur(14000),
      categories: [part('Clothing', 6000), part('Office', 8000)],
    })
    const ctx = context()
    await mountLayout(DialogFieldsPc, draftFromInput(stored), ctx, stored)
    // As saved: typed, nothing faint, nothing to say.
    expect(shownPart(clothing.id)).toBe('60.00')
    expect(shownPart(office.id)).toBe('80.00')
    expect(isDerivedPart(clothing.id)).toBe(false)
    expect(() => button('Reset the Clothing amount')).toThrow()
    expect(box()).toBeNull()

    await typeAndLeave('transaction-amount', '145.00')

    // The parts stay as they were; the gap shows, with the first part leading its fixes.
    expect(shownPart(clothing.id)).toBe('60.00')
    expect(shownPart(office.id)).toBe('80.00')
    expect(noteLines()).toEqual([`Parts are ${fmt(eur(500))} short of ${fmt(eur(14500))}`])
    button(`Add ${fmt(eur(500))} to Clothing`).click()
    await settle()

    expect(box()).toBeNull()
    expect(shownPart(clothing.id)).toBe('65.00')
  })

  it('parts that no longer share one rate say so, and Undo last edit takes the edit back', async () => {
    // The worked example of decisions §2.4: 800 AMD from the EUR account, charged 2.21 €.
    const ctx = context({ rate: onePair('EUR', 'AMD', 398) })
    let d = typeAmount(expense(amd(800)), 'from', eur(221))
    d = splitOver(d, ctx, groceries.id, gifts.id)
    await mountLayout(DialogFieldsPc, d, ctx)
    await typePart(gifts.id, '600')
    expect(shownPart(gifts.id, true)).toBe('1.66')
    expect(shownPart(groceries.id, true)).toBe('0.55')
    expect(box()).toBeNull()

    await typePart(groceries.id, '0.60', true)

    // Groceries' 200 AMD cannot follow: Gifts takes the rest of the euros.
    expect(shownPart(gifts.id, true)).toBe('1.61')
    expect(noteLines()).toEqual(['Parts no longer share one rate'])

    button('Undo last edit').click()
    await settle()

    expect(box()).toBeNull()
    expect(shownPart(groceries.id, true)).toBe('0.55')
    expect(isDerivedPart(groceries.id, true)).toBe(true)
    expect(shownPart(gifts.id, true)).toBe('1.66')
    // The focus, gone with the box, is on the amount the Undo put back.
    expect(document.activeElement).toBe(partField(groceries.id, true))
  })

  it('a part below zero says so in the same box', async () => {
    const ctx = context()
    await mountLayout(
      DialogFieldsPc,
      splitOver(expense(eur(10000)), ctx, clothing.id, office.id),
      ctx,
    )

    await typePart(clothing.id, '120.00')

    // Written as an amount: U+2212 first, then the digits and the symbol.
    expect(shownPart(office.id)).toBe('−20.00')
    expect(guideAfter(office.id)).toBe('€')
    expect(noteLines()).toEqual(['Office is below zero'])
  })
})

// --- in the dialog ---------------------------------------------------------------------------

let transactionsRepo: TransactionsRepository
let accountsRepo: AccountsRepository
let groupingsRepo: AccountGroupingsRepository
let tagsRepo: TagsRepository
let detailsRepo: TagDetailsRepository
let settingsRepo: SettingsRepository
let appliedRepo: AppliedRatesRepository
const rateService = { ensure: vi.fn(() => new Promise<number>(() => {})) }
vi.mock('@/db/init', () => ({
  getTransactionsRepository: () => transactionsRepo,
  getAccountsRepository: () => accountsRepo,
  getAccountGroupingsRepository: () => groupingsRepo,
  getTagsRepository: () => tagsRepo,
  getTagDetailsRepository: () => detailsRepo,
  getSettingsRepository: () => settingsRepo,
  getAppliedRatesRepository: () => appliedRepo,
  getRateService: () => rateService,
}))

const PHONE_QUERY = '(max-width: 767.98px)'

describe('SplitEditor in the dialog', () => {
  let db: Database
  let pinia: Pinia
  let wrapper: VueWrapper | null = null
  const target = shallowRef<DialogTarget | null>(null)
  let clothingId: ShortId
  let officeId: ShortId

  /** A phone-wide window when `phone`: only the phone query matches. */
  function stubWidth(phone: boolean) {
    vi.stubGlobal(
      'matchMedia',
      (query: string) =>
        ({
          matches: phone && query === PHONE_QUERY,
          media: query,
          addEventListener: () => {},
          removeEventListener: () => {},
        }) as unknown as MediaQueryList,
    )
  }

  beforeEach(async () => {
    pinia = createPinia()
    setActivePinia(pinia)
    stubBrowser()
    db = await newMigratedDb()
    transactionsRepo = new TransactionsRepository(db)
    accountsRepo = new AccountsRepository(db)
    groupingsRepo = new AccountGroupingsRepository(db)
    tagsRepo = new TagsRepository(db)
    detailsRepo = new TagDetailsRepository(db)
    settingsRepo = new SettingsRepository(db)
    appliedRepo = new AppliedRatesRepository(db)

    const revolut = await accountsRepo.create({
      name: 'Revolut',
      balance: zeroMoney('EUR'),
      tags: [],
      colour: '#000000',
      icon: primeIcon('wallet'),
      grouping_id: null,
    })
    clothingId = (await tagsRepo.create({ kind: 'category', name: 'Clothing' })).id
    officeId = (await tagsRepo.create({ kind: 'category', name: 'Office' })).id
    useLayoutStore().lastAccounts = { from: revolut.id, to: null }
    target.value = null
  })

  afterEach(async () => {
    wrapper?.unmount()
    wrapper = null
    document.body.innerHTML = ''
    vi.unstubAllGlobals()
    await db.close()
  })

  function mountDialog() {
    const Host = defineComponent({
      setup: () => () =>
        h(TransactionDialog, {
          target: target.value,
          listAccountId: null,
        }),
    })
    wrapper = mount(Host, {
      attachTo: document.body,
      global: { plugins: [pinia, [PrimeVue, { theme: { preset: Aura } }]] },
    })
  }
  async function openNew() {
    mountDialog()
    target.value = { mode: 'new', kind: 'expense' }
    await vi.waitFor(() => expect(input('transaction-amount')).not.toBeNull())
    await settle()
  }
  /** Moves the focus as Tab would: the field left behind gets its blur. */
  async function focus(inputId: string) {
    input(inputId).focus()
    await settle()
  }
  /** Types into a field, as keystrokes do: an input event, no blur. */
  async function typeInto(inputId: string, text: string) {
    const field = input(inputId)
    field.value = text
    field.dispatchEvent(new Event('input', { bubbles: true }))
    await settle()
  }
  async function press(key: string) {
    ;(document.activeElement ?? document.body).dispatchEvent(
      new KeyboardEvent('keydown', { key, code: key, bubbles: true, cancelable: true }),
    )
    await settle()
  }
  const reasonLine = () => document.getElementById('transaction-save-reason')
  const reasonUnder = (inputId: string) =>
    document.getElementById(`${inputId}-error`)?.textContent?.trim() ?? null
  const activeId = () => document.activeElement?.id

  it.each([
    ['the PC', false],
    ['the phone', true],
  ])('Save with an empty split asks for a category at Add a category (%s)', async (_, phone) => {
    stubWidth(phone)
    await openNew()
    await focus('transaction-amount')
    await typeInto('transaction-amount', '12.50')
    // No category yet: Split starts with no parts.
    button('Split').click()
    await settle()
    await focus('transaction-amount')

    button('Save').click()
    await settle()

    expect(await transactionsRepo.list()).toEqual([])
    expect(reasonLine()?.textContent?.trim()).toBe('Pick a category to save')
    expect(activeId()).toBe('transaction-category')
    expect(input('transaction-category').placeholder).toBe('Add a category')
    expect(input('transaction-category').getAttribute('aria-invalid')).toBe('true')
    expect(reasonUnder('transaction-category')).toBe('Pick a category to save')
    expect(input('transaction-category').getAttribute('aria-describedby')).toBe(
      'transaction-category-error',
    )
  })

  it.each([
    ['the PC', false],
    ['the phone', true],
  ])(
    'Save with a gap names it above Save and goes to the part edited last (%s)',
    async (_, phone) => {
      stubWidth(phone)
      await openNew()
      await focus('transaction-amount')
      await typeInto('transaction-amount', '140.00')
      await focus('transaction-category')
      await typeInto('transaction-category', 'clo')
      await press('Enter')
      expect(input('transaction-category').value).toBe('Clothing')

      button('Split').click()
      await settle()
      expect(activeId()).toBe('transaction-category')
      await typeInto('transaction-category', 'off')
      await press('Enter')
      expect(pageText()).toContain('Split into 2 categories')
      await focus(partInputId(clothingId))
      await typeInto(partInputId(clothingId), '60.00')
      await focus(partInputId(officeId))
      await typeInto(partInputId(officeId), '78.00')
      await focus('transaction-amount')
      // The gap shows before any press of Save; the reason line waits for one.
      const gap = `Parts are ${fmt(eur(200))} short of ${fmt(eur(14000))}`
      expect(noteLines()).toEqual([gap])
      expect(reasonLine()).toBeNull()

      button('Save').click()
      await settle()

      expect(await transactionsRepo.list()).toEqual([])
      expect(reasonLine()?.textContent?.trim()).toBe(`Parts must add up to ${fmt(eur(14000))}`)
      // At the amount of the part edited last, marked, described by the gap's line.
      expect(activeId()).toBe(partInputId(officeId))
      const office = input(partInputId(officeId))
      expect(office.getAttribute('aria-invalid')).toBe('true')
      const describedBy = office.getAttribute('aria-describedby')!.split(' ')
      expect(describedBy.map((at) => document.getElementById(at)?.textContent?.trim())).toContain(
        gap,
      )
      expect(input(partInputId(clothingId)).getAttribute('aria-invalid')).not.toBe('true')
      // Its text selected: what is typed next replaces it ("80", not "7880").
      expect([office.selectionStart, office.selectionEnd]).toEqual([0, office.value.length])

      // A second Enter, there, changes no amount and writes nothing.
      await press('Enter')
      expect(activeId()).toBe(partInputId(officeId))
      expect(office.value).toBe('78.00')
      expect(await transactionsRepo.list()).toEqual([])

      // The fix closes the gap, and Save writes the parts.
      button(`Add ${fmt(eur(200))} to Office`).click()
      await settle()
      expect(reasonLine()).toBeNull()
      button('Save').click()
      await settle()

      expect(await transactionsRepo.list()).toHaveLength(1)
      const [row] = await transactionsRepo.list()
      expect(row!.categories).toEqual([
        { category_id: clothingId, amount__from: eur(6000), amount__to: eur(6000) },
        { category_id: officeId, amount__from: eur(8000), amount__to: eur(8000) },
      ])
    },
  )
})
