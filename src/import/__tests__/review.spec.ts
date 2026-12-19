import { describe, expect, it } from 'vitest'
import { asShortId, type ShortId } from '@/db/shortId'
import type { Transaction } from '@/db/types'
import {
  allAsIsRefs,
  buildReview,
  missingPocketStatements,
  tickedRefs,
  type ReviewSnapshot,
} from '../review'
import { distinctCases, seededRandom } from '@/test-utils/seededRandom'
import { momentAt, momentFromWallSeconds } from '@/db/LocalMoment'
import type { Decision, KeptEdit, LineChoice, ParsedLine, ReviewLine, StagedLine } from '../types'
import {
  amd,
  ANSWERED,
  BERLIN,
  CASH,
  CSV_FILE,
  CSV_FILE_2,
  csv,
  csvFile,
  eur,
  expense,
  FEES,
  GROCERIES,
  HOLIDAY,
  HOUSEHOLD,
  IDBANK,
  INTEREST,
  JOINT,
  JOINT_FILE,
  linked,
  NO_FEE_CATEGORY,
  pdf,
  PDF_FILE,
  pdfFile,
  RAINY,
  recorded,
  refOf,
  REVOLUT,
  REWE,
  rule,
  saving,
  SAVINGS_FILE,
  savingsFile,
  snapshot,
  staged,
  tag,
  TAGS,
  TAXES,
  textRule,
  wall,
  ZARA,
} from './reviewFixtures'

// Every value is made up, in the layouts of the formats (never copied from a real statement).

const build = (over: Partial<ReviewSnapshot>) => buildReview(snapshot(over))
function lineOf(review: { lines: ReviewLine[] }, ref: string): ReviewLine {
  const found = review.lines.find((l) => l.ref === ref || l.refs.includes(ref))
  if (!found) throw new Error(`No review line for ${ref}`)
  return found
}
const has = (choices: readonly Decision[], d: Decision) =>
  choices.some((c) => JSON.stringify(c) === JSON.stringify(d))
const decide = (decision: Decision, more: LineChoice = {}): LineChoice => ({ decision, ...more })

/** A pocket move: Current → Rainy day, the same second, opposite amounts. */
function pocketMove(position: number, at: string): ParsedLine[] {
  return [
    csv(position, at, -10000, 'To EUR Rainy day', {
      kind: 'transfer',
      type: 'Transfer',
      completed: at,
    }),
    csv(position + 1, at, 10000, 'To EUR Rainy day', {
      kind: 'transfer',
      type: 'Transfer',
      product: 'Deposit',
      pocket: 'Rainy day',
      completed: at,
    }),
  ]
}

describe('buildReview: groups and words', () => {
  it('groups a statement as the mockup does', () => {
    const rewe = csv(0, '2026-11-07 10:05:12', -3120, 'REWE.de')
    const lidl = csv(1, '2026-11-07 12:00:00', -1234, 'Lidl')
    const [out, into] = pocketMove(2, '2026-11-07 13:00:00')
    const reverted = csv(4, '2026-11-07 14:00:00', -500, 'Kiosk', { state: 'reverted' })
    const typed = expense(-3120, '2026-11-07 10:05:00', { merchant_id: REWE })
    const review = build({
      lines: [rewe, lidl, out!, into!, reverted].map((l) => staged(CSV_FILE, l)),
      transactions: [typed],
      rules: [textRule('1', 'Lidl', GROCERIES)],
      answers: ANSWERED,
    })

    const added = lineOf(review, refOf(CSV_FILE, rewe))
    expect(added.group).toBe('adds')
    expect(added.proposal).toMatchObject({ action: 'add', transaction_id: typed.id })
    expect(added.ticked).toBe(true)
    expect(lineOf(review, refOf(CSV_FILE, lidl))).toMatchObject({ group: 'new', ticked: true })
    const pair = lineOf(review, refOf(CSV_FILE, out!))
    expect(pair.group).toBe('pair')
    expect(pair.refs).toEqual([refOf(CSV_FILE, out!), refOf(CSV_FILE, into!)])
    expect(pair.proposal).toMatchObject({
      action: 'create',
      input: { account_id__from: REVOLUT, account_id__to: RAINY },
    })
    expect(lineOf(review, refOf(CSV_FILE, reverted)).group).toBe('dropped')
    expect(review.counts).toEqual({
      waits: 0,
      new: 1,
      pair: 1,
      completes: 0,
      adds: 1,
      seen: 0,
      dropped: 1,
    })
  })

  it('the words are Pavel’s', () => {
    const rewe = csv(0, '2026-11-07 18:30:20', -3120, 'REWE.de')
    const late = csv(1, '2026-11-07 09:12:30', -1240, 'Lidl')
    const review = build({
      lines: [staged(CSV_FILE, rewe), staged(CSV_FILE, late)],
      transactions: [
        expense(-3120, '2026-11-07 18:30:00', { merchant_id: REWE }),
        expense(-1240, '2026-11-07 19:40:00'),
      ],
      rules: [textRule('1', 'Lidl', GROCERIES)],
    })
    const adds = lineOf(review, refOf(CSV_FILE, rewe))
    expect(adds.default_text).toBe("Default: adds the bank's data to your row at 18:30")
    const far = lineOf(review, refOf(CSV_FILE, late))
    expect(far).toMatchObject({ group: 'waits', reason: 'same_day_far' })
    expect(far.default_text).toBe('Default: two separate transactions')
    for (const l of review.lines) {
      for (const text of [l.why, l.default_text ?? '']) {
        expect(text).not.toMatch(/join|If ticked/i)
      }
    }
  })
})

describe('buildReview: what goes in by itself', () => {
  it('Import all as is leaves an incomplete line, ticked or not', () => {
    const nahkauf = csv(0, '2026-11-07 11:00:00', -1199, 'nahkauf')
    const ref = refOf(CSV_FILE, nahkauf)
    const review = build({ lines: [staged(CSV_FILE, nahkauf)] })
    const line = lineOf(review, ref)
    expect(line).toMatchObject({
      group: 'waits',
      reason: 'incomplete',
      ticked: false,
      locked: false,
    })
    expect(line.missing).toEqual(['category'])
    expect(allAsIsRefs(review)).not.toContain(ref)
    expect(tickedRefs(review)).not.toContain(ref)

    // Ticked, it still lacks its category: nothing is made for it (MTKR-291).
    const ticked = build({ lines: [staged(CSV_FILE, nahkauf, { ticked: true })] })
    expect(ticked.new_tags).toEqual([])
    expect(lineOf(ticked, ref).missing).toEqual(['category'])
    expect(tickedRefs(ticked)).not.toContain(ref)
    expect(allAsIsRefs(ticked)).not.toContain(ref)
  })

  it('a pocket move goes in with Import all as is', () => {
    const [out, into] = pocketMove(0, '2026-11-07 13:00:00')
    const lines = [staged(CSV_FILE, out!), staged(CSV_FILE, into!)]
    const review = build({ lines, answers: ANSWERED })
    const pair = lineOf(review, refOf(CSV_FILE, out!))
    expect(pair).toMatchObject({ group: 'pair', missing: [] })
    // A move between Pavel's own accounts needs no category (MATCH-08.5).
    expect(pair.proposal && 'input' in pair.proposal && pair.proposal.input.categories).toEqual([
      { category_id: null, amount__from: eur(10000), amount__to: eur(10000) },
    ])
    expect(pair.guess?.category).toBeNull()
    expect(allAsIsRefs(review)).toEqual([refOf(CSV_FILE, out!), refOf(CSV_FILE, into!)])
  })

})

describe('buildReview: pockets', () => {
  /** A CSV whose Deposit lines name Holiday, plus one Revolut Pay purchase from a pocket naming none. */
  function pocketCsv(holiday: boolean) {
    const named = csv(0, '2026-11-07 08:00:00', 5000, 'To EUR Holiday', {
      kind: 'transfer',
      type: 'Transfer',
      product: 'Deposit',
      pocket: 'Holiday',
    })
    const none = csv(1, '2026-11-07 09:30:00', -1200, 'RevPayment supporting withdrawal', {
      kind: 'transfer',
      type: 'Transfer',
      product: 'Deposit',
      pocket: null,
    })
    const file = csvFile({
      answers: holiday
        ? {
            'revolut-csv|Current|EUR|': { account_id: REVOLUT },
            'revolut-csv|Deposit|EUR|Holiday': { account_id: HOLIDAY },
          }
        : { 'revolut-csv|Current|EUR|': { account_id: REVOLUT } },
    })
    return { named, none, file }
  }

  it('a line naming no pocket waits, locked, until a savings statement or Pavel names it', () => {
    const { named, none, file } = pocketCsv(true)
    const ref = refOf(CSV_FILE, none)
    const lines = [staged(CSV_FILE, named), staged(CSV_FILE, none)]
    const alone = lineOf(build({ files: [file], lines }), ref)
    expect(alone).toMatchObject({
      group: 'waits',
      reason: 'no_pocket',
      locked: true,
      missing: ['account'],
      account_id: null,
      ticked: false,
    })

    // Holiday's savings statement has the withdrawal on that day, of that amount.
    const withdrawal = saving(0, '2026-11-07', -1200, 'Withdrawal from "Holiday"', 30000)
    const review = build({
      files: [file, savingsFile()],
      lines: [...lines, staged(SAVINGS_FILE, withdrawal)],
    })
    const assigned = lineOf(review, ref)
    expect(assigned.account_id).toBe(HOLIDAY)
    expect(assigned.merged).toEqual([refOf(SAVINGS_FILE, withdrawal)])
    expect(review.lines.filter((l) => l.refs.includes(refOf(SAVINGS_FILE, withdrawal)))).toEqual([])

    // Or Pavel names it.
    const named2 = build({
      files: [file],
      lines: [
        staged(CSV_FILE, named),
        staged(CSV_FILE, none, decide({ kind: 'pocket', account_id: HOLIDAY })),
      ],
    })
    expect(lineOf(named2, ref).account_id).toBe(HOLIDAY)
  })

  it("MATCH-08.6 MATCH-08.8 a savings statement's move and the Current line of its day naming the pocket are one transfer, at the Current line's time", () => {
    // The account's CSV lists no Deposit lines: the pocket's moves are Current transfers only.
    const from = csv(0, '2026-11-07 16:40:12', 5000, 'From Holiday', {
      kind: 'transfer',
      type: 'Transfer',
      completed: '2026-11-07 16:40:12',
    })
    const to = csv(1, '2026-11-09 08:01:30', -12000, 'To Holiday', {
      kind: 'transfer',
      type: 'Transfer',
      completed: '2026-11-09 08:01:30',
    })
    const withdrawal = saving(0, '2026-11-07', -5000, "Withdrawal from 'Holiday'", 30000)
    const deposit = saving(1, '2026-11-09', 12000, "Deposit to 'Holiday'", 42000)
    const interest = saving(2, '2026-11-09', 3, "Net interest paid to 'Holiday' for 8 Nov", 42003)
    const review = build({
      files: [csvFile(), savingsFile()],
      lines: [
        staged(CSV_FILE, from),
        staged(CSV_FILE, to),
        staged(SAVINGS_FILE, withdrawal),
        staged(SAVINGS_FILE, deposit),
        staged(SAVINGS_FILE, interest),
      ],
      answers: ANSWERED,
      rules: [textRule('1', 'Net interest', INTEREST)],
    })
    // Three review lines: two transfers and the interest, never five.
    expect(review.lines.length).toBe(3)
    const out = lineOf(review, refOf(SAVINGS_FILE, withdrawal))
    expect(out).toMatchObject({ group: 'pair', missing: [] })
    expect([...out.refs].sort()).toEqual(
      [refOf(CSV_FILE, from), refOf(SAVINGS_FILE, withdrawal)].sort(),
    )
    expect(out.proposal && 'input' in out.proposal && out.proposal.input).toMatchObject({
      account_id__from: HOLIDAY,
      account_id__to: REVOLUT,
      amount__from: eur(5000),
      amount__to: eur(5000),
      // The savings statement gives a date only; the Current line knows the time.
      transaction_at: momentFromWallSeconds('2026-11-07', '16:40:12', BERLIN),
      transaction_at_source: 'bank',
    })
    const into = lineOf(review, refOf(SAVINGS_FILE, deposit))
    expect(into).toMatchObject({ group: 'pair', missing: [] })
    expect(into.proposal && 'input' in into.proposal && into.proposal.input).toMatchObject({
      account_id__from: REVOLUT,
      account_id__to: HOLIDAY,
      amount__from: eur(12000),
      transaction_at: momentFromWallSeconds('2026-11-09', '08:01:30', BERLIN),
      transaction_at_source: 'bank',
    })
    expect(allAsIsRefs(review)).toEqual(
      expect.arrayContaining([refOf(CSV_FILE, from), refOf(SAVINGS_FILE, withdrawal)]),
    )
  })

  it("MATCH-08.8 MATCH-10.1 such a pair adds to the transfer the user typed, which takes the Current line's time whichever way the money went", () => {
    // `cents` as the pocket saw the move: a withdrawal leaves the pocket, so its savings line heads the pair.
    const pairWith = (cents: number, typed: Transaction) => {
      const current = csv(0, '2026-11-07 16:40:12', -cents, cents < 0 ? 'From Holiday' : 'To Holiday', {
        kind: 'transfer',
        type: 'Transfer',
        completed: '2026-11-07 16:40:12',
      })
      const move = saving(0, '2026-11-07', cents, 'A move of Holiday', 30000)
      const review = build({
        files: [csvFile(), savingsFile()],
        lines: [staged(CSV_FILE, current), staged(SAVINGS_FILE, move)],
        transactions: [typed],
        answers: ANSWERED,
      })
      expect(review.lines.length).toBe(1)
      return lineOf(review, refOf(SAVINGS_FILE, move))
    }
    const mine = (cents: number, at: string, over: Partial<Transaction> = {}) =>
      expense(-Math.abs(cents), at, {
        account_id__from: cents < 0 ? HOLIDAY : REVOLUT,
        account_id__to: cents < 0 ? REVOLUT : HOLIDAY,
        categories: [
          { category_id: null, amount__from: eur(Math.abs(cents)), amount__to: eur(Math.abs(cents)) },
        ],
        ...over,
      })
    for (const cents of [-5000, 5000]) {
      // Typed to the minute: the row gains the bank's seconds, from the Current line.
      const minute = mine(cents, '2026-11-07 16:40:00')
      const added = pairWith(cents, minute)
      expect(added).toMatchObject({ group: 'adds', proposal: { action: 'add', transaction_id: minute.id } })
      expect(added.proposal && 'patch' in added.proposal && added.proposal.patch).toMatchObject({
        transaction_at: momentFromWallSeconds('2026-11-07', '16:40:12', BERLIN),
      })
      // Typed with a date only: the row takes the Current line's time, and the bank as its source.
      const dated = mine(cents, '2026-11-07 12:00:00', { transaction_at_source: 'date' })
      const onDate = pairWith(cents, dated)
      expect(onDate.proposal).toMatchObject({ action: 'add', transaction_id: dated.id })
      expect(onDate.proposal && 'patch' in onDate.proposal && onDate.proposal.patch).toMatchObject({
        transaction_at: momentFromWallSeconds('2026-11-07', '16:40:12', BERLIN),
        transaction_at_source: 'bank',
      })
    }
  })

  it('MATCH-08.6 a move the export lists as a Deposit line and a Current line too, with its savings statement, is one transfer', () => {
    const at = '2026-11-07 16:40:12'
    const current = csv(0, at, 5000, 'From EUR Holiday', {
      kind: 'transfer',
      type: 'Transfer',
      completed: at,
    })
    const pocket = csv(1, at, -5000, 'From EUR Holiday', {
      kind: 'transfer',
      type: 'Transfer',
      product: 'Deposit',
      pocket: 'Holiday',
      completed: at,
    })
    const withdrawal = saving(0, '2026-11-07', -5000, "Withdrawal from 'Holiday'", 30000)
    const review = build({
      files: [
        csvFile({
          answers: {
            'revolut-csv|Current|EUR|': { account_id: REVOLUT },
            'revolut-csv|Deposit|EUR|Holiday': { account_id: HOLIDAY },
          },
        }),
        savingsFile(),
      ],
      lines: [staged(CSV_FILE, current), staged(CSV_FILE, pocket), staged(SAVINGS_FILE, withdrawal)],
      answers: ANSWERED,
    })
    expect(review.lines.length).toBe(1)
    const pair = lineOf(review, refOf(CSV_FILE, pocket))
    expect(pair).toMatchObject({ group: 'pair', missing: [] })
    expect(pair.proposal && 'input' in pair.proposal && pair.proposal.input).toMatchObject({
      account_id__from: HOLIDAY,
      account_id__to: REVOLUT,
    })
  })

  it('a line naming no pocket offers Ignore only when its file answered a pocket', () => {
    for (const answered of [true, false]) {
      const { named, none, file } = pocketCsv(answered)
      const review = build({
        files: [file],
        lines: [staged(CSV_FILE, named), staged(CSV_FILE, none)],
      })
      const line = lineOf(review, refOf(CSV_FILE, none))
      expect(line.reason).toBe('no_pocket')
      expect(has(line.choices, { kind: 'ignore' })).toBe(answered)
      expect(has(line.choices, { kind: 'pocket', account_id: HOLIDAY })).toBe(answered)
      expect(line.choices.every((c) => ['ignore', 'pocket', 'account'].includes(c.kind))).toBe(true)
      expect(has(line.choices, { kind: 'account', account_id: RAINY })).toBe(true)
    }
  })

  it('a line naming no pocket is looked up under its file’s pocket accounts', () => {
    const { named, none, file } = pocketCsv(true)
    const ignored = recorded([
      { line: none, account: HOLIDAY, over: { state: 'skipped', transaction_id: null } },
    ])
    const review = build({
      files: [file],
      lines: [staged(CSV_FILE, named), staged(CSV_FILE, none)],
      recorded: ignored,
    })
    const line = lineOf(review, refOf(CSV_FILE, none))
    expect(line.group).toBe('seen')
    expect(line.recorded?.id).toBe(ignored[0]!.id)

    // Imported earlier under Rainy day, the second pocket its file answers: found there too.
    const both = csvFile({
      answers: {
        'revolut-csv|Current|EUR|': { account_id: REVOLUT },
        'revolut-csv|Deposit|EUR|Holiday': { account_id: HOLIDAY },
        'revolut-csv|Deposit|EUR|Rainy day': { account_id: RAINY },
      },
    })
    const rainy = csv(2, '2026-11-07 08:30:00', 3000, 'To EUR Rainy day', {
      kind: 'transfer',
      type: 'Transfer',
      product: 'Deposit',
      pocket: 'Rainy day',
    })
    const earlier = recorded([{ line: none, account: RAINY }])
    const t = expense(-1200, '2026-11-07 09:30:00', {
      id: earlier[0]!.transaction_id!,
      account_id__from: RAINY,
    })
    const found = lineOf(
      build({
        files: [both],
        lines: [staged(CSV_FILE, named), staged(CSV_FILE, none), staged(CSV_FILE, rainy)],
        recorded: earlier,
        linked: linked(t),
      }),
      refOf(CSV_FILE, none),
    )
    expect(found).toMatchObject({ group: 'seen', recorded: { id: earlier[0]!.id } })
  })

  it('names the pocket statements missing', () => {
    const lines: StagedLine[] = [
      staged(
        CSV_FILE,
        csv(0, '2026-11-07 08:00:00', 5000, 'To EUR Rainy day', {
          product: 'Deposit',
          pocket: 'Rainy day',
          kind: 'transfer',
        }),
      ),
      staged(
        CSV_FILE,
        csv(1, '2026-11-07 08:10:00', 5000, 'To EUR Holiday', {
          product: 'Deposit',
          pocket: 'Holiday',
          kind: 'transfer',
        }),
      ),
      staged(SAVINGS_FILE, saving(0, '2026-11-07', 5000, 'Deposit to "Holiday"', 5000)),
    ]
    expect(missingPocketStatements([csvFile(), savingsFile()], lines)).toEqual(['Rainy day'])
  })
})

describe('buildReview: sources that overlap', () => {
  it('two files of one account show each line once', () => {
    const a = csv(0, '2026-11-07 10:00:00', -1000, 'Bakery')
    const b = csv(1, '2026-11-08 10:00:00', -2000, 'Butcher')
    const c = csv(0, '2026-11-09 10:00:00', -3000, 'Market')
    const second = csvFile({ id: CSV_FILE_2 })
    const review = build({
      files: [csvFile(), second],
      lines: [
        staged(CSV_FILE, a),
        staged(CSV_FILE, b),
        staged(CSV_FILE_2, { ...b, position: 0 }),
        staged(CSV_FILE_2, { ...c, position: 1 }),
      ],
      rules: [
        textRule('1', 'Bakery', GROCERIES),
        textRule('2', 'Butcher', GROCERIES),
        textRule('3', 'Market', GROCERIES),
      ],
    })
    expect(review.lines).toHaveLength(3)
    expect(lineOf(review, refOf(CSV_FILE, b)).merged).toEqual([`${CSV_FILE_2}:0`])
    expect(allAsIsRefs(review)).toHaveLength(3)
  })

  it('a PDF imported after its CSV adds to the same transaction', () => {
    const card = csv(0, '2026-11-07 13:04:10', -1862, 'Yerevan City', {
      completed: '2026-11-08 09:00:00',
      balance: eur(50000),
    })
    const [row] = recorded([{ line: card, account: REVOLUT }])
    const t = expense(-1862, '2026-11-07 13:04:10', {
      id: row!.transaction_id!,
      transaction_at_source: 'bank',
      description__auto: { text: 'Yerevan City', source: 'Revolut CSV' },
    })
    const line = pdf(
      0,
      '2026-11-08',
      -1862,
      'Yerevan City',
      { balance: eur(50000) },
      {
        purchase: amd(800000),
        to: 'Yerevan City',
        city: 'Yerevan',
      },
    )
    const review = build({
      files: [pdfFile()],
      lines: [staged(PDF_FILE, line)],
      recorded: [row!],
      linked: linked(t),
      claimed: new Map([[REVOLUT, new Set([t.id])]]),
    })
    const seen = lineOf(review, refOf(PDF_FILE, line))
    expect(seen).toMatchObject({ group: 'seen', bridged: true, ticked: false })
    expect(seen.proposal).toMatchObject({
      action: 'add',
      transaction_id: t.id,
      patch: {
        amount__to: amd(800000),
        categories: [{ category_id: GROCERIES, amount__from: eur(1862), amount__to: amd(800000) }],
        description__auto: {
          text: 'Yerevan City',
          source: 'Revolut CSV',
          paid: '8000.00 AMD',
          at: 'Yerevan City, Yerevan',
        },
      },
    })
  })

  it('a bridged line goes with Import selected without a tick', () => {
    const card = csv(0, '2026-11-07 13:04:10', -1862, 'Yerevan City', {
      completed: '2026-11-08 09:00:00',
      balance: eur(50000),
    })
    const [row] = recorded([{ line: card, account: REVOLUT }])
    const t = expense(-1862, '2026-11-07 13:04:10', { id: row!.transaction_id! })
    const line = pdf(0, '2026-11-08', -1862, 'Yerevan City', { balance: eur(50000) })
    const review = build({
      files: [pdfFile()],
      lines: [staged(PDF_FILE, line)],
      recorded: [row!],
      linked: linked(t),
    })
    const ref = refOf(PDF_FILE, line)
    expect(lineOf(review, ref)).toMatchObject({ bridged: true, ticked: false })
    expect(tickedRefs(review)).toEqual([ref])
    expect(allAsIsRefs(review)).toEqual([ref])
  })

  it('a CSV imported after its PDF brings the times', () => {
    const booked = pdf(0, '2026-11-08', -1862, 'Yerevan City', { balance: eur(50000) })
    const noon = wall('2026-11-08 12:00:00')
    const [row] = recorded([
      {
        line: booked,
        account: REVOLUT,
        over: { written: { transaction_at: { local: noon.local, zone: noon.zone } } },
      },
    ])
    const t = expense(-1862, '2026-11-08 12:00:00', {
      id: row!.transaction_id!,
      transaction_at_source: 'bank',
    })
    const card = csv(0, '2026-11-07 13:04:10', -1862, 'Yerevan City', {
      completed: '2026-11-08 09:00:00',
      balance: eur(50000),
    })
    const review = build({ lines: [staged(CSV_FILE, card)], recorded: [row!], linked: linked(t) })
    const seen = lineOf(review, refOf(CSV_FILE, card))
    expect(seen).toMatchObject({ group: 'seen', bridged: true })
    expect(seen.proposal).toMatchObject({
      action: 'add',
      patch: { transaction_at: wall('2026-11-07 13:04:10'), transaction_at_source: 'bank' },
    })

    // Pavel moved the row's time since: it stays.
    const moved = {
      ...t,
      transaction_at: wall('2026-11-07 13:00:00'),
      transaction_at_source: 'typed' as const,
    }
    const kept = build({ lines: [staged(CSV_FILE, card)], recorded: [row!], linked: linked(moved) })
    const proposal = lineOf(kept, refOf(CSV_FILE, card)).proposal
    expect(proposal && 'patch' in proposal && proposal.patch?.transaction_at).toBeUndefined()
  })
})

describe('buildReview: pending lines', () => {
  /** A pending CSV line recorded at an earlier import, its transaction and what it wrote. */
  function pendingAt(
    started: string,
    cents: number,
    text: string,
    edit: Partial<Transaction> = {},
  ) {
    const pending = csv(0, started, cents, text, { state: 'pending' })
    const amount = eur(Math.abs(cents))
    const at = wall(started)
    const [row] = recorded([
      {
        line: pending,
        account: REVOLUT,
        over: {
          written: {
            amount__from: amount,
            amount__to: amount,
            transaction_at: { local: at.local, zone: at.zone },
          },
        },
      },
    ])
    const t = expense(cents, started, {
      id: row!.transaction_id!,
      transaction_at_source: 'bank',
      ...edit,
    })
    return { pending, row: row!, t }
  }

  it('completes a pending row, and asks when the fields it wrote were edited', () => {
    const { row, t } = pendingAt('2026-11-07 18:30:20', -790, 'Uber')
    const done = csv(0, '2026-11-07 18:30:20', -810, 'Uber')
    const ref = refOf(CSV_FILE, done)
    const plain = build({ lines: [staged(CSV_FILE, done)], recorded: [row], linked: linked(t) })
    expect(lineOf(plain, ref)).toMatchObject({
      group: 'completes',
      ticked: true,
      proposal: { action: 'complete', transaction_id: t.id, patch: { amount__from: eur(810) } },
    })

    const note = build({
      lines: [staged(CSV_FILE, done)],
      recorded: [row],
      linked: linked({ ...t, description__user: 'with Anna' }),
    })
    expect(lineOf(note, ref).group).toBe('completes')

    const edited = {
      ...t,
      amount__from: eur(1000),
      amount__to: eur(1000),
      categories: [{ category_id: GROCERIES, amount__from: eur(1000), amount__to: eur(1000) }],
    }
    const asked = lineOf(
      build({ lines: [staged(CSV_FILE, done)], recorded: [row], linked: linked(edited) }),
      ref,
    )
    expect(asked).toMatchObject({
      group: 'waits',
      reason: 'pending_edited',
      highlight: true,
      ticked: false,
      preselected: { kind: 'update_pending', overwrite: true },
      proposal: { action: 'complete', transaction_id: t.id },
    })
    expect(has(asked.choices, { kind: 'update_pending', overwrite: false })).toBe(true)
  })

  it('an amount holding the fee is no edit; one 0.07 € off waits, highlighted', () => {
    const done = csv(0, '2026-11-07 18:30:20', -1478, 'Bäckerei', { fee: eur(15) })
    const ref = refOf(CSV_FILE, done)
    const typedAs = (cents: number) => ({
      amount__from: eur(cents),
      amount__to: eur(cents),
      categories: [{ category_id: GROCERIES, amount__from: eur(cents), amount__to: eur(cents) }],
    })
    const holding = pendingAt('2026-11-07 18:30:20', -1478, 'Bäckerei', typedAs(1493))
    const fine = lineOf(
      build({
        lines: [staged(CSV_FILE, done)],
        recorded: [holding.row],
        linked: linked(holding.t),
      }),
      ref,
    )
    expect(fine).toMatchObject({ group: 'completes', highlight: false })
    expect(fine.proposal).toMatchObject({
      action: 'complete',
      patch: {
        amount__from: eur(1493),
        categories: [
          { category_id: GROCERIES, amount__from: eur(1478), amount__to: eur(1478) },
          { category_id: FEES, amount__from: eur(15), amount__to: eur(15) },
        ],
      },
    })

    const off = pendingAt('2026-11-07 18:30:20', -1478, 'Bäckerei', typedAs(1485))
    const waits = lineOf(
      build({ lines: [staged(CSV_FILE, done)], recorded: [off.row], linked: linked(off.t) }),
      ref,
    )
    expect(waits).toMatchObject({ group: 'waits', reason: 'pending_edited', highlight: true })
  })

  it('a completion whose transaction was deleted offers import again', () => {
    const { row } = pendingAt('2026-11-07 18:30:20', -790, 'Uber')
    const done = csv(0, '2026-11-07 18:30:20', -790, 'Uber')
    const line = lineOf(
      build({ lines: [staged(CSV_FILE, done)], recorded: [row] }),
      refOf(CSV_FILE, done),
    )
    expect(has(line.choices, { kind: 'import_again' })).toBe(true)
    expect(line.proposal?.action).not.toBe('complete')
    expect(line).toMatchObject({ group: 'seen', transaction_deleted: true, ticked: false })
  })

  it('a reverted line is keyed before it is dropped and proposes undoing its pending row', () => {
    const { row, t } = pendingAt('2026-11-07 18:30:20', -790, 'Uber')
    const undo = csv(0, '2026-11-07 18:30:20', -790, 'Uber', { state: 'reverted' })
    const other = csv(1, '2026-11-07 19:00:00', -500, 'Kiosk', { state: 'reverted' })
    const review = build({
      lines: [staged(CSV_FILE, undo), staged(CSV_FILE, other)],
      recorded: [row],
      linked: linked(t),
    })
    expect(lineOf(review, refOf(CSV_FILE, undo))).toMatchObject({
      group: 'waits',
      reason: 'pending_reverted',
      preselected: { kind: 'delete_pending' },
      proposal: { action: 'delete', transaction_id: t.id },
    })
    expect(lineOf(review, refOf(CSV_FILE, other)).group).toBe('dropped')
  })

  it('a reverted line kept is ignored', () => {
    const { row, t } = pendingAt('2026-11-07 18:30:20', -790, 'Uber')
    const undo = csv(0, '2026-11-07 18:30:20', -790, 'Uber', { state: 'reverted' })
    const review = build({
      lines: [staged(CSV_FILE, undo, decide({ kind: 'ignore' }))],
      recorded: [row],
      linked: linked(t),
    })
    expect(lineOf(review, refOf(CSV_FILE, undo))).toMatchObject({
      group: 'seen',
      ticked: true,
      proposal: { action: 'ignore' },
    })
    expect(tickedRefs(review)).toEqual([refOf(CSV_FILE, undo)])
  })

  it('a completion found only by its day waits with its pending rows offered', () => {
    const a = pendingAt('2026-11-07 18:30:20', -790, 'Uber')
    const b = pendingAt('2026-11-07 18:31:40', -790, 'Uber')
    const booked = pdf(0, '2026-11-09', -790, 'Uber', { balance: eur(40000) })
    const review = build({
      files: [pdfFile()],
      lines: [staged(PDF_FILE, booked)],
      recorded: [a.row, b.row],
      linked: linked(a.t, b.t),
    })
    const line = lineOf(review, refOf(PDF_FILE, booked))
    expect(line).toMatchObject({ group: 'waits', reason: 'ambiguous', locked: true })
    expect(line.candidates.map((c) => c.transaction.id).sort()).toEqual([a.t.id, b.t.id].sort())
    for (const t of [a.t, b.t]) {
      expect(
        has(line.choices, { kind: 'update_pending', overwrite: true, transaction_id: t.id }),
      ).toBe(true)
    }
  })

  // MATCH-12.14: a fuel payment of −38.00 €, held at 07:55:12 on 7 Nov; made-up moments.
  it('MATCH-12.14 row 2: a line started 28 s after its pending row waits, completing it by default', () => {
    const { row, t } = pendingAt('2026-11-07 07:55:12', -3800, 'Tankstelle Nord')
    const done = csv(0, '2026-11-07 07:55:40', -3800, 'Tankstelle Nord')
    const ref = refOf(CSV_FILE, done)
    const base = { recorded: [row], linked: linked(t) }
    const review = build({ ...base, lines: [staged(CSV_FILE, done)] })
    const line = lineOf(review, ref)
    // It never goes in without his tick, not even with "Import all as is".
    expect(allAsIsRefs(review)).not.toContain(ref)
    expect(line).toMatchObject({
      group: 'waits',
      reason: 'ambiguous',
      locked: false,
      ticked: false,
      why: 'Your pending row may be it: it started 28 s earlier.',
      default_text: "Default: completes your pending row with the bank's amount",
      preselected: { kind: 'update_pending', overwrite: true, transaction_id: t.id },
      proposal: { action: 'complete', transaction_id: t.id },
    })
    expect(line.candidates.map((c) => c.transaction.id)).toEqual([t.id])
    // Completing it keeps the pending row's time.
    const patch = line.proposal?.action === 'complete' ? line.proposal.patch : null
    expect(patch).not.toBeNull()
    expect(patch).not.toHaveProperty('transaction_at')
    // Ticked, it completes the pending row.
    const ticked = build({ ...base, lines: [staged(CSV_FILE, done, { ticked: true })] })
    expect(tickedRefs(ticked)).toEqual([ref])
    // Started 28 s before the pending row, it says so.
    const early = csv(0, '2026-11-07 07:54:44', -3800, 'Tankstelle Nord')
    const before = lineOf(
      build({ ...base, lines: [staged(CSV_FILE, early)] }),
      refOf(CSV_FILE, early),
    )
    expect(before.why).toBe('Your pending row may be it: it started 28 s later.')
  })

  it('MATCH-12.14 row 14: a reverted line 30 s from a pending row waits, deleting it by default', () => {
    const { row, t } = pendingAt('2026-11-07 07:55:12', -3800, 'Tankstelle Nord')
    const undo = csv(0, '2026-11-07 07:55:42', -3800, 'Tankstelle Nord', { state: 'reverted' })
    const review = build({ lines: [staged(CSV_FILE, undo)], recorded: [row], linked: linked(t) })
    expect(allAsIsRefs(review)).not.toContain(refOf(CSV_FILE, undo))
    expect(lineOf(review, refOf(CSV_FILE, undo))).toMatchObject({
      group: 'waits',
      reason: 'ambiguous',
      ticked: false,
      why: 'Reverted at the bank; your pending row may be it: it started 30 s earlier.',
      default_text: 'Default: deletes your pending row',
      preselected: { kind: 'delete_pending', transaction_id: t.id },
      proposal: { action: 'delete', transaction_id: t.id },
    })
  })

  it('MATCH-12.14 row 17: a transaction of its own, chosen on a near wait, is made beside the pending row', () => {
    const { row, t } = pendingAt('2026-11-07 07:55:12', -3800, 'Tankstelle Nord')
    const done = csv(0, '2026-11-07 07:55:40', -3800, 'Tankstelle Nord')
    const ref = refOf(CSV_FILE, done)
    const base = {
      recorded: [row],
      linked: linked(t),
      rules: [textRule('1', 'Tankstelle Nord', GROCERIES)],
    }
    const waits = lineOf(build({ ...base, lines: [staged(CSV_FILE, done)] }), ref)
    expect(has(waits.choices, { kind: 'separate' })).toBe(true)
    const own = lineOf(
      build({ ...base, lines: [staged(CSV_FILE, done, decide({ kind: 'separate' }))] }),
      ref,
    )
    expect(own).toMatchObject({ group: 'new', proposal: { action: 'create' } })
    expect(own.proposal?.action === 'create' && own.proposal.id).not.toBe(t.id)
  })

  it('MATCH-12.14 a reverted and a completed line near one pending row both wait, neither proposing it', () => {
    const { row, t } = pendingAt('2026-11-07 07:55:12', -3800, 'Tankstelle Nord')
    const undo = csv(0, '2026-11-07 07:55:42', -3800, 'Tankstelle Nord', { state: 'reverted' })
    const done = csv(1, '2026-11-07 07:55:40', -3800, 'Tankstelle Nord')
    const review = build({
      lines: [staged(CSV_FILE, undo), staged(CSV_FILE, done)],
      recorded: [row],
      linked: linked(t),
    })
    expect(lineOf(review, refOf(CSV_FILE, undo))).toMatchObject({
      group: 'waits',
      why: 'Reverted at the bank; your pending row may be it: it started 30 s earlier, and another line may be it too.',
      preselected: null,
      proposal: null,
      locked: true,
    })
    expect(lineOf(review, refOf(CSV_FILE, done))).toMatchObject({
      group: 'waits',
      why: 'Your pending row may be it: it started 28 s earlier, and another line may be it too.',
      preselected: null,
      proposal: null,
      locked: true,
    })
    expect(allAsIsRefs(review)).toEqual([])
  })

  it('MATCH-12.11 MATCH-12.14 a pending line 28 s from a recorded completed line waits, saying so', () => {
    const done = csv(0, '2026-11-07 07:55:40', -3800, 'Tankstelle Nord')
    const [doneRow] = recorded([{ line: done, account: REVOLUT }])
    const pending = csv(0, '2026-11-07 07:55:12', -3800, 'Tankstelle Nord', { state: 'pending' })
    const ref = refOf(CSV_FILE, pending)
    const review = build({ lines: [staged(CSV_FILE, pending)], recorded: [doneRow!] })
    expect(lineOf(review, ref)).toMatchObject({
      group: 'waits',
      reason: 'pending_completed',
      locked: true,
      why: 'Pending at the bank; a completed line may be it: it started 28 s later.',
      choices: [
        { kind: 'completed_by', line_id: doneRow!.id },
        { kind: 'separate' },
        { kind: 'ignore' },
      ],
    })
    expect(allAsIsRefs(review)).not.toContain(ref)
  })

  it('MATCH-12.14 row 16: a pending line staged 28 s from a staged completed line waits for it', () => {
    const pending = csv(0, '2026-11-07 07:55:12', -3800, 'Tankstelle Nord', { state: 'pending' })
    const done = csv(0, '2026-11-07 07:55:40', -3800, 'Tankstelle Nord')
    const review = build({
      files: [csvFile(), csvFile({ id: CSV_FILE_2 })],
      lines: [staged(CSV_FILE, pending), staged(CSV_FILE_2, done)],
      rules: [textRule('1', 'Tankstelle Nord', GROCERIES)],
    })
    expect(lineOf(review, refOf(CSV_FILE, pending))).toMatchObject({
      group: 'waits',
      reason: 'pending_completed',
      locked: true,
      why: 'Pending at the bank; a completed line may be it: it started 28 s later.',
      choices: [
        { kind: 'completed_by', ref: refOf(CSV_FILE_2, done) },
        { kind: 'separate' },
        { kind: 'ignore' },
      ],
    })
    expect(lineOf(review, refOf(CSV_FILE_2, done))).toMatchObject({
      group: 'new',
      proposal: { action: 'create' },
    })
  })

  it('MATCH-12.9 MATCH-12.14 a completed line beside its file’s own pending line is new, never proposed for it', () => {
    // Export 2 lists the 07:55:12 hold still pending, and another payment completed 28 s later.
    const { pending, row, t } = pendingAt('2026-11-07 07:55:12', -3800, 'Tankstelle Nord')
    const other = csv(1, '2026-11-07 07:55:40', -3800, 'Tankstelle Nord')
    const review = build({
      lines: [staged(CSV_FILE, pending), staged(CSV_FILE, other)],
      recorded: [row],
      linked: linked(t),
      rules: [textRule('1', 'Tankstelle Nord', GROCERIES)],
    })
    expect(lineOf(review, refOf(CSV_FILE, pending)).group).toBe('seen')
    expect(lineOf(review, refOf(CSV_FILE, other))).toMatchObject({
      group: 'new',
      proposal: { action: 'create' },
    })
  })

  it('MATCH-12.14 a completed line that holds a staged pending line at its own second is that payment, not a near row', () => {
    const { row, t } = pendingAt('2026-11-07 07:55:12', -3800, 'Tankstelle Nord')
    // Export 1, left staged: a pending line at 07:55:40; export 2: its completed line.
    const pending = csv(0, '2026-11-07 07:55:40', -3800, 'Tankstelle Nord', { state: 'pending' })
    const done = csv(0, '2026-11-07 07:55:40', -3800, 'Tankstelle Nord')
    const review = build({
      files: [csvFile(), csvFile({ id: CSV_FILE_2 })],
      lines: [staged(CSV_FILE, pending), staged(CSV_FILE_2, done)],
      recorded: [row],
      linked: linked(t),
      rules: [textRule('1', 'Tankstelle Nord', GROCERIES)],
    })
    const line = lineOf(review, refOf(CSV_FILE_2, done))
    expect(line).toMatchObject({
      group: 'new',
      merged: [refOf(CSV_FILE, pending)],
      proposal: { action: 'create' },
    })
    expect(line.preselected).toBeNull()
  })

  it('MATCH-12.9 MATCH-12.14 a staged pending line listed again beside another payment’s completed line goes in by itself', () => {
    // Export 1: payment 1 pending. Export 2: payment 1 still pending, payment 2 completed 28 s later.
    const first = csv(0, '2026-11-07 07:55:12', -3800, 'Tankstelle Nord', { state: 'pending' })
    const copy = csv(1, '2026-11-07 07:55:12', -3800, 'Tankstelle Nord', { state: 'pending' })
    const second = csv(2, '2026-11-07 07:55:40', -3800, 'Tankstelle Nord')
    const review = build({
      files: [csvFile(), csvFile({ id: CSV_FILE_2 })],
      lines: [staged(CSV_FILE, first), staged(CSV_FILE_2, copy), staged(CSV_FILE_2, second)],
      rules: [textRule('1', 'Tankstelle Nord', GROCERIES)],
    })
    const payment1 = lineOf(review, refOf(CSV_FILE, first))
    expect(payment1).toMatchObject({ group: 'new', proposal: { action: 'create' } })
    expect(lineOf(review, refOf(CSV_FILE_2, second))).toMatchObject({
      group: 'new',
      proposal: { action: 'create' },
    })
    expect(allAsIsRefs(review)).toEqual(
      expect.arrayContaining([refOf(CSV_FILE, first), refOf(CSV_FILE_2, second)]),
    )
  })

  it('MATCH-12.14 a pending line waiting for a near completed line can be a transaction of its own', () => {
    const pending = csv(0, '2026-11-07 07:55:12', -3800, 'Tankstelle Nord', { state: 'pending' })
    const done = csv(0, '2026-11-07 07:55:40', -3800, 'Tankstelle Nord')
    const ref = refOf(CSV_FILE, pending)
    const base = {
      files: [csvFile(), csvFile({ id: CSV_FILE_2 })],
      rules: [textRule('1', 'Tankstelle Nord', GROCERIES)],
    }
    const waits = lineOf(
      build({ ...base, lines: [staged(CSV_FILE, pending), staged(CSV_FILE_2, done)] }),
      ref,
    )
    expect(waits.choices).toEqual([
      { kind: 'completed_by', ref: refOf(CSV_FILE_2, done) },
      { kind: 'separate' },
      { kind: 'ignore' },
    ])
    const own = lineOf(
      build({
        ...base,
        lines: [staged(CSV_FILE, pending, decide({ kind: 'separate' })), staged(CSV_FILE_2, done)],
      }),
      ref,
    )
    expect(own).toMatchObject({ group: 'new', proposal: { action: 'create' } })
    expect(own.why).toBe('Two separate transactions, as you chose.')
    expect(
      allAsIsRefs(
        build({
          ...base,
          lines: [
            staged(CSV_FILE, pending, decide({ kind: 'separate' })),
            staged(CSV_FILE_2, done),
          ],
        }),
      ),
    ).toEqual(expect.arrayContaining([ref, refOf(CSV_FILE_2, done)]))
  })

  /** A wall-clock moment `s` seconds after 07:55:00 on 7 Nov (made up). */
  const at = (s: number) =>
    `2026-11-07 07:${String(55 + Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`

  it('MATCH-12.14 the wait says how many seconds earlier or later, from 1 s to 60 s, whatever the zone', () => {
    // The gap is measured between two instants, so a run under another MT_TEST_TZ (test:zones) says the same.
    const { row, t } = pendingAt(at(12), -3800, 'Tankstelle Nord')
    const why = (started: string) => {
      const done = csv(0, started, -3800, 'Tankstelle Nord')
      const review = build({ recorded: [row], linked: linked(t), lines: [staged(CSV_FILE, done)] })
      return lineOf(review, refOf(CSV_FILE, done)).why
    }
    expect(why(at(13))).toBe('Your pending row may be it: it started 1 s earlier.')
    expect(why(at(11))).toBe('Your pending row may be it: it started 1 s later.')
    expect(why(at(71))).toBe('Your pending row may be it: it started 59 s earlier.')
    expect(why(at(72))).toBe('Your pending row may be it: it started 60 s earlier.')
    // 61 s: no longer "near" (the same text and day still waits as it always did, in other words).
    const far = csv(0, at(73), -3800, 'Tankstelle Nord')
    const farLine = lineOf(
      build({ recorded: [row], linked: linked(t), lines: [staged(CSV_FILE, far)] }),
      refOf(CSV_FILE, far),
    )
    expect(farLine.why ?? '').not.toMatch(/started \d+ s/)
    // Seeded gaps both ways, over the whole 1–60 s, from a pending row at 07:56:10.
    const base = pendingAt(at(70), -3800, 'Tankstelle Nord')
    const whyFrom = (started: string) => {
      const done = csv(0, started, -3800, 'Tankstelle Nord')
      const lines = [staged(CSV_FILE, done)]
      const review = build({ recorded: [base.row], linked: linked(base.t), lines })
      return lineOf(review, refOf(CSV_FILE, done)).why
    }
    expect(whyFrom(at(10))).toBe('Your pending row may be it: it started 60 s later.')
    expect(whyFrom(at(130))).toBe('Your pending row may be it: it started 60 s earlier.')
    const rng = seededRandom(1214)
    const cases = distinctCases()
    for (let i = 0; i < 60; i++) {
      const gap = rng.int(1, 60)
      const after = rng.pick([true, false])
      cases.add(`${gap}${after}`)
      expect(whyFrom(at(after ? 70 + gap : 70 - gap))).toBe(
        `Your pending row may be it: it started ${gap} s ${after ? 'earlier' : 'later'}.`,
      )
    }
    expect(cases.count).toBeGreaterThan(30)
  })

  it('MATCH-12.14 a pending line with no started moment is not near; it goes by its day', () => {
    const t = expense(-3800, '2026-11-07 12:00:00', { transaction_at_source: 'date' })
    const hold = pdf(0, '2026-11-07', -3800, 'Tankstelle Nord', { state: 'pending', balance: null })
    const [row] = recorded([{ line: hold, account: REVOLUT }])
    const done = csv(0, at(40), -3800, 'Tankstelle Nord')
    const review = build({
      recorded: [{ ...row!, transaction_id: t.id }],
      linked: linked(t),
      lines: [staged(CSV_FILE, done)],
    })
    expect(lineOf(review, refOf(CSV_FILE, done)).why ?? '').not.toMatch(/started \d+ s/)
  })

  it('MATCH-12.14 two pending rows within 60 s of one completed line wait together, nothing preselected or silent', () => {
    const a = pendingAt(at(12), -3800, 'Tankstelle Nord')
    const b = pendingAt(at(50), -3800, 'Tankstelle Nord')
    const done = csv(0, at(30), -3800, 'Tankstelle Nord')
    const ref = refOf(CSV_FILE, done)
    const base = { recorded: [a.row, b.row], linked: linked(a.t, b.t) }
    const review = build({ ...base, lines: [staged(CSV_FILE, done)] })
    const line = lineOf(review, ref)
    expect(line).toMatchObject({ group: 'waits', ticked: false, preselected: null, proposal: null })
    expect(line.candidates.map((c) => c.transaction.id).sort()).toEqual([a.t.id, b.t.id].sort())
    expect(allAsIsRefs(review)).not.toContain(ref)
    expect(tickedRefs(review)).toEqual([])
    // His pick completes exactly the row he chose, not the other.
    const picked = build({
      ...base,
      lines: [
        staged(
          CSV_FILE,
          done,
          decide({ kind: 'update_pending', overwrite: true, transaction_id: b.t.id }),
        ),
      ],
    })
    expect(lineOf(picked, ref).proposal).toMatchObject({
      action: 'complete',
      transaction_id: b.t.id,
    })
  })

  it('MATCH-12.14 two different payments within 60 s of each other both wait for a tick, none merged silently', () => {
    // Two fuel stops of −38.00 € on one card: one pending row, then two completed lines.
    const a = pendingAt(at(12), -3800, 'Tankstelle Nord')
    const first = csv(0, at(30), -3800, 'Tankstelle Nord')
    const second = csv(1, at(55), -3800, 'Tankstelle Nord')
    const review = build({
      recorded: [a.row],
      linked: linked(a.t),
      lines: [staged(CSV_FILE, first), staged(CSV_FILE, second)],
    })
    for (const l of [first, second]) {
      const line = lineOf(review, refOf(CSV_FILE, l))
      expect(line).toMatchObject({ group: 'waits', ticked: false, preselected: null })
    }
    expect(allAsIsRefs(review)).toEqual([])
    expect(tickedRefs(review)).toEqual([])
  })

  it('a waiting line no longer proposes a hold another line took', () => {
    const hold = pdf(0, '2026-11-07', -790, 'Corner Bakery', { state: 'pending', balance: null })
    const [row] = recorded([{ line: hold, account: REVOLUT }])
    const t = expense(-790, '2026-11-07 12:00:00', {
      id: row!.transaction_id!,
      transaction_at_source: 'bank',
    })
    const kiosk = pdf(0, '2026-11-07', -750, 'Kiosk', { state: 'reverted', balance: null })
    const bakery = pdf(1, '2026-11-09', -790, 'Corner Bakery', { balance: eur(40000) })
    const review = build({
      files: [pdfFile()],
      lines: [staged(PDF_FILE, kiosk), staged(PDF_FILE, bakery)],
      recorded: [row!],
      linked: linked(t),
    })
    expect(lineOf(review, refOf(PDF_FILE, bakery))).toMatchObject({
      group: 'completes',
      proposal: { action: 'complete', transaction_id: t.id },
    })
    const k = lineOf(review, refOf(PDF_FILE, kiosk))
    expect(k.group).toBe('dropped')
    expect(k.proposal).toBeNull()
  })
})

describe('buildReview: matching and transfers', () => {
  it('TZ-11.7 a receipt an hour off is proposed as the same payment', () => {
    const line = csv(0, '2026-11-07 10:05:12', -2450, 'Bistro')
    const receipt = expense(-2450, '2026-11-07 11:05:00', { transaction_at_source: 'receipt' })
    const review = build({ lines: [staged(CSV_FILE, line)], transactions: [receipt] })
    expect(lineOf(review, refOf(CSV_FILE, line))).toMatchObject({
      group: 'waits',
      reason: 'hour_off',
      preselected: { kind: 'add', transaction_id: receipt.id, use_bank_amount: false },
      proposal: { action: 'add', transaction_id: receipt.id },
      locked: false,
    })
  })

  it('a PDF line’s fee reaches matching', () => {
    const line = pdf(
      0,
      '2026-11-09',
      -1493,
      'Corner Shop',
      { balance: eur(40000) },
      { fee: eur(15) },
    )
    const typed = expense(-1478, '2026-11-07 17:20:00')
    const review = build({
      files: [pdfFile()],
      lines: [staged(PDF_FILE, line)],
      transactions: [typed],
    })
    const waits = lineOf(review, refOf(PDF_FILE, line))
    expect(waits).toMatchObject({ group: 'waits', reason: 'booking_date' })
    expect(waits.candidates[0]).toMatchObject({ exact_amount: true })
    expect(waits.candidates[0]!.reasons).toContain('the fee explains 0.15')
  })

  it('an ATM line is suggested only the move into its cash account', () => {
    const atm = csv(0, '2026-11-07 10:00:00', -10000, 'Cash at Sparkasse', {
      kind: 'atm',
      type: 'ATM',
    })
    const toIdbank = expense(-10000, '2026-11-07 16:00:00', {
      account_id__to: IDBANK,
      amount__to: amd(4000000),
      categories: [{ category_id: HOUSEHOLD, amount__from: eur(10000), amount__to: amd(4000000) }],
    })
    const review = build({ lines: [staged(CSV_FILE, atm)], transactions: [toIdbank] })
    const line = lineOf(review, refOf(CSV_FILE, atm))
    // Listed as a row the same day, never proposed: the default is a transaction of its own, a
    // move into the cash account, which needs no category (MATCH-07.7).
    expect(line.preselected).toEqual({ kind: 'separate' })
    expect(line.missing).toEqual([])
    expect(line.proposal).toMatchObject({
      action: 'create',
      input: { account_id__from: REVOLUT, account_id__to: CASH },
    })

    const toCash = expense(-10000, '2026-11-07 10:30:00', {
      account_id__to: CASH,
      categories: [{ category_id: HOUSEHOLD, amount__from: eur(10000), amount__to: eur(10000) }],
    })
    const withCash = build({ lines: [staged(CSV_FILE, atm)], transactions: [toIdbank, toCash] })
    expect(lineOf(withCash, refOf(CSV_FILE, atm))).toMatchObject({
      group: 'waits',
      reason: 'transfer_suggested',
      preselected: { kind: 'link_transfer', transaction_id: toCash.id },
      proposal: { action: 'add', transaction_id: toCash.id },
    })
  })

  it('a transfer naming one of your accounts adds to the transfer row you typed', () => {
    const line = csv(0, '2026-11-12 09:00:00', -20000, 'Transfer to ****5678', {
      kind: 'transfer',
      type: 'Transfer',
    })
    const row = expense(-20000, '2026-11-13 10:00:00', {
      account_id__to: IDBANK,
      amount__to: amd(7760000),
      categories: [{ category_id: HOUSEHOLD, amount__from: eur(20000), amount__to: amd(7760000) }],
    })
    const review = build({
      lines: [staged(CSV_FILE, line)],
      transactions: [row],
      rules: [rule('9', { type: 'identifier', identifier: '****5678' }, { account_id: IDBANK })],
    })
    const pair = lineOf(review, refOf(CSV_FILE, line))
    expect(pair).toMatchObject({
      group: 'pair',
      proposal: { action: 'add', transaction_id: row.id },
    })
    expect(review.lines.filter((l) => l.proposal?.action === 'create')).toEqual([])
  })

  it('a transfer with no rate waits until its far amount is typed', () => {
    const line = csv(0, '2026-11-12 09:00:00', -20000, 'Transfer to ****5678', {
      kind: 'transfer',
      type: 'Transfer',
    })
    const ref = refOf(CSV_FILE, line)
    const rules = [
      rule('9', { type: 'identifier', identifier: '****5678' }, { account_id: IDBANK }),
    ]
    const noRate = () => null
    const review = build({
      lines: [staged(CSV_FILE, line, { ticked: true })],
      rules,
      rateOn: noRate,
    })
    const waits = lineOf(review, ref)
    expect(waits).toMatchObject({
      group: 'waits',
      reason: 'no_rate',
      locked: false,
      proposal: null,
    })
    expect(waits.missing).toContain('rate')
    expect(allAsIsRefs(review)).not.toContain(ref)
    expect(tickedRefs(review)).not.toContain(ref)

    // Pavel types the amount that arrived.
    const planned = lineOf(build({ lines: [staged(CSV_FILE, line)], rules }), ref).proposal
    const input = planned && 'input' in planned ? planned.input : null
    expect(input).not.toBeNull()
    // The dialog keeps the far side's parts at 0 until the amount is typed; the review spreads it.
    const edit = {
      input: {
        ...input!,
        amount__to: amd(7800000),
        categories: [{ category_id: HOUSEHOLD, amount__from: eur(20000), amount__to: amd(0) }],
      },
      newTags: [],
    }
    const typed = lineOf(
      build({ lines: [staged(CSV_FILE, line, { edit })], rules, rateOn: noRate }),
      ref,
    )
    expect(typed.missing).toEqual([])
    expect(typed.group).toBe('new')
    expect(typed.proposal).toMatchObject({
      action: 'create',
      input: { amount__to: amd(7800000), categories: [{ amount__to: amd(7800000) }] },
    })
  })

  describe('MATCH-10.8 a pair naming the other account, and the transfer Pavel typed', () => {
    const transferKind = { kind: 'transfer', type: 'Transfer' } as const
    const files = [
      csvFile(),
      csvFile({ id: JOINT_FILE, answers: { 'revolut-csv|Current|EUR|': { account_id: JOINT } } }),
    ]
    const rules = [rule('9', { type: 'identifier', identifier: '****5678' }, { account_id: JOINT })]
    /** A pair Revolut EUR → Joint EUR of 200.00 €: the out leg at `at`, the in leg 30 minutes later. */
    const pairAt = (position: number, day: string) => ({
      out: csv(position, `${day} 09:00:00`, -20000, 'Transfer to ****5678', transferKind),
      in: csv(position, `${day} 09:30:00`, 20000, 'From Pavel', transferKind),
    })
    /** Pavel's transfer Revolut EUR → Joint EUR of 200.00 €, typed at `at`. */
    const typed = (at: string) =>
      expense(-20000, at, {
        account_id__to: JOINT,
        amount__to: eur(20000),
        categories: [{ category_id: HOUSEHOLD, amount__from: eur(20000), amount__to: eur(20000) }],
      })
    const reviewOf = (pairs: ReturnType<typeof pairAt>[], rows: Transaction[]) =>
      build({
        files,
        rules,
        answers: ANSWERED,
        transactions: rows,
        lines: pairs.flatMap((p) => [staged(CSV_FILE, p.out), staged(JOINT_FILE, p.in)]),
      })

    it('MATCH-10.8 adds to the one transfer typed two days later, without waiting', () => {
      const pair = pairAt(0, '2026-11-12')
      const row = typed('2026-11-14 10:00:00')
      const review = reviewOf([pair], [row])
      expect(allAsIsRefs(review)).toContain(refOf(CSV_FILE, pair.out))
      expect(lineOf(review, refOf(CSV_FILE, pair.out))).toMatchObject({
        refs: [refOf(CSV_FILE, pair.out), refOf(JOINT_FILE, pair.in)],
        group: 'adds',
        reason: null,
        proposal: { action: 'add', transaction_id: row.id },
      })
    })

    it('MATCH-10.8 a pair within the add window takes the transfer first; the far pair is a transfer of its own', () => {
      const row = typed('2026-11-14 10:00:00')
      const near = {
        out: csv(0, '2026-11-14 10:00:20', -20000, 'Transfer to ****5678', transferKind),
        in: csv(0, '2026-11-14 10:00:40', 20000, 'From Pavel', transferKind),
      }
      const far = pairAt(1, '2026-11-12')
      const review = reviewOf([near, far], [row])
      expect(lineOf(review, refOf(CSV_FILE, near.out))).toMatchObject({
        group: 'adds',
        proposal: { action: 'add', transaction_id: row.id },
      })
      expect(lineOf(review, refOf(CSV_FILE, far.out))).toMatchObject({
        refs: [refOf(CSV_FILE, far.out), refOf(JOINT_FILE, far.in)],
        proposal: { action: 'create' },
      })
    })

    it('MATCH-10.8 two far pairs that the one transfer fits both wait, neither proposing it', () => {
      const row = typed('2026-11-14 10:00:00')
      const before = pairAt(0, '2026-11-12')
      const after = pairAt(1, '2026-11-16')
      const review = reviewOf([before, after], [row])
      for (const pair of [before, after]) {
        const line = lineOf(review, refOf(CSV_FILE, pair.out))
        expect(line).toMatchObject({
          group: 'waits',
          reason: 'transfer_suggested',
          preselected: null,
          proposal: null,
        })
        expect(line.candidates.map((c) => c.transaction.id)).toEqual([row.id])
      }
    })
  })

  it('a lone first leg is proposed as a transfer and waits', () => {
    const at = '2026-11-07 15:00:00'
    const first = csv(0, at, -5000, 'To Pavel Joint', { kind: 'transfer', type: 'Transfer' })
    const [leg] = recorded([{ line: first, account: REVOLUT }])
    const expenseRow = expense(-5000, at, {
      id: leg!.transaction_id!,
      transaction_at_source: 'bank',
    })
    const arrives = csv(0, at, 5000, 'From Pavel', { kind: 'transfer', type: 'Transfer' })
    const review = build({
      files: [
        csvFile({ id: JOINT_FILE, answers: { 'revolut-csv|Current|EUR|': { account_id: JOINT } } }),
      ],
      lines: [staged(JOINT_FILE, arrives)],
      loneLegs: [{ transaction: expenseRow, line: leg! }],
    })
    const line = lineOf(review, refOf(JOINT_FILE, arrives))
    expect(line).toMatchObject({
      group: 'waits',
      reason: 'lone_leg',
      preselected: { kind: 'link_transfer', transaction_id: expenseRow.id },
      proposal: {
        action: 'add',
        transaction_id: expenseRow.id,
        patch: { account_id__to: JOINT, amount__to: eur(5000) },
      },
    })
  })

  describe('a pocket move imported in two separate Imports (MTKR-347)', () => {
    const AT = '2026-11-07 16:40:12'
    /** The Current line naming the pocket, as `cents` moved on Current: a deposit into the pocket is money out. */
    const currentLine = (cents: number, text = cents < 0 ? 'To Holiday' : 'From Holiday') =>
      csv(0, AT, cents, text, { kind: 'transfer', type: 'Transfer', completed: AT })
    /** The row an Import made of that line alone: an expense or an income on Current (MATCH-08.6 needs a pocket statement to pair). */
    const lone = (cents: number, side: 'current' | 'pocket', over: Partial<Transaction> = {}) => {
      const money = eur(Math.abs(cents))
      const own = side === 'current' ? REVOLUT : HOLIDAY
      // Current moved `cents`; the pocket moved the opposite.
      const goesOut = side === 'current' ? cents < 0 : cents > 0
      return expense(-Math.abs(cents), side === 'current' ? AT : '2026-11-07 12:00:00', {
        account_id__from: goesOut ? own : null,
        account_id__to: goesOut ? null : own,
        transaction_at_source: side === 'current' ? 'bank' : 'date',
        categories: [{ category_id: HOUSEHOLD, amount__from: money, amount__to: money }],
        ...over,
      })
    }
    const savingsLine = (cents: number) => saving(0, '2026-11-07', cents, 'A move of Holiday', 30000)

    for (const cents of [-12000, 5000]) {
      it(`MATCH-08.10 the savings statement's move of an Import later is the other side of the Current line's row (${cents < 0 ? 'a deposit into' : 'a withdrawal from'} the pocket)`, () => {
        const current = currentLine(cents)
        const row = lone(cents, 'current')
        const [leg] = recorded([
          { line: current, account: REVOLUT, over: { transaction_id: row.id } },
        ])
        const move = savingsLine(-cents)
        const review = build({
          files: [csvFile(), savingsFile()],
          lines: [staged(SAVINGS_FILE, move)],
          transactions: [row],
          recorded: [leg!],
          linked: linked(row),
          loneLegs: [{ transaction: row, line: leg! }],
          answers: ANSWERED,
        })
        expect(review.lines.length).toBe(1)
        const line = lineOf(review, refOf(SAVINGS_FILE, move))
        expect(line).toMatchObject({
          group: 'waits',
          reason: 'lone_leg',
          preselected: { kind: 'link_transfer', transaction_id: row.id },
          proposal: {
            action: 'add',
            transaction_id: row.id,
            patch:
              cents < 0
                ? { account_id__to: HOLIDAY, amount__to: eur(12000) }
                : { account_id__from: HOLIDAY, amount__from: eur(5000) },
          },
        })
      })

      it(`MATCH-08.10 the Current line of an Import later is the other side of the savings statement's row, at its own time (${cents < 0 ? 'a deposit into' : 'a withdrawal from'} the pocket)`, () => {
        const move = savingsLine(-cents)
        const row = lone(cents, 'pocket')
        const [leg] = recorded([
          { line: move, account: HOLIDAY, over: { transaction_id: row.id } },
        ])
        const current = currentLine(cents)
        const review = build({
          files: [csvFile(), savingsFile()],
          lines: [staged(CSV_FILE, current)],
          transactions: [row],
          recorded: [leg!],
          linked: linked(row),
          loneLegs: [{ transaction: row, line: leg! }],
          answers: ANSWERED,
        })
        expect(review.lines.length).toBe(1)
        const line = lineOf(review, refOf(CSV_FILE, current))
        expect(line).toMatchObject({
          group: 'waits',
          reason: 'lone_leg',
          preselected: { kind: 'link_transfer', transaction_id: row.id },
          proposal: {
            action: 'add',
            transaction_id: row.id,
            patch: {
              ...(cents < 0
                ? { account_id__from: REVOLUT, amount__from: eur(12000) }
                : { account_id__to: REVOLUT, amount__to: eur(5000) }),
              // The savings statement gave a date only: the transfer takes the Current line's time (MATCH-08.8).
              transaction_at: momentFromWallSeconds('2026-11-07', '16:40:12', BERLIN),
              transaction_at_source: 'bank',
            },
          },
        })
      })
    }

    it('MATCH-08.10 it is never the other side without the pocket named, the right way round, on that day, at that amount', () => {
      const cents = -12000
      const tryWith = (text: string, day: string, savedCents: number) => {
        const current = currentLine(cents, text)
        const row = lone(cents, 'current')
        const [leg] = recorded([
          { line: current, account: REVOLUT, over: { transaction_id: row.id } },
        ])
        const move = saving(0, day, savedCents, 'A move of Holiday', 30000)
        const review = build({
          files: [csvFile(), savingsFile()],
          lines: [staged(SAVINGS_FILE, move)],
          transactions: [row],
          recorded: [leg!],
          linked: linked(row),
          loneLegs: [{ transaction: row, line: leg! }],
          answers: ANSWERED,
        })
        return lineOf(review, refOf(SAVINGS_FILE, move))
      }
      expect(tryWith('To Holiday', '2026-11-07', 12000).reason).toBe('lone_leg')
      expect(tryWith('To Travel', '2026-11-07', 12000).reason).not.toBe('lone_leg')
      expect(tryWith('From Holiday', '2026-11-07', 12000).reason).not.toBe('lone_leg')
      expect(tryWith('To Holiday', '2026-11-08', 12000).reason).not.toBe('lone_leg')
      expect(tryWith('To Holiday', '2026-11-07', 11000).reason).not.toBe('lone_leg')
    })

    it("MATCH-08.10 savings first, a Current line naming the pocket the wrong way round, another pocket, another day or amount is not the other side", () => {
      // The statement's deposit of 120.00 € made an income into Holiday; Current's line must be money out, "To Holiday".
      const move = savingsLine(12000)
      const row = lone(-12000, 'pocket')
      const [leg] = recorded([{ line: move, account: HOLIDAY, over: { transaction_id: row.id } }])
      const tryWith = (text: string, cents: number, started: string) => {
        const current = csv(0, started, cents, text, {
          kind: 'transfer',
          type: 'Transfer',
          completed: started,
        })
        const review = build({
          files: [csvFile(), savingsFile()],
          lines: [staged(CSV_FILE, current)],
          transactions: [row],
          recorded: [leg!],
          linked: linked(row),
          loneLegs: [{ transaction: row, line: leg! }],
          answers: ANSWERED,
        })
        return lineOf(review, refOf(CSV_FILE, current)).reason
      }
      expect(tryWith('To Holiday', -12000, AT)).toBe('lone_leg')
      expect(tryWith('From Holiday', -12000, AT)).not.toBe('lone_leg')
      expect(tryWith('To Travel', -12000, AT)).not.toBe('lone_leg')
      expect(tryWith('To Holiday', -12000, '2026-11-08 16:40:12')).not.toBe('lone_leg')
      expect(tryWith('To Holiday', -11000, AT)).not.toBe('lone_leg')
    })
  })

  it('a refund takes the category of a payment from before the files', () => {
    const refund = csv(0, '2026-11-07 10:00:00', 2000, 'Zara', {
      kind: 'card_refund',
      type: 'Card Refund',
    })
    const payment = expense(-2000, '2026-09-28 16:00:00', {
      merchant_id: ZARA,
      categories: [{ category_id: HOUSEHOLD, amount__from: eur(2000), amount__to: eur(2000) }],
    })
    const review = build({ lines: [staged(CSV_FILE, refund)], refundable: [payment] })
    const line = lineOf(review, refOf(CSV_FILE, refund))
    expect(line.guess?.category).toEqual({
      value: HOUSEHOLD,
      source: { kind: 'refunded', transaction_id: payment.id },
    })
    expect(line.group).toBe('new')
  })
})

describe('buildReview: Pavel’s decisions and edits', () => {
  it('Pick one of my rows corrects the row picked', () => {
    const line = csv(0, '2026-11-07 18:31:04', -1862, 'Yerevan City')
    const ref = refOf(CSV_FILE, line)
    const row = expense(-1830, '2026-11-07 15:30:00')
    const review = build({
      lines: [staged(CSV_FILE, line, decide({ kind: 'pick', transaction_id: row.id }))],
      transactions: [row],
      pickable: new Map([[ref, [row]]]),
    })
    const picked = lineOf(review, ref)
    expect(picked).toMatchObject({ group: 'adds', ticked: true, highlight: true })
    expect(picked.proposal).toMatchObject({ action: 'add', transaction_id: row.id })
    expect(picked.preview).toMatchObject({
      amount__from: eur(1862),
      amount__to: eur(1862),
      transaction_at: wall('2026-11-07 18:31:04'),
      transaction_at_source: 'bank',
    })
  })

  it('two lines never add to one row', () => {
    // Two transfers dated the same day, one row the day before: both wait, listing it.
    const a = pdf(0, '2026-11-10', -6300, 'Stadtwerke', { kind: 'transfer' }, { card: null })
    const b = pdf(1, '2026-11-10', -6300, 'Stadtwerke', { kind: 'transfer' }, { card: null })
    const row = expense(-6300, '2026-11-09 08:00:00')
    const pickable = new Map([
      [refOf(PDF_FILE, a), [row]],
      [refOf(PDF_FILE, b), [row]],
    ])
    const base = { files: [pdfFile()], transactions: [row], pickable }
    const both = build({ ...base, lines: [staged(PDF_FILE, a), staged(PDF_FILE, b)] })
    for (const l of [a, b]) {
      expect(lineOf(both, refOf(PDF_FILE, l)).candidates.map((c) => c.transaction.id)).toEqual([
        row.id,
      ])
    }

    const add: Decision = { kind: 'add', transaction_id: row.id, use_bank_amount: false }
    const one = build({ ...base, lines: [staged(PDF_FILE, a, decide(add)), staged(PDF_FILE, b)] })
    expect(lineOf(one, refOf(PDF_FILE, a))).toMatchObject({
      group: 'adds',
      proposal: { transaction_id: row.id },
    })
    const other = lineOf(one, refOf(PDF_FILE, b))
    expect(other.candidates.map((c) => c.transaction.id)).not.toContain(row.id)
    expect(other.choices.some((c) => 'transaction_id' in c && c.transaction_id === row.id)).toBe(
      false,
    )

    // A second pick of it is refused.
    const twice = build({
      ...base,
      lines: [
        staged(PDF_FILE, a, decide(add)),
        staged(PDF_FILE, b, decide({ kind: 'pick', transaction_id: row.id })),
      ],
    })
    const refused = lineOf(twice, refOf(PDF_FILE, b))
    expect(refused.proposal).not.toMatchObject({ transaction_id: row.id })
    expect(
      twice.lines.filter(
        (l) => l.proposal && 'transaction_id' in l.proposal && l.proposal.transaction_id === row.id,
      ),
    ).toHaveLength(1)
  })

  it('Decide moves a line to the group it chose, ticked', () => {
    const late = csv(0, '2026-11-07 09:12:30', -1240, 'Lidl')
    const row = expense(-1240, '2026-11-07 19:40:00')
    const ref = refOf(CSV_FILE, late)
    const base = { transactions: [row], rules: [textRule('1', 'Lidl', GROCERIES)] }
    expect(lineOf(build({ ...base, lines: [staged(CSV_FILE, late)] }), ref)).toMatchObject({
      group: 'waits',
      ticked: false,
    })
    const added = lineOf(
      build({
        ...base,
        lines: [
          staged(
            CSV_FILE,
            late,
            decide({ kind: 'add', transaction_id: row.id, use_bank_amount: false }),
          ),
        ],
      }),
      ref,
    )
    expect(added).toMatchObject({
      group: 'adds',
      ticked: true,
      proposal: { action: 'add', transaction_id: row.id },
    })
    const separate = lineOf(
      build({ ...base, lines: [staged(CSV_FILE, late, decide({ kind: 'separate' }))] }),
      ref,
    )
    expect(separate).toMatchObject({ group: 'new', ticked: true, proposal: { action: 'create' } })
    const ignored = lineOf(
      build({ ...base, lines: [staged(CSV_FILE, late, decide({ kind: 'ignore' }))] }),
      ref,
    )
    expect(ignored).toMatchObject({
      group: 'seen',
      ticked: true,
      why: 'Ignored by you.',
      proposal: { action: 'ignore' },
    })
  })

  it('three lines combined become one transaction of their sum', () => {
    const file = csvFile({ answers: { 'revolut-csv|Current|AMD|': { account_id: IDBANK } } })
    const taxi = [200000, 150000, 200000].map((luma, i) =>
      csv(i, `2026-11-07 2${i}:00:00`, -luma, 'Yandex Go', {
        currency: 'AMD',
        amount: amd(-luma),
        fee: amd(0),
        balance: amd(1000000 - i),
      }),
    )
    const head = refOf(CSV_FILE, taxi[0]!)
    const review = build({
      files: [file],
      lines: taxi.map((l) => staged(CSV_FILE, l, { combine: head })),
      rules: [textRule('1', 'Yandex Go', HOUSEHOLD)],
    })
    expect(review.lines).toHaveLength(1)
    const one = review.lines[0]!
    expect(one.refs).toEqual(taxi.map((l) => refOf(CSV_FILE, l)))
    expect(one.group).toBe('new')
    expect(one.proposal).toMatchObject({
      action: 'create',
      input: { amount__from: amd(550000), account_id__from: IDBANK },
    })
    const summary =
      one.proposal && 'input' in one.proposal ? one.proposal.input.description__auto : null
    expect(summary?.text).toBe('Yandex Go\nYandex Go\nYandex Go')
  })

  it('a kept edit with the bank’s time keeps the source bank; one with a changed time is typed', () => {
    const nahkauf = csv(0, '2026-11-07 18:41:07', -1199, 'nahkauf')
    const ref = refOf(CSV_FILE, nahkauf)
    const plan = lineOf(
      build({ lines: [staged(CSV_FILE, nahkauf, { ticked: true })] }),
      ref,
    ).proposal
    const input = plan && 'input' in plan ? plan.input : null
    const parts = [{ category_id: HOUSEHOLD, amount__from: eur(1199), amount__to: eur(1199) }]
    const edit = (at: string) => ({
      input: {
        ...input!,
        categories: parts,
        transaction_at: wall(at),
        transaction_at_source: 'typed' as const,
      },
      newTags: [],
    })
    const same = lineOf(
      build({ lines: [staged(CSV_FILE, nahkauf, { edit: edit('2026-11-07 18:41:00') })] }),
      ref,
    )
    expect(same.proposal).toMatchObject({
      input: { transaction_at: wall('2026-11-07 18:41:07'), transaction_at_source: 'bank' },
    })
    const moved = lineOf(
      build({ lines: [staged(CSV_FILE, nahkauf, { edit: edit('2026-11-07 18:45:00') })] }),
      ref,
    )
    expect(moved.proposal).toMatchObject({
      input: { transaction_at: wall('2026-11-07 18:45:00'), transaction_at_source: 'typed' },
    })
  })

  it('TZ-12.9 a kept edit replaces the guess but keeps the summary and the seconds', () => {
    const rewe = csv(0, '2026-11-07 18:41:07', -3120, 'REWE.de')
    const ref = refOf(CSV_FILE, rewe)
    const plan = lineOf(build({ lines: [staged(CSV_FILE, rewe)] }), ref).proposal
    const input = plan && 'input' in plan ? plan.input : null
    expect(input?.categories[0]!.category_id).toBe(GROCERIES)
    const edit = {
      input: {
        ...input!,
        categories: [{ category_id: HOUSEHOLD, amount__from: eur(3120), amount__to: eur(3120) }],
        transaction_at: wall('2026-11-07 18:41:00'),
        description__auto: null,
        description__user: 'for the party',
      },
      newTags: [],
    }
    const kept = lineOf(build({ lines: [staged(CSV_FILE, rewe, { edit })] }), ref).proposal
    expect(kept).toMatchObject({
      input: {
        categories: [{ category_id: HOUSEHOLD }],
        description__user: 'for the party',
        description__auto: input!.description__auto,
        transaction_at: wall('2026-11-07 18:41:07'),
      },
    })
  })

  it('TZ-12.9 TZ-03.3 a kept edit that only picks another zone keeps the bank\'s instant and `bank`', () => {
    const rewe = csv(0, '2026-11-07 18:41:07', -3120, 'REWE.de')
    const ref = refOf(CSV_FILE, rewe)
    const plan = lineOf(build({ lines: [staged(CSV_FILE, rewe)] }), ref).proposal
    const input = plan && 'input' in plan ? plan.input : null
    expect(input?.transaction_at_source).toBe('bank')
    // What the dialog keeps when only Tbilisi is picked (toKeptEdit, ruling C4): the bank's
    // instant told in Tbilisi, still `bank`.
    const tbilisi = momentAt(new Date(input!.transaction_at.local), 'Asia/Tbilisi')
    const zoned = { input: { ...input!, transaction_at: tbilisi }, newTags: [] }
    const kept = lineOf(build({ lines: [staged(CSV_FILE, rewe, { edit: zoned })] }), ref).proposal
    expect(kept).toMatchObject({
      input: { transaction_at: tbilisi, transaction_at_source: 'bank' },
    })
    // A time typed there is typed.
    const typedAt = momentFromWallSeconds('2026-11-07', '21:50:00', 'Asia/Tbilisi')
    const typed = {
      input: { ...input!, transaction_at: typedAt, transaction_at_source: 'typed' as const },
      newTags: [],
    }
    const retimed = lineOf(build({ lines: [staged(CSV_FILE, rewe, { edit: typed })] }), ref).proposal
    expect(retimed).toMatchObject({ input: { transaction_at: typedAt, transaction_at_source: 'typed' } })
  })

  it('a kept edit follows a merged tag, and a deleted one goes back to the guess', () => {
    const nahkauf = csv(0, '2026-11-07 18:41:07', -1199, 'nahkauf')
    const ref = refOf(CSV_FILE, nahkauf)
    const plan = lineOf(
      build({ lines: [staged(CSV_FILE, nahkauf, { ticked: true })] }),
      ref,
    ).proposal
    const input = plan && 'input' in plan ? plan.input : null
    const OLD = asShortId('catOldHouse1')
    const edit = {
      input: {
        ...input!,
        categories: [{ category_id: OLD, amount__from: eur(1199), amount__to: eur(1199) }],
      },
      newTags: [],
    }
    const merged = tag(OLD, 'category', 'Home', {
      merged_into_id: HOUSEHOLD,
      deleted_at_utc: new Date(),
    })
    const followed = lineOf(
      build({ lines: [staged(CSV_FILE, nahkauf, { edit })], tags: [...TAGS, merged] }),
      ref,
    )
    expect(followed.proposal).toMatchObject({ input: { categories: [{ category_id: HOUSEHOLD }] } })
    const deleted = tag(OLD, 'category', 'Home', { deleted_at_utc: new Date() })
    const back = lineOf(
      build({ lines: [staged(CSV_FILE, nahkauf, { edit })], tags: [...TAGS, deleted] }),
      ref,
    )
    expect(back.missing).toEqual(['category'])
  })

  it('a kept edit whose category was deleted keeps its amounts with no category, which an expense lacks', () => {
    const rewe = csv(0, '2026-11-07 18:41:07', -3120, 'REWE.de')
    const ref = refOf(CSV_FILE, rewe)
    const plan = lineOf(build({ lines: [staged(CSV_FILE, rewe)] }), ref).proposal
    const input = plan && 'input' in plan ? plan.input : null
    const OLD = asShortId('catOldHouse1')
    const edit = {
      input: {
        ...input!,
        amount__to: amd(1250000),
        categories: [
          { category_id: HOUSEHOLD, amount__from: eur(1000), amount__to: amd(400000) },
          { category_id: OLD, amount__from: eur(2120), amount__to: amd(850000) },
        ],
      },
      newTags: [],
    }
    const deleted = tag(OLD, 'category', 'Home', { deleted_at_utc: new Date() })
    const line = lineOf(
      build({ lines: [staged(CSV_FILE, rewe, { edit, ticked: true })], tags: [...TAGS, deleted] }),
      ref,
    )
    expect(line).toMatchObject({ group: 'waits', reason: 'incomplete', missing: ['category'] })
    const proposed = line.proposal && 'input' in line.proposal ? line.proposal.input : null
    expect(proposed?.amount__to).toEqual(amd(1250000))
    expect(proposed?.categories).toEqual([
      { category_id: HOUSEHOLD, amount__from: eur(1000), amount__to: amd(400000) },
      { category_id: null, amount__from: eur(2120), amount__to: amd(850000) },
    ])
  })
})

describe('buildReview: seen before', () => {
  it('a seen line is not offered, an ignored one can be imported again', () => {
    const seenLine = csv(0, '2026-11-07 10:00:00', -1000, 'Bakery')
    const ignoredLine = csv(1, '2026-11-07 11:00:00', -2000, 'Butcher')
    const rows = recorded([
      { line: seenLine, account: REVOLUT },
      { line: ignoredLine, account: REVOLUT, over: { state: 'skipped', transaction_id: null } },
    ])
    const t = expense(-1000, '2026-11-07 10:00:00', { id: rows[0]!.transaction_id! })
    const lines = [staged(CSV_FILE, seenLine), staged(CSV_FILE, ignoredLine)]
    const rules = [textRule('1', 'Butcher', GROCERIES)]
    const review = build({ lines, recorded: rows, linked: linked(t), rules })
    const seen = lineOf(review, refOf(CSV_FILE, seenLine))
    expect(seen).toMatchObject({ group: 'seen', ticked: false, proposal: null, choices: [] })
    const ignored = lineOf(review, refOf(CSV_FILE, ignoredLine))
    expect(ignored).toMatchObject({ group: 'seen', ticked: false, why: 'Ignored earlier.' })
    expect(ignored.choices).toEqual([{ kind: 'import_again' }])
    expect(allAsIsRefs(review)).toEqual([])

    const again = build({
      lines: [
        staged(CSV_FILE, seenLine),
        staged(CSV_FILE, ignoredLine, decide({ kind: 'import_again' })),
      ],
      recorded: rows,
      linked: linked(t),
      rules,
    })
    expect(lineOf(again, refOf(CSV_FILE, ignoredLine))).toMatchObject({
      group: 'new',
      ticked: true,
      proposal: { action: 'create' },
    })

    // A seen line whose transaction was deleted comes back by hand, on the same id.
    const deleted = lineOf(build({ lines, recorded: rows, rules }), refOf(CSV_FILE, seenLine))
    expect(deleted).toMatchObject({
      group: 'seen',
      transaction_deleted: true,
      ticked: false,
      proposal: { action: 'revive', id: t.id },
    })
  })
})

describe('buildReview: the review focus', () => {
  it('twins typed by hand pair with their own rows in time order', () => {
    const first = csv(0, '2026-11-07 18:30:20', -790, 'Uber')
    const second = csv(1, '2026-11-07 18:30:50', -790, 'Uber')
    const rowA = expense(-790, '2026-11-07 18:30:00')
    const rowB = expense(-790, '2026-11-07 18:30:00')
    const review = build({
      lines: [staged(CSV_FILE, second), staged(CSV_FILE, first)],
      transactions: [rowB, rowA],
    })
    // Rows typed at one minute go in the order they were typed (their UUIDv7 ids).
    expect(lineOf(review, refOf(CSV_FILE, first)).proposal).toMatchObject({
      action: 'add',
      transaction_id: rowA.id,
    })
    expect(lineOf(review, refOf(CSV_FILE, second)).proposal).toMatchObject({
      action: 'add',
      transaction_id: rowB.id,
    })
  })

  it('a CSV and its PDF in one review are one line, with the PDF’s purchase side', () => {
    const card = csv(0, '2026-11-07 13:04:10', -1862, 'Yerevan City', {
      completed: '2026-11-08 09:00:00',
      balance: eur(50000),
    })
    const booked = pdf(
      0,
      '2026-11-08',
      -1862,
      'Yerevan City',
      { balance: eur(50000) },
      { purchase: amd(800000) },
    )
    const review = build({
      files: [csvFile(), pdfFile()],
      lines: [staged(CSV_FILE, card), staged(PDF_FILE, booked)],
      rules: [textRule('1', 'Yerevan City', GROCERIES)],
    })
    expect(review.lines).toHaveLength(1)
    const one = review.lines[0]!
    expect(one).toMatchObject({
      ref: refOf(CSV_FILE, card),
      merged: [refOf(PDF_FILE, booked)],
      group: 'new',
    })
    expect(one.key?.source).toBe('revolut-csv')
    expect(one.proposal).toMatchObject({
      action: 'create',
      input: {
        amount__from: eur(1862),
        amount__to: amd(800000),
        transaction_at: wall('2026-11-07 13:04:10'),
        description__auto: { source: 'Revolut CSV + PDF', paid: '8000.00 AMD' },
      },
    })
  })
})

describe('buildReview: amounts as the account saw them', () => {
  it('drops a 0.00 line but keeps a charge, whose whole amount is its fee', () => {
    const closing = csv(0, '2026-11-07 08:00:00', 0, 'Closing transaction', {
      kind: 'transfer',
      type: 'Transfer',
    })
    const charge = csv(1, '2026-11-07 09:00:00', 0, 'Metal plan fee', {
      kind: 'charge',
      type: 'Charge',
      fee: eur(1399),
    })
    const review = build({ lines: [staged(CSV_FILE, closing), staged(CSV_FILE, charge)] })
    expect(lineOf(review, refOf(CSV_FILE, closing)).group).toBe('dropped')
    expect(lineOf(review, refOf(CSV_FILE, charge))).toMatchObject({
      group: 'new',
      proposal: {
        action: 'create',
        input: {
          amount__from: eur(1399),
          categories: [{ category_id: FEES, amount__from: eur(1399) }],
        },
      },
    })
  })

  it('a CSV line’s fee reaches matching: the row typed with what left the account is the same payment', () => {
    const line = csv(0, '2026-11-07 18:30:20', -1478, 'Corner Shop', { fee: eur(15) })
    const typed = expense(-1493, '2026-11-07 18:30:00')
    const review = build({ lines: [staged(CSV_FILE, line)], transactions: [typed] })
    const added = lineOf(review, refOf(CSV_FILE, line))
    expect(added).toMatchObject({
      group: 'adds',
      proposal: { action: 'add', transaction_id: typed.id },
    })
    // The fee goes into its own part; the total stays what left the account.
    expect(added.preview).toMatchObject({
      amount__from: eur(1493),
      categories: [
        { category_id: GROCERIES, amount__from: eur(1478) },
        { category_id: FEES, amount__from: eur(15) },
      ],
    })
  })
})

describe('buildReview: every choice offered does what it says', () => {
  /** What a line decided `d` must propose. */
  function reflects(line: ReviewLine, d: Decision): boolean {
    const p = line.proposal
    switch (d.kind) {
      case 'ignore':
        return p?.action === 'ignore'
      case 'separate':
      case 'new_transfer':
        return p?.action === 'create' || (line.group === 'waits' && line.reason === 'incomplete')
      case 'add':
      case 'pick':
      case 'link_transfer':
        return p?.action === 'add' && p.transaction_id === d.transaction_id
      case 'update_pending':
        return p?.action === 'complete' || p?.action === 'record'
      case 'delete_pending':
        return p?.action === 'delete'
      case 'import_again':
        return p?.action === 'create' || p?.action === 'revive'
      case 'pocket':
      case 'account':
        return line.account_id === d.account_id
      case 'completed_by':
        // The pending line shows as the staged completed line it is (that line holds it), or is
        // recorded replaced by the recorded one.
        return 'ref' in d ? line.ref === d.ref : p?.action === 'replace' && p.line_id === d.line_id
    }
  }

  it('each decision on a waiting, completing, pending or pocket line is taken', () => {
    // A completion, a pending row to choose among, a line naming no pocket, a same-day row.
    const pendingLine = csv(0, '2026-11-07 18:30:20', -790, 'Uber', { state: 'pending' })
    const amount = eur(790)
    const at = wall('2026-11-07 18:30:20')
    const rows = recorded([
      {
        line: pendingLine,
        account: REVOLUT,
        over: {
          written: {
            amount__from: amount,
            amount__to: amount,
            transaction_at: { local: at.local, zone: at.zone },
          },
        },
      },
    ])
    const pendingRow = expense(-790, '2026-11-07 18:30:20', {
      id: rows[0]!.transaction_id!,
      transaction_at_source: 'bank',
    })
    const done = csv(0, '2026-11-07 18:30:20', -790, 'Uber')
    const late = csv(1, '2026-11-07 09:12:30', -1240, 'Lidl')
    const sameDay = expense(-1240, '2026-11-07 19:40:00')
    const other = expense(-1240, '2026-11-06 12:00:00')
    const named = csv(2, '2026-11-07 08:00:00', 5000, 'To EUR Holiday', {
      kind: 'transfer',
      type: 'Transfer',
      product: 'Deposit',
      pocket: 'Holiday',
    })
    const none = csv(3, '2026-11-07 09:30:00', -1200, 'RevPayment supporting withdrawal', {
      kind: 'transfer',
      type: 'Transfer',
      product: 'Deposit',
      pocket: null,
    })
    const file = csvFile({
      answers: {
        'revolut-csv|Current|EUR|': { account_id: REVOLUT },
        'revolut-csv|Deposit|EUR|Holiday': { account_id: HOLIDAY },
      },
    })
    const lines = [done, late, named, none]
    const base = {
      files: [file],
      recorded: rows,
      linked: linked(pendingRow),
      transactions: [sameDay, other],
      rules: [textRule('1', 'Lidl', GROCERIES), textRule('2', 'Uber', HOUSEHOLD)],
      pickable: new Map(lines.map((l) => [refOf(CSV_FILE, l), [other]])),
    }
    // As the store writes a choice: a pocket or an account is the line's `account_id`, kept apart
    // from the decision on what becomes of it. The line naming no pocket starts with Holiday chosen.
    const start = (x: ParsedLine): LineChoice | null =>
      x === none ? { account_id: HOLIDAY } : null
    const choose = (x: ParsedLine, d: Decision): LineChoice =>
      d.kind === 'pocket' || d.kind === 'account'
        ? { ...start(x), account_id: d.account_id }
        : { ...start(x), decision: d }
    let tried = 0
    for (const startPocket of [false, true]) {
      const first = (x: ParsedLine) => (startPocket ? start(x) : null)
      const plain = build({ ...base, lines: lines.map((x) => staged(CSV_FILE, x, first(x))) })
      for (const l of lines) {
        const ref = refOf(CSV_FILE, l)
        for (const d of lineOf(plain, ref).choices) {
          const decided = build({
            ...base,
            lines: lines.map((x) =>
              staged(CSV_FILE, x, x === l ? (startPocket ? choose(x, d) : decide(d)) : first(x)),
            ),
          })
          const line = lineOf(decided, ref)
          expect({ ref, d, ok: reflects(line, d) }).toEqual({ ref, d, ok: true })
          // A line given a pocket keeps it whatever else is decided for it.
          const keepsPocket =
            startPocket && l === none && d.kind !== 'pocket' && d.kind !== 'account'
          expect({ d, account: keepsPocket ? line.account_id : HOLIDAY }).toEqual({
            d,
            account: HOLIDAY,
          })
          tried += 1
        }
      }
    }
    expect(tried).toBeGreaterThan(20)
  })

  it('a pick or an add needs the row’s leg on the line’s side', () => {
    const line = csv(0, '2026-11-07 18:31:04', -1862, 'Yerevan City')
    const ref = refOf(CSV_FILE, line)
    const income = expense(-1862, '2026-11-07 15:30:00', {
      account_id__from: null,
      account_id__to: REVOLUT,
    })
    const review = build({
      lines: [staged(CSV_FILE, line, decide({ kind: 'pick', transaction_id: income.id }))],
      transactions: [income],
      pickable: new Map([[ref, [income]]]),
    })
    const l = lineOf(review, ref)
    expect(l.proposal).not.toMatchObject({ transaction_id: income.id })
    expect(has(l.choices, { kind: 'pick', transaction_id: income.id })).toBe(false)
  })
})

describe('buildReview: a statement dropped again beside its other source', () => {
  it('a recorded CSV line dropped again with its PDF brings the PDF’s purchase side', () => {
    const card = csv(0, '2026-11-07 13:04:10', -1862, 'Yerevan City', {
      completed: '2026-11-08 09:00:00',
      balance: eur(50000),
    })
    const [row] = recorded([{ line: card, account: REVOLUT }])
    const t = expense(-1862, '2026-11-07 13:04:10', {
      id: row!.transaction_id!,
      description__auto: { text: 'Yerevan City' },
    })
    const booked = pdf(
      0,
      '2026-11-08',
      -1862,
      'Yerevan City',
      { balance: eur(50000) },
      { purchase: amd(800000) },
    )
    const review = build({
      files: [csvFile(), pdfFile()],
      lines: [staged(CSV_FILE, card), staged(PDF_FILE, booked)],
      recorded: [row!],
      linked: linked(t),
    })
    expect(lineOf(review, refOf(CSV_FILE, card))).toMatchObject({ group: 'seen', bridged: false })
    const pdfLine = review.lines.find((l) => l.refs.includes(refOf(PDF_FILE, booked)))
    expect(pdfLine).toMatchObject({
      group: 'seen',
      bridged: true,
      proposal: { action: 'add', transaction_id: t.id, patch: { amount__to: amd(800000) } },
    })
  })

  it('a PDF after its CSV gives the foreign amount to the priced parts, not the fee part', () => {
    const card = csv(0, '2026-11-07 13:04:10', -1847, 'Yerevan City', {
      fee: eur(15),
      completed: '2026-11-08 09:00:00',
      balance: eur(50000),
    })
    const [row] = recorded([{ line: card, account: REVOLUT }])
    const t = expense(-1862, '2026-11-07 13:04:10', {
      id: row!.transaction_id!,
      categories: [
        { category_id: GROCERIES, amount__from: eur(1847), amount__to: eur(1847) },
        { category_id: FEES, amount__from: eur(15), amount__to: eur(15) },
      ],
    })
    const booked = pdf(
      0,
      '2026-11-08',
      -1862,
      'Yerevan City',
      { balance: eur(50000) },
      { purchase: amd(800000), fee: eur(15) },
    )
    const review = build({
      files: [pdfFile()],
      lines: [staged(PDF_FILE, booked)],
      recorded: [row!],
      linked: linked(t),
    })
    expect(lineOf(review, refOf(PDF_FILE, booked)).proposal).toMatchObject({
      patch: {
        amount__to: amd(800000),
        categories: [
          { category_id: GROCERIES, amount__to: amd(800000) },
          { category_id: FEES, amount__to: amd(0) },
        ],
      },
    })
  })
})

describe('buildReview: fix round 1', () => {
  it('a completion found by its day whose holds were all deleted waits, offering import again', () => {
    const holdA = csv(0, '2026-11-07 18:30:20', -790, 'Uber', { state: 'pending' })
    const holdB = csv(1, '2026-11-07 18:31:40', -790, 'Uber', { state: 'pending' })
    const rows = recorded([
      { line: holdA, account: REVOLUT },
      { line: holdB, account: REVOLUT },
    ])
    const booked = pdf(0, '2026-11-09', -790, 'Uber', { balance: eur(40000) })
    const ref = refOf(PDF_FILE, booked)
    const base = { files: [pdfFile()], recorded: rows, rules: [textRule('1', 'Uber', HOUSEHOLD)] }
    const review = build({ ...base, lines: [staged(PDF_FILE, booked)] })
    const line = lineOf(review, ref)
    expect(line).toMatchObject({
      group: 'waits',
      reason: 'ambiguous',
      proposal: null,
      ticked: false,
    })
    expect(has(line.choices, { kind: 'import_again' })).toBe(true)
    expect(allAsIsRefs(review)).toEqual([])
    const again = lineOf(
      build({ ...base, lines: [staged(PDF_FILE, booked, decide({ kind: 'import_again' }))] }),
      ref,
    )
    expect(again).toMatchObject({ group: 'new', ticked: true, proposal: { action: 'create' } })
    // Imported again, it still says what it was found as, and offers the choice made.
    expect(again).toMatchObject({ transaction_deleted: true, recorded: { id: rows[0]!.id } })
    expect(has(again.choices, { kind: 'import_again' })).toBe(true)
    const incomplete = lineOf(
      build({
        ...base,
        rules: [],
        lines: [staged(PDF_FILE, booked, decide({ kind: 'import_again' }))],
      }),
      ref,
    )
    expect(incomplete).toMatchObject({
      group: 'waits',
      reason: 'incomplete',
      transaction_deleted: true,
    })
  })

  it('two lines wanting one hold both wait, whichever is staged first', () => {
    const hold = csv(0, '2026-11-07 12:00:00', -790, 'Corner Bakery', { state: 'pending' })
    const [row] = recorded([{ line: hold, account: REVOLUT }])
    const t = expense(-790, '2026-11-07 12:00:00', {
      id: row!.transaction_id!,
      transaction_at_source: 'bank',
    })
    const shown: Record<string, unknown>[] = []
    for (const revertedFirst of [true, false]) {
      const kiosk = pdf(revertedFirst ? 0 : 1, '2026-11-07', -790, 'Kiosk', {
        state: 'reverted',
        balance: null,
      })
      const bakery = pdf(revertedFirst ? 1 : 0, '2026-11-09', -790, 'Bakery Corner GmbH', {
        balance: eur(40000),
      })
      const lines = [staged(PDF_FILE, kiosk), staged(PDF_FILE, bakery)]
      const review = build({
        files: [pdfFile()],
        lines: revertedFirst ? lines : lines.reverse(),
        recorded: [row!],
        linked: linked(t),
        transactions: [t],
        rules: [textRule('1', 'Bakery Corner GmbH', GROCERIES)],
      })
      const k = lineOf(review, refOf(PDF_FILE, kiosk))
      const b = lineOf(review, refOf(PDF_FILE, bakery))
      for (const l of [k, b]) {
        expect(l).toMatchObject({
          group: 'waits',
          reason: 'ambiguous',
          proposal: null,
          locked: true,
        })
        expect(l.candidates.map((c) => c.transaction.id)).toEqual([t.id])
      }
      expect(allAsIsRefs(review)).toEqual([])
      shown.push({ kiosk: [k.group, k.reason], bakery: [b.group, b.reason] })
    }
    expect(shown[0]).toEqual(shown[1])
  })

  it('a pocket chosen for a line naming no pocket stays when another choice is decided', () => {
    const named = csv(0, '2026-11-07 08:00:00', 5000, 'To EUR Holiday', {
      kind: 'transfer',
      type: 'Transfer',
      product: 'Deposit',
      pocket: 'Holiday',
    })
    const none = csv(1, '2026-11-07 09:30:00', -1200, 'RevPayment supporting withdrawal', {
      kind: 'transfer',
      type: 'Transfer',
      product: 'Deposit',
      pocket: null,
    })
    const file = csvFile({
      answers: {
        'revolut-csv|Current|EUR|': { account_id: REVOLUT },
        'revolut-csv|Deposit|EUR|Holiday': { account_id: HOLIDAY },
      },
    })
    const other = expense(-1200, '2026-11-07 12:00:00', { account_id__from: HOLIDAY })
    const ref = refOf(CSV_FILE, none)
    const base = {
      files: [file],
      transactions: [other],
      rules: [textRule('1', 'RevPayment supporting withdrawal', HOUSEHOLD)],
      pickable: new Map([[ref, [other]]]),
    }
    const withChoice = (choice: LineChoice) =>
      build({ ...base, lines: [staged(CSV_FILE, named), staged(CSV_FILE, none, choice)] })
    const pocketed = lineOf(withChoice({ account_id: HOLIDAY }), ref)
    expect(pocketed.account_id).toBe(HOLIDAY)
    const choices = pocketed.choices.filter((c) => c.kind !== 'pocket' && c.kind !== 'account')
    expect(choices.length).toBeGreaterThan(2)
    for (const d of choices) {
      const l = lineOf(withChoice({ account_id: HOLIDAY, decision: d }), ref)
      expect({ d, account: l.account_id }).toEqual({ d, account: HOLIDAY })
    }
  })

  it('a fee with no fee category answered waits on an add, a completion and a change', () => {
    // An add onto a row holding the price.
    const line = csv(0, '2026-11-07 18:30:20', -1478, 'Corner Shop', { fee: eur(15) })
    const typed = expense(-1478, '2026-11-07 18:30:00')
    const added = build({
      lines: [staged(CSV_FILE, line)],
      transactions: [typed],
      answers: NO_FEE_CATEGORY,
    })
    const a = lineOf(added, refOf(CSV_FILE, line))
    expect(a).toMatchObject({
      group: 'waits',
      reason: 'incomplete',
      missing: ['fee_category'],
      ticked: false,
    })
    expect(a.proposal).toMatchObject({ action: 'add', transaction_id: typed.id })
    expect(added.prompts).toContainEqual({ kind: 'fee' })
    expect(allAsIsRefs(added)).toEqual([])

    // A completion.
    const pending = csv(0, '2026-11-07 18:30:20', -1478, 'Bakery', { state: 'pending' })
    const at = wall('2026-11-07 18:30:20')
    const [row] = recorded([
      {
        line: pending,
        account: REVOLUT,
        over: {
          written: {
            amount__from: eur(1478),
            amount__to: eur(1478),
            transaction_at: { local: at.local, zone: at.zone },
          },
        },
      },
    ])
    const t = expense(-1478, '2026-11-07 18:30:20', {
      id: row!.transaction_id!,
      transaction_at_source: 'bank',
    })
    const done = csv(0, '2026-11-07 18:30:20', -1478, 'Bakery', { fee: eur(15) })
    const completed = build({
      lines: [staged(CSV_FILE, done)],
      recorded: [row!],
      linked: linked(t),
      answers: NO_FEE_CATEGORY,
    })
    expect(lineOf(completed, refOf(CSV_FILE, done))).toMatchObject({
      group: 'waits',
      missing: ['fee_category'],
      proposal: { action: 'complete', transaction_id: t.id },
    })
    expect(allAsIsRefs(completed)).toEqual([])

    // A seen line whose fee appeared.
    const first = csv(0, '2026-11-07 18:30:20', -1478, 'Bakery')
    const [seenRow] = recorded([
      {
        line: first,
        account: REVOLUT,
        over: { written: { amount__from: eur(1478), amount__to: eur(1478) } },
      },
    ])
    const seenT = expense(-1478, '2026-11-07 18:30:20', { id: seenRow!.transaction_id! })
    const changed = build({
      lines: [staged(CSV_FILE, done)],
      recorded: [seenRow!],
      linked: linked(seenT),
      answers: NO_FEE_CATEGORY,
    })
    expect(lineOf(changed, refOf(CSV_FILE, done))).toMatchObject({
      group: 'waits',
      reason: 'changed',
      missing: ['fee_category'],
    })
    expect(changed.prompts).toContainEqual({ kind: 'fee' })
  })

  it('a fee part the line wrote keeps its own category, whatever the fee category is', () => {
    // An earlier import put the fee into To sort, ticked on purpose before a fee category existed.
    const TO_SORT_TAG = asShortId('catToSort001')
    const tags = [...TAGS, tag(TO_SORT_TAG, 'category', 'To sort')]
    const feePart = { category_id: TO_SORT_TAG, amount__from: eur(10), amount__to: eur(10) }
    const written = { amount__from: eur(1488), amount__to: eur(1488), fee_part: feePart }
    const parts = [
      { category_id: GROCERIES, amount__from: eur(1478), amount__to: eur(1478) },
      feePart,
    ]
    const expected = {
      amount__from: eur(1493),
      categories: [
        { category_id: GROCERIES, amount__from: eur(1478), amount__to: eur(1478) },
        { category_id: TO_SORT_TAG, amount__from: eur(15), amount__to: eur(15) },
      ],
    }
    const answered = (fee: ShortId | null) => ({ cash: {}, fee, tax: null })
    for (const fee of [null, FEES]) {
      // A seen line whose fee changed.
      const first = csv(0, '2026-11-07 18:30:20', -1478, 'Bakery', { fee: eur(10) })
      const changed = csv(0, '2026-11-07 18:30:20', -1478, 'Bakery', { fee: eur(15) })
      const [row] = recorded([{ line: first, account: REVOLUT, over: { written } }])
      const t = expense(-1488, '2026-11-07 18:30:20', {
        id: row!.transaction_id!,
        categories: parts,
      })
      const seen = build({
        tags,
        lines: [staged(CSV_FILE, changed)],
        recorded: [row!],
        linked: linked(t),
        answers: answered(fee),
      })
      const line = lineOf(seen, refOf(CSV_FILE, changed))
      expect({ fee, missing: line.missing }).toEqual({ fee, missing: [] })
      expect(line.proposal).toMatchObject({ action: 'record', patch: expected })

      // A pending row completed.
      const pending = csv(0, '2026-11-07 18:30:20', -1478, 'Bakery', {
        state: 'pending',
        fee: eur(10),
      })
      const [pendingRow] = recorded([{ line: pending, account: REVOLUT, over: { written } }])
      const p = expense(-1488, '2026-11-07 18:30:20', {
        id: pendingRow!.transaction_id!,
        transaction_at_source: 'bank',
        categories: parts,
      })
      const done = build({
        tags,
        lines: [staged(CSV_FILE, changed)],
        recorded: [pendingRow!],
        linked: linked(p),
        answers: answered(fee),
      })
      const completed = lineOf(done, refOf(CSV_FILE, changed))
      expect({ fee, group: completed.group, missing: completed.missing }).toEqual({
        fee,
        group: 'completes',
        missing: [],
      })
      expect(completed.proposal).toMatchObject({ action: 'complete', patch: expected })
    }
  })

  it('a kept edit whose row is a lone first leg: linked, its note goes into the summary', () => {
    const at = '2026-11-07 15:00:00'
    const first = csv(0, at, -5000, 'To Pavel Joint', { kind: 'transfer', type: 'Transfer' })
    const [leg] = recorded([{ line: first, account: REVOLUT }])
    const expenseRow = expense(-5000, at, {
      id: leg!.transaction_id!,
      transaction_at_source: 'bank',
      description__auto: { text: 'To Pavel Joint' },
    })
    const arrives = csv(0, at, 5000, 'From Pavel', { kind: 'transfer', type: 'Transfer' })
    const ref = refOf(JOINT_FILE, arrives)
    const base = {
      files: [
        csvFile({ id: JOINT_FILE, answers: { 'revolut-csv|Current|EUR|': { account_id: JOINT } } }),
      ],
      loneLegs: [{ transaction: expenseRow, line: leg! }],
    }
    const plan = lineOf(
      build({ ...base, lines: [staged(JOINT_FILE, arrives, { ticked: true })] }),
      ref,
    ).proposal
    expect(plan?.action).toBe('add')
    const edit = {
      input: {
        account_id__from: null,
        account_id__to: JOINT,
        amount__from: eur(5000),
        amount__to: eur(5000),
        transaction_at: wall(at),
        date_override: null,
        tags: [],
        categories: [{ category_id: HOUSEHOLD, amount__from: eur(5000), amount__to: eur(5000) }],
        location_lat: null,
        location_lon: null,
        location_id: null,
        description__user: 'gift',
      },
      newTags: [],
    }
    const waits = lineOf(build({ ...base, lines: [staged(JOINT_FILE, arrives, { edit })] }), ref)
    expect(waits).toMatchObject({ reason: 'edit_and_row' })
    const link: Decision = { kind: 'link_transfer', transaction_id: expenseRow.id }
    const linkedLeg = lineOf(
      build({ ...base, lines: [staged(JOINT_FILE, arrives, { edit, decision: link })] }),
      ref,
    )
    expect(linkedLeg.proposal).toMatchObject({
      action: 'add',
      transaction_id: expenseRow.id,
      patch: { account_id__to: JOINT, description__auto: { text: 'To Pavel Joint', note: 'gift' } },
    })
  })

  it('a note added to a row keeps the note its summary has', () => {
    const line = csv(0, '2026-11-07 10:05:12', -2450, 'Bistro')
    const ref = refOf(CSV_FILE, line)
    const receipt = expense(-2450, '2026-11-07 11:05:00', {
      transaction_at_source: 'receipt',
      description__auto: { text: 'from a receipt', note: 'table 4' },
    })
    const plan = lineOf(build({ lines: [staged(CSV_FILE, line, { ticked: true })] }), ref).proposal
    const input = plan && 'input' in plan ? plan.input : null
    const edit = {
      input: {
        ...input!,
        categories: [{ category_id: HOUSEHOLD, amount__from: eur(2450), amount__to: eur(2450) }],
        description__user: 'party',
      },
      newTags: [],
    }
    const add: Decision = { kind: 'add', transaction_id: receipt.id, use_bank_amount: false }
    const added = lineOf(
      build({ lines: [staged(CSV_FILE, line, { edit, decision: add })], transactions: [receipt] }),
      ref,
    )
    expect(added.proposal).toMatchObject({
      patch: { description__auto: { text: 'from a receipt', note: 'table 4\nparty' } },
    })
  })

  it('a pair with a kept edit whose category was deleted goes in with no category', () => {
    const [out, into] = pocketMove(0, '2026-11-07 13:00:00')
    const ref = refOf(CSV_FILE, out!)
    const lines = (choice: LineChoice | null) => [
      staged(CSV_FILE, out!, choice),
      staged(CSV_FILE, into!),
    ]
    const plan = lineOf(build({ answers: ANSWERED, lines: lines(null) }), ref).proposal
    const input = plan && 'input' in plan ? plan.input : null
    const OLD = asShortId('catOldHouse1')
    const edit = {
      input: {
        ...input!,
        categories: [{ category_id: OLD, amount__from: eur(10000), amount__to: eur(10000) }],
      },
      newTags: [],
    }
    const deleted = tag(OLD, 'category', 'Home', { deleted_at_utc: new Date() })
    // Kept on the pair: made for both its lines.
    const edit_refs = [ref, refOf(CSV_FILE, into!)]
    const review = build({
      answers: ANSWERED,
      tags: [...TAGS, deleted],
      lines: lines({ edit, edit_refs }),
    })
    const line = lineOf(review, ref)
    expect(line).toMatchObject({ group: 'pair', missing: [] })
    expect(line.proposal && 'input' in line.proposal && line.proposal.input.categories).toEqual([
      { category_id: null, amount__from: eur(10000), amount__to: eur(10000) },
    ])
    expect(review.prompts).toEqual([])
  })

  it('a typed minute gains the bank’s seconds as far as matching reaches for it', () => {
    // Typed 18:30 stands for its whole minute; the bank's 18:31:30 is 90 s from 18:30:00.
    const line = csv(0, '2026-11-07 18:31:30', -1240, 'Lidl')
    const typed = expense(-1240, '2026-11-07 18:30:00')
    const added = lineOf(
      build({ lines: [staged(CSV_FILE, line)], transactions: [typed] }),
      refOf(CSV_FILE, line),
    )
    expect(added).toMatchObject({
      group: 'adds',
      proposal: { action: 'add', transaction_id: typed.id },
    })
    expect(added.preview).toMatchObject({
      transaction_at: wall('2026-11-07 18:31:30'),
      transaction_at_source: 'typed',
    })
  })

  it('a kept edit meeting a row waits for Pavel to compare them', () => {
    const nahkauf = csv(0, '2026-11-07 18:41:07', -1199, 'nahkauf')
    const ref = refOf(CSV_FILE, nahkauf)
    const plan = lineOf(
      build({ lines: [staged(CSV_FILE, nahkauf, { ticked: true })] }),
      ref,
    ).proposal
    const input = plan && 'input' in plan ? plan.input : null
    const edit = {
      input: {
        ...input!,
        categories: [{ category_id: HOUSEHOLD, amount__from: eur(1199), amount__to: eur(1199) }],
        description__user: 'party',
      },
      newTags: [],
    }
    const typed = expense(-1199, '2026-11-07 18:41:00')
    const base = { transactions: [typed] }
    const waits = lineOf(build({ ...base, lines: [staged(CSV_FILE, nahkauf, { edit })] }), ref)
    expect(waits).toMatchObject({
      group: 'waits',
      reason: 'edit_and_row',
      proposal: null,
      locked: true,
    })
    const add: Decision = { kind: 'add', transaction_id: typed.id, use_bank_amount: false }
    expect(has(waits.choices, add)).toBe(true)
    expect(has(waits.choices, { kind: 'separate' })).toBe(true)

    const added = lineOf(
      build({ ...base, lines: [staged(CSV_FILE, nahkauf, { edit, decision: add })] }),
      ref,
    )
    expect(added).toMatchObject({
      group: 'adds',
      proposal: { action: 'add', transaction_id: typed.id },
    })
    const patch = added.proposal && 'patch' in added.proposal ? added.proposal.patch : null
    expect(patch?.categories).toBeUndefined()
    expect(patch?.description__user).toBeUndefined()
    expect(patch?.description__auto).toMatchObject({ note: 'party' })

    const own = lineOf(
      build({
        ...base,
        lines: [staged(CSV_FILE, nahkauf, { edit, decision: { kind: 'separate' } })],
      }),
      ref,
    )
    expect(own).toMatchObject({
      group: 'new',
      proposal: { action: 'create', input: { categories: [{ category_id: HOUSEHOLD }] } },
    })
  })

  it('import again on a line with no category waits as incomplete', () => {
    const nahkauf = csv(0, '2026-11-07 11:00:00', -1199, 'nahkauf')
    const rows = recorded([
      { line: nahkauf, account: REVOLUT, over: { state: 'skipped', transaction_id: null } },
    ])
    const again = build({
      lines: [staged(CSV_FILE, nahkauf, decide({ kind: 'import_again' }))],
      recorded: rows,
    })
    expect(lineOf(again, refOf(CSV_FILE, nahkauf))).toMatchObject({
      group: 'waits',
      reason: 'incomplete',
      missing: ['category'],
      ticked: true,
      proposal: { action: 'create' },
    })
  })

  it('Import all as is takes a line as complete by its missing fields, never by its input', () => {
    const nahkauf = csv(0, '2026-11-07 11:00:00', -1199, 'nahkauf')
    const review = build({ lines: [staged(CSV_FILE, nahkauf)] })
    const line = lineOf(review, refOf(CSV_FILE, nahkauf))
    // A line in New with something missing and an input (as a page that patches a line could leave it).
    const odd = { ...review, lines: [{ ...line, group: 'new' as const, ticked: false }] }
    expect(odd.lines[0]!.proposal).not.toBeNull()
    expect(allAsIsRefs(odd)).toEqual([])
  })

  it('a row a statement line of the account claims is neither offered to pick nor taken', () => {
    const line = csv(0, '2026-11-07 18:31:04', -1862, 'Yerevan City')
    const ref = refOf(CSV_FILE, line)
    const claimedRow = expense(-1830, '2026-11-07 15:30:00')
    const base = {
      transactions: [claimedRow],
      pickable: new Map([[ref, [claimedRow]]]),
      claimed: new Map([[REVOLUT, new Set([claimedRow.id])]]),
    }
    const plain = lineOf(build({ ...base, lines: [staged(CSV_FILE, line)] }), ref)
    expect(has(plain.choices, { kind: 'pick', transaction_id: claimedRow.id })).toBe(false)
    const picked = lineOf(
      build({
        ...base,
        lines: [staged(CSV_FILE, line, decide({ kind: 'pick', transaction_id: claimedRow.id }))],
      }),
      ref,
    )
    expect(picked.proposal).not.toMatchObject({ transaction_id: claimedRow.id })
    expect(picked.why).toMatch(/taken by another line/)
  })
})

describe('buildReview: a seen line that changed', () => {
  const first = csv(0, '2026-11-07 18:30:20', -1478, 'Bakery', { fee: eur(10) })
  const changed = csv(0, '2026-11-07 18:30:20', -1478, 'Bakery', { fee: eur(15) })
  const feePart = { category_id: FEES, amount__from: eur(10), amount__to: eur(10) }
  const [row] = recorded([
    {
      line: first,
      account: REVOLUT,
      over: { written: { amount__from: eur(1488), amount__to: eur(1488), fee_part: feePart } },
    },
  ])
  const t = expense(-1488, '2026-11-07 18:30:20', {
    id: row!.transaction_id!,
    categories: [
      { category_id: GROCERIES, amount__from: eur(1478), amount__to: eur(1478) },
      feePart,
    ],
  })
  const ref = refOf(CSV_FILE, changed)

  it('a new fee goes into the fee part while it holds what the line wrote', () => {
    const line = lineOf(
      build({ lines: [staged(CSV_FILE, changed)], recorded: [row!], linked: linked(t) }),
      ref,
    )
    expect(line).toMatchObject({ group: 'waits', reason: 'changed', highlight: false, missing: [] })
    expect(line.proposal).toEqual({
      action: 'record',
      transaction_id: t.id,
      patch: {
        amount__from: eur(1493),
        amount__to: eur(1493),
        categories: [
          { category_id: GROCERIES, amount__from: eur(1478), amount__to: eur(1478) },
          { category_id: FEES, amount__from: eur(15), amount__to: eur(15) },
        ],
      },
    })
    expect(line.default_text).toBe("Default: records the bank's new fee")
    expect(has(line.choices, { kind: 'update_pending', overwrite: false })).toBe(true)
  })

  it('a fee part Pavel edited stays his, and the line is recorded again', () => {
    const edited = {
      ...t,
      categories: [t.categories[0]!, { ...feePart, amount__from: eur(12), amount__to: eur(12) }],
      amount__from: eur(1490),
      amount__to: eur(1490),
    }
    const line = lineOf(
      build({ lines: [staged(CSV_FILE, changed)], recorded: [row!], linked: linked(edited) }),
      ref,
    )
    expect(line.proposal).toEqual({ action: 'record', transaction_id: t.id, patch: null })
    expect(line).toMatchObject({ reason: 'amount_differs', highlight: true })
  })

  it('kept as it is, only the line is recorded again', () => {
    const line = lineOf(
      build({
        lines: [staged(CSV_FILE, changed, decide({ kind: 'update_pending', overwrite: false }))],
        recorded: [row!],
        linked: linked(t),
      }),
      ref,
    )
    expect(line).toMatchObject({ ticked: true, proposal: { action: 'record', patch: null } })
  })
})

describe('buildReview: fix round 3, the fee part a line wrote', () => {
  const TO_SORT_TAG = asShortId('catToSort001')
  const OLD_SORT = asShortId('catOldSort01')
  const tags = [
    ...TAGS,
    tag(TO_SORT_TAG, 'category', 'To sort'),
    tag(OLD_SORT, 'category', 'Unsorted', {
      merged_into_id: TO_SORT_TAG,
      deleted_at_utc: new Date(),
    }),
  ]
  const answered = (fee: ShortId | null) => ({ cash: {}, fee, tax: null })
  const part = (id: ShortId, cents: number) => ({
    category_id: id,
    amount__from: eur(cents),
    amount__to: eur(cents),
  })
  /** A pending row recorded with its fee part in `writtenIn`, its transaction's parts now `parts`. */
  function pendingWith(writtenIn: ShortId, parts: ReturnType<typeof part>[]) {
    const pending = csv(0, '2026-11-07 18:30:20', -1478, 'Bakery', {
      state: 'pending',
      fee: eur(10),
    })
    const written = {
      amount__from: eur(1488),
      amount__to: eur(1488),
      fee_part: part(writtenIn, 10),
    }
    const [row] = recorded([{ line: pending, account: REVOLUT, over: { written } }])
    const t = expense(-1488, '2026-11-07 18:30:20', {
      id: row!.transaction_id!,
      transaction_at_source: 'bank',
      categories: parts,
    })
    return { row: row!, t }
  }
  const completeWith = (
    cents: number,
    fee: ShortId | null,
    p: ReturnType<typeof pendingWith>,
    choice: LineChoice | null = null,
  ) => {
    const done = csv(0, '2026-11-07 18:30:20', -1478, 'Bakery', { fee: eur(cents) })
    const review = build({
      tags,
      lines: [staged(CSV_FILE, done, choice)],
      recorded: [p.row],
      linked: linked(p.t),
      answers: answered(fee),
    })
    return { review, line: lineOf(review, refOf(CSV_FILE, done)) }
  }
  const categoriesOf = (l: ReviewLine) =>
    l.proposal && 'patch' in l.proposal ? l.proposal.patch?.categories : undefined
  const patchOf = (l: ReviewLine) =>
    l.proposal && 'patch' in l.proposal ? l.proposal.patch : undefined

  it('a fee part Pavel moved or resized is his: the completion keeps his row and waits', () => {
    // Written into To sort (or Bank fees); Pavel moved it to Bank fees, to Household, or into the price.
    const cases: [ShortId, ReturnType<typeof part>[]][] = [
      [TO_SORT_TAG, [part(GROCERIES, 1478), part(FEES, 10)]],
      [TO_SORT_TAG, [part(TO_SORT_TAG, 1478), part(FEES, 10)]],
      [FEES, [part(GROCERIES, 1478), part(HOUSEHOLD, 10)]],
      [TO_SORT_TAG, [part(GROCERIES, 1476), part(TO_SORT_TAG, 12)]],
    ]
    for (const [writtenIn, parts] of cases) {
      const p = pendingWith(writtenIn, parts)
      for (const cents of [10, 15]) {
        for (const fee of [null, FEES]) {
          const { review, line } = completeWith(cents, fee, p)
          const at = { writtenIn, parts: parts.map((c) => c.category_id), cents, fee }
          expect({ at, group: line.group, reason: line.reason, missing: line.missing }).toEqual({
            at,
            group: 'waits',
            reason: 'pending_edited',
            missing: [],
          })
          expect({ at, pre: line.preselected }).toEqual({
            at,
            pre: { kind: 'update_pending', overwrite: false },
          })
          // Only the bank's own fields: never a second fee part.
          expect({ at, patch: Object.keys(patchOf(line) ?? {}) }).toEqual({
            at,
            patch: ['description__auto'],
          })
          expect(line.choices.some((c) => c.kind === 'update_pending' && c.overwrite)).toBe(false)
          expect(has(line.choices, { kind: 'separate' })).toBe(true)
          expect(has(line.choices, { kind: 'ignore' })).toBe(true)
          expect(allAsIsRefs(review)).toEqual([])
        }
      }
      // An update decided anyway still keeps his row, and says so.
      const { line } = completeWith(
        15,
        FEES,
        p,
        decide({ kind: 'update_pending', overwrite: true }),
      )
      expect(Object.keys(patchOf(line) ?? {})).toEqual(['description__auto'])
      expect(line.default_text).toBe(
        "Default: keeps your row as you have it, with the bank's details",
      )
    }
  })

  it('an ambiguous line’s default keeps a row whose fee part Pavel moved', () => {
    const hold = csv(0, '2026-11-07 12:00:00', -1478, 'Corner Bakery', {
      state: 'pending',
      fee: eur(10),
    })
    const written = { amount__from: eur(1488), amount__to: eur(1488), fee_part: part(FEES, 10) }
    const [row] = recorded([{ line: hold, account: REVOLUT, over: { written } }])
    const t = expense(-1488, '2026-11-07 12:00:00', {
      id: row!.transaction_id!,
      transaction_at_source: 'bank',
      categories: [part(GROCERIES, 1478), part(HOUSEHOLD, 10)],
    })
    const bakery = pdf(
      0,
      '2026-11-09',
      -1493,
      'Bakery Corner GmbH',
      { balance: eur(40000) },
      { fee: eur(15) },
    )
    const review = build({
      tags,
      files: [pdfFile()],
      lines: [staged(PDF_FILE, bakery)],
      recorded: [row!],
      linked: linked(t),
      answers: answered(FEES),
    })
    const line = lineOf(review, refOf(PDF_FILE, bakery))
    expect(line.preselected).toEqual({
      kind: 'update_pending',
      overwrite: false,
      transaction_id: t.id,
    })
    expect(Object.keys(patchOf(line) ?? {})).toEqual(['description__auto'])
  })

  it('STAGE-08.17 To sort never stands in for the fee: a line on a row of Pavel’s or a new one waits for the fee category, ticked or not', () => {
    const shop = csv(0, '2026-11-07 18:30:20', -1478, 'Corner Shop', { fee: eur(15) })
    const shopRef = refOf(CSV_FILE, shop)
    for (const ticked of [false, true]) {
      const choice: LineChoice | null = ticked ? { ticked: true } : null
      // An add onto a row typed at the till's price, with or without a To sort part.
      for (const parts of [
        [part(TO_SORT_TAG, 1478)],
        [part(GROCERIES, 1000), part(TO_SORT_TAG, 478)],
        [part(GROCERIES, 1478)],
      ]) {
        const row = expense(-1478, '2026-11-07 18:30:00', { categories: parts })
        const review = build({
          tags,
          lines: [staged(CSV_FILE, shop, choice)],
          transactions: [row],
          answers: answered(null),
        })
        const line = lineOf(review, shopRef)
        const at = { ticked, parts: parts.map((c) => c.category_id) }
        expect({ at, group: line.group, missing: line.missing, locked: line.locked }).toEqual({
          at,
          group: 'waits',
          missing: ['fee_category'],
          locked: true,
        })
        expect({ at, taken: [...allAsIsRefs(review), ...tickedRefs(review)] }).toEqual({
          at,
          taken: [],
        })
        expect(review.prompts).toContainEqual({ kind: 'fee' })
        expect(review.new_tags).toEqual([])
      }
      // A seen line whose fee appeared, its row all in To sort or split.
      for (const parts of [
        [part(TO_SORT_TAG, 1478)],
        [part(GROCERIES, 1000), part(TO_SORT_TAG, 478)],
      ]) {
        const first = csv(0, '2026-11-07 18:30:20', -1478, 'Bakery', { fee: eur(0) })
        const changed = csv(0, '2026-11-07 18:30:20', -1478, 'Bakery', { fee: eur(15) })
        const [rec] = recorded([
          {
            line: first,
            account: REVOLUT,
            over: { written: { amount__from: eur(1478), amount__to: eur(1478) } },
          },
        ])
        const t = expense(-1478, '2026-11-07 18:30:20', {
          id: rec!.transaction_id!,
          categories: parts,
        })
        const review = build({
          tags,
          lines: [staged(CSV_FILE, changed, choice)],
          recorded: [rec!],
          linked: linked(t),
          answers: answered(null),
        })
        const line = lineOf(review, refOf(CSV_FILE, changed))
        expect({ ticked, missing: line.missing, locked: line.locked }).toEqual({
          ticked,
          missing: ['fee_category'],
          locked: true,
        })
        expect({ ticked, taken: [...allAsIsRefs(review), ...tickedRefs(review)] }).toEqual({
          ticked,
          taken: [],
        })
      }
      // A completion of a row Pavel split with a To sort price part, no fee written.
      const pending = csv(0, '2026-11-07 18:30:20', -1478, 'Bakery', { state: 'pending' })
      const [prow] = recorded([
        {
          line: pending,
          account: REVOLUT,
          over: { written: { amount__from: eur(1478), amount__to: eur(1478) } },
        },
      ])
      const p = expense(-1478, '2026-11-07 18:30:20', {
        id: prow!.transaction_id!,
        transaction_at_source: 'bank',
        categories: [part(GROCERIES, 1000), part(TO_SORT_TAG, 478)],
      })
      const done = csv(0, '2026-11-07 18:30:20', -1478, 'Bakery', { fee: eur(15) })
      const review = build({
        tags,
        lines: [staged(CSV_FILE, done, choice)],
        recorded: [prow!],
        linked: linked(p),
        answers: answered(null),
      })
      const line = lineOf(review, refOf(CSV_FILE, done))
      expect({ ticked, missing: line.missing, locked: line.locked }).toEqual({
        ticked,
        missing: ['fee_category'],
        locked: true,
      })
      expect({ ticked, taken: [...allAsIsRefs(review), ...tickedRefs(review)] }).toEqual({
        ticked,
        taken: [],
      })
    }
    // A new transaction ticked on purpose waits too: its fee never goes into "To sort" (STAGE-08.17).
    const fresh = csv(1, '2026-11-08 18:30:20', -1478, 'Lidl', { fee: eur(15) })
    const created = build({
      tags,
      lines: [staged(CSV_FILE, fresh, { ticked: true })],
      rules: [textRule('1', 'Lidl', GROCERIES)],
      answers: answered(null),
    })
    const made = lineOf(created, refOf(CSV_FILE, fresh))
    expect(made).toMatchObject({ missing: ['fee_category'], locked: false, ticked: true })
    expect(tickedRefs(created)).toEqual([])
    expect(allAsIsRefs(created)).toEqual([])
  })

  it('a missing fee category blocks an add onto a row even unlocked', () => {
    const shop = csv(0, '2026-11-07 18:30:20', -1478, 'Corner Shop', { fee: eur(15) })
    const row = expense(-1478, '2026-11-07 18:30:00')
    const review = build({
      tags,
      lines: [staged(CSV_FILE, shop)],
      transactions: [row],
      answers: answered(null),
    })
    const line = lineOf(review, refOf(CSV_FILE, shop))
    // As a page that patches a tick could leave it: ticked, not locked.
    const odd = { ...review, lines: [{ ...line, ticked: true, locked: false }] }
    expect(odd.lines[0]!.proposal?.action).toBe('add')
    expect([...allAsIsRefs(odd), ...tickedRefs(odd)]).toEqual([])
  })

  it('a fee of 0 on an add with the bank’s amount, or on a changed line, never folds a fee part of Pavel’s', () => {
    // An add with the bank's amount, the line with no fee: Pavel's own Bank fees part stays.
    const uber = csv(0, '2026-11-07 18:30:20', -800, 'Uber')
    const row = expense(-790, '2026-11-07 18:30:00', {
      categories: [part(HOUSEHOLD, 700), part(FEES, 90)],
    })
    const add: Decision = { kind: 'add', transaction_id: row.id, use_bank_amount: true }
    const added = lineOf(
      build({
        tags,
        lines: [staged(CSV_FILE, uber, decide(add))],
        transactions: [row],
        answers: answered(FEES),
      }),
      refOf(CSV_FILE, uber),
    )
    expect(categoriesOf(added)).toEqual([part(HOUSEHOLD, 709), part(FEES, 91)])
    // A seen line whose fee went, no fee part written, Pavel's own Bank fees part: his row stays.
    const first = csv(0, '2026-11-07 18:30:20', -1478, 'Bakery', { fee: eur(15) })
    const gone = csv(0, '2026-11-07 18:30:20', -1478, 'Bakery', { fee: eur(0) })
    const [rec] = recorded([
      {
        line: first,
        account: REVOLUT,
        over: { written: { amount__from: eur(1493), amount__to: eur(1493) } },
      },
    ])
    const t = expense(-1493, '2026-11-07 18:30:20', {
      id: rec!.transaction_id!,
      categories: [part(GROCERIES, 1478), part(FEES, 15)],
    })
    const seen = lineOf(
      build({
        tags,
        lines: [staged(CSV_FILE, gone)],
        recorded: [rec!],
        linked: linked(t),
        answers: answered(FEES),
      }),
      refOf(CSV_FILE, gone),
    )
    expect(seen.proposal).toMatchObject({ action: 'record', patch: null })
  })

  it('a fee part written under a category since merged is still the one written', () => {
    const merged = pendingWith(OLD_SORT, [part(GROCERIES, 1478), part(TO_SORT_TAG, 10)])
    const { line } = completeWith(15, FEES, merged)
    expect(line).toMatchObject({ group: 'completes', missing: [] })
    expect(categoriesOf(line)).toEqual([part(GROCERIES, 1478), part(TO_SORT_TAG, 15)])
  })

  it('an ambiguous line’s default completion keeps the fee part the pending line wrote', () => {
    const hold = csv(0, '2026-11-07 12:00:00', -1478, 'Corner Bakery', {
      state: 'pending',
      fee: eur(10),
    })
    const written = {
      amount__from: eur(1488),
      amount__to: eur(1488),
      fee_part: part(TO_SORT_TAG, 10),
    }
    const [row] = recorded([{ line: hold, account: REVOLUT, over: { written } }])
    const t = expense(-1488, '2026-11-07 12:00:00', {
      id: row!.transaction_id!,
      transaction_at_source: 'bank',
      categories: [part(GROCERIES, 1478), part(TO_SORT_TAG, 10)],
    })
    const bakery = pdf(
      0,
      '2026-11-09',
      -1493,
      'Bakery Corner GmbH',
      { balance: eur(40000) },
      { fee: eur(15) },
    )
    const review = build({
      tags,
      files: [pdfFile()],
      lines: [staged(PDF_FILE, bakery)],
      recorded: [row!],
      linked: linked(t),
      answers: answered(FEES),
    })
    const line = lineOf(review, refOf(PDF_FILE, bakery))
    expect(line).toMatchObject({
      reason: 'ambiguous',
      proposal: { action: 'complete', transaction_id: t.id },
    })
    expect(categoriesOf(line)).toEqual([part(GROCERIES, 1478), part(TO_SORT_TAG, 15)])
  })

  it('a fee that falls to 0 folds the fee part back into the price', () => {
    const parts = [part(GROCERIES, 1478), part(TO_SORT_TAG, 10)]
    const written = {
      amount__from: eur(1488),
      amount__to: eur(1488),
      fee_part: part(TO_SORT_TAG, 10),
    }
    const noFee = csv(0, '2026-11-07 18:30:20', -1478, 'Bakery', { fee: eur(0) })
    for (const fee of [null, FEES]) {
      // A seen line whose fee went.
      const first = csv(0, '2026-11-07 18:30:20', -1478, 'Bakery', { fee: eur(10) })
      const [row] = recorded([{ line: first, account: REVOLUT, over: { written } }])
      const t = expense(-1488, '2026-11-07 18:30:20', {
        id: row!.transaction_id!,
        categories: parts,
      })
      const seen = lineOf(
        build({
          tags,
          lines: [staged(CSV_FILE, noFee)],
          recorded: [row!],
          linked: linked(t),
          answers: answered(fee),
        }),
        refOf(CSV_FILE, noFee),
      )
      expect({
        fee,
        patch: seen.proposal && 'patch' in seen.proposal ? seen.proposal.patch : null,
      }).toEqual({
        fee,
        patch: {
          amount__from: eur(1478),
          amount__to: eur(1478),
          categories: [part(GROCERIES, 1478)],
        },
      })
      // A completion with no fee.
      const { line } = completeWith(0, fee, pendingWith(TO_SORT_TAG, parts))
      expect({
        fee,
        from: line.proposal && 'patch' in line.proposal ? line.proposal.patch?.amount__from : null,
        parts: categoriesOf(line),
      }).toEqual({
        fee,
        from: eur(1478),
        parts: [part(GROCERIES, 1478)],
      })
    }
  })

  it('a fee of 0 never folds away a part Pavel made himself', () => {
    // The pending line wrote no fee part; Pavel split his row into the price and a fee of his own.
    const pending = csv(0, '2026-11-07 18:30:20', -790, 'Uber', { state: 'pending' })
    const [row] = recorded([
      {
        line: pending,
        account: REVOLUT,
        over: { written: { amount__from: eur(790), amount__to: eur(790) } },
      },
    ])
    const t = expense(-790, '2026-11-07 18:30:20', {
      id: row!.transaction_id!,
      transaction_at_source: 'bank',
      categories: [part(HOUSEHOLD, 700), part(FEES, 90)],
    })
    const done = csv(0, '2026-11-07 18:30:20', -790, 'Uber', { fee: eur(0) })
    const line = lineOf(
      build({
        tags,
        lines: [staged(CSV_FILE, done)],
        recorded: [row!],
        linked: linked(t),
        answers: answered(FEES),
      }),
      refOf(CSV_FILE, done),
    )
    expect(line).toMatchObject({ group: 'completes' })
    expect(categoriesOf(line)).toEqual([part(HOUSEHOLD, 700), part(FEES, 90)])
  })

  it('STAGE-08.17 a row all in one category that already holds what left the account still waits for the fee category: no row is an exception', () => {
    // Pavel's row is all in a category named "To sort" at 14.93: no name is an exception any more
    // (MTKR-291), so the fee needs its own part, and the line waits for the fee category.
    const line = csv(0, '2026-11-07 18:30:20', -1478, 'Corner Shop', { fee: eur(15) })
    const shapes = [
      expense(-1493, '2026-11-07 18:30:00', { categories: [part(TO_SORT_TAG, 1493)] }),
      // In two currencies: what left the account is its side on the account, not the paid one.
      expense(-1493, '2026-11-07 18:30:00', {
        amount__to: amd(580000),
        categories: [
          { category_id: TO_SORT_TAG, amount__from: eur(1493), amount__to: amd(580000) },
        ],
      }),
    ]
    for (const row of shapes) {
      const review = build({
        tags,
        lines: [staged(CSV_FILE, line)],
        transactions: [row],
        answers: answered(null),
      })
      const l = lineOf(review, refOf(CSV_FILE, line))
      expect({ to: row.amount__to.currency, group: l.group, missing: l.missing }).toEqual({
        to: row.amount__to.currency,
        group: 'waits',
        missing: ['fee_category'],
      })
      expect(review.prompts).toContainEqual({ kind: 'fee' })
    }
  })

  it('a categorised row that holds what left the account still asks for the fee category', () => {
    // Pavel typed −14.93 into Groceries; the bank's −14.78 with a fee of 0.15 (design §9.3:
    // "If I changed the amount to reflect the fee, still please sort the fee into a secondary category.").
    const noToSort = (l: ReviewLine) =>
      (categoriesOf(l) ?? []).every((c) => c.category_id !== TO_SORT_TAG)
    const shop = csv(0, '2026-11-07 18:30:20', -1478, 'Corner Shop', { fee: eur(15) })
    const typed = expense(-1493, '2026-11-07 18:30:00', { categories: [part(GROCERIES, 1493)] })
    const addTo = (fee: ShortId | null) =>
      build({
        tags,
        lines: [staged(CSV_FILE, shop, { ticked: true })],
        transactions: [typed],
        answers: answered(fee),
      })
    const asked = addTo(null)
    const l = lineOf(asked, refOf(CSV_FILE, shop))
    expect(l).toMatchObject({ group: 'waits', missing: ['fee_category'], locked: true })
    expect(asked.prompts).toContainEqual({ kind: 'fee' })
    expect(noToSort(l)).toBe(true)
    expect([...allAsIsRefs(asked), ...tickedRefs(asked)]).toEqual([])
    // Answered, the fee splits out of Pavel's Groceries.
    expect(categoriesOf(lineOf(addTo(FEES), refOf(CSV_FILE, shop)))).toEqual([
      part(GROCERIES, 1478),
      part(FEES, 15),
    ])
    // A completion of a pending row already at what left the account, no fee part written.
    const pending = csv(0, '2026-11-07 18:30:20', -1493, 'Bakery', { state: 'pending' })
    const [prow] = recorded([
      {
        line: pending,
        account: REVOLUT,
        over: { written: { amount__from: eur(1493), amount__to: eur(1493) } },
      },
    ])
    const p = expense(-1493, '2026-11-07 18:30:20', {
      id: prow!.transaction_id!,
      transaction_at_source: 'bank',
      categories: [part(GROCERIES, 1493)],
    })
    const done = csv(0, '2026-11-07 18:30:20', -1478, 'Bakery', { fee: eur(15) })
    const completed = build({
      tags,
      lines: [staged(CSV_FILE, done)],
      recorded: [prow!],
      linked: linked(p),
      answers: answered(null),
    })
    const c = lineOf(completed, refOf(CSV_FILE, done))
    expect(c).toMatchObject({ group: 'waits', missing: ['fee_category'], locked: true })
    expect(noToSort(c)).toBe(true)
    expect(completed.prompts).toContainEqual({ kind: 'fee' })
    // A changed line whose fee appeared, Pavel's row already at what left the account.
    const first = csv(0, '2026-11-07 18:30:20', -1478, 'Bakery', { fee: eur(0) })
    const [rec] = recorded([
      {
        line: first,
        account: REVOLUT,
        over: { written: { amount__from: eur(1478), amount__to: eur(1478) } },
      },
    ])
    const t = expense(-1493, '2026-11-07 18:30:20', {
      id: rec!.transaction_id!,
      categories: [part(GROCERIES, 1493)],
    })
    const changed = build({
      tags,
      lines: [staged(CSV_FILE, done)],
      recorded: [rec!],
      linked: linked(t),
      answers: answered(null),
    })
    const ch = lineOf(changed, refOf(CSV_FILE, done))
    expect(ch).toMatchObject({ group: 'waits', missing: ['fee_category'], locked: true })
    expect(noToSort(ch)).toBe(true)
    expect(changed.prompts).toContainEqual({ kind: 'fee' })
  })

  it('a waiting line that defaults to a row lacking the fee category is locked', () => {
    // An hour-off receipt typed at the till's price, no fee category: the default add waits locked.
    const bistro = csv(0, '2026-11-07 10:05:12', -1478, 'Bistro', { fee: eur(15) })
    const receipt = expense(-1478, '2026-11-07 11:05:00', { transaction_at_source: 'receipt' })
    const hour = lineOf(
      build({
        tags,
        lines: [staged(CSV_FILE, bistro)],
        transactions: [receipt],
        answers: answered(null),
      }),
      refOf(CSV_FILE, bistro),
    )
    expect(hour).toMatchObject({ reason: 'hour_off', missing: ['fee_category'], locked: true })
    // An ambiguous line's default completion of a row lacking it.
    const hold = csv(0, '2026-11-07 12:00:00', -1478, 'Corner Bakery', { state: 'pending' })
    const [row] = recorded([
      {
        line: hold,
        account: REVOLUT,
        over: { written: { amount__from: eur(1478), amount__to: eur(1478) } },
      },
    ])
    const t = expense(-1478, '2026-11-07 12:00:00', {
      id: row!.transaction_id!,
      transaction_at_source: 'bank',
    })
    const bakery = pdf(
      0,
      '2026-11-09',
      -1493,
      'Bakery Corner GmbH',
      { balance: eur(40000) },
      { fee: eur(15) },
    )
    const ambiguous = lineOf(
      build({
        tags,
        files: [pdfFile()],
        lines: [staged(PDF_FILE, bakery)],
        recorded: [row!],
        linked: linked(t),
        answers: answered(null),
      }),
      refOf(PDF_FILE, bakery),
    )
    expect(ambiguous).toMatchObject({
      reason: 'ambiguous',
      missing: ['fee_category'],
      locked: true,
    })
    expect(ambiguous.proposal).toMatchObject({ action: 'complete', transaction_id: t.id })
  })

  it('STAGE-08.17 a deleted transaction brought back on purpose waits for the fee category, as a new one does', () => {
    const seenLine = csv(0, '2026-11-07 10:00:00', -1478, 'Bakery', { fee: eur(15) })
    const rows = recorded([{ line: seenLine, account: REVOLUT }])
    const review = build({
      tags,
      lines: [staged(CSV_FILE, seenLine, { ticked: true })],
      recorded: rows,
      rules: [textRule('1', 'Bakery', GROCERIES)],
      answers: answered(null),
    })
    const line = lineOf(review, refOf(CSV_FILE, seenLine))
    expect(line).toMatchObject({
      transaction_deleted: true,
      missing: ['fee_category'],
      proposal: { action: 'revive' },
    })
    expect(tickedRefs(review)).toEqual([])
  })
})

describe('buildReview: fix round 3, notes and times', () => {
  it('a note the summary already has is not added again', () => {
    const line = csv(0, '2026-11-07 10:05:12', -2450, 'Bistro')
    const ref = refOf(CSV_FILE, line)
    const receipt = expense(-2450, '2026-11-07 11:05:00', {
      transaction_at_source: 'receipt',
      description__auto: { text: 'from a receipt', note: 'party' },
    })
    const plan = lineOf(build({ lines: [staged(CSV_FILE, line, { ticked: true })] }), ref).proposal
    const input = plan && 'input' in plan ? plan.input : null
    const edit = {
      input: {
        ...input!,
        categories: [{ category_id: HOUSEHOLD, amount__from: eur(2450), amount__to: eur(2450) }],
        description__user: 'party',
      },
      newTags: [],
    }
    const add: Decision = { kind: 'add', transaction_id: receipt.id, use_bank_amount: false }
    const added = lineOf(
      build({ lines: [staged(CSV_FILE, line, { edit, decision: add })], transactions: [receipt] }),
      ref,
    )
    const summary =
      added.proposal && 'patch' in added.proposal
        ? added.proposal.patch?.description__auto
        : undefined
    expect(summary === undefined || summary?.note === 'party').toBe(true)
  })

  it('a typed minute further from the bank than matching reaches keeps its time', () => {
    // Added by Pavel to a row typed 18:30, the bank's moment 18:33:00 (180 s away): no seconds.
    const line = csv(0, '2026-11-07 18:33:00', -1240, 'Lidl')
    const typed = expense(-1240, '2026-11-07 18:30:00')
    const add: Decision = { kind: 'add', transaction_id: typed.id, use_bank_amount: false }
    const added = lineOf(
      build({ lines: [staged(CSV_FILE, line, decide(add))], transactions: [typed] }),
      refOf(CSV_FILE, line),
    )
    expect(added).toMatchObject({
      group: 'adds',
      proposal: { action: 'add', transaction_id: typed.id },
    })
    expect(added.preview?.transaction_at).toEqual(wall('2026-11-07 18:30:00'))
  })
})

describe('buildReview: a kept edit applies only to the lines it was made for (R5)', () => {
  const file = csvFile({ answers: { 'revolut-csv|Current|AMD|': { account_id: IDBANK } } })
  const taxi = [200000, 150000, 200000].map((luma, i) =>
    csv(i, `2026-11-07 2${i}:00:00`, -luma, 'Yandex Go', {
      currency: 'AMD',
      amount: amd(-luma),
      fee: amd(0),
      balance: amd(1000000 - i),
    }),
  )
  const refs = taxi.map((l) => refOf(CSV_FILE, l))
  const head = refs[0]!
  const rules = [textRule('1', 'Yandex Go', HOUSEHOLD)]
  const group = (lines: readonly ParsedLine[], choice: LineChoice = {}) =>
    lines.map((l, i) =>
      staged(CSV_FILE, l, i === 0 ? { ...choice, combine: head } : { combine: head }),
    )
  /** The three lines' group as the review plans it, in Groceries: Pavel's edit of the group. */
  function groupEdit(): KeptEdit {
    const p = build({ files: [file], lines: group(taxi), rules }).lines[0]!.proposal
    if (p === null || p.action !== 'create') throw new Error('no create proposal')
    const parts = [{ category_id: GROCERIES, amount__from: amd(550000), amount__to: amd(550000) }]
    return { input: { ...p.input, categories: parts }, newTags: [] }
  }

  it('a group uses its edit while it holds exactly the lines the edit was made for, in any order', () => {
    const review = build({
      files: [file],
      lines: group(taxi, { edit: groupEdit(), edit_refs: [...refs].reverse() }),
      rules,
    })
    expect(lineOf(review, head)).toMatchObject({
      refs,
      ticked: true,
      proposal: {
        action: 'create',
        input: { amount__from: amd(550000), categories: [{ category_id: GROCERIES }] },
      },
    })
  })

  it('a group that lost a line proposes the sum of the lines left, without the edit', () => {
    const review = build({
      files: [file],
      lines: group(taxi.slice(0, 2), { edit: groupEdit(), edit_refs: refs, ticked: true }),
      rules,
    })
    expect(lineOf(review, head)).toMatchObject({
      refs: refs.slice(0, 2),
      group: 'new',
      proposal: {
        action: 'create',
        input: { amount__from: amd(350000), categories: [{ category_id: HOUSEHOLD }] },
      },
    })
  })

  it('a line its group left alone takes none of the group’s edit', () => {
    const review = build({
      files: [file],
      lines: group(taxi.slice(0, 1), { edit: groupEdit(), edit_refs: refs, ticked: true }),
      rules,
    })
    expect(review.lines).toHaveLength(1)
    expect(lineOf(review, head)).toMatchObject({
      refs: [head],
      group: 'new',
      proposal: {
        action: 'create',
        input: { amount__from: amd(200000), categories: [{ category_id: HOUSEHOLD }] },
      },
    })
  })

  it('an edit kept without the lines it was made for is its own line’s alone, never a group’s', () => {
    const review = build({ files: [file], lines: group(taxi, { edit: groupEdit() }), rules })
    expect(lineOf(review, head)).toMatchObject({
      refs,
      proposal: {
        action: 'create',
        input: { amount__from: amd(550000), categories: [{ category_id: HOUSEHOLD }] },
      },
    })
  })

  it('an edit kept of a line alone does not carry to the pair it makes with a line staged since', () => {
    const [out, into] = pocketMove(0, '2026-11-07 13:00:00')
    const ref = refOf(CSV_FILE, out!)
    const alone = lineOf(
      build({ answers: ANSWERED, lines: [staged(CSV_FILE, out!)] }),
      ref,
    ).proposal
    const input = alone && 'input' in alone ? alone.input : null
    const edit = { input: { ...input!, description__user: 'mine' }, newTags: [] }
    // Alone, the line takes it.
    const kept = lineOf(
      build({
        answers: ANSWERED,
        lines: [staged(CSV_FILE, out!, { edit, edit_refs: [ref] })],
      }),
      ref,
    )
    expect(kept.proposal).toMatchObject({ input: { description__user: 'mine' } })
    // Paired with the pocket's line, the transfer is planned afresh.
    const paired = lineOf(
      build({
        answers: ANSWERED,
        lines: [staged(CSV_FILE, out!, { edit, edit_refs: [ref] }), staged(CSV_FILE, into!)],
      }),
      ref,
    )
    expect(paired).toMatchObject({ refs: [ref, refOf(CSV_FILE, into!)], group: 'pair' })
    expect(paired.proposal).toMatchObject({ action: 'create', input: { description__user: null } })
  })
})

describe('buildReview: a kept edit when another line becomes the shown one (STAGE-06.9)', () => {
  // A Lidl payment pending at −12.40 € in the 20 Nov export, completed at −12.34 € in a later one.
  const started = '2026-11-20 18:41:07'
  const pending = csv(0, started, -1240, 'Lidl', { state: 'pending' })
  const done = csv(0, started, -1234, 'Lidl')
  const pendingRef = refOf(CSV_FILE, pending)
  const doneRef = refOf(CSV_FILE_2, done)
  const later = csvFile({ id: CSV_FILE_2, name: 'later.csv' })
  const rules = [textRule('1', 'Lidl', GROCERIES)]
  const keep: Decision = { kind: 'update_pending', overwrite: false }
  const update: Decision = { kind: 'update_pending', overwrite: true }

  /** Pavel's edit of the pending line alone, as the dialog keeps it: Household, the note "mine". */
  function pendingEdit(): KeptEdit {
    const alone = lineOf(build({ lines: [staged(CSV_FILE, pending)], rules }), pendingRef)
    const p = alone.proposal
    if (p === null || p.action !== 'create') throw new Error('no create proposal')
    const parts = [{ category_id: HOUSEHOLD, amount__from: eur(1240), amount__to: eur(1240) }]
    return { input: { ...p.input, categories: parts, description__user: 'mine' }, newTags: [] }
  }

  it('STAGE-06.9 a staged pending line with a kept edit makes its completed line from a later file wait: keep the edit or take the bank’s', () => {
    const review = build({
      files: [csvFile(), later],
      lines: [
        staged(CSV_FILE, pending, { edit: pendingEdit(), edit_refs: [pendingRef], ticked: true }),
        staged(CSV_FILE_2, done),
      ],
      rules,
    })
    expect(review.lines).toHaveLength(1)
    const line = lineOf(review, doneRef)
    expect(line).toMatchObject({
      ref: doneRef,
      merged: [pendingRef],
      group: 'waits',
      reason: 'pending_edited',
      locked: true,
      ticked: false,
      highlight: true,
      default_text: null,
      proposal: null,
    })
    expect(line.why).toBe(
      "Completed at the bank; you kept an edit of it while it was pending (it holds −12.40 €): keep your edit, or update it with the bank's completed line?",
    )
    expect(line.choices.slice(0, 2)).toEqual([keep, update])
    expect(allAsIsRefs(review)).toEqual([])
    expect(tickedRefs(review)).toEqual([])
  })

  it('STAGE-06.9 without a kept edit the completed line from a later file completes as today', () => {
    const review = build({
      files: [csvFile(), later],
      lines: [staged(CSV_FILE, pending), staged(CSV_FILE_2, done)],
      rules,
    })
    expect(review.lines).toHaveLength(1)
    expect(lineOf(review, doneRef)).toMatchObject({
      ref: doneRef,
      merged: [pendingRef],
      group: 'new',
      reason: null,
      ticked: true,
      proposal: {
        action: 'create',
        input: {
          amount__from: eur(1234),
          categories: [{ category_id: GROCERIES }],
          description__user: null,
        },
      },
    })
  })

  it('STAGE-06.9 Update it takes the bank’s line; Keep mine, kept on the line itself, writes the edit', () => {
    const edited = staged(CSV_FILE, pending, {
      edit: pendingEdit(),
      edit_refs: [pendingRef],
      ticked: true,
    })
    const bank = lineOf(
      build({
        files: [csvFile(), later],
        lines: [edited, staged(CSV_FILE_2, done, { decision: update, ticked: true })],
        rules,
      }),
      doneRef,
    )
    expect(bank).toMatchObject({
      group: 'new',
      ticked: true,
      proposal: {
        action: 'create',
        input: { amount__from: eur(1234), categories: [{ category_id: GROCERIES }] },
      },
    })
    // The store keeps "Keep mine" as the edit kept on the completed line itself.
    const mine = lineOf(
      build({
        files: [csvFile(), later],
        lines: [
          edited,
          staged(CSV_FILE_2, done, { edit: pendingEdit(), edit_refs: [doneRef], ticked: true }),
        ],
        rules,
      }),
      doneRef,
    )
    expect(mine).toMatchObject({
      group: 'new',
      ticked: true,
      proposal: {
        action: 'create',
        input: {
          amount__from: eur(1240),
          categories: [{ category_id: HOUSEHOLD }],
          description__user: 'mine',
        },
      },
    })
  })

  it('STAGE-06.9 the shown line’s file removed, its copy in another file becomes the line and waits with the edit made on the removed copy', () => {
    // Lidl −12.34 € was in both exports, kept edited in the first; the first was removed, and Remove
    // file carried the edit to the copy (`edit_refs: []`: the lines it was made for are gone).
    const copy = staged(CSV_FILE_2, done, { edit: pendingEdit(), edit_refs: [] })
    const line = lineOf(build({ files: [later], lines: [copy], rules }), doneRef)
    expect(line).toMatchObject({
      group: 'waits',
      reason: 'pending_edited',
      locked: true,
      proposal: null,
    })
    expect(line.why).toBe(
      "You kept an edit of this line in a file you removed since (it holds −12.40 €): keep your edit, or update it with the bank's line?",
    )
    expect(line.choices.slice(0, 2)).toEqual([keep, update])
    // A copy that still merges into the line it shows as hands it its edit the same way.
    const first = staged(CSV_FILE, done)
    const shown = lineOf(
      build({
        files: [csvFile(), later],
        lines: [first, { ...copy, choice: { edit: pendingEdit(), edit_refs: [doneRef] } }],
        rules,
      }),
      refOf(CSV_FILE, done),
    )
    expect(shown).toMatchObject({
      merged: [doneRef],
      group: 'waits',
      reason: 'pending_edited',
      proposal: null,
    })
    expect(shown.why).toBe(
      "You kept an edit of this line in another file (it holds −12.40 €): keep your edit, or update it with the bank's line?",
    )
  })

  it('STAGE-06.9 a staged pending line with a kept edit whose completed line is recorded asks before it is recorded replaced', () => {
    // The completed line was imported earlier (another export, another device): its row exists.
    const [row] = recorded([{ line: done, account: REVOLUT }])
    const t = expense(-1234, started, { id: row!.transaction_id!, transaction_at_source: 'bank' })
    const base = { recorded: [row!], linked: linked(t), rules }
    const edited = { edit: pendingEdit(), edit_refs: [pendingRef], ticked: true }
    const waiting = lineOf(
      build({ ...base, lines: [staged(CSV_FILE, pending, edited)] }),
      pendingRef,
    )
    expect(waiting).toMatchObject({
      group: 'waits',
      reason: 'pending_edited',
      locked: true,
      ticked: false,
      bridged: false,
      proposal: null,
      recorded: row,
    })
    expect(waiting.why).toBe(
      'Pending at the bank; its completed line was imported earlier as your row −12.34 € at 18:41, and you kept an edit of this line: update it with that row (your edit is not used), or keep your edit as a second transaction beside that row (two separate transactions)?',
    )
    expect(waiting.choices).toEqual([update, { kind: 'separate' }, { kind: 'ignore' }])
    // Update it: recorded replaced by the completed line, as a line with no edit is.
    const replaced = lineOf(
      build({
        ...base,
        lines: [staged(CSV_FILE, pending, { ...edited, decision: update })],
      }),
      pendingRef,
    )
    expect(replaced).toMatchObject({
      group: 'seen',
      bridged: true,
      ticked: true,
      proposal: { action: 'replace', transaction_id: t.id, line_id: row!.id },
    })
  })

  it('STAGE-06.9 an edit carried by Remove file onto a pending line whose completed line is recorded asks too', () => {
    const [row] = recorded([{ line: done, account: REVOLUT }])
    const t = expense(-1234, started, { id: row!.transaction_id!, transaction_at_source: 'bank' })
    const carried = { edit: pendingEdit(), edit_refs: [] }
    const line = lineOf(
      build({
        recorded: [row!],
        linked: linked(t),
        rules,
        lines: [staged(CSV_FILE, pending, carried)],
      }),
      pendingRef,
    )
    expect(line).toMatchObject({
      group: 'waits',
      reason: 'pending_edited',
      locked: true,
      bridged: false,
      proposal: null,
    })
    expect(line.choices).toEqual([update, { kind: 'separate' }, { kind: 'ignore' }])
  })

  it('STAGE-06.9 an edit carried by Remove file onto a line seen before whose transaction was deleted asks before Import again', () => {
    // The completed line was imported, its transaction deleted since: Import again brings it back.
    const [row] = recorded([{ line: done, account: REVOLUT }])
    const base = { recorded: [row!], rules }
    const carried = { edit: pendingEdit(), edit_refs: [] }
    const again: Decision = { kind: 'import_again' }
    const waiting = lineOf(
      build({ ...base, lines: [staged(CSV_FILE, done, { ...carried, decision: again })] }),
      refOf(CSV_FILE, done),
    )
    expect(waiting).toMatchObject({
      group: 'waits',
      reason: 'pending_edited',
      locked: true,
      proposal: null,
      transaction_deleted: true,
    })
    expect(waiting.why).toBe(
      "Seen before; its transaction was deleted. You kept an edit of this line in a file you removed since (it holds −12.40 €): keep your edit, or update it with the bank's line?",
    )
    expect(waiting.choices).toEqual([keep, update, again])
    // Keep mine (the edit kept on the line itself, as the store keeps it): Import again writes it.
    const mine = lineOf(
      build({
        ...base,
        lines: [
          staged(CSV_FILE, done, {
            edit: pendingEdit(),
            edit_refs: [refOf(CSV_FILE, done)],
            decision: again,
            ticked: true,
          }),
        ],
      }),
      refOf(CSV_FILE, done),
    )
    expect(mine).toMatchObject({
      proposal: { action: 'revive', input: { description__user: 'mine' } },
    })
    // Update it: the bank's line, without the edit.
    const bank = lineOf(
      build({
        ...base,
        lines: [staged(CSV_FILE, done, { ...carried, decision: update, ticked: true })],
      }),
      refOf(CSV_FILE, done),
    )
    expect(bank).toMatchObject({
      group: 'seen',
      proposal: { action: 'revive', input: { description__user: null } },
    })
  })

  it('STAGE-06.9 a completed line that pairs into a transfer is planned afresh, its pending line’s kept edit unused (STAGE-06.5)', () => {
    // An edited pending move out of Current, then a later export with the move completed and the
    // pocket's line: the two legs pair, the pending line shows as the out leg.
    const at = '2026-11-20 09:00:00'
    const out = csv(0, at, -10000, 'To EUR Rainy day', {
      kind: 'transfer',
      type: 'Transfer',
      state: 'pending',
    })
    const [doneOut, doneIn] = pocketMove(0, at)
    const outRef = refOf(CSV_FILE, out)
    const alone = lineOf(build({ answers: ANSWERED, lines: [staged(CSV_FILE, out)] }), outRef)
    const p = alone.proposal
    if (p === null || !('input' in p)) throw new Error('no create proposal')
    const edit = { input: { ...p.input, description__user: 'mine' }, newTags: [] }
    const pair = lineOf(
      build({
        files: [csvFile(), later],
        answers: ANSWERED,
        lines: [
          staged(CSV_FILE, out, { edit, edit_refs: [outRef], ticked: true }),
          staged(CSV_FILE_2, doneOut!),
          staged(CSV_FILE_2, doneIn!),
        ],
      }),
      refOf(CSV_FILE_2, doneOut!),
    )
    expect(pair).toMatchObject({ group: 'pair', reason: null, merged: [outRef] })
    expect(pair.proposal).toMatchObject({ action: 'create', input: { description__user: null } })
  })

  it('STAGE-06.9 an edit the pending line kept for other lines is dropped as today (R5), and the completed line does not wait', () => {
    const other = csv(1, '2026-11-20 19:00:00', -500, 'Lidl')
    const otherRef = refOf(CSV_FILE, other)
    const review = build({
      files: [csvFile(), later],
      lines: [
        staged(CSV_FILE, pending, {
          edit: pendingEdit(),
          edit_refs: [pendingRef, otherRef],
          ticked: true,
        }),
        staged(CSV_FILE, other),
        staged(CSV_FILE_2, done),
      ],
      rules,
    })
    expect(lineOf(review, doneRef)).toMatchObject({
      ref: doneRef,
      merged: [pendingRef],
      group: 'new',
      reason: null,
      proposal: {
        action: 'create',
        input: { amount__from: eur(1234), categories: [{ category_id: GROCERIES }] },
      },
    })
  })
})

describe('buildReview: a fee on money in, on a row of Pavel’s (MTKR-317)', () => {
  const WAITS_FOR_TAX =
    'Waits for the question above the review: “Which category does the fee on interest (tax withheld) go to?” One answer there frees every line that waits for it.'
  const part = (id: ShortId, cents: number) => ({
    category_id: id,
    amount__from: eur(cents),
    amount__to: eur(cents),
  })
  /** Interest of 12.00 gross with 3.00 tax withheld: 9.00 reaches Revolut EUR. */
  const interest = csv(0, '2026-03-02 03:10:20', 1200, 'Net interest paid for Mar 2, 2026', {
    kind: 'interest',
    type: 'Interest',
    fee: eur(300),
  })
  const ref = refOf(CSV_FILE, interest)
  /** The 9.00 the user typed as an income into Revolut EUR, in Interest. */
  const typed = expense(-900, '2026-03-02 03:10:00', {
    account_id__from: null,
    account_id__to: REVOLUT,
    categories: [part(INTEREST, 900)],
  })
  const addTo = (answers: ReviewSnapshot['answers'], choice: LineChoice | null = null) =>
    build({ lines: [staged(CSV_FILE, interest, choice)], transactions: [typed], answers })
  const categoriesOf = (l: ReviewLine) =>
    l.proposal?.action === 'add'
      ? l.proposal.patch.categories?.map((c) => [
          c.category_id,
          c.amount__from.value,
          c.amount__to.value,
        ])
      : undefined

  it('STAGE-08.17 an interest line adding to a net income row waits for the tax question, ticked or not, and only for that one', () => {
    for (const choice of [null, { ticked: true }]) {
      // The fee question is answered; the tax question is not.
      const review = addTo({ cash: { EUR: CASH }, fee: FEES, tax: null }, choice)
      const line = lineOf(review, ref)
      expect(line).toMatchObject({
        group: 'waits',
        reason: 'incomplete',
        missing: ['tax_category'],
        locked: true,
        default_text: null,
        proposal: { action: 'add', transaction_id: typed.id },
      })
      expect(line.why.endsWith(WAITS_FOR_TAX)).toBe(true)
      expect(review.prompts).toEqual([{ kind: 'tax' }])
      expect([...allAsIsRefs(review), ...tickedRefs(review)]).toEqual([])
    }
    // The tax question answered, the fee one open: the line needs no fee category.
    const line = lineOf(addTo({ cash: { EUR: CASH }, fee: null, tax: TAXES }), ref)
    expect(line).toMatchObject({ group: 'adds', missing: [] })
  })

  it('STAGE-08.17 MATCH-06.8 once the tax question is answered, the add splits the tax off the user’s row into the answer, and Import takes it', () => {
    const review = addTo(ANSWERED)
    const line = lineOf(review, ref)
    expect(line).toMatchObject({
      group: 'adds',
      missing: [],
      ticked: true,
      proposal: {
        action: 'add',
        transaction_id: typed.id,
        patch: { amount__from: eur(900), amount__to: eur(900) },
      },
    })
    expect(categoriesOf(line)).toEqual([
      [INTEREST, 1200, 1200],
      [TAXES, -300, -300],
    ])
    expect(allAsIsRefs(review)).toEqual([ref])
  })

  it('STAGE-08.17 a fee taken on the way to money in waits for the fee question on an add, then goes into the fee part', () => {
    const topUp = csv(0, '2026-03-05 10:00:20', 10000, 'Top-up by *1234', {
      kind: 'card_top_up',
      type: 'Topup',
      fee: eur(50),
    })
    const row = expense(-9950, '2026-03-05 10:00:00', {
      account_id__from: null,
      account_id__to: REVOLUT,
      categories: [part(HOUSEHOLD, 9950)],
    })
    const at = (answers: ReviewSnapshot['answers']) =>
      lineOf(
        build({ lines: [staged(CSV_FILE, topUp)], transactions: [row], answers }),
        refOf(CSV_FILE, topUp),
      )
    expect(at(NO_FEE_CATEGORY)).toMatchObject({
      group: 'waits',
      missing: ['fee_category'],
      locked: true,
      proposal: { action: 'add', transaction_id: row.id },
    })
    const answered = at(ANSWERED)
    expect(answered).toMatchObject({ group: 'adds', missing: [] })
    expect(categoriesOf(answered)).toEqual([
      [HOUSEHOLD, 9950, 9950],
      [FEES, 50, 0],
    ])
  })

  it('STAGE-08.17 MATCH-07.11 a fee taken on the way to money in that adds to a transfer of the user’s waits for the fee question, then goes into a part paid on the far side', () => {
    const topUp = csv(0, '2026-03-05 10:00:20', 10000, 'Top-up by *1234', {
      kind: 'card_top_up',
      type: 'Topup',
      fee: eur(50),
    })
    // Rainy day → Revolut EUR, typed as 100.00 € paid and arrived, with no category.
    const row = expense(-10000, '2026-03-05 10:00:00', {
      account_id__from: RAINY,
      account_id__to: REVOLUT,
      categories: [{ category_id: null, amount__from: eur(10000), amount__to: eur(10000) }],
    })
    const at = (answers: ReviewSnapshot['answers'], choice: LineChoice | null = null) =>
      lineOf(
        build({ lines: [staged(CSV_FILE, topUp, choice)], transactions: [row], answers }),
        refOf(CSV_FILE, topUp),
      )
    for (const choice of [null, { ticked: true }]) {
      expect(at(NO_FEE_CATEGORY, choice)).toMatchObject({
        group: 'waits',
        missing: ['fee_category'],
        locked: true,
        proposal: { action: 'add', transaction_id: row.id },
      })
    }
    const answered = at(ANSWERED)
    expect(answered).toMatchObject({
      group: 'pair',
      missing: [],
      proposal: { action: 'add', transaction_id: row.id, patch: { amount__to: eur(9950) } },
    })
    expect(answered.proposal?.action === 'add' && 'amount__from' in answered.proposal.patch).toBe(
      false,
    )
    expect(categoriesOf(answered)).toEqual([
      [null, 9950, 9950],
      [FEES, 50, 0],
    ])
  })

  it('STAGE-08.17 MATCH-06.12 a pair whose incoming leg carries a fee, its outgoing leg none, waits for the fee question before it adds to the user’s transfer, then splits the fee off on the paying side', () => {
    const transferKind = { kind: 'transfer', type: 'Transfer' } as const
    // Revolut EUR → Joint EUR: 200.00 € left, a 0.01 € fee taken on the way, 199.99 € arrived (a
    // pair across two banks' lines agrees within a cent, MATCH-09).
    const out = csv(0, '2026-11-14 10:00:20', -20000, 'Transfer to ****5678', transferKind)
    const into = csv(0, '2026-11-14 10:00:40', 20000, 'From Pavel', {
      ...transferKind,
      fee: eur(1),
    })
    const row = expense(-20000, '2026-11-14 10:00:00', {
      account_id__to: JOINT,
      categories: [part(HOUSEHOLD, 20000)],
    })
    const at = (answers: ReviewSnapshot['answers']) =>
      lineOf(
        build({
          files: [
            csvFile(),
            csvFile({
              id: JOINT_FILE,
              answers: { 'revolut-csv|Current|EUR|': { account_id: JOINT } },
            }),
          ],
          rules: [
            rule('9', { type: 'identifier', identifier: '****5678' }, { account_id: JOINT }),
          ],
          lines: [staged(CSV_FILE, out), staged(JOINT_FILE, into)],
          transactions: [row],
          answers,
        }),
        refOf(CSV_FILE, out),
      )
    expect(at(NO_FEE_CATEGORY)).toMatchObject({
      refs: [refOf(CSV_FILE, out), refOf(JOINT_FILE, into)],
      group: 'waits',
      missing: ['fee_category'],
      locked: true,
      proposal: { action: 'add', transaction_id: row.id },
    })
    const answered = at(ANSWERED)
    expect(answered).toMatchObject({ group: 'adds', missing: [] })
    expect(categoriesOf(answered)).toEqual([
      [HOUSEHOLD, 19999, 19999],
      [FEES, 1, 0],
    ])
  })

  it('MATCH-07.13 a transfer whose far side is smaller than the fee waits highlighted, the question open or answered, until the user picks his row', () => {
    // 1.00 € paid, a 0.80 € fee taken on the way: 0.20 € arrived. He typed Rainy day → Revolut
    // EUR as 0.20 € / 0.20 €, so the fee cannot come out of the Rainy day side.
    const topUp = csv(0, '2026-03-05 10:00:20', 100, 'Top-up by *1234', {
      kind: 'card_top_up',
      type: 'Topup',
      fee: eur(80),
    })
    const row = expense(-20, '2026-03-05 10:00:00', {
      account_id__from: RAINY,
      account_id__to: REVOLUT,
      categories: [{ category_id: null, amount__from: eur(20), amount__to: eur(20) }],
    })
    const ref = refOf(CSV_FILE, topUp)
    const at = (answers: ReviewSnapshot['answers'], choice: LineChoice | null = null) =>
      lineOf(build({ lines: [staged(CSV_FILE, topUp, choice)], transactions: [row], answers }), ref)
    for (const answers of [ANSWERED, NO_FEE_CATEGORY]) {
      const l = at(answers)
      expect(l).toMatchObject({
        group: 'waits',
        reason: 'amount_differs',
        missing: [],
        locked: true,
        highlight: true,
        default_text: null,
        proposal: { action: 'add', transaction_id: row.id },
      })
      expect(l.why).toContain("holds 0.20 €, less than the bank's fee of 0.80 €")
      expect(categoriesOf(l)).toBeUndefined()
    }
    // A pick sets the far side to what was paid (MATCH-10.7), and the fee splits off.
    const picked = at(ANSWERED, { decision: { kind: 'pick', transaction_id: row.id } })
    expect(picked).toMatchObject({ missing: [], locked: false })
    expect(categoriesOf(picked)).toEqual([
      [null, 20, 20],
      [FEES, 80, 0],
    ])
    // His own choice to add to it as it is adds, with no fee part.
    const added = at(ANSWERED, {
      decision: { kind: 'add', transaction_id: row.id, use_bank_amount: false },
    })
    expect(added).toMatchObject({ group: 'pair', missing: [], locked: false })
    expect(categoriesOf(added)).toBeUndefined()
  })
})

describe('buildReview: a pick, a combined group and a fee part of the user’s own on a row of Pavel’s (MTKR-317, MTKR-326)', () => {
  const part = (id: ShortId, cents: number) => ({
    category_id: id,
    amount__from: eur(cents),
    amount__to: eur(cents),
  })
  const partsOf = (l: ReviewLine) =>
    l.proposal?.action === 'add'
      ? l.proposal.patch.categories?.map((c) => [
          c.category_id,
          c.amount__from.value,
          c.amount__to.value,
        ])
      : 'no add'
  const totalsOf = (l: ReviewLine) =>
    l.proposal?.action === 'add'
      ? [l.proposal.patch.amount__from?.value, l.proposal.patch.amount__to?.value]
      : 'no add'
  /** Money out: −40.00 € with a 0.60 € fee, as one line or as two combined. */
  const shop = (position: number, cents: number, fee: number) =>
    csv(position, `2026-03-05 12:0${position}:20`, cents, 'Corner Shop', { fee: eur(fee) })
  /** Money in: interest of 12.00 € gross with 3.00 € tax withheld, as one line or as two combined. */
  const interestOf = (position: number, gross: number, tax: number) =>
    csv(position, `2026-03-0${position + 2} 03:10:20`, gross, 'Net interest paid', {
      kind: 'interest',
      type: 'Interest',
      fee: eur(tax),
    })
  /** The till's −40.00 € the user typed as Groceries −30.00 € and Household −10.00 €. */
  const atTill = expense(-4000, '2026-03-05 12:00:00', {
    categories: [part(GROCERIES, 3000), part(HOUSEHOLD, 1000)],
  })
  /** The 12.00 € gross the user typed as an income: Interest 8.00 € and Household 4.00 €. */
  const atGross = expense(-1200, '2026-03-02 03:10:00', {
    account_id__from: null,
    account_id__to: REVOLUT,
    categories: [part(INTEREST, 800), part(HOUSEHOLD, 400)],
  })
  const pickOf = (row: Transaction, lines: ParsedLine[]) => {
    const head = refOf(CSV_FILE, lines[0]!)
    const decision: Decision = { kind: 'pick', transaction_id: row.id }
    const review = build({
      lines: lines.map((l, i) =>
        staged(
          CSV_FILE,
          l,
          lines.length === 1
            ? { decision }
            : i === 0
              ? { combine: head, decision }
              : { combine: head },
        ),
      ),
      transactions: [row],
      answers: ANSWERED,
    })
    return lineOf(review, head)
  }

  it('MATCH-06.4 MATCH-06.13 a pick of a split row typed at the till’s price, by one line or a combined group, keeps its parts and adds the fee part', () => {
    for (const lines of [[shop(0, -4000, 60)], [shop(0, -2000, 30), shop(1, -2000, 30)]]) {
      const l = pickOf(atTill, lines)
      const at = lines.length
      expect({ at, totals: totalsOf(l), parts: partsOf(l) }).toEqual({
        at,
        totals: [4060, 4060],
        parts: [
          [GROCERIES, 3000, 3000],
          [HOUSEHOLD, 1000, 1000],
          [FEES, 60, 60],
        ],
      })
    }
  })

  it('MATCH-06.8 MATCH-06.13 a pick of interest typed at the gross, by one line or a combined group, keeps its parts and adds the tax part', () => {
    for (const lines of [
      [interestOf(0, 1200, 300)],
      [interestOf(0, 600, 150), interestOf(1, 600, 150)],
    ]) {
      const l = pickOf(atGross, lines)
      const at = lines.length
      expect({ at, totals: totalsOf(l), parts: partsOf(l) }).toEqual({
        at,
        totals: [900, 900],
        parts: [
          [INTEREST, 800, 800],
          [HOUSEHOLD, 400, 400],
          [TAXES, -300, -300],
        ],
      })
    }
  })

  it('MATCH-06.10 a row whose own part already holds the fee needs no answer: the add waits for no question and changes no part, money out or in', () => {
    const out = shop(0, -4000, 60)
    const ownFee = expense(-4060, '2026-03-05 12:00:00', {
      categories: [part(GROCERIES, 4000), part(HOUSEHOLD, 60)],
    })
    const into = interestOf(0, 1200, 300)
    const ownTax = expense(-900, '2026-03-02 03:10:00', {
      account_id__from: null,
      account_id__to: REVOLUT,
      categories: [part(INTEREST, 1200), part(HOUSEHOLD, -300)],
    })
    for (const [line, row] of [
      [out, ownFee],
      [into, ownTax],
    ] as const) {
      for (const answers of [{ cash: { EUR: CASH }, fee: null, tax: null }, ANSWERED]) {
        const review = build({ lines: [staged(CSV_FILE, line)], transactions: [row], answers })
        const l = lineOf(review, refOf(CSV_FILE, line))
        const at = { text: line.text, answered: answers.fee !== null }
        expect({ at, group: l.group, missing: l.missing, parts: partsOf(l) }).toEqual({
          at,
          group: 'adds',
          missing: [],
          parts: undefined,
        })
        expect({ at, prompts: review.prompts }).toEqual({ at, prompts: [] })
      }
    }
  })
})
