import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { button, input, pageText, settle, type } from '@/components/tags/__tests__/dom'
import LookFields from '@/components/LookFields.vue'
import { COLOUR_PRESETS, COLOUR_PRESET_NAMES } from '@/format/colours'
import { QUICK_ICONS, iconLabel, primeIcon } from '@/icons/sets'
import { sameIcon } from '@/icons/types'
import { STICKY_FOOTER } from '@/components/refusedSave'
import { setupHarness, teardownHarness, type Harness } from '@/components/budgets/__tests__/harness'
import AccountEditDialog from '../AccountEditDialog.vue'
import { useAccountsStore } from '@/stores/accounts'
import { useMoneySettingsStore } from '@/stores/moneySettings'

vi.mock('@/db/init', async () => (await import('@/components/budgets/__tests__/dbInitMock')).dbInit)

let h: Harness
beforeEach(async () => {
  h = await setupHarness()
})
afterEach(() => {
  teardownHarness(h)
  delete (HTMLElement.prototype as { scrollIntoView?: unknown }).scrollIntoView
})

describe('AccountEditDialog', () => {
  it('fills a new account from the preset and tells who saved', async () => {
    const w = await h.mount(AccountEditDialog, {
      props: {
        visible: true,
        account: null,
        preset: { name: 'Rainy day', currency: 'AMD', is_cash: true },
      },
    })
    expect(input('account-name').value).toBe('Rainy day')
    expect(input('account-currency').value).toContain('AMD')
    button('Add account').click()
    await settle()
    const saved = w.emitted('saved')!
    expect(saved).toHaveLength(1)
    expect(saved[0]![0]).toMatchObject({
      name: 'Rainy day',
      is_cash: true,
      balance: { currency: 'AMD' },
    })
    expect(w.emitted('update:visible')).toEqual([[false]])
  })

  it('ACCT-03.12 a new account on an app with no account starts with the base currency, shown as derived until typed over', async () => {
    useAccountsStore().accounts = [] // the harness seeds two
    useMoneySettingsStore().baseCurrency = 'GEL'
    await h.mount(AccountEditDialog, { props: { visible: true, account: null } })
    const field = () => input('account-currency').closest('.p-autocomplete') as HTMLElement
    expect(input('account-currency').value).toContain('GEL')
    expect(field().className).toContain('opacity-80')
    expect(field().getAttribute('title')).toContain('base currency')
    await type('account-currency', 'AMD')
    expect(field().className).not.toContain('opacity-80')
    expect(input('account-currency').value).toContain('AMD')
  })

  it('ACCT-03.11 Enter in an open currency list only picks or shuts it; the next Enter is left to the form, which saves', async () => {
    await h.mount(AccountEditDialog, { props: { visible: true, account: null } })
    await type('account-name', 'Wallet')
    const currency = input('account-currency')
    currency.focus()
    await type('account-currency', 'EUR')
    // The list opens after the AutoComplete's 300 ms typing delay and a render: wait for it in real
    // time (10 s at most) instead of sleeping a fixed while that load can overrun.
    const expandedIs = async (value: string) => {
      const started = performance.now()
      while (currency.getAttribute('aria-expanded') !== value) {
        if (performance.now() - started >= 10_000) return
        await new Promise((r) => setTimeout(r, 20))
      }
    }
    await expandedIs('true')
    await settle()
    expect(currency.getAttribute('aria-expanded')).toBe('true')
    const enter = () => {
      const event = new KeyboardEvent('keydown', {
        key: 'Enter',
        code: 'Enter',
        bubbles: true,
        cancelable: true,
      })
      currency.dispatchEvent(event)
      return event
    }
    // The list is open: this Enter is the list's, so the form's submission is stopped.
    expect(enter().defaultPrevented).toBe(true)
    await expandedIs('false')
    await settle()
    expect(currency.getAttribute('aria-expanded')).toBe('false')
    // Nothing open: Enter goes on to the form, which saves.
    expect(enter().defaultPrevented).toBe(false)
  })

  it('ACCT-03.1 renders its look through the shared LookFields, and a picked icon and colour reach it', async () => {
    const w = await h.mount(AccountEditDialog, { props: { visible: true, account: null } })
    expect(w.findAllComponents(LookFields)).toHaveLength(1)
    const look = () => w.getComponent(LookFields)
    const colour = COLOUR_PRESETS.find((c) => c !== look().props('colour'))!
    button(COLOUR_PRESET_NAMES[colour]!).click()
    await settle()
    expect(look().props('colour')).toBe(colour)
    const quick = primeIcon(
      QUICK_ICONS.find((n) => !sameIcon(primeIcon(n), look().props('icon')!))!,
    )
    button(iconLabel(quick)).click()
    await settle()
    expect(sameIcon(look().props('icon')!, quick)).toBe(true)
  })

  it('a picked colour counts as a change: Cancel asks', async () => {
    const w = await h.mount(AccountEditDialog, { props: { visible: true, account: null } })
    const colour = COLOUR_PRESETS.find((c) => c !== w.getComponent(LookFields).props('colour'))!
    button(COLOUR_PRESET_NAMES[colour]!).click()
    await settle()
    button('Cancel').click()
    await settle()
    expect(pageText()).toContain('Discard your changes?')
    expect(w.emitted('update:visible')).toBeUndefined()
  })

  it('ACCT-03.8 a refused Save focuses and marks the field, and the footer says why', async () => {
    const scrollIntoView = vi.fn()
    HTMLElement.prototype.scrollIntoView = scrollIntoView
    const w = await h.mount(AccountEditDialog, { props: { visible: true, account: null } })
    // A new account starts with the most used currency: clear the name and the currency alike.
    await type('account-name', '')
    button('Add account').click()
    await settle()
    expect(scrollIntoView).toHaveBeenCalledWith({ block: 'center' })
    expect(document.activeElement).toBe(input('account-name'))
    expect(input('account-name').getAttribute('aria-invalid')).toBe('true')
    const refusal = document.querySelector('[data-refusal]')
    expect(refusal?.textContent?.trim()).toBe('Give the account a name.')
    expect(refusal!.closest('[data-form-footer]')?.className).toContain(STICKY_FOOTER)
    // On a line of its own: one basis class, so the CSS order cannot decide.
    expect(refusal!.classList.contains('basis-full')).toBe(true)
    expect(refusal!.classList.contains('basis-40')).toBe(false)
    expect(w.emitted('update:visible')).toBeUndefined()
  })

  it("ACCT-03.9 Cancel on a changed form asks 'Discard your changes?'", async () => {
    const w = await h.mount(AccountEditDialog, { props: { visible: true, account: null } })
    await type('account-name', 'Savings')
    button('Cancel').click()
    await settle()
    expect(pageText()).toContain('Discard your changes?')
    expect(w.emitted('update:visible')).toBeUndefined()
    button('Keep editing').click()
    await settle()
    expect(pageText()).not.toContain('Discard your changes?')
    button('Cancel').click()
    await settle()
    button('Discard').click()
    await settle()
    expect(w.emitted('update:visible')).toEqual([[false]])
  })

  it('a half-typed tag counts as a change: Cancel asks', async () => {
    const w = await h.mount(AccountEditDialog, { props: { visible: true, account: null } })
    await type('account-tags', 'half')
    button('Cancel').click()
    await settle()
    expect(pageText()).toContain('Discard your changes?')
    expect(w.emitted('update:visible')).toBeUndefined()
  })

  it('Cancel on an unchanged form closes at once', async () => {
    const w = await h.mount(AccountEditDialog, { props: { visible: true, account: null } })
    button('Cancel').click()
    await settle()
    expect(pageText()).not.toContain('Discard your changes?')
    expect(w.emitted('update:visible')).toEqual([[false]])
  })
})
