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

const NO_ALSO = { applyToOthers: false, always: false }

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

describe('decide stores nothing the review refuses', () => {
  it('a pick of a row an earlier Import recorded is refused with the review\'s reason, nothing stored', async () => {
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
    await expect(refusal).rejects.toThrow('The row you chose is taken by another line.')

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
    expect(await stagedChoice(m.refs.nahkauf)).toBeNull()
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

describe('a pick never silently takes another line\'s row', () => {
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

  it('a row another line\'s automatic match holds: refused, both lines as before', async () => {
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

  it('a row another line\'s decision holds, though that line is staged later: refused', async () => {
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
    // An earlier Import: a move out of Current saved on its own, an expense with one leg.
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

    // Its other side on Rainy day, and another Rainy day line a day later.
    const file = await h.drop(
      csv(
        row({
          Type: 'Transfer',
          Product: 'Deposit',
          Description: 'To EUR Rainy day',
          'Started Date': '2026-11-08 09:00:00',
          'Completed Date': '2026-11-08 09:00:00',
          Amount: '30.00',
          Balance: '30.00',
        }),
        row({
          Type: 'Transfer',
          Product: 'Deposit',
          Description: 'To EUR Rainy day',
          'Started Date': '2026-11-09 09:00:00',
          'Completed Date': '2026-11-09 09:00:00',
          Amount: '30.00',
          Balance: '60.00',
        }),
      ),
      'rainy.csv',
    )
    await h.store.answerPart(file.id, RAINY_PART, { account_id: h.ids.rainy })
    const [first, second] = [`${file.id}:0`, `${file.id}:1`]
    expect(rowOf(h.lineOf(first))).toBe(leg.id)
    expect(rowOf(h.lineOf(second))).not.toBe(leg.id)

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

  it('the other side of a transfer another account\'s line adds to is stored', async () => {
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

  it('Undo by its stamp returns them to their groups before the Ignore', async () => {
    const { m, stamp } = await ignoredTwo()
    await h.store.undoLast(stamp)
    expect(h.lineOf(m.refs.lidl)).toMatchObject({ group: 'new', recorded: null })
    expect(h.lineOf(m.refs.nahkauf)).toMatchObject({ group: 'waits', recorded: null })
    // The Ignore took their ticks: each line is ticked as its group ticks it by default, so the
    // waiting line ticked by hand comes back unticked.
    expect(h.lineOf(m.refs.lidl).ticked).toBe(true)
    expect(h.lineOf(m.refs.nahkauf).ticked).toBe(false)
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
      cardPayment('Cash point', '2026-11-12 10:00:30', '-100.00', { Fee: '2.00', Balance: '898.00' }),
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

  it('a line booked at midnight UTC keeps the row\'s time', async () => {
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
