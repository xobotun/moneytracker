import { describe, expect, it } from 'vitest'
import { newMigratedDb } from '@/sync/__tests__/helpers'
import { asShortId } from '@/db/shortId'
import { asUuid } from '@/db/uuid'
import { moneyAmount } from '@/db/MoneyAmount'
import { ImportRulesRepository, ruleId } from '@/db/repositories/ImportRulesRepository'
import { writtenOf } from '../../reviewPatch'
import { mlRecorded } from './mlFixtures'

const eur = (cents: number) => moneyAmount(cents, 2, 'EUR')
const ACC = asShortId('accRevolutEU')
const CAT = asShortId('catFood00001')
const COVERED = asUuid('0194c000-0000-7000-8000-0000000000aa')

describe('the MoneyLover contract', () => {
  it("MLOVER-06.3 writtenOf keeps a MoneyLover line's leg, note, kept part, parts and covers", () => {
    const inner = { amount__from: eur(-500) }
    const row = mlRecorded({
      written: {
        leg: ACC,
        description__user: 'Lunch with Sam',
        description_kept: 'Sam',
        categories: [{ category_id: CAT, amount__from: eur(-500), amount__to: eur(-500) }],
        covers: [{ transaction_id: COVERED, leg: ACC, written: inner }],
      },
    })
    expect(writtenOf(row)).toEqual({
      leg: ACC,
      description__user: 'Lunch with Sam',
      description_kept: 'Sam',
      categories: [{ category_id: CAT, amount__from: eur(-500), amount__to: eur(-500) }],
      covers: [{ transaction_id: COVERED, leg: ACC, written: inner }],
    })
  })

  it('MLOVER-06.3 writtenOf drops a malformed covers entry', () => {
    const row = mlRecorded({
      written: {
        leg: 7,
        categories: [{ category_id: 5 }],
        covers: [
          { transaction_id: COVERED, leg: ACC, written: {} },
          { transaction_id: 3, leg: ACC },
          { leg: ACC },
          null,
          'x',
        ],
      },
    })
    expect(writtenOf(row)).toEqual({ covers: [{ transaction_id: COVERED, leg: ACC, written: {} }] })
  })

  it('MLOVER-09.1 a category answer keeps an ml_category rule of source moneylover-csv', async () => {
    const db = await newMigratedDb()
    try {
      const repo = new ImportRulesRepository(db)
      const rule = {
        source: 'moneylover-csv',
        account_id: null,
        pattern: { type: 'ml_category' as const, name: 'Meals' },
        outcome: { category_id: CAT },
      }
      const none = {
        ...rule,
        pattern: { type: 'ml_category' as const, name: 'Transfers' },
        outcome: {},
      }
      await db.transaction((tx) => repo.saveIn(tx, [rule, none], '2026-11-29T10:00:00.000Z'))
      const kept = await repo.list()
      expect(kept.map((r) => [r.source, r.pattern, r.outcome])).toEqual(
        expect.arrayContaining([
          ['moneylover-csv', { type: 'ml_category', name: 'Meals' }, { category_id: CAT }],
          ['moneylover-csv', { type: 'ml_category', name: 'Transfers' }, {}],
        ]),
      )
      expect(ruleId(rule)).not.toBe(ruleId(none))
    } finally {
      await db.close()
    }
  })

  it("MLOVER-02.7 a part rule's id leaves its mode out", () => {
    const part = (mode: 'augment' | 'add') => ({
      source: 'moneylover-csv',
      account_id: null,
      pattern: { type: 'part' as const, part: 'moneylover-csv|Wallet|EUR|' },
      outcome: { account_id: ACC, mode },
    })
    expect(ruleId(part('augment'))).toBe(ruleId(part('add')))
  })
})
