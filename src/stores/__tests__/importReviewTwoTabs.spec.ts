import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia, type Pinia } from 'pinia'
import { held } from '@/components/budgets/__tests__/dbInitMock'
import {
  CURRENT_PART,
  cardPayment,
  setupImportHarness,
  teardownImportHarness,
  type ImportHarness,
  type ImportHarnessMonth,
} from '@/components/import/__tests__/harness'
import { dialogLineOf } from '@/components/import/dialogLine'
import { csv } from '@/import/__tests__/csvFixtures'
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
/** Tab B's Pinia, to open a dialog in tab B (`openInB`). */
let otherPinia: Pinia | null = null

beforeEach(async () => {
  h = await setupImportHarness()
})
afterEach(async () => {
  other?.dispose()
  other = null
  otherPinia = null
  setActivePinia(h.pinia)
  await teardownImportHarness(h)
})

/** A second tab: a fresh Pinia and import store over the same databases, loaded. */
async function secondTab(): Promise<Store> {
  const pinia = createPinia()
  setActivePinia(pinia)
  otherPinia = pinia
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

/** Tab B's transaction dialog opened on the line holding `ref`: its line, as the page gets it. */
function openInB(ref: string) {
  setActivePinia(otherPinia!)
  try {
    const line = dialogLineOf(ref)
    if (line === null) throw new Error(`tab B opens no dialog on ${ref}`)
    return line
  } finally {
    setActivePinia(h.pinia)
  }
}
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

describe('a kept edit is kept only on the grouping it was made on (R4, N1)', () => {
  const REGROUPED = /^Not kept: this line was combined or split since you opened it\.$/

  /**
   * The month staged in tab A, tab B opened over it, then tab A combines the Lidl line of 3 Nov
   * (−12.34, the group's first line) and the nahkauf line of 5 Nov (−11.99): one of −24.33.
   */
  async function combinedInA(): Promise<{ m: ImportHarnessMonth; b: Store }> {
    const m = await h.month()
    const b = await secondTab()
    await h.store.combine([m.refs.lidl, m.refs.nahkauf])
    expect(h.lineOf(m.refs.nahkauf)).toMatchObject({
      ref: m.refs.lidl,
      refs: [m.refs.lidl, m.refs.nahkauf],
      proposal: { action: 'create', input: { amount__from: { value: 2433, scale: 2 } } },
    })
    // Tab B still shows the two lines apart.
    expect(lineIn(b, m.refs.lidl).refs).toEqual([m.refs.lidl])
    expect(lineIn(b, m.refs.nahkauf).refs).toEqual([m.refs.nahkauf])
    return { m, b }
  }

  /** Tab A imports what it ticked; the group goes in as one transaction of the two lines' sum. */
  async function groupGoesInAsItsSum(m: ImportHarnessMonth): Promise<void> {
    h.tick()
    await h.store.importSelected()
    expect(h.store.changedSince).not.toContain(m.refs.lidl)
    expect(await rowsOf(2433)).toHaveLength(1)
    expect(await rowsOf(1234)).toEqual([])
    expect(await rowsOf(1199)).toEqual([])
  }

  it("a stale Keep for import on the group's first line is refused and keeps nothing", async () => {
    const { m, b } = await combinedInA()
    const edit = h.editOf(lineIn(b, m.refs.lidl), h.ids.household)
    expect(edit.input.amount__from.value).toBe(1234)

    await expect(b.keep(m.refs.lidl, edit, NO_ALSO)).rejects.toThrow(REGROUPED)
    expect(await stagedChoice(m.refs.lidl)).toEqual({ combine: m.refs.lidl })
    expect(await stagedChoice(m.refs.nahkauf)).toEqual({ combine: m.refs.lidl })
    // Tab B now shows the line as it is: in the group.
    expect(lineIn(b, m.refs.lidl).refs).toEqual([m.refs.lidl, m.refs.nahkauf])

    await groupGoesInAsItsSum(m)
  })

  it('a stale Keep for import on the other line of the group is refused and keeps nothing', async () => {
    const { m, b } = await combinedInA()
    const edit = h.editOf(lineIn(b, m.refs.nahkauf), h.ids.household)

    await expect(b.keep(m.refs.nahkauf, edit, NO_ALSO)).rejects.toThrow(REGROUPED)
    expect(await stagedChoice(m.refs.lidl)).toEqual({ combine: m.refs.lidl })
    expect(await stagedChoice(m.refs.nahkauf)).toEqual({ combine: m.refs.lidl })

    await groupGoesInAsItsSum(m)
  })

  it('a stale Save now with an edit is refused, keeps nothing and imports nothing', async () => {
    const { m, b } = await combinedInA()
    const edit = h.editOf(lineIn(b, m.refs.lidl), h.ids.household)

    h.tick()
    await expect(b.saveNow(m.refs.lidl, edit, NO_ALSO)).rejects.toThrow(REGROUPED)
    expect(await rowsOf(1234)).toEqual([])
    expect(await rowsOf(2433)).toEqual([])
    expect(await stagedChoice(m.refs.lidl)).toEqual({ combine: m.refs.lidl })

    await groupGoesInAsItsSum(m)
  })

  it('a stale Keep for import on a group the other tab split up is refused and keeps nothing', async () => {
    const m = await h.month()
    await h.store.combine([m.refs.lidl, m.refs.nahkauf])
    const b = await secondTab()
    const edit = h.editOf(lineIn(b, m.refs.lidl), h.ids.household)
    expect(edit.input.amount__from.value).toBe(2433)
    await h.store.uncombine(m.refs.lidl)

    await expect(b.keep(m.refs.lidl, edit, NO_ALSO)).rejects.toThrow(REGROUPED)
    expect(await stagedChoice(m.refs.lidl)).toBeNull()
    expect(await stagedChoice(m.refs.nahkauf)).toBeNull()
    expect(lineIn(b, m.refs.lidl).refs).toEqual([m.refs.lidl])

    h.tick()
    await h.store.importSelected()
    expect(await rowsOf(1234)).toHaveLength(1)
    expect(await rowsOf(2433)).toEqual([])
  })

  it('a stale Split up leaves an edit kept since on a line the other tab split up first', async () => {
    const m = await h.month()
    await h.store.combine([m.refs.lidl, m.refs.nahkauf])
    const b = await secondTab()
    // Tab A splits the group and keeps an edit for the Lidl line alone.
    await h.store.uncombine(m.refs.lidl)
    const edit = h.editOf(h.lineOf(m.refs.lidl), h.ids.household)
    expect(edit.input.amount__from.value).toBe(1234)
    await h.store.keep(m.refs.lidl, edit, NO_ALSO)

    // Tab B, still showing the group, splits it too: the line is no longer in it, and keeps its edit.
    await b.uncombine(m.refs.lidl)
    expect(await stagedChoice(m.refs.lidl)).toEqual({
      edit,
      edit_refs: [m.refs.lidl],
      ticked: true,
    })
  })

  it('a tab that read the Combine keeps an edit for the group as before', async () => {
    const { m, b } = await combinedInA()
    await b.load()
    const edit = h.editOf(lineIn(b, m.refs.lidl), h.ids.household)
    expect(edit.input.amount__from.value).toBe(2433)

    await b.keep(m.refs.lidl, edit, NO_ALSO)
    expect(await stagedChoice(m.refs.lidl)).toEqual({
      combine: m.refs.lidl,
      edit,
      edit_refs: [m.refs.lidl, m.refs.nahkauf],
      ticked: true,
    })
  })

  it('Apply to others in a stale tab passes over a line the other tab combined', async () => {
    // Three Lidl lines no rule knows: each lacks only its category.
    const file = await h.drop(
      csv(
        cardPayment('Lidl', '2026-11-03 18:41:07', '-12.34', { Balance: '987.66' }),
        cardPayment('Lidl', '2026-11-04 10:00:00', '-5.00', { Balance: '982.66' }),
        cardPayment('Lidl', '2026-11-05 10:00:00', '-3.00', { Balance: '979.66' }),
      ),
    )
    h.tick()
    await h.store.answerPart(file.id, CURRENT_PART, { account_id: h.ids.revolut })
    const [own, second, third] = [0, 1, 2].map((i) => `${file.id}:${i}`) as [string, string, string]
    const b = await secondTab()
    await h.store.combine([second, third])

    // Tab B keeps a category for the first line and applies it to the others it shows apart.
    const edit = h.editOf(lineIn(b, own), h.ids.household)
    expect(b.applyToOthersCount(own, edit)).toBe(2)
    await b.keep(own, edit, { applyToOthers: true, always: false })
    expect((await stagedChoice(own))?.edit).toEqual(edit)
    // The combined lines get no copy made for a line alone.
    expect(await stagedChoice(second)).toEqual({ combine: second })
    expect(await stagedChoice(third)).toEqual({ combine: second })

    // Tab A imports the group it combined (the first line it was not shown with B's edit waits).
    h.tick()
    await h.store.setTicked([own], false)
    await h.store.importSelected()
    expect(await rowsOf(800)).toHaveLength(1)
    expect(await rowsOf(500)).toEqual([])
  })
})

describe('a failed Import across two tabs (STAGE-16.10)', () => {
  /** An Import of 302 complete lines whose second batch of 151 is refused in the app's database. */
  async function failedImport(): Promise<void> {
    await h.store.saveRule({
      source: null,
      account_id: null,
      pattern: { type: 'text', text: 'Lidl', prefix: false, kind: null, sign: null },
      outcome: { category_id: h.ids.groceries },
    })
    const start = new Date('2026-11-01T08:00:00.000Z').getTime()
    const wall = (ms: number) => new Date(ms).toISOString().replace('T', ' ').slice(0, 19)
    const rows = Array.from({ length: 302 }, (_, i) =>
      cardPayment('Lidl', wall(start + i * 7 * 60_000), `-${i + 1}.00`),
    )
    const file = await h.drop(csv(...rows), 'big.csv')
    await h.store.answerPart(file.id, CURRENT_PART, { account_id: h.ids.revolut })
    const real = held.transactions!.writePlannedBatch.bind(held.transactions!)
    let calls = 0
    vi.spyOn(held.transactions!, 'writePlannedBatch').mockImplementation(async (...args) => {
      calls += 1
      if (calls === 2) throw new Error('disk full')
      return real(...args)
    })
    h.tick()
    await expect(h.store.importSelected()).rejects.toThrow('disk full')
  }

  it('STAGE-16.10 a tab opened after the failure reads the failed Import’s counts and Undo from staging', async () => {
    await failedImport()
    const failed = h.store.lastFailure
    expect(failed).toMatchObject({ written: 151, planned: 302 })
    const b = await secondTab()
    expect(b.lastFailure).toEqual(failed)
    expect(b.undoStamp).toBe(failed!.stamp)
    expect(b.canUndo).toBe(true)
  })

  it('STAGE-16.10 a tab that reads again after the other tab’s Save now no longer has the failed record', async () => {
    await failedImport()
    const b = await secondTab()
    expect(b.lastFailure).not.toBeNull()
    await h.store.saveNow(h.store.review!.lines[0]!.ref, null, NO_ALSO)
    await b.load()
    expect(b.lastFailure).toBeNull()
  })
})

describe('a dialog refused once is refused again: the grouping it opened on stays its baseline (R5 round 1, m1)', () => {
  const REGROUPED = /^Not kept: this line was combined or split since you opened it\.$/

  /**
   * Two Lidl lines no rule knows (−12.34 and −5.00). Tab B opens the dialog on line `which` alone;
   * then tab A combines the two: one of −17.34.
   */
  async function openedThenCombined(which: 0 | 1) {
    const file = await h.drop(
      csv(
        cardPayment('Lidl', '2026-11-03 18:41:07', '-12.34', { Balance: '987.66' }),
        cardPayment('Lidl', '2026-11-04 10:00:00', '-5.00', { Balance: '982.66' }),
      ),
    )
    h.tick()
    await h.store.answerPart(file.id, CURRENT_PART, { account_id: h.ids.revolut })
    const refs = [0, 1].map((i) => `${file.id}:${i}`) as [string, string]
    const b = await secondTab()
    const dialog = openInB(refs[which])
    const edit = h.editOf(lineIn(b, refs[which]), h.ids.household)
    await h.store.combine(refs)
    expect(h.lineOf(refs[0]).refs).toEqual(refs)
    return { refs, b, dialog, edit }
  }

  for (const [which, name, cents] of [
    [0, "the group's first line", 1234],
    [1, 'the other line of the group', 500],
  ] as const) {
    it(`from a dialog opened on ${name}: a second Keep for import and a Save now are refused too, and the group imports its sum`, async () => {
      const { refs, b, dialog, edit } = await openedThenCombined(which)
      expect(edit.input.amount__from.value).toBe(cents)
      const ref = refs[which]

      await expect(b.keep(ref, edit, NO_ALSO, dialog.madeOn)).rejects.toThrow(REGROUPED)
      // Tab B now shows the group; the dialog still shows the line it opened on.
      expect(lineIn(b, ref).refs).toEqual(refs)
      // Pressed again from the same dialog: refused again.
      await expect(b.keep(ref, edit, NO_ALSO, dialog.madeOn)).rejects.toThrow(REGROUPED)
      h.tick()
      await expect(b.saveNow(ref, edit, NO_ALSO, dialog.madeOn)).rejects.toThrow(REGROUPED)
      expect(await stagedChoice(refs[0])).toEqual({ combine: refs[0] })
      expect(await stagedChoice(refs[1])).toEqual({ combine: refs[0] })
      expect(await rowsOf(cents)).toEqual([])

      h.tick()
      await h.store.importSelected()
      expect(await rowsOf(1734)).toHaveLength(1)
      expect(await rowsOf(1234)).toEqual([])
      expect(await rowsOf(500)).toEqual([])
    })
  }
})
