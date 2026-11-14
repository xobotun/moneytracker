import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { asShortId, type ShortId } from '@/db/shortId'
import { nameBasedId, type UUID } from '@/db/uuid'
import type { BudgetMoveInput, BudgetRepositories } from '../repository'
import type { Arrangement, BudgetSettings, PeriodDefinition } from '../types'

// The contract every implementation of the budget repositories keeps. Step 1
// runs it against the in-memory one; step 2 calls it again with a SQLite factory.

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

/**
 * Runs the contract against the implementation `make` builds. Rows the
 * repositories can reference are created through the repositories themselves,
 * so the ids point at real rows (foreign keys may be on). The one thing no
 * budget repository can create is a transaction: `newTransactionId` is the
 * caller's fixture hook, giving the id of a transaction that exists in the
 * implementation's store (the in-memory run returns a fresh id; the SQLite run
 * inserts a real transaction).
 */
export function describeBudgetRepositories(
  name: string,
  make: (now: () => Date) => Promise<{
    repos: BudgetRepositories
    close?: () => Promise<void>
    newTransactionId: () => Promise<UUID>
  }>,
): void {
  describe(`${name}`, () => {
    let repos: BudgetRepositories
    let close: (() => Promise<void>) | undefined
    let newTransactionId: () => Promise<UUID>
    let tick: number

    beforeEach(async () => {
      tick = 0
      // A stepping clock: a second per call, from 2026-11-14T10:00:00.000Z.
      const now = () => new Date(Date.parse('2026-11-14T10:00:00.000Z') + 1000 * tick++)
      ;({ repos, close, newTransactionId } = await make(now))
    })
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
        const stamp = (rows: typeof before, from: string) =>
          rows.find((v) => v.from === from)!.updated_at_utc.getTime()

        // The same list again: nothing changes.
        await repos.budgets.replaceVersions(b.id, [
          { from: '2026-11-14', value: structuredClone(S) },
          { from: '2026-12-01', value: structuredClone(S2) },
          { from: '2027-01-01', value: structuredClone(S3) },
        ])
        expect(await repos.budgets.listVersions()).toEqual(before)

        // One changed, one dropped: only those two are stamped.
        await repos.budgets.replaceVersions(b.id, [
          { from: '2026-11-14', value: S },
          { from: '2026-12-01', value: S3 },
        ])
        const after = await repos.budgets.listVersions()
        expect(stamp(after, '2026-11-14')).toBe(stamp(before, '2026-11-14'))
        expect(stamp(after, '2026-12-01')).toBeGreaterThan(stamp(before, '2026-12-01'))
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

        await repos.budgets.replaceVersions(b.id, [
          { from: '2026-11-14', value: S, follows: false },
          { from: '2026-12-01', value: S2 },
        ])
        const after = await repos.budgets.listVersions()
        expect(after.map((v) => v.follows)).toEqual([false, false])
        const stamp = (rows: typeof before, i: number) => rows[i]!.updated_at_utc.getTime()
        expect(stamp(after, 0)).toBe(stamp(before, 0))
        expect(stamp(after, 1)).toBeGreaterThan(stamp(before, 1))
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
        await repos.budgets.replaceVersions(a.id, [{ from: '2026-11-01', value: S2 }])
        const versions = await repos.budgets.listVersions()
        expect(versions.filter((v) => v.budget_id === b.id)).toHaveLength(1)
        expect(versions.filter((v) => v.budget_id === a.id).map((v) => v.from)).toEqual([
          '2026-11-01',
        ])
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
        // The same list again stamps nothing (an unchanged row is no edit to sync).
        await repos.periods.replaceVersions(p.id, [
          { from: '2026-11-14', value: structuredClone(MONTHLY) },
          { from: '2027-01-01', value: structuredClone(WEEKLY) },
        ])
        expect(await repos.periods.listVersions()).toEqual(two)
        await repos.periods.replaceVersions(p.id, [{ from: '2026-11-14', value: MONTHLY }])
        expect(await repos.periods.listVersions()).toHaveLength(1)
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

        await repos.periods.replaceVersions(p.id, [
          { from: '2026-11-14', value: MONTHLY, follows: false },
          { from: '2027-01-01', value: WEEKLY },
        ])
        const after = await repos.periods.listVersions()
        expect(after.map((v) => v.follows)).toEqual([false, false])
        const stamp = (rows: typeof before, i: number) => rows[i]!.updated_at_utc.getTime()
        expect(stamp(after, 0)).toBe(stamp(before, 0))
        expect(stamp(after, 1)).toBeGreaterThan(stamp(before, 1))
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
        expect(late.id).toMatch(UUID_V7)
        expect(early).toMatchObject({ period_id: p.id, budget_id: food.id, date: '2026-11-18' })
        expect((await repos.periods.listStarts()).map((s) => s.id)).toEqual([early.id, late.id])
        await repos.periods.removeStart(late.id)
        expect((await repos.periods.listStarts()).map((s) => s.id)).toEqual([early.id])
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

        // The same list again stamps nothing.
        await repos.groups.replaceArrangements([
          { from: '2026-11-14', value: structuredClone(arr) },
          { from: '2026-12-01', value: { groups: [], ungrouped: [] } },
        ])
        expect(await repos.groups.listArrangements()).toEqual(two)
        // The named period a version's day was saved as: kept as written, null when left out.
        expect(two.map((v) => v.period_id)).toEqual([null, null])
        const month = (await repos.periods.create('Month', '2026-11-14', MONTHLY)).id
        await repos.groups.replaceArrangements([
          { from: '2026-11-14', value: arr },
          { from: '2026-12-01', value: empty, period_id: month },
        ])
        const anchored = await repos.groups.listArrangements()
        expect(anchored.map((v) => v.period_id)).toEqual([null, month])
        // A changed period_id alone is a change: that row is stamped, the other is not.
        expect(anchored[0]!.updated_at_utc).toEqual(two[0]!.updated_at_utc)
        expect(anchored[1]!.updated_at_utc.getTime()).toBeGreaterThan(
          two[1]!.updated_at_utc.getTime(),
        )

        await repos.groups.replaceArrangements([{ from: '2026-11-14', value: empty }])
        const one = await repos.groups.listArrangements()
        expect(one).toMatchObject([{ id: two[0]!.id, arrangement: empty }])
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
  })
}
