import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { button, input, settle } from '@/components/tags/__tests__/dom'
import GroupEditDialog from '../GroupEditDialog.vue'
import { setupHarness, teardownHarness, type Harness } from './harness'

vi.mock('@/db/init', async () => (await import('@/components/budgets/__tests__/dbInitMock')).dbInit)

let h: Harness
beforeEach(async () => {
  h = await setupHarness()
})
afterEach(() => {
  teardownHarness(h)
  delete (HTMLElement.prototype as { scrollIntoView?: unknown }).scrollIntoView
})

describe('GroupEditDialog', () => {
  it('a refused Save shows the name: scrolled to, focused, marked, and said by the footer', async () => {
    const scrollIntoView = vi.fn()
    HTMLElement.prototype.scrollIntoView = scrollIntoView
    const w = await h.mount(GroupEditDialog, {
      props: {
        visible: true,
        group: null,
        inside: 'shared',
        below: { kind: 'shared' },
        groupsBelow: [],
      },
    })
    button('Add group').click()
    await settle()
    expect(scrollIntoView).toHaveBeenCalledWith({ block: 'center' })
    expect(document.activeElement).toBe(input('budget-group-name'))
    expect(input('budget-group-name').getAttribute('aria-invalid')).toBe('true')
    expect(document.querySelector('[data-refusal]')?.textContent?.trim()).toBe(
      'Give the group a name.',
    )
    expect(w.emitted('save')).toBeUndefined()
  })
})
