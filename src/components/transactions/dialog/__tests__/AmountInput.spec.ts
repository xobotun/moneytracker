import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { defineComponent, h, ref } from 'vue'
import { mount, type VueWrapper } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import PrimeVue from 'primevue/config'
import Aura from '@primevue/themes/aura'
import { settle, stubBrowser } from '@/components/tags/__tests__/dom'
import { DERIVED_CLASS } from '@/components/derived'
import { decimalSeparator, formatMoney } from '@/format/currency'
import { moneyAmount, type MoneyAmount } from '@/db/MoneyAmount'
import { useLayoutStore } from '@/stores/layout'
import AmountInput from '../AmountInput.vue'

const eur = (cents: number) => moneyAmount(cents, 2, 'EUR')

describe('AmountInput', () => {
  let wrapper: VueWrapper | null = null
  const value = ref<MoneyAmount | null>(null)
  const source = ref<string | null>(null)
  const events = { updates: [] as (MoneyAmount | null)[], errors: [] as (string | null)[] }

  beforeEach(() => {
    setActivePinia(createPinia())
    stubBrowser()
    value.value = null
    source.value = null
    events.updates = []
    events.errors = []
  })
  afterEach(() => {
    vi.unstubAllGlobals()
    wrapper?.unmount()
    wrapper = null
    document.body.innerHTML = ''
  })

  async function mountInput(start: MoneyAmount | null, more: Record<string, unknown> = {}) {
    value.value = start
    const Host = defineComponent({
      setup: () => () =>
        h(AmountInput, {
          inputId: 'a',
          currency: 'EUR',
          sign: '−',
          source: source.value,
          modelValue: value.value,
          'onUpdate:modelValue': (next: MoneyAmount | null) => {
            events.updates.push(next)
            value.value = next
          },
          onError: (reason: string | null) => events.errors.push(reason),
          ...more,
        }),
    })
    wrapper = mount(Host, {
      attachTo: document.body,
      global: { plugins: [[PrimeVue, { theme: { preset: Aura } }]] },
    })
    await settle()
  }
  const field = () => document.getElementById('a') as HTMLInputElement
  async function typeText(text: string) {
    field().value = text
    field().dispatchEvent(new Event('input', { bubbles: true }))
    await settle()
  }

  it('commits on blur and on Enter, not on every keystroke', async () => {
    await mountInput(null)
    await typeText('12,5')
    expect(events.updates).toEqual([])
    field().dispatchEvent(new Event('blur'))
    await settle()
    expect(events.updates).toEqual([moneyAmount(125, 1, 'EUR')])
    // The text stays as typed: "12,5" is the amount committed.
    expect(field().value).toBe('12,5')

    await typeText('7')
    field().dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', bubbles: true }),
    )
    await settle()
    expect(events.updates).toEqual([moneyAmount(125, 1, 'EUR'), moneyAmount(7, 0, 'EUR')])
  })

  it('holds null on text that does not parse, says why, and keeps the text', async () => {
    await mountInput(eur(1250))
    expect(field().value).toBe('12.50')
    await typeText('12a')
    field().dispatchEvent(new Event('blur'))
    await settle()
    expect(events.updates).toEqual([null])
    expect(events.errors).toEqual(['Not an amount'])
    expect(document.getElementById('a-error')?.textContent?.trim()).toBe('Not an amount')
    expect(field().getAttribute('aria-invalid')).toBe('true')

    // A value arriving meanwhile (a rate filling a derived amount) leaves the text alone.
    value.value = eur(999)
    await settle()
    expect(field().value).toBe('12a')

    await typeText('')
    field().dispatchEvent(new Event('blur'))
    await settle()
    expect(events.errors).toEqual(['Not an amount', null])
    expect(document.getElementById('a-error')).toBeNull()
  })

  /** The derived value shown over the empty input, and the span showing it. */
  const derivedSpan = () =>
    field().parentElement!.querySelector<HTMLElement>('[data-amount-guide] [data-guide=derived]')
  const derivedShown = () => derivedSpan()?.textContent ?? ''

  it('shows a derived value faint, with its source, and follows it', async () => {
    source.value = 'rate of 1 Nov'
    await mountInput(eur(421))
    // It reads like a placeholder: the input holds nothing, the value shows faint over it.
    expect(field().value).toBe('')
    expect(derivedShown()).toBe('4.21')
    expect(derivedSpan()!.className).toContain(DERIVED_CLASS)
    expect(field().closest('[title]')?.getAttribute('title')).toBe('rate of 1 Nov')
    value.value = eur(433)
    await settle()
    expect(derivedShown()).toBe('4.33')
    // Focusing and leaving it does not make it typed.
    field().dispatchEvent(new Event('blur'))
    await settle()
    expect(events.updates).toEqual([])
  })

  it('the first keystroke replaces a derived value; erased, it shows again and commits null', async () => {
    source.value = 'rate of 1 Nov'
    await mountInput(eur(421))
    // A keystroke adds to what the input holds: nothing, so "3" is the whole amount.
    await typeText(`${field().value}3`)
    expect(field().value).toBe('3')
    expect(derivedShown()).toBe('')
    field().dispatchEvent(new Event('blur'))
    await settle()
    expect(events.updates).toEqual([moneyAmount(3, 0, 'EUR')])
    // The parent: typed now.
    source.value = null
    await settle()
    expect(field().value).toBe('3')

    // Erased and left: the commit says "back to derived", and the derived value shows again.
    await typeText('')
    field().dispatchEvent(new Event('blur'))
    await settle()
    expect(events.updates).toEqual([moneyAmount(3, 0, 'EUR'), null])
    source.value = 'rate of 1 Nov'
    value.value = eur(421)
    await settle()
    expect(field().value).toBe('')
    expect(derivedShown()).toBe('4.21')
  })

  it('tells screen readers the derived value and its source; the guide stays hidden', async () => {
    source.value = 'rate of 1 Nov'
    await mountInput(eur(421))
    const said = () => document.getElementById('a-derived')
    expect(field().getAttribute('aria-describedby')?.split(' ')).toContain('a-derived')
    expect(said()!.textContent).toBe(`${formatMoney(eur(421))}, rate of 1 Nov`)
    expect(said()!.className).toContain('sr-only')
    expect(said()!.closest('[aria-hidden=true]')).toBeNull()

    // Typed over, there is nothing derived to say.
    await typeText('5')
    field().dispatchEvent(new Event('blur'))
    source.value = null
    await settle()
    expect(said()).toBeNull()
    expect(field().getAttribute('aria-describedby') ?? '').not.toContain('a-derived')
  })

  /** Presses `key` in the field: a keydown, as a keyboard sends it, cancelable. */
  function press(key: string): KeyboardEvent {
    const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true })
    field().dispatchEvent(event)
    return event
  }

  it('Backspace over a derived value makes its digits the text, less the last', async () => {
    source.value = 'rate of 1 Nov'
    await mountInput(eur(12345))
    expect(field().value).toBe('')

    const event = press('Backspace')
    await settle()

    // 123.45 as the field writes it, less its last digit, the caret at the end: not committed yet.
    expect(event.defaultPrevented).toBe(true)
    expect(field().value).toBe('123.4')
    expect(field().selectionStart).toBe(5)
    expect(derivedShown()).toBe('')
    expect(events.updates).toEqual([])

    // Enter commits it, typed.
    press('Enter')
    await settle()
    expect(events.updates).toEqual([moneyAmount(1234, 1, 'EUR')])
  })

  it('after a Backspace the digits are edited in place, then committed as typed', async () => {
    source.value = 'rate of 1 Nov'
    await mountInput(eur(12345))
    press('Backspace')
    await settle()
    expect(field().value).toBe('123.4')

    // Arrow left twice, then a digit: no longer derived, so it is typed in place.
    field().setSelectionRange(3, 3)
    expect(press('9').defaultPrevented).toBe(false)
    await typeText('1239.4')
    field().dispatchEvent(new Event('blur'))
    await settle()
    expect(events.updates).toEqual([moneyAmount(12394, 1, 'EUR')])
  })

  it('a phone keyboard deleting backwards does the same', async () => {
    source.value = 'rate of 1 Nov'
    await mountInput(eur(12345))
    const event = new InputEvent('beforeinput', {
      inputType: 'deleteContentBackward',
      bubbles: true,
      cancelable: true,
    })
    field().dispatchEvent(event)
    await settle()
    expect(event.defaultPrevented).toBe(true)
    expect(field().value).toBe('123.4')
  })

  it('other keys keep the rule: the first keystroke replaces the derived value', async () => {
    source.value = 'rate of 1 Nov'
    await mountInput(eur(12345))
    expect(press('Delete').defaultPrevented).toBe(false)
    expect(press('5').defaultPrevented).toBe(false)
    await settle()
    expect(field().value).toBe('')
    await typeText('5')
    expect(field().value).toBe('5')
  })

  it('Escape takes back what was made of a derived value; erased, it shows again too', async () => {
    source.value = 'rate of 1 Nov'
    await mountInput(eur(12345))
    press('Backspace')
    await settle()
    expect(field().getAttribute('data-escape-reverts')).not.toBeNull()

    expect(press('Escape').defaultPrevented).toBe(true)
    await settle()
    expect(field().value).toBe('')
    expect(derivedShown()).toBe('123.45')
    expect(field().getAttribute('data-escape-reverts')).toBeNull()

    press('Backspace')
    await settle()
    await typeText('')
    expect(derivedShown()).toBe('123.45')
    field().dispatchEvent(new Event('blur'))
    await settle()
    expect(events.updates).toEqual([])
  })

  it('a reset empties the input, the derived value back over it', async () => {
    await mountInput(eur(500), { resettable: true, targetName: 'price' })
    expect(field().value).toBe('5.00')
    const onReset = () => {
      source.value = 'rate of 1 Nov'
      value.value = eur(421)
    }
    document.querySelector<HTMLButtonElement>('button[aria-label="Reset the price"]')!.click()
    onReset()
    await settle()
    expect(field().value).toBe('')
    expect(derivedShown()).toBe('4.21')
  })

  it('says why Save is refused under the field, after its own parse error', async () => {
    await mountInput(null, { reason: 'Type the amount to save' })
    expect(document.getElementById('a-error')?.textContent?.trim()).toBe('Type the amount to save')
    expect(field().getAttribute('aria-describedby')).toBe('a-error')
    await typeText('12a')
    field().dispatchEvent(new Event('blur'))
    await settle()
    expect(document.getElementById('a-error')?.textContent?.trim()).toBe('Not an amount')
  })

  it('rounded for display, it commits what differs from the value, not from what it shows', async () => {
    // A split part saved at six decimals: 33.333334 €, shown 33.33.
    await mountInput(moneyAmount(33333334, 6, 'EUR'), { round: true })
    expect(field().value).toBe('33.33')
    // Left untouched, it stays as saved.
    field().dispatchEvent(new Event('blur'))
    await settle()
    expect(events.updates).toEqual([])

    // "33,33" is what it shows, but not what it holds: it is typed.
    await typeText('33,33')
    field().dispatchEvent(new Event('blur'))
    await settle()
    expect(events.updates).toEqual([moneyAmount(3333, 2, 'EUR')])
    expect(field().value).toBe('33,33')
  })

  it('names what its reset Button brings back', async () => {
    source.value = 'rate of 1 Nov'
    await mountInput(eur(421), { resettable: true, targetName: 'account amount' })
    expect(document.querySelector('button[aria-label="Reset the account amount"]')).not.toBeNull()
  })

  it('the number pad by default, the full keyboard by the setting', async () => {
    await mountInput(null)
    expect(field().getAttribute('inputmode')).toBe('decimal')
    useLayoutStore().amountKeyboard = 'full'
    await settle()
    expect(field().getAttribute('inputmode')).toBe('text')
  })
})

describe('AmountInput: the format guide', () => {
  let wrapper: VueWrapper | null = null
  const value = ref<MoneyAmount | null>(null)
  const source = ref<string | null>(null)
  const currency = ref('EUR')
  /** The separator `formatMoney` writes in this environment's locale: the guide uses it too. */
  const sep = decimalSeparator()

  beforeEach(() => {
    setActivePinia(createPinia())
    stubBrowser()
    value.value = null
    source.value = null
  })
  afterEach(() => {
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
    wrapper?.unmount()
    wrapper = null
    document.body.innerHTML = ''
  })

  async function mountInput(
    code: string,
    start: MoneyAmount | null = null,
    sign: '−' | '+' | '' = '−',
  ) {
    currency.value = code
    value.value = start
    const Host = defineComponent({
      setup: () => () =>
        h(AmountInput, {
          inputId: 'a',
          currency: currency.value,
          sign,
          source: source.value,
          modelValue: value.value,
          'onUpdate:modelValue': (next: MoneyAmount | null) => (value.value = next),
        }),
    })
    wrapper = mount(Host, {
      attachTo: document.body,
      global: { plugins: [[PrimeVue, { theme: { preset: Aura } }]] },
    })
    await settle()
  }
  const field = () => document.getElementById('a') as HTMLInputElement
  async function typeText(text: string) {
    field().value = text
    field().dispatchEvent(new Event('input', { bubbles: true }))
    await settle()
  }
  const overlay = () => document.querySelector<HTMLElement>('[data-amount-guide]')
  const piece = (name: string) =>
    overlay()?.querySelector(`[data-guide=${name}]`)?.textContent ?? ''
  /** The guide as one line: its faint pieces around the typed text, in brackets. */
  const guide = () =>
    // The typed text, or the derived value shown in its place.
    `${piece('before')}[${piece('typed') || piece('derived')}]${piece('after')}`

  /**
   * Chrome's layout, faked: 10 px per character for the guide's pieces and the sign, and an
   * overlay `inner` px wide inside its 12 px paddings (jsdom lays nothing out).
   */
  function fakeLayout(inner: number) {
    const real = window.getComputedStyle.bind(window)
    vi.spyOn(window, 'getComputedStyle').mockImplementation((el: Element) => {
      const html = el as HTMLElement
      if (html.dataset.guide !== undefined || html.hasAttribute('data-amount-sign')) {
        return { width: `${(html.textContent ?? '').length * 10}px` } as CSSStyleDeclaration
      }
      if (html.hasAttribute('data-amount-guide')) {
        return { paddingLeft: '12px', paddingRight: '12px' } as CSSStyleDeclaration
      }
      return real(el)
    })
    vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockImplementation(function (
      this: HTMLElement,
    ) {
      return this.hasAttribute('data-amount-guide') ? inner + 24 : 0
    })
  }

  it('a derived value wider than its field is cut, never blank', async () => {
    // Room for 7 characters, the sign's among them.
    fakeLayout(70)
    source.value = 'rate of 1 Nov'
    await mountInput('EUR', moneyAmount(12345678, 2, 'EUR'))
    expect(field().value).toBe('')
    expect(piece('derived')).toBe('123456.78')
    expect(overlay()!.className).not.toContain('invisible')

    // Typed text that wide scrolls in the input: the guide would not line up, so it hides, and
    // the input keeps no room for the sign it hides with it.
    await typeText('123456.78')
    expect(overlay()!.className).toContain('invisible')
    expect(field().style.paddingLeft).toBe('var(--p-inputtext-padding-x)')
  })

  it('a derived value below zero is written with the minus sign first, then its symbol', async () => {
    source.value = 'what is left'
    await mountInput('EUR', moneyAmount(-2000, 2, 'EUR'), '')
    expect(overlay()!.textContent).toBe('−20.00€')
    expect(piece('minus')).toBe('−')
    expect(guide()).toBe('[20.00]€')
    // A symbol that comes first follows the minus, as formatMoney writes it.
    wrapper!.unmount()
    await mountInput('USD', moneyAmount(-2000, 2, 'USD'), '')
    expect(overlay()!.textContent).toBe('−$20.00')
  })

  it('an empty field shows the faint guide of its currency, hidden from screen readers', async () => {
    await mountInput('EUR')
    expect(guide()).toBe(`[]000${sep}00€`)
    expect(overlay()!.getAttribute('aria-hidden')).toBe('true')
    // The guide is drawn over the field: the field itself stays empty, with no placeholder.
    expect(field().value).toBe('')
    expect(field().placeholder).toBe('')
  })

  it('completes what is typed with the missing decimals and the symbol', async () => {
    await mountInput('EUR')
    await typeText('50')
    expect(guide()).toBe(`[50]${sep}00€`)
    await typeText('123.4')
    expect(guide()).toBe('[123.4]0€')
    await typeText('123,456')
    expect(guide()).toBe('[123,456]€')
    // The value is only what was typed.
    expect(field().value).toBe('123,456')
    // Text that does not parse gets no suffix: the reason under the field says why.
    await typeText('12a')
    expect(guide()).toBe('[12a]')
  })

  it('puts a symbol that comes first before the typed text', async () => {
    await mountInput('USD')
    expect(guide()).toBe(`$[]000${sep}00`)
    await typeText('50')
    expect(guide()).toBe(`$[50]${sep}00`)
  })

  it('a currency without decimals gets no separator and no zeros', async () => {
    await mountInput('JPY')
    expect(guide()).toBe('¥[]000')
    await typeText('50.5')
    expect(guide()).toBe('¥[50.5]')
  })

  it('follows the currency', async () => {
    await mountInput('EUR')
    currency.value = 'GEL'
    await settle()
    expect(guide()).toBe(`[]000${sep}00₾`)
  })

  it('a derived value shows in full in the guide, its symbol too; typed over, the guide follows', async () => {
    source.value = 'rate of 1 Nov'
    await mountInput('USD', moneyAmount(421, 2, 'USD'))
    expect(field().value).toBe('')
    expect(guide()).toBe('$[4.21]')
    await typeText('5')
    expect(guide()).toBe(`$[5]${sep}00`)
  })
})
