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

// ---------- the showcase ----------

/**
 * How many days before `now`'s date at home lies the day whose only row is the
 * showcase's DEMO expense. The mix and the runs keep off it, so its header
 * shows the amount in DEMO and the missing rate.
 */
const TOKEN_ONLY_DAY = 4

/** `hh:mm` in `zone` on the date `days` before `now`'s date at home (Berlin). */
function dayAt(now: number, days: number, hh: number, mm: number, zone: Zone): LocalMoment {
  const home = new Date(now + offsetMinutes('Europe/Berlin', now) * 60_000)
  return momentFromWall(
    Date.UTC(home.getUTCFullYear(), home.getUTCMonth(), home.getUTCDate() - days, hh, mm),
    zone,
  )
}

/** The instants of the day `days` before `now`'s date at home: [start, end). */
function homeDay(now: number, days: number): [number, number] {
  const start = (d: number) => Date.parse(dayAt(now, d, 0, 0, 'Europe/Berlin').local)
  return [start(days), start(days - 1)]
}

/**
 * Fixed rows for the cases the random mix may miss, on recent days so they show
 * near the top: an eight-digit KZT balance paying in GEL, the EUR card abroad,
 * a date override inside the visible days, a row later today, a currency no
 * provider knows (DEMO) beside a EUR expense and alone on a day, and BTC
 * amounts in each unit. Creates the two accounts they need when missing.
 */
async function showcaseRows(db: Database, demo: Demo, now: number) {
  const accounts = new AccountsRepository(db)
  const tokenWallet = await ensureAccount(accounts, 'Demo token wallet', 'DEMO', '#7c3aed', 'star')
  const btcWallet = await ensureAccount(accounts, 'Demo BTC wallet', 'BTC', '#f59e0b', 'bitcoin')

  const at = (days: number, hh: number, mm: number, zone: Zone = 'Europe/Berlin') =>
    dayAt(now, days, hh, mm, zone)
  const gel = (value: number) => moneyAmount(value, 2, 'GEL')
  const token = (value: number) => moneyAmount(value, 2, 'DEMO')
  const btc = (sats: number) => moneyAmount(sats, 8, 'BTC')
  const khachapuri = gel(4800)
  const dinner = gel(3650)

  interface Showcase {
    from?: ShortId
    to?: ShortId
    /** The account's side; also the paid side unless `paid` is given. */
    amount: MoneyAmount
    paid?: MoneyAmount
    at: LocalMoment
    accountedFor?: LocalMoment
    category: string
    description: string
  }
  const rows: Showcase[] = [
    // ₸15,000,000.00 in, so the KZT card's balance has eight digits; then it pays in GEL.
    {
      to: demo.kztCard,
      amount: moneyAmount(1_500_000_000, 2, 'KZT'),
      at: at(6, 10, 0, 'Asia/Almaty'),
      category: 'Demo Salary',
      description: 'Year-end bonus',
    },
    {
      from: demo.kztCard,
      amount: convert(khachapuri, 'KZT'),
      paid: khachapuri,
      at: at(2, 12, 30, 'Asia/Tbilisi'),
      category: 'Demo Restaurants',
      description: 'Khachapuri',
    },
    // The EUR card abroad.
    {
      from: demo.eurCard,
      amount: convert(dinner, 'EUR'),
      paid: dinner,
      at: at(1, 20, 15, 'Asia/Tbilisi'),
      category: 'Demo Restaurants',
      description: 'Dinner in Tbilisi',
    },
    // Paid three days ago, accounted for yesterday.
    {
      from: demo.eurCard,
      amount: amountIn(64.9, 'EUR'),
      at: at(3, 18, 45),
      accountedFor: at(1, 0, 0),
      category: 'Demo Cinema',
      description: 'Concert tickets',
    },
    // Not yet happened: two hours from now (still today, or tomorrow when it is late in the evening).
    {
      from: demo.eurCard,
      amount: amountIn(18, 'EUR'),
      at: momentAt(now + 2 * 3_600_000, 'Europe/Berlin'),
      category: 'Demo Cinema',
      description: 'Cinema tonight',
    },
    // DEMO: no provider has a rate, no currency format covers it.
    {
      to: tokenWallet,
      amount: token(50_000),
      at: at(20, 11, 0),
      category: 'Demo Salary',
      description: 'Token airdrop',
    },
    {
      from: tokenWallet,
      amount: token(1_200),
      at: at(2, 14, 5),
      category: 'Demo Books',
      description: 'E-book paid in tokens',
    },
    {
      from: demo.eurCard,
      amount: amountIn(8.4, 'EUR'),
      at: at(2, 14, 30),
      category: 'Demo Books',
      description: 'Paperback',
    },
    {
      from: tokenWallet,
      amount: token(300),
      at: at(TOKEN_ONLY_DAY, 16, 20),
      category: 'Demo Cinema',
      description: 'Arcade tokens',
    },
    // BTC in each unit: 1.25 BTC, 4.2 mBTC, 5,000 sat.
    {
      to: btcWallet,
      amount: btc(125_000_000),
      at: at(10, 9, 30),
      category: 'Demo Salary',
      description: 'Paid in bitcoin',
    },
    {
      from: btcWallet,
      amount: btc(420_000),
      at: at(3, 21, 10),
      category: 'Demo Books',
      description: 'Online course',
    },
    {
      from: btcWallet,
      amount: btc(5_000),
      at: at(1, 8, 15),
      category: 'Demo Restaurants',
      description: 'Coffee tip',
    },
  ]
  return rows.map(
    (s): TransactionCreateInput => ({
      account_id__from: s.from ?? null,
      account_id__to: s.to ?? null,
      amount__from: s.amount,
      amount__to: s.paid ?? s.amount,
      transaction_at: s.at,
      date_override: s.accountedFor ?? null,
      tags: [],
      categories: [
        {
          category_id: demo.cat[s.category]!,
          amount__from: s.amount,
          amount__to: s.paid ?? s.amount,
        },
      ],
      merchant_id: null,
      location_lat: null,
      location_lon: null,
      location_id: null,
      journey_id: null,
      description__user: s.description,
    }),
  )
}

/**
 * Adds `count` (300) demo transactions over the 90 days before `now`,
 * creating the "Demo …" accounts and tags first when they are missing.
 * From 60 rows on, the batch holds the showcase (`showcaseRows`) and the
 * neighbour-rule runs; the random mix fills the rest. Every row goes through
 * the repositories (rules and balances apply), one at a time. Nothing is ever
 * deleted: a second run adds another batch. Returns how many rows were created.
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

  const demo = await ensureDemo(db)
  const showcase = count >= 60 ? await showcaseRows(db, demo, now) : []
  const mainCount = count - runRows - showcase.length
  const transactions = new TransactionsRepository(db)
  const accountFor: Record<string, ShortId> = {
    EUR: demo.eurCard,
    KZT: demo.kztCard,
    GEL: demo.gelCard,
  }
  // The showcase's lone DEMO day; recent rows of the mix are at home, so its date there.
  const tokenDay: [number, number] | null =
    showcase.length > 0 ? homeDay(now, TOKEN_ONLY_DAY) : null
  const onTokenDay = (t: number) => tokenDay !== null && t >= tokenDay[0] && t < tokenDay[1]

  // The last two rows are not yet happened; the rest are spread over the 90 days.
  const past = Math.max(0, mainCount - 2)
  const times: number[] = Array.from({ length: past }, () => {
    const t = now - random() * DEMO_DAYS * DAY_MS
    return onTokenDay(t) ? t - DAY_MS : t
  })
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

  // The neighbour-rule runs: minutes apart on a day with no other row near them,
  // clear of the showcase's rows and of its lone DEMO day.
  const windows: [number, number][] = [
    ...(tokenDay ? [tokenDay] : []),
    ...showcase.map((s): [number, number] => {
      const t = Date.parse(s.transaction_at.local)
      return [t, t]
    }),
  ]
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

  for (const input of showcase) {
    await transactions.create(input)
    created++
  }
  return created
}
