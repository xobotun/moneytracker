import { describe, expect, it } from 'vitest'
import type { ShortId } from '@/db/shortId'
import type { TransactionCreateInput } from '@/db/repositories/TransactionsRepository'
import type { CategoryPart } from '@/db/types'
import { allAsIsRefs, buildReview, importable, tickedRefs, type ReviewSnapshot } from '../review'
import { planCommit } from '../commitPlan'
import type { KeptEdit, LineChoice, ParsedLine, Proposal, ReviewLine } from '../types'
import {
  amd,
  CASH,
  CSV_FILE,
  csv,
  eur,
  FEES,
  HOUSEHOLD,
  IDBANK,
  rule,
  snapshot,
  staged,
  TAXES,
  textRule,
} from './reviewFixtures'

// The review with no "To sort" (MTKR-291, category-optional design §8): no category is a part
// with none; an expense or an income that has one waits, a transfer goes in. Every value is made
// up, in the layouts of the formats (never copied from a real statement).

const build = (over: Partial<ReviewSnapshot>) => buildReview(snapshot(over))
function lineOf(review: { lines: ReviewLine[] }, ref: string): ReviewLine {
  const found = review.lines.find((l) => l.ref === ref || l.refs.includes(ref))
  if (!found) throw new Error(`No review line for ${ref}`)
  return found
}
const ref = (l: ParsedLine) => `${CSV_FILE}:${l.position}`
const inputOf = (l: ReviewLine): TransactionCreateInput => {
  const p = l.proposal as Extract<Proposal, { action: 'create' }> | null
  if (p === null || !('input' in p)) throw new Error(`no create proposal for ${l.ref}`)
  return p.input
}
const part = (id: ShortId | null, from: number, to: number): CategoryPart => ({
  category_id: id,
  amount__from: eur(from),
  amount__to: eur(to),
})
const answers = (fee: ShortId | null) => ({ cash: { EUR: CASH }, fee, tax: TAXES })

/** A pocket move: Current → Rainy day, the same second, opposite amounts. */
function pocketMove(position: number, at: string): ParsedLine[] {
  const leg = (p: number, cents: number, over: Partial<ParsedLine>) =>
    csv(p, at, cents, 'To EUR Rainy day', {
      kind: 'transfer',
      type: 'Transfer',
      completed: at,
      ...over,
    })
  return [
    leg(position, -10000, {}),
    leg(position + 1, 10000, { product: 'Deposit', pocket: 'Rainy day' }),
  ]
}
/** A cash withdrawal of 100.00 € with a 2.00 € fee: 102.00 € leaves Revolut EUR. */
const withdrawal = (position = 0) =>
  csv(position, '2026-11-07 15:00:00', -10000, 'Cash at Linden Square', {
    kind: 'atm',
    type: 'ATM',
    fee: eur(200),
  })

describe('a line with no category (MTKR-291)', () => {
  it('STAGE-08.19 MATCH-14.8 an expense line with no category waits, ticked or not, and no category is made for it', () => {
    const nahkauf = csv(0, '2026-11-07 11:00:00', -1199, 'nahkauf')
    const lidl = csv(1, '2026-11-07 12:00:00', -1234, 'Lidl')
    const review = build({
      lines: [staged(CSV_FILE, nahkauf, { ticked: true }), staged(CSV_FILE, lidl)],
      rules: [textRule('1', 'Lidl', HOUSEHOLD)],
    })
    const line = lineOf(review, ref(nahkauf))
    expect(line).toMatchObject({
      group: 'waits',
      missing: ['category'],
      ticked: true,
      locked: false,
    })
    expect(importable(line)).toBe(false)
    expect(inputOf(line).categories).toEqual([part(null, 1199, 1199)])
    expect(tickedRefs(review)).toEqual([ref(lidl)])
    expect(allAsIsRefs(review)).toEqual([ref(lidl)])
    expect(review.new_tags).toEqual([])
    // Nothing a commit plans writes it either.
    const s = snapshot({ lines: [staged(CSV_FILE, nahkauf, { ticked: true })] })
    expect(planCommit(buildReview(s), [ref(nahkauf)], 'import', s, 'stamp')).toEqual([])
  })

  it('MATCH-07.7 an ATM withdrawal with nothing remembered is complete with no category, its fee a part of its own', () => {
    const atm = withdrawal()
    const line = lineOf(build({ lines: [staged(CSV_FILE, atm)] }), ref(atm))
    expect(line).toMatchObject({ group: 'new', missing: [] })
    expect(inputOf(line).categories).toEqual([part(null, 10000, 10000), part(FEES, 200, 0)])
  })

  it('MATCH-08.5 STAGE-07.1 a move between own accounts with nothing remembered is complete with no category, and nothing is asked', () => {
    const [out, into] = pocketMove(0, '2026-11-07 13:00:00')
    const review = build({ lines: [staged(CSV_FILE, out!), staged(CSV_FILE, into!)] })
    const pair = lineOf(review, ref(out!))
    expect(pair).toMatchObject({ group: 'pair', missing: [] })
    expect(inputOf(pair).categories).toEqual([part(null, 10000, 10000)])
    expect(review.prompts).toEqual([])
    expect(allAsIsRefs(review)).toEqual([ref(out!), ref(into!)])
  })

  it('MATCH-08.5 a rule for the text still gives such a move the category the user gave it', () => {
    const [out, into] = pocketMove(0, '2026-11-07 13:00:00')
    const review = build({
      lines: [staged(CSV_FILE, out!), staged(CSV_FILE, into!)],
      rules: [textRule('1', 'To EUR Rainy day', HOUSEHOLD)],
    })
    expect(inputOf(lineOf(review, ref(out!))).categories).toEqual([part(HOUSEHOLD, 10000, 10000)])
  })
})

describe('a kept edit with no category of its own (MTKR-291)', () => {
  /** The withdrawal's own plan, kept with a note and one part with no category over its totals. */
  function keptWhole(): LineChoice {
    const plan = inputOf(
      lineOf(build({ lines: [staged(CSV_FILE, withdrawal())] }), ref(withdrawal())),
    )
    const edit: KeptEdit = {
      input: {
        ...plan,
        description__user: 'market money',
        categories: [part(null, 10200, 10000)],
      },
      newTags: [],
      fee_slots: ['fee'],
    }
    return { edit, ticked: true }
  }

  it("STAGE-08.17 keeps the plan's fee part waiting beside a main part with no category, shrunk by the fee; answered, the line goes in", () => {
    const atm = withdrawal()
    const choice = keptWhole()
    const open = lineOf(
      build({ lines: [staged(CSV_FILE, atm, choice)], answers: answers(null) }),
      ref(atm),
    )
    expect(open.missing).toEqual(['fee_category'])
    expect(inputOf(open).categories).toEqual([part(null, 10000, 10000)])
    expect(open.proposal).toMatchObject({ waiting: [{ slot: 'fee', from: eur(200), to: eur(0) }] })

    const s = snapshot({ lines: [staged(CSV_FILE, atm, choice)], answers: answers(FEES) })
    const done = lineOf(buildReview(s), ref(atm))
    expect(done.missing).toEqual([])
    expect(inputOf(done).categories).toEqual([part(null, 10000, 10000), part(FEES, 200, 0)])
    expect(inputOf(done).description__user).toBe('market money')
    const [unit] = planCommit(buildReview(s), [ref(atm)], 'import', s, 'stamp')
    expect(unit!.writes).toMatchObject([
      { op: 'create', input: { categories: inputOf(done).categories } },
    ])
  })
})

describe('a far amount typed on a transfer between currencies (MTKR-291)', () => {
  /** −200.50 € to idbank AMD (a rule names it), 0.50 € of it the fee: 200.00 € at 400 AMD → 80,000.00 AMD. */
  const sent = () =>
    csv(0, '2026-11-07 16:00:00', -20000, 'To idbank', {
      kind: 'transfer',
      type: 'Transfer',
      fee: eur(50),
    })
  const toIdbank = rule(
    '9',
    { type: 'text', text: 'To idbank', prefix: false, kind: null, sign: null },
    { other_account_id: IDBANK },
  )
  const farPart = (id: ShortId | null, from: number, to: number): CategoryPart => ({
    category_id: id,
    amount__from: eur(from),
    amount__to: amd(to),
  })

  it('MATCH-07.10 spreads over the moved part only: the fee part keeps 0 on the receiving side', () => {
    const line = sent()
    const plan = inputOf(
      lineOf(build({ lines: [staged(CSV_FILE, line)], rules: [toIdbank] }), ref(line)),
    )
    expect(plan.categories).toEqual([farPart(null, 20000, 8000000), farPart(FEES, 50, 0)])
    // He typed 79,000.00 AMD as what arrived; the parts still say 80,000.00.
    const edit: KeptEdit = {
      input: { ...plan, amount__to: amd(7900000) },
      newTags: [],
      fee_slots: ['fee'],
    }
    const kept = lineOf(
      build({ lines: [staged(CSV_FILE, line, { edit, ticked: true })], rules: [toIdbank] }),
      ref(line),
    )
    expect(kept.missing).toEqual([])
    expect(inputOf(kept).categories).toEqual([farPart(null, 20000, 7900000), farPart(FEES, 50, 0)])
  })

  it('MATCH-07.10 with no rate for the day, the typed far amount all goes to the moved part', () => {
    const line = sent()
    const noRate = () => null
    const waits = lineOf(
      build({ lines: [staged(CSV_FILE, line)], rules: [toIdbank], rateOn: noRate }),
      ref(line),
    )
    expect(waits.missing).toEqual(['rate'])
    // The plan's parts, 0 on the far side, and 79,000.00 AMD typed as what arrived.
    const planned = inputOf(
      lineOf(build({ lines: [staged(CSV_FILE, line)], rules: [toIdbank] }), ref(line)),
    )
    const edit: KeptEdit = {
      input: {
        ...planned,
        amount__to: amd(7900000),
        categories: [farPart(null, 20000, 0), farPart(FEES, 50, 0)],
      },
      newTags: [],
      fee_slots: ['fee'],
    }
    const kept = lineOf(
      build({
        lines: [staged(CSV_FILE, line, { edit, ticked: true })],
        rules: [toIdbank],
        rateOn: noRate,
      }),
      ref(line),
    )
    expect(kept.missing).toEqual([])
    expect(inputOf(kept).categories).toEqual([farPart(null, 20000, 7900000), farPart(FEES, 50, 0)])
  })
})
