import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import type { ShortId } from '../../db/shortId'
import type { UUID } from '../../db/uuid'
import type { BudgetMoveInput } from '../../budgets/repository'
import { CALENDAR_MONTH, EUR, settings } from '../../budgets/__tests__/fixtures'
import { at, expectConverged, minute, openPair, start, type Device, type World } from './devices'
import { openAccount, part, record } from './cornerCases/fixtures'

// PILE-08.9 over two devices (the real orchestrator): a purchase deleted on one device while
// the other, offline, redoes its spread. Whatever the order of the syncs, the devices must end
// with the same rows. The delete wins over a later edit (the sync rule), and `repairMoves` removes
// a move written offline for a purchase that is deleted.

const AUG_25 = '2026-08-25'
const NAME = { colour: null, icon: null }

describe.each(['memory', 'github'] as const)(
  'a purchase and its spread synced through %s',
  (kind) => {
    let world: World
    let a: Device
    let b: Device
    let food: ShortId
    let sofa: UUID
    let first: UUID[]

    const spreadInputs = (n: number, cents: number): BudgetMoveInput[] =>
      Array.from({ length: n }, () => ({
        made_on: '2026-09-10',
        from_budget_id: food,
        from_date: '2026-10-10',
        to_budget_id: food,
        to_date: '2026-09-10',
        amount: EUR(cents / 100),
        note: 'Spread: sofa',
        spread_of: sofa,
      }))

    async function seed(device: Device): Promise<void> {
      await device.budgets.periods.create('Month', AUG_25, CALENDAR_MONTH)
      food = (
        await device.budgets.budgets.create(
          { name: 'Food', ...NAME },
          AUG_25,
          settings({ limit: EUR(650) }),
        )
      ).id
      const category = (await device.tags.create({ kind: 'category', name: 'Home' })).id
      const wallet = await openAccount(device, 'Wallet')
      sofa = await record(device, { from: wallet, to: null, parts: [part(category, 50000)] })
      first = (await device.budgets.moves.create(spreadInputs(2, 15000))).map((m) => m.id as UUID)
    }

    const liveMoves = async (d: Device) => (await d.budgets.moves.list()).map((m) => m.id)
    const danglingMoves = (d: Device) =>
      d.db.exec<{ id: string }>(
        `SELECT m.id FROM budget_moves m JOIN transactions t ON t.id = m.spread_of
       WHERE m.deleted_at_utc IS NULL AND t.deleted_at_utc IS NOT NULL`,
      )

    beforeEach(async () => {
      ;[a, b] = (world = await openPair(kind)).devices
      await start(world, seed)
    })
    afterEach(async () => {
      await world.close()
    })

    it('PILE-08.9 a delete on A reaches B with the moves tombstones, whatever else B did not touch', async () => {
      at(minute(1))
      await a.transactions.softDelete(sofa)
      at(minute(2))
      await a.sync()
      at(minute(3))
      await b.sync()
      expect(await liveMoves(b)).toEqual([])
      expect(await danglingMoves(b)).toEqual([])
      await expectConverged([a, b], minute(4))
    })

    it.each([
      ['A syncs first', true],
      ['B syncs first', false],
    ])(
      'PILE-08.9 A deletes the purchase while B, offline, redoes its spread: %s, both end equal, the purchase and the old moves deleted',
      async (_name, aFirst) => {
        at(minute(1))
        await a.transactions.softDelete(sofa)
        at(minute(2))
        await b.budgets.moves.replaceSpread(sofa, food, spreadInputs(3, 10000))
        const order = aFirst ? [a, b] : [b, a]
        let t = 3
        for (const device of [...order, ...order]) {
          at(minute(t++))
          await device.sync()
        }
        // The purchase stays deleted on both devices, the old spread's tombstones with it.
        for (const d of [a, b]) {
          expect(
            (await d.db.exec('SELECT deleted_at_utc FROM transactions WHERE id = ?', [sofa]))[0],
            d.name,
          ).toMatchObject({ deleted_at_utc: expect.any(String) })
          for (const id of first) expect(await liveMoves(d)).not.toContain(id)
        }
        await expectConverged([a, b], minute(t))
      },
    )

    it.each([
      ['A syncs first', true],
      ['B syncs first', false],
    ])(
      'PILE-08.9 after a delete against an offline redo no live move points at the deleted purchase: %s',
      async (_name, aFirst) => {
        at(minute(1))
        await a.transactions.softDelete(sofa)
        at(minute(2))
        await b.budgets.moves.replaceSpread(sofa, food, spreadInputs(3, 10000))
        const order = aFirst ? [a, b] : [b, a]
        let t = 3
        for (const device of [...order, ...order]) {
          at(minute(t++))
          await device.sync()
        }
        expect(await danglingMoves(a)).toEqual([])
        expect(await danglingMoves(b)).toEqual([])
      },
    )

    it.each([
      ['A syncs first', true],
      ['B syncs first', false],
    ])(
      'SYNC-06.9 PILE-08.9 a delete against an offline redo reports no conflict for the old moves, which both deleted: %s',
      async (_name, aFirst) => {
        at(minute(1))
        await a.transactions.softDelete(sofa)
        at(minute(2))
        await b.budgets.moves.replaceSpread(sofa, food, spreadInputs(3, 10000))
        const order = aFirst ? [a, b] : [b, a]
        let t = 3
        const reported: string[] = []
        for (const device of [...order, ...order]) {
          at(minute(t++))
          const outcome = await device.sync()
          for (const c of outcome.conflicts) reported.push(`${c.table}:${c.primaryKey}`)
        }
        for (const id of first) expect(reported).not.toContain(`budget_moves:${id}`)
        await expectConverged([a, b], minute(t))
      },
    )

    it('SYNC-06.9 a move deleted on both devices raises no conflict, a live edit against a delete still does', async () => {
      at(minute(1))
      await a.budgets.moves.remove([first[0]!])
      at(minute(2))
      await b.budgets.moves.remove([first[0]!])
      await b.budgets.moves.remove([first[1]!])
      at(minute(3))
      await a.budgets.moves.update(first[1]!, { note: 'edited' })
      const reported: string[] = []
      let t = 4
      for (const device of [a, b, a, b]) {
        at(minute(t++))
        for (const c of (await device.sync()).conflicts)
          reported.push(`${c.primaryKey}:${c.resolution}`)
      }
      expect(reported).not.toContain(`${first[0]}:latest-update-wins`)
      expect(reported).toContain(`${first[1]}:delete-wins`)
      await expectConverged([a, b], minute(t))
    })

    it('PILE-08.9 a redone spread on a purchase nobody deleted survives the sync on both devices', async () => {
      at(minute(1))
      await b.budgets.moves.replaceSpread(sofa, food, spreadInputs(3, 10000))
      let t = 2
      for (const device of [b, a, b, a]) {
        at(minute(t++))
        await device.sync()
      }
      expect(await liveMoves(a)).toHaveLength(3)
      expect(await liveMoves(b)).toHaveLength(3)
      expect(await danglingMoves(a)).toEqual([])
    })

    it('PILE-08.9 Undo of the delete brings back the moves the repair deleted', async () => {
      at(minute(1))
      await a.transactions.softDelete(sofa)
      at(minute(2))
      await b.budgets.moves.replaceSpread(sofa, food, spreadInputs(3, 10000))
      let t = 3
      for (const device of [a, b, a, b]) {
        at(minute(t++))
        await device.sync()
      }
      expect(await liveMoves(b)).toEqual([])
      // Undo is offered on the device that deleted.
      at(minute(t++))
      await a.transactions.restore(sofa)
      for (const device of [a, b, a, b]) {
        at(minute(t++))
        await device.sync()
      }
      expect(await liveMoves(a)).toHaveLength(3)
      expect(await liveMoves(b)).toHaveLength(3)
      expect(await danglingMoves(b)).toEqual([])
    })
  },
)
