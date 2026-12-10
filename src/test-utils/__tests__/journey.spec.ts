import { describe, it, expect, afterEach, vi } from 'vitest'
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
})
