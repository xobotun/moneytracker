import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { held } from '@/components/budgets/__tests__/dbInitMock'
import {
  CURRENT_PART,
  RAINY_PART,
  cardPayment,
  setupImportHarness,
  teardownImportHarness,
  type ImportHarness,
} from '@/components/import/__tests__/harness'
import { csv, row } from '@/import/__tests__/csvFixtures'
import { RowTakenTwiceError } from '@/import/commitPlan'
import type { Decision, LineChoice, ReviewLine } from '@/import/types'
import type { UUID } from '@/db/uuid'
import { DecisionRefusedError } from '@/stores/importReview'

vi.mock('@/db/init', async () => (await import('@/components/budgets/__tests__/dbInitMock')).dbInit)

// The import store's gaps the review's panels and the dialog need (task R3), over the Import
// page's harness: the month of the recipe, every line made up.

let h: ImportHarness
beforeEach(async () => {
  h = await setupImportHarness()
})
afterEach(() => teardownImportHarness(h))

const NO_ALSO = { always: false }

/** The choice staging holds for the line `ref`, read from the staging database itself. */
async function stagedChoice(ref: string): Promise<LineChoice | null> {
  const line = (await held.staging!.lines()).find((l) => l.ref === ref)
  if (line === undefined) throw new Error(`${ref} is not staged`)
  return line.choice
}

/** What a line shows of itself: its group, tick and what it would do. */
const shown = (line: ReviewLine) => ({
  group: line.group,
  ticked: line.ticked,
  proposal: line.proposal,
})

/** The row the line's proposal writes to; null when it writes none. */
function rowOf(line: ReviewLine): string | null {
  const p = line.proposal
  return p !== null && 'transaction_id' in p ? p.transaction_id : null
}

const pick = (id: UUID): Decision => ({ kind: 'pick', transaction_id: id })

/** The words a row decision on a line ignored earlier is refused with (R3 fix round 1). */
const IGNORED_ADDS_NO_ROW =
  'An ignored line adds to no row: undo its Ignore, or import it as a transaction of its own.'

/**
 * A lone first leg and two lines that may be its other side: an earlier Import saved a move out
 * of Current on its own (an expense with one leg); a Rainy day statement then brings the move's
 * other side (`first`, which the leg is given to on its own) and another such line a day later.
 */
async function loneLeg() {
  const out = await h.drop(
    csv(
      row({
        Type: 'Transfer',
        Description: 'To EUR Rainy day',
        'Started Date': '2026-11-08 09:00:00',
        'Completed Date': '2026-11-08 09:00:00',
        Amount: '-30.00',
        Balance: '970.00',
      }),
    ),
    'out.csv',
  )
  await h.store.answerPart(out.id, CURRENT_PART, { account_id: h.ids.revolut })
  const outRef = `${out.id}:0`
  await h.store.saveNow(outRef, h.editOf(h.lineOf(outRef), h.ids.savings), NO_ALSO)
  const leg = (await held.transactions!.list()).find((t) => t.amount__from.value === 3000)!
  expect([leg.account_id__from, leg.account_id__to]).toEqual([h.ids.revolut, null])
  const deposit = (started: string, amount: string, balance: string) =>
    row({
      Type: 'Transfer',
      Product: 'Deposit',
      Description: 'To EUR Rainy day',
      'Started Date': started,
      'Completed Date': started,
      Amount: amount,
      Balance: balance,
    })
  const file = await h.drop(
    csv(
      deposit('2026-11-08 09:00:00', '30.00', '30.00'),
      deposit('2026-11-09 09:00:00', '30.00', '60.00'),
    ),
    'rainy.csv',
  )
  await h.store.answerPart(file.id, RAINY_PART, { account_id: h.ids.rainy })
  const [first, second] = [`${file.id}:0`, `${file.id}:1`]
  expect(rowOf(h.lineOf(first))).toBe(leg.id)
  expect(rowOf(h.lineOf(second))).not.toBe(leg.id)
  return { leg, first, second }
}

/** Ticks only `refs` in the review, then Ignore selected; resolves its stamp. */
async function ignoreOnly(refs: string[]): Promise<string | null> {
  await h.store.setTicked(
    h.store.review!.lines.map((l) => l.ref),
    false,
  )
  await h.store.setTicked(refs, true)
  return h.store.ignoreSelected()
}

/**
 * "To EUR Rainy day" → Savings, live: a category for each leg of the month's pocket move split off
 * its pair, an expense and an income, which need one to go in (MTKR-291, STAGE-08.19).
 */
async function movesInSavings(): Promise<void> {
  const rule = {
    source: null,
    account_id: null,
    pattern: {
      type: 'text' as const,
      text: 'To EUR Rainy day',
      prefix: false,
      kind: null,
      sign: null,
    },
    outcome: { category_id: h.ids.savings },
  }
  await held.db!.transaction((tx) => held.importRules!.saveIn(tx, [rule], new Date().toISOString()))
  await h.store.load()
}

describe('decide stores nothing the review refuses', () => {
  it("a pick of a row an earlier Import recorded is refused with the review's reason, nothing stored", async () => {
    const m = await h.month()
    // Import selected: the new Lidl line of 3 Nov makes a transaction, recorded on its line.
    await h.store.importSelected()
    h.store.dismissResult()
    const lidlRow = (await held.transactions!.list()).find(
      (t) => t.amount__from.value === 1234 && t.deleted_at_utc === null,
    )!
    expect(lidlRow).toBeDefined()

    // nahkauf (5 Nov) waits, unticked, for a category.
    const ref = m.refs.nahkauf
    const before = shown(h.lineOf(ref))
    expect(before).toMatchObject({ group: 'waits', ticked: false })
    const choiceBefore = await stagedChoice(ref)

    const refusal = h.store.decide(ref, pick(lidlRow.id))
    await expect(refusal).rejects.toThrow(DecisionRefusedError)
    await expect(refusal).rejects.toThrow(/^The row you chose is taken by another line\.$/)

    // Nothing written: staging holds the line's choice as before, and the review shows it as before.
    expect(await stagedChoice(ref)).toEqual(choiceBefore)
    expect(shown(h.lineOf(ref))).toEqual(before)
    // Read back after a reload: still as before.
    await h.store.load()
    expect(shown(h.lineOf(ref))).toEqual(before)
    expect(h.store.lineMark(ref)).toBeNull()
  })

  it('a row deleted since the review was built (the store not told) is refused, nothing stored', async () => {
    const m = await h.month()
    // A sync deletes the row at 18:31 behind the store's back: the held review still offers it.
    await held.transactions!.softDelete(m.rows.uberLate.id)
    const refusal = h.store.decide(m.refs.nahkauf, pick(m.rows.uberLate.id))
    await expect(refusal).rejects.toThrow(DecisionRefusedError)
    await expect(refusal).rejects.toThrow(/^The row you chose is no longer there\.$/)
    expect(await stagedChoice(m.refs.nahkauf)).toBeNull()
  })

  it('a row on the other side of the line is refused, and said so', async () => {
    const m = await h.month()
    // An income Pavel typed into Revolut EUR: nahkauf took money out.
    const amount = { value: 2000, scale: 2, currency: 'EUR' }
    const income = await h.typed(2000, '2026-11-06 10:00:00', h.ids.interest, {
      account_id__from: null,
      account_id__to: h.ids.revolut,
      amount__from: amount,
      amount__to: amount,
      categories: [{ category_id: h.ids.interest, amount__from: amount, amount__to: amount }],
    })
    await h.store.load()
    const refusal = h.store.decide(m.refs.nahkauf, pick(income.id))
    await expect(refusal).rejects.toThrow(DecisionRefusedError)
    await expect(refusal).rejects.toThrow(
      /^The row you chose puts money into the account; this line takes money out\.$/,
    )
    expect(await stagedChoice(m.refs.nahkauf)).toBeNull()
  })

  it('a line no longer in the review is refused, said so', async () => {
    const m = await h.month()
    // Discard in another tab: the held review still shows nahkauf.
    await held.staging!.clear()
    const refusal = h.store.decide(m.refs.nahkauf, pick(m.rows.uberEarly.id))
    await expect(refusal).rejects.toThrow(DecisionRefusedError)
    await expect(refusal).rejects.toThrow(/^This line is no longer in the review\.$/)
  })

  it('a stored pick whose row a sync deletes afterwards says so in its why', async () => {
    const m = await h.month()
    await h.store.decide(m.refs.nahkauf, pick(m.rows.uberEarly.id))
    await held.transactions!.softDelete(m.rows.uberEarly.id)
    await h.store.load()
    const why = h.lineOf(m.refs.nahkauf).why
    expect(why).toContain('The row you chose is no longer there.')
    expect(why).not.toContain('taken by another line')
  })

  it('an accepted pick is stored, ticked, as before', async () => {
    const m = await h.month()
    const ref = m.refs.nahkauf
    await h.store.decide(ref, pick(m.rows.uberLate.id))
    expect(await stagedChoice(ref)).toEqual({ decision: pick(m.rows.uberLate.id), ticked: true })
    expect(h.lineOf(ref)).toMatchObject({ group: 'adds', ticked: true })
    expect(rowOf(h.lineOf(ref))).toBe(m.rows.uberLate.id)
  })
})

describe("a pick never silently takes another line's row", () => {
  /** Expects `decide` to refuse with `RowTakenTwiceError` naming `holder`; resolves the error. */
  async function refusedFor(ref: string, d: Decision, holder: string): Promise<RowTakenTwiceError> {
    const e = await h.store.decide(ref, d).then(
      () => null,
      (x: unknown) => x,
    )
    expect(e).toBeInstanceOf(RowTakenTwiceError)
    const taken = e as RowTakenTwiceError
    expect(taken.refs).toContain(holder)
    expect(taken.refs).toContain(ref)
    expect(taken.transactionId).toBe((d as { transaction_id: UUID }).transaction_id)
    return taken
  }

  it("a row another line's automatic match holds: refused, both lines as before", async () => {
    const m = await h.month()
    // REWE.de adds to Pavel's typed Rewe row on its own.
    expect(rowOf(h.lineOf(m.refs.rewe))).toBe(m.rows.rewe.id)
    const reweBefore = shown(h.lineOf(m.refs.rewe))
    const nahkaufBefore = shown(h.lineOf(m.refs.nahkauf))
    const nahkaufChoice = await stagedChoice(m.refs.nahkauf)

    await refusedFor(m.refs.nahkauf, pick(m.rows.rewe.id), m.refs.rewe)

    expect(await stagedChoice(m.refs.nahkauf)).toEqual(nahkaufChoice)
    await h.store.load()
    expect(shown(h.lineOf(m.refs.rewe))).toEqual(reweBefore)
    expect(shown(h.lineOf(m.refs.nahkauf))).toEqual(nahkaufBefore)
    // Refused at decision time, not by an Import: nothing names the lines as taken twice.
    expect(h.store.takenTwice).toBeNull()
    expect(h.store.error).toBeNull()
  })

  it("a row another line's decision holds, though that line is staged later: refused", async () => {
    const m = await h.month()
    // Uber (7 Nov) is decided onto the earlier of its two rows.
    await h.store.decide(m.refs.uber, {
      kind: 'add',
      transaction_id: m.rows.uberEarly.id,
      use_bank_amount: false,
    })
    expect(rowOf(h.lineOf(m.refs.uber))).toBe(m.rows.uberEarly.id)
    const uberChoice = await stagedChoice(m.refs.uber)

    // nahkauf (5 Nov) is staged before Uber: stored, its pick would take that row first.
    await refusedFor(m.refs.nahkauf, pick(m.rows.uberEarly.id), m.refs.uber)

    expect(await stagedChoice(m.refs.uber)).toEqual(uberChoice)
    expect(await stagedChoice(m.refs.nahkauf)).toBeNull()
    await h.store.load()
    expect(rowOf(h.lineOf(m.refs.uber))).toBe(m.rows.uberEarly.id)
    expect(h.lineOf(m.refs.uber).why).not.toContain('taken by another line')
  })

  it('a row a line Pavel kept an edit of holds: refused', async () => {
    const m = await h.month()
    // An edit kept of the REWE.de line, which is still the same payment as the typed Rewe row:
    // it waits for Pavel to say which stands, and keeps the row for itself meanwhile.
    const input = h.store.draftInputOf(m.refs.rewe)!
    await h.store.keep(m.refs.rewe, { input, newTags: [] }, NO_ALSO)
    expect(h.lineOf(m.refs.rewe)).toMatchObject({ reason: 'edit_and_row', proposal: null })
    const before = shown(h.lineOf(m.refs.rewe))

    await refusedFor(m.refs.nahkauf, pick(m.rows.rewe.id), m.refs.rewe)

    await h.store.load()
    expect(shown(h.lineOf(m.refs.rewe))).toEqual(before)
    expect(h.lineOf(m.refs.rewe).reason).toBe('edit_and_row')
  })

  it('a transfer a pair would take on its far account, where another line holds it: refused', async () => {
    const m = await h.month()
    // Pavel's typed move from Revolut EUR into Rainy day, 8 Nov 09:00.
    const amount = { value: 5000, scale: 2, currency: 'EUR' }
    const transfer = await h.typed(-5000, '2026-11-08 09:00:00', h.ids.savings, {
      account_id__to: h.ids.rainy,
      amount__to: amount,
      categories: [{ category_id: h.ids.savings, amount__from: amount, amount__to: amount }],
    })
    // A lone Rainy day line of that move, which adds to it on Rainy day on its own.
    const file = await h.drop(
      csv(
        row({
          Type: 'Transfer',
          Product: 'Deposit',
          Description: 'To EUR Rainy day',
          'Started Date': '2026-11-08 09:00:00',
          'Completed Date': '2026-11-08 09:00:00',
          Amount: '50.00',
          Balance: '250.00',
        }),
      ),
      'rainy.csv',
    )
    await h.store.answerPart(file.id, RAINY_PART, { account_id: h.ids.rainy })
    const lone = `${file.id}:0`
    expect(h.lineOf(lone).account_id).toBe(h.ids.rainy)
    expect(rowOf(h.lineOf(lone))).toBe(transfer.id)
    // The month's pocket pair picks the move: on Revolut EUR no line holds it; on Rainy day, the
    // pair would take it from the lone line.
    await refusedFor(m.refs.pocketOut, pick(transfer.id), lone)
    expect(rowOf(h.lineOf(lone))).toBe(transfer.id)
  })

  it('a lone first leg another line is linked to: refused', async () => {
    const { leg, first, second } = await loneLeg()
    // Linked by Pavel to the leg it was given on its own: stored.
    await h.store.decide(first, { kind: 'link_transfer', transaction_id: leg.id })
    expect((await stagedChoice(first))?.decision).toEqual({
      kind: 'link_transfer',
      transaction_id: leg.id,
    })

    await refusedFor(second, { kind: 'link_transfer', transaction_id: leg.id }, first)
    expect(await stagedChoice(second)).toBeNull()
    expect(rowOf(h.lineOf(first))).toBe(leg.id)
  })

  it('a free row is stored', async () => {
    const m = await h.month()
    // Uber waits between its two rows and holds neither.
    await h.store.decide(m.refs.nahkauf, pick(m.rows.uberEarly.id))
    expect(await stagedChoice(m.refs.nahkauf)).toEqual({
      decision: pick(m.rows.uberEarly.id),
      ticked: true,
    })
    expect(rowOf(h.lineOf(m.refs.nahkauf))).toBe(m.rows.uberEarly.id)
  })

  it("the other side of a transfer another account's line adds to is stored", async () => {
    // Pavel's typed move from Revolut EUR into Rainy day, 8 Nov 09:00.
    const amount = { value: 1500, scale: 2, currency: 'EUR' }
    const transfer = await h.typed(-1500, '2026-11-08 09:00:00', h.ids.savings, {
      account_id__to: h.ids.rainy,
      amount__to: amount,
      categories: [{ category_id: h.ids.savings, amount__from: amount, amount__to: amount }],
    })
    const file = await h.drop(
      csv(
        // Out of Current: the Revolut EUR side of the typed move.
        cardPayment('Savings top-up', '2026-11-08 09:00:00', '-15.00', { Balance: '985.00' }),
        // Into Rainy day, a different amount: no pair with the line above.
        row({
          Type: 'Transfer',
          Product: 'Deposit',
          Description: 'To EUR Rainy day',
          'Started Date': '2026-11-08 09:00:00',
          'Completed Date': '2026-11-08 09:00:00',
          Amount: '16.00',
          Balance: '16.00',
        }),
      ),
    )
    await h.store.answerPart(file.id, CURRENT_PART, { account_id: h.ids.revolut })
    await h.store.answerPart(file.id, RAINY_PART, { account_id: h.ids.rainy })
    const out = `${file.id}:0`
    const into = `${file.id}:1`
    expect(h.lineOf(out).account_id).toBe(h.ids.revolut)
    expect(h.lineOf(into).account_id).toBe(h.ids.rainy)
    expect(rowOf(h.lineOf(out))).toBe(transfer.id)

    await h.store.decide(into, pick(transfer.id))
    expect((await stagedChoice(into))?.decision).toEqual(pick(transfer.id))
    expect(rowOf(h.lineOf(into))).toBe(transfer.id)
    // The Revolut EUR line keeps its side of the move.
    expect(rowOf(h.lineOf(out))).toBe(transfer.id)
  })
})

describe('Ignore selected gives its stamp', () => {
  it('the stamp of the commit it made, the one Undo takes', async () => {
    const m = await h.month()
    await h.store.setTicked([m.refs.nahkauf], true)
    await h.store.setTicked(
      h.store.review!.lines.filter((l) => l.ref !== m.refs.nahkauf).map((l) => l.ref),
      false,
    )
    const stamp = await h.store.ignoreSelected()
    expect(stamp).not.toBeNull()
    expect(stamp).toBe(h.store.undoStamp)
    expect(h.lineOf(m.refs.nahkauf).why).toBe('Ignored earlier.')

    await h.store.undoLast(stamp!)
    expect(h.lineOf(m.refs.nahkauf)).toMatchObject({ group: 'waits', recorded: null })
  })

  it('null when nothing was ignored', async () => {
    await h.month()
    await h.store.setTicked(
      h.store.review!.lines.map((l) => l.ref),
      false,
    )
    expect(await h.store.ignoreSelected()).toBeNull()
  })
})

describe('Ignore selected keeps the lines in the open review as "Ignored earlier"', () => {
  /** The month with only Lidl (New) and nahkauf (waiting) ticked, then Ignore selected. */
  async function ignoredTwo() {
    const m = await h.month()
    const others = h.store.review!.lines.map((l) => l.ref)
    await h.store.setTicked(others, false)
    await h.store.setTicked([m.refs.lidl, m.refs.nahkauf], true)
    const groups = [h.lineOf(m.refs.lidl).group, h.lineOf(m.refs.nahkauf).group]
    expect(groups).toEqual(['new', 'waits'])
    const stamp = await h.store.ignoreSelected()
    return { m, stamp: stamp!, refs: [m.refs.lidl, m.refs.nahkauf] }
  }

  /** What a line ignored earlier shows: Seen before, unticked, recorded with no transaction. */
  const ignoredEarlier = (line: ReviewLine) => ({
    group: line.group,
    why: line.why,
    ticked: line.ticked,
    recorded: line.recorded?.transaction_id,
  })
  const IGNORED_EARLIER = { group: 'seen', why: 'Ignored earlier.', ticked: false, recorded: null }

  it('the lines stay staged, under Seen before as Ignored earlier, also after a reload', async () => {
    const { refs } = await ignoredTwo()
    expect(h.store.staged.map((l) => l.ref)).toEqual(expect.arrayContaining(refs))
    for (const ref of refs) expect(ignoredEarlier(h.lineOf(ref))).toEqual(IGNORED_EARLIER)
    await h.store.load()
    for (const ref of refs) expect(ignoredEarlier(h.lineOf(ref))).toEqual(IGNORED_EARLIER)
    // Nothing was written to the app's rows.
    const lidl = (await held.transactions!.list()).filter((t) => t.amount__from.value === 1234)
    expect(lidl).toEqual([])
  })

  it('one ticked there and imported makes its transaction', async () => {
    const { m } = await ignoredTwo()
    await h.store.setTicked([m.refs.lidl], true)
    await h.store.importSelected()
    const lidl = (await held.transactions!.list()).filter(
      (t) => t.amount__from.value === 1234 && t.deleted_at_utc === null,
    )
    expect(lidl).toHaveLength(1)
    expect(lidl[0]!.categories.map((c) => c.category_id)).toEqual([h.ids.groceries])
  })

  it('Undo by its stamp returns them to their groups before the Ignore, unticked', async () => {
    const { m, stamp } = await ignoredTwo()
    await h.store.undoLast(stamp)
    expect(h.lineOf(m.refs.lidl)).toMatchObject({ group: 'new', recorded: null })
    expect(h.lineOf(m.refs.nahkauf)).toMatchObject({ group: 'waits', recorded: null })
    // The Ignore unticked them, and Undo keeps a line still staged as it is: both come back
    // unticked, so the next Import selected never takes a line Pavel ignored without his tick.
    expect(h.lineOf(m.refs.lidl).ticked).toBe(false)
    expect(h.lineOf(m.refs.nahkauf).ticked).toBe(false)
  })

  it('a changed part answer never brings an ignored line back ticked', async () => {
    const { m } = await ignoredTwo()
    // Current is answered with Joint EUR now: Lidl is no longer the line recorded as ignored.
    await h.store.answerPart(m.file.id, CURRENT_PART, { account_id: h.ids.joint })
    expect(h.lineOf(m.refs.lidl)).toMatchObject({ group: 'new', ticked: false })
    await h.store.importSelected()
    const lidl = (await held.transactions!.list()).filter((t) => t.amount__from.value === 1234)
    expect(lidl).toEqual([])
  })

  it('a pick on a line ignored earlier is refused, nothing stored', async () => {
    const { m } = await ignoredTwo()
    await h.store.setTicked([m.refs.lidl], true)
    const before = await stagedChoice(m.refs.lidl)
    const refusal = h.store.decide(m.refs.lidl, pick(m.rows.uberEarly.id))
    await expect(refusal).rejects.toThrow(DecisionRefusedError)
    await expect(refusal).rejects.toThrow(IGNORED_ADDS_NO_ROW)
    expect(await stagedChoice(m.refs.lidl)).toEqual(before)
    expect(h.store.pickPreview([m.refs.lidl], m.rows.uberEarly.id)).toBeNull()
    // Imported from there, it is a transaction of its own, as the review says.
    expect(h.lineOf(m.refs.lidl).proposal?.action).toBe('create')
  })

  it('a link to a lone first leg on a line ignored earlier is refused, nothing stored', async () => {
    const { leg, first, second } = await loneLeg()
    expect(await ignoreOnly([first, second])).not.toBeNull()
    const refusal = h.store.decide(first, { kind: 'link_transfer', transaction_id: leg.id })
    await expect(refusal).rejects.toThrow(IGNORED_ADDS_NO_ROW)
    expect((await stagedChoice(first))?.decision).toBeUndefined()
  })

  it('the two legs of an ignored pair, imported from there, are each a transaction of their own', async () => {
    const m = await h.month()
    await movesInSavings()
    const pair = [m.refs.pocketOut, m.refs.pocketIn]
    expect(h.lineOf(m.refs.pocketOut)).toMatchObject({ group: 'pair', refs: pair })
    await ignoreOnly(pair)
    // Under Seen before each leg is a line of its own, which would create a transaction.
    for (const ref of pair) {
      expect(h.lineOf(ref)).toMatchObject({ group: 'seen', why: 'Ignored earlier.', refs: [ref] })
      expect(h.lineOf(ref).proposal?.action).toBe('create')
    }
    await h.store.setTicked(
      h.store.review!.lines.map((l) => l.ref),
      false,
    )
    await h.store.setTicked(pair, true)
    await h.store.importSelected()
    // A ruling (R3 fix round 1, call c): not the move between the two accounts, but an expense
    // out of Revolut EUR and an income into Rainy day. Undo of the Ignore is the way back to the pair.
    const moved = (await held.transactions!.list()).filter((t) => t.amount__from.value === 20000)
    expect(moved.map((t) => [t.account_id__from, t.account_id__to]).sort()).toEqual(
      [
        [h.ids.revolut, null],
        [null, h.ids.rainy],
      ].sort(),
    )
  })

  /** Lidl −12.34's transactions, live: none while it stays ignored. */
  const lidlRows = async () =>
    (await held.transactions!.list()).filter(
      (t) => t.amount__from.value === 1234 && t.deleted_at_utc === null,
    )

  it('a line ignored already, ticked and ignored again, is unticked and never imported', async () => {
    const { m } = await ignoredTwo()
    await h.store.setTicked([m.refs.lidl], true)
    expect(await h.store.ignoreSelected()).toBeNull()
    expect(h.lineOf(m.refs.lidl)).toMatchObject({ group: 'seen', ticked: false })
    expect((await stagedChoice(m.refs.lidl))?.ticked).toBe(false)
    await h.store.importSelected()
    expect(await lidlRows()).toEqual([])
  })

  it('a line ignored already, ignored again beside a new one, is unticked and never imported', async () => {
    const { m } = await ignoredTwo()
    await h.store.setTicked([m.refs.lidl, m.refs.yerevan], true)
    expect(await h.store.ignoreSelected()).not.toBeNull()
    expect(ignoredEarlier(h.lineOf(m.refs.yerevan))).toEqual(IGNORED_EARLIER)
    expect(h.lineOf(m.refs.lidl)).toMatchObject({ group: 'seen', ticked: false })
    await h.store.importSelected()
    expect(await lidlRows()).toEqual([])
  })

  it('Ignore selected over lines ignored already commits nothing, and the first Ignore stays undoable', async () => {
    const { m, stamp } = await ignoredTwo()
    await h.store.setTicked([m.refs.lidl], true)
    expect(await h.store.ignoreSelected()).toBeNull()
    expect(h.store.undoStamp).toBe(stamp)
    expect(h.store.canUndo).toBe(true)
    await h.store.undoLast(stamp)
    expect(h.lineOf(m.refs.lidl)).toMatchObject({ group: 'new', recorded: null })
  })

  it('a later statement with the same lines still sees them as ignored', async () => {
    const { m } = await ignoredTwo()
    // Discard clears the review, the ignored lines too; their records stay.
    await h.store.discard()
    expect(h.store.staged.map((l) => l.ref)).not.toContain(m.refs.lidl)
    const file = await h.drop(
      csv(
        cardPayment('Lidl', '2026-11-03 18:41:07', '-12.34', { Balance: '926.47' }),
        cardPayment('nahkauf', '2026-11-05 12:00:00', '-11.99', { Balance: '899.40' }),
        cardPayment('Kiosk Mitte', '2026-11-20 12:00:00', '-4.50', { Balance: '600.00' }),
      ),
      'again.csv',
    )
    await h.store.answerPart(file.id, CURRENT_PART, { account_id: h.ids.revolut })
    expect(ignoredEarlier(h.lineOf(`${file.id}:0`))).toEqual(IGNORED_EARLIER)
    expect(ignoredEarlier(h.lineOf(`${file.id}:1`))).toEqual(IGNORED_EARLIER)
    expect(h.lineOf(`${file.id}:2`).group).not.toBe('seen')
  })
})

describe('a pair his transfers fit: a new transfer, or two separate transactions (call 343)', () => {
  /** Pavel's two typed moves into Rainy day that the month's pocket pair both fits: it waits. */
  async function twoTypedMoves() {
    const amount = { value: 20000, scale: 2, currency: 'EUR' }
    const move = () =>
      h.typed(-20000, '2026-11-06 09:00:00', h.ids.savings, {
        account_id__to: h.ids.rainy,
        amount__to: amount,
        categories: [{ category_id: h.ids.savings, amount__from: amount, amount__to: amount }],
      })
    const typed = [await move(), await move()]
    const m = await h.month()
    expect(h.lineOf(m.refs.pocketOut)).toMatchObject({ group: 'waits', reason: 'ambiguous' })
    return { m, typed }
  }
  /** The live moves of 200.00 the Import wrote: every one but Pavel's own. */
  const written = async (typed: { id: string }[]) =>
    (await held.transactions!.list()).filter(
      (t) =>
        t.amount__from.value === 20000 &&
        t.deleted_at_utc === null &&
        !typed.some((r) => r.id === t.id),
    )

  it('"A new transfer, not my row" is staged, imported as one transfer of its own, and undone like any Import', async () => {
    const { m, typed } = await twoTypedMoves()
    await h.store.decide(m.refs.pocketOut, { kind: 'new_transfer' })
    expect((await stagedChoice(m.refs.pocketOut))?.decision).toEqual({ kind: 'new_transfer' })
    const before = await held.transactions!.list()
    const result = await h.store.importSelected()
    const moves = await written(typed)
    expect(moves.map((t) => [t.account_id__from, t.account_id__to])).toEqual([
      [h.ids.revolut, h.ids.rainy],
    ])
    // His two transfers stay as he typed them.
    const after = await held.transactions!.list()
    for (const t of typed)
      expect(after.find((r) => r.id === t.id)).toEqual(before.find((r) => r.id === t.id))
    await h.store.undoLast(result.stamp)
    expect(await written(typed)).toEqual([])
  })

  it('"Two separate transactions" imports an expense and an income, his transfers untouched', async () => {
    const { m, typed } = await twoTypedMoves()
    await movesInSavings()
    await h.store.decide(m.refs.pocketOut, { kind: 'separate' })
    const before = await held.transactions!.list()
    await h.store.importSelected()
    const moves = await written(typed)
    expect(moves.map((t) => [t.account_id__from, t.account_id__to]).sort()).toEqual(
      [
        [h.ids.revolut, null],
        [null, h.ids.rainy],
      ].sort(),
    )
    const after = await held.transactions!.list()
    for (const t of typed)
      expect(after.find((r) => r.id === t.id)).toEqual(before.find((r) => r.id === t.id))
  })
})

// Pavel, 2026-12-09: "Fine, let's have both choices by default there." A pair that adds to a
// transfer of his by default takes either choice through the same `decide`, which replaces the add.
describe('a pair that adds to his transfer by default: both choices replace the add', () => {
  const amount = { value: 20000, scale: 2, currency: 'EUR' }
  /** Pavel's one typed move into Rainy day: the month's pocket pair adds to it by default. */
  async function oneTypedMove() {
    const typed = await h.typed(-20000, '2026-11-06 09:00:00', h.ids.savings, {
      account_id__to: h.ids.rainy,
      amount__to: amount,
      categories: [{ category_id: h.ids.savings, amount__from: amount, amount__to: amount }],
    })
    const m = await h.month()
    expect(h.lineOf(m.refs.pocketOut)).toMatchObject({
      refs: [m.refs.pocketOut, m.refs.pocketIn],
      group: 'adds',
      ticked: true,
      proposal: { action: 'add', transaction_id: typed.id },
    })
    return { m, typed }
  }
  /** The live moves of 200.00 other than Pavel's own row. */
  const written = async (typed: { id: string }) =>
    (await held.transactions!.list()).filter(
      (t) => t.amount__from.value === 20000 && t.deleted_at_utc === null && t.id !== typed.id,
    )
  /** The table of lines' rows of the pocket pair's two lines (6 Nov, alone that day): state and transaction. */
  const recorded = async () =>
    (
      await held.importLines!.inPeriod(
        [h.ids.revolut, h.ids.rainy],
        new Date('2026-11-06T00:00:00.000Z'),
        new Date('2026-11-06T23:59:59.999Z'),
      )
    ).map((l) => [l.state, l.transaction_id])

  it('"A new transfer, not my row": imported as a transfer of its own, his row untouched; Undo gives the choice back', async () => {
    const { m, typed } = await oneTypedMove()
    await h.store.decide(m.refs.pocketOut, { kind: 'new_transfer' })
    expect((await stagedChoice(m.refs.pocketOut))?.decision).toEqual({ kind: 'new_transfer' })
    expect(h.lineOf(m.refs.pocketOut)).toMatchObject({ group: 'pair', ticked: true })
    const result = await h.store.importSelected()
    const moves = await written(typed)
    expect(moves.map((t) => [t.account_id__from, t.account_id__to])).toEqual([
      [h.ids.revolut, h.ids.rainy],
    ])
    expect((await held.transactions!.findById(typed.id))!.updated_at_utc).toEqual(
      typed.updated_at_utc,
    )
    expect((await recorded()).map(([, id]) => id)).toEqual([moves[0]!.id, moves[0]!.id])
    await h.store.undoLast(result.stamp)
    expect(await written(typed)).toEqual([])
    // Back in the review as Pavel left it: the choice stands, as for a waiting line.
    expect((await stagedChoice(m.refs.pocketOut))?.decision).toEqual({ kind: 'new_transfer' })
    expect(h.lineOf(m.refs.pocketOut)).toMatchObject({
      group: 'pair',
      proposal: { action: 'create' },
    })
  })

  it('"Two separate transactions": an expense and an income, his row untouched', async () => {
    const { m, typed } = await oneTypedMove()
    await movesInSavings()
    await h.store.decide(m.refs.pocketOut, { kind: 'separate' })
    // Both legs ticked: the decision ticks the first, and the other follows it.
    expect([m.refs.pocketOut, m.refs.pocketIn].map((r) => h.lineOf(r).ticked)).toEqual([true, true])
    await h.store.importSelected()
    const moves = await written(typed)
    expect(moves.map((t) => [t.account_id__from, t.account_id__to]).sort()).toEqual(
      [
        [h.ids.revolut, null],
        [null, h.ids.rainy],
      ].sort(),
    )
    expect((await held.transactions!.findById(typed.id))!.updated_at_utc).toEqual(
      typed.updated_at_utc,
    )
  })

  it('deciding again replaces the choice: "Same money" goes back to adding to his row', async () => {
    const { m, typed } = await oneTypedMove()
    await h.store.decide(m.refs.pocketOut, { kind: 'separate' })
    expect(h.lineOf(m.refs.pocketOut).refs).toEqual([m.refs.pocketOut])
    await h.store.decide(m.refs.pocketOut, { kind: 'new_transfer' })
    expect(h.lineOf(m.refs.pocketOut)).toMatchObject({
      refs: [m.refs.pocketOut, m.refs.pocketIn],
      group: 'pair',
      proposal: { action: 'create' },
    })
    await h.store.decide(m.refs.pocketOut, { kind: 'link_transfer', transaction_id: typed.id })
    expect(h.lineOf(m.refs.pocketOut)).toMatchObject({
      refs: [m.refs.pocketOut, m.refs.pocketIn],
      group: 'adds',
      proposal: { action: 'add', transaction_id: typed.id },
    })
    await h.store.importSelected()
    expect(await written(typed)).toEqual([])
    expect(await recorded()).toEqual([
      ['joined', typed.id],
      ['joined', typed.id],
    ])
  })

  it('the ways back to his row: a split leg’s "Same money", and a pick after a new transfer (call 462)', async () => {
    const { m, typed } = await oneTypedMove()
    const backOnHisRow = {
      refs: [m.refs.pocketOut, m.refs.pocketIn],
      group: 'adds',
      proposal: { action: 'add', transaction_id: typed.id },
    }
    // Split, the first leg waits (no category yet), and its Decide offers "Same money".
    await h.store.decide(m.refs.pocketOut, { kind: 'separate' })
    expect(h.lineOf(m.refs.pocketOut)).toMatchObject({ refs: [m.refs.pocketOut], group: 'waits' })
    await h.store.decide(m.refs.pocketOut, { kind: 'link_transfer', transaction_id: typed.id })
    expect(h.lineOf(m.refs.pocketOut)).toMatchObject(backOnHisRow)
    // A new transfer has no Decide; the action bar's pick of his row adds the pair to it again.
    await h.store.decide(m.refs.pocketOut, { kind: 'new_transfer' })
    expect(h.lineOf(m.refs.pocketOut)).toMatchObject({
      group: 'pair',
      proposal: { action: 'create' },
    })
    await h.store.decide(m.refs.pocketOut, { kind: 'pick', transaction_id: typed.id })
    expect(h.lineOf(m.refs.pocketOut)).toMatchObject(backOnHisRow)
    expect(h.lineOf(m.refs.pocketOut).choices).toContainEqual({ kind: 'new_transfer' })
  })
})

describe('Save now that keeps nothing does not say it kept something', () => {
  it('an untouched Save now of a line with nothing to do: "Not saved: …"', async () => {
    const m = await h.month()
    // Uber waits between two rows with no default: nothing to do until Pavel picks.
    await expect(h.store.saveNow(m.refs.uber, null, NO_ALSO)).rejects.toThrow(
      /^Not saved: pick one of its choices first\.$/,
    )
    expect(await stagedChoice(m.refs.uber)).toBeNull()
  })

  it('a Save now with an edit keeps it and says so: "Kept for import, but not saved: …"', async () => {
    const m = await h.month()
    const edit = h.editOf(h.lineOf(m.refs.nahkauf), h.ids.household)
    await expect(h.store.saveNow(m.refs.uber, edit, NO_ALSO)).rejects.toThrow(
      /^Kept for import, but not saved: pick one of its choices first\.$/,
    )
    expect((await stagedChoice(m.refs.uber))?.edit).toEqual(edit)
  })
})

describe('pickPreview: what Import would write for a pick, nothing written', () => {
  const eur = (cents: number) => ({ value: cents, scale: 2, currency: 'EUR' })

  /** Drops `rows` as one CSV of Current (Revolut EUR) and resolves the refs of its lines. */
  async function dropCurrent(...rows: string[]): Promise<string[]> {
    const file = await h.drop(csv(...rows), 'picks.csv')
    await h.store.answerPart(file.id, CURRENT_PART, { account_id: h.ids.revolut })
    return rows.map((_, i) => `${file.id}:${i}`)
  }

  /** What staging and the store hold of the review: unchanged by a preview. */
  async function heldState() {
    return {
      lines: (await held.staging!.lines()).map((l) => [l.ref, l.choice]),
      review: h.store.review,
      staged: h.store.staged,
    }
  }

  it('a one-currency transfer to cash: from takes what left, to follows the price', async () => {
    // Pavel's typed withdrawal into Cash EUR, 98.00 on both sides.
    const transfer = await h.typed(-9800, '2026-11-12 10:00:00', h.ids.cashWithdrawal, {
      account_id__to: h.ids.cash,
      amount__to: eur(9800),
      categories: [
        { category_id: h.ids.cashWithdrawal, amount__from: eur(9800), amount__to: eur(9800) },
      ],
    })
    // The bank's line: −100.00 with a 2.00 fee, so 102.00 left the account.
    const [ref] = await dropCurrent(
      cardPayment('Cash point', '2026-11-12 10:00:30', '-100.00', {
        Fee: '2.00',
        Balance: '898.00',
      }),
    )
    const before = await heldState()

    const preview = h.store.pickPreview([ref!], transfer.id)
    expect(preview).toMatchObject({
      transaction_id: transfer.id,
      side: 'from',
      amount: { before: eur(9800), after: eur(10200) },
      far: { before: eur(9800), after: eur(10000) },
    })
    // The bank's time to the second.
    expect(preview!.at.before).toEqual(transfer.transaction_at)
    expect(preview!.at.after.local).toBe('2026-11-12T10:00:30.000+01:00')

    expect(await heldState()).toEqual(before)
  })

  it("a line booked at midnight UTC keeps the row's time", async () => {
    const typed = await h.typed(-550, '2026-11-05 13:00:00', h.ids.household)
    // 01:00 in Berlin is 00:00 UTC: a booking with no time of day.
    const [ref] = await dropCurrent(
      cardPayment('Bakery', '2026-11-05 01:00:00', '-5.00', { Balance: '995.00' }),
    )
    const preview = h.store.pickPreview([ref!], typed.id)
    expect(preview).toMatchObject({
      side: 'from',
      amount: { before: eur(550), after: eur(500) },
      far: null,
    })
    expect(preview!.at.after).toEqual(typed.transaction_at)
    expect(preview!.at.before).toEqual(typed.transaction_at)
  })

  it('a selection of two lines previews their combined change, nothing written', async () => {
    const typed = await h.typed(-700, '2026-11-14 12:00:00', h.ids.household)
    const refs = await dropCurrent(
      cardPayment('Market stall', '2026-11-14 11:58:00', '-3.00', { Balance: '997.00' }),
      cardPayment('Market stall', '2026-11-14 12:03:10', '-4.50', { Balance: '992.50' }),
    )
    const before = await heldState()

    const preview = h.store.pickPreview(refs, typed.id)
    // The lines' sum takes the row's amount, the first line's moment its time.
    expect(preview).toMatchObject({
      side: 'from',
      amount: { before: eur(700), after: eur(750) },
      far: null,
    })
    expect(preview!.at.after.local).toBe('2026-11-14T11:58:00.000+01:00')

    expect(await heldState()).toEqual(before)
    expect(h.lineOf(refs[0]!).refs).toEqual([refs[0]])
  })

  it('a pick decide would refuse previews nothing', async () => {
    const m = await h.month()
    // REWE.de holds the typed Rewe row on its own.
    expect(h.store.pickPreview([m.refs.nahkauf], m.rows.rewe.id)).toBeNull()
    // A row the line can add to previews.
    expect(h.store.pickPreview([m.refs.nahkauf], m.rows.uberEarly.id)).not.toBeNull()
  })
})
