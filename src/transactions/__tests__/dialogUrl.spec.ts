import { describe, it, expect } from 'vitest'
import { newId } from '@/db/uuid'
import { DIALOG_PARAMS, dialogQuery, dialogTargetFromQuery } from '../dialogUrl'

describe('dialogUrl', () => {
  it('names the two parameters', () => {
    expect([...DIALOG_PARAMS]).toEqual(['new', 'edit'])
  })

  it('round-trips a new transaction of each kind', () => {
    for (const kind of ['expense', 'income', 'transfer'] as const) {
      const target = { mode: 'new', kind } as const
      expect(dialogQuery(target)).toEqual({ new: kind })
      expect(dialogTargetFromQuery(dialogQuery(target))).toEqual(target)
    }
  })

  it('round-trips a saved transaction', () => {
    const id = newId()
    const target = { mode: 'edit', id } as const
    expect(dialogQuery(target)).toEqual({ edit: id })
    expect(dialogTargetFromQuery(dialogQuery(target))).toEqual(target)
  })

  it('has no dialog without either parameter', () => {
    expect(dialogTargetFromQuery({})).toBeNull()
    expect(dialogTargetFromQuery({ account: 'abc' })).toBeNull()
  })

  it('reads an unknown or empty new= as an expense', () => {
    expect(dialogTargetFromQuery({ new: 'loan' })).toEqual({ mode: 'new', kind: 'expense' })
    expect(dialogTargetFromQuery({ new: '' })).toEqual({ mode: 'new', kind: 'expense' })
    expect(dialogTargetFromQuery({ new: null })).toEqual({ mode: 'new', kind: 'expense' })
  })

  it('reads an edit that is not a UUID as no dialog', () => {
    expect(dialogTargetFromQuery({ edit: 'nope' })).toBeNull()
    expect(dialogTargetFromQuery({ edit: '' })).toBeNull()
    expect(dialogTargetFromQuery({ edit: newId(), new: 'income' })).toEqual({
      mode: 'edit',
      id: expect.any(String),
    })
    expect(dialogTargetFromQuery({ edit: 'nope', new: 'income' })).toBeNull()
  })

  it('reads the first of a repeated parameter', () => {
    expect(dialogTargetFromQuery({ new: ['transfer', 'income'] })).toEqual({
      mode: 'new',
      kind: 'transfer',
    })
  })
})
