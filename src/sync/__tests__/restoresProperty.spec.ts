import { describe, it, expect } from 'vitest'
import type { ShortId } from '../../db/shortId'
import type { SyncOutcome } from '../types'
import { localMoment } from '../../db/LocalMoment'
import { BalanceCorrectionsRepository } from '../../db/repositories/BalanceCorrectionsRepository'
import { distinctCases, seededRandom } from '../../test-utils/seededRandom'
import { at, expectConverged, minute, openPair, start, type Device } from './devices'
import { openAccount, part, usd } from './cornerCases/fixtures'

// Two devices make random changes and sync in random orders (ACCT-11.6,
// TAGS-07.7, ruling B2). The oracle is the generator's own record: which rows
// each device recorded, and which live rows the deleting device had when it
// deleted something.

const CASES = 50

type Kind = 'account' | 'merchant' | 'location' | 'journey'
const KINDS: readonly Kind[] = ['account', 'merchant', 'location', 'journey']
const TAG_COLUMN = {
  merchant: 'merchant_id',
  location: 'location_id',
  journey: 'journey_id',
} as const

interface Thing {
  id: string
  kind: Kind
}

/** A transaction or a correction the generator recorded, as `<table>:<id>`, and what it uses. */
interface Recorded {
  key: string
  device: string
  uses: string[]
}

/** A delete the generator made, with the live rows the deleting device had using the thing. */
interface Delete {
  at: string
  device: string
  thing: Thing
  inView: Set<string>
}

type Op = 'create' | 'record' | 'delete' | 'deleteRow' | 'sync'
const OPS: readonly Op[] = [
  ...Array<Op>(2).fill('create'),
  ...Array<Op>(4).fill('record'),
  ...Array<Op>(3).fill('delete'),
  'deleteRow',
  ...Array<Op>(3).fill('sync'),
]

/** The live transactions and corrections on `device` that use `thing`, as `<table>:<id>`. */
async function liveUsers(device: Device, thing: Thing): Promise<Set<string>> {
  const rows =
    thing.kind === 'account'
      ? await device.db.exec<{ key: string }>(
          `SELECT 'transactions:' || id AS key FROM transactions
           WHERE deleted_at_utc IS NULL AND (account_id__from = ?1 OR account_id__to = ?1)
           UNION
           SELECT 'balance_corrections:' || id FROM balance_corrections
           WHERE deleted_at_utc IS NULL AND account_id = ?1`,
          [thing.id],
        )
      : await device.db.exec<{ key: string }>(
          `SELECT 'transactions:' || id AS key FROM transactions
           WHERE deleted_at_utc IS NULL AND ${TAG_COLUMN[thing.kind]} = ?`,
          [thing.id],
        )
  return new Set(rows.map((r) => r.key))
}

async function isLive(device: Device, thing: Thing): Promise<boolean> {
  const table = thing.kind === 'account' ? 'accounts' : 'tags'
  const rows = await device.db.exec<{ deleted_at_utc: string | null }>(
    `SELECT deleted_at_utc FROM ${table} WHERE id = ?`,
    [thing.id],
  )
  return rows.length === 1 && rows[0]!.deleted_at_utc === null
}

interface Outcome {
  key: string
  restores: number
  /** Deletes made with uses in view, raced by no unseen row, that stayed deleted. */
  keptInView: number
}

async function runCase(seed: number): Promise<Outcome> {
  const random = seededRandom(seed)
  const world = await openPair()
  try {
    const [a, b] = world.devices
    const corrections = new Map<Device, BalanceCorrectionsRepository>([
      [a, new BalanceCorrectionsRepository(a.db)],
      [b, new BalanceCorrectionsRepository(b.db)],
    ])
    const things: Thing[] = []
    const recorded: Recorded[] = []
    const deletes: Delete[] = []
    const trace: string[] = []
    let misc!: ShortId
    let restores = 0

    await start(world, async (d) => {
      misc = (await d.tags.create({ kind: 'category', name: 'Misc' })).id
      things.push({ id: await openAccount(d, 'Account 0'), kind: 'account' })
      things.push({ id: (await d.tags.create({ kind: 'merchant', name: 'Thing 0' })).id, kind: 'merchant' })
    })

    const liveThings = async (d: Device) => {
      const live: Thing[] = []
      for (const thing of things) if (await isLive(d, thing)) live.push(thing)
      return live
    }

    /** Every restore a sync reports names a live row the deleting device did not have in view. */
    const checkRestores = async (d: Device, outcome: SyncOutcome) => {
      for (const conflict of outcome.conflicts) {
        if (conflict.resolution !== 'delete-undone') continue
        const thing = things.find((t) => t.id === conflict.primaryKey)!
        expect(thing, `seed ${seed}: restored ${conflict.primaryKey}`).toBeDefined()
        const tombstone = conflict.local.deleted_at_utc ? conflict.local : conflict.remote
        const made = deletes.find(
          (e) => e.thing.id === thing.id && e.at === tombstone.deleted_at_utc,
        )
        expect(made, `seed ${seed}: the delete of ${thing.id}`).toBeDefined()
        const unseen = [...(await liveUsers(d, thing))].filter((u) => !made!.inView.has(u))
        expect(unseen.length, `seed ${seed}: an unseen use of ${thing.kind} ${thing.id}`).toBeGreaterThan(0)
        restores++
      }
    }

    let step = 0
    const steps = random.int(8, 16)
    for (let i = 0; i < steps; i++) {
      at(minute(++step))
      const d = random.pick([a, b])
      const op = random.pick(OPS)
      switch (op) {
        case 'create': {
          const kind = random.pick(KINDS)
          const name = `Thing ${things.length}`
          const id =
            kind === 'account' ? await openAccount(d, name) : (await d.tags.create({ kind, name })).id
          things.push({ id, kind })
          trace.push(`${d.name}+${kind}`)
          break
        }
        case 'record': {
          const live = await liveThings(d)
          const accounts = live.filter((t) => t.kind === 'account')
          if (accounts.length === 0) {
            trace.push(`${d.name}:none`)
            break
          }
          const account = random.pick(accounts)
          if (random.int(0, 4) === 0) {
            const made = await corrections.get(d)!.create({
              account_id: account.id as ShortId,
              balance: usd(random.int(1, 9) * 100),
              corrected_at: localMoment('2026-05-02T09:00:00.000+00:00', 'UTC'),
            })
            recorded.push({ key: `balance_corrections:${made.id}`, device: d.name, uses: [account.id] })
            trace.push(`${d.name}:correct`)
            break
          }
          const uses: Record<'merchant_id' | 'location_id' | 'journey_id', ShortId | null> = {
            merchant_id: null,
            location_id: null,
            journey_id: null,
          }
          for (const kind of ['merchant', 'location', 'journey'] as const) {
            const ofKind = live.filter((t) => t.kind === kind)
            if (ofKind.length > 0 && random.int(0, 2) > 0) {
              uses[TAG_COLUMN[kind]] = random.pick(ofKind).id as ShortId
            }
          }
          const cents = random.int(1, 9) * 100
          const made = await d.transactions.create({
            account_id__from: account.id as ShortId,
            account_id__to: null,
            amount__from: usd(cents),
            amount__to: usd(cents),
            transaction_at: localMoment('2026-05-01T09:00:00.000+00:00', 'UTC'),
            date_override: null,
            tags: [],
            categories: [part(misc, cents)],
            merchant_id: uses.merchant_id,
            location_lat: null,
            location_lon: null,
            location_id: uses.location_id,
            journey_id: uses.journey_id,
          })
          const refs = [account.id, ...Object.values(uses).filter((id) => id !== null)]
          recorded.push({ key: `transactions:${made.id}`, device: d.name, uses: refs })
          trace.push(`${d.name}:record${refs.length}`)
          break
        }
        case 'delete': {
          const candidates: Thing[] = []
          for (const thing of await liveThings(d)) {
            // The accounts store refuses an account in use (ACCT-11.2, ACCT-11.3);
            // a merchant, place or journey may be deleted in use (TAGS-07.1).
            if (thing.kind !== 'account' || (await liveUsers(d, thing)).size === 0) {
              candidates.push(thing)
            }
          }
          if (candidates.length === 0) {
            trace.push(`${d.name}:none`)
            break
          }
          const thing = random.pick(candidates)
          const inView = await liveUsers(d, thing)
          if (thing.kind === 'account') await d.accounts.softDelete(thing.id as ShortId)
          else await d.tags.softDelete(thing.id as ShortId)
          deletes.push({ at: minute(step), device: d.name, thing, inView })
          trace.push(`${d.name}-${thing.kind}(${inView.size})`)
          break
        }
        case 'deleteRow': {
          const live = await d.db.exec<{ key: string }>(
            `SELECT 'transactions:' || id AS key FROM transactions WHERE deleted_at_utc IS NULL
             UNION ALL
             SELECT 'balance_corrections:' || id FROM balance_corrections WHERE deleted_at_utc IS NULL
             ORDER BY key`,
          )
          if (live.length === 0) {
            trace.push(`${d.name}:none`)
            break
          }
          const [table, id] = random.pick(live).key.split(':') as [string, string]
          if (table === 'transactions') await d.transactions.softDelete(id as never)
          else await corrections.get(d)!.softDelete(id as never)
          trace.push(`${d.name}-row`)
          break
        }
        case 'sync': {
          await checkRestores(d, await d.sync())
          trace.push(`${d.name}:sync`)
          break
        }
      }
    }

    // Both devices sync twice, each round in a random order.
    const order = [...random.shuffle([a, b]), ...random.shuffle([a, b])]
    for (const d of order) {
      at(minute(++step))
      await checkRestores(d, await d.sync())
    }
    trace.push(`|${order.map((d) => d.name).join('')}`)
    await expectConverged([a, b], minute(++step))

    // No live transaction or correction on a deleted account.
    for (const d of [a, b]) {
      for (const thing of things.filter((t) => t.kind === 'account')) {
        if (await isLive(d, thing)) continue
        expect(
          [...(await liveUsers(d, thing))],
          `seed ${seed}: ${d.name}'s live rows on the deleted account ${thing.id}`,
        ).toEqual([])
      }
    }

    // No spurious restore: a thing whose last delete had in view every row
    // ever recorded with it on another device stays deleted.
    let keptInView = 0
    for (const thing of things) {
      const last = deletes.filter((e) => e.thing.id === thing.id).pop()
      if (!last) continue
      const raced = recorded.some(
        (r) => r.uses.includes(thing.id) && r.device !== last.device && !last.inView.has(r.key),
      )
      if (raced) continue
      for (const d of [a, b]) {
        expect(await isLive(d, thing), `seed ${seed}: ${thing.kind} ${thing.id} on ${d.name}`).toBe(
          false,
        )
      }
      if (last.inView.size > 0) keptInView++
    }

    return { key: trace.join(' '), restores, keptInView }
  } finally {
    await world.close()
  }
}

describe('restores, generated', () => {
  it('ACCT-11.6 TAGS-07.7 SYNC-07.3 SYNC-07.8 converge, restore only for an unseen use, and leave no live row on a deleted account', async () => {
    const cases = distinctCases()
    let restores = 0
    let keptInView = 0
    for (let seed = 1; seed <= CASES; seed++) {
      const outcome = await runCase(seed)
      cases.add(outcome.key)
      restores += outcome.restores
      keptInView += outcome.keptInView
    }
     
    console.log(
      `restores property: ${cases.count} distinct cases of ${cases.total}, ${restores} restores, ${keptInView} deletes kept with uses in view`,
    )
    expect(cases.count).toBe(CASES)
    expect(restores).toBeGreaterThanOrEqual(5)
    expect(keptInView).toBeGreaterThanOrEqual(5)
  }, 120_000)
})
