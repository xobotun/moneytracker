import { describe, it, expect, afterEach, vi, type MockInstance } from 'vitest'
import { startJourney, type Journey } from '../journey'
import { held } from '@/components/budgets/__tests__/dbInitMock'
import { pageText, settle } from '@/components/tags/__tests__/dom'

vi.mock('@/db/init', async () => (await import('@/components/budgets/__tests__/dbInitMock')).dbInit)

describe('the journey helper', () => {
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
          type === 'keydown' &&
          options === true &&
          (fn as { name?: string }).name === 'onKeydown', // selectEscape.ts's handler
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
            type === 'keydown' && options === true && (fn as { name?: string }).name === 'onKeydown', // selectEscape.ts's handler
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

      j = await startJourney()
      expect(j.address()).toBe('/transactions') // the default start ('/' redirects), not the first one's address
      expect(await held.accounts!.list()).toEqual([])
      expect(new Date().toISOString().slice(0, 10)).toBe('2026-11-14') // not 2031
    })

    it('APP-08.5 a Date set in one journey does not leak into the next, nor after the last', async () => {
      const first = await startJourney({ now: '2040-01-01T00:00:00Z' })
      expect(new Date().getUTCFullYear()).toBe(2040)
      await first.unmount()
      expect(new Date().getUTCFullYear()).toBeGreaterThanOrEqual(2026)
      expect(new Date().toISOString()).not.toMatch(/^2040/)
      expect(vi.isFakeTimers()).toBe(false)

      j = await startJourney()
      expect(new Date().toISOString().slice(0, 10)).toBe('2026-11-14')
    })

    it('APP-08.5 a journey that changed the address leaves the next at its own start address', async () => {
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

    it('APP-08.5 a seeded clock advances one millisecond per seeded row, so lists come in seed order', async () => {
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
      await expect(j.fill('Nonexistent field', 'x')).rejects.toThrow(/no field labelled "Nonexistent field"/)
    })

    it('choose names the option, and rowsUnder the day', async () => {
      j = await startJourney()
      await j.goTo('/tags')
      await j.click('Add your first category')
      await expect(j.choose('Under', 'No such option')).rejects.toThrow('no option "No such option"')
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
})
