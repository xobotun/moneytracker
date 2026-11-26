import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { Database } from '@/db/Database'
import { asShortId, type ShortId } from '@/db/shortId'
import { asUuid } from '@/db/uuid'
import { newMigratedDb, seedAccount, seedTransaction } from '@/sync/__tests__/helpers'
import type { RuleNode } from '@/aggregation/types'
import type { BudgetRepositories } from '@/budgets/repository'
import type { Arrangement, BudgetSettings } from '@/budgets/types'
import {
  CALENDAR_MONTH,
  CALENDAR_WEEK,
  EUR,
  group,
  settings,
  tagRule,
} from '@/budgets/__tests__/fixtures'
import { createSqliteBudgetRepositories } from '..'
import { DELETED_WITH_COUNTS } from '../counts'

// How the SQLite budget repositories lay the data out in the tables
// (docs/plans/2026-11-14-budgets-data-design.md): cumulative histories in the
// budget, period and group rows, starts as JSON arrays, moves in columns, and
// no write when nothing changes. What the repositories promise through their
// interfaces is src/budgets/__tests__/repositoryContract.ts.

const NAME = { colour: null, icon: null }
const LOOK = { name: 'Household', icon: { kind: 'emoji', emoji: '🏠' }, colour: '#112233' } as const
const S = settings({ period_id: asShortId('pay'), limit: EUR(650) })
const S700: BudgetSettings = { ...S, limit: EUR(700) }
const R: RuleNode = {
  type: 'all',
  negated: false,
  children: [tagRule('food'), tagRule('work', true)],
}

/** A deep copy with every object's keys in reverse order, as a form may build it. */
function reversedKeys<T>(value: T): T {
  if (Array.isArray(value)) return value.map(reversedKeys) as T
  if (value === null || typeof value !== 'object') return value
  return Object.fromEntries(
    Object.entries(value)
      .reverse()
      .map(([k, v]) => [k, reversedKeys(v)]),
  ) as T
}

const order = (from: string, value: Arrangement) => ({ from, value })

describe('SQLite budget repositories: storage', () => {
  let db: Database
  let repos: BudgetRepositories

  beforeEach(async () => {
    db = await newMigratedDb()
    let tick = 0
    const now = () => new Date(Date.parse('2026-11-14T10:00:00.000Z') + 1000 * tick++)
    repos = createSqliteBudgetRepositories(db, now)
  })
  afterEach(async () => {
    await db.close()
  })

  async function row(table: string, id: string): Promise<Record<string, unknown>> {
    return (await db.exec(`SELECT * FROM ${table} WHERE id = ?`, [id]))[0]!
  }
  async function history(table: string, id: string): Promise<unknown> {
    return JSON.parse((await row(table, id)).history as string)
  }

  it('a budget row holds its history as cumulative entries', async () => {
    const rent = await repos.budgets.create({ name: 'Rent', ...NAME }, '2026-08-25', S)
    const food = await repos.budgets.create({ name: 'Food', ...NAME }, '2026-08-25', S)
    await repos.budgets.replaceVersions(food.id, [
      { from: '2026-08-25', value: S },
      { from: '2026-10-23', value: S700 },
      { from: '2026-11-25', value: { ...S700, rule: R } },
    ])
    const household = await repos.groups.create(LOOK)
    await repos.groups.replaceArrangements([
      order('2026-08-25', {
        groups: [group(household.id, 'shared', { kind: 'shared' }, [rent.id, food.id])],
        ungrouped: [],
      }),
    ])
    // Data design §2: the first entry complete, the later ones only what changed.
    expect(await history('budgets', food.id)).toStrictEqual([
      { from: '2026-08-25', set: { ...S, counting: true, group_id: household.id, place: 1 } },
      { from: '2026-10-23', set: { limit: { value: 70000, scale: 2, currency: 'EUR' } } },
      { from: '2026-11-25', set: { rule: R } },
    ])
  })

  it("an order change writes places and the group's history and leaves the settings", async () => {
    const food = await repos.budgets.create({ name: 'Food', ...NAME }, '2026-11-14', S)
    await repos.budgets.replaceVersions(food.id, [
      { from: '2026-11-14', value: S },
      { from: '2026-12-01', value: S700, follows: true },
    ])
    const versions = await repos.budgets.listVersions()
    const g = await repos.groups.create(LOOK)
    await repos.groups.replaceArrangements([
      order('2026-11-14', {
        groups: [group(g.id, 'shared', { kind: 'shared' }, [food.id])],
        ungrouped: [],
      }),
    ])
    expect(await history('budgets', food.id)).toStrictEqual([
      { from: '2026-11-14', set: { ...S, counting: true, group_id: g.id, place: 0 } },
      { from: '2026-12-01', set: { limit: S700.limit }, follows: true },
    ])
    expect(await history('budget_groups', g.id)).toStrictEqual([
      {
        from: '2026-11-14',
        set: { place: 0, inside: 'shared', below: { kind: 'shared' }, ended: false },
      },
    ])
    const after = await repos.budgets.listVersions()
    expect(after.map((v) => [v.from, v.settings, v.follows])).toEqual(
      versions.map((v) => [v.from, v.settings, v.follows]),
    )
  })

  it("starts: a budget's own with their period, the whole period's as days", async () => {
    const p = await repos.periods.create('Month', '2026-11-14', CALENDAR_MONTH)
    const food = await repos.budgets.create({ name: 'Food', ...NAME }, '2026-11-14', S)
    await repos.periods.addStart(p.id, food.id, '2026-11-18')
    await repos.periods.addStart(p.id, null, '2026-11-20')
    expect((await row('budgets', food.id)).starts).toBe(
      `[{"period_id":"${p.id}","date":"2026-11-18"}]`,
    )
    expect((await row('budget_periods', p.id)).starts).toBe('["2026-11-20"]')
  })

  it('starts: one that runs one full period carries runs, the others are stored as before', async () => {
    const p = await repos.periods.create('Month', '2026-11-14', CALENDAR_MONTH)
    const food = await repos.budgets.create({ name: 'Food', ...NAME }, '2026-11-14', S)
    await repos.periods.addStart(p.id, food.id, '2026-11-25', 'to_period_end')
    await repos.periods.addStart(p.id, food.id, '2026-11-18', 'one_period')
    await repos.periods.addStart(p.id, null, '2026-11-20', 'one_period')
    await repos.periods.addStart(p.id, null, '2026-11-10')
    expect((await row('budgets', food.id)).starts).toBe(
      `[{"period_id":"${p.id}","date":"2026-11-18","runs":"one_period"},` +
        `{"period_id":"${p.id}","date":"2026-11-25"}]`,
    )
    expect((await row('budget_periods', p.id)).starts).toBe(
      '["2026-11-10",{"date":"2026-11-20","runs":"one_period"}]',
    )
    // Back to the period's end: the plain form again.
    await repos.periods.addStart(p.id, null, '2026-11-20', 'to_period_end')
    expect((await row('budget_periods', p.id)).starts).toBe('["2026-11-10","2026-11-20"]')
  })

  it('reads starts in either form, a start without runs running to the period end, by date', async () => {
    const p = await repos.periods.create('Month', '2026-11-14', CALENDAR_MONTH)
    const food = await repos.budgets.create({ name: 'Food', ...NAME }, '2026-11-14', S)
    // As another device may have written them: unsorted, the forms mixed.
    await db.run('UPDATE budget_periods SET starts = ? WHERE id = ?', [
      '[{"date":"2026-11-20","runs":"one_period"},"2026-11-05",{"date":"2026-11-12"}]',
      p.id,
    ])
    await db.run('UPDATE budgets SET starts = ? WHERE id = ?', [
      `[{"period_id":"${p.id}","date":"2026-11-18"}]`,
      food.id,
    ])
    expect((await repos.periods.listStarts()).map((s) => [s.date, s.budget_id, s.runs])).toEqual([
      ['2026-11-05', null, 'to_period_end'],
      ['2026-11-12', null, 'to_period_end'],
      ['2026-11-18', food.id, 'to_period_end'],
      ['2026-11-20', null, 'one_period'],
    ])
    // A write sorts them by date, not by the text of the array.
    await repos.periods.addStart(p.id, null, '2026-11-15')
    expect((await row('budget_periods', p.id)).starts).toBe(
      '["2026-11-05","2026-11-12","2026-11-15",{"date":"2026-11-20","runs":"one_period"}]',
    )
  })

  it("keeps starts sorted: a budget's by date then period, a period's by day", async () => {
    const month = await repos.periods.create('Month', '2026-11-14', CALENDAR_MONTH)
    const week = await repos.periods.create('Week', '2026-11-14', CALENDAR_WEEK)
    const [a, b] = [month.id, week.id].sort()
    const food = await repos.budgets.create({ name: 'Food', ...NAME }, '2026-11-14', S)
    await repos.periods.addStart(b!, food.id, '2026-11-20')
    await repos.periods.addStart(a!, food.id, '2026-11-20')
    await repos.periods.addStart(b!, food.id, '2026-11-18')
    await repos.periods.addStart(month.id, null, '2026-11-25')
    await repos.periods.addStart(month.id, null, '2026-11-20')
    expect(JSON.parse((await row('budgets', food.id)).starts as string)).toEqual([
      { period_id: b, date: '2026-11-18' },
      { period_id: a, date: '2026-11-20' },
      { period_id: b, date: '2026-11-20' },
    ])
    expect((await row('budget_periods', month.id)).starts).toBe('["2026-11-20","2026-11-25"]')
  })

  it("a move's columns", async () => {
    const dest = await repos.budgets.create({ name: 'Holiday', ...NAME }, '2026-11-14', S)
    const [m] = await repos.moves.create([
      {
        made_on: '2026-11-14',
        from_budget_id: null,
        from_date: null,
        to_budget_id: dest.id,
        to_date: '2026-11-20',
        amount: EUR(10),
        note: '', // no note: stored as NULL
        spread_of: null,
      },
    ])
    const columns = await db.exec(
      `SELECT budget_id__from, period_date__from, budget_id__to, period_date__to,
              amount_value, amount_scale, amount_currency, note, spread_of
       FROM budget_moves WHERE id = ?`,
      [m!.id],
    )
    expect(Object.values(columns[0]!)).toEqual([
      null,
      null,
      dest.id,
      '2026-11-20',
      1000,
      2,
      'EUR',
      null,
      null,
    ])
    expect(m!.note).toBeNull()
  })

  // Review focus 2: an unchanged row keeps its updated_at_utc, which is part of the sync hash.
  it('a replaceVersions that changes nothing writes nothing', async () => {
    const food = await repos.budgets.create({ name: 'Food', ...NAME }, '2026-11-14', S)
    await repos.budgets.replaceVersions(food.id, [
      { from: '2026-11-14', value: { ...S, rule: R } },
      { from: '2026-12-01', value: S700, follows: true },
    ])
    const stamp = (await row('budgets', food.id)).updated_at_utc
    const writes = db.mutationCounter

    // As a form builds them: fresh objects, every key in another order, follows false.
    await repos.budgets.replaceVersions(food.id, [
      { from: '2026-11-14', value: reversedKeys({ ...S, rule: R }), follows: false },
      { from: '2026-12-01', value: reversedKeys(S700), follows: true },
    ])
    expect(db.mutationCounter).toBe(writes)
    expect((await row('budgets', food.id)).updated_at_utc).toBe(stamp)
  })

  it('a replaceVersions that changes nothing writes nothing over a history written outside the codec', async () => {
    const food = await repos.budgets.create({ name: 'Food', ...NAME }, '2026-11-14', S)
    // As a raw rewrite may leave it (a tag merge): a later entry that changes nothing.
    const entries = (await history('budgets', food.id)) as unknown[]
    await db.run('UPDATE budgets SET history = ? WHERE id = ?', [
      JSON.stringify([...entries, { from: '2026-12-01', set: { pace: S.pace } }]),
      food.id,
    ])
    const stamp = (await row('budgets', food.id)).updated_at_utc
    const writes = db.mutationCounter

    const versions = await repos.budgets.listVersions()
    await repos.budgets.replaceVersions(
      food.id,
      versions.map((v) => ({ from: v.from, value: v.settings, follows: v.follows })),
    )
    expect(db.mutationCounter).toBe(writes)
    expect((await row('budgets', food.id)).updated_at_utc).toBe(stamp)
  })

  it('every write that changes nothing writes nothing', async () => {
    const food = await repos.budgets.create(
      { name: 'Food', colour: '#ff0000', icon: { kind: 'emoji', emoji: '🍎' } },
      '2026-11-14',
      S,
    )
    const p = await repos.periods.create('Month', '2026-11-14', CALENDAR_MONTH)
    const g = await repos.groups.create(LOOK)
    const arrangement = order('2026-11-14', {
      groups: [group(g.id, 'once', { kind: 'keep_out_all' }, [food.id])],
      ungrouped: [],
    })
    await repos.groups.replaceArrangements([arrangement])
    await repos.periods.addStart(p.id, null, '2026-11-20')
    await repos.periods.addStart(p.id, food.id, '2026-11-18')
    const [m, gone] = await repos.moves.create([
      {
        made_on: '2026-11-14',
        from_budget_id: null,
        from_date: null,
        to_budget_id: food.id,
        to_date: '2026-11-20',
        amount: EUR(10),
        note: 'pot',
        spread_of: null,
      },
      {
        made_on: '2026-11-14',
        from_budget_id: food.id,
        from_date: '2026-11-20',
        to_budget_id: null,
        to_date: null,
        amount: EUR(5),
        note: null,
        spread_of: null,
      },
    ])
    await repos.moves.remove([gone!.id])
    const AT = '2026-11-01T00:00:00.000Z'
    await seedAccount(db, { id: 'wallet000001', name: 'Wallet', created: AT, updated: AT })
    const t = asUuid('019a0000-0000-7000-8000-000000000001')
    await seedTransaction(db, { id: t, accountFrom: 'wallet000001', created: AT, updated: AT })
    const cleared = asUuid('019a0000-0000-7000-8000-000000000002')
    await seedTransaction(db, {
      id: cleared,
      accountFrom: 'wallet000001',
      created: AT,
      updated: AT,
    })
    await repos.overrides.set(food.id, t, 'in')
    await repos.overrides.set(food.id, cleared, 'out')
    await repos.overrides.clear(food.id, cleared)
    await repos.counts.write([{ id: t, values: { counted: [food.id], not_counted: [] } }])
    const writes = db.mutationCounter

    await repos.budgets.update(food.id, {
      name: 'Food',
      colour: '#ff0000',
      icon: { kind: 'emoji', emoji: '🍎' },
    })
    await repos.budgets.setArchived(food.id, false)
    await repos.budgets.setHidden(food.id, false)
    await repos.budgets.replaceVersions(food.id, [{ from: '2026-11-14', value: reversedKeys(S) }])
    await repos.periods.rename(p.id, 'Month')
    await repos.periods.setArchived(p.id, false)
    await repos.periods.replaceVersions(p.id, [
      { from: '2026-11-14', value: reversedKeys(CALENDAR_MONTH), follows: false },
    ])
    await repos.periods.addStart(p.id, null, '2026-11-20')
    await repos.periods.addStart(p.id, food.id, '2026-11-18')
    await repos.groups.update(g.id, { name: LOOK.name, icon: LOOK.icon, colour: LOOK.colour })
    await repos.groups.replaceArrangements([structuredClone(arrangement)])
    await repos.moves.update(m!.id, { note: 'pot', amount: EUR(10), to_date: '2026-11-20' })
    await repos.moves.remove([gone!.id])
    await repos.moves.restore([m!.id])
    await repos.overrides.set(food.id, t, 'in')
    await repos.overrides.clear(food.id, cleared)
    await repos.counts.write([{ id: t, values: { counted: [food.id], not_counted: [] } }])
    await db.transaction((tx) =>
      repos.writeVersionsIn(tx, {
        budgets: new Map([[food.id, [{ from: '2026-11-14', value: S }]]]),
        periods: new Map([[p.id, [{ from: '2026-11-14', value: CALENDAR_MONTH }]]]),
      }),
    )
    expect(db.mutationCounter).toBe(writes)

    await repos.budgets.setArchived(food.id, true)
    const archived = db.mutationCounter
    await repos.budgets.setArchived(food.id, true)
    await repos.budgets.setArchived(food.id, true, [{ from: '2026-11-14', value: S }])
    expect(db.mutationCounter).toBe(archived)

    // Unarchiving with new versions is one update of the row (call 21).
    await repos.budgets.setArchived(food.id, false, [
      { from: '2026-11-14', value: S },
      { from: '2026-12-01', value: S700 },
    ])
    expect(db.mutationCounter).toBe(archived + 1)
    expect((await repos.budgets.listVersions()).map((v) => v.settings)).toEqual([S, S700])
  })

  it('moving the start earlier keeps the first place, back to the floor given (calls 36, 51)', async () => {
    const food = await repos.budgets.create({ name: 'Food', ...NAME }, '2026-11-14', S)
    const g = await repos.groups.create(LOOK)
    const inG = { groups: [group(g.id, 'shared', { kind: 'shared' }, [food.id])], ungrouped: [] }
    // Placed from the start of the period holding today: folded into the 14 Nov entry.
    await repos.groups.replaceArrangements([order('2026-11-01', inG)])
    expect(await history('budgets', food.id)).toMatchObject([
      { from: '2026-11-14', set: { group_id: g.id, place: 0 } },
    ])

    // The store passes the start of the period that held the old start as the floor.
    await repos.budgets.replaceVersions(food.id, [{ from: '2026-11-01', value: S }], '2026-11-01')
    expect(await history('budgets', food.id)).toMatchObject([
      { from: '2026-11-01', set: { group_id: g.id, place: 0 } },
    ])
    expect((await repos.groups.listArrangements()).map((v) => [v.from, v.arrangement])).toEqual([
      ['2026-11-01', inG],
    ])

    // Further back, the place stops at the floor: not placed before it.
    await repos.budgets.replaceVersions(food.id, [{ from: '2026-09-01', value: S }], '2026-11-01')
    expect(await history('budgets', food.id)).toMatchObject([
      { from: '2026-09-01', set: { group_id: null, place: null } },
      { from: '2026-11-01', set: { group_id: g.id, place: 0 } },
    ])
  })

  // Final review R4: the budgets store read every deleted transaction's id by scanning the
  // transactions table on every load and save; a check needs only those with a counts row.
  it('lists the counts rows of deleted transactions, without reading the transactions table', async () => {
    const AT = '2026-11-01T00:00:00.000Z'
    await seedAccount(db, { id: 'wallet000001', name: 'Wallet', created: AT, updated: AT })
    const t = (n: number) => asUuid(`019a0000-0000-7000-8000-00000000000${n}`)
    for (const n of [1, 2, 3]) {
      await seedTransaction(db, { id: t(n), accountFrom: 'wallet000001', created: AT, updated: AT })
    }
    const food = await repos.budgets.create({ name: 'Food', ...NAME }, '2026-11-01', S)
    const counted = { counted: [food.id], not_counted: [] }
    await repos.counts.write([
      { id: t(1), values: counted },
      { id: t(2), values: counted },
    ])
    // t2 deleted with its row, t3 deleted with none, t1 live.
    await db.run(
      `UPDATE transactions SET deleted_at_utc = '2026-11-02T00:00:00.000Z' WHERE id IN (?, ?)`,
      [t(2), t(3)],
    )
    expect(await repos.counts.deletedTransactionIds()).toEqual([t(2)])
    const plan = await db.exec<{ detail: string }>(`EXPLAIN QUERY PLAN ${DELETED_WITH_COUNTS}`)
    // Each side through a covering index: the counts' primary key, the live transactions' own.
    expect(
      plan.map((p) => p.detail).filter((d) => /SCAN transactions(?! USING COVERING)/.test(d)),
    ).toEqual([])
  })

  it('without a floor, a start moved earlier moves no place', async () => {
    const food = await repos.budgets.create({ name: 'Food', ...NAME }, '2026-11-14', S)
    const g = await repos.groups.create(LOOK)
    const inG = { groups: [group(g.id, 'shared', { kind: 'shared' }, [food.id])], ungrouped: [] }
    await repos.groups.replaceArrangements([order('2026-11-01', inG)])
    await repos.budgets.replaceVersions(food.id, [{ from: '2026-11-01', value: S }])
    expect(await history('budgets', food.id)).toMatchObject([
      { from: '2026-11-01', set: { group_id: null, place: null } },
      { from: '2026-11-14', set: { group_id: g.id, place: 0 } },
    ])
  })

  it('a page order takes the latest stamp among the rows holding an entry on its day', async () => {
    const food = await repos.budgets.create({ name: 'Food', ...NAME }, '2026-11-14', S)
    const rent = await repos.budgets.create({ name: 'Rent', ...NAME }, '2026-11-01', S)
    const g = await repos.groups.create(LOOK)
    await repos.groups.replaceArrangements([
      order('2026-11-14', {
        groups: [group(g.id, 'shared', { kind: 'shared' }, [food.id])],
        ungrouped: [rent.id],
      }),
    ])
    // A later edit of Food's settings stamps its row only.
    await repos.budgets.replaceVersions(food.id, [{ from: '2026-11-14', value: S700 }])
    const foodStamp = (await repos.budgets.findById(food.id))!.updated_at_utc
    const groupStamp = (await repos.groups.list())[0]!.updated_at_utc
    expect(foodStamp.getTime()).toBeGreaterThan(groupStamp.getTime())
    const [first] = await repos.groups.listArrangements()
    expect(first).toMatchObject({
      from: '2026-11-14',
      created_at_utc: foodStamp,
      updated_at_utc: foodStamp,
    })
  })

  it('refuses a malformed history, naming the budget', async () => {
    const food = await repos.budgets.create({ name: 'Food', ...NAME }, '2026-11-14', S)
    await db.run(`UPDATE budgets SET history = '{"a":1}' WHERE id = ?`, [food.id])
    await expect(repos.budgets.listVersions()).rejects.toThrow(
      /Food: its history is not a list of entries/,
    )
  })

  it("writeVersionsIn writes budgets and periods on the caller's transaction", async () => {
    const food = await repos.budgets.create({ name: 'Food', ...NAME }, '2026-11-14', S)
    const p = await repos.periods.create('Month', '2026-11-14', CALENDAR_MONTH)
    await db.transaction((tx) =>
      repos.writeVersionsIn(tx, {
        budgets: new Map([
          [
            food.id,
            [
              { from: '2026-11-14', value: S },
              { from: '2026-12-01', value: S700, follows: true },
            ],
          ],
        ]),
        periods: new Map([
          [
            p.id,
            [
              { from: '2026-11-14', value: CALENDAR_MONTH },
              { from: '2027-01-01', value: CALENDAR_WEEK },
            ],
          ],
        ]),
      }),
    )
    expect(
      (await repos.budgets.listVersions()).map((v) => [v.from, v.settings, v.follows]),
    ).toEqual([
      ['2026-11-14', S, false],
      ['2026-12-01', S700, true],
    ])
    expect((await repos.periods.listVersions()).map((v) => [v.from, v.definition])).toEqual([
      ['2026-11-14', CALENDAR_MONTH],
      ['2027-01-01', CALENDAR_WEEK],
    ])
  })

  it("writeVersionsIn writes nothing when the caller's transaction fails", async () => {
    const food = await repos.budgets.create({ name: 'Food', ...NAME }, '2026-11-14', S)
    const before = await repos.budgets.listVersions()
    await expect(
      db.transaction(async (tx) => {
        await repos.writeVersionsIn(tx, {
          budgets: new Map([
            [
              food.id,
              [
                { from: '2026-11-14', value: S },
                { from: '2026-12-01', value: S700 },
              ],
            ],
          ]),
        })
        throw new Error('the tag write failed')
      }),
    ).rejects.toThrow('the tag write failed')
    expect(await repos.budgets.listVersions()).toEqual(before)
  })

  it('refuses two versions on one day before writing anything', async () => {
    const food = await repos.budgets.create({ name: 'Food', ...NAME }, '2026-11-14', S)
    const other = await repos.budgets.create({ name: 'Other', ...NAME }, '2026-11-14', S)
    const writes = db.mutationCounter
    await expect(
      db.transaction((tx) =>
        repos.writeVersionsIn(tx, {
          budgets: new Map<ShortId, { from: string; value: BudgetSettings }[]>([
            [food.id, [{ from: '2026-11-01', value: S700 }]],
            [
              other.id,
              [
                { from: '2026-11-14', value: S },
                { from: '2026-11-14', value: S700 },
              ],
            ],
          ]),
        }),
      ),
    ).rejects.toThrow(/Two versions start on 2026-11-14/)
    expect(db.mutationCounter).toBe(writes)
  })
})
