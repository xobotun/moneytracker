import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { button, input, pageText, settle, type } from '@/components/tags/__tests__/dom'
import { STICKY_FOOTER } from '@/components/refusedSave'
import { setupHarness, teardownHarness, type Harness } from '@/components/budgets/__tests__/harness'
import GroupingEditDialog from '../GroupingEditDialog.vue'

vi.mock('@/db/init', async () => (await import('@/components/budgets/__tests__/dbInitMock')).dbInit)

let h: Harness
beforeEach(async () => {
  h = await setupHarness()
})
afterEach(() => {
  teardownHarness(h)
  delete (HTMLElement.prototype as { scrollIntoView?: unknown }).scrollIntoView
})

describe('GroupingEditDialog', () => {
  it('a refused Save focuses and marks the field, and the footer says why', async () => {
    const scrollIntoView = vi.fn()
    HTMLElement.prototype.scrollIntoView = scrollIntoView
    const w = await h.mount(GroupingEditDialog, { props: { visible: true, grouping: null } })
    button('Add group').click()
    await settle()
    expect(scrollIntoView).toHaveBeenCalledWith({ block: 'center' })
    expect(document.activeElement).toBe(input('grouping-name'))
    expect(input('grouping-name').getAttribute('aria-invalid')).toBe('true')
    const refusal = document.querySelector('[data-refusal]')
    expect(refusal?.textContent?.trim()).toBe('Give the group a name.')
    expect(refusal!.closest('[data-form-footer]')?.className).toContain(STICKY_FOOTER)
    expect(w.emitted('update:visible')).toBeUndefined()
  })

  it("Cancel on a changed form asks 'Discard your changes?'", async () => {
    const w = await h.mount(GroupingEditDialog, { props: { visible: true, grouping: null } })
    await type('grouping-name', 'Banks')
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

  it('Cancel on an unchanged form closes at once', async () => {
    const w = await h.mount(GroupingEditDialog, { props: { visible: true, grouping: null } })
    button('Cancel').click()
    await settle()
    expect(pageText()).not.toContain('Discard your changes?')
    expect(w.emitted('update:visible')).toEqual([[false]])
  })
})
