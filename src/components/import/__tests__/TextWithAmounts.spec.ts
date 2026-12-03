import { defineComponent, h as vh, type PropType } from 'vue'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { moneyAmount, type MoneyAmount } from '@/db/MoneyAmount'
import { currencySymbol } from '@/format/currency'
import { useAccountsStore } from '@/stores/accounts'
import TextWithAmounts from '../TextWithAmounts.vue'
import { setupImportHarness, teardownImportHarness, type ImportHarness } from './harness'

vi.mock('@/db/init', async () => (await import('@/components/budgets/__tests__/dbInitMock')).dbInit)

let h: ImportHarness
beforeEach(async () => {
  h = await setupImportHarness()
})
afterEach(() => teardownImportHarness(h))

describe('TextWithAmounts', () => {
  it('reads a symbol two currencies share as the line’s own currency, whatever the accounts list first', async () => {
    // The shared symbol: AUD and USD are both "$" in the app's formats.
    expect(currencySymbol('AUD')).toBe(currencySymbol('USD'))
    useAccountsStore(h.pinia).accounts = [
      { balance: moneyAmount(0, 2, 'AUD') },
      { balance: moneyAmount(0, 2, 'CAD') },
      { balance: moneyAmount(0, 2, 'USD') },
    ] as never
    const sym = currencySymbol('USD')!
    // The currency each amount was read as, which the shared symbol alone does not show.
    const MoneyStub = defineComponent({
      props: { amount: { type: Object as PropType<MoneyAmount>, required: true } },
      setup: (p) => () => vh('span', `${p.amount.value}/${p.amount.currency}`),
    })
    const w = await h.mount(TextWithAmounts, {
      props: { text: `The bank took −7.90 ${sym}.`, currency: 'USD' },
      stubs: { MoneyText: MoneyStub },
    })
    expect(w.text()).toContain('-790/USD')
  })
})
