import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { localMoment } from '@/db/LocalMoment'
import { moneyAmount } from '@/db/MoneyAmount'
import { asShortId } from '@/db/shortId'
import { asUuid, newId } from '@/db/uuid'
import type { TransactionCreateInput } from '@/db/repositories/TransactionsRepository'
import type { ImportRuleInput } from '@/db/repositories/ImportRulesRepository'
import { seedTag } from '@/sync/__tests__/helpers'
import { writeCommit } from '../commit'
import { leavingRefs, leftAs, planCommit } from '../commitPlan'
import { allAsIsRefs, buildReview, tickedRefs, type ReviewSnapshot } from '../review'
import type { ParsedLine, StagedTag } from '../types'
import {
  allLines,
  closeWorld,
  importNow,
  newWorld,
  planned,
  snapshotOf,
  stage,
  type World,
} from './commitWorld'
import {
  BERLIN,
  CSV_FILE,
  CSV_FILE_2,
  csv,
  csvFile,
  eur,
  FEES,
  GROCERIES,
  HOUSEHOLD,
  JOINT,
  JOINT_FILE,
  OWN_MOVES,
  pdf,
  PDF_FILE,
  pdfFile,
  refOf,
  REVOLUT,
  wall,
} from './reviewFixtures'

// Every value is made up, in the layouts of the formats (never copied from a real statement).

const STAMP = '2026-11-20T10:00:00.000Z'
const usd = (cents: number) => moneyAmount(cents, 2, 'USD')
const CORNER: ImportRuleInput = {
  source: null,
  account_id: null,
  pattern: { type: 'text', text: 'Corner Shop', prefix: false, kind: null, sign: null },
  outcome: { category_id: GROCERIES },
}
/** "Nobody Knows" → Household: a category for a shop no merchant names. */
const KNOWS: ImportRuleInput = {
  source: null,
  account_id: null,
  pattern: { type: 'text', text: 'Nobody Knows', prefix: false, kind: null, sign: null },
  outcome: { category_id: HOUSEHOLD },
}
const HOUSE: ImportRuleInput = {
  source: null,
  account_id: null,
  pattern: { type: 'text', text: 'Hardware', prefix: false, kind: null, sign: null },
  outcome: { category_id: HOUSEHOLD },
}

let w: World
beforeEach(async () => {
  w = await newWorld()
  await w.rules.saveIn(w.db, [CORNER, HOUSE], '2026-10-01T09:00:00.000Z')
})
afterEach(async () => {
  await closeWorld(w)
})

const count = async (table: string, where = 'deleted_at_utc IS NULL') =>
  (await w.db.exec<{ n: number }>(`SELECT COUNT(*) AS n FROM ${table} WHERE ${where}`))[0]!.n
const stagedRefs = async () => (await w.staging.lines()).map((l) => l.ref).sort()

describe('writeCommit', () => {
  it('writes transactions, records lines and takes them out of staging', async () => {
    const a = csv(0, '2026-11-07 10:00:00', -1000, 'Corner Shop')
    const b = csv(1, '2026-11-07 11:00:00', -2000, 'Hardware')
    await stage(w, csvFile(), [a, b])
    const { units, written, error } = await importNow(w)
    expect(error).toBeNull()
    expect(written).toEqual(units)
    const s = await snapshotOf(w)
    expect(s.lines).toEqual([])
    const lines = await allLines(w)
    expect(lines.map((l) => l.state)).toEqual(['imported', 'imported'])
    for (const l of lines) {
      const t = await w.transactions.findById(l.transaction_id!)
      expect(t).not.toBeNull()
      expect(l.decision?.records).toHaveLength(1)
    }
    expect(
      (await w.transactions.findById(lines[1]!.transaction_id!))!.categories[0]!.category_id,
    ).toBe(HOUSEHOLD)
  })

  it('the commit keeps the file on the device, marked imported', async () => {
    const all = csv(0, '2026-11-07 10:00:00', -1000, 'Corner Shop')
    const bytes = await stage(w, csvFile(), [all])
    // A second export: one line goes in, one waits for a category.
    const goes = csv(0, '2026-11-08 10:00:00', -1500, 'Corner Shop')
    const waits = csv(1, '2026-11-08 11:00:00', -700, 'Nobody Knows')
    await stage(w, csvFile({ id: CSV_FILE_2, name: 'second.csv', content_hash: 'hash-2' }), [
      goes,
      waits,
    ])
    // A file not recognised: no lines, kept all the same.
    const NOTE = asUuid('0194a000-0000-7000-8000-0000000000f1')
    await stage(
      w,
      csvFile({
        id: NOTE,
        name: 'notes.txt',
        format: 'unknown',
        content_hash: 'hash-note',
        answers: {},
      }),
      [],
    )
    const { error } = await importNow(w)
    expect(error).toBeNull()
    const kept = await w.staging.keptFiles()
    expect(kept.find((f) => f.id === NOTE)).toMatchObject({
      imported_at: new Date(STAMP),
      staged_lines: 0,
    })
    expect((await w.staging.files()).map((f) => f.id)).toEqual([CSV_FILE_2])
    const first = kept.find((f) => f.id === CSV_FILE)!
    expect(first).toMatchObject({ imported_at: new Date(STAMP), staged_lines: 0 })
    expect(await w.staging.download(CSV_FILE)).toEqual({ name: 'account-statement.csv', bytes })
    expect(kept.find((f) => f.id === CSV_FILE_2)).toMatchObject({
      imported_at: new Date(STAMP),
      staged_lines: 1,
    })
    expect(await stagedRefs()).toEqual([refOf(CSV_FILE_2, waits)])
  })

  it('the second import of the same file adds nothing', async () => {
    const line = csv(0, '2026-11-07 10:00:00', -1000, 'Corner Shop')
    await stage(w, csvFile(), [line])
    await importNow(w)
    const before = await count('transactions')
    await stage(w, csvFile(), [line]) // dropped again: read into the review once more
    const again = await importNow(w)
    expect(again.error).toBeNull()
    expect(again.units).toEqual([])
    expect(lineGroups(again.review)).toEqual([[refOf(CSV_FILE, line), 'seen']])
    expect(await count('transactions')).toBe(before)
    expect(await count('import_lines')).toBe(1)
    expect(await stagedRefs()).toEqual([])
  })

  it('importing a line again revives its deleted transaction', async () => {
    const line = csv(0, '2026-11-07 10:00:00', -1000, 'Corner Shop')
    await stage(w, csvFile(), [line])
    const first = await importNow(w)
    const id = first.units[0]!.writes[0]!.id
    await w.transactions.softDelete(id)
    await stage(w, csvFile(), [line])
    await w.staging.setChoices([
      { ref: refOf(CSV_FILE, line), choice: { decision: { kind: 'import_again' } } },
    ])
    const again = await importNow(w)
    expect(again.error).toBeNull()
    expect(again.units[0]!.writes).toEqual([expect.objectContaining({ op: 'create', id })])
    expect(await w.transactions.findById(id)).toMatchObject({ id, deleted_at_utc: null })
    const [recordedLine] = await allLines(w)
    expect(recordedLine).toMatchObject({ state: 'imported', transaction_id: id })
    expect(recordedLine!.decision?.records.map((r) => [r.chosen.outcome, r.chosen.by])).toEqual([
      ['create', 'app'],
      ['revive', 'pavel'],
    ])
  })

  it('what a pending line wrote lets its completed line complete it later, fee and all', async () => {
    const started = '2026-11-07 18:30:20'
    const pending = csv(0, started, -1478, 'Corner Shop', { state: 'pending', fee: eur(15) })
    await stage(w, csvFile(), [pending])
    const first = await importNow(w)
    expect(first.error).toBeNull()
    const id = first.units[0]!.writes[0]!.id
    const [row] = await allLines(w)
    expect(row).toMatchObject({ state: 'pending', transaction_id: id })
    expect(row!.written).toMatchObject({ fee_part: { category_id: FEES } })

    // The next export: the payment completed at another amount, the same fee.
    const done = csv(0, started, -1500, 'Corner Shop', { fee: eur(15) })
    await stage(w, csvFile({ id: CSV_FILE_2, name: 'next.csv', content_hash: 'hash-next' }), [done])
    const next = await importNow(w)
    expect(next.review.lines.map((l) => [l.group, l.reason])).toEqual([['completes', null]])
    expect(next.error).toBeNull()
    const t = await w.transactions.findById(id)
    expect(t).toMatchObject({ amount__from: eur(1515) })
    expect(t!.categories).toEqual([
      { category_id: GROCERIES, amount__from: eur(1500), amount__to: eur(1500) },
      { category_id: FEES, amount__from: eur(15), amount__to: eur(15) },
    ])
    const lines = await allLines(w)
    const completed = lines.find((l) => l.id !== row!.id)!
    expect(lines.find((l) => l.id === row!.id)).toMatchObject({
      state: 'replaced',
      replaced_by: completed.id,
    })
    expect(completed).toMatchObject({ state: 'imported', transaction_id: id })
    // The completed line takes the pending line's place: the fee part it holds as written is its.
    expect(completed.written).toMatchObject({
      amount__from: eur(1515),
      fee_part: { category_id: FEES, amount__from: eur(15) },
    })

    // Seen once more, nothing is offered again.
    await stage(w, csvFile({ id: CSV_FILE_2, name: 'next.csv', content_hash: 'hash-next' }), [done])
    const third = await importNow(w)
    expect(third.review.lines.map((l) => l.group)).toEqual(['seen'])
    expect(third.units).toEqual([])

    // A later export with another fee updates the fee part the line wrote.
    const refee = csv(0, started, -1500, 'Corner Shop', { fee: eur(20) })
    await stage(
      w,
      csvFile({
        id: asUuid('0194a000-0000-7000-8000-0000000000c9'),
        name: 'later.csv',
        content_hash: 'hash-later',
      }),
      [refee],
    )
    await w.staging.setChoices([
      {
        ref: refOf(asUuid('0194a000-0000-7000-8000-0000000000c9'), refee),
        choice: { ticked: true },
      },
    ])
    const fourth = await importNow(w)
    expect(fourth.review.lines.map((l) => [l.group, l.reason])).toEqual([['waits', 'changed']])
    expect(fourth.error).toBeNull()
    expect((await w.transactions.findById(id))!.categories).toEqual([
      { category_id: GROCERIES, amount__from: eur(1500), amount__to: eur(1500) },
      { category_id: FEES, amount__from: eur(20), amount__to: eur(20) },
    ])
  })

  it('a completed line and a PDF’s pending line of its hold go in with a plain Import', async () => {
    const started = '2026-11-07 18:30:20'
    await stage(w, csvFile(), [csv(0, started, -790, 'Corner Shop', { state: 'pending' })])
    const first = await importNow(w)
    const id = first.units[0]!.writes[0]!.id
    // The next CSV export has it completed; the account PDF, made earlier, still lists it pending.
    const done = csv(0, started, -810, 'Corner Shop')
    const held = pdf(0, '2026-11-07', -790, 'Corner Shop', { state: 'pending', balance: null })
    await stage(w, csvFile({ id: CSV_FILE_2, name: 'next.csv', content_hash: 'hash-next' }), [done])
    await stage(w, pdfFile(), [held])
    const next = await importNow(w)
    expect(next.error).toBeNull()
    expect(next.review.lines.map((l) => [l.group, l.merged.length])).toEqual([['completes', 1]])
    expect(await w.transactions.findById(id)).toMatchObject({ amount__from: eur(810) })
    const lines = await allLines(w)
    const completed = lines.find((l) => l.source === 'revolut-csv' && l.state !== 'replaced')!
    expect(completed).toMatchObject({ state: 'imported', transaction_id: id })
    // Both pending rows of the hold end replaced by the completed line.
    expect(
      lines
        .filter((l) => l.state === 'replaced')
        .map((l) => [l.source, l.transaction_id, l.replaced_by])
        .sort(),
    ).toEqual([
      ['revolut-csv', id, completed.id],
      ['revolut-pdf', id, completed.id],
    ])
    expect(await stagedRefs()).toEqual([])
  })

  it('two CSV exports staged together, one pending and one completed, make one transaction', async () => {
    const started = '2026-11-07 18:30:20'
    const held = csv(0, started, -790, 'Corner Shop', { state: 'pending' })
    const done = csv(0, started, -810, 'Corner Shop')
    await stage(w, csvFile(), [held])
    await stage(w, csvFile({ id: CSV_FILE_2, name: 'later.csv', content_hash: 'hash-later' }), [
      done,
    ])
    const { error } = await importNow(w)
    expect(error).toBeNull()
    expect(await count('transactions')).toBe(1)
    const lines = await allLines(w)
    const completed = lines.find((l) => l.state === 'imported')!
    expect(await w.transactions.findById(completed.transaction_id!)).toMatchObject({
      amount__from: eur(810),
    })
    expect(
      lines
        .filter((l) => l.id !== completed.id)
        .map((l) => [l.state, l.transaction_id, l.replaced_by]),
    ).toEqual([['replaced', completed.transaction_id, completed.id]])
    expect(await stagedRefs()).toEqual([])

    // The pending export dropped once more finds its line recorded, and adds nothing.
    await stage(w, csvFile(), [held])
    const again = await importNow(w)
    expect(again.review.lines.map((l) => l.group)).toEqual(['seen'])
    expect(again.units).toEqual([])
    expect(await count('transactions')).toBe(1)
  })

  it('the two legs of Pavel’s typed transfer go in together, onto his row', async () => {
    // He typed 50.00 from Revolut EUR to Joint EUR at 15:00; the Joint line reads 49.99, so the legs do not pair.
    const row = localExpense(-5000, '2026-11-07T15:00:00.000+01:00')
    const input = { ...row.input, account_id__to: JOINT }
    await w.transactions.writeBatch(
      [{ op: 'create', id: row.id, input }],
      [],
      '2026-11-07T15:01:00.000Z',
    )
    const out = pdf(
      0,
      '2026-11-07',
      -5000,
      'To Pavel Joint',
      { kind: 'transfer', balance: eur(40000) },
      { card: null },
    )
    const into = csv(0, '2026-11-07 15:00:30', 4999, 'From Pavel', {
      kind: 'transfer',
      type: 'Transfer',
    })
    await stage(w, pdfFile(), [out])
    await stage(
      w,
      csvFile({
        id: JOINT_FILE,
        name: 'joint.csv',
        content_hash: 'hash-joint',
        answers: { 'revolut-csv|Current|EUR|': { account_id: JOINT } },
      }),
      [into],
    )
    const { error, units } = await importNow(w)
    expect(error).toBeNull()
    expect(units).toHaveLength(1)
    const t = await w.transactions.findById(row.id)
    expect(t).toMatchObject({ transaction_at: wall('2026-11-07 15:00:30') })
    expect(t!.description__auto).toMatchObject({ text: 'To Pavel Joint', source: 'Revolut PDF' })
    expect(
      (await allLines(w)).map((l) => [l.account_id, l.state, l.transaction_id]).sort(),
    ).toEqual([
      [JOINT, 'joined', row.id],
      [REVOLUT, 'joined', row.id],
    ])
    expect(await count('transactions')).toBe(1)
  })

  it('two PDFs, one with the coffee pending and one with two such coffees completed, make two transactions', async () => {
    const EARLIER = asUuid('0194a000-0000-7000-8000-0000000000d2')
    const held = pdf(0, '2026-11-07', -350, 'Corner Shop', { state: 'pending', balance: null })
    await stage(w, pdfFile({ id: EARLIER, name: 'earlier.pdf', content_hash: 'hash-earlier' }), [
      held,
    ])
    await stage(w, pdfFile(), [
      pdf(0, '2026-11-07', -350, 'Corner Shop', { balance: eur(40000) }),
      pdf(1, '2026-11-08', -350, 'Corner Shop', { balance: eur(39650) }),
    ])
    const { error, review } = await importNow(w)
    expect(error).toBeNull()
    expect(review.lines.find((l) => l.ref === refOf(EARLIER, held))).toMatchObject({
      group: 'waits',
      reason: 'pending_completed',
    })
    expect(await count('transactions')).toBe(2)
    // The pending line waits in the review for Pavel to say which it is.
    expect(await stagedRefs()).toEqual([refOf(EARLIER, held)])

    // Rebuilt after that Import, it still waits: the two coffees are recorded now, both its candidates.
    const recorded = (await allLines(w))
      .filter((l) => l.source === 'revolut-pdf')
      .map((l) => l.id)
      .sort()
    const rebuilt = buildReview(await snapshotOf(w))
    const waiting = rebuilt.lines.find((l) => l.ref === refOf(EARLIER, held))!
    expect(waiting).toMatchObject({
      group: 'waits',
      reason: 'pending_completed',
      locked: true,
      proposal: null,
    })
    expect(
      waiting.choices
        .filter((c) => c.kind === 'completed_by')
        .map((c) => ('line_id' in c ? c.line_id : c.ref))
        .sort(),
    ).toEqual(recorded)
    // Neither Import selected nor Import all as is adds anything.
    const again = await importNow(w)
    expect(again.units).toEqual([])
    const s = await snapshotOf(w)
    expect(planCommit(buildReview(s), allAsIsRefs(buildReview(s)), 'import', s, STAMP)).toEqual([])
    expect(await count('transactions')).toBe(2)
    expect(await stagedRefs()).toEqual([refOf(EARLIER, held)])
  })

  it('an older export’s pending line, dropped after its completed line was imported, is recorded replaced by it', async () => {
    const started = '2026-11-07 18:30:20'
    const done = csv(0, started, -810, 'Corner Shop')
    await stage(w, csvFile({ id: CSV_FILE_2, name: 'later.csv', content_hash: 'hash-later' }), [
      done,
    ])
    const first = await importNow(w)
    const id = first.units[0]!.writes[0]!.id
    const [completed] = await allLines(w)
    // The older export, made while the payment was pending, is dropped alone.
    const held = csv(0, started, -790, 'Corner Shop', { state: 'pending' })
    await stage(w, csvFile(), [held])
    const next = await importNow(w)
    expect(next.error).toBeNull()
    expect(next.review.lines.map((l) => [l.group, l.proposal?.action])).toEqual([
      ['seen', 'replace'],
    ])
    expect(await count('transactions')).toBe(1)
    const pendingRow = (await allLines(w)).find((l) => l.id !== completed!.id)!
    expect(pendingRow).toMatchObject({
      state: 'replaced',
      transaction_id: id,
      replaced_by: completed!.id,
    })
    expect(pendingRow.decision?.records.map((r) => r.chosen)).toEqual([
      { outcome: 'replace', transaction_id: id, by: 'app' },
    ])
    expect(await stagedRefs()).toEqual([])

    // Dropped once more, it is seen before and adds nothing.
    await stage(w, csvFile(), [held])
    const third = await importNow(w)
    expect(third.review.lines.map((l) => l.group)).toEqual(['seen'])
    expect(third.units).toEqual([])
    expect(await count('transactions')).toBe(1)
  })

  it('a file’s completed line imported alone never completes its own pending line', async () => {
    // One PDF: yesterday's coffee completed and booked today, today's still pending. Pavel unticks today's.
    const yesterday = pdf(0, '2026-11-07', -350, 'Corner Shop', { balance: eur(40000) })
    const today = pdf(1, '2026-11-07', -350, 'Corner Shop', { state: 'pending', balance: null })
    await stage(w, pdfFile(), [yesterday, today])
    await w.staging.setChoices([{ ref: refOf(PDF_FILE, today), choice: { ticked: false } }])
    const first = await importNow(w)
    expect(first.error).toBeNull()
    expect(await count('transactions')).toBe(1)
    // Rebuilt, today's line is still a payment of its own; Pavel ticks it this time.
    await w.staging.setChoices([{ ref: refOf(PDF_FILE, today), choice: { ticked: true } }])
    const next = await importNow(w)
    expect(next.review.lines.map((l) => [l.ref, l.group, l.proposal?.action])).toEqual([
      [refOf(PDF_FILE, today), 'new', 'create'],
    ])
    expect(await count('transactions')).toBe(2)
    const own = (await allLines(w)).find((l) => l.state !== 'imported')!
    expect(own).toMatchObject({ state: 'pending', replaced_by: null })
    expect(own.transaction_id).not.toBe(first.units[0]!.writes[0]!.id)
  })

  it('a file’s completed line written before a later batch failed never completes its own pending line', async () => {
    const yesterday = pdf(0, '2026-11-07', -350, 'Corner Shop', { balance: eur(40000) })
    const tools = pdf(1, '2026-11-07', -2000, 'Hardware', { balance: eur(38000) })
    const today = pdf(2, '2026-11-07', -350, 'Corner Shop', { state: 'pending', balance: null })
    await stage(w, pdfFile(), [yesterday, tools, today])
    const p = await planned(w)
    expect(p.units.map((u) => u.refs[0])).toEqual([
      refOf(PDF_FILE, yesterday),
      refOf(PDF_FILE, tools),
      refOf(PDF_FILE, today),
    ])
    // The second batch names a category deleted after the review: it fails, and today's line stays staged.
    await w.tags.softDelete(HOUSEHOLD)
    const failed = await writeCommit(w.deps, p.units, p.extras, p.stamp, 'review', { maxBatch: 1 })
    expect(failed.error).not.toBeNull()
    expect(failed.written).toEqual([p.units[0]])
    await w.tags.restore(HOUSEHOLD)
    // The retry makes today's coffee a payment of its own.
    const retry = await importNow(w)
    expect(retry.review.lines.find((l) => l.ref === refOf(PDF_FILE, today))).toMatchObject({
      group: 'new',
      proposal: { action: 'create' },
    })
    expect(retry.error).toBeNull()
    expect(await count('transactions')).toBe(3)
    expect(
      (await allLines(w)).filter((l) => l.state === 'pending').map((l) => l.replaced_by),
    ).toEqual([null])
  })

  it('a completed line seen again in the pending line’s own file, once it has left, never completes it', async () => {
    // An earlier PDF had yesterday's coffee; a later one lists it again, and today's still pending.
    const yesterday = pdf(0, '2026-11-07', -350, 'Corner Shop', { balance: eur(40000) })
    const today = pdf(1, '2026-11-07', -350, 'Corner Shop', { state: 'pending', balance: null })
    const EARLY = asUuid('0194a000-0000-7000-8000-0000000000d3')
    await stage(w, pdfFile({ id: EARLY, name: 'early.pdf', content_hash: 'hash-early' }), [
      yesterday,
    ])
    await importNow(w)
    await stage(w, pdfFile(), [yesterday, today])
    await w.staging.setChoices([{ ref: refOf(PDF_FILE, today), choice: { ticked: false } }])
    const second = await importNow(w)
    expect(second.review.lines.map((l) => [l.ref, l.group])).toEqual([
      [refOf(PDF_FILE, today), 'new'],
      [refOf(PDF_FILE, yesterday), 'seen'],
    ])
    expect(await stagedRefs()).toEqual([refOf(PDF_FILE, today)])
    // Its file's seen line has left; today's line is still a payment of its own.
    const rebuilt = buildReview(await snapshotOf(w))
    expect(rebuilt.lines.map((l) => [l.ref, l.group, l.proposal?.action])).toEqual([
      [refOf(PDF_FILE, today), 'new', 'create'],
    ])
  })

  it('a ticked changed line and its bridged PDF line go in together', async () => {
    const at = '2026-11-07 13:04:10'
    const fields = { completed: '2026-11-08 09:00:00', balance: eur(50000) }
    await stage(w, csvFile(), [csv(0, at, -1478, 'Corner Shop', { ...fields, fee: eur(10) })])
    const first = await importNow(w)
    const id = first.units[0]!.writes[0]!.id
    // A later export with a fee of 0.15, and the account PDF of the same payment, paid in dollars.
    const changed = csv(0, at, -1478, 'Corner Shop', { ...fields, fee: eur(15) })
    const booked = pdf(
      0,
      '2026-11-08',
      -1493,
      'Corner Shop',
      { balance: eur(50000) },
      { purchase: usd(-1700), city: 'Yerevan', fee: eur(15) },
    )
    await stage(w, csvFile({ id: CSV_FILE_2, name: 'next.csv', content_hash: 'hash-next' }), [
      changed,
    ])
    await stage(w, pdfFile(), [booked])
    await w.staging.setChoices([{ ref: refOf(CSV_FILE_2, changed), choice: { ticked: true } }])
    const next = await importNow(w)
    expect(next.error).toBeNull()
    const t = await w.transactions.findById(id)
    expect(t).toMatchObject({ amount__from: eur(1493), amount__to: usd(1700) })
    expect(t!.categories).toEqual([
      { category_id: GROCERIES, amount__from: eur(1478), amount__to: usd(1700) },
      { category_id: FEES, amount__from: eur(15), amount__to: usd(0) },
    ])
    expect(t!.description__auto).toMatchObject({ paid: '-17.00 USD', at: 'Yerevan' })
    const lines = await allLines(w)
    expect(lines.map((l) => [l.source, l.state, l.transaction_id]).sort()).toEqual([
      ['revolut-csv', 'imported', id],
      ['revolut-pdf', 'joined', id],
    ])
    expect(await stagedRefs()).toEqual([])
  })

  it('a refused batch keeps the earlier batches and stages the rest', async () => {
    const lines = [
      csv(0, '2026-11-07 10:00:00', -1000, 'Corner Shop'),
      csv(1, '2026-11-07 11:00:00', -2000, 'Hardware'),
      csv(2, '2026-11-07 12:00:00', -3000, 'Corner Shop'),
    ]
    await stage(w, csvFile(), lines)
    const p = await planned(w)
    expect(p.units).toHaveLength(3)
    // The second names a category deleted after the review.
    await w.tags.softDelete(HOUSEHOLD)
    const { written, error } = await writeCommit(w.deps, p.units, p.extras, p.stamp, 'review', {
      maxBatch: 1,
    })
    expect(error).not.toBeNull()
    expect(written).toEqual([p.units[0]])
    expect(await count('transactions')).toBe(1)
    const recorded = await allLines(w)
    expect(recorded.map((l) => [l.id, l.transaction_id])).toEqual([
      [p.units[0]!.records[0]!.id, p.units[0]!.writes[0]!.id],
    ])
    expect(await stagedRefs()).toEqual(
      [refOf(CSV_FILE, lines[1]!), refOf(CSV_FILE, lines[2]!)].sort(),
    )
  })

  it('a failure after the main write leaves the lines staged, and a repeated commit adds nothing', async () => {
    const lines = [
      csv(0, '2026-11-07 10:00:00', -1000, 'Corner Shop'),
      csv(1, '2026-11-07 11:00:00', -2000, 'Hardware'),
    ]
    await stage(w, csvFile(), lines)
    const p = await planned(w)
    const flaky = Object.create(w.staging) as typeof w.staging
    let throws = 1
    flaky.removeLinesIn = async (tx, refs) => {
      if (throws-- > 0) throw new Error('the tab closed')
      return w.staging.removeLinesIn(tx, refs)
    }
    const failed = await writeCommit(
      { ...w.deps, staging: flaky },
      p.units,
      p.extras,
      p.stamp,
      'review',
    )
    expect(failed.error?.message).toBe('the tab closed')
    expect(failed.written).toEqual(p.units)
    expect(await count('transactions')).toBe(2)
    expect((await allLines(w)).map((l) => l.state)).toEqual(['imported', 'imported'])
    expect(await stagedRefs()).toEqual(lines.map((l) => refOf(CSV_FILE, l)).sort())

    // Rebuilt, the review shows them as seen before; committing again creates nothing.
    const again = await importNow(w)
    expect(lineGroups(again.review)).toEqual(lines.map((l) => [refOf(CSV_FILE, l), 'seen']))
    expect(again.units).toEqual([])
    expect(again.error).toBeNull()
    expect(await count('transactions')).toBe(2)
    expect(await stagedRefs()).toEqual([])
  })

  it('saves the staged rules and creates each new tag once', async () => {
    // A rule staged with a category since merged into Groceries, and two lines whose shop Pavel
    // asked to make as a merchant with them.
    const OLD = asShortId('catOldFood01')
    await seedTag(w.db, {
      id: OLD,
      kind: 'category',
      name: 'Old food',
      mergedIntoId: GROCERIES,
      created: STAMP,
      updated: STAMP,
    })
    const staged: ImportRuleInput = {
      source: 'revolut-csv',
      account_id: REVOLUT,
      pattern: { type: 'text', text: 'Bakery', prefix: false, kind: null, sign: null },
      outcome: { category_id: OLD },
    }
    await w.rules.saveIn(w.db, [KNOWS], '2026-10-01T09:00:00.000Z')
    await w.staging.setValue('rules', [staged])
    const a = csv(0, '2026-11-07 10:00:00', -1000, 'Nobody Knows')
    const b = csv(1, '2026-11-07 11:00:00', -2000, 'Nobody Knows')
    await stage(w, csvFile(), [a, b])
    const made = { ticked: true, create_merchant: true } as const
    await w.staging.setChoices([a, b].map((l) => ({ ref: refOf(CSV_FILE, l), choice: made })))
    const shop = buildReview(await snapshotOf(w)).new_tags.find((t) => t.name === 'Nobody Knows')!
    expect(shop).toMatchObject({ kind: 'merchant' })
    await w.staging.setValue<StagedTag[]>('new_tags', [shop])
    const { units, error } = await importNow(w, { maxBatch: 1 })
    expect(error).toBeNull()
    expect(units.map((u) => u.newTags.map((t) => t.id))).toEqual([[shop.id], [shop.id]])
    expect(
      (await w.tags.list('merchant')).filter((t) => t.name === 'Nobody Knows').map((t) => t.id),
    ).toEqual([shop.id])
    const saved = (await w.rules.list()).find(
      (r) => r.pattern.type === 'text' && r.pattern.text === 'Bakery',
    )
    expect(saved?.outcome).toEqual({ category_id: GROCERIES })
    expect(await w.staging.value('rules')).toBeNull()

    // Committed again with the same tag staged, a tag the table holds is not made twice.
    const c = csv(2, '2026-11-07 12:00:00', -3000, 'Nobody Knows')
    await stage(w, csvFile({ id: CSV_FILE_2, name: 'second.csv', content_hash: 'hash-2' }), [c])
    await w.staging.setChoices([{ ref: refOf(CSV_FILE_2, c), choice: made }])
    const next = await importNow(w)
    expect(next.error).toBeNull()
    expect(next.units[0]!.writes[0]).toMatchObject({ input: { merchant_id: shop.id } })
    expect(
      (await w.tags.list('merchant')).filter((t) => t.name === 'Nobody Knows').map((t) => t.id),
    ).toEqual([shop.id])
  })

  it('makes a kept edit’s new category under its new parent', async () => {
    const line = csv(0, '2026-11-07 10:00:00', -1000, 'Corner Shop')
    await stage(w, csvFile(), [line])
    const ref = refOf(CSV_FILE, line)
    const planned0 = buildReview(await snapshotOf(w)).lines[0]!.proposal as {
      input: TransactionCreateInput
    }
    const parent = {
      id: asShortId('newParent001'),
      input: { kind: 'category' as const, name: 'Hobbies' },
    }
    const child = {
      id: asShortId('newChild0001'),
      input: { kind: 'category' as const, name: 'Paint', parent_id: parent.id },
    }
    const amount = eur(1000)
    const edit = {
      input: {
        ...planned0.input,
        categories: [{ category_id: child.id, amount__from: amount, amount__to: amount }],
      },
      newTags: [child, parent],
    }
    await w.staging.setChoices([{ ref, choice: { edit } }])
    const { error, units } = await importNow(w)
    expect(error).toBeNull()
    expect((await w.tags.findById(child.id))?.parent_id).toBe(parent.id)
    expect(
      (await w.transactions.findById(units[0]!.writes[0]!.id))?.categories[0]?.category_id,
    ).toBe(child.id)
  })

  it('stamps every row of one import alike', async () => {
    const lines = [
      csv(0, '2026-11-07 10:00:00', -1000, 'Corner Shop'),
      csv(1, '2026-11-07 11:00:00', -2000, 'Nobody Knows'),
      csv(2, '2026-11-07 12:00:00', -3000, 'Hardware'),
    ]
    await stage(w, csvFile(), lines)
    await w.staging.setChoices([
      { ref: refOf(CSV_FILE, lines[1]!), choice: { ticked: true, create_merchant: true } },
    ])
    await w.rules.saveIn(w.db, [KNOWS], '2026-10-01T09:00:00.000Z')
    await w.staging.setValue('rules', [CORNER])
    const { error, units } = await importNow(w, { maxBatch: 1 })
    expect(error).toBeNull()
    expect(units).toHaveLength(3)
    const stamps = async (table: string) =>
      (
        await w.db.exec<{ c: string; u: string }>(
          `SELECT created_at_utc AS c, updated_at_utc AS u FROM ${table}`,
        )
      ).flatMap((r) => [r.c, r.u])
    expect(new Set(await stamps('transactions'))).toEqual(new Set([STAMP]))
    expect(new Set(await stamps('import_lines'))).toEqual(new Set([STAMP]))
    expect(new Set(await stamps("tags WHERE name = 'Nobody Knows'"))).toEqual(new Set([STAMP]))
    expect(
      (await w.rules.list()).find(
        (r) => r.pattern.type === 'text' && r.pattern.text === 'Corner Shop',
      )?.updated_at_utc,
    ).toEqual(new Date(STAMP))
    expect((await w.staging.keptFiles())[0]!.imported_at).toEqual(new Date(STAMP))
  })

  it('a commit missing a line’s import lines in extras.left is refused before anything is written', async () => {
    // A line imported earlier is seen again (it leaves unrecorded); a new line goes in.
    const seen = csv(0, '2026-11-07 10:00:00', -1000, 'Corner Shop')
    const fresh = csv(1, '2026-11-07 11:00:00', -2000, 'Hardware')
    await stage(w, csvFile(), [seen])
    await importNow(w)
    await stage(w, csvFile({ id: CSV_FILE_2, name: 'second.csv', content_hash: 'hash-2' }), [
      seen,
      fresh,
    ])
    const p = await planned(w)
    const freshRef = refOf(CSV_FILE_2, fresh)
    const seenRef = refOf(CSV_FILE_2, seen)
    expect(p.units.flatMap((u) => u.refs)).toEqual([freshRef])
    expect(p.extras.leaving).toEqual([seenRef])
    const state = async () => ({
      transactions: await count('transactions'),
      lines: (await allLines(w)).map((l) => l.id).sort(),
      staged: await stagedRefs(),
      files: (await w.staging.files()).map((f) => [f.id, f.left_lines]),
      kept: (await w.staging.keptFiles()).map((f) => [f.id, f.imported_at]),
    })
    const before = await state()
    // No map at all, and a map that forgets the leaving line: each refused, naming the first line it lacks.
    for (const [left, missing] of [
      [{}, freshRef],
      [{ [freshRef]: p.extras.left[freshRef]! }, seenRef],
    ] as const) {
      const refused = await writeCommit(w.deps, p.units, { ...p.extras, left }, p.stamp, 'review')
      expect(refused.written).toEqual([])
      expect(refused.error?.message).toContain(missing)
      expect(await state()).toEqual(before)
    }
    // The full map from leftAs goes through.
    const done = await writeCommit(w.deps, p.units, p.extras, p.stamp, 'review')
    expect(done.error).toBeNull()
    expect(done.written).toEqual(p.units)
    expect(await count('transactions')).toBe(before.transactions + 1)
    expect(await stagedRefs()).toEqual([])
  })

  it('a commit of its own lines marks no other file, as a commit of the whole review does', async () => {
    const a = csv(0, '2026-11-07 10:00:00', -1000, 'Corner Shop')
    const b = csv(1, '2026-11-07 11:00:00', -2000, 'Hardware')
    await stage(w, csvFile(), [a, b])
    // A file no reader could read: in the review with no line, never imported.
    const unreadable = csvFile({
      id: asUuid('0194a000-0000-7000-8000-0000000000f9'),
      name: 'bad.csv',
      format: 'unknown',
      content_hash: 'hash-bad',
      note: 'Not readable',
      answers: {},
    })
    await stage(w, unreadable, [])
    const markerOf = async (id: string) =>
      (await w.staging.keptFiles()).find((f) => f.id === id)!.imported_at
    const own = await planned(w, () => [refOf(CSV_FILE, a)])
    const committed = own.units.flatMap((u) => u.refs)
    const lines = await writeCommit(
      w.deps,
      own.units,
      { rules: [], leaving: [], left: leftAs(own.s, committed) },
      own.stamp,
      'lines',
    )
    expect(lines.error).toBeNull()
    expect(await markerOf(CSV_FILE)).not.toBeNull()
    expect(await markerOf(unreadable.id)).toBeNull()
    expect((await w.staging.files()).map((f) => f.id)).toContain(unreadable.id)
    // Import selected reads the whole review: the file with no line is marked and leaves it.
    const all = await planned(w)
    expect((await writeCommit(w.deps, all.units, all.extras, all.stamp, 'review')).error).toBeNull()
    expect(await markerOf(unreadable.id)).not.toBeNull()
    expect((await w.staging.files()).map((f) => f.id)).not.toContain(unreadable.id)
  })

  it('Ignore selected keeps its lines staged, unticked, recorded as ignored, and kept as they were for Undo', async () => {
    const a = csv(0, '2026-11-07 10:00:00', -1000, 'Corner Shop')
    const b = csv(1, '2026-11-07 11:00:00', -2000, 'Hardware')
    await stage(w, csvFile(), [a, b])
    const ref = refOf(CSV_FILE, a)
    await w.staging.setChoices([{ ref, choice: { ticked: true, create_merchant: true } }])
    const s = await snapshotOf(w)
    const units = planCommit(buildReview(s), [ref], 'ignore', s, STAMP)
    const done = await writeCommit(
      w.deps,
      units,
      { rules: [], leaving: [], left: leftAs(s, [ref]) },
      STAMP,
      'ignored',
    )
    expect(done.error).toBeNull()
    expect((await allLines(w)).map((l) => [l.state, l.transaction_id])).toEqual([['skipped', null]])
    // Still staged, unticked (never ticked again by a default) and the rest of its choice kept.
    expect(await stagedRefs()).toEqual([ref, refOf(CSV_FILE, b)].sort())
    expect((await w.staging.lines()).find((l) => l.ref === ref)!.choice).toEqual({
      ticked: false,
      create_merchant: true,
    })
    // The record keeps it as it was.
    expect((await w.staging.lastCommit())!.lines.map((l) => [l.ref, l.choice])).toEqual([
      [ref, { ticked: true, create_merchant: true }],
    ])
    // The review shows it under Seen before, ignored earlier, unticked.
    const line = buildReview(await snapshotOf(w)).lines.find((l) => l.ref === ref)
    expect(line).toMatchObject({ group: 'seen', why: 'Ignored earlier.', ticked: false })
  })

  it('a commit of its own lines given lines not offered is refused before anything is written', async () => {
    const a = csv(0, '2026-11-07 10:00:00', -1000, 'Corner Shop')
    const zero = csv(1, '2026-11-07 11:00:00', 0, 'Closing transaction')
    await stage(w, csvFile(), [a, zero])
    const p = await planned(w)
    expect(p.extras.leaving).toEqual([refOf(CSV_FILE, zero)])
    const { written, error } = await writeCommit(w.deps, p.units, p.extras, p.stamp, 'lines')
    expect(written).toEqual([])
    expect(error?.message).toBe('A commit of its own lines takes no other line out of the review.')
    expect(await count('transactions')).toBe(0)
    expect(await stagedRefs()).toEqual([refOf(CSV_FILE, a), refOf(CSV_FILE, zero)].sort())
  })

  it('an add onto a row deleted after the review is refused and its line stays staged', async () => {
    const row = localExpense(-1478, '2026-11-07T18:30:00.000+01:00')
    await w.transactions.writeBatch(
      [{ op: 'create', id: row.id, input: row.input }],
      [],
      '2026-11-07T18:31:00.000Z',
    )
    const adds = csv(0, '2026-11-07 18:30:20', -1478, 'Corner Shop')
    const fresh = csv(1, '2026-11-07 20:00:00', -500, 'Corner Shop')
    await stage(w, csvFile(), [adds, fresh])
    const p = await planned(w)
    const unitOf = (line: typeof adds) =>
      p.units.find((u) => u.refs.includes(refOf(CSV_FILE, line)))!
    expect([unitOf(adds).outcome, unitOf(fresh).outcome]).toEqual(['added', 'created'])
    // Both in one batch: the refusal is the unit's, never the batch's.
    expect(p.units).toHaveLength(2)
    await w.transactions.softDelete(row.id)
    const [tombstone] = await w.db.exec('SELECT * FROM transactions WHERE id = ?', [row.id])
    const { written, error } = await writeCommit(w.deps, p.units, p.extras, p.stamp, 'review')
    expect(error).toBeNull()
    expect(written).toEqual([unitOf(fresh)])
    // The tombstone is never patched.
    expect((await w.db.exec('SELECT * FROM transactions WHERE id = ?', [row.id]))[0]).toEqual(
      tombstone,
    )
    expect((await allLines(w)).map((l) => l.transaction_id)).toEqual([unitOf(fresh).writes[0]!.id])
    expect(await stagedRefs()).toEqual([refOf(CSV_FILE, adds)])
    // For the next review its line is new again: the deleted row is no longer there to add to.
    const next = buildReview(await snapshotOf(w))
    expect(next.lines.map((l) => [l.ref, l.group, l.proposal?.action])).toEqual([
      [refOf(CSV_FILE, adds), 'new', 'create'],
    ])
  })
})

describe('writeCommit: the legs of a transfer Pavel typed, each on its own side', () => {
  const JOINT_CSV = csvFile({
    id: JOINT_FILE,
    name: 'joint.csv',
    content_hash: 'hash-joint',
    answers: { 'revolut-csv|Current|EUR|': { account_id: JOINT } },
  })
  /** Pavel's transfer of 50.00 from Revolut EUR to Joint EUR, typed at 15:00, in Own moves; both accounts start at 0. */
  async function typedTransfer() {
    const amount = eur(5000)
    const id = newId()
    const input: TransactionCreateInput = {
      ...localExpense(-5000, '2026-11-07T15:00:00.000+01:00').input,
      account_id__to: JOINT,
      categories: [{ category_id: OWN_MOVES, amount__from: amount, amount__to: amount }],
    }
    await w.transactions.writeBatch([{ op: 'create', id, input }], [], '2026-11-07T15:01:00.000Z')
    return id
  }
  /** The account's cached balance in cents: what its rows moved it by. */
  const balance = async (account: string) =>
    (
      await w.db.exec<{ v: number; s: number }>(
        'SELECT balance_value AS v, balance_scale AS s FROM accounts WHERE id = ?',
        [account],
      )
    ).map((r) => r.v * 10 ** (2 - r.s))[0]
  const outLeg = (cents: number, fee: number) =>
    csv(0, '2026-11-07 15:00:20', cents, 'To Pavel Joint', {
      kind: 'transfer',
      type: 'Transfer',
      fee: eur(fee),
    })
  const inLeg = (cents: number) =>
    csv(0, '2026-11-07 15:00:20', cents, 'From Pavel', { kind: 'transfer', type: 'Transfer' })

  it('the two legs of one move, paired, add to his typed transfer: one transaction afterwards', async () => {
    const id = await typedTransfer()
    // Out −50.00 and in +50.00 at the same second: the import pairs them.
    const out = csv(0, '2026-11-07 15:00:20', -5000, 'To Pavel Joint', {
      kind: 'transfer',
      type: 'Transfer',
    })
    await stage(w, csvFile(), [out])
    await stage(w, JOINT_CSV, [inLeg(5000)])
    const { error, units, review } = await importNow(w)
    expect(error).toBeNull()
    expect(review.lines.map((l) => [l.group, l.refs.length, l.proposal?.action])).toEqual([
      ['adds', 2, 'add'],
    ])
    expect(units.map((u) => u.outcome)).toEqual(['pair'])
    expect(await count('transactions')).toBe(1)
    const t = await w.transactions.findById(id)
    expect(t).toMatchObject({
      transaction_at: wall('2026-11-07 15:00:20'),
      amount__from: eur(5000),
      amount__to: eur(5000),
    })
    expect(t!.description__auto).toMatchObject({ text: 'To Pavel Joint' })
    expect(
      (await allLines(w)).map((l) => [l.account_id, l.state, l.transaction_id]).sort(),
    ).toEqual([
      [JOINT, 'joined', id],
      [REVOLUT, 'joined', id],
    ])
    expect(await balance(REVOLUT)).toBe(-5000)
    expect(await balance(JOINT)).toBe(5000)
    // Both files dropped again: seen before, nothing more.
    await stage(w, csvFile(), [out])
    await stage(w, JOINT_CSV, [inLeg(5000)])
    const again = await importNow(w)
    expect(again.review.lines.map((l) => l.group)).toEqual(['seen', 'seen'])
    expect(again.units).toEqual([])
    expect(await count('transactions')).toBe(1)
  })

  it('a transfer the import made from one pending line follows the line when it completes: both balances', async () => {
    // A transfer naming Joint's card: the import makes it a transfer from this line alone.
    const toJoint: ImportRuleInput = {
      source: null,
      account_id: null,
      pattern: { type: 'identifier', identifier: '****5678' },
      outcome: { account_id: JOINT },
    }
    await w.rules.saveIn(w.db, [toJoint], '2026-10-01T09:00:00.000Z')
    const started = '2026-11-07 15:00:20'
    const pending = csv(0, started, -5000, 'Transfer to ****5678', {
      kind: 'transfer',
      type: 'Transfer',
      state: 'pending',
    })
    await stage(w, csvFile(), [pending])
    await w.staging.setChoices([{ ref: refOf(CSV_FILE, pending), choice: { ticked: true } }])
    const first = await importNow(w)
    expect(first.error).toBeNull()
    const id = first.units[0]!.writes[0]!.id
    expect(await w.transactions.findById(id)).toMatchObject({
      account_id__to: JOINT,
      amount__from: eur(5000),
      amount__to: eur(5000),
    })
    // Completed at 52.00 with a 0.30 fee.
    const done = csv(0, started, -5200, 'Transfer to ****5678', {
      kind: 'transfer',
      type: 'Transfer',
      fee: eur(30),
    })
    await stage(w, csvFile({ id: CSV_FILE_2, name: 'next.csv', content_hash: 'hash-next' }), [done])
    const next = await importNow(w)
    expect(next.error).toBeNull()
    expect(next.review.lines.map((l) => l.group)).toEqual(['completes'])
    expect(await w.transactions.findById(id)).toMatchObject({
      amount__from: eur(5230),
      amount__to: eur(5200),
    })
    expect(await balance(REVOLUT)).toBe(-5230)
    expect(await balance(JOINT)).toBe(5200)
  })

  // ---- R1 fix round 1: a far line of its own bounds its side ----
  const STARTED = '2026-11-07 15:00:20'
  const TO_JOINT: ImportRuleInput = {
    source: null,
    account_id: null,
    pattern: { type: 'identifier', identifier: '****5678' },
    outcome: { account_id: JOINT },
  }
  const viaCard = (cents: number, over: Partial<ParsedLine> = {}) =>
    csv(0, STARTED, cents, 'Transfer to ****5678', { kind: 'transfer', type: 'Transfer', ...over })
  const fromPavel = () =>
    csv(0, STARTED, 5000, 'From Pavel', { kind: 'transfer', type: 'Transfer' })
  const NEXT = csvFile({ id: CSV_FILE_2, name: 'next.csv', content_hash: 'hash-next' })
  /** A ticked pending −50.00 line naming Joint's card: the import makes it a transfer to Joint by itself. */
  async function transferFromOneLine() {
    await w.rules.saveIn(w.db, [TO_JOINT], '2026-10-01T09:00:00.000Z')
    const pending = viaCard(-5000, { state: 'pending' })
    await stage(w, csvFile(), [pending])
    await w.staging.setChoices([{ ref: refOf(CSV_FILE, pending), choice: { ticked: true } }])
    const first = await importNow(w)
    expect(first.error).toBeNull()
    return first.units[0]!.writes[0]!.id
  }
  /** Plans and writes an Import over the snapshot with `over` (what the store would read besides). */
  async function importWith(over: Partial<ReviewSnapshot>) {
    const s = await snapshotOf(w, over)
    const review = buildReview(s)
    const units = planCommit(review, tickedRefs(review), 'import', s, STAMP)
    const leaving = leavingRefs(
      review,
      s,
      units.flatMap((u) => u.refs),
    )
    const left = leftAs(s, [...units.flatMap((u) => u.refs), ...leaving])
    return {
      review,
      units,
      ...(await writeCommit(w.deps, units, { rules: [], leaving, left }, STAMP, 'review')),
    }
  }

  it("C3: Joint's own line added later bounds its side: the completion moves Revolut's only", async () => {
    const id = await transferFromOneLine()
    await stage(w, JOINT_CSV, [fromPavel()])
    const joined = await importNow(w)
    expect(joined.error).toBeNull()
    expect((await allLines(w)).find((l) => l.account_id === JOINT)).toMatchObject({
      state: 'joined',
      transaction_id: id,
    })
    await stage(w, NEXT, [viaCard(-5200, { fee: eur(30) })])
    const next = await importNow(w)
    expect(next.error).toBeNull()
    expect(await w.transactions.findById(id)).toMatchObject({
      amount__from: eur(5230),
      amount__to: eur(5000),
    })
    expect(await balance(REVOLUT)).toBe(-5230)
    expect(await balance(JOINT)).toBe(5000)
  })

  it("C3 in one Import: Joint's own line staged beside the completion bounds its side, one write", async () => {
    const id = await transferFromOneLine()
    await stage(w, JOINT_CSV, [fromPavel()])
    await stage(w, NEXT, [viaCard(-5200, { fee: eur(30) })])
    const { error, units, review } = await importNow(w)
    expect(error).toBeNull()
    // Each previews the one write: Joint's side as its own line has it.
    for (const l of review.lines)
      expect(l.preview).toMatchObject({ amount__from: eur(5230), amount__to: eur(5000) })
    expect(units).toHaveLength(1)
    expect(await w.transactions.findById(id)).toMatchObject({
      amount__from: eur(5230),
      amount__to: eur(5000),
    })
    expect(await balance(REVOLUT)).toBe(-5230)
    expect(await balance(JOINT)).toBe(5000)
  })

  it("a far line that only waits as a suggested transfer does not bound: the completion's far side follows", async () => {
    const id = await transferFromOneLine()
    // Joint's line three days later: it only waits, proposing this transfer, and may be unrelated.
    const later = csv(0, '2026-11-10 15:00:20', 5000, 'From Pavel', {
      kind: 'transfer',
      type: 'Transfer',
    })
    await stage(w, JOINT_CSV, [later])
    await stage(w, NEXT, [viaCard(-5200, { fee: eur(30) })])
    const { error, review } = await importNow(w)
    expect(error).toBeNull()
    expect(review.lines.find((l) => l.ref === refOf(JOINT_FILE, later))).toMatchObject({
      group: 'waits',
      reason: 'transfer_suggested',
      ticked: false,
      proposal: { action: 'add', transaction_id: id },
    })
    expect(await w.transactions.findById(id)).toMatchObject({
      amount__from: eur(5230),
      amount__to: eur(5200),
    })
    expect(await balance(REVOLUT)).toBe(-5230)
    expect(await balance(JOINT)).toBe(5200)
  })

  it("C4: a lone leg's line made the expense a transfer and bounds its side when the first line completes", async () => {
    // The pending out line alone: an expense.
    const pending = csv(0, STARTED, -5000, 'To Pavel Joint', {
      kind: 'transfer',
      type: 'Transfer',
      state: 'pending',
    })
    await stage(w, csvFile(), [pending])
    await w.staging.setChoices([{ ref: refOf(CSV_FILE, pending), choice: { ticked: true } }])
    // An expense needs a category (MTKR-291): the text gives it one.
    const joint = { ...KNOWS, pattern: { ...KNOWS.pattern, text: 'To Pavel Joint' } }
    await w.rules.saveIn(w.db, [joint], '2026-10-01T09:00:00.000Z')
    const first = await importNow(w)
    expect(first.error).toBeNull()
    const id = first.units[0]!.writes[0]!.id
    // Joint's line arrives: the other side of that expense, ticked.
    const into = fromPavel()
    await stage(w, JOINT_CSV, [into])
    await w.staging.setChoices([{ ref: refOf(JOINT_FILE, into), choice: { ticked: true } }])
    const loneLegs = [
      { transaction: (await w.transactions.findById(id))!, line: (await allLines(w))[0]! },
    ]
    const linking = await importWith({ loneLegs })
    expect(linking.error).toBeNull()
    expect(linking.review.lines.map((l) => [l.group, l.reason])).toEqual([['waits', 'lone_leg']])
    expect(await w.transactions.findById(id)).toMatchObject({
      account_id__to: JOINT,
      amount__to: eur(5000),
    })
    // The completed out line goes in by default.
    await stage(w, NEXT, [
      csv(0, STARTED, -5200, 'To Pavel Joint', {
        kind: 'transfer',
        type: 'Transfer',
        fee: eur(30),
      }),
    ])
    const next = await importNow(w)
    expect(next.error).toBeNull()
    expect(await w.transactions.findById(id)).toMatchObject({
      amount__from: eur(5230),
      amount__to: eur(5000),
    })
    expect(await balance(REVOLUT)).toBe(-5230)
    expect(await balance(JOINT)).toBe(5000)
  })

  it("C8: his typed transfer's pending out leg completes beside Joint's line: one transaction", async () => {
    for (const rule of [true, false]) {
      await closeWorld(w)
      w = await newWorld()
      if (rule) {
        const categorised: ImportRuleInput = {
          ...CORNER,
          pattern: { type: 'text', text: 'From Pavel', prefix: false, kind: null, sign: null },
          outcome: { category_id: OWN_MOVES },
        }
        await w.rules.saveIn(w.db, [categorised], '2026-10-01T09:00:00.000Z')
      }
      const id = await typedTransfer()
      const pending = outLeg(-5000, 0)
      await stage(w, csvFile(), [{ ...pending, state: 'pending', completed: null, balance: null }])
      const first = await importNow(w)
      expect(first.error).toBeNull()
      expect((await allLines(w)).map((l) => [l.state, l.transaction_id])).toEqual([['joined', id]])
      // The completed out line and Joint's line, dropped together.
      await stage(w, NEXT, [outLeg(-5000, 30)])
      await stage(w, JOINT_CSV, [inLeg(5000)])
      const { error, units } = await importNow(w)
      expect(error).toBeNull()
      expect(units).toHaveLength(1)
      expect(await count('transactions')).toBe(1)
      expect(await balance(REVOLUT)).toBe(-5030)
      expect(await balance(JOINT)).toBe(5000)
    }
  })

  it('a fee on the out leg stays on the side money leaves: each account moves by its own bank line', async () => {
    const id = await typedTransfer()
    // Out −50.30 (50.00 and a 0.30 fee), in +50.00: they do not pair, and each adds to his row.
    await stage(w, csvFile(), [outLeg(-5000, 30)])
    await stage(w, JOINT_CSV, [inLeg(5000)])
    const { error, units } = await importNow(w)
    expect(error).toBeNull()
    expect(units).toHaveLength(1)
    expect(await balance(REVOLUT)).toBe(-5030)
    expect(await balance(JOINT)).toBe(5000)
    const t = await w.transactions.findById(id)
    expect(t).toMatchObject({ amount__from: eur(5030), amount__to: eur(5000) })
    // The fee part is on the from side only; the difference between the sides is the transfer's cost.
    expect(t!.categories).toEqual([
      { category_id: OWN_MOVES, amount__from: eur(5000), amount__to: eur(5000) },
      { category_id: FEES, amount__from: eur(30), amount__to: eur(0) },
    ])
    // Each leg wrote only its own side.
    const written = new Map((await allLines(w)).map((l) => [l.account_id, l.written]))
    expect(written.get(REVOLUT)).toMatchObject({
      amount__from: eur(5030),
      fee_part: { category_id: FEES, amount__from: eur(30), amount__to: eur(0) },
    })
    expect(written.get(REVOLUT)).not.toHaveProperty('amount__to')
    expect(written.get(JOINT)).not.toHaveProperty('amount__from')
    expect(written.get(JOINT)).not.toHaveProperty('amount__to')
  })

  it('an in leg a cent off keeps Pavel’s amount on its side, never the out leg’s fee', async () => {
    await typedTransfer()
    await stage(w, csvFile(), [outLeg(-5000, 30)])
    await stage(w, JOINT_CSV, [inLeg(4999)])
    const { error } = await importNow(w)
    expect(error).toBeNull()
    expect(await balance(REVOLUT)).toBe(-5030)
    // His typed 50.00 stays (an add never changes his amount by itself, design §9.3): not 50.30.
    expect(await balance(JOINT)).toBe(5000)
  })

  it("the bank's amount on one leg changes its own side only: each account moves by its own bank line", async () => {
    for (const fee of [30, 0]) {
      await closeWorld(w)
      w = await newWorld()
      const id = await typedTransfer()
      const into = inLeg(4999)
      await stage(w, csvFile(), [outLeg(-5000, fee)])
      await stage(w, JOINT_CSV, [into])
      await w.staging.setChoices([
        {
          ref: refOf(JOINT_FILE, into),
          choice: { decision: { kind: 'add', transaction_id: id, use_bank_amount: true } },
        },
      ])
      const { error, units } = await importNow(w)
      expect(error).toBeNull()
      expect(units).toHaveLength(1)
      expect(await balance(REVOLUT)).toBe(-5000 - fee)
      expect(await balance(JOINT)).toBe(4999)
      const t = await w.transactions.findById(id)
      expect(t).toMatchObject({ amount__from: eur(5000 + fee), amount__to: eur(4999) })
      expect(t!.categories).toEqual([
        { category_id: OWN_MOVES, amount__from: eur(5000), amount__to: eur(4999) },
        ...(fee === 0 ? [] : [{ category_id: FEES, amount__from: eur(fee), amount__to: eur(0) }]),
      ])
    }
  })
})

/** Each review line's ref and group. */
function lineGroups(review: { lines: { ref: string; group: string }[] }) {
  return review.lines.map((l) => [l.ref, l.group])
}

/** Pavel's expense typed into Revolut EUR at a Berlin wall clock, in Groceries, with an id of its own. */
function localExpense(cents: number, local: string) {
  const amount = eur(Math.abs(cents))
  const input: TransactionCreateInput = {
    account_id__from: REVOLUT,
    account_id__to: null,
    amount__from: amount,
    amount__to: amount,
    transaction_at: localMoment(local, BERLIN),
    transaction_at_source: 'typed',
    date_override: null,
    tags: [],
    categories: [{ category_id: GROCERIES, amount__from: amount, amount__to: amount }],
    location_lat: null,
    location_lon: null,
    location_id: null,
  }
  return { id: newId(), input }
}
