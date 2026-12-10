import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import type { ShortId } from '../../db/shortId'
import { localMoment } from '../../db/LocalMoment'
import { BalanceCorrectionsRepository } from '../../db/repositories/BalanceCorrectionsRepository'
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
import { openAccount, part, usd } from './cornerCases/fixtures'

// Balance corrections (migration 009) synced between two devices through the real orchestrator,
// on both backends (docs/plans/2026-11-29-balance-corrections-design.md §6): each sets the
// balance at its own moment, so two made offline on two devices both stay and never add up twice.

describe.each(['memory', 'github'] as const)(
  'balance corrections synced through %s',
  (kind: BackendKind) => {
    let world: World
    let a: Device
    let b: Device
    let wallet: ShortId

    /** The shared data, created on the first device: Wallet got 150 USD on 1 Sep. */
    async function seed(device: Device): Promise<void> {
      wallet = await openAccount(device, 'Wallet')
      const salary = (await device.tags.create({ kind: 'category', name: 'Salary' })).id
      const p = part(salary, 15000)
      await device.transactions.create({
        account_id__from: null,
        account_id__to: wallet,
        amount__from: p.amount__from,
        amount__to: p.amount__to,
        transaction_at: localMoment('2026-09-01T09:00:00.000+00:00', 'UTC'),
        date_override: null,
        tags: [],
        categories: [p],
        merchant_id: null,
        location_lat: null,
        location_lon: null,
        location_id: null,
      })
    }

    const corrections = (device: Device) => new BalanceCorrectionsRepository(device.db)
    const balanceOn = async (device: Device) => (await device.accounts.findById(wallet))!.balance

    beforeEach(async () => {
      ;[a, b] = (world = await openPair(kind)).devices
    })
    afterEach(async () => {
      await world.close()
    })

    it('ACCT-10.6 two corrections made offline on two devices both stay; the later moment decides', async () => {
      await start(world, seed)
      at(minute(1))
      const onA = await corrections(a).create({
        account_id: wallet,
        balance: usd(12379),
        corrected_at: localMoment('2026-09-12T09:00:00.000+00:00', 'UTC'),
        note: 'Counted on A',
      })
      at(minute(2))
      const onB = await corrections(b).create({
        account_id: wallet,
        balance: usd(10000),
        corrected_at: localMoment('2026-09-10T09:00:00.000+00:00', 'UTC'),
        note: 'Counted on B',
      })
      expect(await balanceOn(a)).toEqual(usd(12379))
      expect(await balanceOn(b)).toEqual(usd(10000))

      at(minute(3))
      await a.sync()
      at(minute(4))
      const merged = await b.sync()
      at(minute(5))
      await a.sync()

      expect(merged.conflicts).toEqual([])
      for (const device of [a, b]) {
        const ids = (await corrections(device).list([wallet])).map((c) => c.id)
        expect(ids, device.name).toEqual([onA.id, onB.id])
        // A's is the later moment: the balance is its amount, not 150 − 26.21 − 50 or the like.
        expect(await balanceOn(device), device.name).toEqual(usd(12379))
      }
      await expectConverged([a, b], minute(6))
    })

    it('ACCT-08.6 a correction deleted on one device and edited on the other: the delete wins', async () => {
      await start(world, seed)
      at(minute(1))
      const c = await corrections(a).create({
        account_id: wallet,
        balance: usd(12379),
        corrected_at: localMoment('2026-09-12T09:00:00.000+00:00', 'UTC'),
      })
      at(minute(2))
      await a.sync()
      at(minute(3))
      await b.sync()
      at(minute(4))
      await corrections(a).softDelete(c.id)
      at(minute(5))
      await corrections(b).update(c.id, { balance: usd(12000) })
      at(minute(6))
      await a.sync()
      at(minute(7))
      await b.sync()
      at(minute(8))
      await a.sync()

      for (const device of [a, b]) {
        expect(await corrections(device).list([wallet]), device.name).toEqual([])
        expect(await balanceOn(device), device.name).toEqual(usd(15000))
      }
      await expectConverged([a, b], minute(9))
    })
  },
)
