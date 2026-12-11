import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { asShortId, type ShortId } from '@/db/shortId'
import { asUuid, nameBasedId, type UUID } from '@/db/uuid'
import { EMPTY_COUNTS } from '@/db/repositories/budgets/counts'
import type { BudgetMoveInput, BudgetRepositories } from '../repository'
import type { Arrangement, BudgetSettings, PeriodDefinition, PeriodStart } from '../types'

// The contract the budget repositories keep. Step 1 ran it against the
// in-memory ones; step 2 runs it against the SQLite ones
// (src/db/repositories/budgets/), where settings versions, definitions, page
// orders and manual starts live inside the budget, period and group rows and
// take those rows' timestamps: a write that changes nothing keeps the row's
// updated_at_utc, a change moves it on.

const S: BudgetSettings = {
  flow: 'spending',
  rule: { type: 'everything' },
  into_accounts: [],
  limit_kind: 'at_most',
  limit: { value: 50000, scale: 2, currency: 'EUR' },
  currency: 'EUR',
  period_id: null,
  options: {
    date: 'accounted',
    refunds: 'subtract',
    later_dated: true,
    amount_side: 'auto',
    interest: false,
  },
  prorate_cut_short: true,
  pace: 'straight',
  carry_over: { leftover: { to: 'drop' }, overspend: { to: 'drop' }, expiry: { kind: 'never' } },
}
const S2: BudgetSettings = { ...S, limit: { value: 70000, scale: 2, currency: 'EUR' } }
const S3: BudgetSettings = { ...S, pace: 'off' }

const MONTHLY: PeriodDefinition = {
  kind: 'months',
  every: 1,
  day: 1,
  anchor: '2026-11',
  weekend_shift: 'none',
  weekend: [6, 7],
  salary: null,
}
const WEEKLY: PeriodDefinition = { kind: 'month_weeks' }

const UUID_V7 = /^[0-9a-f]{8}-[0-9a-f]{4}-7/

function move(toBudget: ShortId, over: Partial<BudgetMoveInput> = {}): BudgetMoveInput {
  return {
    made_on: '2026-11-14',
    from_budget_id: null,
    from_date: null,
    to_budget_id: toBudget,
    to_date: '2026-11-20',
    amount: { value: 1000, scale: 2, currency: 'EUR' },
    note: null,
    spread_of: null,
    ...over,
  }
}

/** What the contract runs against. */
export interface BudgetRepositoriesUnderTest {
  repos: BudgetRepositories
  close?: () => Promise<void>
  /** The id of a transaction that exists in the store (the SQLite run inserts a real one). */
  newTransactionId: () => Promise<UUID>
  /** Repositories built again over the same store: what a reload reads back. */
  reopen: () => Promise<BudgetRepositories>
}

/**
 * Runs the contract against the implementation `make` builds. Rows the
 * repositories can reference are created through the repositories themselves,
 * so the ids point at real rows (foreign keys are on). The one thing no
 * budget repository can create is a transaction: `newTransactionId` is the
 * caller's fixture hook.
 */
export function describeBudgetRepositories(
  name: string,
  make: (now: () => Date) => Promise<BudgetRepositoriesUnderTest>,
): void {
  describe(`${name}`, () => {
    let repos: BudgetRepositories
    let close: (() => Promise<void>) | undefined
    let newTransactionId: () => Promise<UUID>
    let reopen: () => Promise<BudgetRepositories>
    let tick: number

    beforeEach(async () => {
      tick = 0
      // A stepping clock: a second per call, from 2026-11-14T10:00:00.000Z.
      const now = () => new Date(Date.parse('2026-11-14T10:00:00.000Z') + 1000 * tick++)
      ;({ repos, close, newTransactionId, reopen } = await make(now))
    })

    /** The budget row's updated_at_utc: versions are kept inside it. */
    const budgetStamp = async (id: ShortId) =>
      (await repos.budgets.findById(id))!.updated_at_utc.getTime()
    const periodStamp = async (id: ShortId) =>
      (await repos.periods.findById(id))!.updated_at_utc.getTime()
    afterEach(async () => {
      await close?.()
    })

    describe('budgets', () => {
      it('creates a budget with its first version', async () => {
        const b = await repos.budgets.create(
          { name: 'Food', colour: null, icon: null },
          '2026-11-14',
          S,
        )
        expect(b.id).toHaveLength(12)
        expect(b).toMatchObject({ name: 'Food', archived_at_utc: null, hidden_at_utc: null })
        expect(await repos.budgets.listVersions()).toMatchObject([
          {
            id: nameBasedId('budget_versions', b.id, '2026-11-14'),
            budget_id: b.id,
            from: '2026-11-14',
            settings: S,
            follows: false,
            deleted_at_utc: null,
          },
        ])
      })

      it('lists budgets by creation then id', async () => {
        const a = await repos.budgets.create(
          { name: 'Zeta', colour: null, icon: null },
          '2026-11-14',
          S,
        )
        const b = await repos.budgets.create(
          { name: 'Alpha', colour: null, icon: null },
          '2026-11-14',
          S,
        )
        expect((await repos.budgets.list()).map((x) => x.id)).toEqual([a.id, b.id])
      })

      it('update changes only name, colour and icon, and moves updated_at_utc', async () => {
        const b = await repos.budgets.create(
          { name: 'Food', colour: null, icon: null },
          '2026-11-14',
          S,
        )
        await repos.budgets.update(b.id, { name: 'Groceries', colour: '#ff0000' })
        const after = (await repos.budgets.findById(b.id))!
        expect(after).toMatchObject({ name: 'Groceries', colour: '#ff0000', icon: null })
        expect(after.created_at_utc).toEqual(b.created_at_utc)
        expect(after.updated_at_utc.getTime()).toBeGreaterThan(b.updated_at_utc.getTime())
      })

      it('findById gives null for an unknown id', async () => {
        expect(await repos.budgets.findById(asShortId('nope00000000'))).toBeNull()
      })

      it('unarchiving clears hidden; hiding an active budget throws', async () => {
        const b = await repos.budgets.create(
          { name: 'Food', colour: null, icon: null },
          '2026-11-14',
          S,
        )
        await expect(repos.budgets.setHidden(b.id, true)).rejects.toThrow()
        await repos.budgets.setArchived(b.id, true)
        expect((await repos.budgets.findById(b.id))!.archived_at_utc).toBeInstanceOf(Date)
        await repos.budgets.setHidden(b.id, true)
        expect((await repos.budgets.findById(b.id))!.hidden_at_utc).toBeInstanceOf(Date)
        await repos.budgets.setArchived(b.id, false)
        expect(await repos.budgets.findById(b.id)).toMatchObject({
          archived_at_utc: null,
          hidden_at_utc: null,
        })
      })

      it('replaceVersions upserts by day and soft-deletes the rest', async () => {
        const b = await repos.budgets.create(
          { name: 'Food', colour: null, icon: null },
          '2026-11-14',
          S,
        )
        await repos.budgets.replaceVersions(b.id, [
          { from: '2026-11-14', value: S },
          { from: '2026-12-01', value: S2 },
        ])
        const two = await repos.budgets.listVersions()
        expect(two.map((v) => v.from)).toEqual(['2026-11-14', '2026-12-01'])
        const decId = two[1]!.id
        expect(decId).toBe(nameBasedId('budget_versions', b.id, '2026-12-01'))

        await repos.budgets.replaceVersions(b.id, [{ from: '2026-11-14', value: S }])
        expect((await repos.budgets.listVersions()).map((v) => v.from)).toEqual(['2026-11-14'])

        // The dropped day comes back as the same row, with the new settings.
        await repos.budgets.replaceVersions(b.id, [
          { from: '2026-11-14', value: S },
          { from: '2026-12-01', value: S3 },
        ])
        const back = await repos.budgets.listVersions()
        expect(back).toHaveLength(2)
        expect(back[1]).toMatchObject({ id: decId, settings: S3, deleted_at_utc: null })

        await expect(
          repos.budgets.replaceVersions(b.id, [
            { from: '2026-11-14', value: S },
            { from: '2026-11-14', value: S2 },
          ]),
        ).rejects.toThrow()
        // A refused list changes nothing.
        expect(await repos.budgets.listVersions()).toHaveLength(2)
      })

      // A re-stamp is an edit to sync: an unchanged row must keep its updated_at_utc, or it
      // would win a merge against another device's real edit of it.
      it('replaceVersions stamps only the rows it changes', async () => {
        const b = await repos.budgets.create(
          { name: 'Food', colour: null, icon: null },
          '2026-11-14',
          S,
        )
        await repos.budgets.replaceVersions(b.id, [
          { from: '2026-11-14', value: S },
          { from: '2026-12-01', value: S2 },
          { from: '2027-01-01', value: S3 },
        ])
        const before = await repos.budgets.listVersions()
        const stamped = await budgetStamp(b.id)

        // The same list again, as fresh objects with `follows` left out or false: nothing changes.
        await repos.budgets.replaceVersions(b.id, [
          { from: '2026-11-14', value: structuredClone(S), follows: false },
          { from: '2026-12-01', value: structuredClone(S2) },
          { from: '2027-01-01', value: structuredClone(S3), follows: false },
        ])
        expect(await repos.budgets.listVersions()).toEqual(before)
        expect(await budgetStamp(b.id)).toBe(stamped)

        // One changed, one dropped: the row is stamped.
        await repos.budgets.replaceVersions(b.id, [
          { from: '2026-11-14', value: S },
          { from: '2026-12-01', value: S3 },
        ])
        const after = await repos.budgets.listVersions()
        expect(await budgetStamp(b.id)).toBeGreaterThan(stamped)
        expect(after.map((v) => v.from)).toEqual(['2026-11-14', '2026-12-01'])
      })

      // Task 0b: a version saved as its period's start follows that start; the marker is part of
      // the row, so changing it alone is an edit to sync (L6).
      it('replaceVersions keeps follows as written, false when left out; a changed follows alone is a change', async () => {
        const b = await repos.budgets.create(
          { name: 'Food', colour: null, icon: null },
          '2026-11-14',
          S,
        )
        await repos.budgets.replaceVersions(b.id, [
          { from: '2026-11-14', value: S },
          { from: '2026-12-01', value: S2, follows: true },
        ])
        const before = await repos.budgets.listVersions()
        expect(before.map((v) => v.follows)).toEqual([false, true])
        const stamped = await budgetStamp(b.id)

        await repos.budgets.replaceVersions(b.id, [
          { from: '2026-11-14', value: S, follows: false },
          { from: '2026-12-01', value: S2 },
        ])
        const after = await repos.budgets.listVersions()
        expect(after.map((v) => v.follows)).toEqual([false, false])
        expect(await budgetStamp(b.id)).toBeGreaterThan(stamped)
      })

      it('replaceVersions leaves other budgets alone', async () => {
        const a = await repos.budgets.create(
          { name: 'A', colour: null, icon: null },
          '2026-11-14',
          S,
        )
        const b = await repos.budgets.create(
          { name: 'B', colour: null, icon: null },
          '2026-11-14',
          S,
        )
        const bStamped = await budgetStamp(b.id)
        await repos.budgets.replaceVersions(a.id, [{ from: '2026-11-01', value: S2 }])
        const versions = await repos.budgets.listVersions()
        expect(versions.filter((v) => v.budget_id === b.id)).toHaveLength(1)
        expect(versions.filter((v) => v.budget_id === a.id).map((v) => v.from)).toEqual([
          '2026-11-01',
        ])
        expect(await budgetStamp(b.id)).toBe(bStamped)
      })

      it('replaceVersions accepts a null settings version (archived)', async () => {
        const b = await repos.budgets.create(
          { name: 'Food', colour: null, icon: null },
          '2026-11-14',
          S,
        )
        await repos.budgets.replaceVersions(b.id, [
          { from: '2026-11-14', value: S },
          { from: '2026-12-01', value: null },
        ])
        expect((await repos.budgets.listVersions())[1]).toMatchObject({ settings: null })
      })

      it('archives with its versions in one call', async () => {
        const b = await repos.budgets.create(
          { name: 'Food', colour: null, icon: null },
          '2026-11-14',
          S,
        )
        const archived = [
          { from: '2026-11-14', value: S },
          { from: '2026-12-01', value: null },
        ]
        await repos.budgets.setArchived(b.id, true, archived)
        expect((await repos.budgets.findById(b.id))!.archived_at_utc).toBeInstanceOf(Date)
        expect((await repos.budgets.listVersions()).map((v) => v.settings)).toEqual([S, null])

        // Archiving it again with the same versions is no change (call 28).
        const stamped = await budgetStamp(b.id)
        await repos.budgets.setArchived(b.id, true, structuredClone(archived))
        expect(await budgetStamp(b.id)).toBe(stamped)

        await repos.budgets.setHidden(b.id, true)
        await repos.budgets.setArchived(b.id, false, [
          { from: '2026-11-14', value: S },
          { from: '2026-12-01', value: null },
          { from: '2027-01-01', value: S },
        ])
        expect(await repos.budgets.findById(b.id)).toMatchObject({
          archived_at_utc: null,
          hidden_at_utc: null,
        })
        expect((await repos.budgets.listVersions()).map((v) => v.settings)).toEqual([S, null, S])
      })

      it('restoreArchived puts the stamps and the versions back as given', async () => {
        const b = await repos.budgets.create(
          { name: 'Food', colour: null, icon: null },
          '2026-11-14',
          S,
        )
        const archivedAt = new Date('2026-11-20T10:00:00.000Z')
        const hiddenAt = new Date('2026-11-21T10:00:00.000Z')
        await repos.budgets.restoreArchived(b.id, archivedAt, hiddenAt, [
          { from: '2026-11-14', value: S },
          { from: '2026-12-01', value: null, follows: true },
        ])
        expect(await repos.budgets.findById(b.id)).toMatchObject({
          archived_at_utc: archivedAt,
          hidden_at_utc: hiddenAt,
        })
        expect(
          (await repos.budgets.listVersions()).map((v) => [v.from, v.settings, v.follows]),
        ).toEqual([
          ['2026-11-14', S, false],
          ['2026-12-01', null, true],
        ])

        // Not archived, it is not hidden either.
        await repos.budgets.restoreArchived(b.id, null, hiddenAt, [
          { from: '2026-11-14', value: S },
        ])
        expect(await repos.budgets.findById(b.id)).toMatchObject({
          archived_at_utc: null,
          hidden_at_utc: null,
        })
        expect((await repos.budgets.listVersions()).map((v) => v.from)).toEqual(['2026-11-14'])
      })
    })

    describe('periods', () => {
      it('creates a period with its first definition', async () => {
        const p = await repos.periods.create('Month', '2026-11-14', MONTHLY)
        expect(p.id).toHaveLength(12)
        expect(await repos.periods.findById(p.id)).toMatchObject({
          name: 'Month',
          archived_at_utc: null,
        })
        expect(await repos.periods.listVersions()).toMatchObject([
          {
            id: nameBasedId('budget_period_versions', p.id, '2026-11-14'),
            period_id: p.id,
            from: '2026-11-14',
            definition: MONTHLY,
            follows: false,
          },
        ])
        expect(await repos.periods.findById(asShortId('nope00000000'))).toBeNull()
      })

      it('lists periods by name then id', async () => {
        const b = await repos.periods.create('Week', '2026-11-14', WEEKLY)
        const a = await repos.periods.create('Month', '2026-11-14', MONTHLY)
        expect((await repos.periods.list()).map((p) => p.id)).toEqual([a.id, b.id])
      })

      it('renames and archives', async () => {
        const p = await repos.periods.create('Month', '2026-11-14', MONTHLY)
        await repos.periods.rename(p.id, 'Payday month')
        await repos.periods.setArchived(p.id, true)
        const after = (await repos.periods.findById(p.id))!
        expect(after.name).toBe('Payday month')
        expect(after.archived_at_utc).toBeInstanceOf(Date)
        expect(after.updated_at_utc.getTime()).toBeGreaterThan(p.updated_at_utc.getTime())
        await repos.periods.setArchived(p.id, false)
        expect((await repos.periods.findById(p.id))!.archived_at_utc).toBeNull()
      })

      it('replaceVersions upserts by day and soft-deletes the rest', async () => {
        const p = await repos.periods.create('Month', '2026-11-14', MONTHLY)
        await repos.periods.replaceVersions(p.id, [
          { from: '2026-11-14', value: MONTHLY },
          { from: '2027-01-01', value: WEEKLY },
        ])
        const two = await repos.periods.listVersions()
        expect(two.map((v) => v.from)).toEqual(['2026-11-14', '2027-01-01'])
        expect(two[1]!.id).toBe(nameBasedId('budget_period_versions', p.id, '2027-01-01'))
        const stamped = await periodStamp(p.id)
        // The same list again stamps nothing (an unchanged row is no edit to sync).
        await repos.periods.replaceVersions(p.id, [
          { from: '2026-11-14', value: structuredClone(MONTHLY), follows: false },
          { from: '2027-01-01', value: structuredClone(WEEKLY) },
        ])
        expect(await repos.periods.listVersions()).toEqual(two)
        expect(await periodStamp(p.id)).toBe(stamped)
        await repos.periods.replaceVersions(p.id, [{ from: '2026-11-14', value: MONTHLY }])
        expect(await repos.periods.listVersions()).toHaveLength(1)
        expect(await periodStamp(p.id)).toBeGreaterThan(stamped)
        await expect(
          repos.periods.replaceVersions(p.id, [
            { from: '2026-11-14', value: MONTHLY },
            { from: '2026-11-14', value: WEEKLY },
          ]),
        ).rejects.toThrow()
      })

      it('replaceVersions keeps follows as written, false when left out; a changed follows alone is a change', async () => {
        const p = await repos.periods.create('Month', '2026-11-14', MONTHLY)
        await repos.periods.replaceVersions(p.id, [
          { from: '2026-11-14', value: MONTHLY },
          { from: '2027-01-01', value: WEEKLY, follows: true },
        ])
        const before = await repos.periods.listVersions()
        expect(before.map((v) => v.follows)).toEqual([false, true])
        const stamped = await periodStamp(p.id)

        await repos.periods.replaceVersions(p.id, [
          { from: '2026-11-14', value: MONTHLY, follows: false },
          { from: '2027-01-01', value: WEEKLY },
        ])
        const after = await repos.periods.listVersions()
        expect(after.map((v) => v.follows)).toEqual([false, false])
        expect(await periodStamp(p.id)).toBeGreaterThan(stamped)
      })

      it('adds and removes manual starts', async () => {
        const p = await repos.periods.create('Month', '2026-11-14', MONTHLY)
        const late = await repos.periods.addStart(p.id, null, '2026-11-20')
        const food = await repos.budgets.create(
          { name: 'Food', colour: null, icon: null },
          '2026-11-14',
          S,
        )
        const early = await repos.periods.addStart(p.id, food.id, '2026-11-18')
        expect(late.id).toBe(nameBasedId('budget_period_starts', p.id, 'all', '2026-11-20'))
        expect(early.id).toBe(nameBasedId('budget_period_starts', p.id, food.id, '2026-11-18'))
        expect(late).toMatchObject({ period_id: p.id, budget_id: null, date: '2026-11-20' })
        expect(early).toMatchObject({ period_id: p.id, budget_id: food.id, date: '2026-11-18' })
        expect(await repos.periods.listStarts()).toEqual([early, late])

        // One start per period, budget (or all) and day: adding it again gives the one there.
        expect(await repos.periods.addStart(p.id, null, '2026-11-20')).toEqual(late)
        expect(await repos.periods.listStarts()).toHaveLength(2)

        await repos.periods.removeStart(late.id)
        expect((await repos.periods.listStarts()).map((s) => s.id)).toEqual([early.id])
        await repos.periods.removeStart(early.id)
        expect(await repos.periods.listStarts()).toEqual([])
      })

      it('keeps how long a start runs; a second start on its day replaces it, keeping the id', async () => {
        const p = await repos.periods.create('Month', '2026-11-14', MONTHLY)
        const food = await repos.budgets.create(
          { name: 'Food', colour: null, icon: null },
          '2026-11-14',
          S,
        )
        // Left out, a start runs until the period would have ended.
        const plain = await repos.periods.addStart(p.id, null, '2026-11-20')
        const full = await repos.periods.addStart(p.id, null, '2026-11-25', 'one_period')
        const own = await repos.periods.addStart(p.id, food.id, '2026-11-18', 'one_period')
        const ownPlain = await repos.periods.addStart(p.id, food.id, '2026-11-22', 'to_period_end')
        expect([plain, full, own, ownPlain].map((s) => s.runs)).toEqual([
          'to_period_end',
          'one_period',
          'one_period',
          'to_period_end',
        ])
        // A start takes its row's stamps, which a later start on that row moves on.
        const brief = (list: readonly PeriodStart[]) =>
          list.map((s) => [s.id, s.budget_id, s.date, s.runs])
        const listed = await repos.periods.listStarts()
        expect(brief(listed)).toEqual(brief([own, plain, ownPlain, full]))
        expect(await (await reopen()).periods.listStarts()).toEqual(listed)

        // The other choice on the same day replaces the first one's, under the same id.
        const stamped = await periodStamp(p.id)
        const again = await repos.periods.addStart(p.id, null, '2026-11-20', 'one_period')
        expect(again).toMatchObject({ id: plain.id, date: '2026-11-20', runs: 'one_period' })
        expect(await periodStamp(p.id)).toBeGreaterThan(stamped)
        const ownAgain = await repos.periods.addStart(p.id, food.id, '2026-11-18')
        expect(ownAgain).toMatchObject({ id: own.id, runs: 'to_period_end' })
        expect((await repos.periods.listStarts()).map((s) => [s.id, s.runs])).toEqual([
          [own.id, 'to_period_end'],
          [plain.id, 'one_period'],
          [ownPlain.id, 'to_period_end'],
          [full.id, 'one_period'],
        ])
        // The same choice again writes nothing.
        const unchanged = await periodStamp(p.id)
        expect(await repos.periods.addStart(p.id, null, '2026-11-20', 'one_period')).toEqual(again)
        expect(await periodStamp(p.id)).toBe(unchanged)
      })

      it('addStart throws for an unknown period or budget', async () => {
        const p = await repos.periods.create('Month', '2026-11-14', MONTHLY)
        const food = await repos.budgets.create(
          { name: 'Food', colour: null, icon: null },
          '2026-11-14',
          S,
        )
        const nope = asShortId('nope00000000')
        await expect(repos.periods.addStart(nope, null, '2026-11-20')).rejects.toThrow(/not found/)
        await expect(repos.periods.addStart(nope, food.id, '2026-11-20')).rejects.toThrow(
          /not found/,
        )
        await expect(repos.periods.addStart(p.id, nope, '2026-11-20')).rejects.toThrow(/not found/)
        expect(await repos.periods.listStarts()).toEqual([])
      })
    })

    describe('groups', () => {
      const look = {
        name: 'Fixed',
        icon: { kind: 'emoji', emoji: '🏠' },
        colour: '#112233',
      } as const

      it('creates, lists by creation and updates', async () => {
        const a = await repos.groups.create(look)
        const b = await repos.groups.create({ ...look, name: 'Another' })
        expect(a.id).toHaveLength(12)
        expect((await repos.groups.list()).map((g) => g.id)).toEqual([a.id, b.id])
        await repos.groups.update(a.id, { name: 'Fixed costs' })
        const after = (await repos.groups.list())[0]!
        expect(after).toMatchObject({ name: 'Fixed costs', colour: '#112233', icon: look.icon })
        expect(after.updated_at_utc.getTime()).toBeGreaterThan(a.updated_at_utc.getTime())
      })

      it('replaces arrangements', async () => {
        const group = await repos.groups.create(look)
        const food = await repos.budgets.create(
          { name: 'Food', colour: null, icon: null },
          '2026-11-14',
          S,
        )
        const arr: Arrangement = {
          groups: [
            { group_id: group.id, inside: 'shared', below: { kind: 'shared' }, budget_ids: [] },
          ],
          ungrouped: [food.id],
        }
        const empty: Arrangement = { groups: [], ungrouped: [] }
        await repos.groups.replaceArrangements([
          { from: '2026-12-01', value: empty },
          { from: '2026-11-14', value: arr },
        ])
        const two = await repos.groups.listArrangements()
        expect(two.map((v) => v.from)).toEqual(['2026-11-14', '2026-12-01'])
        expect(two[0]).toMatchObject({
          id: nameBasedId('budget_arrangements', '2026-11-14'),
          arrangement: arr,
        })

        // Page orders live in the budgets' and groups' rows.
        const stamps = async () =>
          [...(await repos.groups.list()), ...(await repos.budgets.list())].map((row) => [
            row.id,
            row.updated_at_utc.getTime(),
          ])
        const stamped = await stamps()
        const groupStamp = async () =>
          (await repos.groups.list()).find((g) => g.id === group.id)!.updated_at_utc.getTime()

        // The same list again stamps nothing.
        await repos.groups.replaceArrangements([
          { from: '2026-11-14', value: structuredClone(arr) },
          { from: '2026-12-01', value: { groups: [], ungrouped: [] }, period_id: null },
        ])
        expect(await repos.groups.listArrangements()).toEqual(two)
        expect(await stamps()).toEqual(stamped)
        // The named period a version's day was saved as: kept as written, null when left out.
        expect(two.map((v) => v.period_id)).toEqual([null, null])
        const month = (await repos.periods.create('Month', '2026-11-14', MONTHLY)).id
        const before = await groupStamp()
        await repos.groups.replaceArrangements([
          { from: '2026-11-14', value: arr },
          { from: '2026-12-01', value: empty, period_id: month },
        ])
        const anchored = await repos.groups.listArrangements()
        expect(anchored.map((v) => v.period_id)).toEqual([null, month])
        // A changed period_id alone is a change: the group's row is stamped.
        expect(await groupStamp()).toBeGreaterThan(before)

        // A leading empty order is no order.
        await repos.groups.replaceArrangements([{ from: '2026-11-14', value: empty }])
        const one = await repos.groups.listArrangements()
        expect(one).toEqual([])
        await expect(
          repos.groups.replaceArrangements([
            { from: '2026-11-14', value: arr },
            { from: '2026-11-14', value: empty },
          ]),
        ).rejects.toThrow()
      })
    })

    describe('moves', () => {
      let dest: ShortId
      beforeEach(async () => {
        dest = (
          await repos.budgets.create({ name: 'Holiday', colour: null, icon: null }, '2026-11-14', S)
        ).id
      })

      it('creates several in one call, lists by made_on then id', async () => {
        const created = await repos.moves.create([
          move(dest, { made_on: '2026-11-15' }),
          move(dest, { made_on: '2026-11-13' }),
          move(dest, { made_on: '2026-11-15' }),
        ])
        expect(created).toHaveLength(3)
        expect(created[0]!.id).toMatch(UUID_V7)
        const listed = await repos.moves.list()
        expect(listed.map((m) => m.made_on)).toEqual(['2026-11-13', '2026-11-15', '2026-11-15'])
        expect(listed[1]!.id < listed[2]!.id).toBe(true)
      })

      it('update changes the note', async () => {
        const [m] = await repos.moves.create([move(dest)])
        await repos.moves.update(m!.id, { note: 'Holiday pot' })
        const after = (await repos.moves.list())[0]!
        expect(after).toMatchObject({ note: 'Holiday pot', made_on: '2026-11-14' })
        expect(after.updated_at_utc.getTime()).toBeGreaterThan(m!.updated_at_utc.getTime())
      })

      it('moves.update ignores a key given as undefined', async () => {
        const [m] = await repos.moves.create([move(dest, { note: 'x' })])
        await repos.moves.update(m!.id, { note: undefined, made_on: '2026-11-15' })
        expect((await repos.moves.list())[0]).toMatchObject({ note: 'x', made_on: '2026-11-15' })
      })

      it('remove and restore (Undo)', async () => {
        const [m, other] = await repos.moves.create([
          move(dest),
          move(dest, { made_on: '2026-11-16' }),
        ])
        const before = (await repos.moves.list()).find((x) => x.id === m!.id)!
        await repos.moves.remove([m!.id])
        expect((await repos.moves.list()).map((x) => x.id)).toEqual([other!.id])
        await repos.moves.restore([m!.id])
        const after = (await repos.moves.list()).find((x) => x.id === m!.id)!
        expect({ ...after, updated_at_utc: null }).toEqual({ ...before, updated_at_utc: null })
        expect(after.updated_at_utc.getTime()).toBeGreaterThan(before.updated_at_utc.getTime())
      })
    })

    describe('overrides', () => {
      let b: ShortId
      let t: UUID
      beforeEach(async () => {
        b = (
          await repos.budgets.create({ name: 'Food', colour: null, icon: null }, '2026-11-14', S)
        ).id
        t = await newTransactionId()
      })

      it('sets, switches and clears one row per pair', async () => {
        await repos.overrides.set(b, t, 'in')
        const id = nameBasedId('budget_overrides', b, t)
        expect(await repos.overrides.list()).toMatchObject([
          { id, budget_id: b, transaction_id: t, force: 'in' },
        ])
        await repos.overrides.set(b, t, 'out')
        expect(await repos.overrides.list()).toMatchObject([{ id, force: 'out' }])
        await repos.overrides.clear(b, t)
        expect(await repos.overrides.list()).toEqual([])
        await repos.overrides.set(b, t, 'in')
        expect(await repos.overrides.list()).toMatchObject([
          { id, force: 'in', deleted_at_utc: null },
        ])
      })

      it('clear of an unknown pair does nothing', async () => {
        await repos.overrides.clear(b, t)
        expect(await repos.overrides.list()).toEqual([])
      })
    })

    describe('counts', () => {
      it('counts are written only when they change, and never deleted', async () => {
        const b = (
          await repos.budgets.create({ name: 'Food', colour: null, icon: null }, '2026-11-14', S)
        ).id
        const t1 = await newTransactionId()
        const t2 = await newTransactionId()
        const counted = { counted: [b], not_counted: [] }

        expect(await repos.counts.write([{ id: t1, values: counted }])).toBe(1)
        expect(await repos.counts.write([{ id: t1, values: structuredClone(counted) }])).toBe(0)
        expect(await repos.counts.list()).toMatchObject([{ id: t1, counted: [b], not_counted: [] }])

        // A transaction that counts nowhere keeps its row, emptied.
        expect(await repos.counts.write([{ id: t1, values: EMPTY_COUNTS }])).toBe(1)
        expect(await repos.counts.list()).toMatchObject([{ id: t1, counted: [], not_counted: [] }])

        // One that never counted gets no row.
        expect(await repos.counts.write([{ id: t2, values: EMPTY_COUNTS }])).toBe(0)
        expect((await repos.counts.list()).map((row) => row.id)).toEqual([t1])

        const kept = { counted: [], not_counted: [{ budget_id: b, why: 'once' as const }] }
        expect(await repos.counts.write([{ id: t2, values: kept }])).toBe(1)
        expect((await repos.counts.list()).find((row) => row.id === t2)).toMatchObject(kept)
      })
    })

    describe('unknown ids', () => {
      it('edits of an unknown id throw; removals of one change nothing', async () => {
        const b = await repos.budgets.create(
          { name: 'Food', colour: null, icon: null },
          '2026-11-14',
          S,
        )
        const p = await repos.periods.create('Month', '2026-11-14', MONTHLY)
        await repos.periods.addStart(p.id, null, '2026-11-20')
        await repos.periods.addStart(p.id, b.id, '2026-11-18')
        const t = await newTransactionId()
        await repos.overrides.set(b.id, t, 'in')
        const [m] = await repos.moves.create([move(b.id)])
        await repos.moves.remove([m!.id])
        await repos.moves.create([move(b.id)])
        const everything = async () => ({
          budgets: await repos.budgets.list(),
          versions: await repos.budgets.listVersions(),
          periods: await repos.periods.list(),
          definitions: await repos.periods.listVersions(),
          starts: await repos.periods.listStarts(),
          groups: await repos.groups.list(),
          arrangements: await repos.groups.listArrangements(),
          moves: await repos.moves.list(),
          overrides: await repos.overrides.list(),
          counts: await repos.counts.list(),
        })
        const before = await everything()

        const nope = asShortId('nope00000000')
        const nopeUuid = asUuid('00000000-0000-7000-8000-000000000000')
        for (const write of [
          () => repos.budgets.update(nope, { name: 'X' }),
          () => repos.budgets.setArchived(nope, true),
          () => repos.budgets.setHidden(nope, true),
          () => repos.budgets.replaceVersions(nope, [{ from: '2026-11-14', value: S }]),
          () => repos.periods.rename(nope, 'X'),
          () => repos.periods.setArchived(nope, true),
          () => repos.periods.replaceVersions(nope, [{ from: '2026-11-14', value: MONTHLY }]),
          () => repos.groups.update(nope, { name: 'X' }),
          () => repos.moves.update(nopeUuid, { note: 'X' }),
        ]) {
          await expect(write()).rejects.toThrow(/not found/)
        }
        await repos.moves.remove([nopeUuid])
        await repos.moves.restore([nopeUuid])
        await repos.overrides.clear(nope, t)
        await repos.overrides.clear(b.id, nopeUuid)
        await repos.periods.removeStart(nopeUuid)
        expect(await everything()).toEqual(before)
      })
    })

    describe('read back', () => {
      it('what was written reads back the same from new repositories', async () => {
        const b = await repos.budgets.create(
          { name: 'Food', colour: '#ff0000', icon: { kind: 'emoji', emoji: '🍎' } },
          '2026-11-14',
          S,
        )
        const p = await repos.periods.create('Month', '2026-11-14', MONTHLY)
        await repos.periods.replaceVersions(p.id, [
          { from: '2026-11-14', value: MONTHLY },
          { from: '2027-01-01', value: WEEKLY, follows: true },
        ])
        // A null stretch: archived from 1 Dec, with the settings before it kept.
        await repos.budgets.setArchived(b.id, true, [
          { from: '2026-11-14', value: S2 },
          { from: '2026-11-20', value: S, follows: true },
          { from: '2026-12-01', value: null, follows: true },
        ])
        await repos.periods.addStart(p.id, b.id, '2026-11-18')
        await repos.periods.addStart(p.id, null, '2026-11-25')
        const g = await repos.groups.create({
          name: 'Fixed',
          icon: { kind: 'emoji', emoji: '🏠' },
          colour: '#112233',
        })
        await repos.groups.replaceArrangements([
          {
            from: '2026-11-14',
            value: {
              groups: [
                {
                  group_id: g.id,
                  inside: 'once',
                  below: { kind: 'keep_out_all' },
                  budget_ids: [b.id],
                },
              ],
              ungrouped: [],
            },
            period_id: p.id,
          },
        ])
        const t = await newTransactionId()
        await repos.moves.create([move(b.id, { note: 'Holiday pot', spread_of: t })])
        await repos.overrides.set(b.id, t, 'out')
        await repos.counts.write([
          { id: t, values: { counted: [], not_counted: [{ budget_id: b.id, why: 'left_out' }] } },
        ])

        const everything = async (r: BudgetRepositories) => ({
          budgets: await r.budgets.list(),
          versions: await r.budgets.listVersions(),
          periods: await r.periods.list(),
          definitions: await r.periods.listVersions(),
          starts: await r.periods.listStarts(),
          groups: await r.groups.list(),
          arrangements: await r.groups.listArrangements(),
          moves: await r.moves.list(),
          overrides: await r.overrides.list(),
          counts: await r.counts.list(),
        })
        const written = await everything(repos)
        const reopened = await reopen()
        expect(await everything(reopened)).toEqual(written)
        expect(written.versions.map((v) => [v.settings, v.follows])).toEqual([
          [S2, false],
          [S, true],
          [null, true],
        ])

        // Unarchiving after the reload brings back the last settings, S.
        const kept = written.versions.map((v) => ({
          from: v.from,
          value: v.settings,
          follows: v.follows,
        }))
        await reopened.budgets.setArchived(b.id, false, [
          ...kept,
          { from: '2027-01-01', value: kept[1]!.value },
        ])
        expect((await reopened.budgets.listVersions()).map((v) => v.settings)).toEqual([
          S2,
          S,
          null,
          S,
        ])
      })
    })

    describe('copies', () => {
      it("keeps what it was given apart from the caller's objects", async () => {
        const icon: { kind: 'emoji'; emoji: string } = { kind: 'emoji', emoji: '🍎' }
        const settings = structuredClone(S)
        const input = { name: 'Food', colour: null, icon: { ...icon } }
        const b = await repos.budgets.create(input, '2026-11-14', settings)
        input.icon.emoji = 'X'
        settings.pace = 'off'
        const patch = { icon: { ...icon } }
        await repos.budgets.update(b.id, patch)
        patch.icon.emoji = 'Y'
        expect((await repos.budgets.findById(b.id))!.icon).toEqual(icon)
        expect((await repos.budgets.listVersions())[0]!.settings!.pace).toBe('straight')

        const g = await repos.groups.create({ name: 'G', icon: { ...icon }, colour: '#000000' })
        const gp = { icon: { ...icon } }
        await repos.groups.update(g.id, gp)
        gp.icon.emoji = 'Z'
        expect((await repos.groups.list())[0]!.icon).toEqual(icon)

        const def: PeriodDefinition = { kind: 'range', start: '2026-11-01', end: '2026-11-30' }
        await repos.periods.create('R', '2026-11-14', def)
        def.end = '2030-01-01'
        expect((await repos.periods.listVersions())[0]!.definition).toMatchObject({
          end: '2026-11-30',
        })

        const mi = { ...move(b.id), amount: { value: 1000, scale: 2, currency: 'EUR' } }
        const [m] = await repos.moves.create([mi])
        mi.amount.value = 1
        expect((await repos.moves.list()).find((x) => x.id === m!.id)!.amount.value).toBe(1000)
      })

      it('hands out copies', async () => {
        const created = await repos.budgets.create(
          { name: 'Food', colour: null, icon: null },
          '2026-11-14',
          S,
        )
        const listed = await repos.budgets.list()
        listed[0]!.name = 'Changed'
        created.name = 'Changed too'
        expect((await repos.budgets.findById(created.id))!.name).toBe('Food')

        const versions = await repos.budgets.listVersions()
        versions[0]!.settings!.pace = 'off'
        expect((await repos.budgets.listVersions())[0]!.settings!.pace).toBe('straight')
      })
    })

    // PERIOD-13.5, A2 round 4 (option C): every writer keeps the restart markers, and a marker
    // alone never makes a write.
    describe('PERIOD-13.5 restart markers', () => {
      const R22 = '2026-11-22'

      it("PERIOD-13.5 a budget keeps its versions' markers through replace, archive and its Undo", async () => {
        const b = await repos.budgets.create({ name: 'Food', colour: null, icon: null }, '2026-10-01', S)
        const marked = [
          { from: '2026-10-01', value: S },
          { from: '2026-11-25', value: S2, follows: true, from_restart: R22 },
        ]
        await repos.budgets.replaceVersions(b.id, marked)
        const markers = async () =>
          (await repos.budgets.listVersions()).map((v) => [v.from, v.follows, v.from_restart])
        expect(await markers()).toEqual([
          ['2026-10-01', false, null],
          ['2026-11-25', true, R22],
        ])
        // The same versions without the marker: nothing is written.
        const stamp = await budgetStamp(b.id)
        await repos.budgets.replaceVersions(b.id, [marked[0]!, { from: '2026-11-25', value: S2, follows: true }])
        expect(await budgetStamp(b.id)).toBe(stamp)
        expect(await markers()).toEqual([
          ['2026-10-01', false, null],
          ['2026-11-25', true, R22],
        ])
        // Archived with a later version, then put back (an archive's Undo): the marker stays.
        await repos.budgets.setArchived(b.id, true, [...marked, { from: '2026-12-25', value: null, follows: true }])
        await repos.budgets.restoreArchived(b.id, null, null, marked)
        expect(await markers()).toEqual([
          ['2026-10-01', false, null],
          ['2026-11-25', true, R22],
        ])
      })

      it("PERIOD-13.5 a period keeps its definitions' markers, and a marker alone writes nothing", async () => {
        const p = await repos.periods.create('Month', '2020-01-01', MONTHLY)
        const marked = [
          { from: '2020-01-01', value: MONTHLY },
          { from: '2026-11-25', value: { ...MONTHLY, day: 25 } as PeriodDefinition, follows: true, from_restart: R22 },
        ]
        await repos.periods.replaceVersions(p.id, marked)
        expect((await repos.periods.listVersions()).map((v) => [v.from, v.from_restart])).toEqual([
          ['2020-01-01', null],
          ['2026-11-25', R22],
        ])
        const stamp = await periodStamp(p.id)
        await repos.periods.replaceVersions(p.id, [marked[0]!, { ...marked[1]!, from_restart: undefined }])
        expect(await periodStamp(p.id)).toBe(stamp)
      })

      it("PERIOD-13.5 a page order keeps its marker through the budgets' and groups' histories", async () => {
        const b = await repos.budgets.create({ name: 'Food', colour: null, icon: null }, '2026-10-01', S)
        const g = await repos.groups.create({
          name: 'G',
          icon: { kind: 'emoji', emoji: '🏠' },
          colour: '#16a34a',
        })
        const into = (ids: ShortId[]): Arrangement => ({
          groups: [{ group_id: g.id, inside: 'shared', below: { kind: 'shared' }, budget_ids: ids }],
          ungrouped: ids.length === 0 ? [b.id] : [],
        })
        await repos.groups.replaceArrangements([
          { from: '2026-10-01', value: into([]) },
          { from: '2026-11-25', value: into([b.id]), period_id: asShortId('pay'), from_restart: R22 },
        ])
        expect((await repos.groups.listArrangements()).map((a) => [a.from, a.from_restart])).toEqual([
          ['2026-10-01', null],
          ['2026-11-25', R22],
        ])
        // The settings part of the budget's entry carries no marker.
        expect((await repos.budgets.listVersions()).map((v) => v.from_restart)).toEqual([null])
      })

      it('PERIOD-13.5 the groups repository writes nothing for a marker alone', async () => {
        await repos.budgets.create({ name: 'Food', colour: null, icon: null }, '2026-10-01', S)
        const g = await repos.groups.create({
          name: 'G',
          icon: { kind: 'emoji', emoji: '🏠' },
          colour: '#16a34a',
        })
        const order = (inside: 'shared' | 'once'): Arrangement => ({
          groups: [{ group_id: g.id, inside, below: { kind: 'shared' }, budget_ids: [] }],
          ungrouped: [],
        })
        const orders = (restart: string | null) => [
          { from: '2026-10-01', value: order('shared') },
          { from: '2026-11-25', value: order('once'), period_id: asShortId('pay'), from_restart: restart },
        ]
        await repos.groups.replaceArrangements(orders(R22))
        const groupStamp = async () =>
          (await repos.groups.list()).find((x) => x.id === g.id)!.updated_at_utc.getTime()
        const stamp = await groupStamp()
        await repos.groups.replaceArrangements(orders(null))
        expect(await groupStamp()).toBe(stamp)
        expect((await repos.groups.listArrangements()).map((a) => a.from_restart)).toEqual([null, R22])
      })
    })
  })
}
