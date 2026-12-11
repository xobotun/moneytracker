import { beforeEach, describe, expect, it, vi } from 'vitest'
import { mount } from '@vue/test-utils'
import { createPinia, setActivePinia, type Pinia } from 'pinia'
import PrimeVue from 'primevue/config'
import { asShortId } from '@/db/shortId'
import { eurTotal } from '@/budgets/__tests__/fixtures'
import type { BudgetImpact, PastChange } from '@/budgets/tagHistory'
import type { PeriodRange } from '@/budgets/types'
import { formatMoney } from '@/format/currency'
import { moneyAmount } from '@/db/MoneyAmount'
import { useLayoutStore } from '@/stores/layout'
import PastChangesList from '../PastChangesList.vue'

// The list reads only the budgets' names from the store.
vi.mock('@/stores/budgets', () => ({
  useBudgetsStore: () => ({
    budgets: [
      { id: 'weekly', name: 'Weekly food' },
      { id: 'joint', name: 'Joint card' },
    ],
  }),
}))

let pinia: Pinia
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date(2026, 10, 14, 12, 0, 0)) // today: 14 Nov 2026
  pinia = createPinia()
  setActivePinia(pinia)
  return () => vi.useRealTimers()
})

const range = (start: string, end: string): PeriodRange => ({
  start,
  end,
  cut_short: false,
  full_days: null,
  estimated: false,
})

function change(start: string, end: string, before: number, after: number): PastChange {
  return { period: range(start, end), currency: 'EUR', before: eurTotal(before), after: eurTotal(after) }
}

function show(impacts: BudgetImpact[]) {
  return mount(PastChangesList, { props: { impacts }, global: { plugins: [pinia, PrimeVue] } })
}

const rows = (w: ReturnType<typeof show>) =>
  w.findAll('[data-budget]').map((li) => li.text().replace(/\s+/g, ' '))
const eur = (units: number) => formatMoney(moneyAmount(Math.round(units * 100), 2, 'EUR'))

describe('PastChangesList', () => {
  it('BUDGET-05.9 lists each budget\'s newest changed period, its total before → after, and how many earlier ones change', () => {
    const w = show([
      {
        budget_id: asShortId('weekly'),
        periods: [
          change('2026-11-02', '2026-11-08', 10, 0),
          change('2026-10-26', '2026-11-01', 5, 0),
        ],
      },
      { budget_id: asShortId('joint'), periods: [change('2026-10-01', '2026-10-31', 30, 80)] },
    ])
    const [weekly, joint] = rows(w)
    expect(weekly).toContain('Weekly food')
    expect(weekly).toContain(`${eur(10)} → ${eur(0)}`)
    expect(weekly).toContain(', and 1 earlier period')
    expect(joint).toContain(`${eur(30)} → ${eur(80)}`)
    expect(joint).not.toContain('earlier')
    expect(w.get('ul').attributes('aria-label')).toBe('Budgets whose past changes')
  })

  it('BUDGET-05.9 GAUGE-02.7 shows what is left before → after for a period whose total stays', () => {
    const w = show([
      {
        budget_id: asShortId('weekly'),
        periods: [{ ...change('2026-11-02', '2026-11-08', 0, 0), result: { before: 690, after: 700 } }],
      },
    ])
    const [weekly] = rows(w)
    expect(weekly).toContain('left')
    expect(weekly).toContain('690')
    expect(weekly).toContain('700')
    expect(weekly).not.toContain(`${eur(0)} → ${eur(0)}`)
  })

  it('BUDGET-05.9 names the running period a closed one became part of, and what it counts so far', () => {
    const w = show([
      {
        budget_id: asShortId('weekly'),
        periods: [
          {
            ...change('2026-10-01', '2026-10-31', 10, 25),
            open: { ...range('2026-10-01', '2026-11-30'), full_days: 61 },
          },
        ],
      },
    ])
    const [weekly] = rows(w)
    expect(weekly).toContain(`${eur(10)} → now part of the running period`)
    expect(weekly).toContain(`${eur(25)} so far`)
    expect(weekly).not.toContain(`→ ${eur(0)}`)
  })

  it('BUDGET-05.9 hides every amount under Hide amounts', () => {
    useLayoutStore().hideAmounts = true
    const w = show([
      { budget_id: asShortId('weekly'), periods: [change('2026-11-02', '2026-11-08', 10, 0)] },
      {
        budget_id: asShortId('joint'),
        periods: [{ ...change('2026-10-01', '2026-10-31', 30, 30), result: { before: 690, after: 700 } }],
      },
    ])
    const text = rows(w).join(' ')
    expect(text).toContain('Weekly food')
    for (const shown of ['10', '690', '700']) expect(text).not.toContain(shown)
  })
})
