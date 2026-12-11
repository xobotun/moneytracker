import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { mount, type VueWrapper } from '@vue/test-utils'
import { createPinia, setActivePinia, type Pinia } from 'pinia'
import PrimeVue from 'primevue/config'
import Aura from '@primevue/themes/aura'
import { held } from '@/components/budgets/__tests__/dbInitMock'
import { settle, stubBrowser } from '@/components/tags/__tests__/dom'
import { DERIVED_CLASS } from '@/components/derived'
import type { Database } from '@/db/Database'
import { localMoment, momentAt } from '@/db/LocalMoment'
import { moneyAmount } from '@/db/MoneyAmount'
import { SyncedSettingsRepository } from '@/db/repositories/SyncedSettingsRepository'
import { TagsRepository } from '@/db/repositories/TagsRepository'
import { TransactionsRepository } from '@/db/repositories/TransactionsRepository'
import { AccountsRepository } from '@/db/repositories/AccountsRepository'
import { HOME_ZONE, deviceZone } from '@/db/SyncedSettingKey'
import { primeIcon } from '@/icons/sets'
import { useTimeSettingsStore } from '@/stores/timeSettings'
import { newMigratedDb } from '@/sync/__tests__/helpers'
import { zoneName } from '@/format/zoneName'
import { zoneNote } from '@/transactions/entryInput'
import HomeZoneSetting from '../HomeZoneSetting.vue'
import ZonePicker from '../ZonePicker.vue'

vi.mock('@/db/init', async () => (await import('@/components/budgets/__tests__/dbInitMock')).dbInit)

// Settings' home time zone (TZ-16.4, stories-build design §8.1): the shared zone picker over the
// synced setting. Every pick is stored, "This device's zone" included; nothing clears it; an unset
// and a seeded zone are drawn derived.

describe('HomeZoneSetting', () => {
  let db: Database
  let repo: SyncedSettingsRepository
  let pinia: Pinia
  let wrapper: VueWrapper | null = null

  beforeEach(async () => {
    stubBrowser()
    db = await newMigratedDb()
    repo = new SyncedSettingsRepository(db)
    held.db = db
    held.syncedSettings = repo
    held.transactions = new TransactionsRepository(db)
    pinia = createPinia()
    setActivePinia(pinia)
  })
  afterEach(async () => {
    wrapper?.unmount()
    wrapper = null
    held.db = null
    held.syncedSettings = null
    held.transactions = null
    vi.unstubAllGlobals()
    document.body.innerHTML = ''
    await db.close()
  })

  async function mountSetting() {
    await useTimeSettingsStore().hydrate()
    wrapper = mount(HomeZoneSetting, {
      attachTo: document.body,
      global: { plugins: [pinia, [PrimeVue, { theme: { preset: Aura } }]] },
    })
    await settle()
  }
  const shownEl = () => document.querySelector('[data-zone-shown]')!
  const shown = () => (shownEl().textContent ?? '').trim()
  const derived = () => shownEl().classList.contains(DERIVED_CLASS)
  const title = () => shownEl().closest('[title]')?.getAttribute('title') ?? null
  const OPTION = '.p-select-overlay [role=option]:not(.p-select-option-group)'
  const options = () =>
    [...document.querySelectorAll<HTMLElement>(OPTION)].map((o) => (o.textContent ?? '').trim())
  async function open() {
    ;(document.getElementById('home-zone')!.closest('.p-select') as HTMLElement).click()
    await settle()
  }
  async function pick(label: string) {
    const option = [...document.querySelectorAll<HTMLElement>(OPTION)].find(
      (o) => (o.textContent ?? '').trim() === label,
    )
    if (!option) throw new Error(`no option "${label}"`)
    option.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }))
    await settle()
  }
  const now = (zone: string) => zoneNote(momentAt(new Date(), zone))

  it('TZ-16.4 is labelled "Home time zone", with its help', async () => {
    await mountSetting()
    const label = document.querySelector('label[for="home-zone"]')!
    expect(label.textContent?.trim()).toBe('Home time zone')
    expect(document.getElementById('home-zone-hint')?.textContent?.trim()).toBe(
      'Statements are read in this zone when nothing else tells. The same on all your devices.',
    )
  })

  it("TZ-16.4 TZ-16.2 with no home zone it shows this device's zone, faint, saying none is set yet", async () => {
    await mountSetting()
    expect(shown()).toBe(now(deviceZone()!))
    expect(derived()).toBe(true)
    expect(title()).toBe("This device's zone: no home zone is set yet")
    expect(await repo.get(HOME_ZONE)).toBeNull()
  })

  it('TZ-16.4 TZ-16.5 a seeded home zone is faint, taken from the first device that synced', async () => {
    await repo.seed(HOME_ZONE, 'Asia/Tokyo')
    await mountSetting()
    expect(shown()).toBe('Tokyo time (UTC+9)')
    expect(derived()).toBe(true)
    expect(title()).toBe('Taken from the first device that synced')
  })

  it('TZ-16.4 a pick sets the synced setting, typed; "This device\'s zone" is stored by its name', async () => {
    await repo.seed(HOME_ZONE, 'Asia/Tokyo')
    await mountSetting()
    await open()
    await pick(options()[0]!) // "This device's zone (…)"
    expect(await repo.get(HOME_ZONE)).toEqual({ value: deviceZone(), seeded: false })
    expect(shown()).toBe(now(deviceZone()!))
    expect(derived()).toBe(false)
    expect(title()).toBeNull()

    await open()
    await pick('Tbilisi (UTC+4)')
    expect(await repo.get(HOME_ZONE)).toEqual({ value: 'Asia/Tbilisi', seeded: false })
    expect(shown()).toBe('Tbilisi time (UTC+4)')
  })

  it('TZ-16.4 TXN-10.14 "UTC+3" is stored as Etc/GMT-3 and shown as "UTC+3 time"', async () => {
    await mountSetting()
    await open()
    await pick('UTC+3')
    expect(await repo.get(HOME_ZONE)).toEqual({ value: 'Etc/GMT-3', seeded: false })
    expect(shown()).toBe('UTC+3 time')
  })

  it('TZ-16.4 TXN-10.14 UTC−12 and UTC+14 are stored as Etc/GMT+12 and Etc/GMT-14 and read back with the true sign; a stored one shows so', async () => {
    await repo.set(HOME_ZONE, 'Etc/GMT+12')
    await mountSetting()
    expect(shown()).toBe('UTC−12 time')
    await open()
    await pick('UTC+14')
    expect(await repo.get(HOME_ZONE)).toEqual({ value: 'Etc/GMT-14', seeded: false })
    expect(shown()).toBe('UTC+14 time')
    await open()
    await pick('UTC−12')
    expect(await repo.get(HOME_ZONE)).toEqual({ value: 'Etc/GMT+12', seeded: false })
    expect(shown()).toBe('UTC−12 time')
    expect(document.body.textContent).not.toMatch(/GMT[+-]/)
    // A half-hour place keeps its half hour.
    await open()
    const india = (Intl as unknown as { supportedValuesOf: (k: 'timeZone') => string[] })
      .supportedValuesOf('timeZone')
      .find((z) => /Calcutta|Kolkata/.test(z))!
    await pick(`${zoneName(india)} (UTC+5:30)`)
    expect(await repo.get(HOME_ZONE)).toEqual({ value: india, seeded: false })
    expect(shown()).toBe(`${zoneName(india)} time (UTC+5:30)`)
  })

  it('TZ-16.4 TZ-16.5 after a sync merged another home zone the control shows it, typed once it is a pick', async () => {
    await repo.seed(HOME_ZONE, 'Asia/Tokyo')
    await mountSetting()
    expect(shown()).toBe('Tokyo time (UTC+9)')
    expect(derived()).toBe(true)
    // Another device's pick arrives with a merge; the store reads it again.
    await repo.set(HOME_ZONE, 'Asia/Tbilisi')
    await useTimeSettingsStore().hydrate()
    await settle()
    expect(shown()).toBe('Tbilisi time (UTC+4)')
    expect(derived()).toBe(false)
    expect(title()).toBeNull()
  })

  it('TZ-16.4 TXN-10.12 is the shared zone picker: the zones of the most rows lead its frequent group', async () => {
    vi.spyOn(held.transactions!, 'zoneCounts').mockResolvedValue([
      { zone: 'Europe/Lisbon', count: 9 },
      { zone: 'Asia/Tokyo', count: 4 },
    ])
    await mountSetting()
    expect(wrapper!.findComponent(ZonePicker).exists()).toBe(true)
    await open()
    const texts = options()
    const start = texts.findIndex((t) => t.startsWith("This device's zone")) + 1
    expect(texts.slice(start, start + 2).map((t) => t.replace(/ \(.*$/, ''))).toEqual([
      'Lisbon',
      'Tokyo',
    ])
  })

  it('TZ-16.4 TZ-16.1 offers no empty choice: every option is a zone, and nothing clears it', async () => {
    await repo.set(HOME_ZONE, 'Asia/Tbilisi')
    await mountSetting()
    expect(document.querySelector('.p-select-clear-icon')).toBeNull()
    await open()
    expect(options().length).toBeGreaterThan(27)
    expect(options().every((o) => o !== '' && !/none|no zone|clear/i.test(o))).toBe(true)
  })

  it('TZ-16.4 TZ-16.3 a pick rewrites no stored row', async () => {
    const account = await new AccountsRepository(db).create({
      name: 'Cash',
      balance: moneyAmount(0, 2, 'EUR'),
      tags: [],
      colour: '#336699',
      icon: primeIcon('wallet'),
      grouping_id: null,
    })
    const category = (await new TagsRepository(db).create({ kind: 'category', name: 'Food' })).id
    const amount = moneyAmount(1250, 2, 'EUR')
    const row = await held.transactions!.create({
      account_id__from: account.id,
      account_id__to: null,
      amount__from: amount,
      amount__to: amount,
      transaction_at: localMoment('2026-01-14T18:00:00.000+01:00', 'Europe/Berlin'),
      date_override: null,
      tags: [],
      categories: [{ category_id: category, amount__from: amount, amount__to: amount }],
      location_lat: null,
      location_lon: null,
      location_id: null,
    })
    await mountSetting()
    await open()
    await pick('Tbilisi (UTC+4)')
    expect(await held.transactions!.findById(row.id)).toEqual(row)
  })
})
