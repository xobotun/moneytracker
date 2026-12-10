import { describe, it, expect } from 'vitest'
import { SYNC_TABLES } from '../syncTables'

describe('SYNC_TABLES', () => {
  it('lists every synced domain table exactly once (exchange_rates stays on the device)', () => {
    const names = SYNC_TABLES.map((t) => t.name)
    expect(new Set(names)).toEqual(
      new Set([
        'images',
        'tags',
        'location_details',
        'merchant_details',
        'journey_details',
        'applied_rates',
        'currency_formats',
        'synced_settings',
        'account_groupings',
        'accounts',
        'transactions',
        'balance_corrections',
        'import_lines',
        'import_rules',
        'budget_periods',
        'budget_groups',
        'budgets',
        'budget_moves',
        'budget_overrides',
        'budget_counts',
      ]),
    )
    expect(names).toHaveLength(20)
  })

  it('orders foreign-key parents before their children', () => {
    const order = SYNC_TABLES.map((t) => t.name)
    // The side tables and transactions reference tags (accounts list their
    // plain tags by JSON, after tags too); accounts reference
    // account_groupings; transactions reference accounts.
    for (const child of ['location_details', 'merchant_details', 'journey_details']) {
      expect(order.indexOf('tags')).toBeLessThan(order.indexOf(child))
    }
    expect(order.indexOf('tags')).toBeLessThan(order.indexOf('accounts'))
    expect(order.indexOf('account_groupings')).toBeLessThan(order.indexOf('accounts'))
    expect(order.indexOf('accounts')).toBeLessThan(order.indexOf('transactions'))
    // Balance corrections reference accounts.
    expect(order.indexOf('accounts')).toBeLessThan(order.indexOf('balance_corrections'))
    expect(order.indexOf('tags')).toBeLessThan(order.indexOf('transactions'))
    // Import lines reference accounts and transactions (and each other: replaced_by,
    // checked at COMMIT); import rules reference accounts.
    expect(order.indexOf('accounts')).toBeLessThan(order.indexOf('import_lines'))
    expect(order.indexOf('transactions')).toBeLessThan(order.indexOf('import_lines'))
    expect(order.indexOf('accounts')).toBeLessThan(order.indexOf('import_rules'))
    // Moves (a spread's `spread_of`), overrides and counts reference transactions;
    // moves and overrides reference budgets, whose histories name periods and
    // groups by JSON.
    for (const child of ['budget_moves', 'budget_overrides', 'budget_counts']) {
      expect(order.indexOf('transactions')).toBeLessThan(order.indexOf(child))
    }
    expect(order.indexOf('budget_periods')).toBeLessThan(order.indexOf('budgets'))
    expect(order.indexOf('budget_groups')).toBeLessThan(order.indexOf('budgets'))
    expect(order.indexOf('budgets')).toBeLessThan(order.indexOf('budget_moves'))
    expect(order.indexOf('budgets')).toBeLessThan(order.indexOf('budget_overrides'))
  })

  it('keys the side tables by "tag_id" and every other table by "id"', () => {
    const byName = Object.fromEntries(SYNC_TABLES.map((t) => [t.name, t.pk]))
    expect(byName).toEqual({
      images: 'id',
      tags: 'id',
      location_details: 'tag_id',
      merchant_details: 'tag_id',
      journey_details: 'tag_id',
      applied_rates: 'id',
      currency_formats: 'id',
      synced_settings: 'id',
      account_groupings: 'id',
      accounts: 'id',
      transactions: 'id',
      balance_corrections: 'id',
      import_lines: 'id',
      import_rules: 'id',
      budget_periods: 'id',
      budget_groups: 'id',
      budgets: 'id',
      budget_moves: 'id',
      budget_overrides: 'id',
      budget_counts: 'id',
    })
  })
})
