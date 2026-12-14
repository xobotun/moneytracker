import { describe, it, expect, afterEach, vi } from 'vitest'
import { ref } from 'vue'
import { startJourney, type Journey } from '@/test-utils/journey'
import { held } from '@/components/budgets/__tests__/dbInitMock'
import { input, settle } from '@/components/tags/__tests__/dom'
import { INPUT_IDS } from '@/components/transactions/dialog/inputIds'
import { useAccountsStore } from '@/stores/accounts'
import { useTagsStore } from '@/stores/tags'

vi.mock('@/db/init', async () => (await import('@/components/budgets/__tests__/dbInitMock')).dbInit)

// Two tabs of the app, a new expense being typed in this one, and Reload pressed in the other
// (MTKR-309): the whole app over an in-memory database. The other tab's Reload makes the new
// service worker take this page over (`controllerchange`). The plugin is mocked as it behaves
// (vite-plugin-pwa 1.2.0, 'prompt'): it reloads a page a worker controlled when it registered.
const needRefresh = ref(true)
vi.mock('virtual:pwa-register/vue', () => ({
  useRegisterSW: () => {
    const container = navigator.serviceWorker
    const isUpdate = Boolean(container.controller)
    container.addEventListener('controllerchange', () => {
      if (isUpdate) location.reload()
    })
    return { needRefresh, updateServiceWorker: vi.fn().mockResolvedValue(undefined) }
  },
}))

const NOTE = 'Lunch at the market'

describe('a new version while a form is open', { timeout: 20_000 }, () => {
  let j: Journey | null = null
  afterEach(async () => {
    await j?.unmount()
    j = null
    vi.unstubAllGlobals()
    delete (navigator as unknown as Record<string, unknown>).serviceWorker
  })

  it('APP-05.8 a held tab saves its new expense, then reloads once by itself, the row kept', async () => {
    // A page a worker controls, as every tab open before the new version came is.
    const container = Object.assign(new EventTarget(), { controller: {} })
    Object.defineProperty(navigator, 'serviceWorker', { value: container, configurable: true })
    // `location` as it is, but for reload, which notes whether the list showed the saved row.
    const real = window.location
    const listAtReload: boolean[] = []
    const reload = vi.fn(() => {
      listAtReload.push((document.querySelector('main')?.textContent ?? '').includes(NOTE))
    })
    const stand: Record<string, unknown> = {}
    for (const key of Object.keys(real)) {
      if (key === 'reload') continue
      Object.defineProperty(stand, key, {
        enumerable: true,
        get: () => {
          const value: unknown = Reflect.get(real, key)
          return typeof value === 'function' ? value.bind(real) : value
        },
      })
    }
    Object.defineProperty(stand, 'reload', { value: reload })
    vi.stubGlobal('location', stand)

    j = await startJourney()
    await j.seed.account({ name: 'Wallet', currency: 'EUR' })
    await held.tags!.create({ kind: 'category', name: 'Food' })
    await Promise.all([useAccountsStore().load(), useTagsStore().load()])
    await j.goTo('/transactions')
    await j.waitForText('No transactions yet')
    await j.click('New expense')
    await j.waitForField('Amount')
    await j.fill('Amount', '12,50')
    const category = input(INPUT_IDS.category)
    category.focus()
    await settle()
    category.value = 'foo'
    category.dispatchEvent(new Event('input', { bubbles: true }))
    await settle()
    const option = [
      ...document.querySelectorAll<HTMLElement>('.p-autocomplete-overlay [role=option]'),
    ].find((o) => (o.textContent ?? '').includes('Food'))!
    option.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    await settle()
    expect(category.value).toBe('Food')
    await j.fill('Note', NOTE)

    // Reload in the other tab: this page is held, the dialog and its text stay.
    container.dispatchEvent(new Event('controllerchange'))
    await new Promise((resolve) => setTimeout(resolve, 1500))
    expect(reload).not.toHaveBeenCalled()
    expect(input(INPUT_IDS.note).value).toBe(NOTE)
    j.see('A new version is ready')

    await j.click('Save')
    await vi.waitFor(() => expect(reload).toHaveBeenCalled(), { timeout: 5000 })
    // The list showed the saved row when the page reloaded: the write was done by then.
    expect(listAtReload).toEqual([true])
    const rows = await held.db!.exec<{ description__user: string | null; amount_value__from: number }>(
      'SELECT description__user, amount_value__from FROM transactions WHERE deleted_at_utc IS NULL',
    )
    expect(rows).toEqual([{ description__user: NOTE, amount_value__from: 1250 }])
    await new Promise((resolve) => setTimeout(resolve, 1500))
    expect(reload).toHaveBeenCalledTimes(1)
  })
})
