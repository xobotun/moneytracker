import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { flushPromises, type VueWrapper } from '@vue/test-utils'
import { createPinia, setActivePinia, type Pinia } from 'pinia'
import { h } from 'vue'
import { RateTable } from '@/money/rates'
import { useLayoutStore } from '@/stores/layout'
import { stubBrowser } from '@/components/tags/__tests__/dom'
import TransactionItem from '../TransactionItem.vue'
import TransactionRow from '../TransactionRow.vue'
import TransactionRowCompact from '../TransactionRowCompact.vue'
import type { RowAction } from '../rowShared'
import { DEVICE_ZONE, NOW, TODAY, euros, mountWith, seedStores } from './fixtures'

const phone = await vi.hoisted(async () => (await import('vue')).ref(false))
vi.mock('@/composables/useIsPhone', () => ({ useIsPhone: () => phone }))

describe('TransactionItem', () => {
  let pinia: Pinia
  let wrapper: VueWrapper | null = null

  beforeEach(() => {
    stubBrowser()
    phone.value = false
    pinia = createPinia()
    setActivePinia(pinia)
    seedStores(pinia)
  })

  afterEach(() => {
    wrapper?.unmount()
    wrapper = null
    document.body.innerHTML = ''
    vi.unstubAllGlobals()
  })

  function item(over: Record<string, unknown> = {}, slots: Record<string, () => unknown> = {}) {
    wrapper = mountWith(
      { render: () => h(TransactionItem, { ...BASE, ...over }, slots) },
      {},
      pinia,
    ) as VueWrapper
    return wrapper
  }
  const BASE = {
    transaction: euros('rewe', 2340, { description__user: 'Rewe' }),
    today: TODAY,
    now: NOW,
    deviceZone: DEVICE_ZONE,
    tableFor: () => RateTable.empty,
  }
  const actions = (run: (key: string) => void): RowAction[] => [
    {
      key: 'leave',
      label: 'Leave out',
      icon: 'pi pi-minus',
      ariaLabel: 'Leave Rewe out',
      run: () => run('leave'),
    },
    {
      key: 'move',
      label: 'Move',
      icon: 'pi pi-arrow-right',
      ariaLabel: 'Move Rewe',
      run: () => run('move'),
    },
  ]

  it("draws the full row or the compact one by the device's row density", () => {
    const layout = useLayoutStore(pinia)
    layout.transactionRows = 'compact'
    const w = item()
    expect(w.findComponent(TransactionRowCompact).exists()).toBe(true)
    expect(w.findComponent(TransactionRow).exists()).toBe(false)
    expect(w.find('[data-transaction-item]').exists()).toBe(true)
    w.unmount()

    layout.transactionRows = 'full'
    const full = item()
    expect(full.findComponent(TransactionRow).exists()).toBe(true)
    expect(full.findComponent(TransactionRowCompact).exists()).toBe(false)
  })

  it.each(['full', 'compact'] as const)('passes what is guessed on to the %s row', (mode) => {
    const guessed = { title: 'from 2 earlier Rewe lines', category: null }
    const w = item({ mode, guessed })
    const row = mode === 'full' ? TransactionRow : TransactionRowCompact
    expect(w.findComponent(row).props('guessed')).toEqual(guessed)
  })

  it("an explicit mode wins over the device's density", () => {
    useLayoutStore(pinia).transactionRows = 'full'
    const w = item({ mode: 'compact' })
    expect(w.findComponent(TransactionRowCompact).exists()).toBe(true)
    expect(w.findComponent(TransactionRow).exists()).toBe(false)
  })

  it.each(['full', 'compact'] as const)(
    'shows actions inside the %s row from md up and behind ⋯ on a phone',
    async (mode) => {
      const ran: string[] = []
      const w = item({ mode, actions: actions((k) => ran.push(k)) })

      const leave = w.find('button[aria-label="Leave Rewe out"]')
      expect(leave.text()).toContain('Leave out')
      expect(w.find('button[aria-label="Move Rewe"]').text()).toContain('Move')
      // The ⋯ is in a PC row too, hidden unless a narrow list shows it.
      expect(w.find('[data-row-actions-collapsed].hidden [data-row-actions-menu]').exists()).toBe(
        true,
      )
      await leave.trigger('click')
      expect(ran).toEqual(['leave'])
      expect(w.findComponent(TransactionItem).emitted('open')).toBeUndefined()
      w.unmount()

      phone.value = true
      const onPhone = item({ mode, actions: actions((k) => ran.push(k)) })
      expect(onPhone.find('button[aria-label="Leave Rewe out"]').exists()).toBe(false)
      const more = onPhone.find('button[aria-label="Actions for Rewe"]')
      expect(more.exists()).toBe(true)
      expect(more.find('.pi-ellipsis-h').exists()).toBe(true)
      // A menu button says what it opens and whether it is open.
      expect(more.attributes('aria-haspopup')).toBe('true')
      expect(more.attributes('aria-expanded')).toBe('false')
      await more.trigger('click')
      await flushPromises()
      expect(more.attributes('aria-expanded')).toBe('true')
      const menu = document.body.textContent ?? ''
      expect(menu).toContain('Leave out')
      expect(menu).toContain('Move')
      ;[
        ...document.body.querySelectorAll<HTMLElement>(
          '[role=menuitem] a, [role=menuitem] .p-menu-item-link',
        ),
      ]
        .find((n) => n.textContent?.includes('Move'))
        ?.click()
      expect(ran).toEqual(['leave', 'move'])
    },
  )

  it.each(['full', 'compact'] as const)('a non-interactive %s row opens nothing', async (mode) => {
    const w = item({ mode, interactive: false })
    expect(w.find('[data-row-button]').exists()).toBe(false)
    await w.find('[data-transaction-item]').trigger('click')
    expect(w.findComponent(TransactionItem).emitted('open')).toBeUndefined()
    expect(w.find('[data-transaction-item]').classes()).not.toContain('cursor-pointer')
  })

  it.each(['full', 'compact'] as const)('an interactive %s row opens on a click', async (mode) => {
    const w = item({ mode })
    await w.find('[data-transaction-item]').trigger('click')
    expect(w.findComponent(TransactionItem).emitted('open')).toEqual([[BASE.transaction.id]])
  })

  it.each(['full', 'compact'] as const)('the note slot shows under the %s row', (mode) => {
    const w = item({ mode }, { note: () => 'Kept out by Household' })
    expect(w.find('[data-note]').text()).toBe('Kept out by Household')
    w.unmount()
    const none = item({ mode })
    expect(none.find('[data-note]').exists()).toBe(false)
  })

  it('the note slot sits under line 2 of a full row', () => {
    const w = item({ mode: 'full' }, { note: () => 'Why' })
    const line2 = w.find('[data-line2]').element
    expect(line2.nextElementSibling?.hasAttribute('data-note')).toBe(true)
  })

  it.each(['full', 'compact'] as const)(
    'two %s rows of one list, one with an action and one without, share one column template',
    (mode) => {
      const withAction = item({ mode, reserveActions: true, actions: actions(() => {}) })
      const without = item({ mode, reserveActions: true })
      const template = (w: VueWrapper) =>
        w
          .find('[data-row-content]')
          .classes()
          .filter((c) => c.startsWith('md:grid-cols-'))
      expect(template(withAction)).toHaveLength(1)
      expect(template(without)).toEqual(template(withAction))
      // The actions track is a width the list sets, not the row's own content: no max-content / auto.
      const tracks = /md:grid-cols-\[(.*)\]/.exec(template(withAction)[0]!)![1]!.split('_')
      expect(tracks[tracks.length - 1]).toMatch(/^var\(--txn-actions,[\d.]+rem\)$/)
      expect(tracks.join(' ')).not.toMatch(/auto/)
      expect(tracks.slice(-1).join()).not.toContain('max-content')
      without.unmount()
      // Without the reserved track a row with no action has the plain template.
      const plain = item({ mode })
      expect(template(plain)).not.toEqual(template(withAction))
    },
  )

  it.each(['full', 'compact'] as const)(
    'a reserving %s row without actions draws an empty cell in the actions track',
    (mode) => {
      const without = item({ mode, reserveActions: true })
      const placeholder = without.find('[data-row-actions-placeholder]')
      expect(placeholder.exists()).toBe(true)
      expect(placeholder.element.textContent).toBe('')
      expect(placeholder.attributes('style')).toMatch(/grid-column: \d+/)
      expect(without.find('[data-row-actions]').exists()).toBe(false)
      without.unmount()
      // A row that does not reserve draws nothing there.
      const plain = item({ mode })
      expect(plain.find('[data-row-actions-placeholder]').exists()).toBe(false)
    },
  )
  it("buttonLabel names the row's Button", () => {
    for (const mode of ['full', 'compact'] as const) {
      const w = item({ mode, buttonLabel: 'Open Rewe in Food' })
      expect(w.find('[data-row-button]').attributes('aria-label')).toBe('Open Rewe in Food')
      w.unmount()
    }
    const plain = item({ mode: 'full' })
    expect(plain.find('[data-row-button]').attributes('aria-label')).toMatch(/^Edit Rewe, /)
  })
})
