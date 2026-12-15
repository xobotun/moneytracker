import { describe, it, expect, afterEach } from 'vitest'
import type { Database } from '../../db/Database'
import { localMoment } from '../../db/LocalMoment'
import type { MoneyAmount } from '../../db/MoneyAmount'
import { asShortId, type ShortId } from '../../db/shortId'
import { newId, type UUID } from '../../db/uuid'
import type { CategoryPart } from '../../db/types'
import {
  TransactionsRepository,
  type TransactionCreateInput,
} from '../../db/repositories/TransactionsRepository'
import { BalanceCorrectionsRepository } from '../../db/repositories/BalanceCorrectionsRepository'
import { exportAllTables, importAllTables } from '../csvCodec'
import { hashDatabase } from '../hashDatabase'
import { rowHash } from '../syncBase'
import { SYNC_TABLES } from '../syncTables'
import type { SyncRow } from '../types'
import { at, minute, openPair, settle, start, type World } from './devices'
import { expectSound, openAccount, usd } from './cornerCases/fixtures'
import { newMigratedDb, seedAccount, seedTag } from './helpers'

// A transfer with no category (MTKR-291, category-optional design §2): one part whose
// `category_id` is null, stored as one text whoever writes it, so it hashes, travels as CSV and
// merges like any other row.

const T = '2026-12-14T09:00:00.000Z'
const TRANSACTIONS = SYNC_TABLES.find((t) => t.name === 'transactions')!

const none = (from: MoneyAmount, to: MoneyAmount = from): CategoryPart => ({
  category_id: null,
  amount__from: from,
  amount__to: to,
})

/** 200.00 USD from `from` to `to` on 14 Dec with `categories`. */
const transfer = (
  from: ShortId,
  to: ShortId,
  categories: CategoryPart[],
): TransactionCreateInput => ({
  account_id__from: from,
  account_id__to: to,
  amount__from: usd(20000),
  amount__to: usd(20000),
  transaction_at: localMoment('2026-12-14T10:00:00.000+01:00', 'Europe/Berlin'),
  transaction_at_source: 'typed',
  date_override: null,
  tags: [],
  categories,
  location_lat: null,
  location_lon: null,
  location_id: null,
})

async function rowOf(db: Database, table: string, id: string): Promise<SyncRow> {
  return (await db.exec<SyncRow>(`SELECT * FROM ${table} WHERE id = ?`, [id]))[0]!
}

describe('a transfer with no category, synced', () => {
  const dbs: Database[] = []
  let world: World | null = null
  afterEach(async () => {
    for (const db of dbs.splice(0)) await db.close()
    await world?.close()
    world = null
  })

  /** A database with the same two accounts (and the category Savings) on every device. */
  async function device(): Promise<Database> {
    const db = await newMigratedDb()
    dbs.push(db)
    await seedAccount(db, { id: 'card00000001', name: 'Card', created: T, updated: T })
    await seedAccount(db, { id: 'save00000001', name: 'Savings', created: T, updated: T })
    await seedTag(db, {
      id: 'savings00001',
      name: 'Savings',
      kind: 'category',
      created: T,
      updated: T,
    })
    return db
  }
  const card = asShortId('card00000001')
  const savings = asShortId('save00000001')

  it('TXN-03.18 two devices writing the same transfer, with no parts or with its part with no category, write rows that hash alike', async () => {
    const id = newId()
    const hashes: string[] = []
    for (const categories of [[], [none(usd(20000))]]) {
      const db = await device()
      // The import's batch writes one id on every device (`importTransactionId`), at one stamp.
      await new TransactionsRepository(db).writeBatch(
        [{ op: 'create', id, input: transfer(card, savings, categories) }],
        [],
        T,
      )
      hashes.push(await rowHash(TRANSACTIONS, await rowOf(db, 'transactions', id)))
    }
    expect(hashes[0]).toBe(hashes[1])
    // And it differs from the same transfer in Savings: the null is part of the row's text.
    const db = await device()
    const savingsPart = { ...none(usd(20000)), category_id: asShortId('savings00001') }
    await new TransactionsRepository(db).writeBatch(
      [{ op: 'create', id, input: transfer(card, savings, [savingsPart]) }],
      [],
      T,
    )
    expect(await rowHash(TRANSACTIONS, await rowOf(db, 'transactions', id))).not.toBe(hashes[0])
  })

  it('TXN-03.18 ACCT-07.14 a transfer with no category and a correction with a category travel as CSV unchanged', async () => {
    const src = await device()
    const dst = await newMigratedDb()
    dbs.push(dst)
    const t = await new TransactionsRepository(src).create(transfer(card, savings, []))
    const c = await new BalanceCorrectionsRepository(src).create({
      account_id: card,
      balance: usd(5000),
      corrected_at: localMoment('2026-12-14T12:00:00.000+01:00', 'Europe/Berlin'),
      category_id: asShortId('savings00001'),
    })

    await importAllTables(dst, await exportAllTables(src))

    expect(await rowOf(dst, 'transactions', t.id)).toEqual(await rowOf(src, 'transactions', t.id))
    expect((await rowOf(dst, 'transactions', t.id)).categories).toBe(
      '[{"category_id":null,"amount_value__from":20000,"amount_scale__from":2,"amount_value__to":20000,"amount_scale__to":2}]',
    )
    expect((await new TransactionsRepository(dst).findById(t.id))!.categories).toEqual([
      none(usd(20000)),
    ])
    expect(await rowOf(dst, 'balance_corrections', c.id)).toMatchObject({
      category_id: 'savings00001',
    })
    expect(await hashDatabase(dst)).toBe(await hashDatabase(src))
  })

  it('TXN-03.18 TXN-06.16 a transfer with no category edited on two devices merges through the GitHub CSV remote, its part with no category kept', async () => {
    const pair = await openPair('github')
    world = pair
    const [a, b] = pair.devices
    let id!: UUID
    let fees!: ShortId
    await start(pair, async (d) => {
      const card = await openAccount(d, 'Card')
      const cash = await openAccount(d, 'Cash')
      fees = (await d.tags.create({ kind: 'category', name: 'Bank fees' })).id
      id = (await d.transactions.create(transfer(card, cash, []))).id
    })
    // A adds a note; later B splits off a 2.00 fee: 198.00 arrives, with no category, and the
    // fee on the paying side.
    at(minute(1))
    await a.transactions.update(id, { description__user: 'to the wallet' })
    at(minute(2))
    const split = [
      none(usd(19800)),
      { category_id: fees, amount__from: usd(200), amount__to: usd(0) },
    ]
    await b.transactions.update(id, { amount__to: usd(19800), categories: split })

    at(minute(3))
    await a.sync()
    await settle([a, b], 4)
    await expectSound([a, b])
    for (const d of [a, b]) {
      const t = (await d.transactions.findById(id))!
      expect(t.categories, d.name).toEqual(split)
      expect(t.amount__to, d.name).toEqual(usd(19800))
    }
  })

  it('TXN-03.18 a transfer with no category recorded on one device arrives on the other as it was written', async () => {
    const pair = await openPair('github')
    world = pair
    const [a, b] = pair.devices
    let card!: ShortId
    let cash!: ShortId
    await start(pair, async (d) => {
      card = await openAccount(d, 'Card')
      cash = await openAccount(d, 'Cash')
    })
    at(minute(1))
    const id = (await a.transactions.create(transfer(card, cash, []))).id
    await settle([a, b], 2)
    expect(await rowOf(b.db, 'transactions', id)).toEqual(await rowOf(a.db, 'transactions', id))
    expect((await b.transactions.findById(id))!.categories).toEqual([none(usd(20000))])
  })
})
