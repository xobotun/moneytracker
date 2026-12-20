import type { ShortId } from '@/db/shortId'
import { asUuid, type UUID } from '@/db/uuid'
import type { ImportRule, Transaction } from '@/db/types'
import type { ImportLineWrite } from '@/db/repositories/ImportLinesRepository'
import {
  ACCOUNTS,
  CASH,
  FOOD,
  GROCERIES,
  HOLIDAY,
  HOUSEHOLD,
  RAINY,
  REVOLUT,
  expense,
  rule,
  snapshot,
  tid,
} from '@/import/__tests__/reviewFixtures'
import { closeWorld, newWorld, type World } from '@/import/__tests__/commitWorld'
import { writeCommit } from '../../commit'
import { rawOf } from '../../keys'
import type { ReviewSnapshot } from '../../reviewSetup'
import type { LineChoice, MoneyLoverExtras, PartAnswer, ParsedLine, StagedFile } from '../../types'
import { undoImport } from '../../undo'
import { planMoneyLoverCommit } from '../commitPlan'
import { buildMoneyLoverReview, joinReviews, type MoneyLoverReviewBuilt } from '../review'
import { readMoneyLoverSnapshot } from '../snapshot'
import { eur, mlFile, mlLine } from './mlFixtures'
import type { Review } from '../../types'
import type { CommitUnit } from '../../commitPlan'
import { RowTakenTwiceError } from '../../commitPlan'

// The property test's engine-level world (build plan Task 18): the app's database, the staging
// database and the pipeline readMoneyLoverSnapshot -> buildMoneyLoverReview ->
// planMoneyLoverCommit -> writeCommit -> undoImport, without the store: no bank line is staged
// and `stagedStatement` is empty. Every value is made up.

export { closeWorld }

const SEEDED = '2026-11-15T09:00:00.000Z'
const DAYS = ['2026-11-10', '2026-11-11', '2026-11-12'] as const

/** The MoneyLover account names and the app account each one is answered on. */
const ML_ACCOUNT_OF: Record<string, ShortId> = {
  Wallet: CASH,
  'Card A': REVOLUT,
  'Card B': RAINY,
  'Card C': HOLIDAY,
}
const CATEGORY_OF: Record<string, ShortId> = {
  Meals: FOOD,
  Shopping: GROCERIES,
  Health: HOUSEHOLD,
  Fun: FOOD,
}
const CATEGORIES = Object.keys(CATEGORY_OF)
const NOTES = ['Bread', 'Lunch', 'Taxi', 'Coffee', 'Books', 'Gift', 'Pharmacy', 'Tickets']
const TYPED = ['Mine: bread', 'Mine: cab', 'Mine: cinema']
/** A small domain of amounts, so twins, splits and covers occur. */
const AMOUNTS = [300, 380, 450, 500, 640, 800, 910, 1250, 1250, 1490, 2000, 2760, 3300, 4530]

export interface Random {
  next(): number
  int(min: number, max: number): number
  pick<T>(items: readonly T[]): T
  shuffle<T>(items: readonly T[]): T[]
}

/** A row of the MoneyLover export, in the model (`id` is the model's own, never in the file). */
export interface MlRow {
  id: number
  account: string
  date: string
  cents: number
  note: string
  category: string
  transfer: 'send' | 'receive' | null
}

/** The columns of a seeded row that no MoneyLover line may ever change (MLOVER-06.2). */
const FIXED_COLUMNS = [
  'account_id__from',
  'account_id__to',
  'amount_value__from',
  'amount_value__to',
  'transaction_at_local',
  'transaction_at_zone',
  'merchant_id',
  'tags',
] as const

export interface Model {
  seed: number
  w: World
  random: Random
  accounts: string[]
  answers: Map<string, PartAnswer>
  categoryAnswers: Map<string, ShortId | null>
  export: MlRow[]
  version: number
  nextRowId: number
  fileVersion: Map<string, number>
  lineVersion: Map<string, number>
  /** The note Pavel typed on a row, and still stands. */
  typedNotes: Map<string, string>
  /** The fixed columns of the rows that existed before any Import, by id. */
  seeded: Map<string, Record<string, unknown>>
  lastStamp: string | null
  lastSnapshot: ImportResult | null
  /** Rows and lines the second tab wrote since the last Import: an Undo leaves them. */
  tabTouched: Set<string>
  /** The claim group (one Import unit) that recorded each line; a line with none is its own group. */
  holder: Map<string, string>
  filesThen: Set<string>
  clock: number
  files: number
  actions: string[]
  rulesCount: number
}

export function stampOf(m: Model): string {
  m.clock += 1
  return new Date(Date.parse('2026-11-20T10:00:00.000Z') + m.clock * 1000).toISOString()
}

// ---------- the world ----------

const eurRow = (
  cents: number,
  day: string,
  account: ShortId,
  over: Partial<Transaction> = {},
): Transaction =>
  expense(cents, `${day} 13:00:00`, {
    account_id__from: account,
    ...over,
  })

async function seedRow(m: Model, t: Transaction): Promise<void> {
  const { id, created_at_utc: _c, updated_at_utc: _u, deleted_at_utc: _d, ...input } = t
  await m.w.transactions.writeBatch([{ op: 'create', id, input }], [], SEEDED)
}

export async function newModel(seed: number, random: Random): Promise<Model> {
  const w = await newWorld()
  const cards = random.shuffle(['Card A', 'Card B', 'Card C']).slice(0, random.int(1, 3))
  const accounts = ['Wallet', ...cards]
  const m: Model = {
    seed,
    w,
    random,
    accounts,
    answers: new Map(),
    categoryAnswers: new Map(),
    export: [],
    version: 0,
    nextRowId: 1,
    fileVersion: new Map(),
    lineVersion: new Map(),
    typedNotes: new Map(),
    seeded: new Map(),
    lastStamp: null,
    lastSnapshot: null,
    tabTouched: new Set(),
    holder: new Map(),
    filesThen: new Set(),
    clock: seed % 7,
    files: 0,
    actions: [],
    rulesCount: 0,
  }

  // The app's rows: 5-20 on three days, spread over the accounts.
  const bank: { id: UUID; account: string; day: string; cents: number }[] = []
  const rowCount = random.int(5, 20)
  for (let i = 0; i < rowCount; i++) {
    const account = random.pick(accounts)
    const day = random.pick(DAYS)
    const cents = -random.pick(AMOUNTS)
    const typed = random.next() < 0.25 ? random.pick(TYPED) : null
    const row = eurRow(cents, day, ML_ACCOUNT_OF[account]!, {
      description__user: typed,
      id: tid(),
    })
    await seedRow(m, row)
    if (typed !== null) m.typedNotes.set(row.id, typed)
    bank.push({ id: row.id, account, day, cents })
  }
  // A split of his own: one row in two categories, and two MoneyLover lines that add up to it.
  if (random.next() < 0.5) {
    const account = random.pick(accounts)
    const day = random.pick(DAYS)
    const part = (id: ShortId, cents: number) => ({
      category_id: id,
      amount__from: eur(cents),
      amount__to: eur(cents),
    })
    const row = eurRow(-1250, day, ML_ACCOUNT_OF[account]!, {
      id: tid(),
      categories: [part(FOOD, 800), part(HOUSEHOLD, 450)],
    })
    await seedRow(m, row)
    m.export.push(
      mlRow(m, account, day, -800, 'Bread', 'Meals'),
      mlRow(m, account, day, -450, 'Soap', 'Health'),
    )
  }
  // Twins on one account and day (two rows, two MoneyLover lines).
  if (random.next() < 0.5) {
    const account = random.pick(accounts)
    const day = random.pick(DAYS)
    for (let i = 0; i < 2; i++) {
      const row = eurRow(-380, day, ML_ACCOUNT_OF[account]!, { id: tid() })
      await seedRow(m, row)
      bank.push({ id: row.id, account, day, cents: -380 })
    }
    m.export.push(
      mlRow(m, account, day, -380, 'Coffee', 'Meals'),
      mlRow(m, account, day, -380, 'Coffee', 'Meals'),
    )
  }

  // 5-25 MoneyLover rows around them.
  const target = random.int(5, 25)
  const free = [...bank]
  let guard = 0
  while (m.export.length < target && guard++ < 200) {
    const roll = random.next()
    if (roll < 0.5 && free.length > 0) {
      const b = free.splice(random.int(0, free.length - 1), 1)[0]!
      m.export.push(
        mlRow(m, b.account, b.day, b.cents, random.pick(NOTES), random.pick(CATEGORIES)),
      )
    } else if (roll < 0.62 && free.length > 0) {
      // A split: one bank row, two lines that add up.
      const idx = free.findIndex((b) => -b.cents >= 800)
      if (idx < 0) continue
      const b = free.splice(idx, 1)[0]!
      const first = random.pick([300, 500].filter((x) => x < -b.cents))
      m.export.push(
        mlRow(m, b.account, b.day, -first, random.pick(NOTES), 'Meals'),
        mlRow(m, b.account, b.day, b.cents + first, random.pick(NOTES), 'Shopping'),
      )
    } else if (roll < 0.72 && free.length >= 2) {
      // A cover: one line for two bank rows of one account and day.
      const a = free.find((x) =>
        free.some((y) => y !== x && y.account === x.account && y.day === x.day),
      )
      if (a === undefined) continue
      const b = free.find((y) => y !== a && y.account === a.account && y.day === a.day)!
      free.splice(free.indexOf(a), 1)
      free.splice(free.indexOf(b), 1)
      m.export.push(mlRow(m, a.account, a.day, a.cents + b.cents, random.pick(NOTES), 'Shopping'))
    } else if (roll < 0.8 && accounts.length >= 2) {
      // A transfer: both sides.
      const [from, to] = random.shuffle(accounts).slice(0, 2) as [string, string]
      const day = random.pick(DAYS)
      const cents = random.pick(AMOUNTS)
      m.export.push(
        { ...mlRow(m, from, day, -cents, `Send to ${to}`, 'Own moves'), transfer: 'send' },
        { ...mlRow(m, to, day, cents, `Received from ${from}`, 'Own moves'), transfer: 'receive' },
      )
    } else {
      m.export.push(
        mlRow(
          m,
          random.pick(accounts),
          random.pick(DAYS),
          -random.pick(AMOUNTS),
          random.pick(NOTES),
          random.pick(CATEGORIES),
        ),
      )
    }
  }

  // Answers: most accounts answered at the start; the categories likewise.
  for (const a of accounts) {
    const roll = random.next()
    if (roll < 0.4) m.answers.set(a, { account_id: ML_ACCOUNT_OF[a]!, mode: 'augment' })
    else if (roll < 0.88) m.answers.set(a, { account_id: ML_ACCOUNT_OF[a]!, mode: 'add' })
    else if (roll < 0.94) m.answers.set(a, { ignore: true })
  }
  for (const c of CATEGORIES) if (random.next() < 0.8) m.categoryAnswers.set(c, CATEGORY_OF[c]!)
  if (random.next() < 0.8) m.categoryAnswers.set('Own moves', null)

  // The seeded rows' fixed columns.
  for (const r of await rowsNow(m)) m.seeded.set(String(r['id']), pickColumns(r))
  await stageExport(m, m.export, false)
  return m
}

function mlRow(
  m: Model,
  account: string,
  date: string,
  cents: number,
  note: string,
  category: string,
): MlRow {
  return { id: m.nextRowId++, account, date, cents, note, category, transfer: null }
}

// ---------- the export and its staging ----------

function lineOf(r: MlRow, position: number): ParsedLine {
  const ml: MoneyLoverExtras = {
    adjustment: false,
    category: r.category,
    transfer: r.transfer,
    transfer_category: r.category === 'Own moves',
  }
  return mlLine({
    position,
    text: r.note,
    amount: eur(r.cents),
    date: r.date,
    product: r.account,
    ml,
  })
}

const partKey = (account: string) => `moneylover-csv|${account}|EUR|`

function answersOf(m: Model): StagedFile['answers'] {
  const out: StagedFile['answers'] = {}
  for (const [a, answer] of m.answers) out[partKey(a)] = answer
  return out
}

export async function stageExport(
  m: Model,
  rows: readonly MlRow[],
  shuffled: boolean,
): Promise<void> {
  m.files += 1
  const ordered = shuffled ? m.random.shuffle(rows) : rows
  const lines = ordered.map((r, i) => lineOf(r, i + 1))
  const id = asUuid(`0194a000-0000-7000-8000-${String(1000 + m.files).padStart(12, '0')}`)
  const file = mlFile({
    id,
    name: `export-${m.files}.csv`,
    content_hash: `hash-${m.files}`,
    answers: answersOf(m),
  })
  await m.w.staging.addFile(
    file,
    lines,
    Uint8Array.from(new TextEncoder().encode(`export ${m.files}`)),
    null,
  )
  m.fileVersion.set(id, m.version)
}

/** Every staged file's answers, written again from the model. */
export async function writeAnswers(m: Model): Promise<void> {
  for (const f of await m.w.staging.files()) {
    await m.w.staging.updateFile(f.id, { answers: answersOf(m) })
  }
}

// ---------- reading ----------

export interface Built {
  s: ReviewSnapshot
  ml: MoneyLoverReviewBuilt
  review: Review
}

const EMPTY_BANK: Review = {
  lines: [],
  counts: { waits: 0, new: 0, pair: 0, completes: 0, adds: 0, seen: 0, dropped: 0 },
  prompts: [],
  before: [],
  new_tags: [],
}

function categoryRules(m: Model): ImportRule[] {
  const out: ImportRule[] = []
  let i = 0
  for (const [name, id] of m.categoryAnswers) {
    i += 1
    out.push(
      rule(
        String(i),
        { type: 'ml_category', name },
        id === null ? {} : { category_id: id },
      ) as ImportRule,
    )
  }
  return out
}

/** The snapshot of the staged files and lines as they are now (or `over`), then the review. */
export async function build(
  m: Model,
  over: { files?: StagedFile[]; lines?: Awaited<ReturnType<World['staging']['lines']>> } = {},
): Promise<Built> {
  const files = over.files ?? (await m.w.staging.files())
  const lines = over.lines ?? (await m.w.staging.lines())
  const missing = (await m.w.staging.value<Record<string, LineChoice>>('ml_missing')) ?? {}
  const read = await readMoneyLoverSnapshot(
    { importLines: m.w.lines, transactions: m.w.transactions },
    {
      files,
      lines,
      missingChoices: new Map(Object.entries(missing)),
      accounts: ACCOUNTS,
      homeZone: 'Europe/Berlin',
    },
  )
  const s = snapshot({
    files: [],
    rules: categoryRules(m),
    moneylover: { ...read, stagedStatement: new Set() },
  })
  const ml = buildMoneyLoverReview(s)
  return { s, ml, review: joinReviews(EMPTY_BANK, ml) }
}

export async function rowsNow(m: Model): Promise<Record<string, unknown>[]> {
  return m.w.db.exec<Record<string, unknown>>('SELECT * FROM transactions ORDER BY id')
}
export async function linesNow(m: Model): Promise<Record<string, unknown>[]> {
  return m.w.db.exec<Record<string, unknown>>('SELECT * FROM import_lines ORDER BY id')
}
export function pickColumns(r: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(FIXED_COLUMNS.map((c) => [c, r[c]]))
}
const without = (r: Record<string, unknown>, ...keys: string[]) =>
  Object.fromEntries(Object.entries(r).filter(([k]) => !keys.includes(k)))

// ---------- the actions ----------

/** Writes `set` into the `ml` choice of the lines (or missing lines) `refs`. */
export async function applyChoice(
  m: Model,
  refs: readonly string[],
  change: (c: LineChoice | null) => LineChoice,
): Promise<void> {
  const staged = refs.filter((r) => !r.includes(':missing-'))
  const missing = refs.filter((r) => r.includes(':missing-'))
  if (staged.length > 0) {
    await m.w.staging.updateChoices(staged.map((ref) => ({ ref, update: change })))
  }
  if (missing.length > 0) {
    const held = (await m.w.staging.value<Record<string, LineChoice>>('ml_missing')) ?? {}
    for (const ref of missing) held[ref] = change(held[ref] ?? null)
    await m.w.staging.setValue('ml_missing', held)
  }
}

export interface ImportResult {
  refused: boolean
  plan: { units: CommitUnit[]; left: Record<string, UUID[]> } | null
  stamp: string
  before: { rows: Record<string, unknown>[]; lines: Record<string, unknown>[]; staged: string[] }
  /** Rows a unit wrote, with the choices the unit's lines had: what may change on them. */
  noteMayChange: Set<string>
  categoriesMayChange: Set<string>
  heldBefore: Set<string>
}

const CATEGORY_CHOICE = (c: LineChoice | null) =>
  c?.ml?.category === true ||
  c?.ml?.split === 'moneylover' ||
  c?.ml?.covers !== undefined ||
  c?.ml?.update === true ||
  c?.ml?.update_fields !== undefined ||
  c?.ml?.order !== undefined ||
  c?.ml?.join !== undefined

export async function importLines(
  m: Model,
  built: Built,
  refs: readonly string[],
): Promise<ImportResult> {
  const stamp = stampOf(m)
  const before = {
    rows: await rowsNow(m),
    lines: await linesNow(m),
    staged: (await m.w.staging.lines()).map((l) => l.ref).sort(),
  }
  const result: ImportResult = {
    refused: false,
    plan: null,
    stamp,
    before,
    noteMayChange: new Set(),
    categoriesMayChange: new Set(),
    heldBefore: await heldLegs(m),
  }
  let plan
  try {
    plan = planMoneyLoverCommit(built.review, refs, 'import', built.s, stamp, 'review', new Set())
  } catch (e) {
    if (e instanceof RowTakenTwiceError) {
      result.refused = true
      return result
    }
    throw e
  }
  result.plan = plan
  // What each unit's lines chose decides what may change on its rows.
  const choiceOf = new Map<string, LineChoice | null>()
  for (const l of built.s.moneylover!.lines) choiceOf.set(l.ref, l.choice)
  for (const u of plan.units) {
    const choices = u.refs.map((r) => choiceOf.get(r) ?? null)
    const note = choices.some((c) => c?.ml?.note === 'moneylover')
    // A split Pavel confirmed: every member decided onto the row.
    const split = u.refs.length >= 2 && choices.every((c) => c?.decision?.kind === 'add')
    const category = split || choices.some(CATEGORY_CHOICE)
    for (const w of u.writes) {
      if (note) result.noteMayChange.add(w.id)
      if (category) result.categoriesMayChange.add(w.id)
    }
  }
  if (plan.units.length === 0 && plan.leaving.length === 0) {
    result.plan = null
    return result
  }
  const out = await writeCommit(
    m.w.deps,
    plan.units,
    { rules: [], leaving: plan.leaving, left: plan.left },
    stamp,
    'review',
  )
  if (out.error !== null) throw out.error
  for (const u of plan.units) {
    const group = `${stamp}|${u.refs.join(',')}`
    for (const r of u.records) m.holder.set(r.id, group)
  }
  m.lastStamp = stamp
  m.tabTouched.clear()
  return result
}

export async function undo(m: Model): Promise<boolean> {
  if (m.lastStamp === null) return false
  const last = await m.w.staging.lastCommit()
  if (last === null || last.stamp !== m.lastStamp) return false
  await undoImport(m.w.deps, m.lastStamp, stampOf(m))
  m.lastStamp = null
  return true
}

/** The second tab types a note on a row. */
export async function typeNote(m: Model, id: UUID, note: string): Promise<void> {
  await m.w.transactions.update(id, { description__user: note })
  m.typedNotes.set(id, note)
  m.tabTouched.add(id)
}

/** The second tab's bank line adds to a row: a statement-source line recorded on it. */
export async function bankLineOn(m: Model, row: Transaction): Promise<void> {
  const account = row.account_id__from!
  const write: ImportLineWrite = {
    id: tid(),
    source: 'revolut-csv',
    account_id: account,
    line_key: `bank|${row.id}`,
    occurrence: 1,
    line_at_utc: new Date(row.transaction_at.local),
    state: 'joined',
    replaced_by: null,
    transaction_id: row.id,
    text_match: 'bank line',
    kind: 'card_payment',
    raw: {},
    written: null,
    decision: [],
  }
  await m.w.lines.recordIn(m.w.db, [write], stampOf(m))
  m.tabTouched.add(write.id)
}

/**
 * Two devices each imported one of two twin lines onto the same bank row, and a sync left both
 * lines recorded on it: the other row has none (T13 E2). Returns whether it could.
 */
export async function syncTwins(m: Model, built: Built): Promise<boolean> {
  const live = new Set(built.s.moneylover!.recorded.map((r) => r.id as string))
  const staged = new Map(built.s.moneylover!.lines.map((l) => [l.ref, l]))
  const byKey = new Map<string, MlKeyed[]>()
  for (const l of built.ml.lines) {
    if (l.ml.fold !== null || l.key === null || live.has(l.key.id)) continue
    const k = `${l.key.account_id}|${l.key.line_key}`
    byKey.set(k, [...(byKey.get(k) ?? []), { key: l.key, ref: l.key.ref }])
  }
  for (const twins of byKey.values()) {
    if (twins.length < 2) continue
    const [a, b] = twins as [MlKeyed, MlKeyed]
    const line = staged.get(a.ref)!.line
    const rows = built.s.moneylover!.rows.filter(
      (r) =>
        r.account_id__from === a.key.account_id &&
        r.amount__from.value === -line.amount.value &&
        r.transaction_at.local.slice(0, 10) === line.date &&
        !(built.s.moneylover!.statementLines.get(r.id)?.length ?? 0),
    )
    if (rows.length < 2) continue
    const row = rows[0]!
    const writes: ImportLineWrite[] = [a, b].map(({ key, ref }) => ({
      id: key.id,
      source: key.source,
      account_id: key.account_id,
      line_key: key.line_key,
      occurrence: key.occurrence,
      line_at_utc: key.line_at,
      state: 'joined',
      replaced_by: null,
      transaction_id: row.id,
      text_match: key.text_match,
      kind: staged.get(ref)!.line.kind,
      raw: rawOf(staged.get(ref)!.line),
      written: { leg: key.account_id },
      decision: [],
    }))
    await m.w.lines.recordIn(m.w.db, writes, stampOf(m))
    for (const x of writes) m.tabTouched.add(x.id)
    return true
  }
  return false
}
interface MlKeyed {
  key: NonNullable<Built['review']['lines'][number]['key']>
  ref: string
}

/**
 * The legs (`${row}|${leg}`) held by more than one claim group: a claim group is the lines one
 * Import unit recorded together (a split's members, a cover's head), so a split with no parts
 * counts once; a line no unit of this world recorded (a sync's) is its own group. Covers hold
 * each row they cover.
 */
export async function heldLegs(m: Model): Promise<Set<string>> {
  const lines = await m.w.db.exec<Record<string, unknown>>(
    "SELECT * FROM import_lines WHERE source = 'moneylover-csv' AND deleted_at_utc IS NULL AND state IN ('imported', 'joined') AND transaction_id IS NOT NULL",
  )
  const holders = new Map<string, Set<string>>()
  const hold = (key: string, group: string) => {
    const set = holders.get(key) ?? new Set<string>()
    set.add(group)
    holders.set(key, set)
  }
  for (const l of lines) {
    const written =
      l['written'] === null ? {} : (JSON.parse(String(l['written'])) as Record<string, unknown>)
    const leg = (written['leg'] as string | undefined) ?? String(l['account_id'])
    const group = m.holder.get(String(l['id'])) ?? String(l['id'])
    hold(`${String(l['transaction_id'])}|${leg}`, group)
    const covers =
      (written['covers'] as { transaction_id: string; leg?: string }[] | undefined) ?? []
    for (const c of covers) hold(`${c.transaction_id}|${c.leg ?? leg}`, group)
  }
  return new Set([...holders].filter(([, g]) => g.size > 1).map(([k]) => k))
}

/** The name of the MoneyLover account an app account is answered on. */
export const mlAccountOf = (id: string): string | undefined =>
  Object.entries(ML_ACCOUNT_OF).find(([, app]) => app === id)?.[0]

export { without }
