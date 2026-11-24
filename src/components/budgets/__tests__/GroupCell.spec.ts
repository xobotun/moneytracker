import { describe, expect, it } from 'vitest'
import { mount } from '@vue/test-utils'
import type { BudgetGroup } from '@/budgets/types'
import GroupCell from '../GroupCell.vue'

const group = { id: 'g1', name: 'Household and family costs', colour: '#16a34a' } as BudgetGroup

describe('GroupCell', () => {
  it('keeps a long name on one line on a phone, cut with an ellipsis; the whole name in its title', () => {
    const label = mount(GroupCell, { props: { group } }).get('[tabindex="-1"]')
    const classes = label.classes()
    // Without `whitespace-nowrap` the vertical text wraps into extra columns and is clipped.
    expect(classes).toContain('whitespace-nowrap')
    expect(classes).toContain('text-ellipsis')
    expect(classes).toContain('overflow-hidden')
    expect(classes).toContain('h-full')
    // From md the name wraps again (line-clamp), and while focused it shows whole.
    expect(classes).toContain('md:whitespace-normal')
    expect(classes).toContain('focus:whitespace-normal')
    expect(label.attributes('title')).toBe(group.name)
  })

  it("keeps little padding in the calendar's short lanes", () => {
    const tall = mount(GroupCell, { props: { group } }).get('[tabindex="-1"]').classes()
    expect(tall).toEqual(expect.arrayContaining(['py-2', 'rounded-lg']))
    const dense = mount(GroupCell, { props: { group, dense: true } }).get('[tabindex="-1"]').classes()
    expect(dense).toEqual(expect.arrayContaining(['py-0.5', 'rounded-sm']))
    expect(dense).not.toContain('py-2')
  })

  it('in the calendar, writes the name across on one line at every width, cut with an ellipsis', () => {
    const dense = mount(GroupCell, { props: { group, dense: true } }).get('[tabindex="-1"]')
    const classes = dense.classes()
    expect(classes).toEqual(
      expect.arrayContaining(['whitespace-nowrap', 'text-ellipsis', 'overflow-hidden']),
    )
    // Never up the cell, and never wrapping from md: one line in a lane's height.
    for (const vertical of ['[writing-mode:vertical-rl]', 'rotate-180', 'md:whitespace-normal'])
      expect(classes).not.toContain(vertical)
    expect(classes.some((c) => c.includes('line-clamp'))).toBe(false)
    // Focused (a tap), it still shows the whole name.
    expect(classes).toContain('focus:whitespace-normal')
    expect(dense.attributes('title')).toBe(group.name)
    // Dials keep the name up the cell on a phone.
    const tall = mount(GroupCell, { props: { group } }).get('[tabindex="-1"]').classes()
    expect(tall).toEqual(expect.arrayContaining(['[writing-mode:vertical-rl]', 'rotate-180']))
  })
})
