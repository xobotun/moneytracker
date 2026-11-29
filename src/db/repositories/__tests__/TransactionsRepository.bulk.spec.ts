import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { newMigratedDb } from '@/sync/__tests__/helpers'
import { primeIcon } from '@/icons/sets'
import type { Database } from '../../Database'
import { localMoment } from '../../LocalMoment'
import { moneyAmount, zeroMoney } from '../../MoneyAmount'
import type { ShortId } from '../../shortId'
import { newId } from '../../uuid'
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
})
