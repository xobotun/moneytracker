import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import type { ShortId } from '../../db/shortId'
import type { UUID } from '../../db/uuid'
import type { BudgetCountValues } from '../../db/types'
import { localMoment } from '../../db/LocalMoment'
import { EMPTY_COUNTS } from '../../db/repositories/budgets/counts'
import type { RuleNode } from '../../aggregation/types'
import { createBudgetEngine } from '../../budgets/engine'
import type { BudgetSettings, PeriodDefinition } from '../../budgets/types'
import { RateHistory } from '../../money/rateHistory'
import { CALENDAR_MONTH, EUR, settings, tagRule } from '../../budgets/__tests__/fixtures'
import type { SyncConflict, SyncOutcome } from '../types'
import {
  at,
  expectConverged,
  minute,
  openPair,
  start,
  type BackendKind,
  type Device,
  type World,
} from './devices'
import { openAccount, part } from './cornerCases/fixtures'

// The budget tables (migration 008) synced between two devices through the
// real orchestrator, on both backends: through `github` every JSON column
// (histories, rules, starts, counts) and every note goes through the CSV
// round trip. A and B have synced the shared data at C (devices.ts). A budget
// row syncs whole, latest wins (data design §1); `budget_counts` is derived:
// its timestamps are left out of the comparison and the hash, and a conflict
// on it is settled without a report (data design §5, RECOMPUTED_TABLES).

const AUG_25 = '2026-08-25'
const S650 = settings({ limit: EUR(650) })
const S700 = settings({ limit: EUR(700) })
const NAME = { colour: null, icon: null }

/** A budget's versions as [from, settings, follows], by `from`. */
async function versionsOf(device: Device, budget: ShortId) {
  return (await device.budgets.budgets.listVersions())
    .filter((v) => v.budget_id === budget)
    .map((v) => [v.from, v.settings, v.follows])
}

async function rowOf(device: Device, table: string, id: string) {
  return (await device.db.exec(`SELECT * FROM ${table} WHERE id = ?`, [id]))[0]
}

const countsConflicts = (outcomes: SyncOutcome[]): SyncConflict[] =>
  outcomes.flatMap((o) => o.conflicts).filter((c) => c.table === 'budget_counts')

describe.each(['memory', 'github'] as const)('budgets synced through %s', (kind: BackendKind) => {
  let world: World
  let a: Device
  let b: Device
  let coffee: ShortId
  let groceries: ShortId
  let work: ShortId
  let period: ShortId // a named period: the fixtures' 'month' (in S650) is no row
  let food: ShortId
  let other: ShortId
  let txn: UUID

  /** The shared data, created on the first device at T0: Food is S650 from 25 Aug. */
  async function seed(device: Device): Promise<void> {
    coffee = (await device.tags.create({ kind: 'category', name: 'Coffee' })).id
    groceries = (await device.tags.create({ kind: 'category', name: 'Groceries' })).id
    work = (await device.tags.create({ kind: 'tag', name: 'work' })).id
    period = (await device.budgets.periods.create('Month', AUG_25, CALENDAR_MONTH)).id
    food = (await device.budgets.budgets.create({ name: 'Food', ...NAME }, AUG_25, S650)).id
    other = (await device.budgets.budgets.create({ name: 'Other', ...NAME }, AUG_25, S650)).id
    // 10 USD of groceries on 10 Sep.
    const wallet = await openAccount(device, 'Wallet')
    const groceriesPart = part(groceries, 1000)
    const created = await device.transactions.create({
      account_id__from: wallet,
      account_id__to: null,
      amount__from: groceriesPart.amount__from,
      amount__to: groceriesPart.amount__to,
      transaction_at: localMoment('2026-09-10T09:00:00.000+00:00', 'UTC'),
      date_override: null,
      tags: [],
      categories: [groceriesPart],
      merchant_id: null,
      location_lat: null,
      location_lon: null,
      location_id: null,
    })
    txn = created.id
  }

  beforeEach(async () => {
    ;[a, b] = (world = await openPair(kind)).devices
  })

  afterEach(async () => {
    await world.close()
  })

  it('two devices edit one budget before syncing: the later save wins the whole row', async () => {
    await start(world, seed)
    const R: RuleNode = {
      type: 'all',
      negated: false,
      children: [tagRule(groceries), tagRule(work, true)],
    }
    at(minute(1))
    await a.budgets.budgets.replaceVersions(food, [
      { from: AUG_25, value: S650 },
      { from: '2026-10-23', value: S700 },
    ])
    at(minute(2))
    await b.budgets.budgets.replaceVersions(food, [
      { from: AUG_25, value: S650 },
      { from: '2026-11-25', value: { ...S650, rule: R } },
    ])
    at(minute(3))
    await a.sync()
    at(minute(4))
    const onB = await b.sync()
    at(minute(5))
    await a.sync()

    // A's October change is lost: the cost data design §1 accepts, reported once.
    expect(onB.conflicts.map((c) => [c.table, c.primaryKey, c.winner])).toEqual([
      ['budgets', food, 'local'],
    ])
    for (const device of [a, b]) {
      expect(await versionsOf(device, food), device.name).toEqual([
        [AUG_25, S650, false],
        ['2026-11-25', { ...S650, rule: R }, false],
      ])
    }
    await expectConverged([a, b], minute(6))
  })

  // PERIOD-13.5, A2 round 4 (option C): the restart markers sync with their rows, whole, and the
  // two devices end with equal hashes whichever syncs first.
  it.each(['the writer', 'the other device'] as const)(
    'PERIOD-13.5 marked versions, a marked definition and a marked page order sync with equal hashes, %s syncing first',
    async (first) => {
      await start(world, seed)
      const R22 = '2026-11-22'
      at(minute(1))
      await a.budgets.budgets.replaceVersions(food, [
        { from: AUG_25, value: S650 },
        { from: '2026-11-25', value: S700, follows: true, from_restart: R22 },
      ])
      await a.budgets.periods.replaceVersions(period, [
        { from: AUG_25, value: CALENDAR_MONTH },
        {
          from: '2026-11-25',
          value: { ...(CALENDAR_MONTH as Extract<PeriodDefinition, { kind: 'months' }>), day: 25 },
          follows: true,
          from_restart: R22,
        },
      ])
      const g = await a.budgets.groups.create({
        name: 'Home',
        icon: { kind: 'emoji', emoji: '🏠' },
        colour: '#16a34a',
      })
      await a.budgets.groups.replaceArrangements([
        { from: AUG_25, value: { groups: [], ungrouped: [food, other] } },
        {
          from: '2026-11-25',
          value: {
            groups: [{ group_id: g.id, inside: 'shared', below: { kind: 'shared' }, budget_ids: [food] }],
            ungrouped: [other],
          },
          period_id: period,
          from_restart: R22,
        },
      ])
      const order = first === 'the writer' ? [a, b, a] : [b, a, b, a]
      for (const [i, device] of order.entries()) {
        at(minute(2 + i))
        await device.sync()
      }
      for (const device of [a, b]) {
        expect(
          (await device.budgets.budgets.listVersions())
            .filter((v) => v.budget_id === food)
            .map((v) => [v.from, v.from_restart]),
          device.name,
        ).toEqual([
          [AUG_25, null],
          ['2026-11-25', R22],
        ])
        expect(
          (await device.budgets.periods.listVersions())
            .filter((v) => v.period_id === period)
            .map((v) => [v.from, v.from_restart]),
          device.name,
        ).toEqual([
          [AUG_25, null],
          ['2026-11-25', R22],
        ])
        expect(
          (await device.budgets.groups.listArrangements()).map((v) => [v.from, v.from_restart]),
          device.name,
        ).toEqual([
          [AUG_25, null],
          ['2026-11-25', R22],
        ])
      }
      await expectConverged([a, b], minute(10))
    },
  )

  it('a tag merge synced from another device rewrites the budget rule', async () => {
    await start(world, async (device) => {
      await seed(device)
      await device.budgets.budgets.replaceVersions(food, [
        { from: AUG_25, value: { ...S650, rule: tagRule(coffee) } },
      ])
    })
    at(minute(1))
    await b.tags.merge(coffee, groceries)
    await b.sync()
    at(minute(2))
    await a.budgets.budgets.replaceVersions(food, [
      { from: AUG_25, value: { ...S650, rule: tagRule(coffee), limit: EUR(700) } },
    ])
    at(minute(3))
    await a.sync()

    // A's save wins the row; the merged tag in it is redirected without a stamp.
    expect(await versionsOf(a, food)).toEqual([
      [AUG_25, { ...S650, rule: tagRule(groceries), limit: EUR(700) }, false],
    ])
    expect(await rowOf(a, 'budgets', food)).toMatchObject({ updated_at_utc: minute(2) })
    at(minute(4))
    await b.sync()
    expect(await rowOf(b, 'budgets', food)).toEqual(await rowOf(a, 'budgets', food))
    await expectConverged([a, b], minute(5))
  })

  it('counts written on two devices converge without a conflict', async () => {
    await start(world, seed)
    const counted = (ids: ShortId[]): BudgetCountValues => ({ counted: ids, not_counted: [] })
    at(minute(1))
    await a.budgets.counts.write([{ id: txn, values: counted([food]) }])
    at(minute(2))
    await b.budgets.counts.write([{ id: txn, values: counted([food]) }])
    at(minute(3))
    const first = [await a.sync()]
    at(minute(4))
    first.push(await b.sync())
    expect(first.map((o) => o.conflicts)).toEqual([[], []])

    at(minute(5))
    await a.budgets.counts.write([{ id: txn, values: EMPTY_COUNTS }])
    at(minute(6))
    await b.budgets.counts.write([{ id: txn, values: counted([food, other].sort()) }])
    at(minute(7))
    const second = [await a.sync()]
    at(minute(8))
    second.push(await b.sync()) // both changed the row: settled by time, B's
    at(minute(9))
    second.push(await a.sync())
    expect(second.map((o) => o.decision)).toEqual(['upload-local', 'merge', 'merge'])
    expect(second.map((o) => o.conflicts)).toEqual([[], [], []])

    const onB = await rowOf(b, 'budget_counts', txn)
    expect(onB).toMatchObject({
      counted: JSON.stringify([food, other].sort()),
      updated_at_utc: minute(6),
    })
    expect(await rowOf(a, 'budget_counts', txn)).toEqual(onB)
    await expectConverged([a, b], minute(10))
  })

  it.each(['the period', 'one budget'] as const)(
    'two devices adding starts to one period keep one list (%s)',
    async (owner) => {
      await start(world, seed)
      const budget = owner === 'the period' ? null : food
      at(minute(1))
      await a.budgets.periods.addStart(period, budget, '2026-11-20')
      at(minute(2))
      await b.budgets.periods.addStart(period, budget, '2026-11-25')
      at(minute(3))
      await a.sync()
      at(minute(4))
      await b.sync()
      at(minute(5))
      await a.sync()

      // The later row's list (data design §6): A's 20 Nov is lost.
      for (const device of [a, b]) {
        expect(
          (await device.budgets.periods.listStarts()).map((s) => [
            s.period_id,
            s.budget_id,
            s.date,
          ]),
          device.name,
        ).toEqual([[period, budget, '2026-11-25']])
      }
      await expectConverged([a, b], minute(6))
    },
  )

  it('a move’s note with a comma and quotes survives the round trip', async () => {
    await start(world, seed)
    at(minute(1))
    await a.budgets.moves.create([
      {
        made_on: '2026-11-15',
        from_budget_id: null,
        from_date: null,
        to_budget_id: food,
        to_date: '2026-11-15',
        amount: EUR(50),
        note: 'Sofa, "big"',
        spread_of: null,
      },
    ])
    at(minute(2))
    await a.sync()
    at(minute(3))
    await b.sync()

    const onB = await b.budgets.moves.list()
    expect(onB.map((m) => m.note)).toEqual(['Sofa, "big"'])
    expect(onB).toEqual(await a.budgets.moves.list())
    await expectConverged([a, b], minute(4))
  })

  // What the budgets store does with `budget_counts`, done here by hand with
  // the real engine: after every change and after every sync (`loadIfAny`) a
  // device works its counts out again and writes the rows that differ. Two
  // devices that each rewrite one transaction's row before syncing meet in a
  // conflict the merge settles silently (possibly stale); the next check
  // rewrites it, and the devices settle with the same rows and no more
  // writes — no conflict reported, no ping-pong.
  it('counts each device checks after every change and sync settle without a conflict', async () => {
    const by = (tag: ShortId): BudgetSettings => ({
      ...S650,
      period_id: period,
      rule: tagRule(tag),
    })
    await start(world, async (device) => {
      await seed(device)
      await device.budgets.budgets.replaceVersions(food, [{ from: AUG_25, value: by(groceries) }])
      expect(await check(device)).toBe(1) // txn counts in Food (and Other, which counts everything)
    })
    expect(await check(b)).toBe(0)

    at(minute(1))
    await a.budgets.budgets.replaceVersions(food, [{ from: AUG_25, value: by(coffee) }])
    expect(await check(a)).toBe(1) // txn leaves Food
    at(minute(2))
    const groceriesBudget = (
      await b.budgets.budgets.create({ name: 'Groceries', ...NAME }, AUG_25, by(groceries))
    ).id
    expect(await check(b)).toBe(1) // txn counts in Groceries too

    // Each device syncs, then checks its counts (Settings' `loadIfAny`), in
    // turn, until a whole round neither syncs nor writes anything.
    const outcomes: SyncOutcome[] = []
    const rewrites = { A: 0, B: 0 }
    let step = 3
    let quiet = false
    for (let round = 1; round <= 4 && !quiet; round++) {
      quiet = true
      for (const device of [a, b]) {
        at(minute(step++))
        const outcome = await device.sync()
        outcomes.push(outcome)
        const written = await check(device)
        rewrites[device.name as 'A' | 'B'] += written
        if (outcome.decision !== 'none' || written > 0) quiet = false
      }
    }
    expect(quiet, 'the devices settled').toBe(true)
    expect(countsConflicts(outcomes)).toEqual([])
    // The row a merge left stale is rewritten once on each device, no more.
    expect(rewrites).toEqual({ A: 1, B: 1 })
    for (const device of [a, b]) {
      expect(await device.budgets.counts.list(), device.name).toMatchObject([
        { id: txn, counted: [groceriesBudget, other].sort(), not_counted: [] },
      ])
    }
    await expectConverged([a, b], minute(step))
  })

  /**
   * The budgets store's counts check: every live transaction's counts as the
   * engine places them over what `device` holds, the differing rows written.
   * Returns how many rows it wrote.
   */
  async function check(device: Device): Promise<number> {
    const repos = device.budgets
    const [transactions, tags, accounts, budgets, budgetVersions, periods, periodVersions] =
      await Promise.all([
        device.transactions.list(),
        device.tags.listAll(),
        device.accounts.list(),
        repos.budgets.list(),
        repos.budgets.listVersions(),
        repos.periods.list(),
        repos.periods.listVersions(),
      ])
    const [periodStarts, arrangements, overrides, moves] = await Promise.all([
      repos.periods.listStarts(),
      repos.groups.listArrangements(),
      repos.overrides.list(),
      repos.moves.list(),
    ])
    const { counts } = createBudgetEngine().compute({
      today: '2026-11-15',
      shownDate: '2026-11-15',
      historyLength: 0,
      transactions,
      tags,
      accounts,
      budgets,
      budgetVersions,
      periods,
      periodVersions,
      periodStarts,
      arrangements,
      overrides,
      moves,
      rates: RateHistory.fromApplied([]),
      journeyDates: new Map(),
    })
    return repos.counts.write(
      transactions.map((t) => ({ id: t.id, values: counts.get(t.id) ?? EMPTY_COUNTS })),
    )
  }
})
