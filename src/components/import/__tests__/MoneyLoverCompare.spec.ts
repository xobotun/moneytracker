import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { momentFromWallSeconds } from '@/db/LocalMoment'
import { moneyAmount } from '@/db/MoneyAmount'
import type { ShortId } from '@/db/shortId'
import type { UUID } from '@/db/uuid'
import type { MoneyLoverCompare as Entry, MoneyLoverOffer } from '@/import/moneylover/types'
import { useLayoutStore } from '@/stores/layout'
import { pageText, settle } from '@/components/tags/__tests__/dom'
import MoneyLoverCompare from '../MoneyLoverCompare.vue'
import { setupImportHarness, teardownImportHarness, type ImportHarness } from './harness'

vi.mock('@/db/init', async () => (await import('@/components/budgets/__tests__/dbInitMock')).dbInit)

// The side-by-side panel (moneylover plan, Task 21, MLOVER-06.7). Every value is made up.

let h: ImportHarness
beforeEach(async () => {
  h = await setupImportHarness()
})
afterEach(() => teardownImportHarness(h))

const entry = (over: Partial<Entry['app']> = {}, rows: Entry['moneylover'] = []): Entry => ({
  transaction_id: 'row-1' as UUID,
  app: {
    categories: [h.ids.groceries],
    note: 'Bread and milk',
    amount: moneyAmount(-1240, 2, 'EUR'),
    when: momentFromWallSeconds('2026-11-03', '18:00:00', 'Europe/Berlin'),
    ...over,
  },
  moneylover: rows.length
    ? rows
    : [
        {
          ref: 'f:0',
          category: 'Household',
          note: 'Bakery',
          amount: moneyAmount(-1240, 2, 'EUR'),
          date: '2026-11-03',
        },
      ],
})
const offer = (label: string, chosen = false): MoneyLoverOffer => ({
  label,
  set: { category: true },
  refs: ['f:0'],
  chosen,
})

describe('MoneyLoverCompare', () => {
  it('MLOVER-06.7 draws the app’s and MoneyLover’s category, note, amount and day in two columns that stack on a phone', async () => {
    const w = await h.mount(MoneyLoverCompare, { props: { entries: [entry()], offers: [] } })
    const el = w.element as HTMLElement
    const app = el.querySelector('[data-ml-app]')!
    const ml = el.querySelector('[data-ml-moneylover]')!
    expect(app.textContent).toContain('In the app')
    expect(app.textContent).toContain('Food › Groceries')
    expect(app.textContent).toContain('Bread and milk')
    expect(app.textContent).toContain('3 Nov 2026')
    expect(ml.textContent).toContain('In MoneyLover')
    expect(ml.textContent).toContain('Household')
    expect(ml.textContent).toContain('Bakery')
    expect(ml.textContent).toContain('3 Nov 2026')
    // One column on a phone, two from `md:`.
    const grid = el.querySelector('[data-ml-compare-entry]')!
    expect(grid.className).toContain('grid-cols-1')
    expect(grid.className).toContain('md:grid-cols-2')
  })

  it('MLOVER-06.7 says "no note" and "no category" for a missing one, on either side', async () => {
    const w = await h.mount(MoneyLoverCompare, {
      props: {
        entries: [
          entry({ categories: [], note: null }, [
            {
              ref: 'f:0',
              category: '',
              note: '  ',
              amount: moneyAmount(-1240, 2, 'EUR'),
              date: '2026-11-03',
            },
          ]),
        ],
        offers: [],
      },
    })
    const el = w.element as HTMLElement
    for (const side of ['[data-ml-app]', '[data-ml-moneylover]']) {
      const text = el.querySelector(side)!.textContent
      expect(text).toContain('no category')
      expect(text).toContain('no note')
    }
  })

  it('MLOVER-06.7 offers MoneyLover’s choices as Buttons, one click each', async () => {
    const decide = vi.fn<(o: MoneyLoverOffer) => Promise<void>>().mockResolvedValue()
    ;(h.store as unknown as { decideMoneyLover: typeof decide }).decideMoneyLover = decide
    const use = offer('Use MoneyLover’s category')
    const w = await h.mount(MoneyLoverCompare, {
      props: { entries: [entry()], offers: [use, offer('Keep both', true)] },
    })
    const buttons = [...(w.element as HTMLElement).querySelectorAll('[data-ml-offers] button')]
    expect(buttons.map((b) => b.textContent!.trim())).toEqual([
      'Use MoneyLover’s category',
      'Keep both',
    ])
    expect(buttons[1]!.getAttribute('aria-pressed')).toBe('true')
    ;(buttons[0] as HTMLButtonElement).click()
    await settle()
    expect(decide).toHaveBeenCalledWith(use)
  })

  it('MLOVER-06.7 says so when a choice could not be taken', async () => {
    const decide = vi.fn().mockRejectedValue(new Error('This line is no longer in the review.'))
    ;(h.store as unknown as { decideMoneyLover: typeof decide }).decideMoneyLover = decide
    const w = await h.mount(MoneyLoverCompare, {
      props: { entries: [entry()], offers: [offer('Use MoneyLover’s category')] },
    })
    ;(w.element as HTMLElement).querySelector<HTMLButtonElement>('[data-ml-offers] button')!.click()
    await settle()
    expect(pageText()).toContain('This line is no longer in the review.')
  })

  it('MLOVER-06.7 an app category the app no longer holds is left out, not shown as an id', async () => {
    const w = await h.mount(MoneyLoverCompare, {
      props: { entries: [entry({ categories: ['gone-id' as ShortId] })], offers: [] },
    })
    const text = (w.element as HTMLElement).querySelector('[data-ml-app]')!.textContent
    expect(text).toContain('no category')
    expect(text).not.toContain('gone-id')
  })

  it('MLOVER-06.7 an offer label that names amounts hides them under Hide amounts, aria-label included', async () => {
    const label = 'Changed in MoneyLover: 12.40 → 14.20'
    const w = await h.mount(MoneyLoverCompare, {
      props: { entries: [entry()], offers: [offer(label)] },
    })
    const button = () => w.find('[data-ml-offers] button')
    expect(button().text()).toBe(label)
    useLayoutStore().hideAmounts = true
    await settle()
    expect(button().text()).toBe('Changed in MoneyLover: ••• → •••')
    expect(button().attributes('aria-label')).not.toMatch(/\d/)
    expect(button().attributes('aria-label')).toContain('•••')
  })
})
