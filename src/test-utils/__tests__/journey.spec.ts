import { describe, it, expect, afterEach, vi, type MockInstance } from 'vitest'
import { startJourney, type Journey } from '../journey'
import { held } from '@/components/budgets/__tests__/dbInitMock'
import { pageText, settle } from '@/components/tags/__tests__/dom'
import { installSelectEscape } from '@/composables/selectEscape'
import { getBudgetRepositories } from '@/budgets/init'
import { CALENDAR_MONTH, EUR, settings } from '@/budgets/__tests__/fixtures'
import { allOf, tagCondition } from '@/components/budgets/__tests__/harness'
import { Database } from '@/db/Database'
import { localMoment } from '@/db/LocalMoment'
import { moneyAmount } from '@/db/MoneyAmount'
import { formatMoney } from '@/format/currency'
import type { ShortId } from '@/db/shortId'
import type { TransactionCreateInput } from '@/db/repositories/TransactionsRepository'
import { formatDayHeader, effectiveClock, pickerDateFormat } from '@/format/date'

vi.mock('@/db/init', async () => (await import('@/components/budgets/__tests__/dbInitMock')).dbInit)

describe('the journey helper', { timeout: 20_000 }, () => {
  let j: Journey | null = null
  afterEach(async () => {
    await j?.unmount()
    j = null
  })

  it('opens a page by its address and sees its title', async () => {
    j = await startJourney()
    await j.goTo('/accounts')
    j.see('Accounts')
    j.notSee('Budgets are not on this page at all')
    expect(() => j!.see('A text no page shows')).toThrow(/A text no page shows/)
  })

  it('click, fill and choose drive a dialog', async () => {
    j = await startJourney()
    const food = await held.tags!.create({ kind: 'category', name: 'Food' })
    await j.goTo('/tags')
    await j.click('Add category')
    await j.fill('Name', 'Restaurants')
    await j.choose('Under', 'Food')
    await j.click('Add category')
    const tags = await held.tags!.list()
    expect(tags.find((t) => t.name === 'Restaurants')?.parent_id).toBe(food.id)
  })

  it('APP-08.5 a second journey starts clean: no account, no Escape listener left, one Escape closes a dialog once', async () => {
    // The Select-Escape listeners now on the document: added minus removed.
    const added = vi.spyOn(document, 'addEventListener')
    const removed = vi.spyOn(document, 'removeEventListener')
    const capturing = (spy: typeof added) =>
      spy.mock.calls.filter(
        ([type, fn, options]) =>
          type === 'keydown' && options === true && (fn as { name?: string }).name === 'onKeydown', // selectEscape.ts's handler
      ).length
    const listening = () => capturing(added) - capturing(removed)
    const before = listening()
    const first = await startJourney()
    expect(listening()).toBe(before + 1)
    await first.seed.account({ name: 'Wallet', currency: 'EUR' })
    await first.goTo('/accounts')
    first.see('Wallet')
    await first.unmount()
    expect(listening()).toBe(before)

    j = await startJourney({ path: '/accounts' })
    await settle()
    j.notSee('Wallet')
    expect(await held.accounts!.list()).toEqual([])

    await j.goTo('/tags')
    await j.click('Add your first category')
    expect(document.querySelectorAll('[role=dialog]').length).toBe(1)
    const combobox = document.getElementById('tag-parent') as HTMLElement
    const keydown = () =>
      combobox.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', bubbles: true }),
      )
    const heard = vi.fn()
    document.addEventListener('keydown', heard)
    keydown()
    document.removeEventListener('keydown', heard)
    // The one listener re-sends one Escape to the document (plus the original's own capture stop).
    expect(heard).toHaveBeenCalledTimes(1)
    added.mockRestore()
    removed.mockRestore()
    // The dialog leaves on the next animation frame.
    await vi.waitFor(() => expect(document.querySelectorAll('[role=dialog]').length).toBe(0))
    expect(pageText()).not.toContain('Discard your changes?')
  })
  describe('a journey that ends badly leaves nothing behind', () => {
    /** The app-wide keydown listeners now on the document (added minus removed). */
    function listenerCount() {
      const count = (spy: typeof added) =>
        spy.mock.calls.filter(
          ([type, fn, options]) =>
            type === 'keydown' &&
            options === true &&
            (fn as { name?: string }).name === 'onKeydown', // selectEscape.ts's handler
        ).length
      return () => count(added) - count(removed)
    }
    let added: MockInstance<typeof document.addEventListener>
    let removed: MockInstance<typeof document.removeEventListener>

    it('APP-08.5 a journey that throws midway: unmount still stops the app-wide work, and the next starts clean', async () => {
      added = vi.spyOn(document, 'addEventListener')
      removed = vi.spyOn(document, 'removeEventListener')
      const listening = listenerCount()
      const before = listening()
      const first = await startJourney({ now: '2031-05-05T10:00:00Z' })
      await first.seed.account({ name: 'Wallet', currency: 'EUR' })
      await first.goTo('/accounts?half=done')
      let thrown: unknown = null
      try {
        await first.click('A button no page has') // the journey fails here
      } catch (e) {
        thrown = e
      } finally {
        await first.unmount()
      }
      expect(String(thrown)).toContain('A button no page has')
      expect(listening()).toBe(before) // startAppWide's stop ran
      expect(document.body.innerHTML).toBe('')
      expect(held.db).toBeNull()
      expect(held.stagingDb).toBeNull()
      added.mockRestore()
      removed.mockRestore()
      // From a known zero, whatever ran before: a fresh install adds the listener only when no
      // earlier install is left over.
      const probe = vi.spyOn(document, 'addEventListener')
      const stopProbe = installSelectEscape()
      expect(
        probe.mock.calls.filter(
          ([type, fn, options]) =>
            type === 'keydown' &&
            options === true &&
            (fn as { name?: string }).name === 'onKeydown',
        ),
      ).toHaveLength(1)
      stopProbe()
      probe.mockRestore()

      j = await startJourney()
      expect(j.address()).toBe('/transactions') // the default start ('/' redirects), not the first one's address
      expect(await held.accounts!.list()).toEqual([])
      expect(new Date().toISOString().slice(0, 10)).toBe('2026-11-14') // not 2031
    })

    it('a Date set in one journey does not leak into the next, nor after the last', async () => {
      const first = await startJourney({ now: '2040-01-01T00:00:00Z' })
      expect(new Date().getUTCFullYear()).toBe(2040)
      await first.unmount()
      expect(new Date().getUTCFullYear()).toBeGreaterThanOrEqual(2026)
      expect(new Date().toISOString()).not.toMatch(/^2040/)
      expect(vi.isFakeTimers()).toBe(false)

      j = await startJourney()
      expect(new Date().toISOString().slice(0, 10)).toBe('2026-11-14')
    })

    it('a journey that changed the address leaves the next at its own start address', async () => {
      const first = await startJourney({ path: '/accounts' })
      await first.goTo('/tags')
      expect(first.address()).toBe('/tags')
      await first.unmount()
      j = await startJourney()
      expect(j.address()).toBe('/transactions') // '/' redirects
      await j.unmount()
      j = await startJourney({ path: '/tags' })
      expect(j.address()).toBe('/tags')
    })

    it('a seeded clock advances one millisecond per seeded row, so lists come in seed order', async () => {
      j = await startJourney()
      const before = Date.now()
      const a = await j.seed.account({ name: 'First', currency: 'EUR' })
      const b = await j.seed.account({ name: 'Second', currency: 'EUR' })
      expect(Date.now()).toBe(before + 2)
      expect(a.created_at_utc < b.created_at_utc).toBe(true)
    })
  })

  describe('a step that finds nothing names what it looked for', () => {
    it('click names the button, and does not hang', async () => {
      j = await startJourney()
      await j.goTo('/accounts')
      await expect(j.click('Frobnicate')).rejects.toThrow('no button "Frobnicate"')
    })

    it('fill names the field, and shows the page', async () => {
      j = await startJourney()
      await j.goTo('/accounts')
      await expect(j.fill('Nonexistent field', 'x')).rejects.toThrow(
        /no field labelled "Nonexistent field"/,
      )
    })

    it('choose names the option, and rowsUnder the day', async () => {
      j = await startJourney()
      await j.goTo('/tags')
      await j.click('Add your first category')
      await expect(j.choose('Under', 'No such option')).rejects.toThrow(
        'no option "No such option"',
      )
      expect(() => j!.rowsUnder('Mon, 1 Jan')).toThrow(/no day "Mon, 1 Jan"/)
    })

    it('goTo an unknown address and back return in bounded time', async () => {
      j = await startJourney()
      const started = Date.now()
      await j.goTo('/accounts')
      await j.goTo('/no/such/page')
      await j.back()
      expect(j.address()).toBe('/accounts')
      expect(Date.now() - started).toBeLessThan(5000)
    })
  })
  describe('dates read the same whatever the machine locale', () => {
    const shown = (cents: number) => formatMoney(moneyAmount(cents, 2, 'EUR')).replace(/\s+/g, ' ')
    /** An expense of `cents` EUR at `time` Berlin on `day`. */
    function expense(
      account: ShortId,
      category: ShortId,
      day: string,
      time: string,
      cents: number,
    ) {
      const amount = moneyAmount(cents, 2, 'EUR')
      return {
        account_id__from: account,
        account_id__to: null,
        amount__from: amount,
        amount__to: amount,
        transaction_at: localMoment(`${day}T${time}:00.000+02:00`, 'Europe/Berlin'),
        date_override: null,
        tags: [],
        categories: [{ category_id: category, amount__from: amount, amount__to: amount }],
        location_lat: null,
        location_lon: null,
        location_id: null,
      } satisfies TransactionCreateInput
    }

    it('after startJourney the display is day first on a 24-hour clock, past the layout hydration', async () => {
      j = await startJourney()
      expect(pickerDateFormat()).toBe('dd M yy')
      expect(effectiveClock()).toBe('24h')
    })

    it('rowsUnder takes a day by its whole header: Thu 1 Oct never gives Thu 15 Oct', async () => {
      j = await startJourney({ path: '/tags' })
      const wallet = await j.seed.account({ name: 'Wallet', currency: 'EUR' })
      const food = (await held.tags!.create({ kind: 'category', name: 'Food' })).id
      await j.seed.transaction(expense(wallet.id, food, '2026-10-01', '09:00', 111))
      await j.seed.transaction(expense(wallet.id, food, '2026-10-15', '15:30', 222))
      await j.goTo('/transactions')
      const first = formatDayHeader('2026-10-01', '2026-11-14')
      const fifteenth = formatDayHeader('2026-10-15', '2026-11-14')
      expect(first).toMatch(/^\S+, 1 \S+$/) // day first: "Thu, 1 Oct" in the machine's names
      const rows1 = j.rowsUnder(first)
      const rows15 = j.rowsUnder(fifteenth)
      expect(rows1).toHaveLength(1)
      expect(rows1[0]).toContain(shown(111))
      expect(rows1[0]).not.toContain(shown(222))
      expect(rows15).toHaveLength(1)
      expect(rows15[0]).toContain(shown(222))
      expect(rows15[0]).toContain('15:30') // a 24-hour clock
      expect(rows15[0]).not.toMatch(/PM|AM/)
      expect(j.rowsUnder('2026-10-01')).toEqual(rows1) // the ISO day names it too
      expect(() => j!.rowsUnder('Thu, 1')).toThrow(/no day "Thu, 1"/) // a part of a header is no day
    })
  })

  describe('a step that cannot settle, a start that fails, and what a journey does not touch', () => {
    it('click, goTo and back throw naming the step when the page keeps changing', async () => {
      j = await startJourney()
      await j.goTo('/tags')
      let n = 0
      const noise = setInterval(() => document.body.append(` ${n++}`), 5)
      try {
        await expect(j.goTo('/accounts')).rejects.toThrow(
          /the page text kept changing for 1 s after going to \/accounts/,
        )
      } finally {
        clearInterval(noise)
      }
    })

    it('a startJourney that throws midway restores the clock, the stubs and the databases', async () => {
      const realFetch = globalThis.fetch
      vi.spyOn(Database.prototype, 'init').mockRejectedValueOnce(new Error('no database today'))
      await expect(startJourney({ now: '2031-05-05T10:00:00Z' })).rejects.toThrow(
        'no database today',
      )
      expect(vi.isFakeTimers()).toBe(false)
      expect(new Date().getUTCFullYear()).toBeLessThan(2031)
      expect(globalThis.fetch).toBe(realFetch)
      expect(held.db).toBeNull()
      expect(held.stagingDb).toBeNull()
    })

    it("a global the spec stubbed itself survives the journey's unmount", async () => {
      class Counting {
        addEventListener() {}
        removeEventListener() {}
        postMessage() {}
        close() {}
      }
      vi.stubGlobal('BroadcastChannel', Counting)
      try {
        const first = await startJourney()
        await first.unmount()
        expect(globalThis.BroadcastChannel).toBe(Counting)
        const second = await startJourney()
        await second.unmount()
        expect(globalThis.BroadcastChannel).toBe(Counting)
      } finally {
        vi.unstubAllGlobals()
      }
    })

    it("the browser's storage is empty at the start of each journey", async () => {
      const first = await startJourney()
      localStorage.setItem('moneytracker.sync.deviceName', 'Laptop')
      sessionStorage.setItem('a', 'b')
      await first.unmount()
      expect(localStorage.length).toBe(0)
      j = await startJourney()
      expect(localStorage.getItem('moneytracker.sync.deviceName')).toBeNull()
      expect(sessionStorage.length).toBe(0)
    })

    it('goTo to the address the journey is on reads the page again, seeds included', async () => {
      j = await startJourney() // starts on /transactions
      await j.seed.account({ name: 'Wallet', currency: 'EUR' })
      await j.goTo('/accounts')
      j.see('Wallet')
      await j.seed.account({ name: 'Savings', currency: 'EUR' })
      await j.goTo('/accounts') // the very address it is on
      j.see('Savings')
      expect(j.address()).toBe('/accounts')
      await j.back() // the detour left no entry of its own: Back reaches the page before
      expect(j.address()).toBe('/transactions')
    })

    it('goTo with remount to the very address re-mounts the page: a store seeded between the visits shows', async () => {
      j = await startJourney()
      await j.seed.account({ name: 'Wallet', currency: 'EUR' })
      await j.goTo('/accounts')
      j.see('Wallet')
      await j.seed.account({ name: 'Savings', currency: 'EUR' })
      j.notSee('Savings') // the mounted page does not read again by itself
      await j.goTo('/accounts', { remount: true })
      j.see('Savings')
      expect(j.address()).toBe('/accounts')
    })

    it('goTo with remount leaves and re-enters the page, also for another query; without it the page is reused', async () => {
      j = await startJourney()
      await j.seed.account({ name: 'Wallet', currency: 'EUR' })
      await j.goTo('/accounts')
      j.see('Wallet')
      await j.seed.account({ name: 'Savings', currency: 'EUR' })
      await j.goTo('/accounts?view=1') // the same page with another query: reused, its stores not read again
      j.notSee('Savings')
      await j.goTo('/accounts?view=2', { remount: true })
      j.see('Savings')
      expect(j.address()).toBe('/accounts?view=2')
      await j.seed.account({ name: 'Cash box', currency: 'EUR' })
      await j.goTo('/accounts?view=2', { remount: true }) // the very address: as without the option
      j.see('Cash box')
      await j.back() // the detour left no entry of its own
      expect(j.address()).toBe('/accounts?view=1')
    })
  })
  describe('the Budget page and budgets across journeys', () => {
    /** A Food budget with one counted expense of 12.00 on Tue 10 Nov 2026, as a journey seeds it. */
    async function seedFoodBudget(journey: Journey) {
      const wallet = await journey.seed.account({ name: 'Wallet', currency: 'EUR' })
      const food = (await held.tags!.create({ kind: 'category', name: 'Food' })).id
      const repos = getBudgetRepositories()
      const month = (await repos.periods.create('Calendar month', '2020-01-01', CALENDAR_MONTH)).id
      const budget = await repos.budgets.create(
        { name: 'Food', colour: null, icon: null },
        '2026-10-01',
        settings({ rule: allOf(tagCondition(food)), limit: EUR(700), period_id: month }),
      )
      const amount = moneyAmount(1200, 2, 'EUR')
      await journey.seed.transaction({
        account_id__from: wallet.id,
        account_id__to: null,
        amount__from: amount,
        amount__to: amount,
        transaction_at: localMoment('2026-11-10T09:00:00.000+01:00', 'Europe/Berlin'),
        date_override: null,
        tags: [],
        categories: [{ category_id: food, amount__from: amount, amount__to: amount }],
        location_lat: null,
        location_lon: null,
        location_id: null,
      })
      return budget.id
    }

    it('rowsUnder finds a day on the Budget page by its whole header', async () => {
      j = await startJourney({ path: '/tags' })
      const id = await seedFoodBudget(j)
      await j.goTo(`/budgets/${id}?date=2026-11-10`)
      j.see('Food')
      const header = formatDayHeader('2026-11-10', '2026-11-14')
      const rows = j.rowsUnder(header)
      expect(rows).toHaveLength(1)
      expect(rows[0]).toContain(formatMoney(moneyAmount(1200, 2, 'EUR')).replace(/\s+/g, ' '))
      expect(() => j!.rowsUnder(header.replace(/ 10/, ' 1'))).toThrow(/no day/)
    })

    it('rowsUnder searches the topmost open dialog, not the Budget page behind it', async () => {
      j = await startJourney({ path: '/tags' })
      const id = await seedFoodBudget(j)
      const wallet = (await held.accounts!.list())[0]!
      const rent = (await held.tags!.create({ kind: 'category', name: 'Rent' })).id
      const amount = moneyAmount(500, 2, 'EUR')
      await j.seed.transaction({
        account_id__from: wallet.id,
        account_id__to: null,
        amount__from: amount,
        amount__to: amount,
        transaction_at: localMoment('2026-11-11T08:00:00.000+01:00', 'Europe/Berlin'),
        date_override: null,
        tags: [],
        categories: [{ category_id: rent, amount__from: amount, amount__to: amount }],
        location_lat: null,
        location_lon: null,
        location_id: null,
      })
      await j.goTo(`/budgets/${id}?date=2026-11-10`)
      const counted = formatDayHeader('2026-11-10', '2026-11-14')
      const other = formatDayHeader('2026-11-11', '2026-11-14')
      expect(j.rowsUnder(counted)).toHaveLength(1) // no dialog: the page
      await j.click('Count a transaction in…')
      j.see('Count a transaction in')
      expect(j.rowsUnder(other)).toHaveLength(1) // the dialog's list
      expect(() => j!.rowsUnder(counted)).toThrow(/no day/) // the page's counted row is behind the dialog
    })

    it('rowsUnder searches the topmost of two nested dialogs', async () => {
      j = await startJourney({ path: '/tags' })
      const day = (label: string, row: string) =>
        `<section data-day="${label}"><h3 data-day-header>${label}</h3><ul><li>${row}</li></ul></section>`
      const host = document.createElement('div')
      host.innerHTML =
        `<div role="dialog">${day('Mon, 9 Nov', 'outer row')}${day('Tue, 10 Nov', 'outer only')}` +
        `<div role="dialog">${day('Mon, 9 Nov', 'inner row')}</div></div>`
      document.body.appendChild(host)
      try {
        expect(j.rowsUnder('Mon, 9 Nov')).toEqual(['inner row']) // not the outer dialog's same-named day
        expect(() => j!.rowsUnder('Tue, 10 Nov')).toThrow(/no day/) // the outer's own day is behind the topmost
      } finally {
        host.remove()
      }
    })

    it('rowsUnder and click: an open overlay panel (DatePicker, Popover) does not hide the dialog under it', async () => {
      j = await startJourney({ path: '/tags' })
      const day = (label: string, row: string) =>
        `<section data-day="${label}"><h3 data-day-header>${label}</h3><ul><li>${row}</li></ul></section>`
      const host = document.createElement('div')
      host.innerHTML =
        `<div role="dialog">${day('Mon, 9 Nov', 'dialog row')}<button>Save it</button></div>` +
        `<div role="dialog" class="p-datepicker-panel"><button>Pick</button></div>` +
        `<div role="dialog" class="p-popover"><button>Pop</button></div>`
      document.body.appendChild(host)
      try {
        expect(j.rowsUnder('Mon, 9 Nov')).toEqual(['dialog row'])
        await expect(j.click('Save it')).resolves.toBeUndefined()
        await expect(j.click('Pick')).resolves.toBeUndefined() // an overlay's own button is found first
        await expect(j.click('Nowhere')).rejects.toThrow(/no button "Nowhere"/)
      } finally {
        host.remove()
      }
    })

    it('a second budgets journey in one file starts with its own budget repositories', async () => {
      const first = await startJourney({ path: '/tags' })
      const firstId = await seedFoodBudget(first)
      await first.goTo(`/budgets/${firstId}?date=2026-11-10`)
      first.see('Food')
      await first.unmount()

      j = await startJourney({ path: '/tags' })
      expect(await getBudgetRepositories().budgets.list()).toEqual([]) // the new database, not the old
      const id = await seedFoodBudget(j)
      await j.goTo(`/budgets/${id}?date=2026-11-10`)
      j.see('Food')
      expect(j.rowsUnder(formatDayHeader('2026-11-10', '2026-11-14'))).toHaveLength(1)
    })
  })
})

describe('the journey helper and the sync channel', { timeout: 20_000 }, () => {
  /** Every channel the page opened, and whether it is still open. */
  const opened: { name: string; closed: boolean }[] = []
  class FakeChannel {
    private entry: { name: string; closed: boolean }
    constructor(name: string) {
      this.entry = { name, closed: false }
      opened.push(this.entry)
    }
    postMessage() {}
    addEventListener() {}
    removeEventListener() {}
    close() {
      this.entry.closed = true
    }
  }
  afterEach(() => {
    vi.unstubAllGlobals()
    opened.length = 0
  })

  it('TXLIST-17.4 a second journey leaves no BroadcastChannel open', async () => {
    vi.stubGlobal('BroadcastChannel', FakeChannel)
    const first = await startJourney()
    // The app listens for another tab's merge on the sync channel while the journey runs.
    expect(opened.filter((c) => !c.closed).map((c) => c.name)).toEqual(['moneytracker-sync'])
    await first.unmount()
    expect(opened.filter((c) => !c.closed)).toEqual([])

    const second = await startJourney()
    expect(opened.filter((c) => !c.closed)).toHaveLength(1) // one channel, not the first's and a new one
    await second.unmount()
    expect(opened.length).toBe(2) // each journey opened its own
    expect(opened.filter((c) => !c.closed)).toEqual([])
  })
})

describe('the journey helper waiting for a field', { timeout: 20_000 }, () => {
  let j: Journey | null = null
  afterEach(async () => {
    await j?.unmount()
    j = null
  })
  const addLabel = (text: string) => {
    const label = document.createElement('label')
    label.textContent = text
    label.htmlFor = 'late-field'
    document.body.appendChild(label)
  }

  it('waitForField passes when the field appears late', async () => {
    j = await startJourney()
    setTimeout(() => addLabel('Late field'), 200)
    await expect(j.waitForField('Late field', 3000)).resolves.toBeUndefined()
  })

  it('waitForField throws naming the label when the field never appears', async () => {
    j = await startJourney()
    await expect(j.waitForField('Never field', 100)).rejects.toThrow(/no field labelled "Never field"/)
  })
})

describe('the journey helper waiting for an element or text', { timeout: 20_000 }, () => {
  let j: Journey | null = null
  afterEach(async () => {
    await j?.unmount()
    j = null
  })

  it('waitFor and waitForText pass when the page draws late and throw naming what is missing', async () => {
    j = await startJourney()
    setTimeout(() => {
      const el = document.createElement('p')
      el.id = 'late-el'
      el.textContent = 'Drawn late'
      document.body.appendChild(el)
    }, 200)
    await expect(j.waitFor('#late-el', 3000)).resolves.toBeUndefined()
    await expect(j.waitForText('Drawn late', 3000)).resolves.toBeUndefined()
    await expect(j.waitFor('#never', 100)).rejects.toThrow(/nothing matches "#never"/)
    await expect(j.waitForText('Never text', 100)).rejects.toThrow(/"Never text" is not on the page/)
  })

  it('waitForField counts real time, not the journey clock', async () => {
    j = await startJourney()
    const started = performance.now()
    await expect(j.waitForField('Never field', 150)).rejects.toThrow(/after 150 ms/)
    expect(performance.now() - started).toBeGreaterThanOrEqual(150)
  })
})
