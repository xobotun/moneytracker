import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { newMigratedDb, seedAccount, seedTag, seedTransaction } from '@/sync/__tests__/helpers'
import type { DecisionRecord, Proposal } from '@/import/types'
import type { Database } from '../../Database'
import { asShortId } from '../../shortId'
import { asUuid, type UUID } from '../../uuid'
import { ImportLinesRepository, type ImportLineWrite } from '../ImportLinesRepository'

const AT = '2026-01-01T00:00:00.000Z'
const STAMP = '2026-11-29T10:00:00.000Z'
const LATER = '2026-11-30T10:00:00.000Z'
const LATEST = '2026-12-01T10:00:00.000Z'

const A = asShortId('accA00000001')
const B = asShortId('accB00000001')
const C = asShortId('accC00000001')
const TX1 = asUuid('tx-1')
const TX2 = asUuid('tx-2')
const TX3 = asUuid('tx-3')
const KEY = 'Current|2026-01-02T17:41:07Z|2026-01-03T10:20:45Z|-1234|EUR'

/** One decision record of an Import at `at`, proposed and chosen by the app. */
const decided = (at: string, outcome: Proposal['action'] = 'create'): DecisionRecord => ({
  at,
  proposed: { outcome, reason: null, candidates: [], guesses: [] },
  chosen: { outcome, transaction_id: null, by: 'app' },
})

/** A Lidl card payment of account A, imported into TX1. */
function write(over: Partial<ImportLineWrite> = {}): ImportLineWrite {
  return {
    id: asUuid('line-1'),
    source: 'revolut-csv',
    account_id: A,
    line_key: KEY,
    occurrence: 1,
    line_at_utc: new Date('2026-01-02T17:41:07.000Z'),
    state: 'imported',
    replaced_by: null,
    transaction_id: TX1,
    text_match: 'lidl',
    kind: 'card_payment',
    raw: { Type: 'Card Payment', Description: 'Lidl', Amount: '-12.34' },
    written: { description__auto: { text: 'Lidl' } },
    decision: [decided(STAMP)],
    ...over,
  }
}

describe('ImportLinesRepository', () => {
  let db: Database
  let repo: ImportLinesRepository

  beforeEach(async () => {
    db = await newMigratedDb()
    repo = new ImportLinesRepository(db)
    for (const id of [A, B, C]) await seedAccount(db, { id, name: id, created: AT, updated: AT })
    await seedTag(db, {
      id: 'rewe00000001',
      name: 'Rewe',
      kind: 'merchant',
      created: AT,
      updated: AT,
    })
    await seedTag(db, {
      id: 'lidl00000001',
      name: 'Lidl',
      kind: 'merchant',
      created: AT,
      updated: AT,
    })
    for (const id of [TX1, TX2, TX3]) {
      await seedTransaction(db, { id, accountFrom: A, created: AT, updated: AT })
    }
  })
  afterEach(async () => {
    await db.close()
  })

  const record = (rows: ImportLineWrite[], stamp = STAMP) =>
    db.transaction((tx) => repo.recordIn(tx, rows, stamp))
  const forget = (ids: UUID[], stamp: string) =>
    db.transaction((tx) => repo.forgetIn(tx, ids, stamp))
  const stored = async (id: string) =>
    (await db.exec('SELECT * FROM import_lines WHERE id = ?', [id]))[0]!

  it('records a line and reads it back by key', async () => {
    const line = write()
    await record([line])

    expect(await repo.forKeys('revolut-csv', [KEY])).toEqual([
      {
        id: line.id,
        source: 'revolut-csv',
        account_id: A,
        line_key: KEY,
        occurrence: 1,
        line_at_utc: new Date('2026-01-02T17:41:07.000Z'),
        state: 'imported',
        replaced_by: null,
        transaction_id: TX1,
        text_match: 'lidl',
        kind: 'card_payment',
        raw: { Type: 'Card Payment', Description: 'Lidl', Amount: '-12.34' },
        written: { description__auto: { text: 'Lidl' } },
        decision: { records: [decided(STAMP)] },
        created_at_utc: new Date(STAMP),
        updated_at_utc: new Date(STAMP),
        deleted_at_utc: null,
      },
    ])
  })

  it('STAGE-04.18 an exception mark is stored in the decision log, kept and cleared by later writes', async () => {
    await record([write({ exception: true })])
    expect((await repo.forKeys('revolut-csv', [KEY]))[0]!.decision).toEqual({
      records: [decided(STAMP)],
      exception: true,
    })
    // A later write that says nothing about the mark keeps it.
    await record([write({ decision: [decided(LATER, 'record')] })], LATER)
    expect((await repo.forKeys('revolut-csv', [KEY]))[0]!.decision).toMatchObject({
      exception: true,
    })
    // An explicit false clears it.
    await record([write({ exception: false, decision: [decided(LATEST)] })], LATEST)
    const [line] = await repo.forKeys('revolut-csv', [KEY])
    expect(line!.decision).not.toHaveProperty('exception')
    expect(line!.decision!.records).toHaveLength(3)
  })

  it('STAGE-04.18 names the transactions of the live exception lines', async () => {
    await record([
      write({ exception: true }),
      write({ id: asUuid('line-2'), line_key: 'k2', transaction_id: TX2 }),
    ])
    expect([...(await repo.exceptionTransactionIds())]).toEqual([TX1])
    await forget([asUuid('line-1')], LATER)
    expect((await repo.exceptionTransactionIds()).size).toBe(0)
  })

  it('records an ignored line without a transaction, what it wrote or a log', async () => {
    await record([write({ state: 'skipped', transaction_id: null, written: null, decision: [] })])
    expect(await repo.forKeys('revolut-csv', [KEY])).toMatchObject([
      { state: 'skipped', transaction_id: null, written: null, decision: null },
    ])
  })

  it('recording an id again overwrites it, brings a forgotten row back and keeps its earlier decision records', async () => {
    await record([write()])
    await forget([asUuid('line-1')], LATER)
    await record(
      [
        write({
          state: 'joined',
          transaction_id: TX2,
          text_match: 'lidl sagt danke',
          written: null,
          decision: [decided(LATEST, 'add')],
        }),
      ],
      LATEST,
    )

    const [line] = await repo.forKeys('revolut-csv', [KEY])
    expect(line).toMatchObject({
      state: 'joined',
      transaction_id: TX2,
      text_match: 'lidl sagt danke',
      written: null,
      created_at_utc: new Date(STAMP),
      updated_at_utc: new Date(LATEST),
      deleted_at_utc: null,
    })
    expect(line!.decision!.records).toEqual([
      { ...decided(STAMP), undone_at: LATER },
      decided(LATEST, 'add'),
    ])
  })

  it('takes several new records of one line in one write, in their order', async () => {
    await record([write(), write({ decision: [decided(LATER, 'add')] })])
    const [line] = await repo.forKeys('revolut-csv', [KEY])
    expect(line!.decision!.records).toEqual([decided(STAMP), decided(LATER, 'add')])
  })

  it('reads a malformed decision log as one with no records, everywhere', async () => {
    await record([write(), write({ id: asUuid('line-2'), line_key: 'k2' })])
    await db.run(`UPDATE import_lines SET decision = ? WHERE id = 'line-1'`, [
      '{"records":"oops","note":"older shape"}',
    ])
    await db.run(`UPDATE import_lines SET decision = '[1, 2]' WHERE id = 'line-2'`)

    const read = async () =>
      Object.fromEntries(
        [
          ...(await repo.forKeys('revolut-csv', [KEY])),
          ...(await repo.forKeys('revolut-csv', ['k2'])),
        ].map((l) => [l.id, l.decision]),
      )
    expect(await read()).toEqual({
      'line-1': { records: [], note: 'older shape' },
      'line-2': { records: [] },
    })

    // Recording and forgetting read it the same way: the new record is the first.
    await record([write({ decision: [decided(LATER, 'add')] })], LATER)
    await forget([asUuid('line-2')], LATER)
    expect((await stored('line-2')).decision).toBe('[1, 2]')
    expect((await read())['line-1']).toEqual({
      records: [decided(LATER, 'add')],
      note: 'older shape',
    })
  })

  it('records a replaced pending line before the completed line that replaced it', async () => {
    // replaced_by references the table itself: the order of a write must not matter.
    const completed = write({ id: asUuid('line-2'), line_key: `${KEY}|completed` })
    const pending = write({ state: 'replaced', replaced_by: completed.id })
    await record([pending, completed])
    expect((await stored('line-1')).replaced_by).toBe('line-2')
  })

  it('forgetting marks the newest decision undone', async () => {
    await record([write()])
    await record([write({ decision: [decided(LATER, 'add')] })], LATER)
    await forget([asUuid('line-1')], LATEST)

    expect(await repo.forKeys('revolut-csv', [KEY])).toEqual([])
    const row = await stored('line-1')
    expect(row).toMatchObject({ updated_at_utc: LATEST, deleted_at_utc: LATEST })
    expect(JSON.parse(row.decision as string).records).toEqual([
      decided(STAMP),
      { ...decided(LATER, 'add'), undone_at: LATEST },
    ])

    // Forgetting it again changes nothing.
    await forget([asUuid('line-1')], '2026-12-31T00:00:00.000Z')
    expect(await stored('line-1')).toEqual(row)
  })

  it('storedIn reads the lines live or forgotten, and leaves out ids it does not hold', async () => {
    await record([write(), write({ id: asUuid('line-2'), line_key: `${KEY}|2` })])
    await forget([asUuid('line-2')], LATER)
    const read = await db.transaction((tx) =>
      repo.storedIn(tx, [asUuid('line-1'), asUuid('line-2'), asUuid('line-9')]),
    )
    expect(read.map((l) => [l.id, l.deleted_at_utc])).toEqual([
      ['line-1', null],
      ['line-2', new Date(LATER)],
    ])
  })

  it('putting lines back writes them as they were and marks only their Import’s records undone', async () => {
    // A pending line, recorded by an earlier Import, then replaced by a later one with no record of its own.
    const pending = write({
      state: 'pending',
      written: { amount__from: { value: -1234, scale: 2, currency: 'EUR' } },
    })
    await record([pending])
    const completed = write({
      id: asUuid('line-2'),
      line_key: `${KEY}|completed`,
      decision: [decided(LATER)],
    })
    await record(
      [{ ...pending, state: 'replaced', replaced_by: completed.id, decision: [] }, completed],
      LATER,
    )
    // A line recorded again by the later Import, with a record of its own.
    const again = write({ id: asUuid('line-3'), line_key: `${KEY}|3` })
    await record([again])
    await record([{ ...again, transaction_id: TX2, decision: [decided(LATER, 'revive')] }], LATER)

    const { decision: _p, ...pendingBack } = pending
    const { decision: _a, ...againBack } = again
    await db.transaction((tx) => repo.putBackIn(tx, [pendingBack, againBack], LATER, LATEST))

    expect(await stored('line-1')).toMatchObject({
      state: 'pending',
      replaced_by: null,
      updated_at_utc: LATEST,
      deleted_at_utc: null,
      written: JSON.stringify(pending.written),
    })
    expect(JSON.parse((await stored('line-1')).decision as string).records).toEqual([
      decided(STAMP),
    ])
    expect(await stored('line-3')).toMatchObject({ transaction_id: TX1, updated_at_utc: LATEST })
    expect(JSON.parse((await stored('line-3')).decision as string).records).toEqual([
      decided(STAMP),
      { ...decided(LATER, 'revive'), undone_at: LATEST },
    ])
  })

  it('forKeys finds a key under any account', async () => {
    await record([
      write(),
      write({ id: asUuid('line-2'), account_id: B, transaction_id: TX2 }),
      write({ id: asUuid('line-3'), source: 'revolut-pdf', transaction_id: TX3 }),
      write({ id: asUuid('line-4'), line_key: 'another', transaction_id: TX3 }),
    ])
    const found = await repo.forKeys('revolut-csv', [KEY, 'nothing'])
    expect(found.map((l) => [l.id, l.account_id])).toEqual([
      ['line-1', A],
      ['line-2', B],
    ])
    expect(await repo.forKeys('revolut-csv', [])).toEqual([])
  })

  it('inPeriod reads the rows of the accounts by their moment', async () => {
    const at = (iso: string) => new Date(iso)
    await record([
      write({ id: asUuid('before'), line_key: 'k0', line_at_utc: at('2026-01-31T23:59:59.999Z') }),
      write({ id: asUuid('first'), line_key: 'k1', line_at_utc: at('2026-02-01T00:00:00.000Z') }),
      write({ id: asUuid('late'), line_key: 'k2', line_at_utc: at('2026-02-20T00:00:00.000Z') }),
      write({
        id: asUuid('other-account'),
        line_key: 'k3',
        account_id: B,
        line_at_utc: at('2026-02-10T00:00:00.000Z'),
      }),
      write({
        id: asUuid('not-asked'),
        line_key: 'k4',
        account_id: C,
        line_at_utc: at('2026-02-10T00:00:00.000Z'),
      }),
      write({ id: asUuid('last'), line_key: 'k5', line_at_utc: at('2026-02-28T23:59:59.999Z') }),
      write({ id: asUuid('after'), line_key: 'k6', line_at_utc: at('2026-03-01T00:00:00.000Z') }),
      write({ id: asUuid('forgotten'), line_key: 'k7', line_at_utc: at('2026-02-15T00:00:00Z') }),
    ])
    await forget([asUuid('forgotten')], LATER)

    const lines = await repo.inPeriod(
      [A, B],
      at('2026-02-01T00:00:00.000Z'),
      at('2026-02-28T23:59:59.999Z'),
    )
    expect(lines.map((l) => l.id)).toEqual(['first', 'other-account', 'late', 'last'])
  })

  it('examples read the transaction as it is now', async () => {
    await record([write()])
    await db.run(`UPDATE transactions SET merchant_id = 'lidl00000001' WHERE id = ?`, [TX1])

    const examples = await repo.examples(['lidl'])
    expect(examples).toHaveLength(1)
    expect(examples[0]!.line.id).toBe('line-1')
    expect(examples[0]!.transaction).toMatchObject({
      id: TX1,
      merchant_id: 'lidl00000001',
      account_id__from: A,
    })
  })

  it('examples leave out deleted transactions and ignored lines', async () => {
    await db.run(`UPDATE transactions SET deleted_at_utc = ? WHERE id = ?`, [LATER, TX2])
    await record([
      write(),
      write({ id: asUuid('deleted-transaction'), line_key: 'k1', transaction_id: TX2 }),
      write({ id: asUuid('ignored'), line_key: 'k2', state: 'skipped', transaction_id: null }),
      write({ id: asUuid('pending'), line_key: 'k3', state: 'pending', transaction_id: TX3 }),
      write({ id: asUuid('joined'), line_key: 'k4', state: 'joined', transaction_id: TX3 }),
      write({ id: asUuid('forgotten'), line_key: 'k5' }),
      write({ id: asUuid('other-text'), line_key: 'k6', text_match: 'rewe' }),
    ])
    await forget([asUuid('forgotten')], LATER)

    const examples = await repo.examples(['lidl'])
    expect(examples.map((e) => [e.line.id, e.transaction.id]).sort()).toEqual([
      ['joined', TX3],
      ['line-1', TX1],
    ])
  })

  it('examples also find the lines whose transaction carries one of the merchants', async () => {
    await db.run(`UPDATE transactions SET merchant_id = 'rewe00000001' WHERE id = ?`, [TX2])
    await db.run(`UPDATE transactions SET merchant_id = 'lidl00000001' WHERE id = ?`, [TX3])
    await record([
      write(),
      write({
        id: asUuid('rewe-markt'),
        line_key: 'k1',
        text_match: 'rewe markt',
        transaction_id: TX2,
      }),
      write({
        id: asUuid('lidl-shop'),
        line_key: 'k2',
        text_match: 'lidl 123',
        transaction_id: TX3,
      }),
    ])

    const ids = async (texts: string[], merchants: string[] = []) =>
      (await repo.examples(texts, merchants.map(asShortId))).map((e) => e.line.id).sort()
    expect(await ids(['lidl'])).toEqual(['line-1'])
    expect(await ids(['lidl'], ['rewe00000001'])).toEqual(['line-1', 'rewe-markt'])
    expect(await ids([], ['rewe00000001', 'lidl00000001'])).toEqual(['lidl-shop', 'rewe-markt'])
    // A line found both ways comes once.
    expect(await ids(['lidl 123'], ['lidl00000001'])).toEqual(['lidl-shop'])
  })

  it('forTransactions reads the live lines that wrote to the transactions', async () => {
    await record([
      write(),
      write({ id: asUuid('pdf'), source: 'revolut-pdf', line_key: 'k1' }),
      write({ id: asUuid('second'), line_key: 'k2', transaction_id: TX2 }),
      write({ id: asUuid('third'), line_key: 'k3', transaction_id: TX3 }),
      write({ id: asUuid('forgotten'), line_key: 'k4', transaction_id: TX2 }),
    ])
    await forget([asUuid('forgotten')], LATER)

    const lines = await repo.forTransactions([TX1, TX2])
    expect(lines.map((l) => l.id).sort()).toEqual(['line-1', 'pdf', 'second'])
    expect(await repo.forTransactions([])).toEqual([])
  })

  it('claimedTransactionIds gives each account its own claimed rows and leaves out ignored lines', async () => {
    await record([
      write(),
      write({ id: asUuid('pdf-of-a'), source: 'revolut-pdf', line_key: 'k1' }),
      write({ id: asUuid('b'), line_key: 'k2', account_id: B, transaction_id: TX2 }),
      write({ id: asUuid('ignored'), line_key: 'k3', state: 'skipped', transaction_id: null }),
      // Not a statement line: it claims no row of a statement.
      write({ id: asUuid('receipt'), source: 'receipt', line_key: 'k4', transaction_id: TX3 }),
      write({ id: asUuid('forgotten'), line_key: 'k5', transaction_id: TX3 }),
    ])
    await forget([asUuid('forgotten')], LATER)

    const claimed = await repo.claimedTransactionIds([A, B, C])
    expect(claimed).toEqual(
      new Map([
        [A, new Set([TX1])],
        [B, new Set([TX2])],
        [C, new Set()],
      ]),
    )
  })

  it('newestPerAccount gives each account its newest moment and its sources', async () => {
    await record([
      write({ line_at_utc: new Date('2026-01-02T00:00:00.000Z') }),
      write({
        id: asUuid('pdf'),
        source: 'revolut-pdf',
        line_key: 'k1',
        line_at_utc: new Date('2026-02-02T00:00:00.000Z'),
      }),
      write({
        id: asUuid('b'),
        line_key: 'k2',
        account_id: B,
        transaction_id: TX2,
        line_at_utc: new Date('2026-01-15T00:00:00.000Z'),
      }),
      write({
        id: asUuid('b-forgotten'),
        source: 'revolut-savings-pdf',
        line_key: 'k3',
        account_id: B,
        transaction_id: TX2,
        line_at_utc: new Date('2026-03-01T00:00:00.000Z'),
      }),
    ])
    await forget([asUuid('b-forgotten')], LATER)

    expect(await repo.newestPerAccount()).toEqual([
      {
        account_id: A,
        sources: ['revolut-csv', 'revolut-pdf'],
        line_at: new Date('2026-02-02T00:00:00.000Z'),
      },
      { account_id: B, sources: ['revolut-csv'], line_at: new Date('2026-01-15T00:00:00.000Z') },
    ])
  })
})
