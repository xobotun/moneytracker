import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import type { VueWrapper } from '@vue/test-utils'
import { createPinia, setActivePinia, type Pinia } from 'pinia'
import { localMoment } from '@/db/LocalMoment'
import { moneyAmount, type MoneyAmount } from '@/db/MoneyAmount'
import type { ShortId } from '@/db/shortId'
import { asUuid } from '@/db/uuid'
import { DERIVED_CLASS } from '@/components/derived'
import { formatMoney } from '@/format/currency'
import { useLayoutStore } from '@/stores/layout'
import type { TransactionRowStyle } from '@/stores/layout-types'
import type { CorrectionListRow } from '@/transactions/correctionRows'
import { merged, tag } from '@/tags/__tests__/fixtures'
import CorrectionRow from '../CorrectionRow.vue'
import { DEVICE_ZONE, id, mountWith, seedStores } from './fixtures'

const eur = (cents: number) => moneyAmount(cents, 2, 'EUR')
const AT = new Date('2026-10-28T10:00:00.000Z')

function correctionRow(
  note: string | null,
  before: MoneyAmount | null = eur(15000),
  categoryId: ShortId | null = null,
) {
  return {
    correction: {
      id: asUuid('0193aaaa-0000-7000-8000-000000000001'),
      account_id: id('Cash'),
      balance: eur(12379),
      corrected_at: localMoment('2026-10-28T11:00:00.000+01:00', 'Europe/Berlin'),
      note,
      category_id: categoryId,
      created_at_utc: AT,
      updated_at_utc: AT,
      deleted_at_utc: null,
    },
    day: '2026-10-28',
    before,
  } satisfies CorrectionListRow
}

describe('CorrectionRow', () => {
  let pinia: Pinia
  let wrapper: VueWrapper | null = null

  beforeEach(() => {
    pinia = createPinia()
    setActivePinia(pinia)
    seedStores(pinia)
  })
  afterEach(() => {
    wrapper?.unmount()
    wrapper = null
  })

  function mountRow(
    mode: TransactionRowStyle,
    viewAccountId: ShortId | null,
    row = correctionRow('Pockets'),
  ) {
    wrapper = mountWith(
      CorrectionRow,
      { row, mode, viewAccountId, first: true, ruleBelow: false, deviceZone: DEVICE_ZONE },
      pinia,
    )
    return wrapper
  }

  it('shows the difference faint, its source in its title, and the account and amount set on its line', () => {
    const w = mountRow('full', null)
    expect(w.find('[data-title]').text()).toBe('Balance correction')
    expect(w.find('[data-line2]').text()).toContain(`Cash · set to ${formatMoney(eur(12379))}`)
    expect(w.find('[data-line2]').text()).toContain('Pockets')
    const cell = w.find('[data-difference] span')
    expect(cell.classes()).toContain(DERIVED_CLASS)
    expect(cell.text()).toContain(formatMoney(eur(2621)))
    expect(cell.attributes('title')).toBe(
      `Worked out: ${formatMoney(eur(12379))} counted, minus ${formatMoney(eur(15000))} in the app just before it`,
    )
    expect(w.find('[data-balance]').exists()).toBe(false)
  })

  it("puts the amount typed in a statement's Balance column, without the account or set to", () => {
    const w = mountRow('full', id('Cash'))
    expect(w.find('[data-balance]').text()).toContain(formatMoney(eur(12379)))
    expect(w.find('[data-line2]').text()).not.toContain('set to')
    expect(w.find('[data-line2]').text()).not.toContain('Cash')
  })

  it('names the account on a compact line only on a phone, where the Account column is hidden', () => {
    const w = mountRow('compact', null)
    const onLine = w.findAll('[data-title] span span').find((s) => s.text().includes('Cash'))!
    expect(onLine.classes()).toContain('md:hidden')
    expect(w.find('[data-account]').text()).toBe('Cash')
    expect(w.find('[data-title]').text()).toContain(`set to ${formatMoney(eur(12379))}`)
  })

  describe('its category (TXLIST-13.10)', () => {
    beforeEach(() => {
      seedStores(pinia, [
        tag('Cash'),
        tag('Diffs', { name: 'Cash differences', parent_id: id('Cash') }),
        merged('Old diffs', 'Diffs'),
        tag('Gone', { deleted_at_utc: AT }),
      ])
    })
    const chipText = (w: VueWrapper) => w.findAll('[data-tag-chip]').map((c) => c.text())

    it('TXLIST-13.10 shows it as a chip on a third line of a full row, its path on hover', () => {
      const w = mountRow('full', null, correctionRow('Pockets', eur(15000), id('Diffs')))
      expect(chipText(w)).toEqual([expect.stringContaining('Cash differences')])
      expect(w.find('[data-chips] [data-tag-chip]').attributes('title')).toBe('Cash › Cash differences')
    })

    it('TXLIST-13.10 shows it in the tags column of a compact row on the PC and names it on the line on a phone', () => {
      const w = mountRow('compact', null, correctionRow('Pockets', eur(15000), id('Diffs')))
      expect(w.find('[data-tags] [data-tag-chip]').text()).toContain('Cash differences')
      const name = w.find('[data-category-name]')
      expect(name.text()).toBe('· Cash differences')
      expect(name.classes()).toContain('md:hidden')
    })

    it('TXLIST-13.10 shows a merged one as the category it went into, and no chip for a deleted one or none', () => {
      const merged = mountRow('full', null, correctionRow(null, eur(15000), id('Old diffs')))
      expect(chipText(merged)).toEqual([expect.stringContaining('Cash differences')])
      merged.unmount()
      for (const categoryId of [id('Gone'), null]) {
        const w = mountRow('compact', null, correctionRow(null, eur(15000), categoryId))
        expect(w.find('[data-tag-chip]').exists()).toBe(false)
        expect(w.find('[data-category-name]').exists()).toBe(false)
        w.unmount()
      }
      wrapper = null
    })
  })

  it('names no figure in the title while amounts are hidden, and shows no difference without a balance before it', async () => {
    useLayoutStore(pinia).hideAmounts = true
    const w = mountRow('full', null)
    expect(w.find('[data-difference] span').attributes('title')).toBe(
      'Worked out: the amount counted minus the balance in the app just before it',
    )
    wrapper!.unmount()
    const none = mountRow('full', null, correctionRow(null, null))
    expect(none.find('[data-difference]').text()).toBe('')
  })

  it('APP-06.7 a hidden statement balance shows no "= " until it is revealed', async () => {
    const eq = (w: VueWrapper) => w.find('[data-balance-line] .md\\:hidden[aria-hidden]').exists()
    expect(eq(mountRow('full', id('Cash')))).toBe(true)
    wrapper!.unmount()
    useLayoutStore(pinia).hideAmounts = true
    const w = mountRow('full', id('Cash'))
    expect(eq(w)).toBe(false)
    await w.find('[data-balance] button').trigger('click')
    expect(eq(w)).toBe(true)
  })

  it('wears the check-circle, not the "=" that looked like the reorder handle', () => {
    const w = mountRow('full', null)
    expect(w.find('[data-icon] .pi-check-circle').exists()).toBe(true)
    expect(w.find('.pi-equals').exists()).toBe(false)
  })

  it('opens on a click, named after its account and time', async () => {
    const w = mountRow('full', null)
    expect(w.find('[data-row-button]').attributes('aria-label')).toMatch(
      /^Edit the balance correction of Cash, /,
    )
    await w.find('li').trigger('click')
    expect(w.emitted('open')).toHaveLength(1)
  })

  it('TXN-10.14 TZ-02.2 a correction in a zone picked as "UTC+3" names it "UTC+3" on hover', () => {
    const base = correctionRow('Pockets')
    const row = {
      ...base,
      correction: {
        ...base.correction,
        corrected_at: localMoment('2026-10-28T11:00:00.000+03:00', 'Etc/GMT-3'),
      },
    }
    const w = mountRow('full', null, row)
    const titles = w.findAll('time').map((t) => t.attributes('title'))
    expect(titles.length).toBeGreaterThan(0)
    expect(titles.every((t) => t === 'UTC+3')).toBe(true)
  })
})
