import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { newMigratedDb } from '@/sync/__tests__/helpers'
import { primeIcon } from '@/icons/sets'
import type { Database } from '../../Database'
import { localMoment } from '../../LocalMoment'
import { moneyAmount, zeroMoney, type MoneyAmount } from '../../MoneyAmount'
import type { ShortId } from '../../shortId'
import { recalculateBalances } from '../../balances'
import { distinctCases, seededRandom } from '@/test-utils/seededRandom'
import type { UUID } from '../../uuid'
import { AccountsRepository } from '../AccountsRepository'
import { BalanceCorrectionsRepository } from '../BalanceCorrectionsRepository'
import { TagsRepository } from '../TagsRepository'
import { TransactionsRepository, type TransactionCreateInput } from '../TransactionsRepository'

describe('TransactionsRepository: balance updates from the legs', () => {
  let db: Database
  let repo: TransactionsRepository
  let ids: ShortId[]
  let rebuilds = 0
  let cat: ShortId

  beforeEach(async () => {
    db = await newMigratedDb()
    // A rebuild is told by its SQL, wherever it is called from: `balanceParts`' query.
    rebuilds = 0
    const inner = db as unknown as {
      execUnsafe: (sql: string, params?: unknown[]) => Promise<unknown>
    }
    const execUnsafe = inner.execUnsafe.bind(db)
    inner.execUnsafe = (sql, params) => {
      if (sql.includes('WITH last AS') && sql.includes('ROW_NUMBER()')) rebuilds++
      return execUnsafe(sql, params)
    }
    repo = new TransactionsRepository(db)
    const accounts = new AccountsRepository(db)
    cat = (await new TagsRepository(db).create({ kind: 'category', name: 'Move' })).id
    ids = []
    for (const name of ['Wallet', 'Card', 'Savings']) {
      ids.push(
        (
          await accounts.create({
            name,
            balance: zeroMoney('EUR'),
            tags: [],
            colour: '#000000',
            icon: primeIcon('wallet'),
            grouping_id: null,
          })
        ).id,
      )
    }
  })

  afterEach(async () => {
    await db.close()
  })

  const CASES_MIN = 15
  type Kind = 'expense' | 'income' | 'transfer'
  const DAYS = ['2026-11-08', '2026-11-09', '2026-11-10', '2026-11-11', '2026-11-12']
  const TIMES = ['09:00:00.000', '12:00:00.000']

  function money(cents: number, scale: number): MoneyAmount {
    return moneyAmount(cents, scale, 'EUR')
  }

  function fields(kind: Kind, a: ShortId, b: ShortId, amount: MoneyAmount, at: string) {
    return {
      account_id__from: kind === 'income' ? null : a,
      account_id__to: kind === 'expense' ? null : b,
      amount__from: amount,
      amount__to: amount,
      transaction_at: localMoment(at, 'Europe/Berlin'),
      categories: [
        {
          category_id: cat,
          amount__from: amount,
          amount__to: amount,
        },
      ],
    }
  }

  function transfer(from: ShortId, to: ShortId, units: number): TransactionCreateInput {
    return {
      ...fields(
        'transfer',
        from,
        to,
        moneyAmount(units * 100, 2, 'EUR'),
        '2026-11-10T09:00:00.000+01:00',
      ),
      date_override: null,
      tags: [],
      location_lat: null,
      location_lon: null,
      location_id: null,
    } as unknown as TransactionCreateInput
  }

  async function stored(): Promise<number[]> {
    const rows = await db.exec<{ balance_value: number }>(
      'SELECT balance_value FROM accounts ORDER BY name',
    )
    return rows.map((r) => r.balance_value)
  }

  it('ACCT-13.7 updates each account of a transfer from its legs, rebuilding only where the legs cannot tell, to the balances a full rebuild gives', async () => {
    const [wallet, card, savings] = ids as [ShortId, ShortId, ShortId]
    await repo.create(transfer(wallet, card, 10))
    rebuilds = 0
    const t = await repo.create(transfer(wallet, card, 40))
    // Card, Savings, Wallet (by name)
    expect(await stored()).toEqual([5000, 0, -5000])
    expect(rebuilds).toBe(0)
    // Card keeps the other transfer's leg at its scale: no rebuild.
    await repo.update(t.id, { account_id__to: savings })
    expect(await stored()).toEqual([1000, 4000, -5000])
    expect(rebuilds).toBe(0)
    // Savings loses its only leg: the scale it ends at is the rebuild's to tell.
    await repo.softDelete(t.id)
    expect(await stored()).toEqual([1000, 0, -1000])
    expect(rebuilds).toBe(1)
    rebuilds = 0
    await repo.restore(t.id)
    expect(await stored()).toEqual([1000, 4000, -5000])
    expect(rebuilds).toBe(0)
    // An amount of another scale than the cache's is rebuilt, not added.
    const three = moneyAmount(1234, 3, 'EUR')
    await repo.update(t.id, {
      amount__from: three,
      amount__to: three,
      categories: [{ category_id: cat, amount__from: three, amount__to: three }],
    } as never)
    expect(rebuilds).toBeGreaterThan(0)
    // The stored caches are what a rebuild of every account gives.
    expect(await recalculateBalances(db)).toBe(0)
  })

  it('ACCT-13.7 keeps every cached balance and scale equal to a full rebuild across seeded random writes and corrections', async () => {
    const corrections = new BalanceCorrectionsRepository(db)
    const cases = distinctCases()
    const ops = new Set<string>()
    let rebuiltByVerify = 0
    let writes = 0
    let incremental = 0
    const rand = seededRandom(144)
    const liveIds: UUID[] = []
    const deletedIds: UUID[] = []
    const correctionIds: UUID[] = []
    const at = () => `${rand.pick(DAYS)}T${rand.pick(TIMES)}+01:00`
    const amount = (): MoneyAmount => {
      // Mostly cents; now and then another scale, which a rebuild keeps as the largest.
      const roll = rand.int(0, 19)
      if (roll === 0) return money(rand.int(1, 5000), 3)
      if (roll === 1) return money(rand.int(1, 50), 0)
      return money(rand.int(1, 20000), 2)
    }
    const pair = (): [ShortId, ShortId] => {
      const a = rand.pick(ids)
      return [a, rand.pick(ids.filter((x) => x !== a))]
    }

    for (let step = 0; step < 260; step++) {
      const [a, b] = pair()
      const op = rand.pick([
        'create',
        'create',
        'create',
        'update-amount',
        'update-account',
        'update-date',
        'delete',
        'restore',
        'correct',
        'correct',
        'drop-correction',
      ])
      let did = op
      const rebuildsBefore = rebuilds
      if (op === 'create' || (liveIds.length === 0 && op.startsWith('update'))) {
        const kind = rand.pick<Kind>(['expense', 'income', 'transfer'])
        const t = await repo.create({
          ...fields(kind, a, b, amount(), at()),
          date_override: null,
          tags: [],
          location_lat: null,
          location_lon: null,
          location_id: null,
        } as unknown as TransactionCreateInput)
        liveIds.push(t.id)
        did = `create-${kind}`
      } else if (op.startsWith('update')) {
        const id = rand.pick(liveIds)
        const row = (await repo.findById(id))!
        const kind: Kind =
          row.account_id__from === null
            ? 'income'
            : row.account_id__to === null
              ? 'expense'
              : 'transfer'
        if (op === 'update-amount') {
          const next = amount()
          await repo.update(id, {
            amount__from: next,
            amount__to: next,
            categories: [
              {
                category_id: cat,
                amount__from: next,
                amount__to: next,
              },
            ],
          })
        } else if (op === 'update-account') {
          await repo.update(id, {
            account_id__from: kind === 'income' ? null : a,
            account_id__to: kind === 'expense' ? null : b,
          })
        } else {
          await repo.update(id, { transaction_at: localMoment(at(), 'Europe/Berlin') })
        }
      } else if (op === 'delete' && liveIds.length > 0) {
        const id = liveIds.splice(rand.int(0, liveIds.length - 1), 1)[0]!
        await repo.softDelete(id)
        deletedIds.push(id)
      } else if (op === 'restore' && deletedIds.length > 0) {
        const id = deletedIds.splice(rand.int(0, deletedIds.length - 1), 1)[0]!
        await repo.restore(id)
        liveIds.push(id)
      } else if (op === 'correct') {
        const c = await corrections.create({
          account_id: a,
          balance: money(rand.int(0, 100000), 2),
          corrected_at: localMoment(at(), 'Europe/Berlin'),
          note: null,
        })
        correctionIds.push(c.id)
      } else if (op === 'drop-correction' && correctionIds.length > 0) {
        await corrections.softDelete(
          correctionIds.splice(rand.int(0, correctionIds.length - 1), 1)[0]!,
        )
      } else {
        did = 'skipped'
      }
      const fellBack = rebuilds > rebuildsBefore
      if (/^(create-|update|delete|restore)/.test(did)) {
        writes++
        if (!fellBack) incremental++
      }
      ops.add(did)
      // A case is a kind of step and how it was settled, not the step's number.
      cases.add(`${did}:${fellBack ? 'rebuilt' : 'incremental'}`)

      const cache = await db.exec<{ balance_value: number; balance_scale: number }>(
        'SELECT balance_value, balance_scale FROM accounts ORDER BY id',
      )
      rebuiltByVerify += await recalculateBalances(db)
      const rebuilt = await db.exec<{ balance_value: number; balance_scale: number }>(
        'SELECT balance_value, balance_scale FROM accounts ORDER BY id',
      )
      expect(cache, `after step ${step} (${did})`).toEqual(rebuilt)
    }
    expect(incremental).toBeLessThan(writes)
    expect(rebuiltByVerify).toBe(0)
    // Most writes take the incremental path; the rest are the fallbacks.
    expect(incremental / writes).toBeGreaterThanOrEqual(0.8)
    expect(cases.count).toBeGreaterThanOrEqual(CASES_MIN)
    for (const o of [
      'create-expense',
      'create-income',
      'create-transfer',
      'update-amount',
      'update-account',
      'update-date',
      'delete',
      'restore',
      'correct',
      'drop-correction',
    ]) {
      expect(ops.has(o), o).toBe(true)
    }
  })
})
