import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { button, input, pageText, settle, type } from '@/components/tags/__tests__/dom'
import { STICKY_FOOTER } from '@/components/refusedSave'
import { setupHarness, teardownHarness, type Harness } from '@/components/budgets/__tests__/harness'
import AccountEditDialog from '../AccountEditDialog.vue'

vi.mock('@/db/init', async () => (await import('@/components/budgets/__tests__/dbInitMock')).dbInit)

let h: Harness
beforeEach(async () => {
  h = await setupHarness()
})
afterEach(() => {
  teardownHarness(h)
  delete (HTMLElement.prototype as { scrollIntoView?: unknown }).scrollIntoView
})

describe('AccountEditDialog', () => {
  it('a refused Save focuses and marks the field, and the footer says why', async () => {
    const scrollIntoView = vi.fn()
    HTMLElement.prototype.scrollIntoView = scrollIntoView
    const w = await h.mount(AccountEditDialog, { props: { visible: true, account: null } })
    // A new account starts with the most used currency: clear the name and the currency alike.
    await type('account-name', '')
    button('Add account').click()
    await settle()
    expect(scrollIntoView).toHaveBeenCalledWith({ block: 'center' })
    expect(document.activeElement).toBe(input('account-name'))
    expect(input('account-name').getAttribute('aria-invalid')).toBe('true')
    const refusal = document.querySelector('[data-refusal]')
    expect(refusal?.textContent?.trim()).toBe('Give the account a name.')
    expect(refusal!.closest('[data-form-footer]')?.className).toContain(STICKY_FOOTER)
    expect(w.emitted('update:visible')).toBeUndefined()
  })

  it("Cancel on a changed form asks 'Discard your changes?'", async () => {
    const w = await h.mount(AccountEditDialog, { props: { visible: true, account: null } })
    await type('account-name', 'Savings')
    button('Cancel').click()
    await settle()
    expect(pageText()).toContain('Discard your changes?')
    expect(w.emitted('update:visible')).toBeUndefined()
    button('Keep editing').click()
    await settle()
    expect(pageText()).not.toContain('Discard your changes?')
    button('Cancel').click()
    await settle()
    button('Discard').click()
    await settle()
    expect(w.emitted('update:visible')).toEqual([[false]])
  })

  it('a half-typed tag counts as a change: Cancel asks', async () => {
    const w = await h.mount(AccountEditDialog, { props: { visible: true, account: null } })
    await type('account-tags', 'half')
    button('Cancel').click()
    await settle()
    expect(pageText()).toContain('Discard your changes?')
    expect(w.emitted('update:visible')).toBeUndefined()
  })

  it('Cancel on an unchanged form closes at once', async () => {
    const w = await h.mount(AccountEditDialog, { props: { visible: true, account: null } })
    button('Cancel').click()
    await settle()
    expect(pageText()).not.toContain('Discard your changes?')
    expect(w.emitted('update:visible')).toEqual([[false]])
  })
})
