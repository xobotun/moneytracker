import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { button, input, pageText, settle, type } from '@/components/tags/__tests__/dom'
import LookFields from '@/components/LookFields.vue'
import { STICKY_FOOTER } from '@/components/refusedSave'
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
  it('renders its look through the shared LookFields', async () => {
    const w = await h.mount(GroupEditDialog, {
      props: {
        visible: true,
        group: null,
        inside: 'shared',
        below: { kind: 'shared' },
        groupsBelow: [],
      },
    })
    expect(w.findAllComponents(LookFields)).toHaveLength(1)
  })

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
    expect(document.querySelector('[data-refusal]')!.closest('[data-form-footer]')?.className).toContain(STICKY_FOOTER)
    expect(w.emitted('save')).toBeUndefined()
  })

  it("Cancel on a changed form asks 'Discard your changes?'", async () => {
    const w = await h.mount(GroupEditDialog, {
      props: {
        visible: true,
        group: null,
        inside: 'shared',
        below: { kind: 'shared' },
        groupsBelow: [],
      },
    })
    expect(pageText()).not.toContain('Discard your changes?')
    await type('budget-group-name', 'Fun')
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
    const w = await h.mount(GroupEditDialog, {
      props: {
        visible: true,
        group: null,
        inside: 'shared',
        below: { kind: 'shared' },
        groupsBelow: [],
      },
    })
    button('Cancel').click()
    await settle()
    expect(pageText()).not.toContain('Discard your changes?')
    expect(w.emitted('update:visible')).toEqual([[false]])
  })
})
