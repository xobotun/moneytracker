import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { defineComponent, h, shallowRef } from 'vue'
import { mount, type VueWrapper } from '@vue/test-utils'
import { createPinia } from 'pinia'
import PrimeVue from 'primevue/config'
import Aura from '@primevue/themes/aura'
import { button, input, settle, stubBrowser } from '@/components/tags/__tests__/dom'
import { DERIVED_CLASS } from '@/components/derived'
import { provideUnparsedTexts, type UnparsedTexts } from '@/components/unparsedTexts'
import { localMoment, momentFromWall } from '@/db/LocalMoment'
import type { ShortId } from '@/db/shortId'
import type { TagDetailValues, Transaction } from '@/db/types'
import { deviceZone, setDateTimeDisplay } from '@/format/date'
import { byId } from '@/tags/__tests__/fixtures'
import { otherZone } from '@/test-utils/zones'
import {
  draftFromInput,
  newDraft,
  resolveDraft,
  setOverride,
  type DraftContext,
  type TransactionDraft,
} from '@/transactions/draft'
import { ACCOUNTS, id, seedStores, txn } from '../../__tests__/fixtures'
import WhenField from '../WhenField.vue'

// When (§6.6, 2a/2d/2e): the date and the time, "now" in a new transaction, the stored local time
// and zone in an edit; and Accounted for another day (the date override). Mounted over a draft the
// host resolves again on every change, as the dialog does.
const OPENED = localMoment('2026-11-01T14:32:41.250+01:00', 'Europe/Berlin')
const NOT_A_DATE = 'Not a date: type it as 2026-10-24'
const NOT_A_TIME = 'Not a time: type it as 14:32'

const ctx: DraftContext = {
  accountsById: new Map(ACCOUNTS.map((a) => [a.id, a])),
  tagsById: byId(),
  details: new Map<ShortId, TagDetailValues>(),
  listAccountId: null,
  lastAccounts: { from: id('Revolut'), to: null },
  openedAt: OPENED,
  today: '2026-11-01',
  baseCurrency: 'EUR',
  matchedPlace: null,
  journey: null,
  rate: () => null,
}

describe('WhenField', () => {
  let wrapper: VueWrapper | null = null
  const draft = shallowRef<TransactionDraft | null>(null)
  /** What the host form (as the dialog) keeps of the text that does not parse, by input id. */
  let unparsed: UnparsedTexts
  const kept = () => [...unparsed.byId].map(([id, { text, error }]) => [id, text, error])
  let removed = 0

  beforeEach(() => {
    stubBrowser()
    setDateTimeDisplay({ time: '24h', date: 'system' })
    removed = 0
  })
  afterEach(() => {
    wrapper?.unmount()
    wrapper = null
    draft.value = null
    vi.unstubAllGlobals()
    document.body.innerHTML = ''
    setDateTimeDisplay({ time: 'system', date: 'system' })
  })

  async function mountField(
    start: TransactionDraft,
    part: 'when' | 'override' = 'when',
    variant: 'line' | 'field' = 'field',
    stored: Transaction | null = null,
  ) {
    const pinia = createPinia()
    seedStores(pinia)
    draft.value = start
    const Host = defineComponent({
      setup: () => {
        unparsed = provideUnparsedTexts()
        return () =>
          h(WhenField, {
            variant,
            part,
            draft: draft.value!,
            resolved: resolveDraft(draft.value!, ctx),
            stored,
            onChange: (edit: (d: TransactionDraft) => TransactionDraft) => {
              draft.value = edit(draft.value!)
            },
            onRemoveOverride: () => removed++,
          })
      },
    })
    wrapper = mount(Host, {
      attachTo: document.body,
      global: { plugins: [pinia, [PrimeVue, { theme: { preset: Aura } }]] },
    })
    await settle()
  }
  /** The When part of the saved row `t`, opened for editing. */
  const mountEdit = (t: Transaction) => mountField(draftFromInput(t), 'when', 'field', t)

  /** Types `text` into `inputId` and leaves it, as Tab does. */
  async function typeAndLeave(inputId: string, text: string) {
    const field = input(inputId)
    field.value = text
    field.dispatchEvent(new Event('input', { bubbles: true }))
    field.dispatchEvent(new Event('blur'))
    await settle()
  }
  const reasonUnder = (inputId: string) =>
    document.getElementById(`${inputId}-error`)?.textContent?.trim() ?? null

  it('a new transaction shows now, faint, naming its source', async () => {
    await mountField(newDraft('expense', OPENED))

    expect(input('transaction-date').value).toBe('2026-11-01')
    expect(input('transaction-time').value).toBe('14:32')
    expect(input('transaction-date').className).toContain(DERIVED_CLASS)
    expect(input('transaction-time').className).toContain(DERIVED_CLASS)
    expect(document.querySelector('[title="now"]')).not.toBeNull()
    expect(input('transaction-time').getAttribute('aria-label')).toBe('Time')
    expect(() => button('Reset the date and time')).toThrow()
  })

  it('on the phone the source shows as a line, as Merchant and Category do', async () => {
    await mountField(newDraft('expense', OPENED), 'when', 'line')

    const line = document.getElementById('transaction-date-source')
    expect(line?.textContent?.trim()).toBe('now')
    expect(input('transaction-date').getAttribute('aria-describedby')).toContain(
      'transaction-date-source',
    )
  })

  it('a typed time is no longer derived', async () => {
    await mountField(newDraft('expense', OPENED))

    await typeAndLeave('transaction-time', '905')

    expect(draft.value!.when).toEqual({ value: { day: '2026-11-01', time: '09:05' } })
    expect(input('transaction-time').value).toBe('09:05')
    expect(input('transaction-time').className).not.toContain(DERIVED_CLASS)
    expect(input('transaction-date').className).not.toContain(DERIVED_CLASS)
    expect(document.querySelector('[title="now"]')).toBeNull()

    // No reset Button brings now back (Pavel, 2026-11-03): typing is the way to another time.
    expect(() => button('Reset the date and time')).toThrow()
  })

  it('TZ-01.2 a typed date keeps the time shown', async () => {
    await mountField(newDraft('expense', OPENED))

    await typeAndLeave('transaction-date', '2026-10-15')

    expect(draft.value!.when).toEqual({ value: { day: '2026-10-15', time: '14:32' } })
    expect(input('transaction-date').value).toBe('2026-10-15')
  })

  it('a bad date or time says so under the row and keeps the last good one', async () => {
    await mountField(newDraft('expense', OPENED))

    await typeAndLeave('transaction-time', '25:00')
    expect(reasonUnder('transaction-time')).toBe(NOT_A_TIME)
    expect(input('transaction-time').getAttribute('aria-describedby')).toContain(
      'transaction-time-error',
    )
    expect(input('transaction-time').value).toBe('25:00')
    expect(draft.value!.when).toBeNull()

    await typeAndLeave('transaction-date', 'tomorrow')
    expect(reasonUnder('transaction-date')).toBe(NOT_A_DATE)
    expect(draft.value!.when).toBeNull()
    // The form keeps both, so Save refuses them.
    expect(kept()).toEqual([
      ['transaction-time', '25:00', NOT_A_TIME],
      ['transaction-date', 'tomorrow', NOT_A_DATE],
    ])

    // Typed again, each takes its own back.
    await typeAndLeave('transaction-time', '9:30')
    expect(kept()).toEqual([['transaction-date', 'tomorrow', NOT_A_DATE]])
    await typeAndLeave('transaction-date', '2026-10-31')
    expect(reasonUnder('transaction-date')).toBeNull()
    expect(draft.value!.when).toEqual({ value: { day: '2026-10-31', time: '09:30' } })
    expect(kept()).toEqual([])
  })

  describe('No exact time', () => {
    const DATE_ONLY = 'transaction-date-only'
    const labelOf = (inputId: string) =>
      document.querySelector(`label[for="${inputId}"]`)?.textContent?.trim()

    it('TZ-13.1 ticked, the time goes and the draft has a date only; unticked, the time is back, typed', async () => {
      await mountField(newDraft('expense', OPENED))
      expect(labelOf(DATE_ONLY)).toBe('No exact time')
      expect(input(DATE_ONLY).checked).toBe(false)

      input(DATE_ONLY).click()
      await settle()
      expect(draft.value!.dateOnly).toBe(true)
      expect(input(DATE_ONLY).checked).toBe(true)
      expect(input('transaction-time')).toBeNull()
      expect(input('transaction-date').value).toBe('2026-11-01')

      input(DATE_ONLY).click()
      await settle()
      expect(draft.value!.dateOnly).toBe(false)
      expect(draft.value!.when).toEqual({ value: { day: '2026-11-01', time: '14:32' } })
      expect(input('transaction-time').value).toBe('14:32')
      expect(input('transaction-time').className).not.toContain(DERIVED_CLASS)
    })

    it('TZ-13.2 a saved row with a date only opens ticked, with no time', async () => {
      await mountEdit(
        txn({
          transaction_at: momentFromWall('2026-10-26', '12:00', 'Europe/Berlin'),
          transaction_at_source: 'date',
        }),
      )
      expect(input(DATE_ONLY).checked).toBe(true)
      expect(input('transaction-time')).toBeNull()
      expect(input('transaction-date').value).toBe('2026-10-26')
    })

    it('ticked over a time that does not parse, nothing is left to refuse Save', async () => {
      await mountField(newDraft('expense', OPENED))
      await typeAndLeave('transaction-time', '25:00')
      expect(kept()).toEqual([['transaction-time', '25:00', NOT_A_TIME]])

      input(DATE_ONLY).click()
      await settle()
      expect(kept()).toEqual([])
      expect(reasonUnder('transaction-time')).toBeNull()
    })
  })

  it('shows and reads the time by the clock preference', async () => {
    setDateTimeDisplay({ time: '12h', date: 'system' })
    await mountField(newDraft('expense', OPENED))
    expect(input('transaction-time').value).toBe('02:32 PM')

    await typeAndLeave('transaction-time', '2:45 pm')

    expect(draft.value!.when).toEqual({ value: { day: '2026-11-01', time: '14:45' } })
    expect(input('transaction-time').value).toBe('02:45 PM')
  })

  it('TZ-03.1 TZ-03.2 names the zone of an edited row from elsewhere', async () => {
    const { zone, words } = otherZone(new Date('2026-10-26T10:00:00Z'))
    // 26 Oct, 14:30 in that zone.
    await mountEdit(txn({ transaction_at: momentFromWall('2026-10-26', '14:30', zone) }))

    expect(input('transaction-date').value).toBe('2026-10-26')
    expect(input('transaction-time').value).toBe('14:30')
    expect(input('transaction-date').className).not.toContain(DERIVED_CLASS)
    expect(document.body.textContent).toContain(`${words}, kept as saved`)
    expect(() => button('Reset the date and time')).toThrow()

    // Another day keeps the zone; the note names the offset then.
    await typeAndLeave('transaction-date', '2026-10-25')
    expect(draft.value!.zone).toBe(zone)
    expect(resolveDraft(draft.value!, ctx).moment).toEqual(momentFromWall('2026-10-25', '14:30', zone))
    expect(document.body.textContent).toContain(`${words}, kept as saved`)
  })

  it("TZ-03.1 an edited row from the device's zone names none", async () => {
    await mountEdit(txn({ transaction_at: momentFromWall('2026-10-26', '14:30', deviceZone()) }))

    expect(document.body.textContent).not.toContain('kept as saved')
  })

  it('TZ-14.3 a row saved in the hour a fall-back repeats keeps the offset it was saved at', async () => {
    expect(deviceZone()).not.toBe('Europe/Lisbon')
    // 01:30 on 25 Oct happens twice in Lisbon: first at +01:00 (summer time), then at +00:00.
    // Worked out again from the wall clock, it is the second; the row was saved at the first.
    const saved = txn({
      transaction_at: localMoment('2026-10-25T01:30:00.000+01:00', 'Europe/Lisbon'),
    })
    await mountEdit(saved)

    expect(input('transaction-time').value).toBe('01:30')
    expect(document.body.textContent).toContain('Lisbon time (UTC+1), kept as saved')

    // Another day: the offset of that day's wall clock.
    await typeAndLeave('transaction-date', '2026-10-26')
    expect(document.body.textContent).toContain('Lisbon time (UTC), kept as saved')
  })

  it('the date shows as ISO 8601 whatever the date setting', async () => {
    setDateTimeDisplay({ time: '24h', date: 'day-first' })
    await mountEdit(txn())

    expect(input('transaction-date').value).toBe('2026-10-26')
    await typeAndLeave('transaction-date', '2026-10-5')
    expect(input('transaction-date').value).toBe('2026-10-05')
  })

  it('accounted for: the day, and Remove', async () => {
    await mountField(setOverride(newDraft('expense', OPENED), '2026-11-03'), 'override')

    expect(input('transaction-override').value).toBe('2026-11-03')
    await typeAndLeave('transaction-override', '2026-11-04')
    expect(draft.value!.overrideDay).toBe('2026-11-04')

    const remove = button('Not accounted for another day')
    expect(remove.textContent?.trim()).toBe('Remove')
    remove.click()
    await settle()
    expect(draft.value!.overrideDay).toBeNull()
    expect(removed).toBe(1)
  })

  it('TZ-06.1 an emptied override is none; a bad one keeps the last good day', async () => {
    await mountField(setOverride(newDraft('expense', OPENED), '2026-11-03'), 'override')

    await typeAndLeave('transaction-override', '2026-11-31')
    expect(reasonUnder('transaction-override')).toBe(NOT_A_DATE)
    expect(draft.value!.overrideDay).toBe('2026-11-03')
    expect(kept()).toEqual([['transaction-override', '2026-11-31', NOT_A_DATE]])

    await typeAndLeave('transaction-override', '')
    expect(reasonUnder('transaction-override')).toBeNull()
    expect(draft.value!.overrideDay).toBeNull()
    expect(kept()).toEqual([])
  })
})
