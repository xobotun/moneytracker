// Dev-only demo data (docs/plans/2026-10-28-transactions-list-design.md §9).
// Imported dynamically from DemoDataSetting.vue, which only renders in dev
// builds, so production bundles do not carry this module.
import type { Database } from '@/db/Database'
import { AccountsRepository } from '@/db/repositories/AccountsRepository'
import { TagsRepository } from '@/db/repositories/TagsRepository'
import { noDetails } from '@/db/repositories/TagDetailsRepository'
import {
  TransactionsRepository,
  type TransactionCreateInput,
} from '@/db/repositories/TransactionsRepository'
import { localMoment, type LocalMoment } from '@/db/LocalMoment'
import { moneyAmount, type MoneyAmount } from '@/db/MoneyAmount'
import type { ShortId } from '@/db/shortId'
import type { CategoryPart, TagDetailValues, TagKind } from '@/db/types'
import { usualDecimals } from '@/format/currency'
import { primeIcon } from '@/icons/sets'

export interface DemoOptions {
  /** How many transactions to add (default 300). */
  count?: number
  /** Seed of the pseudo-random generator, for stable runs (default 1). */
  seed?: number
  /** The present moment; the rows span the 90 days before it (default: now). */
  now?: Date
}

const DAY_MS = 86_400_000
const DEMO_DAYS = 90

/** Fixed demo rates: units of the currency per 1 EUR. Not the real ones. */
const RATE_PER_EUR: Record<string, number> = { EUR: 1, GEL: 2.9, KZT: 520 }

type Zone = 'Europe/Berlin' | 'Asia/Tbilisi' | 'Asia/Almaty'
/** The currency spent where the zone is. */
const LOCAL_CURRENCY: Record<Zone, string> = {
  'Europe/Berlin': 'EUR',
  'Asia/Tbilisi': 'GEL',
  'Asia/Almaty': 'KZT',
}

// ---------- time zones ----------

const offsetFormats = new Map<string, Intl.DateTimeFormat>()

/** The zone's UTC offset in minutes at instant `t` (ms). */
function offsetMinutes(zone: string, t: number): number {
  let format = offsetFormats.get(zone)
  if (!format) {
    format = new Intl.DateTimeFormat('en-US', { timeZone: zone, timeZoneName: 'longOffset' })
    offsetFormats.set(zone, format)
  }
  const name = format.formatToParts(new Date(t)).find((p) => p.type === 'timeZoneName')?.value
  const match = /^GMT(?:([+-])(\d{2}):(\d{2}))?$/.exec(name ?? '')
  if (!match) throw new Error(`Cannot read the offset of ${zone}: ${name}`)
  if (!match[1]) return 0
  return (match[1] === '-' ? -1 : 1) * (Number(match[2]) * 60 + Number(match[3]))
}

function offsetText(minutes: number): string {
  const abs = Math.abs(minutes)
  const hh = String(Math.floor(abs / 60)).padStart(2, '0')
  const mm = String(abs % 60).padStart(2, '0')
  return `${minutes < 0 ? '-' : '+'}${hh}:${mm}`
}

/** The wall clock `wallMs` (as if UTC) in `zone`, as an offset-bearing moment. */
function momentFromWall(wallMs: number, zone: string): LocalMoment {
  const instant = wallMs - offsetMinutes(zone, wallMs) * 60_000
  const offset = offsetMinutes(zone, instant)
  return localMoment(`${new Date(wallMs).toISOString().slice(0, -1)}${offsetText(offset)}`, zone)
}

/** The instant `t` as the wall clock of `zone`. */
function momentAt(t: number, zone: string): LocalMoment {
  return momentFromWall(t + offsetMinutes(zone, t) * 60_000, zone)
}

/** Midnight on the 1st of the month after the one `t` falls in, in `zone`. */
function firstOfNextMonth(t: number, zone: string): LocalMoment {
  const wall = new Date(t + offsetMinutes(zone, t) * 60_000)
  return momentFromWall(Date.UTC(wall.getUTCFullYear(), wall.getUTCMonth() + 1, 1), zone)
}

// ---------- randomness and money ----------

/** A small seeded PRNG (mulberry32): the same seed gives the same rows. */
function seeded(seed: number): () => number {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/** An amount of `eur` euros worth, in `currency`, at the usual decimals. */
function amountIn(eur: number, currency: string): MoneyAmount {
  const scale = usualDecimals(currency)
  return moneyAmount(Math.round(eur * RATE_PER_EUR[currency]! * 10 ** scale), scale, currency)
}

/** `amount` re-expressed in `currency` at the fixed rates, rounded to its usual decimals. */
function convert(amount: MoneyAmount, currency: string): MoneyAmount {
  const eur = amount.value / 10 ** amount.scale / RATE_PER_EUR[amount.currency]!
  return amountIn(eur, currency)
}

/**
 * Splits `total` (as a `from`/`to` pair) into `shares.length` parts: each
 * side's parts add up exactly, the last part takes the remainder.
 */
function splitAmounts(
  from: MoneyAmount,
  to: MoneyAmount,
  shares: readonly number[],
): { from: MoneyAmount; to: MoneyAmount }[] {
  const cut = (total: MoneyAmount) => {
    const values = shares.map((s) => Math.max(1, Math.floor(total.value * s)))
    values[values.length - 1] = total.value - values.slice(0, -1).reduce((a, b) => a + b, 0)
    return values.map((v) => moneyAmount(v, total.scale, total.currency))
  }
  const fromParts = cut(from)
  const toParts = cut(to)
  return fromParts.map((f, i) => ({ from: f, to: toParts[i]! }))
}

// ---------- the demo accounts and tags ----------

interface Demo {
  eurCard: ShortId
  kztCard: ShortId
  gelCard: ShortId
  eurCash: ShortId
  /** Leaf categories by name. */
  cat: Record<string, ShortId>
  merchant: Record<string, ShortId>
  location: Record<string, ShortId>
  journey: ShortId
  tags: ShortId[]
  tagByName: Record<string, ShortId>
}

async function ensureAccount(
  repo: AccountsRepository,
  name: string,
  currency: string,
  colour: string,
  icon: string,
  isCash = false,
): Promise<ShortId> {
  const existing = (await repo.list()).find((a) => a.name === name)
  if (existing) return existing.id
  const created = await repo.create({
    name,
    balance: moneyAmount(0, usualDecimals(currency), currency),
    is_cash: isCash,
    tags: [],
    grouping_id: null,
    colour,
    icon: primeIcon(icon),
  })
  return created.id
}

async function ensureTag(
  repo: TagsRepository,
  kind: TagKind,
  name: string,
  parent: ShortId | null = null,
  details?: TagDetailValues,
): Promise<ShortId> {
  const existing = await repo.findByName(kind, name, parent)
  if (existing) return existing.id
  return (await repo.create({ kind, name, parent_id: parent, details })).id
}

async function ensureDemo(db: Database): Promise<Demo> {
  const accounts = new AccountsRepository(db)
  const tags = new TagsRepository(db)

  const eurCard = await ensureAccount(accounts, 'Demo EUR card', 'EUR', '#2563eb', 'credit-card')
  const kztCard = await ensureAccount(accounts, 'Demo KZT card', 'KZT', '#16a34a', 'credit-card')
  const gelCard = await ensureAccount(accounts, 'Demo GEL card', 'GEL', '#dc2626', 'credit-card')
  const eurCash = await ensureAccount(accounts, 'Demo EUR cash', 'EUR', '#ca8a04', 'wallet', true)

  const cat: Record<string, ShortId> = {}
  const groups: Record<string, string[]> = {
    'Demo Food': ['Demo Groceries', 'Demo Restaurants'],
    'Demo Transport': ['Demo Taxi', 'Demo Fuel'],
    'Demo Home': ['Demo Rent', 'Demo Utilities'],
    'Demo Fun': ['Demo Cinema', 'Demo Books'],
    'Demo Earnings': ['Demo Salary'],
    'Demo Money moves': ['Demo Transfers'],
  }
  for (const [group, leaves] of Object.entries(groups)) {
    const parent = await ensureTag(tags, 'category', group)
    for (const leaf of leaves) cat[leaf] = await ensureTag(tags, 'category', leaf, parent)
  }

  const merchant: Record<string, ShortId> = {}
  const merchantCategory: Record<string, string> = {
    'Demo Market': 'Demo Groceries',
    'Demo Corner Cafe': 'Demo Restaurants',
    'Demo Taxi Co': 'Demo Taxi',
    'Demo Landlord': 'Demo Rent',
  }
  for (const [name, category] of Object.entries(merchantCategory)) {
    merchant[name] = await ensureTag(tags, 'merchant', name, null, {
      ...noDetails(),
      default_category_id: cat[category]!,
      auto_match: true,
    })
  }

  const location: Record<string, ShortId> = {}
  const locationMerchant: Record<string, string> = {
    'Demo Market Hall': 'Demo Market',
    'Demo Cafe on the Corner': 'Demo Corner Cafe',
  }
  for (const [name, m] of Object.entries(locationMerchant)) {
    location[name] = await ensureTag(tags, 'location', name, null, {
      ...noDetails(),
      merchant_id: merchant[m]!,
      radius_metres: 30,
      auto_match: true,
    })
  }

  const journey = await ensureTag(tags, 'journey', 'Demo Caucasus trip')
  const tagByName: Record<string, ShortId> = {}
  for (const name of ['Demo work', 'Demo gift', 'Demo shared']) {
    tagByName[name] = await ensureTag(tags, 'tag', name)
  }
  const plain = Object.values(tagByName)
  return {
    eurCard,
    kztCard,
    gelCard,
    eurCash,
    cat,
    merchant,
    location,
    journey,
    tags: plain,
    tagByName,
  }
}

// ---------- the mix ----------

type Kind = 'expense' | 'income' | 'transfer' | 'transferFx' | 'foreign2' | 'foreign3' | 'split'

/** One of each, spread over the run, so a small count still shows everything. */
const GUARANTEED: readonly Kind[] = [
  'income',
  'foreign3',
  'transfer',
  'split',
  'foreign2',
  'transferFx',
  'foreign3',
  'foreign2',
  'income',
  'split',
]

const SPENDING = [
  'Demo Groceries',
  'Demo Restaurants',
  'Demo Taxi',
  'Demo Fuel',
  'Demo Utilities',
  'Demo Cinema',
  'Demo Books',
] as const

/**
 * Same-day runs for the compact row's neighbour rule (§5): the rows of a run
 * share category, plain tags, account and merchant and differ only by their
 * description, so in compact mode the description stands alone. The last row
 * of a run is a contrast: same category but other tags, or no description.
 */
interface Run {
  category: string
  merchant: string
  tag: string | null
  descriptions: string[]
  contrast: { tag: string | null; description: string | null }
}
const RUNS: readonly Run[] = [
  {
    category: 'Demo Groceries',
    merchant: 'Demo Market',
    tag: null,
    descriptions: ['milk', 'bread', 'eggs'],
    contrast: { tag: 'Demo gift', description: 'birthday cake' },
  },
  {
    category: 'Demo Restaurants',
    merchant: 'Demo Corner Cafe',
    tag: 'Demo work',
    descriptions: ['flat white', 'croissant'],
    contrast: { tag: 'Demo work', description: null },
  },
  {
    category: 'Demo Groceries',
    merchant: 'Demo Market',
    tag: 'Demo shared',
    descriptions: ['apples', 'rice', 'olive oil'],
    contrast: { tag: null, description: 'bin bags' },
  },
  {
    category: 'Demo Taxi',
    merchant: 'Demo Taxi Co',
    tag: null,
    descriptions: ['to the station', 'back home'],
    contrast: { tag: 'Demo work', description: 'to the client' },
  },
  {
    category: 'Demo Restaurants',
    merchant: 'Demo Corner Cafe',
    tag: null,
    descriptions: ['espresso', 'cheesecake', 'sparkling water'],
    contrast: { tag: 'Demo shared', description: 'lunch for two' },
  },
  {
    category: 'Demo Groceries',
    merchant: 'Demo Market',
    tag: 'Demo work',
    descriptions: ['coffee beans', 'sugar'],
    contrast: { tag: 'Demo work', description: null },
  },
]

const NOTES: Record<string, string[]> = {
  'Demo Groceries': ['Weekly shop', 'Fruit and bread', 'Milk'],
  'Demo Restaurants': ['Lunch with colleagues', 'Dinner', 'Coffee and cake'],
  'Demo Taxi': ['Airport ride', 'Late taxi'],
  'Demo Fuel': ['Full tank'],
  'Demo Utilities': ['Electricity', 'Internet'],
  'Demo Cinema': ['Evening show'],
  'Demo Books': ['Two paperbacks'],
}

/**
 * Adds `count` (300) demo transactions over the 90 days before `now`,
 * creating the "Demo …" accounts and tags first when they are missing.
 * Every row goes through the repositories (rules and balances apply), one at
 * a time. Nothing is ever deleted: a second run adds another batch.
 * Returns how many rows were created.
 */
export async function addDemoTransactions(
  db: Database,
  options: DemoOptions = {},
): Promise<number> {
  const count = options.count ?? 300
  const now = (options.now ?? new Date()).getTime()
  const random = seeded(options.seed ?? 1)
  const int = (min: number, max: number) => min + Math.floor(random() * (max - min + 1))
  const pick = <T>(items: readonly T[]): T => items[Math.floor(random() * items.length)]!
  const chance = (p: number) => random() < p

  const runs = count >= 60 ? RUNS.slice(0, count >= 200 ? 6 : 4) : []
  const runRows = runs.reduce((n, r) => n + r.descriptions.length + 1, 0)
  const mainCount = count - runRows

  const demo = await ensureDemo(db)
  const transactions = new TransactionsRepository(db)
  const accountFor: Record<string, ShortId> = {
    EUR: demo.eurCard,
    KZT: demo.kztCard,
    GEL: demo.gelCard,
  }

  // The last two rows are not yet happened; the rest are spread over the 90 days.
  const past = Math.max(0, mainCount - 2)
  const times: number[] = Array.from({ length: past }, () => now - random() * DEMO_DAYS * DAY_MS)
  times.sort((a, b) => a - b)
  for (let i = past; i < mainCount; i++)
    times.push(now + int(1, 5) * DAY_MS - random() * 6 * 3_600_000)

  // Kinds: random mix, with the guaranteed ones spread over the past rows.
  const kinds: Kind[] = times.map(() => {
    const r = random()
    if (r < 0.06) return 'income'
    if (r < 0.11) return 'transfer'
    if (r < 0.14) return 'transferFx'
    if (r < 0.22) return 'foreign2'
    if (r < 0.27) return 'foreign3'
    if (r < 0.35) return 'split'
    return 'expense'
  })
  if (past > GUARANTEED.length + 1) {
    GUARANTEED.forEach((kind, j) => {
      kinds[Math.floor(((j + 0.5) * (past - 1)) / GUARANTEED.length)] = kind
    })
  }
  // The latest past row is the rent, accounted for next month.
  const rentIndex = past > GUARANTEED.length + 1 ? past - 1 : -1

  let spendingCategory: string = pick(SPENDING)
  let created = 0
  for (let i = 0; i < times.length; i++) {
    const t = times[i]!
    // The oldest quarter is spent in Almaty, the next fifth in Tbilisi, the rest at home.
    const zone: Zone =
      i >= past
        ? 'Europe/Berlin'
        : i < past * 0.25
          ? 'Asia/Almaty'
          : i < past * 0.45
            ? 'Asia/Tbilisi'
            : 'Europe/Berlin'
    const local = LOCAL_CURRENCY[zone]
    const kind = kinds[i]!
    const isRent = i === rentIndex

    // Runs of the same category: mostly the previous row's, sometimes a new one.
    if (!chance(0.6)) spendingCategory = pick(SPENDING)
    const eur = isRent ? 850 : kind === 'split' ? int(30, 140) : int(3, 90) + random()
    let category = isRent ? 'Demo Rent' : spendingCategory

    let accountFrom: ShortId | null = null
    let accountTo: ShortId | null = null
    let from: MoneyAmount
    let to: MoneyAmount
    let tz = zone

    switch (kind) {
      case 'income': {
        category = 'Demo Salary'
        tz = 'Europe/Berlin'
        to = amountIn(int(1800, 3400), 'EUR')
        from = to
        accountTo = demo.eurCard
        break
      }
      case 'transfer': {
        category = 'Demo Transfers'
        from = amountIn(int(2, 20) * 10, 'EUR')
        to = from
        accountFrom = demo.eurCard
        accountTo = demo.eurCash
        break
      }
      case 'transferFx': {
        category = 'Demo Transfers'
        const target = pick(['GEL', 'KZT'])
        from = amountIn(int(5, 30) * 10, 'EUR')
        to = convert(from, target)
        accountFrom = demo.eurCard
        accountTo = accountFor[target]!
        break
      }
      case 'foreign2': {
        // An account in one currency paying in another, one of them EUR.
        const foreign = local === 'EUR' ? 'GEL' : local
        const eurAccountPays = local !== 'EUR'
        to = amountIn(eur, eurAccountPays ? foreign : 'EUR')
        from = eurAccountPays ? convert(to, 'EUR') : convert(to, foreign)
        accountFrom = eurAccountPays ? demo.eurCard : demo.gelCard
        break
      }
      case 'foreign3': {
        // Neither side EUR: a KZT card paying GEL, or a GEL card paying KZT.
        const kztPaysGel = local !== 'KZT'
        to = amountIn(eur, kztPaysGel ? 'GEL' : 'KZT')
        from = convert(to, kztPaysGel ? 'KZT' : 'GEL')
        accountFrom = kztPaysGel ? demo.kztCard : demo.gelCard
        break
      }
      default: {
        const cash = local === 'EUR' && chance(0.25)
        to = amountIn(eur, local)
        from = to
        accountFrom = cash ? demo.eurCash : accountFor[local]!
        break
      }
    }

    let categories: CategoryPart[]
    if (kind === 'split') {
      const leaves = [category, ...SPENDING.filter((c) => c !== category)].slice(0, int(2, 3))
      const shares = leaves.length === 2 ? [0.6] : [0.5, 0.3]
      const parts = splitAmounts(from, to, [...shares, 0])
      categories = leaves.map((leaf, k) => ({
        category_id: demo.cat[leaf]!,
        amount__from: parts[k]!.from,
        amount__to: parts[k]!.to,
      }))
    } else {
      categories = [{ category_id: demo.cat[category]!, amount__from: from, amount__to: to }]
    }

    const spends = accountFrom !== null && accountTo === null
    const merchantName =
      category === 'Demo Groceries'
        ? 'Demo Market'
        : category === 'Demo Restaurants'
          ? 'Demo Corner Cafe'
          : category === 'Demo Taxi'
            ? 'Demo Taxi Co'
            : category === 'Demo Rent'
              ? 'Demo Landlord'
              : null
    const merchantId = spends && merchantName && chance(0.75) ? demo.merchant[merchantName]! : null
    const locationId =
      merchantId && merchantName === 'Demo Market' && chance(0.6)
        ? demo.location['Demo Market Hall']!
        : merchantId && merchantName === 'Demo Corner Cafe' && chance(0.6)
          ? demo.location['Demo Cafe on the Corner']!
          : null

    const input: TransactionCreateInput = {
      account_id__from: accountFrom,
      account_id__to: accountTo,
      amount__from: from,
      amount__to: to,
      transaction_at: momentAt(t, tz),
      date_override: isRent ? firstOfNextMonth(t, tz) : null,
      tags: spends && chance(0.15) ? [pick(demo.tags)] : [],
      categories,
      merchant_id: merchantId,
      location_lat: null,
      location_lon: null,
      location_id: locationId,
      journey_id: spends && tz === 'Asia/Tbilisi' && chance(0.8) ? demo.journey : null,
      description__user:
        kind === 'income'
          ? 'Salary'
          : isRent
            ? 'Rent for next month'
            : kind === 'transfer'
              ? 'Cash withdrawal'
              : kind === 'transferFx'
                ? 'Topping up the travel card'
                : kind === 'split'
                  ? 'Mixed basket'
                  : chance(0.5)
                    ? pick(NOTES[category] ?? ['Purchase'])
                    : null,
    }
    await transactions.create(input)
    created++
  }

  // The neighbour-rule runs: minutes apart on a day with no other row near them.
  const windows: [number, number][] = []
  for (const run of runs) {
    const length = run.descriptions.length + 1
    const span = length * 10 * 60_000
    const clear = (s: number, e: number) =>
      ![...times.map((x): [number, number] => [x, x]), ...windows].some(
        ([a, b]) => a <= e + 3_600_000 && b >= s - 3_600_000,
      )
    let start = 0
    for (let attempt = 0; attempt < 100; attempt++) {
      const day = Math.floor(now / DAY_MS) * DAY_MS - int(3, 40) * DAY_MS
      start = day + (9 + int(0, 8)) * 3_600_000 + int(0, 30) * 60_000
      if (clear(start, start + span)) break
    }
    windows.push([start, start + span])
    let at = start
    for (let k = 0; k < length; k++) {
      const contrast = k === run.descriptions.length
      const tag = contrast ? run.contrast.tag : run.tag
      const description = contrast ? run.contrast.description : run.descriptions[k]!
      const amount = amountIn(int(2, 25) + int(0, 99) / 100, 'EUR')
      await transactions.create({
        account_id__from: demo.eurCard,
        account_id__to: null,
        amount__from: amount,
        amount__to: amount,
        transaction_at: momentAt(at, 'Europe/Berlin'),
        date_override: null,
        tags: tag === null ? [] : [demo.tagByName[tag]!],
        categories: [
          { category_id: demo.cat[run.category]!, amount__from: amount, amount__to: amount },
        ],
        merchant_id: demo.merchant[run.merchant]!,
        location_lat: null,
        location_lon: null,
        location_id: null,
        journey_id: null,
        description__user: description,
      })
      created++
      at += int(4, 9) * 60_000
    }
  }
  return created
}
