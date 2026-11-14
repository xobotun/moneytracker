import { describe, it, expect } from 'vitest'
import { asShortId } from '@/db/shortId'
import { inheritedIncome, isIncomeCategory } from '../income'
import { byId, tag } from './fixtures'

describe('isIncomeCategory', () => {
  const earnings = tag('Earnings', { is_income: true })
  const salary = tag('Salary', { parent_id: earnings.id })
  const bonus = tag('Bonus', { parent_id: salary.id })
  const refunds = tag('Refunds', { parent_id: earnings.id, is_income: false })
  const shop = tag('Shop', { parent_id: refunds.id })
  const food = tag('Food')
  const all = byId(earnings, salary, bonus, refunds, shop, food)

  it('takes the own flag, else the nearest ancestor that sets one', () => {
    expect(isIncomeCategory(earnings.id, all)).toBe(true)
    expect(isIncomeCategory(salary.id, all)).toBe(true)
    expect(isIncomeCategory(bonus.id, all)).toBe(true)
    expect(isIncomeCategory(refunds.id, all)).toBe(false)
    expect(isIncomeCategory(shop.id, all)).toBe(false)
  })

  it('treats a top-level null as not income', () => {
    expect(isIncomeCategory(food.id, all)).toBe(false)
  })

  it('is false for an unknown tag and for one that is not a category', () => {
    expect(isIncomeCategory(asShortId('nope'), all)).toBe(false)
    const merchant = tag('Shop2', { kind: 'merchant', is_income: true })
    expect(isIncomeCategory(merchant.id, byId(merchant))).toBe(false)
  })

  it('is false on a parent loop', () => {
    const a = tag('a', { parent_id: asShortId('b') })
    const b = tag('b', { parent_id: a.id })
    expect(isIncomeCategory(a.id, byId(a, b))).toBe(false)
  })
})

describe('inheritedIncome', () => {
  const earnings = tag('Earnings', { is_income: true })
  const salary = tag('Salary', { parent_id: earnings.id })
  const all = byId(earnings, salary)

  it('names the tag the flag comes from', () => {
    expect(inheritedIncome(salary.id, all)).toEqual({ value: true, from: earnings })
  })

  it('is the default, not income, under no parent or an unset chain', () => {
    expect(inheritedIncome(null, all)).toEqual({ value: false, from: null })
    const food = tag('Food')
    const snacks = tag('Snacks', { parent_id: food.id })
    expect(inheritedIncome(snacks.id, byId(food, snacks))).toEqual({ value: false, from: null })
  })
})
