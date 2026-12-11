import { describe, it, expect, afterEach, vi } from 'vitest'
import statementCsv from './fixtures/journey-statement.csv?raw'
import { startJourney, type Journey } from '@/test-utils/journey'
import { aheadZone, atRunZone, dayIn, otherZone } from '@/test-utils/zones'
import { held } from '@/components/budgets/__tests__/dbInitMock'
import { getBudgetRepositories } from '@/budgets/init'
import { CALENDAR_MONTH, EUR, settings } from '@/budgets/__tests__/fixtures'
import { allOf, tagCondition } from '@/components/budgets/__tests__/harness'
import { localMoment, momentAt, type LocalMoment } from '@/db/LocalMoment'
import { moneyAmount, type MoneyAmount } from '@/db/MoneyAmount'
import type { ShortId } from '@/db/shortId'
import { HOME_ZONE } from '@/db/SyncedSettingKey'
import type { TagDetailValues } from '@/db/types'
import type { TransactionCreateInput } from '@/db/repositories/TransactionsRepository'
import { formatMoney } from '@/format/currency'
import { formatDayHeader } from '@/format/date'
import { settle } from '@/components/tags/__tests__/dom'
import { useAccountsStore } from '@/stores/accounts'
import { useTagsStore } from '@/stores/tags'
import { SyncedSettingsRepository } from '@/db/repositories/SyncedSettingsRepository'

vi.mock('@/db/init', async () => (await import('@/components/budgets/__tests__/dbInitMock')).dbInit)

// The cross-zone cases docs/stories/coverage/time-zones.md lists as untested or partly tested,
// driven through the pages over a real database. Rows of another zone are written through the
// repositories with an explicit zone, as an import or another device writes them (the zone picker
// is parked). Each journey pins what the app does today. The device's zone is the run's (Berlin,
// or MT_TEST_TZ); a row "from a zone ahead" takes its zone from `aheadZone`.

/** The first import journey loads chunks (about 2.6 s alone); a gate under load needs headroom over vitest's 5 s. */
const JOURNEY_TIMEOUT = 20_000
const TBILISI = 'Asia/Tbilisi'
const eur = (cents: number) => moneyAmount(cents, 2, 'EUR')
const gel = (cents: number) => moneyAmount(cents, 2, 'GEL')
/** An amount as a page writes it, whitespace collapsed as `pageText` collapses it. */
const shown = (m: MoneyAmount) => formatMoney(m).replace(/\s+/g, ' ')

const NO_DETAILS: TagDetailValues = {
  address: null,
  position: null,
  merchant_id: null,
  radius_metres: null,
  auto_match: null,
  is_online: null,
  default_category_id: null,
  start_date: null,
  end_date: null,
  currency: null,
}

interface Entry {
  from?: ShortId | null
  to?: ShortId | null
  amountFrom: MoneyAmount
  amountTo?: MoneyAmount
  at: LocalMoment
  category: ShortId
  override?: string | null
  journey?: ShortId | null
  source?: 'typed' | 'now' | null
}

function entry(e: Entry): TransactionCreateInput {
  const amountTo = e.amountTo ?? e.amountFrom
  return {
    account_id__from: e.from ?? null,
    account_id__to: e.to ?? null,
    amount__from: e.amountFrom,
    amount__to: amountTo,
    transaction_at: e.at,
    // "Accounted for another day": that day at the row's own wall time and zone (TZ-06.1); no clock
    // change lies between the days these journeys use.
    date_override: e.override
      ? localMoment(`${e.override}${e.at.local.slice(10)}`, e.at.zone)
      : null,
    tags: [],
    categories: [{ category_id: e.category, amount__from: e.amountFrom, amount__to: amountTo }],
    location_lat: null,
    location_lon: null,
    location_id: null,
    journey_id: e.journey ?? null,
    transaction_at_source: e.source ?? null,
  }
}

const category = async (name: string) => (await held.tags!.create({ kind: 'category', name })).id

describe('the cross-zone journeys', () => {
  let j: Journey | null = null
  afterEach(async () => {
    await j?.unmount()
    j = null
  })

  it(
    'TZ-05.5 a transfer made in Tbilisi sits under one day and time in both accounts',
    async () => {
      j = await startJourney({ now: '2026-01-20T11:00:00Z' })
      const revolut = await j.seed.account({ name: 'Revolut EUR', currency: 'EUR' })
      const cash = await j.seed.account({ name: 'Cash GEL', currency: 'GEL', is_cash: true })
      const atm = await category('Cash withdrawal')
      // An ATM withdrawal at 01:00 on 15 Jan in Tbilisi (21:00 UTC, 22:00 in Berlin, on 14 Jan).
      await j.seed.transaction(
        entry({
          from: revolut.id,
          to: cash.id,
          amountFrom: eur(2000),
          amountTo: gel(6000),
          at: localMoment('2026-01-15T01:00:00.000+04:00', TBILISI),
          category: atm,
        }),
      )
      for (const account of [revolut, cash]) {
        await j.goTo(`/transactions?account=${account.id}`)
        const rows = j.rowsUnder('2026-01-15')
        expect(rows).toHaveLength(1)
        expect(rows[0]).toContain('01:00')
        expect(rows[0]).toContain(
          `= balance ${account === revolut ? '−' + shown(eur(2000)) : shown(gel(6000))}`,
        )
        expect(() => j!.rowsUnder('2026-01-14')).toThrow(/no day/)
      }
    },
    JOURNEY_TIMEOUT,
  )

  describe('a budget and its period edges', () => {
    /** A Food budget over calendar months from 1 Jan 2026; its id. */
    async function foodBudget(food: ShortId): Promise<ShortId> {
      const repos = getBudgetRepositories()
      const month = (await repos.periods.create('Calendar month', '2020-01-01', CALENDAR_MONTH)).id
      return (
        await repos.budgets.create(
          { name: 'Food', colour: null, icon: null },
          '2026-01-01',
          settings({ rule: allOf(tagCondition(food)), limit: EUR(700), period_id: month }),
        )
      ).id
    }

    it(
      'TZ-07.2 of two purchases near midnight the earlier instant counts in the later month',
      async () => {
        j = await startJourney({ now: '2026-02-14T11:00:00Z', path: '/tags' })
        const wallet = await j.seed.account({ name: 'Wallet', currency: 'EUR' })
        const food = await category('Food')
        // 23:30 on 31 Jan in Berlin is 22:30 UTC; 00:30 on 1 Feb in Tbilisi is 20:30 UTC on 31 Jan.
        await j.seed.transaction(
          entry({
            from: wallet.id,
            amountFrom: eur(1200),
            at: localMoment('2026-01-31T23:30:00.000+01:00', 'Europe/Berlin'),
            category: food,
          }),
        )
        await j.seed.transaction(
          entry({
            from: wallet.id,
            amountFrom: eur(800),
            at: localMoment('2026-02-01T00:30:00.000+04:00', TBILISI),
            category: food,
          }),
        )
        const budget = await foodBudget(food)
        const header = (day: string) => formatDayHeader(day, '2026-02-14')

        await j.goTo(`/budgets/${budget}?date=2026-01-15`)
        await j.waitForText(header('2026-01-31'))
        expect(j.rowsUnder(header('2026-01-31'))).toHaveLength(1)
        expect(j.rowsUnder(header('2026-01-31'))[0]).toContain(shown(eur(1200)))
        expect(() => j!.rowsUnder(header('2026-02-01'))).toThrow(/no day/)

        await j.goTo(`/budgets/${budget}?date=2026-02-10`)
        await j.waitForText(header('2026-02-01')) // the page before may still be drawn
        expect(j.rowsUnder(header('2026-02-01'))).toHaveLength(1)
        expect(j.rowsUnder(header('2026-02-01'))[0]).toContain(shown(eur(800)))
        expect(() => j!.rowsUnder(header('2026-01-31'))).toThrow(/no day/)
      },
      JOURNEY_TIMEOUT,
    )

    it(
      "TZ-09.3 a Tbilisi row on a journey's last day counts in its period, a Berlin one the day after does not",
      async () => {
        j = await startJourney({ now: '2026-01-20T11:00:00Z', path: '/tags' })
        const wallet = await j.seed.account({ name: 'Wallet', currency: 'EUR' })
        const food = await category('Food')
        const georgia = (
          await held.tags!.create({
            kind: 'journey',
            name: 'Georgia 2026',
            details: { ...NO_DETAILS, start_date: '2026-01-10', end_date: '2026-01-15' },
          })
        ).id
        // The sandwich: 01:00 on 15 Jan in Tbilisi (22:00 on 14 Jan in Berlin).
        await j.seed.transaction(
          entry({
            from: wallet.id,
            amountFrom: eur(600),
            at: localMoment('2026-01-15T01:00:00.000+04:00', TBILISI),
            category: food,
          }),
        )
        // The breakfast: 09:00 on 16 Jan in Berlin, a day after the journey.
        await j.seed.transaction(
          entry({
            from: wallet.id,
            amountFrom: eur(900),
            at: localMoment('2026-01-16T09:00:00.000+01:00', 'Europe/Berlin'),
            category: food,
          }),
        )
        const repos = getBudgetRepositories()
        const period = (
          await repos.periods.create('Georgia 2026', '2020-01-01', {
            kind: 'journey',
            journey_id: georgia,
          })
        ).id
        const budget = (
          await repos.budgets.create(
            { name: 'Georgia 2026', colour: null, icon: null },
            '2026-01-01',
            settings({ rule: allOf(tagCondition(food)), limit: EUR(300), period_id: period }),
          )
        ).id
        await j.goTo(`/budgets/${budget}?date=2026-01-12`)
        j.see('Georgia 2026')
        const header = (day: string) => formatDayHeader(day, '2026-01-20')
        expect(j.rowsUnder(header('2026-01-15'))[0]).toContain(shown(eur(600)))
        expect(() => j!.rowsUnder(header('2026-01-16'))).toThrow(/no day/)
      },
      JOURNEY_TIMEOUT,
    )
  })

  // A row from a zone ahead of the device's: an hour before the run zone's midnight on 14 Jan,
  // the zone is already on 15 Jan. A run at UTC+14 (Pacific/Kiritimati) has no zone ahead, so
  // these journeys skip there; a skip counts as a pass in scripts/test-zones.mjs.
  describe('a row from a zone ahead of the device', () => {
    const lateEvening = atRunZone('2026-01-14', '23:00')
    const ahead = aheadZone(lateEvening)
    const runZone = Intl.DateTimeFormat().resolvedOptions().timeZone
    const BERLIN = 'Europe/Berlin'

    /** Joint EUR, holding 100.00 since the 2nd; the day the row sits on is the zone's, one day after the device's. */
    async function jointWith100(journey: Journey) {
      const joint = await journey.seed.account({ name: 'Joint EUR', currency: 'EUR' })
      await journey.seed.correction({
        account_id: joint.id,
        balance: eur(10000),
        corrected_at: localMoment('2026-01-02T09:00:00.000+01:00', BERLIN),
      })
      return joint
    }

    it.skipIf(ahead === null)(
      'TZ-04.6 a row that has happened but is dated after the device\'s today waits in the Future block and out of "Up to today" until midnight',
      async () => {
        j = await startJourney({ now: lateEvening.toISOString() })
        const joint = await jointWith100(j)
        const food = await category('Food')
        // The sandwich, 6.00 from Joint EUR, recorded by a phone in the zone ahead at this very moment.
        const sandwich = momentAt(lateEvening, ahead!)
        expect(sandwich.local.slice(0, 10)).toBe('2026-01-15')
        await j.seed.transaction(
          entry({ from: joint.id, amountFrom: eur(600), at: sandwich, category: food }),
        )
        await j.goTo('/accounts')
        j.see(shown(eur(10000)))
        j.notSee(shown(eur(9400)))

        await j.goTo('/transactions')
        j.see('Future transactions · 1')
        j.see('15 Jan')
        expect(() => j!.rowsUnder('2026-01-15')).toThrow(/no day/) // folded
        await j.click('Future transactions · 1 15 Jan')
        // Drawn in full: category, the row's own time in the zone ahead, account and the signed amount.
        const unfolded = j.rowsUnder('2026-01-15')
        expect(unfolded).toHaveLength(1)
        const wall = sandwich.local.slice(11, 16)
        for (const part of ['Food', wall, 'Joint EUR', '\u2212' + shown(eur(600))]) {
          expect(unfolded[0]).toContain(part)
        }

        // The device's own midnight passes and the page is shown again: the row's day is today.
        await j.goTo('/accounts')
        vi.setSystemTime(new Date(lateEvening.getTime() + 2 * 3_600_000))
        document.dispatchEvent(new Event('visibilitychange'))
        await settle()
        j.see(shown(eur(9400)))
        await j.goTo('/transactions')
        j.notSee('Future transactions')
      },
      JOURNEY_TIMEOUT,
    )

    it.skipIf(ahead === null)(
      'TZ-04.5 "Up to today" follows the day each row happened at, whatever day it is accounted for',
      async () => {
        j = await startJourney({ now: lateEvening.toISOString() })
        const joint = await jointWith100(j)
        const rent = await category('Rent')
        // Rent paid yesterday here and accounted for next month: it has happened, so it counts.
        await j.seed.transaction(
          entry({
            from: joint.id,
            amountFrom: eur(8000),
            at: momentAt(atRunZone('2026-01-13', '09:00'), runZone),
            category: rent,
            override: '2026-02-01',
          }),
        )
        // A purchase of the zone ahead, accounted for today: its own day is tomorrow, so it does not.
        await j.seed.transaction(
          entry({
            from: joint.id,
            amountFrom: eur(400),
            at: momentAt(lateEvening, ahead!),
            category: rent,
            override: dayIn(undefined, lateEvening),
          }),
        )
        await j.goTo('/accounts')
        j.see(shown(eur(2000)))
        j.notSee(shown(eur(1600)))
        // The balance cache counts every live row, those after today included (what a decision reads).
        await useAccountsStore().load()
        const cached = (await held.accounts!.list()).find((a) => a.id === joint.id)!.balance
        expect(shown(cached)).toBe(shown(eur(1600)))
      },
      JOURNEY_TIMEOUT,
    )
  })

  describe('an invented statement dropped on the Import page', () => {
    /**
     * Georgia 2026 runs from 10 Jan to `journeyEnd`; one row of it, from Tbilisi, has no time
     * source (so only the journey, never the "typed within 36 hours" rule, can give its zone).
     * The statement's one line is "14 Jan 22:00:00" in the file's zone, Berlin. Drops the file,
     * answers its account, imports, and gives the transaction the import wrote.
     */
    async function importLine(journey: Journey, journeyEnd: string, homeZone = 'Europe/Berlin') {
      const revolut = await journey.seed.account({ name: 'Revolut EUR', currency: 'EUR' })
      const groceries = await category('Groceries')
      await held.tags!.create({
        kind: 'merchant',
        name: 'Lidl',
        details: { ...NO_DETAILS, default_category_id: groceries },
      })
      const georgia = (
        await held.tags!.create({
          kind: 'journey',
          name: 'Georgia 2026',
          details: { ...NO_DETAILS, start_date: '2026-01-10', end_date: journeyEnd },
        })
      ).id
      // A row of the journey, 31 hours before the line.
      await journey.seed.transaction(
        entry({
          from: revolut.id,
          amountFrom: eur(450),
          at: localMoment('2026-01-13T18:00:00.000+04:00', TBILISI),
          category: groceries,
          journey: georgia,
          source: null,
        }),
      )
      await useTagsStore().load() // the journey and the merchant were made after the page read the tags
      // The statement's wall clocks are Berlin's: the home zone, whatever the device's zone is.
      await held.syncedSettings!.set(HOME_ZONE, homeZone)
      await journey.goTo('/import')
      await journey.waitFor('[data-testid=import-picker]')
      const picker = document.querySelector<HTMLInputElement>('[data-testid=import-picker]')!
      Object.defineProperty(picker, 'files', {
        value: [new File([statementCsv], 'journey-statement.csv', { type: 'text/csv' })],
        configurable: true,
      })
      picker.dispatchEvent(new Event('change'))
      await settle()
      // The file is read asynchronously: wait for its question rather than guess how long it takes.
      await journey.waitForField('Account in the app')
      await journey.choose('Account in the app', 'Revolut EUR')
      await journey.click('Review 1 line')
      await journey.click('Import all as is')
      await journey.click('Import 1 line')
      journey.see('Imported 1 line from 1 file')
      const written = (await held.transactions!.list()).filter(
        (t) => t.transaction_at_source === 'bank',
      )
      expect(written).toHaveLength(1)
      return written[0]!
    }

    it(
      "TZ-12.5 a line on the journey's last day in the statement's zone lands in the journey's zone, on the day after it",
      async () => {
        j = await startJourney({ now: '2026-01-20T11:00:00Z', path: '/tags' })
        const written = await importLine(j, '2026-01-14')
        // 22:00 on 14 Jan in Berlin is 01:00 on 15 Jan in Tbilisi: the journey covers it by Berlin's day.
        expect(written.transaction_at).toEqual(
          localMoment('2026-01-15T01:00:00.000+04:00', TBILISI),
        )
      },
      JOURNEY_TIMEOUT,
    )

    it(
      "TZ-12.5 a line the day after the journey ended in the statement's zone keeps the statement's zone",
      async () => {
        j = await startJourney({ now: '2026-01-20T11:00:00Z', path: '/tags' })
        const written = await importLine(j, '2026-01-13')
        expect(written.transaction_at).toEqual(
          localMoment('2026-01-14T22:00:00.000+01:00', 'Europe/Berlin'),
        )
      },
      JOURNEY_TIMEOUT,
    )
    it(
      "TZ-11.1 TZ-16.1 a home zone other than Berlin is the zone a statement's lines are read in",
      async () => {
        // A zone whose offset differs from the run's, whatever zone the run is in.
        const home = otherZone(new Date('2026-01-14T21:00:00Z')).zone
        j = await startJourney({ now: '2026-01-20T11:00:00Z', path: '/tags' })
        // The journey ended before the line, so only the home zone can decide the line's zone.
        const written = await importLine(j, '2026-01-13', home)
        expect(written.transaction_at.zone).toBe(home)
        expect(written.transaction_at.local.slice(0, 19)).toBe('2026-01-14T22:00:00')
      },
      JOURNEY_TIMEOUT,
    )
  })

  it('TZ-16.1 startJourney reads the stored home zone, as main.ts does at the start', async () => {
    const read = vi.spyOn(SyncedSettingsRepository.prototype, 'get')
    try {
      j = await startJourney()
      expect(read).toHaveBeenCalledWith(HOME_ZONE)
      expect(held.syncedSettings).not.toBeNull()
    } finally {
      read.mockRestore()
    }
  })
})
