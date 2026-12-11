import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { newMigratedDb, seedAccount, seedTransaction } from '@/sync/__tests__/helpers'
import { cutoffDetector } from '@/sync/changeDetection'
import { mergeDatabases } from '@/sync/mergeEngine'
import type { BudgetMoveInput } from '@/budgets/repository'
import { SqliteBudgetMovesRepository } from '../budgets/moves'
import { primeIcon } from '@/icons/sets'
import type { Database } from '../../Database'
import { localMoment } from '../../LocalMoment'
import { moneyAmount, zeroMoney } from '../../MoneyAmount'
import type { ShortId } from '../../shortId'
import { newId, type UUID } from '../../uuid'
import { NoCategoryError, PartsSumError } from '../../errors'
import type { BudgetCountValues } from '../../types'
import { AccountsRepository } from '../AccountsRepository'
import { TagsRepository } from '../TagsRepository'
import {
  TransactionsRepository,
  type BudgetCounter,
  type TransactionCreateInput,
} from '../TransactionsRepository'

const recalculate = vi.hoisted(() => vi.fn())
vi.mock('../../balances', async (importOriginal) => {
  const real = await importOriginal<typeof import('../../balances')>()
  recalculate.mockImplementation(real.recalculateBalances)
  return { ...real, recalculateBalances: recalculate }
})

const STAMP = '2026-11-20T08:00:00.000Z'
const eur = (cents: number) => moneyAmount(cents, 2, 'EUR')

describe('TransactionsRepository: bulk writes', () => {
  let db: Database
  let repo: TransactionsRepository
  let wallet: ShortId
  let bank: ShortId
  let food: ShortId

  beforeEach(async () => {
    recalculate.mockClear()
    db = await newMigratedDb()
    repo = new TransactionsRepository(db)
    const accounts = new AccountsRepository(db)
    const make = (name: string) =>
      accounts
        .create({
          name,
          balance: zeroMoney('EUR'),
          tags: [],
          colour: '#000000',
          icon: primeIcon('wallet'),
          grouping_id: null,
        })
        .then((a) => a.id)
    wallet = await make('Wallet')
    bank = await make('Bank')
    food = (await new TagsRepository(db).create({ kind: 'category', name: 'Food' })).id
  })

  afterEach(async () => {
    await db.close()
  })

  function spend(
    from: ShortId,
    cents: number,
    at = '2026-11-10T09:00:00.000+01:00',
  ): TransactionCreateInput {
    return {
      account_id__from: from,
      account_id__to: null,
      amount__from: eur(cents),
      amount__to: eur(cents),
      transaction_at: localMoment(at, 'Europe/Berlin'),
      date_override: null,
      tags: [],
      categories: [{ category_id: food, amount__from: eur(cents), amount__to: eur(cents) }],
      location_lat: null,
      location_lon: null,
      location_id: null,
    }
  }

  const balance = async (id: ShortId) => (await new AccountsRepository(db).findById(id))!.balance

  it('writes a batch with the ids given', async () => {
    const a = newId()
    const b = newId()
    await repo.writeBatch(
      [
        { op: 'create', id: a, input: spend(wallet, 500) },
        { op: 'create', id: b, input: spend(bank, 700) },
      ],
      [],
      STAMP,
    )
    const rows = await db.exec<{ id: string; created_at_utc: string; updated_at_utc: string }>(
      'SELECT id, created_at_utc, updated_at_utc FROM transactions ORDER BY id',
    )
    expect(rows.map((r) => r.id).sort()).toEqual([a, b].sort())
    expect(rows.every((r) => r.created_at_utc === STAMP && r.updated_at_utc === STAMP)).toBe(true)
  })

  it("rebuilds each touched account's balance once", async () => {
    const a = newId()
    await repo.writeBatch(
      [
        { op: 'create', id: a, input: spend(wallet, 500) },
        { op: 'create', id: newId(), input: spend(bank, 700) },
        { op: 'update', id: a, patch: { account_id__from: bank } },
      ],
      [],
      STAMP,
    )
    expect(recalculate).toHaveBeenCalledTimes(1)
    expect([...(recalculate.mock.calls[0]![1] as ShortId[])].sort()).toEqual([wallet, bank].sort())
    expect(await balance(wallet)).toEqual(eur(0))
    expect(await balance(bank)).toEqual(eur(-1200))
  })

  it('rebuilds the account a stored row moved away from', async () => {
    const moved = newId()
    await repo.writeBatch([{ op: 'create', id: moved, input: spend(wallet, 500) }], [], STAMP)
    expect(await balance(wallet)).toEqual(eur(-500))
    await repo.writeBatch(
      [{ op: 'update', id: moved, patch: { account_id__from: bank } }],
      [],
      STAMP,
    )
    expect(await balance(wallet)).toEqual(eur(0))
    expect(await balance(bank)).toEqual(eur(-500))
  })

  it('refuses a create on a live id', async () => {
    const id = newId()
    await repo.writeBatch([{ op: 'create', id, input: spend(wallet, 500) }], [], STAMP)
    await expect(
      repo.writeBatch([{ op: 'create', id, input: spend(wallet, 600) }], [], STAMP),
    ).rejects.toThrow(`Transaction ${id} exists`)
  })

  it('a refused write rolls back the batch', async () => {
    const good = newId()
    const bad = { ...spend(wallet, 500), categories: [] }
    await expect(
      repo.writeBatch(
        [
          { op: 'create', id: good, input: spend(wallet, 300) },
          { op: 'create', id: newId(), input: bad },
        ],
        [],
        STAMP,
      ),
    ).rejects.toThrow(NoCategoryError)
    expect(await repo.findById(good)).toBeNull()
    expect(await balance(wallet)).toEqual(eur(0))
  })

  it('a throw in alsoIn rolls back the batch and what alsoIn wrote', async () => {
    const good = newId()
    await expect(
      repo.writeBatch(
        [{ op: 'create', id: good, input: spend(wallet, 300) }],
        [],
        STAMP,
        async (tx) => {
          await tx.run(
            "INSERT INTO settings (key, value, updated_at_utc) VALUES ('from-alsoIn', '1', '2026-11-20T08:00:00.000Z')",
          )
          throw new Error('alsoIn failed')
        },
      ),
    ).rejects.toThrow('alsoIn failed')
    expect(await repo.findById(good)).toBeNull()
    expect(await db.exec("SELECT 1 FROM settings WHERE key = 'from-alsoIn'")).toHaveLength(0)
    expect(await balance(wallet)).toEqual(eur(0))
  })

  it('does not stamp a deleted row again, and refuses to delete a missing one', async () => {
    const id = newId()
    await repo.writeBatch([{ op: 'create', id, input: spend(wallet, 300) }], [], STAMP)
    const first = '2026-11-21T08:00:00.000Z'
    await repo.writeBatch([{ op: 'delete', id }], [], first)
    await repo.writeBatch([{ op: 'delete', id }], [], '2026-11-22T08:00:00.000Z')
    const rows = await db.exec<{ deleted_at_utc: string; updated_at_utc: string }>(
      'SELECT deleted_at_utc, updated_at_utc FROM transactions WHERE id = ?',
      [id],
    )
    expect(rows[0]).toEqual({ deleted_at_utc: first, updated_at_utc: first })
    await expect(repo.writeBatch([{ op: 'delete', id: newId() }], [], STAMP)).rejects.toThrow(
      /not found/,
    )
  })

  it('checks the rules on an update and on a revive', async () => {
    const id = newId()
    await repo.writeBatch([{ op: 'create', id, input: spend(wallet, 300) }], [], STAMP)
    const parts = { categories: [{ category_id: food, amount__from: eur(1), amount__to: eur(1) }] }
    await expect(
      repo.writeBatch(
        [{ op: 'update', id, patch: { amount__from: eur(900), amount__to: eur(900), ...parts } }],
        [],
        STAMP,
      ),
    ).rejects.toThrow(PartsSumError)
    await repo.writeBatch([{ op: 'delete', id }], [], STAMP)
    await expect(
      repo.writeBatch(
        [{ op: 'create', id, input: { ...spend(wallet, 300), ...parts } }],
        [],
        STAMP,
      ),
    ).rejects.toThrow(PartsSumError)
    // Refused: still deleted, still unchanged.
    expect(await repo.findById(id)).toBeNull()
  })

  it('a create on a deleted id revives it: every field from the input, created_at kept', async () => {
    const id = newId()
    const merchant = (await new TagsRepository(db).create({ kind: 'merchant', name: 'Shop' })).id
    await repo.writeBatch(
      [
        {
          op: 'create',
          id,
          input: { ...spend(wallet, 500), merchant_id: merchant, description__user: 'old note' },
        },
      ],
      [],
      STAMP,
    )
    await repo.writeBatch([{ op: 'delete', id }], [], STAMP)
    expect(await balance(wallet)).toEqual(eur(0))
    const later = '2026-11-21T08:00:00.000Z'
    // The input omits the merchant and the note the deleted row had: they become empty.
    await repo.writeBatch([{ op: 'create', id, input: spend(bank, 900) }], [], later)
    const row = await repo.findById(id)
    expect(row?.account_id__from).toBe(bank)
    expect(row?.amount__from).toEqual(eur(900))
    expect(row?.merchant_id).toBeNull()
    expect(row?.description__user).toBeNull()
    expect(row?.deleted_at_utc).toBeNull()
    expect(row?.created_at_utc.toISOString()).toBe(STAMP)
    expect(row?.updated_at_utc.toISOString()).toBe(later)
    expect(await balance(wallet)).toEqual(eur(0))
    expect(await balance(bank)).toEqual(eur(-900))
  })

  it("stores each row's budget counts through the counter", async () => {
    const IN_FOOD: BudgetCountValues = { counted: ['food00000000' as ShortId], not_counted: [] }
    const counter = vi.fn<BudgetCounter>(() => IN_FOOD)
    repo.setBudgetCounter(counter)
    const a = newId()
    const b = newId()
    await repo.writeBatch(
      [
        { op: 'create', id: a, input: spend(wallet, 300) },
        { op: 'create', id: b, input: spend(wallet, 400) },
        { op: 'delete', id: b },
      ],
      [],
      STAMP,
    )
    // The deleted one has empty counts and no row yet: a missing row stays missing.
    const rows = await db.exec<{ id: string; counted: string; updated_at_utc: string }>(
      'SELECT id, counted, updated_at_utc FROM budget_counts ORDER BY id',
    )
    expect(rows).toHaveLength(1)
    expect(rows[0]!.id).toBe(a)
    expect(JSON.parse(rows[0]!.counted)).toEqual(['food00000000'])
    expect(rows[0]!.updated_at_utc).toBe(STAMP)
    expect(counter).toHaveBeenCalledTimes(1)

    // Deleting a counted row empties its counts.
    await repo.writeBatch([{ op: 'delete', id: a }], [], '2026-11-21T08:00:00.000Z')
    const after = await db.exec<{ counted: string }>('SELECT counted FROM budget_counts')
    expect(JSON.parse(after[0]!.counted)).toEqual([])
  })

  it('lists the rows on the accounts from a day on', async () => {
    const early = newId()
    const onDay = newId()
    const otherAccount = newId()
    const other = (
      await new AccountsRepository(db).create({
        name: 'Other',
        balance: zeroMoney('EUR'),
        tags: [],
        colour: '#000000',
        icon: primeIcon('wallet'),
        grouping_id: null,
      })
    ).id
    await repo.writeBatch(
      [
        { op: 'create', id: early, input: spend(wallet, 100, '2026-11-09T23:00:00.000+01:00') },
        { op: 'create', id: onDay, input: spend(bank, 200, '2026-11-10T00:30:00.000+01:00') },
        { op: 'create', id: otherAccount, input: spend(other, 300) },
      ],
      [],
      STAMP,
    )
    const gone = newId()
    await repo.writeBatch([{ op: 'create', id: gone, input: spend(wallet, 400) }], [], STAMP)
    await repo.writeBatch([{ op: 'delete', id: gone }], [], STAMP)
    const rows = await repo.listForImport([wallet, bank], '2026-11-10')
    expect(rows.map((r) => r.id)).toEqual([onDay])
    expect(await repo.listForImport([], '2026-01-01')).toEqual([])
  })

  it('lists the rows around a moment', async () => {
    const inside = newId()
    const outside = newId()
    await repo.writeBatch(
      [
        { op: 'create', id: inside, input: spend(wallet, 100, '2026-11-10T10:00:00.000+01:00') },
        { op: 'create', id: outside, input: spend(bank, 200, '2026-11-10T12:00:00.000+01:00') },
      ],
      [],
      STAMP,
    )
    const rows = await repo.rowsAround(
      new Date('2026-11-10T08:30:00.000Z'),
      new Date('2026-11-10T09:30:00.000Z'),
    )
    expect(rows.map((r) => r.id)).toEqual([inside])
  })

  describe('a purchase and its spread (PILE-08.9)', () => {
    let moves: SqliteBudgetMovesRepository
    let budget: string

    beforeEach(async () => {
      moves = new SqliteBudgetMovesRepository(db, () => new Date('2026-11-20T08:00:00.000Z'))
      budget = 'bgt000000001'
      await db.run(
        'INSERT INTO budgets (id, name, created_at_utc, updated_at_utc) VALUES (?, ?, ?, ?)',
        [budget, 'Home', STAMP, STAMP],
      )
    })

    const spreadOf = (id: string, cents = 15000): BudgetMoveInput => ({
      made_on: '2026-11-10',
      from_budget_id: budget as ShortId,
      from_date: '2026-12-10',
      to_budget_id: budget as ShortId,
      to_date: '2026-11-10',
      amount: eur(cents),
      note: 'Spread: sofa',
      spread_of: id as UUID,
    })
    const moveRows = () =>
      db.exec<{ id: string; deleted_at_utc: string | null; spread_of: string | null }>(
        'SELECT id, deleted_at_utc, spread_of FROM budget_moves ORDER BY id',
      )

    it('PILE-08.9 deleting the purchase soft-deletes its spread moves with its own stamp', async () => {
      const t = await repo.create(spend(wallet, 50000))
      await moves.create([spreadOf(t.id), spreadOf(t.id)])
      await repo.softDelete(t.id)
      expect(await moves.list()).toEqual([])
      const stamp = (
        await db.exec<{ deleted_at_utc: string }>(
          'SELECT deleted_at_utc FROM transactions WHERE id = ?',
          [t.id],
        )
      )[0]!.deleted_at_utc
      expect((await moveRows()).map((r) => r.deleted_at_utc)).toEqual([stamp, stamp])
    })

    it('PILE-08.9 Undo brings back the moves that went with the purchase', async () => {
      const t = await repo.create(spend(wallet, 50000))
      const made = await moves.create([spreadOf(t.id), spreadOf(t.id)])
      await repo.softDelete(t.id)
      expect(await moves.list()).toEqual([])
      await repo.restore(t.id)
      expect((await moves.list()).map((m) => m.id).sort()).toEqual(made.map((m) => m.id).sort())
    })

    it('PILE-08.9 a move deleted by hand earlier stays deleted through a delete and Undo', async () => {
      const t = await repo.create(spend(wallet, 50000))
      const [first, second] = await moves.create([spreadOf(t.id), spreadOf(t.id)])
      await moves.remove([first!.id])
      await repo.softDelete(t.id)
      await repo.restore(t.id)
      expect((await moves.list()).map((m) => m.id)).toEqual([second!.id])
    })

    it('PILE-08.9 names the budgets a purchase is spread in while its moves are live', async () => {
      const t = await repo.create(spend(wallet, 50000))
      expect(await repo.spreadBudgetNames(t.id)).toEqual([])
      await moves.create([spreadOf(t.id)])
      expect(await repo.spreadBudgetNames(t.id)).toEqual(['Home'])
      await repo.softDelete(t.id)
      expect(await repo.spreadBudgetNames(t.id)).toEqual([])
    })

    it('PILE-08.9 a move made by hand is left alone by a purchase delete', async () => {
      const t = await repo.create(spend(wallet, 50000))
      const [byHand] = await moves.create([{ ...spreadOf(t.id), spread_of: null }])
      await moves.create([spreadOf(t.id)])
      await repo.softDelete(t.id)
      expect((await moves.list()).map((m) => m.id)).toEqual([byHand!.id])
    })

    it("PILE-08.9 the import's delete soft-deletes the spread moves with the batch stamp", async () => {
      const id = newId()
      await repo.writeBatch([{ op: 'create', id, input: spend(wallet, 50000) }], [], STAMP)
      await moves.create([spreadOf(id)])
      const later = '2026-11-21T08:00:00.000Z'
      await repo.writeBatch([{ op: 'delete', id }], [], later)
      expect(await moves.list()).toEqual([])
      expect((await moveRows())[0]!.deleted_at_utc).toBe(later)
    })

    it('PILE-08.9 the import reviving a deleted purchase leaves its spread deleted', async () => {
      const id = newId()
      await repo.writeBatch([{ op: 'create', id, input: spend(wallet, 50000) }], [], STAMP)
      await moves.create([spreadOf(id)])
      await repo.writeBatch([{ op: 'delete', id }], [], '2026-11-21T08:00:00.000Z')
      await repo.writeBatch(
        [{ op: 'create', id, input: spend(wallet, 50000) }],
        [],
        '2026-11-22T08:00:00.000Z',
      )
      expect(await repo.findById(id)).not.toBeNull()
      expect(await moves.list()).toEqual([])
    })

    it('PILE-08.9 turning an income into a correction takes its spread moves along', async () => {
      const income = await repo.create({
        ...spend(wallet, 50000),
        account_id__from: null,
        account_id__to: wallet,
      })
      await moves.create([spreadOf(income.id)])
      await repo.convertIncomeToCorrection(income.id)
      expect(await moves.list()).toEqual([])
    })

    it('PILE-08.9 two purchases deleted and undone one by one: each Undo brings back only its own moves', async () => {
      const one = await repo.create(spend(wallet, 50000))
      const two = await repo.create(spend(wallet, 30000))
      const [m1, m2] = await moves.create([spreadOf(one.id), spreadOf(one.id)])
      const [m3] = await moves.create([spreadOf(two.id)])
      await repo.softDelete(one.id)
      await repo.softDelete(two.id)
      expect(await moves.list()).toEqual([])
      await repo.restore(two.id)
      expect((await moves.list()).map((m) => m.id)).toEqual([m3!.id])
      await repo.restore(one.id)
      expect((await moves.list()).map((m) => m.id).sort()).toEqual([m1!.id, m2!.id, m3!.id].sort())
    })

    it('PILE-08.9 moves a redo replaced stay deleted through a later delete and Undo of the purchase', async () => {
      const t = await repo.create(spend(wallet, 50000))
      const old = await moves.create([spreadOf(t.id), spreadOf(t.id)])
      const fresh = await moves.replaceSpread(t.id, budget as ShortId, [spreadOf(t.id, 25000)])
      await repo.softDelete(t.id)
      await repo.restore(t.id)
      const live = (await moves.list()).map((m) => m.id)
      expect(live).toEqual([fresh[0]!.id])
      for (const m of old) expect(live).not.toContain(m.id)
    })

    describe('a purchase spread in two budgets', () => {
      const other = 'bgt000000002'
      beforeEach(async () => {
        await db.run(
          'INSERT INTO budgets (id, name, created_at_utc, updated_at_utc) VALUES (?, ?, ?, ?)',
          [other, 'Garden', STAMP, STAMP],
        )
      })
      const inOther = (id: string, cents: number): BudgetMoveInput => ({
        ...spreadOf(id, cents),
        from_budget_id: other as ShortId,
        to_budget_id: other as ShortId,
      })

      it("PILE-08.9 redoing one budget's spread leaves the other budget's moves alone", async () => {
        const t = await repo.create(spend(wallet, 50000))
        await moves.create([spreadOf(t.id), spreadOf(t.id)])
        const [garden] = await moves.create([inOther(t.id, 20000)])
        const handMade = (await moves.create([{ ...spreadOf(t.id), spread_of: null }]))[0]!
        const fresh = await moves.replaceSpread(t.id, budget as ShortId, [spreadOf(t.id, 25000)])
        expect((await moves.list()).map((m) => m.id).sort()).toEqual(
          [garden!.id, handMade.id, fresh[0]!.id].sort(),
        )
        expect(await repo.spreadBudgetNames(t.id)).toEqual(['Garden', 'Home'])
      })

      it('PILE-08.9 deleting the purchase takes the spreads of both budgets, Undo brings both back', async () => {
        const t = await repo.create(spend(wallet, 50000))
        const made = [
          ...(await moves.create([spreadOf(t.id)])),
          ...(await moves.create([inOther(t.id, 20000)])),
        ]
        await repo.softDelete(t.id)
        expect(await moves.list()).toEqual([])
        await repo.restore(t.id)
        expect((await moves.list()).map((m) => m.id).sort()).toEqual(made.map((m) => m.id).sort())
      })
    })

    describe('two devices', () => {
      let remote: Database
      const T0 = '2026-11-01T08:00:00.000Z'
      const CUTOFF = '2026-11-15T08:00:00.000Z'

      beforeEach(async () => {
        remote = await newMigratedDb()
        for (const d of [db, remote]) {
          await seedAccount(d, { id: 'acc-1', name: 'Cash', created: T0, updated: T0 })
          await seedTransaction(d, { id: 'txn-1', accountFrom: 'acc-1', created: T0, updated: T0 })
        }
        await remote.run(
          'INSERT INTO budgets (id, name, created_at_utc, updated_at_utc) VALUES (?, ?, ?, ?)',
          [budget, 'Home', STAMP, STAMP],
        )
      })
      afterEach(async () => {
        await remote.close()
      })

      const addMove = (d: Database, id: string, at: string) =>
        d.run(
          `INSERT INTO budget_moves (id, made_on, budget_id__from, period_date__from, budget_id__to,
             period_date__to, amount_value, amount_scale, amount_currency, spread_of,
             created_at_utc, updated_at_utc)
           VALUES (?, '2026-11-10', ?, '2026-12-10', ?, '2026-11-10', 15000, 2, 'EUR', 'txn-1', ?, ?)`,
          [id, budget, budget, at, at],
        )

      it('PILE-08.9 the delete on one device brings the moves tombstones with it', async () => {
        await addMove(db, 'mv-1', T0)
        await addMove(remote, 'mv-1', T0)
        await repo.softDelete('txn-1' as UUID)
        await mergeDatabases(remote, db, cutoffDetector(CUTOFF))
        expect(await new SqliteBudgetMovesRepository(remote, () => new Date()).list()).toEqual([])
      })

      it('PILE-08.9 a spread made offline on a purchase another device deleted is removed by the merge, stamped with the purchase', async () => {
        await repo.softDelete('txn-1' as UUID)
        await addMove(remote, 'mv-b', '2026-11-16T08:00:00.000Z')
        await mergeDatabases(remote, db, cutoffDetector(CUTOFF))
        expect(await new SqliteBudgetMovesRepository(remote, () => new Date()).list()).toEqual([])
        const [txn] = await remote.exec<{ deleted_at_utc: string }>(
          'SELECT deleted_at_utc FROM transactions WHERE id = ?',
          ['txn-1'],
        )
        expect(txn!.deleted_at_utc).toEqual(expect.any(String))
        expect(
          (
            await remote.exec(
              'SELECT deleted_at_utc, updated_at_utc FROM budget_moves WHERE id = ?',
              ['mv-b'],
            )
          )[0],
        ).toEqual({ deleted_at_utc: txn!.deleted_at_utc, updated_at_utc: txn!.deleted_at_utc })
      })

      it('PILE-08.9 a later edit on another device does not bring the purchase back: the delete wins and the moves stay deleted', async () => {
        await addMove(db, 'mv-1', T0)
        await addMove(remote, 'mv-1', T0)
        await repo.softDelete('txn-1' as UUID)
        const edited = '2099-01-01T00:00:00.000Z'
        await remote.run('UPDATE transactions SET updated_at_utc = ? WHERE id = ?', [
          edited,
          'txn-1',
        ])
        await mergeDatabases(remote, db, cutoffDetector(CUTOFF))
        expect(
          (await remote.exec('SELECT deleted_at_utc FROM transactions WHERE id = ?', ['txn-1']))[0],
        ).toMatchObject({ deleted_at_utc: expect.any(String) })
        expect(await new SqliteBudgetMovesRepository(remote, () => new Date()).list()).toEqual([])
      })
    })
  })
})
