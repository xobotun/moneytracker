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
  expense,
  FEES,
  HOUSEHOLD,
  IDBANK,
  JOINT,
  JOINT_FILE,
  csvFile,
  linked,
  RAINY,
  recorded,
  REVOLUT,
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
    // Import takes it only once it has a category: there is no default for it.
    expect(line.why).toContain('No category yet.')
    expect(line.default_text).toBeNull()
    expect(inputOf(line).categories).toEqual([part(null, 1199, 1199)])
    expect(tickedRefs(review)).toEqual([ref(lidl)])
    expect(allAsIsRefs(review)).toEqual([ref(lidl)])
    expect(review.new_tags).toEqual([])
    // Nothing a commit plans writes it either.
    const s = snapshot({ lines: [staged(CSV_FILE, nahkauf, { ticked: true })] })
    expect(planCommit(buildReview(s), [ref(nahkauf)], 'import', s, 'stamp')).toEqual([])
  })

  it('STAGE-08.19 a line whose default is a transaction of its own says it has no category yet, and offers no default', () => {
    // A row of the user's the same day, hours apart: the default is a transaction of its own.
    const line = csv(0, '2026-11-07 09:12:30', -1240, 'Corner Shop')
    const review = build({
      lines: [staged(CSV_FILE, line)],
      transactions: [expense(-1240, '2026-11-07 19:40:00')],
    })
    const l = lineOf(review, ref(line))
    expect(l).toMatchObject({
      group: 'waits',
      preselected: { kind: 'separate' },
      missing: ['category'],
    })
    expect(l.why).toContain('No category yet.')
    expect(l.default_text).toBeNull()
    expect(allAsIsRefs(review)).toEqual([])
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

  it("MATCH-08.5 a rule on one leg of a move gives the move its category, over earlier moves of the other leg's text that voted for none", () => {
    const AT = '2026-11-07 15:00:20'
    const out = csv(0, AT, -5000, 'To Pavel Joint', { kind: 'transfer', type: 'Transfer' })
    const into = csv(0, AT, 5000, 'From Pavel', { kind: 'transfer', type: 'Transfer' })
    const jointFile = csvFile({
      id: JOINT_FILE,
      name: 'joint.csv',
      content_hash: 'hash-joint',
      answers: { 'revolut-csv|Current|EUR|': { account_id: JOINT } },
    })
    // An earlier "To Pavel Joint" move, imported with no category: a vote for none.
    const before = csv(0, '2026-10-07 15:00:20', -5000, 'To Pavel Joint', {
      kind: 'transfer',
      type: 'Transfer',
    })
    const [line] = recorded([{ line: before, account: REVOLUT }])
    const t = expense(-5000, '2026-10-07 15:00:20', {
      id: line!.transaction_id!,
      account_id__to: JOINT,
      categories: [part(null, 5000, 5000)],
    })
    const s = {
      files: [csvFile(), jointFile],
      lines: [staged(CSV_FILE, out), staged(JOINT_FILE, into)],
      examples: [{ line: line!, transaction: t }],
    }
    const voted = lineOf(build(s), ref(out))
    expect(voted.refs).toHaveLength(2)
    expect(inputOf(voted).categories).toEqual([part(null, 5000, 5000)])
    const ruled = lineOf(build({ ...s, rules: [textRule('1', 'From Pavel', HOUSEHOLD)] }), ref(out))
    expect(inputOf(ruled).categories).toEqual([part(HOUSEHOLD, 5000, 5000)])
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
  /** The withdrawal's own plan, kept with a note and `categories`, the fee slots its dialog showed. */
  function kept(
    categories: CategoryPart[],
    o: { waiting?: KeptEdit['waiting']; fee_slots: KeptEdit['fee_slots'] },
  ): LineChoice {
    const plan = inputOf(
      lineOf(build({ lines: [staged(CSV_FILE, withdrawal())] }), ref(withdrawal())),
    )
    const edit: KeptEdit = {
      input: { ...plan, description__user: 'market money', categories },
      newTags: [],
      ...(o.waiting ? { waiting: o.waiting } : {}),
      ...(o.fee_slots ? { fee_slots: o.fee_slots } : {}),
    }
    return { edit, ticked: true }
  }
  /** As the dialog keeps a note alone while the fee question is open: the "No category" part and the fee part waiting. */
  const noteAlone = () =>
    kept([part(null, 10000, 10000)], {
      waiting: [{ slot: 'fee', from: eur(200), to: eur(0) }],
      fee_slots: ['fee'],
    })
  /** As planCommit and the review see the line under `fee`. */
  const seen = (choice: LineChoice, fee: ShortId | null) => {
    const s = snapshot({ lines: [staged(CSV_FILE, withdrawal(), choice)], answers: answers(fee) })
    return { s, line: lineOf(buildReview(s), ref(withdrawal())) }
  }

  it('STAGE-08.17 a note kept alone keeps the fee part waiting beside the main part with no category; answered, the line goes in', () => {
    const open = seen(noteAlone(), null).line
    expect(open.missing).toEqual(['fee_category'])
    expect(inputOf(open).categories).toEqual([part(null, 10000, 10000)])
    expect(open.proposal).toMatchObject({ waiting: [{ slot: 'fee', from: eur(200), to: eur(0) }] })

    const { s, line: done } = seen(noteAlone(), FEES)
    expect(done.missing).toEqual([])
    expect(inputOf(done).categories).toEqual([part(null, 10000, 10000), part(FEES, 200, 0)])
    expect(inputOf(done).description__user).toBe('market money')
    const [unit] = planCommit(buildReview(s), [ref(withdrawal())], 'import', s, 'stamp')
    expect(unit!.writes).toMatchObject([
      { op: 'create', input: { categories: inputOf(done).categories } },
    ])
  })

  it("STAGE-08.17 an edit whose dialog showed no fee part keeps the plan's fee part waiting beside one part with no category, shrunk by the fee", () => {
    const old = kept([part(null, 10200, 10000)], { fee_slots: [] })
    const open = seen(old, null).line
    expect(open.missing).toEqual(['fee_category'])
    expect(inputOf(open).categories).toEqual([part(null, 10000, 10000)])
    expect(inputOf(seen(old, FEES).line).categories).toEqual([
      part(null, 10000, 10000),
      part(FEES, 200, 0),
    ])
  })

  it('STAGE-08.17 a transfer kept with the fee part its dialog showed taken into the moved part goes in as kept, the question open or answered', () => {
    const taken = kept([part(null, 10200, 10000)], { fee_slots: ['fee'] })
    for (const fee of [null, FEES]) {
      const line = seen(taken, fee).line
      expect(line.missing).toEqual([])
      expect(inputOf(line).categories).toEqual([part(null, 10200, 10000)])
    }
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
  it('MATCH-07.10 with no rate for the day and the moved part in a category, the fee part still keeps 0 on the receiving side', () => {
    const line = sent()
    const noRate = () => null
    const planned = inputOf(
      lineOf(build({ lines: [staged(CSV_FILE, line)], rules: [toIdbank] }), ref(line)),
    )
    const edit: KeptEdit = {
      input: {
        ...planned,
        amount__to: amd(7900000),
        categories: [farPart(HOUSEHOLD, 20000, 0), farPart(FEES, 50, 0)],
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
    expect(inputOf(kept).categories).toEqual([
      farPart(HOUSEHOLD, 20000, 7900000),
      farPart(FEES, 50, 0),
    ])
  })
})

describe('a line on a transfer of the user’s whose moved part has no category (MTKR-291)', () => {
  const AT = '2026-11-07 15:00:00'
  /** A cash withdrawal of 100.00 € with `fee` cents of fee, its state `state`. */
  const cash = (fee: number, state: ParsedLine['state'] = 'completed') =>
    csv(0, AT, -10000, 'Cash at Linden Square', { kind: 'atm', type: 'ATM', state, fee: eur(fee) })
  /** The withdrawal recorded with `fee` cents of fee: its row, no category moved and the fee part. */
  function recordedWithdrawal(fee: number, state: ParsedLine['state'] = 'completed') {
    const parts = [part(null, 10000, 10000), ...(fee === 0 ? [] : [part(FEES, fee, 0)])]
    const written = {
      amount__from: eur(10000 + fee),
      amount__to: eur(10000),
      ...(fee === 0 ? {} : { fee_part: part(FEES, fee, 0) }),
    }
    const [row] = recorded([{ line: cash(fee, state), account: REVOLUT, over: { written } }])
    const t = expense(-(10000 + fee), AT, {
      id: row!.transaction_id!,
      account_id__to: CASH,
      amount__to: eur(10000),
      transaction_at_source: 'bank',
      categories: parts,
    })
    return { row: row!, t }
  }
  const patchOf = (l: ReviewLine) =>
    l.proposal && 'patch' in l.proposal ? l.proposal.patch : undefined

  for (const fee of [FEES, null] as const) {
    it(`MATCH-07.10 a completed withdrawal whose fee changed keeps the moved part with no category and the fee part’s shape (fee question ${fee === null ? 'open' : 'answered'})`, () => {
      const { row, t } = recordedWithdrawal(200, 'pending')
      const done = cash(300)
      const l = lineOf(
        build({
          lines: [staged(CSV_FILE, done)],
          recorded: [row],
          linked: linked(t),
          answers: answers(fee),
        }),
        ref(done),
      )
      expect(l).toMatchObject({ group: 'completes', missing: [] })
      expect(patchOf(l)).toMatchObject({ amount__from: eur(10300) })
      expect(patchOf(l)?.categories).toEqual([part(null, 10000, 10000), part(FEES, 300, 0)])
    })
  }

  it('MATCH-06.7 MATCH-07.10 a withdrawal whose fee falls to 0 loses the fee part the line wrote; the moved part keeps no category', () => {
    const { row, t } = recordedWithdrawal(200)
    const changed = cash(0)
    const l = lineOf(
      build({ lines: [staged(CSV_FILE, changed)], recorded: [row], linked: linked(t) }),
      ref(changed),
    )
    expect(patchOf(l)).toMatchObject({ amount__from: eur(10000) })
    expect(patchOf(l)?.categories).toEqual([part(null, 10000, 10000)])
  })

  it('MATCH-07.10 STAGE-08.17 a fee that appears on a withdrawal waits for the fee question, then takes a part of its own beside the moved part', () => {
    const { row, t } = recordedWithdrawal(0)
    const changed = cash(200)
    const of = (fee: ShortId | null) =>
      lineOf(
        build({
          lines: [staged(CSV_FILE, changed)],
          recorded: [row],
          linked: linked(t),
          answers: answers(fee),
        }),
        ref(changed),
      )
    expect(of(null)).toMatchObject({ missing: ['fee_category'], locked: true })
    const answered = of(FEES)
    expect(answered.missing).toEqual([])
    expect(patchOf(answered)).toMatchObject({ amount__from: eur(10200) })
    expect(patchOf(answered)?.categories).toEqual([part(null, 10000, 10000), part(FEES, 200, 0)])
  })

  it('MATCH-08.5 a pocket move adds to the transfer the user typed with no category, which keeps none', () => {
    const typed = expense(-10000, '2026-11-07 12:59:00', {
      account_id__to: RAINY,
      categories: [part(null, 10000, 10000)],
    })
    const [out, into] = pocketMove(0, '2026-11-07 13:00:00')
    const l = lineOf(
      build({ lines: [staged(CSV_FILE, out!), staged(CSV_FILE, into!)], transactions: [typed] }),
      ref(out!),
    )
    expect(l.proposal).toMatchObject({ action: 'add', transaction_id: typed.id })
    expect(l.missing).toEqual([])
    expect(l.preview?.categories).toEqual([part(null, 10000, 10000)])
  })
})

describe('moves whose earlier lines voted for no category, and a choice in this review (MTKR-291)', () => {
  /** Five earlier "To EUR Trip fund" moves to Rainy day, each imported with no category. */
  const earlier = () =>
    [1, 2, 3, 4, 5].map((d) => {
      const at = `2026-10-0${d} 09:00:00`
      const before = csv(d, at, -2000, 'To EUR Trip fund', { kind: 'transfer', type: 'Transfer' })
      const [line] = recorded([{ line: before, account: REVOLUT }])
      const t = expense(-2000, at, {
        id: line!.transaction_id!,
        account_id__to: RAINY,
        categories: [part(null, 2000, 2000)],
      })
      return { line: line!, transaction: t }
    })
  /** Four more of them in the review, one a day. */
  const moves = [11, 12, 13, 14].map((d, i) =>
    csv(i, `2026-11-${d} 09:00:00`, -2000, 'To EUR Trip fund', {
      kind: 'transfer',
      type: 'Transfer',
    }),
  )
  const categoriesOf = (r: { lines: ReviewLine[] }) =>
    moves.map((m) => inputOf(lineOf(r, ref(m))).categories.map((c) => c.category_id))

  it('MATCH-08.5 MATCH-14.12 with nothing picked in this review, the vote for none stands: each goes in with no category', () => {
    const review = build({ lines: moves.map((m) => staged(CSV_FILE, m)), examples: earlier() })
    expect(categoriesOf(review)).toEqual([[null], [null], [null], [null]])
    expect(lineOf(review, ref(moves[1]!)).guess?.category).toMatchObject({
      value: null,
      source: { kind: 'examples' },
    })
    expect(review.lines.every((l) => l.missing.length === 0)).toBe(true)
  })

  it('MATCH-08.5 MATCH-14.12 a category picked for one of them is followed by the others, over the vote for none', () => {
    const plan = inputOf(
      lineOf(build({ lines: [staged(CSV_FILE, moves[0]!)], examples: earlier() }), ref(moves[0]!)),
    )
    const edit: KeptEdit = {
      input: { ...plan, categories: [part(HOUSEHOLD, 2000, 2000)] },
      newTags: [],
      fee_slots: [],
    }
    const review = build({
      lines: moves.map((m, i) => staged(CSV_FILE, m, i === 0 ? { edit, ticked: true } : null)),
      examples: earlier(),
    })
    expect(categoriesOf(review)).toEqual([[HOUSEHOLD], [HOUSEHOLD], [HOUSEHOLD], [HOUSEHOLD]])
    expect(lineOf(review, ref(moves[2]!)).guess?.category?.source.kind).toBe('staged_choice')
  })
})
