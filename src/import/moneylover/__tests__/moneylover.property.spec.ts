/* eslint-disable vitest/no-conditional-expect -- the invariants are checked in helpers, on the branches a step takes */
import { describe, expect, it } from 'vitest'
import { asUuid } from '@/db/uuid'
import { assertTransactionRules } from '@/db/repositories/transactionRules'
import { distinctCases, seededRandom } from '@/test-utils/seededRandom'
import type { MoneyLoverChoice } from '../../types'
import {
  applyChoice,
  bankLineOn,
  build,
  closeWorld,
  heldLegs,
  mlAccountOf,
  importLines,
  linesNow,
  newModel,
  pickColumns,
  rowsNow,
  stageExport,
  syncTwins,
  typeNote,
  undo,
  without,
  writeAnswers,
  type Built,
  type ImportResult,
  type MlRow,
  type Model,
} from './propertyWorld'
import { UndoBlockedError } from '../../undo'
import { allAsIsRefs, tickedRefs } from '../../review'
import { planMoneyLoverCommit } from '../commitPlan'
import { mlFile, mlLine, eur } from './mlFixtures'

// The MoneyLover import over random worlds (build plan Task 18): an app's rows, a MoneyLover
// export and a random run of 4-10 things Pavel or his second tab does, the invariants checked
// after every step. The world is engine-level (propertyWorld.ts): no store, no bank line staged.
// A failing case is replayed from its seed (`FIXED_SEEDS`).

const CASES = 600
/** Seeds that fail on `main`: each is its own test, below, until its fix merges. None now. */
/** 385, 832: a line or cover takes a leg another Import's line already holds (MLOVER-04.4). */
const FAILING = new Set<number>([])
/** Seeds that found a defect, fixed since: each also runs alone, below, so a regression names it. */
// 61: two twin lines a sync left on one row written as a split; 385, 832: a pick or a cover took a
// leg a missing line still held (T16 fixes, T18)
const FIXED = [61, 172, 385, 832] // 172: an edited row's line took a row a present line still held
const FIXED_SEEDS = process.env['MT_PROPERTY_SEEDS']
  ? process.env['MT_PROPERTY_SEEDS'].split(',').map(Number)
  : Array.from({ length: CASES }, (_, i) => i + 1).filter((seed) => !FAILING.has(seed))

type Kind =
  | 'answer'
  | 'confirm'
  | 'offer'
  | 'pick'
  | 'ignore'
  | 'importSelected'
  | 'importAll'
  | 'undo'
  | 'restageSame'
  | 'restageEdited'
  | 'tabNote'
  | 'tabBank'
  | 'syncTwins'
  | 'changed'
  | 'keepMine'
  | 'order'
  | 'ignoreChange'
  | 'rechange'
  | 'merge'
const KINDS: readonly Kind[] = [
  'answer',
  'confirm',
  'confirm',
  'offer',
  'offer',
  'pick',
  'ignore',
  'importSelected',
  'importSelected',
  'importSelected',
  'importAll',
  'importAll',
  'undo',
  'restageSame',
  'restageEdited',
  'restageEdited',
  'rechange',
  'rechange',
  'rechange',
  'rechange',
  'merge',
  'merge',
  'changed',
  'keepMine',
  'order',
  'ignoreChange',
  'tabNote',
  'tabBank',
  'syncTwins',
]

const TYPED_LATER = ['Typed later', 'Mine again']

interface Stats {
  imports: number
  undos: number
  probes: number
  splits: number
  covers: number
  twins: number
  writes: number
  creates: number
  notes: number
  probeRefs: number
}

/** One step: the action as `kind:target`, and the invariants after it. */
async function step(m: Model, stats: Stats): Promise<string> {
  const { random, w } = m
  const built = await build(m)
  checkReview(m, built)
  for (const l of built.ml.lines)
    if (l.reason === 'ml_update') REACHED.get('review has ml_update')!.add(m.seed)
  if (built.ml.lines.some((l) => l.ml.missing_line !== null))
    REACHED.get('review has missing')!.add(m.seed)
  const last = m.actions[m.actions.length - 1] ?? ''
  const offers = built.ml.lines.flatMap((l) => l.ml.offers)
  const splitsToConfirm = built.ml.lines.some(
    (l) => l.reason === 'ml_group' && l.refs.length >= 2 && l.choices.some((d) => d.kind === 'add'),
  )
  const open = [
    splitsToConfirm && 'confirm',
    offers.some((o) => o.set.update === true && o.set.update_fields === undefined) && 'changed',
    offers.some((o) => o.set.order !== undefined) && 'order',
    offers.some((o) => o.set.split === 'mine') && 'keepMine',
    built.ml.lines.some((l) => l.reason === 'ml_update') && 'ignoreChange',
  ].filter((k): k is Kind => k !== false)
  const kind: Kind =
    open.length > 0 && random.next() < 0.7
      ? random.pick(open)
      : last.startsWith('import') && !last.endsWith(':0') && random.next() < 0.4
        ? 'restageEdited'
        : m.lastStamp !== null && random.next() < 0.2
          ? 'undo'
          : random.pick(KINDS)
  const lines = built.ml.lines
  const staged = new Set(built.s.moneylover!.lines.map((l) => l.ref))
  switch (kind) {
    case 'answer': {
      const account = random.pick(m.accounts)
      const mode = random.pick(['augment', 'add', 'ignore'] as const)
      const app = {
        Wallet: 'accCashEur01',
        'Card A': 'accRevolutEU',
        'Card B': 'accRainyDay1',
        'Card C': 'accHoliday01',
      }[account]!
      m.answers.set(
        account,
        mode === 'ignore' ? { ignore: true } : { account_id: app as never, mode },
      )
      await writeAnswers(m)
      return `answer:${account}=${mode}`
    }
    case 'confirm': {
      // A split: every member decided onto the row ("These rows are one charge"); a covers group: its offer.
      const splitLines = lines.filter(
        (l) =>
          l.reason === 'ml_group' && l.refs.length >= 2 && l.choices.some((d) => d.kind === 'add'),
      )
      const coverOffers = lines.flatMap((l) =>
        l.ml.offers.filter((o) => o.set.covers !== undefined),
      )
      const useSplit = splitLines.length > 0 && (coverOffers.length === 0 || random.next() < 0.5)
      if (useSplit) {
        const l = random.pick(splitLines)
        const decision = l.choices.find((d) => d.kind === 'add')!
        await applyChoice(m, l.refs, (c) => ({ ...c, decision }))
        stats.splits += 1
        return `confirm:${l.ml.account}:split`
      }
      if (coverOffers.length > 0) {
        const o = random.pick(coverOffers)
        await applyChoice(m, o.refs, (c) => ({ ...c, ml: { ...c?.ml, ...o.set } }))
        stats.covers += 1
        return `confirm:cover`
      }
      return 'confirm:none'
    }
    case 'offer': {
      const all = lines.flatMap((l) => l.ml.offers.map((o) => ({ l, o })))
      const pool = all.filter(({ o }) => o.set.covers === undefined)
      if (pool.length === 0) return `${kind}:none`
      const { l, o } = random.pick(pool)
      const set: MoneyLoverChoice = o.set
      await applyChoice(m, o.refs, (c) => ({ ...c, ml: { ...c?.ml, ...set } }))
      return `offer:${l.ml.account}:${Object.keys(set).join('+')}`
    }
    case 'changed':
    case 'keepMine':
    case 'order': {
      // "Changed in MoneyLover", "Keep mine" (his split), R12's choice: the offer of that kind.
      const want = (o: { set: MoneyLoverChoice }) =>
        kind === 'changed'
          ? o.set.update === true && o.set.update_fields === undefined
          : kind === 'keepMine'
            ? o.set.split === 'mine'
            : o.set.order !== undefined
      const pool = lines.flatMap((l) => l.ml.offers.filter(want).map((o) => ({ l, o })))
      if (pool.length === 0) return `${kind}:none`
      const { l, o } = random.pick(pool)
      const set: MoneyLoverChoice = o.set
      await applyChoice(m, o.refs, (c) => ({ ...c, ml: { ...c?.ml, ...set } }))
      const two = kind === 'changed' && (l.ml.compare.length >= 2 || o.refs.length >= 2)
      return `${kind}${two ? '2' : ''}:${l.ml.account}`
    }
    case 'ignoreChange': {
      const pool = lines.filter((l) => staged.has(l.ref) && l.reason === 'ml_update')
      if (pool.length === 0) return 'ignoreChange:none'
      const l = random.pick(pool)
      await applyChoice(m, l.refs, (c) => ({ ...c, decision: { kind: 'ignore' } }))
      return `ignoreChange:${l.ml.account}`
    }
    case 'pick': {
      const pool = lines.filter(
        (l) => staged.has(l.ref) && l.choices.some((d) => d.kind === 'pick'),
      )
      if (pool.length === 0) return 'pick:none'
      const l = random.pick(pool)
      const decision = random.pick(l.choices.filter((d) => d.kind === 'pick'))
      await applyChoice(m, [l.ref], (c) => ({ ...c, decision }))
      return `pick:${l.ml.account}`
    }
    case 'ignore': {
      const pool = lines.filter((l) => staged.has(l.ref) && l.ml.fold === null)
      if (pool.length === 0) return 'ignore:none'
      const l = random.pick(pool)
      await applyChoice(m, [l.ref], (c) => ({ ...c, decision: { kind: 'ignore' } }))
      return `ignore:${l.ml.account}`
    }
    case 'rechange': {
      // Import all as is, then MoneyLover changes what was imported (amount, date or a deleted row).
      const going = new Set(allAsIsRefs(built.review))
      const taken = lines.filter((l) => l.refs.some((r) => going.has(r)))
      const res = await importLines(
        m,
        built,
        taken.flatMap((l) => l.refs),
      )
      await afterImport(m, built, res, stats)
      for (const f of await w.staging.files()) await w.staging.removeFile(f.id)
      await editExport(m, true)
      await stageExport(m, m.export, true)
      return `rechange:${taken.length}`
    }
    case 'merge': {
      // Two rows of one account and day merged into one in MoneyLover between exports (a split
      // recorded apart, then together): its lines are missing, one line now stands for them (Q1).
      const going = new Set(allAsIsRefs(built.review))
      const taken = lines.filter((l) => l.refs.some((r) => going.has(r)))
      if (taken.length > 0) {
        const res = await importLines(
          m,
          built,
          taken.flatMap((l) => l.refs),
        )
        await afterImport(m, built, res, stats)
      }
      if (!(await mergeRows(m))) return 'merge:none'
      for (const f of await w.staging.files()) await w.staging.removeFile(f.id)
      await stageExport(m, m.export, true)
      return 'merge'
    }
    case 'importSelected':
    case 'importAll': {
      // The store's own picks: the ticked rows, or every row "Import all as is" takes.
      const going = new Set(
        kind === 'importSelected' ? tickedRefs(built.review) : allAsIsRefs(built.review),
      )
      const pool = lines.filter((l) => l.refs.some((r) => going.has(r)))
      const taken = kind === 'importSelected' ? pool.filter(() => random.next() < 0.6) : pool
      const res = await importLines(
        m,
        built,
        taken.flatMap((l) => l.refs),
      )
      await afterImport(m, built, res, stats)
      return `${kind}:${taken.length}${res.refused ? ':refused' : ''}`
    }
    case 'undo': {
      const snap = m.lastSnapshot
      const filesThen = new Set((await w.staging.files()).map((f) => f.id as string))
      let done: boolean
      try {
        done = await undo(m)
      } catch (e) {
        // Blocked only by a write of the second tab since the Import.
        if (!(e instanceof UndoBlockedError) || m.tabTouched.size === 0) throw e
        return 'undo:blocked'
      }
      m.filesThen = filesThen
      if (!done) return 'undo:nothing'
      stats.undos += 1
      if (snap !== null) await checkUndone(m, snap)
      return 'undo'
    }
    case 'restageSame':
    case 'restageEdited': {
      if (random.next() < (kind === 'restageEdited' ? 0.8 : 0.5)) {
        for (const f of await w.staging.files()) await w.staging.removeFile(f.id)
      }
      if (kind === 'restageEdited') await editExport(m)
      await stageExport(m, m.export, true)
      return `${kind}`
    }
    case 'tabNote': {
      const rows = (await rowsNow(m)).filter((r) => r['deleted_at_utc'] === null)
      if (rows.length === 0) return 'tabNote:none'
      const row = random.pick(rows)
      await typeNote(m, asUuid(String(row['id'])), random.pick(TYPED_LATER))
      return 'tabNote'
    }
    case 'tabBank': {
      const rows = built.s.moneylover!.rows.filter((r) => r.account_id__from !== null)
      if (rows.length === 0) return 'tabBank:none'
      await bankLineOn(m, random.pick(rows))
      return 'tabBank'
    }
    case 'syncTwins': {
      const done = await syncTwins(m, built)
      if (done) stats.twins += 1
      return done ? 'syncTwins' : 'syncTwins:none'
    }
  }
}

/**
 * Two rows of one MoneyLover account, day and sign merged into one (their amounts added, the first
 * one's note and category): rows two lines recorded on one row of the app first (a split), else
 * any two such rows. False when the export has none.
 */
async function mergeRows(m: Model): Promise<boolean> {
  const { random } = m
  const recorded = await m.w.db.exec<{ raw: string; transaction_id: string }>(
    "SELECT raw, transaction_id FROM import_lines WHERE source = 'moneylover-csv' AND deleted_at_utc IS NULL AND state IN ('imported', 'joined') AND transaction_id IS NOT NULL",
  )
  const at = (raw: Record<string, string>) =>
    m.export.findIndex(
      (r) =>
        r.account === raw['Account'] &&
        r.date === raw['Date'] &&
        r.cents === Math.round(Number(raw['Amount']) * 100) &&
        r.note === raw['Note'],
    )
  const byRow = new Map<string, number[]>()
  for (const l of recorded) {
    const i = at(JSON.parse(l.raw) as Record<string, string>)
    if (i >= 0) byRow.set(l.transaction_id, [...(byRow.get(l.transaction_id) ?? []), i])
  }
  const fits = (i: number, j: number) => {
    const [a, b] = [m.export[i]!, m.export[j]!]
    return (
      i !== j &&
      a.transfer === null &&
      b.transfer === null &&
      a.account === b.account &&
      a.date === b.date &&
      Math.sign(a.cents) === Math.sign(b.cents)
    )
  }
  const splits = [...byRow.values()].filter((ix) => ix.length >= 2 && fits(ix[0]!, ix[1]!))
  let pair: [number, number] | undefined
  if (splits.length > 0) {
    const ix = random.pick(splits)
    pair = [ix[0]!, ix[1]!]
  } else {
    const all: [number, number][] = []
    m.export.forEach((_, i) => m.export.forEach((__, j) => i < j && fits(i, j) && all.push([i, j])))
    if (all.length > 0) pair = random.pick(all)
  }
  if (pair === undefined) return false
  const [a, b] = [m.export[pair[0]]!, m.export[pair[1]]!]
  m.version += 1
  m.export = [
    ...m.export.filter((_, k) => k !== pair![0] && k !== pair![1]),
    { ...a, id: m.nextRowId++, cents: a.cents + b.cents },
  ]
  return true
}

/**
 * A note, category, amount or date changed in the export (a transfer's two sides together), a row
 * deleted, one added, or one added that matches a row of the app (a leg a cover or split holds).
 */
async function editExport(m: Model, onImported = false): Promise<void> {
  const { random } = m
  m.version += 1
  if (m.export.length === 0) return
  // Most edits are of a line an Import recorded already: "Changed in MoneyLover", R12's twins.
  // A row an Add made offers "Changed in MoneyLover"; one an Augment held is matched afresh.
  const lastRecorded = async (states: string) =>
    m.w.db.exec<{ raw: string }>(
      `SELECT raw FROM import_lines WHERE source = 'moneylover-csv' AND deleted_at_utc IS NULL AND state IN (${states})`,
    )
  const made = await lastRecorded("'imported'")
  const recordedLines = made.length > 0 ? made : await lastRecorded("'imported', 'joined'")
  const recorded = recordedLines.flatMap((l) => {
    const raw = JSON.parse(l.raw) as Record<string, string>
    const at = m.export.findIndex(
      (r) =>
        r.account === raw['Account'] &&
        r.date === raw['Date'] &&
        r.cents === Math.round(Number(raw['Amount']) * 100) &&
        r.note === raw['Note'],
    )
    return at < 0 ? [] : [at]
  })
  // A row a cover holds: a new line that fits it must not take it a second time (match.ts `heldLegs`).
  const covered = (
    await m.w.db.exec<{ written: string }>(
      "SELECT written FROM import_lines WHERE source = 'moneylover-csv' AND deleted_at_utc IS NULL AND written LIKE '%covers%'",
    )
  ).flatMap(
    (l) => (JSON.parse(l.written) as { covers?: { transaction_id: string }[] }).covers ?? [],
  )
  if (covered.length > 0 && random.next() < 0.7) {
    const id = random.pick(covered).transaction_id
    const [r] = (await rowsNow(m)).filter((x) => x['id'] === id)
    const account = r === undefined ? undefined : mlAccountOf(String(r['account_id__from']))
    if (r !== undefined && account !== undefined && m.accounts.includes(account)) {
      m.export = [
        ...m.export,
        {
          id: m.nextRowId++,
          account,
          date: String(r['transaction_at_local']).slice(0, 10),
          cents: -Number(r['amount_value__from']),
          note: random.pick(['Bread', 'Taxi']),
          category: 'Meals',
          transfer: null,
        },
      ]
      return
    }
  }
  // R12: one of two twin lines leaves the export, so the line that stays could be either row's.
  const twin = m.export.findIndex(
    (r, k) =>
      r.transfer === null &&
      m.export.some(
        (x, j) => j !== k && x.account === r.account && x.date === r.date && x.cents === r.cents,
      ),
  )
  if (twin >= 0 && random.next() < (onImported ? 0.8 : 0.4)) {
    m.export = m.export.filter((_, k) => k !== twin)
    return
  }
  const imported = recorded.length > 0 && (onImported || random.next() < 0.7)
  const i = imported ? random.pick(recorded) : random.int(0, m.export.length - 1)
  const row = m.export[i]!
  const what = imported
    ? random.pick(['amount', 'date', 'delete'] as const)
    : random.pick([
        'note',
        'category',
        'amount',
        'amount',
        'date',
        'date',
        'delete',
        'add',
        'addMatching',
      ] as const)
  const next = [...m.export]
  const partner = (r: MlRow) =>
    r.transfer === null
      ? -1
      : next.findIndex(
          (x) =>
            x !== r &&
            x.transfer !== null &&
            x.transfer !== r.transfer &&
            x.date === r.date &&
            x.cents === -r.cents,
        )
  const shift = (r: MlRow): MlRow => ({ ...r, cents: r.cents + (r.cents < 0 ? -10 : 10) })
  const move = (r: MlRow): MlRow => ({
    ...r,
    date: DAYS_OF_EXPORT[(DAYS_OF_EXPORT.indexOf(r.date) + 1) % DAYS_OF_EXPORT.length]!,
  })
  if (what === 'note') {
    next[i] = { ...row, note: row.transfer === null ? `${row.note} too` : row.note }
  } else if (what === 'category') {
    if (row.transfer === null)
      next[i] = { ...row, category: random.pick(['Meals', 'Shopping', 'Health']) }
  } else if (what === 'amount' || what === 'date') {
    const change = what === 'amount' ? shift : move
    const j = partner(row)
    next[i] = change(row)
    if (j >= 0) next[j] = change(next[j]!)
  } else if (what === 'delete') {
    if (row.transfer === null || imported) next.splice(i, 1)
  } else if (what === 'addMatching') {
    const live = (await rowsNow(m)).filter(
      (r) => r['deleted_at_utc'] === null && r['account_id__to'] === null,
    )
    if (live.length > 0) {
      const r = random.pick(live)
      const account = mlAccountOf(String(r['account_id__from']))
      if (account !== undefined && m.accounts.includes(account)) {
        next.push({
          id: m.nextRowId++,
          account,
          date: String(r['transaction_at_local']).slice(0, 10),
          cents: Number(r['amount_value__from']) * -1,
          note: random.pick(['Bread', 'Taxi']),
          category: 'Meals',
          transfer: null,
        })
      }
    }
  } else {
    next.push({
      id: m.nextRowId++,
      account: random.pick(m.accounts),
      date: row.date,
      cents: -random.pick([300, 500, 800]),
      note: random.pick(['Bread', 'Taxi']),
      category: 'Meals',
      transfer: null,
    })
  }
  m.export = next
}
const DAYS_OF_EXPORT = ['2026-11-10', '2026-11-11', '2026-11-12']

// ---------- the invariants ----------

/** MLOVER-04.4: no ticked line would create a row twice. */
function checkReview(m: Model, built: Built): void {
  const rows = new Set(built.s.moneylover!.rows.map((r) => r.id as string))
  const seen = new Set<string>()
  for (const l of built.ml.lines) {
    if (!l.ticked || l.ml.outcome?.kind !== 'create') continue
    const id = l.ml.outcome.id as string
    expect(
      rows.has(id),
      `a ticked Add on a row that is already there (${m.actions.join(',')})`,
    ).toBe(false)
    expect(seen.has(id), `two ticked lines create one row (${m.actions.join(',')})`).toBe(false)
    seen.add(id)
  }
}

async function afterImport(m: Model, built: Built, res: ImportResult, stats: Stats): Promise<void> {
  if (res.plan === null) return
  stats.imports += 1
  for (const u of res.plan.units) {
    stats.writes += u.writes.length
    stats.creates += u.writes.filter((x) => x.op === 'create').length
    stats.notes += u.writes.filter(
      (x) => x.op === 'update' && x.patch.description__user !== undefined,
    ).length
  }
  m.lastSnapshot = res
  const after = await rowsNow(m)
  const beforeRows = new Map(res.before.rows.map((r) => [String(r['id']), r]))

  // MLOVER-04.4: an Import adds no leg held by two claim groups.
  const held = await heldLegs(m)
  for (const leg of held) {
    expect(
      res.heldBefore.has(leg),
      `leg ${leg} held by two claim groups after an Import (${m.actions.join(',')})`,
    ).toBe(true)
  }

  // MLOVER-06.1, MLOVER-06.2: what Pavel typed, and what no line writes.
  for (const r of after) {
    const id = String(r['id'])
    const was = beforeRows.get(id)
    if (res.noteMayChange.has(id)) m.typedNotes.delete(id)
    const typed = m.typedNotes.get(id)
    if (typed !== undefined && r['deleted_at_utc'] === null) {
      const note = String(r['description__user'] ?? '')
      expect(
        note === typed || note.startsWith(typed),
        `the note Pavel typed on ${id} was overwritten: "${typed}" -> "${note}" (${m.actions.join(',')})`,
      ).toBe(true)
    }
    const fixed = m.seeded.get(id)
    if (fixed !== undefined && r['deleted_at_utc'] === null) {
      expect(pickColumns(r), `a fixed field of ${id} changed (${m.actions.join(',')})`).toEqual(
        fixed,
      )
    }
    if (
      fixed !== undefined &&
      was !== undefined &&
      r['deleted_at_utc'] === null &&
      !res.categoriesMayChange.has(id)
    ) {
      expect(
        r['categories'],
        `the categories of ${id} changed with no choice (${m.actions.join(',')})`,
      ).toEqual(was['categories'])
    }
    // MLOVER-05.2: every split's parts add up to both totals.
    if (r['deleted_at_utc'] === null) {
      const row = await m.w.transactions.findById(asUuid(id))
      await assertTransactionRules(m.w.db, row!, null)
    }
  }

  // Versions of the lines this Import recorded.
  for (const [ref, ids] of Object.entries(res.plan.left)) {
    const file = ref.slice(0, ref.lastIndexOf(':'))
    const version = m.fileVersion.get(file)
    if (version === undefined) continue
    for (const id of ids) m.lineVersion.set(id, version)
  }
  await probe(m, built, res, stats)
}

/** MLOVER-03.3: the same export staged again, renumbered and shuffled, plans no write for a line seen. */
async function probe(m: Model, built: Built, res: ImportResult, stats: Stats): Promise<void> {
  const live = (await linesNow(m))
    .filter((l) => l['source'] === 'moneylover-csv' && l['deleted_at_utc'] === null)
    .map((l) => String(l['id']))
  const current = new Set(live.filter((id) => m.lineVersion.get(id) === m.version))
  if (current.size === 0) return
  const rows = m.random.shuffle(m.export)
  const file = mlFile({
    id: asUuid('0194a000-0000-7000-8000-0000000fffff'),
    name: 'again.csv',
    content_hash: 'hash-again',
    answers: Object.fromEntries(
      [...m.answers].map(([a, answer]) => [`moneylover-csv|${a}|EUR|`, answer]),
    ),
  })
  const lines = rows.map((r, i) => ({
    ref: `${file.id}:${i + 1}`,
    file_id: file.id,
    choice: null,
    line: mlLine({
      position: i + 1,
      text: r.note,
      amount: eur(r.cents),
      date: r.date,
      product: r.account,
      ml: {
        category: r.category,
        transfer: r.transfer,
        transfer_category: r.category === 'Own moves',
        adjustment: false,
      },
    }),
  }))
  const again = await build(m, { files: [file], lines })
  const refs = again.ml.lines
    .filter((l) => l.ml.fold === null && l.key !== null && current.has(l.key.id))
    .flatMap((l) => l.refs)
  if (refs.length === 0) return
  stats.probes += 1
  stats.probeRefs += refs.length
  const plan = planMoneyLoverCommit(
    again.review,
    refs,
    'import',
    again.s,
    res.stamp,
    'review',
    new Set(),
  )
  const writes = plan.units.flatMap((u) => u.writes.map((w) => `${w.op}:${w.id}`))
  expect(writes, `a re-import of the same export writes (${m.actions.join(',')})`).toEqual([])
}

/** MLOVER-10.1: Undo puts every row and line back as it was before the Import, stamps aside. */
async function checkUndone(m: Model, res: ImportResult): Promise<void> {
  const rows = await rowsNow(m)
  // Stamps aside: a delete's own stamp, and the decision records an Undo marks undone.
  const strip = (r: Record<string, unknown>) => {
    const out = without(r, 'created_at_utc', 'updated_at_utc')
    out['deleted_at_utc'] = r['deleted_at_utc'] !== null
    if (typeof r['decision'] === 'string') {
      const log = JSON.parse(r['decision']) as { records?: { undone_at?: string }[] }
      out['decision'] = (log.records ?? []).filter((x) => x.undone_at === undefined)
    }
    return out
  }
  const now = new Map(rows.map((r) => [String(r['id']), r]))
  for (const was of res.before.rows) {
    if (m.tabTouched.has(String(was['id']))) continue
    if (was['deleted_at_utc'] !== null) {
      // A tombstone's content is never read: it only has to stay a tombstone.
      expect(
        now.get(String(was['id']))!['deleted_at_utc'],
        `a deleted row came back (${m.actions.join(',')})`,
      ).not.toBeNull()
      continue
    }
    expect(
      strip(now.get(String(was['id']))!),
      `row ${String(was['id'])} not put back (${m.actions.join(',')})`,
    ).toEqual(strip(was))
  }
  for (const r of rows) {
    if (!res.before.rows.some((b) => b['id'] === r['id'])) {
      expect(
        r['deleted_at_utc'],
        `a row the Import made is still live (${m.actions.join(',')})`,
      ).not.toBeNull()
    }
  }
  const lines = new Map((await linesNow(m)).map((l) => [String(l['id']), l]))
  for (const was of res.before.lines) {
    if (m.tabTouched.has(String(was['id']))) continue
    if (was['deleted_at_utc'] !== null) {
      expect(
        lines.get(String(was['id']))!['deleted_at_utc'],
        `a forgotten line came back (${m.actions.join(',')})`,
      ).not.toBeNull()
      continue
    }
    expect(
      strip(lines.get(String(was['id']))!),
      `line ${String(was['id'])} not put back (${m.actions.join(',')})`,
    ).toEqual(strip(was))
  }
  for (const l of lines.values()) {
    if (
      l['source'] === 'moneylover-csv' &&
      !m.tabTouched.has(String(l['id'])) &&
      !res.before.lines.some((b) => b['id'] === l['id'])
    ) {
      expect(
        l['deleted_at_utc'],
        `a line the Import recorded is still live (${m.actions.join(',')})`,
      ).not.toBeNull()
    }
  }
  const staged = (await m.w.staging.lines()).map((l) => l.ref).sort()
  // A file staged since stays; every line the Import took is back, in a file that is still there.
  expect(staged, `the staged lines are not back (${m.actions.join(',')})`).toEqual(
    expect.arrayContaining(
      res.before.staged.filter((r) => m.filesThen.has(r.slice(0, r.lastIndexOf(':')))),
    ),
  )
  // Pavel's typed notes stand again, whatever the Import did.
  for (const [id, typed] of m.typedNotes) {
    const row = now.get(id)
    if (row !== undefined && row['deleted_at_utc'] === null && !m.tabTouched.has(id)) {
      // An earlier Import's "Keep both" stands: his text still comes first.
      expect(String(row['description__user'] ?? '').startsWith(typed)).toBe(true)
    }
  }
}

/** Distinct worlds and action sequences, seed left out; the seeds that took each rarer action. */
const WORLDS = new Set<string>()
const SEQUENCES = new Set<string>()
const REACHED = new Map<string, Set<number>>(
  [
    'changed',
    'changed2',
    'merge',
    'keepMine',
    'order',
    'ignoreChange',
    'confirm',
    'note offer',
    'review has ml_update',
    'review has missing',
  ].map((k) => [k, new Set<number>()]),
)

async function runCase(seed: number, stats: Stats): Promise<string> {
  const random = seededRandom(seed)
  const m = await newModel(seed, random)
  WORLDS.add(JSON.stringify([m.export, m.accounts, [...m.answers], [...m.categoryAnswers]]))
  try {
    const n = random.int(4, 10)
    for (let i = 0; i < n; i++) {
      try {
        m.actions.push(await step(m, stats))
      } catch (e) {
        throw new Error(`seed ${seed}, actions ${m.actions.join(',')}: ${(e as Error).message}`)
      }
    }
  } finally {
    await closeWorld(m.w)
  }
  SEQUENCES.add(m.actions.join(','))
  for (const a of m.actions) {
    const kind = a.split(':')[0]!
    if (REACHED.has(kind) && !a.includes(':none')) REACHED.get(kind)!.add(seed)
    if (a.startsWith('offer:') && a.endsWith(':note')) REACHED.get('note offer')!.add(seed)
  }
  return `${seed}|${m.actions.map((a) => a.split(':').slice(0, 2).join(':')).join(',')}`
}

describe('the MoneyLover import over random worlds', () => {
  it('MLOVER-03.3 MLOVER-04.4 MLOVER-05.2 MLOVER-06.1 MLOVER-10.1 holds its invariants over seeded worlds', async () => {
    const cases = distinctCases()
    const stats: Stats = {
      imports: 0,
      undos: 0,
      probes: 0,
      splits: 0,
      covers: 0,
      twins: 0,
      writes: 0,
      creates: 0,
      notes: 0,
      probeRefs: 0,
    }
    const t0 = performance.now()
    const failed: string[] = []
    for (const seed of FIXED_SEEDS) {
      try {
        cases.add(await runCase(seed, stats))
      } catch (e) {
        if (!process.env['MT_COLLECT']) throw e
        failed.push(`${seed}: ${(e as Error).message.slice(0, 260)}`)
      }
    }
    if (failed.length > 0) console.log(failed.join('\n'))
    console.log(
      `moneylover property: ${cases.count} distinct cases of ${cases.total} in ${Math.round(performance.now() - t0)} ms; ${JSON.stringify(stats)}`,
    )
    console.log(
      `distinct without the seed: ${WORLDS.size} worlds, ${SEQUENCES.size} action sequences; seeds reaching: ${[...REACHED].map(([k, v]) => `${k} ${v.size}`).join(', ')}`,
    )
    expect(WORLDS.size).toBe(FIXED_SEEDS.length)
    if (!process.env['MT_COLLECT']) expect(cases.count).toBe(FIXED_SEEDS.length)
    expect(stats.imports).toBeGreaterThan(CASES)
    expect(stats.undos).toBeGreaterThan(0)
    expect(stats.probes).toBeGreaterThan(0)
  }, 120_000)

  // The seeds that found a defect, each replayed alone (they run in the loop above too).
  it.each([...FAILING, ...FIXED])(
    'MLOVER-04.4 MLOVER-06.1 seed %i: a replayed seed that found a defect holds every invariant',
    async (seed) => {
      const stats: Stats = {
        imports: 0,
        undos: 0,
        probes: 0,
        splits: 0,
        covers: 0,
        twins: 0,
        writes: 0,
        creates: 0,
        notes: 0,
        probeRefs: 0,
      }
      expect(await runCase(seed, stats)).toContain(`${seed}|`)
    },
    60_000,
  )
})
