import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { held } from '@/components/budgets/__tests__/dbInitMock'
import {
  setupImportHarness,
  teardownImportHarness,
  type ImportHarness,
  type ImportHarnessMonth,
} from '@/components/import/__tests__/harness'
import type { Transaction } from '@/db/types'
import type { UUID } from '@/db/uuid'
import type { Decision, LineChoice, ReviewLine } from '@/import/types'
import { useAccountsStore } from '../accounts'
import { useImportStore } from '../importReview'
import { useTagsStore } from '../tags'
import { useTransactionsStore } from '../transactions'

vi.mock('@/db/init', async () => (await import('@/components/budgets/__tests__/dbInitMock')).dbInit)

// Two tabs over the same two databases (the final review's I1): tab A is the harness's store, tab
// B a second Pinia loaded over the same app and staging databases, as a second browser tab or the
// installed app beside a tab would be. Neither hears of the other's writes. Every line made up:
// the harness's month, and a row Pavel typed −12.50 three days after its Lidl line of −12.34.

type Store = ReturnType<typeof useImportStore>

let h: ImportHarness
/** Tab B's stores, disposed before the harness closes the databases. */
let other: { dispose(): void } | null = null

beforeEach(async () => {
  h = await setupImportHarness()
})
afterEach(async () => {
  other?.dispose()
  other = null
  setActivePinia(h.pinia)
  await teardownImportHarness(h)
})

/** A second tab: a fresh Pinia and import store over the same databases, loaded. */
async function secondTab(): Promise<Store> {
  const pinia = createPinia()
  setActivePinia(pinia)
  const tab = useImportStore()
  await tab.load()
  other = {
    dispose: () => {
      for (const s of [
        tab,
        useTransactionsStore(pinia),
        useAccountsStore(pinia),
        useTagsStore(pinia),
      ])
        s.$dispose()
    },
  }
  setActivePinia(h.pinia)
  return tab
}

const NO_ALSO = { applyToOthers: false, always: false }
const pick = (id: UUID): Decision => ({ kind: 'pick', transaction_id: id })

/** The review line of `tab` that holds `ref`. */
function lineIn(tab: Store, ref: string): ReviewLine {
  const line = tab.review?.lines.find((l) => l.ref === ref || l.refs.includes(ref))
  if (!line) throw new Error(`no review line holds ${ref}`)
  return line
}

/** The choice staging holds for `ref`, read from the staging database itself; undefined when not staged. */
async function stagedChoice(ref: string): Promise<LineChoice | null | undefined> {
  return (await held.staging!.lines()).find((l) => l.ref === ref)?.choice
}

/** The live transactions of `cents` (an amount on either side). */
async function rowsOf(cents: number): Promise<Transaction[]> {
  return (await held.transactions!.list()).filter((t) => t.amount__from.value === cents)
}

/** The import lines recorded for the month's Lidl line of 3 Nov (−12.34): state and transaction. */
async function lidlRecords(): Promise<{ state: string; transaction_id: string | null }[]> {
  return h.db.exec<{ state: string; transaction_id: string | null }>(
    `SELECT state, transaction_id FROM import_lines
     WHERE deleted_at_utc IS NULL
       AND json_extract(raw, '$.Description') = 'Lidl' AND json_extract(raw, '$.Amount') = '-12.34'`,
  )
}

/**
 * The month staged in tab A, and Pavel's row −12.50 of 6 Nov that the Lidl line of 3 Nov (−12.34,
 * New: no row of his is it) does not match on its own. Tab A reads the row; tab B is opened after.
 */
async function monthAndRow(): Promise<{ m: ImportHarnessMonth; mine: Transaction; b: Store }> {
  const m = await h.month()
  const mine = await h.typed(-1250, '2026-11-06 12:00:00', h.ids.groceries)
  await h.store.load()
  expect(h.lineOf(m.refs.lidl).proposal?.action).toBe('create')
  const b = await secondTab()
  expect(lineIn(b, m.refs.lidl).proposal?.action).toBe('create')
  return { m, mine, b }
}

describe('Ignore selected plans over the review as it is now (I1, P1)', () => {
  it('over a line the other tab imported, changes nothing and gives no stamp', async () => {
    const { m, b } = await monthAndRow()
    // Tab B selects only the Lidl line.
    await b.setTicked(
      b.review!.lines.map((l) => l.ref),
      false,
    )
    await b.setTicked([m.refs.lidl], true)
    // Tab A imports it with Save now: transaction T, the line recorded imported → T.
    h.tick()
    const stampA = await h.store.saveNow(m.refs.lidl, null, NO_ALSO)
    expect(stampA).not.toBeNull()
    const [t] = await rowsOf(1234)
    expect(t).toBeDefined()
    expect(await lidlRecords()).toEqual([{ state: 'imported', transaction_id: t!.id }])

    // Tab B, with the line still ticked in its copy, presses Ignore selected.
    h.tick()
    expect(await b.ignoreSelected()).toBeNull()

    // Nothing changed: T is live and still the line's, still claimed, and A's Import is the one Undo takes.
    expect(await lidlRecords()).toEqual([{ state: 'imported', transaction_id: t!.id }])
    expect((await rowsOf(1234)).map((x) => x.id)).toEqual([t!.id])
    const claimed = await held.importLines!.claimedTransactionIds([h.ids.revolut])
    expect(claimed.get(h.ids.revolut)?.has(t!.id)).toBe(true)
    expect((await held.staging!.lastCommitSummary())?.stamp).toBe(stampA)
  })

  it('over a line whose pick the other tab staged since, holds it back and records nothing', async () => {
    const { m, mine, b } = await monthAndRow()
    await h.store.decide(m.refs.lidl, pick(mine.id))
    // Tab B selects only the Lidl line, which its copy shows as a new transaction.
    await b.setTicked(
      b.review!.lines.map((l) => l.ref),
      false,
    )
    await b.setTicked([m.refs.lidl], true)

    h.tick()
    expect(await b.ignoreSelected()).toBeNull()
    // It now adds to Pavel's row: changed since B looked, not ignored.
    expect(b.changedSince).toContain(m.refs.lidl)
    expect(await lidlRecords()).toEqual([])
    expect((await stagedChoice(m.refs.lidl))?.decision).toEqual(pick(mine.id))
  })
})

describe('Save now plans over the review as it is now (I1, P2, P3, P3b, P3c)', () => {
  it('P2: an untouched Save now of a line the other tab created is refused in plain words', async () => {
    const { m, b } = await monthAndRow()
    h.tick()
    await h.store.saveNow(m.refs.lidl, null, NO_ALSO)
    const [t] = await rowsOf(1234)

    h.tick()
    const saved = b.saveNow(m.refs.lidl, null, NO_ALSO)
    await expect(saved).rejects.toThrow(/^This line is no longer in the review\.$/)
    // No raw words and no id anywhere.
    expect(b.error).toBeNull()
    expect((await rowsOf(1234)).map((x) => x.id)).toEqual([t!.id])
  })

  it('P3: the other tab imported its pick; an untouched Save now is refused, no duplicate, the link kept', async () => {
    const { m, mine, b } = await monthAndRow()
    // Tab A picks Pavel's row for the line and imports.
    await h.store.decide(m.refs.lidl, pick(mine.id))
    h.tick()
    await h.store.importSelected()
    const row = await held.transactions!.findById(mine.id)
    expect(row?.amount__from.value).toBe(1234)
    expect(await lidlRecords()).toEqual([{ state: 'joined', transaction_id: mine.id }])

    // Tab B, not reloaded, opens the line and presses Save now without changing anything.
    h.tick()
    await expect(b.saveNow(m.refs.lidl, null, NO_ALSO)).rejects.toThrow(
      /^This line is no longer in the review\.$/,
    )
    // One transaction of −12.34: Pavel's row, still the line's.
    expect((await rowsOf(1234)).map((x) => x.id)).toEqual([mine.id])
    expect(await lidlRecords()).toEqual([{ state: 'joined', transaction_id: mine.id }])
  })

  it('P3b: the other tab staged a pick; an untouched Save now is refused and the pick stays', async () => {
    const { m, mine, b } = await monthAndRow()
    await h.store.decide(m.refs.lidl, pick(mine.id))

    h.tick()
    await expect(b.saveNow(m.refs.lidl, null, NO_ALSO)).rejects.toThrow(
      /^Not saved: this line changed since you opened it\.$/,
    )
    expect(await rowsOf(1234)).toEqual([])
    expect((await held.transactions!.findById(mine.id))?.amount__from.value).toBe(1250)
    expect((await stagedChoice(m.refs.lidl))?.decision).toEqual(pick(mine.id))
    expect(await lidlRecords()).toEqual([])
  })

  it('P3c: the other tab staged a pick; a Save now with an edit is refused, keeps the edit and the pick', async () => {
    const { m, mine, b } = await monthAndRow()
    await h.store.decide(m.refs.lidl, pick(mine.id))

    const edit = h.editOf(lineIn(b, m.refs.lidl), h.ids.household)
    h.tick()
    await expect(b.saveNow(m.refs.lidl, edit, NO_ALSO)).rejects.toThrow(
      /^Kept for import, but not saved: this line changed since you opened it\.$/,
    )
    expect(await rowsOf(1234)).toEqual([])
    expect((await held.transactions!.findById(mine.id))?.amount__from.value).toBe(1250)
    const choice = await stagedChoice(m.refs.lidl)
    expect(choice?.decision).toEqual(pick(mine.id))
    expect(choice?.edit).toEqual(edit)
    expect(await lidlRecords()).toEqual([])
  })
})

describe('a choice written in one tab keeps what the other tab staged (I1, P3e, P3d)', () => {
  it("P3e: a tick in tab B keeps A's pick, and B's Import holds the line back", async () => {
    const { m, mine, b } = await monthAndRow()
    await h.store.decide(m.refs.lidl, pick(mine.id))

    await b.setTicked([m.refs.lidl], false)
    await b.setTicked([m.refs.lidl], true)
    expect(await stagedChoice(m.refs.lidl)).toEqual({ decision: pick(mine.id), ticked: true })

    h.tick()
    await b.importSelected()
    // B was shown a new transaction; the line now adds to Pavel's row: held back, nothing made.
    expect(b.changedSince).toContain(m.refs.lidl)
    expect(await rowsOf(1234)).toEqual([])
    expect((await held.transactions!.findById(mine.id))?.amount__from.value).toBe(1250)
    expect((await stagedChoice(m.refs.lidl))?.decision).toEqual(pick(mine.id))
  })

  it("P3d: an edit kept in tab B keeps A's pick, and A's Import still holds the line back", async () => {
    const { m, mine, b } = await monthAndRow()
    await h.store.decide(m.refs.lidl, pick(mine.id))

    const edit = h.editOf(lineIn(b, m.refs.lidl), h.ids.household)
    await b.keep(m.refs.lidl, edit, NO_ALSO)
    const choice = await stagedChoice(m.refs.lidl)
    expect(choice?.decision).toEqual(pick(mine.id))
    expect(choice?.edit).toEqual(edit)

    // A was shown its pick alone; B's edit came after: A's Import holds the line back.
    h.tick()
    await h.store.importSelected()
    expect(h.store.changedSince).toContain(m.refs.lidl)
    expect(await rowsOf(1234)).toEqual([])
    expect((await held.transactions!.findById(mine.id))?.amount__from.value).toBe(1250)
    expect((await stagedChoice(m.refs.lidl))?.decision).toEqual(pick(mine.id))
  })
})
