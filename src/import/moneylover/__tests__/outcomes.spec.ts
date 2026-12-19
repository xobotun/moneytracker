import { describe, expect, it } from 'vitest'
import { momentFromWallSeconds } from '@/db/LocalMoment'
import { moneyAmount, sumMoney, type MoneyAmount } from '@/db/MoneyAmount'
import type { SqlExecutor } from '@/db/Database'
import { assertTransactionRules } from '@/db/repositories/transactionRules'
import { asShortId, type ShortId } from '@/db/shortId'
import type { CategoryPart, ImportLine, Transaction } from '@/db/types'
import type {
  TransactionCreateInput,
  TransactionUpdateInput,
} from '@/db/repositories/TransactionsRepository'
import { sameNumber } from '@/db/repositories/transactionRules'
import {
  CASH,
  expense,
  FEES,
  FOOD,
  GROCERIES,
  HOUSEHOLD,
  JOINT,
  REVOLUT,
  wall,
} from '@/import/__tests__/reviewFixtures'
import { rawOf } from '../../keys'
import { loneLegPatch, patched } from '../../reviewPatch'
import type { MoneyLoverChoice, ParsedLine, WrittenFields } from '../../types'
import {
  augmentWrite,
  coverWrite,
  createWritten,
  otherSideWrite,
  updateWrite,
  type WriteContext,
  type WriteLine,
} from '../outcomes'
import { partsHold } from '../splits'
import { eur, mlLine, mlRecorded } from './mlFixtures'

// What each outcome of a MoneyLover line writes (design §3.3, §3.5, §6, §7, §8): one test per row
// of the build plan's Task 15 decision table, titled by its story, then the routed cases (the leg
// and its currency checked before a split, a split worked out again only when MoneyLover changed a
// member, the bank's fee part kept by "Use MoneyLover's category"). Every value is made up.

const GARDEN = asShortId('catGarden001')
const TOOLS = asShortId('catTools0001')
const DRINKS = asShortId('catDrinks001')
const BERLIN = 'Europe/Berlin'
const same = (id: ShortId) => id

const ctx = (over: Partial<WriteContext> = {}): WriteContext => ({
  resolve: same,
  feeCategory: FEES,
  feePart: null,
  ...over,
})

const part = (
  category_id: ShortId | null,
  from: MoneyAmount,
  to: MoneyAmount = from,
): CategoryPart => ({ category_id, amount__from: from, amount__to: to })

/** Pavel's expense of `cents` (positive) from Revolut at noon of 10 Nov 2026, Berlin; Groceries unless `over` says. */
const row = (cents: number, over: Partial<Transaction> = {}): Transaction =>
  expense(-cents, '2026-11-10 12:00:00', over)

let position = 0
/** A MoneyLover row of 10 Nov 2026, `cents` signed as the account saw it, in MoneyLover's `category`. */
function line(cents: number, text: string, category = 'Meals', over: Partial<ParsedLine> = {}) {
  position += 1
  const ml = { category, transfer: null, transfer_category: false, adjustment: false }
  return mlLine({ position, amount: eur(cents), text, ml, ...over })
}

const wl = (
  l: ParsedLine,
  category: ShortId | null | undefined,
  recorded: ImportLine | null = null,
): WriteLine => ({ ref: `ml:${l.position}`, line: l, category, recorded })

/** `l` as Import records it on `t`'s `leg`: its raw as `rawOf` keeps it (the reader's column names), `written` its record. */
const recordedOn = (l: ParsedLine, t: Transaction, written: WrittenFields, leg = REVOLUT) =>
  mlRecorded({
    date: l.date!,
    account: leg,
    transaction_id: t.id,
    raw: rawOf(l),
    written: JSON.parse(JSON.stringify(written)) as Record<string, unknown>,
  })

/** An augment that writes (not one that waits). */
function writes(r: ReturnType<typeof augmentWrite>) {
  if ('waits' in r) throw new Error(`expected a write, got ${r.waits}`)
  return r
}

/** A cover that writes (not one that waits). */
function covered(r: ReturnType<typeof coverWrite>) {
  if ('waits' in r) throw new Error(`expected a write, got ${r.waits}`)
  return r
}

/** Parts each side of which adds up exactly to the row's total (`assertParts`' rule). */
function addsUp(
  parts: readonly CategoryPart[] | undefined,
  t: Transaction,
): readonly CategoryPart[] {
  if (parts === undefined) throw new Error('expected parts')
  for (const key of ['amount__from', 'amount__to'] as const) {
    const sum = sumMoney(
      parts.map((p) => p[key]),
      t[key].currency,
    )
    expect(sameNumber(sum, t[key]), `${key} adds up to ${t[key].value}`).toBe(true)
  }
  return parts
}

/** Parts as `[category, from cents, to cents]`. */
const cents = (parts: readonly CategoryPart[]) =>
  parts.map((p) => [
    p.category_id,
    Math.round(p.amount__from.value * 10 ** (2 - p.amount__from.scale)),
    Math.round(p.amount__to.value * 10 ** (2 - p.amount__to.scale)),
  ])

/** A row as a create's input. */
function inputOf(t: Transaction): TransactionCreateInput {
  const { id: _id, created_at_utc: _c, updated_at_utc: _u, deleted_at_utc: _d, ...input } = t
  return input
}

const ALLOWED = ['categories', 'description__user']
const patchKeys = (patch: TransactionUpdateInput) =>
  Object.keys(patch).filter((k) => !ALLOWED.includes(k))

describe('augmentWrite: one line on one row (W1–W5)', () => {
  it('MLOVER-06.1 W1: a note on a row with none is written, and recorded', () => {
    const t = row(1250)
    const l = line(-1250, 'Bakery')
    expect(augmentWrite(t, REVOLUT, [wl(l, FOOD)], {}, ctx())).toEqual({
      patch: { description__user: 'Bakery' },
      written: { [`ml:${l.position}`]: { leg: REVOLUT, description__user: 'Bakery' } },
    })
  })

  it('MLOVER-06.1 W2: the same note writes nothing; the line records only its leg', () => {
    const t = row(1250, { description__user: 'Bakery' })
    const l = line(-1250, 'Bakery')
    expect(augmentWrite(t, REVOLUT, [wl(l, FOOD)], {}, ctx())).toEqual({
      patch: {},
      written: { [`ml:${l.position}`]: { leg: REVOLUT } },
    })
  })

  it('MLOVER-06.1 W3 with no choice: his note stays; the line records only its leg', () => {
    const t = row(1250, { description__user: 'Groceries for the week' })
    const l = line(-1250, 'Bakery')
    expect(augmentWrite(t, REVOLUT, [wl(l, FOOD)], {}, ctx())).toEqual({
      patch: {},
      written: { [`ml:${l.position}`]: { leg: REVOLUT } },
    })
  })

  it('MLOVER-06.1 "Keep both" writes his note, "; ", then MoneyLover\'s, and records his part as kept', () => {
    const t = row(1250, { description__user: 'Groceries for the week' })
    const l = line(-1250, 'Bakery')
    const text = 'Groceries for the week; Bakery'
    expect(augmentWrite(t, REVOLUT, [wl(l, FOOD)], { note: 'both' }, ctx())).toEqual({
      patch: { description__user: text },
      written: {
        [`ml:${l.position}`]: {
          leg: REVOLUT,
          description__user: text,
          description_kept: 'Groceries for the week',
        },
      },
    })
  })

  it('MLOVER-06.6 "Use MoneyLover\'s category" writes the mapped category over the row\'s totals', () => {
    const t = row(3000, { description__user: 'Lunch' })
    const l = line(-3000, 'Lunch')
    const r = writes(augmentWrite(t, REVOLUT, [wl(l, FOOD)], { category: true }, ctx()))
    expect(r.patch).toEqual({ categories: [part(FOOD, t.amount__from, t.amount__to)] })
    addsUp(r.patch.categories, t)
    expect(r.written).toEqual({
      [`ml:${l.position}`]: { leg: REVOLUT, categories: r.patch.categories },
    })
    // Offered only (W5): without the choice the row keeps its category and the line does not wait.
    expect(augmentWrite(t, REVOLUT, [wl(l, FOOD)], {}, ctx())).toEqual({
      patch: {},
      written: { [`ml:${l.position}`]: { leg: REVOLUT } },
    })
  })
})

describe('augmentWrite: a split (S1–S6)', () => {
  it('MLOVER-05.1 a confirmed split of 2 refs writes the parts and the joined note; each line records both whole', () => {
    const t = row(3000)
    const a = line(-1800, 'Shop 30.00', 'Household')
    const b = line(-1200, 'Garden things', 'Garden')
    const r = writes(augmentWrite(t, REVOLUT, [wl(b, GARDEN), wl(a, HOUSEHOLD)], {}, ctx()))
    const note = 'Shop; Garden things' // file order; the bank total taken out (S7)
    expect(r.patch.description__user).toBe(note)
    expect(cents(addsUp(r.patch.categories, t))).toEqual([
      [HOUSEHOLD, 1800, 1800],
      [GARDEN, 1200, 1200],
    ])
    const whole = { leg: REVOLUT, description__user: note, categories: r.patch.categories }
    expect(r.written).toEqual({ [`ml:${a.position}`]: whole, [`ml:${b.position}`]: whole })
  })

  it('MLOVER-05.1 S6: a split with an unmapped member waits on the category question', () => {
    const t = row(3000)
    const a = line(-1800, 'Shop', 'Household')
    const b = line(-1200, 'Garden', 'Garden')
    expect(augmentWrite(t, REVOLUT, [wl(a, HOUSEHOLD), wl(b, undefined)], {}, ctx())).toEqual({
      waits: 'waits_category',
    })
  })

  it('MLOVER-05.5 S1a: a group all of one category is no split; its category is offered, written only when taken', () => {
    const t = row(3000)
    const a = line(-1800, 'Bread')
    const b = line(-1200, 'Cheese')
    const lines = [wl(a, FOOD), wl(b, FOOD)]
    const offered = writes(augmentWrite(t, REVOLUT, lines, {}, ctx()))
    expect(offered.patch).toEqual({ description__user: 'Bread; Cheese' })
    expect(offered.written[`ml:${a.position}`]).toEqual({
      leg: REVOLUT,
      description__user: 'Bread; Cheese',
    })
    const taken = writes(augmentWrite(t, REVOLUT, lines, { category: true }, ctx()))
    expect(cents(addsUp(taken.patch.categories, t))).toEqual([[FOOD, 3000, 3000]])
    expect(taken.written[`ml:${b.position}`]!.categories).toEqual(taken.patch.categories)
  })

  it('MLOVER-05.3 S5: a split onto a row he split himself waits; "Keep mine" writes the note and keeps his parts', () => {
    const t = row(3000, {
      categories: [part(GROCERIES, eur(2000)), part(HOUSEHOLD, eur(1000))],
    })
    const a = line(-1800, 'Shop', 'Household')
    const b = line(-1200, 'Garden', 'Garden')
    const lines = [wl(a, HOUSEHOLD), wl(b, GARDEN)]
    expect(augmentWrite(t, REVOLUT, lines, {}, ctx())).toEqual({ waits: 'waits_his_split' })
    const mine = writes(augmentWrite(t, REVOLUT, lines, { split: 'mine' }, ctx()))
    expect(mine.patch).toEqual({ description__user: 'Shop; Garden' })
    expect(mine.written[`ml:${a.position}`]).toEqual({
      leg: REVOLUT,
      description__user: 'Shop; Garden',
    })
    const theirs = writes(augmentWrite(t, REVOLUT, lines, { split: 'moneylover' }, ctx()))
    expect(cents(addsUp(theirs.patch.categories, t))).toEqual([
      [HOUSEHOLD, 1800, 1800],
      [GARDEN, 1200, 1200],
    ])
  })
})

describe('coverWrite: one line over several rows (S7)', () => {
  it("MLOVER-05.4 a cover of 2 rows writes the note on each; the head's record covers the other row", () => {
    const head = row(1800)
    const other = row(1200, { account_id__from: CASH })
    const l = line(-3000, 'Market')
    const r = coverWrite(
      [
        { row: other, leg: CASH },
        { row: head, leg: REVOLUT },
      ],
      wl(l, FOOD),
      {},
      ctx(),
    )
    expect(r).toEqual({
      rows: [
        { transaction_id: head.id, leg: REVOLUT, patch: { description__user: 'Market' } },
        { transaction_id: other.id, leg: CASH, patch: { description__user: 'Market' } },
      ],
      written: {
        leg: REVOLUT,
        description__user: 'Market',
        covers: [{ transaction_id: other.id, leg: CASH, written: { description__user: 'Market' } }],
      },
    })
  })

  it("MLOVER-06.4 a cover's new note goes on each covered row that still holds the old one; an edited row keeps his", () => {
    const head = row(1800, { description__user: 'Market' })
    const other = row(1200, { description__user: 'Market stall' }) // Pavel's edit since
    const was = line(-3000, 'Market')
    const recorded = recordedOn(was, head, {
      leg: REVOLUT,
      description__user: 'Market',
      covers: [
        { transaction_id: other.id, leg: REVOLUT, written: { description__user: 'Market' } },
      ],
    })
    const now = line(-3000, 'Farmers market', 'Meals', { position: was.position })
    const r = covered(
      coverWrite(
        [
          { row: head, leg: REVOLUT },
          { row: other, leg: REVOLUT },
        ],
        wl(now, FOOD, recorded),
        {},
        ctx(),
      ),
    )
    expect(r.rows.map((x) => x.patch)).toEqual([{ description__user: 'Farmers market' }, {}])
    expect(r.written).toEqual({
      leg: REVOLUT,
      description__user: 'Farmers market',
      covers: [
        { transaction_id: other.id, leg: REVOLUT, written: { description__user: 'Market' } },
      ],
    })
  })
})

describe('createWritten and otherSideWrite (§7)', () => {
  const at = momentFromWallSeconds('2026-11-10', '12:00:00', BERLIN)
  const base = {
    transaction_at: at,
    transaction_at_source: 'date' as const,
    date_override: null,
    tags: [],
    location_lat: null,
    location_lon: null,
    location_id: null,
  }

  it('MLOVER-07.3 a create: the line records its leg, the amounts, the moment, its note and the parts', () => {
    const input: TransactionCreateInput = {
      ...base,
      account_id__from: CASH,
      account_id__to: null,
      amount__from: eur(1250),
      amount__to: eur(1250),
      categories: [part(FOOD, eur(1250))],
      description__user: 'Lunch',
      description__auto: { source: 'MoneyLover', category: 'Meals' },
    }
    expect(createWritten(input, [{ ref: 'ml:a', leg: CASH }])).toEqual({
      'ml:a': {
        leg: CASH,
        amount__from: eur(1250),
        amount__to: eur(1250),
        transaction_at: { local: at.local, zone: BERLIN },
        description__user: 'Lunch',
        categories: [part(FOOD, eur(1250))],
      },
    })
  })

  it("MLOVER-07.4 a create of T1's 2 refs is one transfer; each line records its own leg and its own side", () => {
    const input: TransactionCreateInput = {
      ...base,
      account_id__from: CASH,
      account_id__to: JOINT,
      amount__from: eur(5000),
      amount__to: eur(5000),
      categories: [part(null, eur(5000))],
    }
    const shared = {
      transaction_at: { local: at.local, zone: BERLIN },
      categories: input.categories,
    }
    expect(
      createWritten(input, [
        { ref: 'ml:send', leg: CASH },
        { ref: 'ml:receive', leg: JOINT },
      ]),
    ).toEqual({
      'ml:send': { leg: CASH, amount__from: eur(5000), ...shared },
      'ml:receive': { leg: JOINT, amount__to: eur(5000), ...shared },
    })
    expect(() => createWritten(input, [{ ref: 'ml:x', leg: REVOLUT }])).toThrow(/no leg/)
  })

  it("MLOVER-07.4 other_side (T5): the lone leg takes the line's account as its other side; the line records that leg", () => {
    const t = row(10000) // the bank's withdrawal, a lone leg out of Revolut
    const cash = line(10000, 'Received from Revolut', 'Money in', { product: 'Cash' })
    const r = otherSideWrite(t, cash, CASH)
    expect(r).toEqual({ patch: loneLegPatch(cash, CASH, t), written: { leg: CASH } })
    expect(r.patch).toEqual({
      account_id__to: CASH,
      amount__to: eur(10000),
      categories: [part(GROCERIES, eur(10000))],
    })
    expect(() => otherSideWrite({ ...t, account_id__to: JOINT }, cash, CASH)).toThrow(/both sides/)
  })
})

describe('updateWrite: R2, R5 and the group rewrite (B2)', () => {
  /** A row a 2-line split wrote: its parts and its joined note, and both lines recorded with them. */
  function splitRow() {
    const parts = [part(HOUSEHOLD, eur(1800)), part(GARDEN, eur(1200))]
    const t = row(3000, { categories: parts, description__user: 'Shop; Garden things' })
    const a = line(-1800, 'Shop 30.00', 'Household')
    const b = line(-1200, 'Garden things', 'Garden')
    const written: WrittenFields = {
      leg: REVOLUT,
      description__user: 'Shop; Garden things',
      categories: parts,
    }
    return {
      t,
      a,
      b,
      parts,
      written,
      recA: recordedOn(a, t, written),
      recB: recordedOn(b, t, written),
    }
  }

  it("MLOVER-06.4 an update (R2) of a split's line writes the new note; each other line of the group records it with the parts", () => {
    const { t, a, recA, recB, parts } = splitRow()
    const a2 = line(-1800, 'Shop and bakery', 'Household', { position: a.position })
    const r = updateWrite(t, [wl(a2, HOUSEHOLD, recA)], [recA, recB], ctx())
    const note = 'Shop and bakery; Garden things' // the other line's note as last seen (raw.Note)
    expect(r.patch).toEqual({ description__user: note })
    const whole = { leg: REVOLUT, description__user: note, categories: parts }
    expect(r.written).toEqual({ [`ml:${a2.position}`]: whole })
    expect(r.group).toEqual([{ line_id: recB.id, written: whole }])
  })

  it('MLOVER-06.3 R5: a category changed in MoneyLover rewrites the split while the row holds it, every line with it', () => {
    const { t, a, b, recA, recB } = splitRow()
    const b2 = line(-1200, 'Garden things', 'Tools', { position: b.position })
    const r = updateWrite(t, [wl(a, HOUSEHOLD, recA), wl(b2, TOOLS, recB)], [recA, recB], ctx())
    expect(cents(addsUp(r.patch.categories, t))).toEqual([
      [HOUSEHOLD, 1800, 1800],
      [TOOLS, 1200, 1200],
    ])
    expect(r.patch.description__user).toBeUndefined()
    const whole = {
      leg: REVOLUT,
      description__user: 'Shop; Garden things',
      categories: r.patch.categories,
    }
    expect(r.written).toEqual({ [`ml:${a.position}`]: whole, [`ml:${b2.position}`]: whole })
    expect(r.group).toEqual([])
  })

  it('MLOVER-06.3 a split whose member is known only as a recorded line keeps its parts and carries the record', () => {
    const { t, b, recA, recB, parts } = splitRow()
    const b2 = line(-1200, 'Garden things', 'Tools', { position: b.position })
    const r = updateWrite(t, [wl(b2, TOOLS, recB)], [recA, recB], ctx())
    expect(r.patch).toEqual({})
    expect(r.written[`ml:${b2.position}`]!.categories).toEqual(parts)
    expect(r.group.map((g) => g.written.categories)).toEqual([parts])
  })

  it("MLOVER-05.6 an update through a group's second line keeps the joined note in file order, taken from `group`", () => {
    const { t, b, recA, recB, parts } = splitRow()
    const b2 = line(-1200, 'Garden tools', 'Garden', { position: b.position })
    const r = updateWrite(t, [wl(b2, GARDEN, recB)], [recA, recB], ctx())
    const note = 'Shop; Garden tools'
    expect(r.patch).toEqual({ description__user: note })
    expect(r.group).toEqual([
      { line_id: recA.id, written: { leg: REVOLUT, description__user: note, categories: parts } },
    ])
  })
})

describe('the routed checks before a split (T7 review)', () => {
  /** A split whose parts Pavel edited since (2.00 moved from Household to Garden), its lines recorded. */
  function editedSplit(over: Partial<Transaction> = {}) {
    const written: WrittenFields = {
      leg: REVOLUT,
      description__user: 'Shop; Garden things',
      categories: [part(HOUSEHOLD, eur(1800)), part(GARDEN, eur(1200))],
    }
    const t = row(3000, {
      categories: [part(HOUSEHOLD, eur(1600)), part(GARDEN, eur(1400))],
      description__user: 'Shop; Garden things',
      ...over,
    })
    const a = line(-1800, 'Shop', 'Household')
    const b = line(-1200, 'Garden things', 'Garden')
    return { t, a, b, written, recA: recordedOn(a, t, written), recB: recordedOn(b, t, written) }
  }

  it("MLOVER-06.3 a note changed on a split whose parts he edited does not wait: no member's category or amount changed", () => {
    const { t, a, b, written, recA, recB } = editedSplit()
    const a2 = line(-1800, 'Shop and bakery', 'Household', { position: a.position })
    const lines = [wl(a2, HOUSEHOLD, recA), wl(b, GARDEN, recB)]
    const note = 'Shop and bakery; Garden things'
    const r = writes(augmentWrite(t, REVOLUT, lines, {}, ctx()))
    expect(r.patch).toEqual({ description__user: note })
    expect(r.written[`ml:${a2.position}`]).toEqual({
      leg: REVOLUT,
      description__user: note,
      categories: written.categories,
    })
    const u = updateWrite(t, lines, [recA, recB], ctx())
    expect(u.patch).toEqual({ description__user: note })
  })

  it('MLOVER-03.3 a split seen before, unchanged but reordered in the export, writes nothing; his parts stand', () => {
    const { t, a, b, written, recA, recB } = editedSplit()
    const a2 = line(-1800, 'Shop', 'Household', { position: b.position })
    const b2 = line(-1200, 'Garden things', 'Garden', { position: a.position })
    const r = writes(
      augmentWrite(t, REVOLUT, [wl(a2, HOUSEHOLD, recA), wl(b2, GARDEN, recB)], {}, ctx()),
    )
    expect(r.patch).toEqual({})
    expect(Object.values(r.written)).toEqual([written, written])
  })

  it('MLOVER-06.3 a changed category on a split he edited waits, "Keep mine" by default (R6)', () => {
    const { t, a, b, recA, recB } = editedSplit()
    const b2 = line(-1200, 'Garden things', 'Tools', { position: b.position })
    const lines = [wl(a, HOUSEHOLD, recA), wl(b2, TOOLS, recB)]
    expect(augmentWrite(t, REVOLUT, lines, {}, ctx())).toEqual({ waits: 'waits_his_split' })
    // An update takes no choice: his parts stay and the record is carried.
    expect(updateWrite(t, lines, [recA, recB], ctx()).patch).toEqual({})
  })

  it('MLOVER-06.3 a row Pavel moved to another account, or to another currency, takes no parts and never throws', () => {
    for (const over of [
      { account_id__from: CASH },
      { amount__from: { ...eur(3000), currency: 'USD' } },
    ] as Partial<Transaction>[]) {
      const { t, a, b, written, recA, recB } = editedSplit({
        categories: [part(HOUSEHOLD, eur(1800)), part(GARDEN, eur(1200))],
        ...over,
      })
      const b2 = line(-1200, 'Garden things', 'Tools', { position: b.position })
      const lines = [wl(a, HOUSEHOLD, recA), wl(b2, TOOLS, recB)]
      const u = updateWrite(t, lines, [recA, recB], ctx())
      expect(u.patch).toEqual({})
      expect(u.written[`ml:${b2.position}`]!.categories).toEqual(written.categories)
      const r = writes(augmentWrite(t, REVOLUT, lines, {}, ctx()))
      expect(r.patch).toEqual({})
    }
  })

  it('MLOVER-06.3 one line: a changed category is rewritten while the row holds it, and waits once he changed it (R5, R6)', () => {
    const was = line(-3000, 'Lunch', 'Meals')
    const written: WrittenFields = {
      leg: REVOLUT,
      description__user: 'Lunch',
      categories: [part(FOOD, eur(3000))],
    }
    const held = row(3000, { categories: [part(FOOD, eur(3000))], description__user: 'Lunch' })
    const now = line(-3000, 'Lunch', 'Drinks', { position: was.position })
    const r5 = updateWrite(held, [wl(now, DRINKS, recordedOn(was, held, written))], [], ctx())
    expect(r5.patch).toEqual({ categories: [part(DRINKS, eur(3000))] })

    const edited = row(3000, {
      categories: [part(HOUSEHOLD, eur(3000))],
      description__user: 'Lunch',
    })
    const lines = [wl(now, DRINKS, recordedOn(was, edited, written))]
    expect(augmentWrite(edited, REVOLUT, lines, {}, ctx())).toEqual({ waits: 'waits_his_split' })
    expect(writes(augmentWrite(edited, REVOLUT, lines, { split: 'mine' }, ctx()))).toEqual({
      patch: {},
      written: { [`ml:${now.position}`]: written },
    })
    expect(
      writes(augmentWrite(edited, REVOLUT, lines, { split: 'moneylover' }, ctx())).patch,
    ).toEqual({
      categories: [part(DRINKS, eur(3000))],
    })
  })

  it('MLOVER-03.3 one line seen before and unchanged: his category edit stands, and nothing waits', () => {
    const was = line(-3000, 'Lunch', 'Meals')
    const written: WrittenFields = {
      leg: REVOLUT,
      description__user: 'Lunch',
      categories: [part(FOOD, eur(3000))],
    }
    const edited = row(3000, {
      categories: [part(HOUSEHOLD, eur(3000))],
      description__user: 'Lunch',
    })
    const again = line(-3000, 'Lunch', 'Meals', { position: was.position })
    const lines = [wl(again, FOOD, recordedOn(was, edited, written))]
    expect(augmentWrite(edited, REVOLUT, lines, {}, ctx())).toEqual({
      patch: {},
      written: { [`ml:${again.position}`]: written },
    })
  })

  it('MLOVER-06.3 a group of one category whose category he edited waits once MoneyLover changes it, as one line does (R6)', () => {
    const written: WrittenFields = { leg: REVOLUT, categories: [part(FOOD, eur(3000))] }
    const edited = row(3000, { categories: [part(HOUSEHOLD, eur(3000))] })
    const a = line(-1800, 'Bread', 'Meals')
    const b = line(-1200, 'Cheese', 'Meals')
    const a2 = line(-1800, 'Bread', 'Drinks', { position: a.position })
    const b2 = line(-1200, 'Cheese', 'Drinks', { position: b.position })
    const lines = [
      wl(a2, DRINKS, recordedOn(a, edited, written)),
      wl(b2, DRINKS, recordedOn(b, edited, written)),
    ]
    expect(augmentWrite(edited, REVOLUT, lines, {}, ctx())).toEqual({ waits: 'waits_his_split' })
    expect(writes(augmentWrite(edited, REVOLUT, lines, { split: 'mine' }, ctx())).patch).toEqual({})
  })
})

describe('"Use MoneyLover\'s category" beside the bank\'s fee part (T7 review)', () => {
  const fee = part(FEES, eur(50))
  const take = (t: Transaction, category: ShortId | null | undefined, c = ctx({ feePart: fee })) =>
    augmentWrite(t, REVOLUT, [wl(line(-3000, 'Lunch'), category)], { category: true }, c)

  it("MLOVER-06.6 keeps the bank's fee part as it is and gives the category one part", () => {
    const t = row(3000, {
      categories: [part(FOOD, eur(2000)), part(HOUSEHOLD, eur(950)), fee],
      description__user: 'Lunch',
    })
    const r = writes(take(t, FOOD))
    expect(cents(addsUp(r.patch.categories, t))).toEqual([
      [FOOD, 2950, 2950],
      [FEES, 50, 50],
    ])
    expect(r.patch.categories![1]).toBe(t.categories[2]) // the bank's own part, untouched
  })

  it("MLOVER-06.6 in the bank fee part's own category it waits on the fee, never folding into it", () => {
    const t = row(3000, { categories: [part(GROCERIES, eur(2950)), fee] })
    expect(take(t, FEES)).toEqual({ waits: 'waits_fee' })
  })

  it("MLOVER-06.6 W4: a row that already holds MoneyLover's category writes and records no parts", () => {
    const t = row(3000, { categories: [part(FOOD, eur(2950)), fee], description__user: 'Lunch' })
    const r = writes(take(t, FOOD))
    expect(r.patch).toEqual({})
    expect(Object.values(r.written)).toEqual([{ leg: REVOLUT }])
  })

  it('MLOVER-06.6 taken but unmapped, or "No category" on an expense, waits on the category question; on a transfer it is written', () => {
    const t = row(3000, { description__user: 'Lunch' })
    expect(take(t, undefined, ctx())).toEqual({ waits: 'waits_category' })
    expect(take(t, null, ctx())).toEqual({ waits: 'waits_category' })
    expect(take(t, FOOD, ctx({ resolve: () => null }))).toEqual({ waits: 'waits_category' })
    const transfer = row(3000, { account_id__to: CASH, description__user: 'Lunch' })
    expect(writes(take(transfer, null, ctx())).patch).toEqual({
      categories: [part(null, eur(3000))],
    })
  })
})

describe("updateWrite: R8 taken on the line's own Add row", () => {
  /** A row Add made from a MoneyLover line of 12.40 on Cash, and that line recorded as a create records it. */
  function added(parts: CategoryPart[] = [part(FOOD, eur(1240))]) {
    const t = expense(-1240, '2026-11-10 12:00:00', {
      account_id__from: CASH,
      transaction_at_source: 'date',
      categories: parts,
      description__user: 'Lunch',
    })
    const was = line(-1240, 'Lunch', 'Meals', { product: 'Cash' })
    const written = createWritten(inputOf(t), [{ ref: 'old', leg: CASH }])['old']!
    return { t, was, old: recordedOn(was, t, written, CASH) }
  }

  it('MLOVER-03.5 an update taken on an Add row (R8) writes the amount and the parts in proportion; the new line records as on a create', () => {
    const { t, was, old } = added()
    const now = line(-1420, 'Lunch', 'Meals', { product: 'Cash' })
    expect(now.date).toBe(was.date)
    const r = updateWrite(t, [wl(now, FOOD, old)], [old], ctx(), { line: now })
    expect(r.patch).toEqual({
      amount__from: eur(1420),
      amount__to: eur(1420),
      categories: [part(FOOD, eur(1420))],
    })
    const ref = `ml:${now.position}`
    expect(r.written).toEqual(createWritten(inputOf(patched(t, r.patch)), [{ ref, leg: CASH }]))
    expect(r.group).toEqual([]) // the old line is replaced, not rewritten
  })

  it('MLOVER-03.5 R8 with a new date puts the row at noon of the new day in its zone, a date only, the parts in proportion', () => {
    const { t, old } = added([part(FOOD, eur(800)), part(DRINKS, eur(440))])
    const now = line(-1420, 'Lunch', 'Meals', { product: 'Cash', date: '2026-11-12' })
    const r = updateWrite(t, [wl(now, FOOD, old)], [], ctx(), { line: now })
    const noon = momentFromWallSeconds('2026-11-12', '12:00:00', BERLIN)
    expect(r.patch.transaction_at).toEqual(noon)
    expect(r.patch.transaction_at_source).toBe('date')
    const after = patched(t, r.patch)
    expect(cents(addsUp(r.patch.categories, after))).toEqual([
      [FOOD, 916, 916],
      [DRINKS, 504, 504],
    ])
    expect(r.written[`ml:${now.position}`]!.transaction_at).toEqual({
      local: noon.local,
      zone: BERLIN,
    })
  })

  it('MLOVER-03.5 R8 writes only what changed in MoneyLover: a new date leaves the amount alone', () => {
    const { t, old } = added()
    const typed = {
      ...t,
      amount__from: eur(1300),
      amount__to: eur(1300),
      categories: [part(FOOD, eur(1300))],
    }
    const now = line(-1240, 'Lunch', 'Meals', { product: 'Cash', date: '2026-11-11' })
    const r = updateWrite(typed, [wl(now, FOOD, old)], [], ctx(), { line: now })
    expect(Object.keys(r.patch).sort()).toEqual(['transaction_at', 'transaction_at_source'])
  })

  it('MLOVER-03.5 R8 on a row Pavel moved to another account or currency writes no amount and never throws', () => {
    const { t, old } = added()
    const now = line(-1420, 'Lunch', 'Meals', { product: 'Cash' })
    for (const moved of [
      { ...t, account_id__from: REVOLUT },
      { ...t, amount__from: { ...t.amount__from, currency: 'USD' } },
    ]) {
      const r = updateWrite(moved, [wl(now, FOOD, old)], [], ctx(), { line: now })
      expect(r.patch).toEqual({})
    }
  })

  it("MLOVER-03.5 R8 on a transfer Add made from two rows: the other side's record takes the new moment and parts, its own amount stays", () => {
    const t = expense(-5000, '2026-11-10 12:00:00', {
      account_id__from: CASH,
      account_id__to: JOINT,
      transaction_at_source: 'date',
      categories: [part(null, eur(5000))],
    })
    const send = line(-5000, 'Send to Joint', 'Money out', { product: 'Cash' })
    const receive = line(5000, 'Received from Cash', 'Money in', { product: 'Joint' })
    const made = createWritten(inputOf(t), [
      { ref: 'send', leg: CASH },
      { ref: 'receive', leg: JOINT },
    ])
    const oldSend = recordedOn(send, t, made['send']!, CASH)
    const oldReceive = recordedOn(receive, t, made['receive']!, JOINT)
    const now = line(-5500, 'Send to Joint', 'Money out', { product: 'Cash', date: '2026-11-12' })
    const r = updateWrite(t, [wl(now, null, oldSend)], [oldSend, oldReceive], ctx(), { line: now })
    const noon = momentFromWallSeconds('2026-11-12', '12:00:00', BERLIN)
    expect(r.patch).toEqual({
      amount__from: eur(5500),
      categories: [part(null, eur(5500), eur(5000))],
      transaction_at: noon,
      transaction_at_source: 'date',
    })
    expect(r.group).toEqual([
      {
        line_id: oldReceive.id,
        written: {
          leg: JOINT,
          amount__to: eur(5000),
          transaction_at: { local: noon.local, zone: BERLIN },
          categories: r.patch.categories,
        },
      },
    ])
  })

  it('MLOVER-06.3 a line re-decided on its Add row keeps the amounts and the moment it recorded', () => {
    const { t, was, old } = added()
    const his = { ...t, description__user: 'Lunch with Ann' } // his edit since
    const now = line(-1240, 'Lunch at work', 'Meals', { product: 'Cash', position: was.position })
    const r = writes(augmentWrite(his, CASH, [wl(now, FOOD, old)], { note: 'moneylover' }, ctx()))
    expect(r.patch).toEqual({ description__user: 'Lunch at work' })
    const before = createWritten(inputOf(t), [{ ref: 'old', leg: CASH }])['old']!
    expect(r.written[`ml:${now.position}`]).toEqual({
      ...before,
      description__user: 'Lunch at work',
    })
  })

  it('MLOVER-03.5 an update needs a line recorded on its row', () => {
    const { t } = added()
    expect(() => updateWrite(t, [wl(line(-1240, 'Lunch'), FOOD)], [], ctx())).toThrow(
      /recorded on it/,
    )
  })
})

describe('never another field', () => {
  it("MLOVER-06.2 every augment, cover and update but R8's writes no amount, time, account, merchant, place, journey or tags", () => {
    const patches: TransactionUpdateInput[] = []
    const choices: MoneyLoverChoice[] = [
      {},
      { note: 'both' },
      { note: 'moneylover' },
      { category: true },
    ]
    for (const choice of choices) {
      const one = row(3000, { description__user: 'His note' })
      patches.push(
        writes(augmentWrite(one, REVOLUT, [wl(line(-3000, 'Lunch'), FOOD)], choice, ctx())).patch,
      )
      const split = row(3000)
      const lines = [
        wl(line(-1800, 'Shop', 'Household'), HOUSEHOLD),
        wl(line(-1200, 'Garden'), GARDEN),
      ]
      patches.push(writes(augmentWrite(split, REVOLUT, lines, choice, ctx())).patch)
      const head = row(1800)
      const other = row(1200)
      const cover = covered(
        coverWrite(
          [
            { row: head, leg: REVOLUT },
            { row: other, leg: REVOLUT },
          ],
          wl(line(-3000, 'Market'), FOOD),
          choice,
          ctx(),
        ),
      )
      patches.push(...cover.rows.map((x) => x.patch))
    }
    const t = row(3000, {
      categories: [part(HOUSEHOLD, eur(1800)), part(GARDEN, eur(1200))],
      description__user: 'Shop',
    })
    const written: WrittenFields = {
      leg: REVOLUT,
      description__user: 'Shop',
      categories: t.categories,
    }
    const a = line(-1800, 'Shop', 'Household')
    const b = line(-1200, 'Garden', 'Garden')
    const recA = recordedOn(a, t, written)
    const recB = recordedOn(b, t, written)
    const a2 = line(-1800, 'Shop and bakery', 'Household', { position: a.position })
    const b2 = line(-1200, 'Garden', 'Tools', { position: b.position })
    patches.push(
      updateWrite(t, [wl(a2, HOUSEHOLD, recA), wl(b2, TOOLS, recB)], [recA, recB], ctx()).patch,
    )

    expect(patches.filter((p) => p.description__user !== undefined).length).toBeGreaterThan(5)
    expect(patches.filter((p) => p.categories !== undefined).length).toBeGreaterThan(3)
    for (const patch of patches) expect(patchKeys(patch)).toEqual([])
  })
})

// ---------- the test-writer's round (T15) ----------

const usd = (cents: number): MoneyAmount => moneyAmount(cents, 2, 'USD')
const mlUsd = (cents: number, text: string, category = 'Meals', over: Partial<ParsedLine> = {}) =>
  line(cents, text, category, { amount: usd(cents), ...over })

/** The tags the app's rules look up: every id is a live category. */
const categoriesOnly = {
  exec: async (_sql: string, params: unknown[] = []) =>
    (JSON.parse(String(params[0])) as string[]).map((id) => ({
      id,
      kind: 'category',
      name: id,
      deleted_at_utc: null,
    })),
} as unknown as SqlExecutor

/** The app's own validator over a row as a patch would leave it. */
const valid = (t: Transaction, patch: TransactionUpdateInput) =>
  assertTransactionRules(categoriesOnly, patched(t, patch), t)

/** 30.00 USD paid from Revolut for 27.50 EUR worth, with the bank's 0.50 USD fee part. */
function twoCurrencies(over: Partial<Transaction> = {}): { t: Transaction; fee: CategoryPart } {
  const fee = part(FEES, usd(50), eur(46))
  const t = row(3000, {
    amount__from: usd(3000),
    amount__to: eur(2750),
    categories: [part(GROCERIES, usd(2950), eur(2704)), fee],
    description__user: 'Lunch',
    ...over,
  })
  return { t, fee }
}

describe("what every patch leaves is a row the app's own rules accept (two currencies, a fee part)", () => {
  it('MLOVER-06.6 the category taken, one line: the row with parts of both currencies and the fee part passes assertTransactionRules', async () => {
    const { t, fee } = twoCurrencies()
    const r = writes(
      augmentWrite(
        t,
        REVOLUT,
        [wl(mlUsd(-3000, 'Lunch'), FOOD)],
        { category: true },
        ctx({ feePart: fee }),
      ),
    )
    expect(r.patch.categories).toHaveLength(2)
    await expect(valid(t, r.patch)).resolves.toBeUndefined()
  })

  it('MLOVER-05.1 a split of 2 lines: parts, note and fee part pass assertTransactionRules', async () => {
    const { t, fee } = twoCurrencies()
    const lines = [
      wl(mlUsd(-1800, 'Shop', 'Household'), HOUSEHOLD),
      wl(mlUsd(-1200, 'Garden', 'Garden'), GARDEN),
    ]
    const r = writes(augmentWrite(t, REVOLUT, lines, {}, ctx({ feePart: fee })))
    expect(r.patch.categories).toBeDefined()
    expect(r.patch.categories).toContain(fee)
    await expect(valid(t, r.patch)).resolves.toBeUndefined()
  })

  it('MLOVER-03.5 R8 on a row of two currencies: a new amount leaves parts that pass assertTransactionRules', async () => {
    const t = expense(-3000, '2026-11-10 12:00:00', {
      account_id__from: CASH,
      amount__from: usd(3000),
      amount__to: eur(2750),
      transaction_at_source: 'date',
      categories: [part(FOOD, usd(3000), eur(2750))],
      description__user: 'Lunch',
    })
    const was = mlUsd(-3000, 'Lunch', 'Meals', { product: 'Cash' })
    const written = createWritten(inputOf(t), [{ ref: 'old', leg: CASH }])['old']!
    const old = recordedOn(was, t, written, CASH)
    const now = mlUsd(-3300, 'Lunch', 'Meals', { product: 'Cash' })
    const r = updateWrite(t, [wl(now, FOOD, old)], [old], ctx(), { line: now })
    expect(r.patch.categories).toBeDefined()
    await expect(valid(t, r.patch)).resolves.toBeUndefined()
  })

  it('MLOVER-06.3 R5 of a split on a row of two currencies with a fee part passes assertTransactionRules', async () => {
    const { t, fee } = twoCurrencies()
    const a = mlUsd(-1800, 'Shop', 'Household')
    const b = mlUsd(-1200, 'Garden', 'Garden')
    const first = writes(
      augmentWrite(t, REVOLUT, [wl(a, HOUSEHOLD), wl(b, GARDEN)], {}, ctx({ feePart: fee })),
    )
    const held = patched(t, first.patch)
    const recA = recordedOn(a, held, first.written[`ml:${a.position}`]!)
    const recB = recordedOn(b, held, first.written[`ml:${b.position}`]!)
    const b2 = mlUsd(-1200, 'Garden', 'Tools', { position: b.position })
    const r = updateWrite(
      held,
      [wl(a, HOUSEHOLD, recA), wl(b2, TOOLS, recB)],
      [recA, recB],
      ctx({ feePart: fee }),
    )
    expect(r.patch.categories).toBeDefined()
    await expect(valid(held, r.patch)).resolves.toBeUndefined()
  })
})

describe('B2: after an update through one line of a group, every line records what the row holds', () => {
  function threeLines() {
    const t = row(4000, {
      categories: [part(HOUSEHOLD, eur(1800)), part(GARDEN, eur(1200)), part(DRINKS, eur(1000))],
      description__user: 'Shop; Garden; Beer',
    })
    const lines = [
      line(-1800, 'Shop', 'Household'),
      line(-1200, 'Garden', 'Garden'),
      line(-1000, 'Beer', 'Drinks'),
    ]
    const written: WrittenFields = {
      leg: REVOLUT,
      description__user: 'Shop; Garden; Beer',
      categories: t.categories,
    }
    const rec = lines.map((l) => recordedOn(l, t, written))
    return { t, lines, rec }
  }

  it('MLOVER-06.4 a note edit through the middle line: all 3 records hold the new note and the parts of the row after the patch', () => {
    const { t, lines, rec } = threeLines()
    const b2 = line(-1200, 'Garden tools', 'Garden', { position: lines[1]!.position })
    const r = updateWrite(t, [wl(b2, GARDEN, rec[1]!)], rec, ctx())
    const after = patched(t, r.patch)
    expect(after.description__user).toBe('Shop; Garden tools; Beer')
    const records = [...Object.values(r.written), ...r.group.map((g) => g.written)]
    expect(records).toHaveLength(3)
    for (const w of records) {
      expect(w.description__user).toBe(after.description__user)
      expect(w.categories).toEqual(after.categories)
    }
  })

  it('MLOVER-06.3 a category edit through the last line: all 3 records hold the rebuilt parts', () => {
    const { t, lines, rec } = threeLines()
    const c2 = line(-1000, 'Beer', 'Tools', { position: lines[2]!.position })
    const r = updateWrite(
      t,
      [wl(lines[0]!, HOUSEHOLD, rec[0]!), wl(lines[1]!, GARDEN, rec[1]!), wl(c2, TOOLS, rec[2]!)],
      rec,
      ctx(),
    )
    const after = patched(t, r.patch)
    expect(cents(after.categories).map((p) => p[0])).toEqual([HOUSEHOLD, GARDEN, TOOLS])
    const records = [...Object.values(r.written), ...r.group.map((g) => g.written)]
    expect(records).toHaveLength(3)
    for (const w of records) expect(w.categories).toEqual(after.categories)
  })
})

describe('a cover writes its note on every covered row', () => {
  it('MLOVER-05.4 a cover of 3 rows: each patch holds the note and the record names the 2 other rows', () => {
    const rows = [row(1000), row(1100), row(1200)].map((t) => ({ row: t, leg: REVOLUT }))
    const r = covered(coverWrite(rows, wl(line(-3300, 'Market'), FOOD), {}, ctx()))
    expect(r.rows).toHaveLength(3)
    for (const x of r.rows) expect(x.patch).toEqual({ description__user: 'Market' })
    expect(r.written.covers).toHaveLength(2)
    const ids = [r.rows[0]!.transaction_id, ...r.written.covers!.map((c) => c.transaction_id)]
    expect(new Set(ids)).toEqual(new Set(rows.map((x) => x.row.id)))
    for (const c of r.written.covers!) expect(c.written.description__user).toBe('Market')
  })

  it('MLOVER-06.1 "Keep both" on a cover: each row that held a note keeps it and gets the line\'s after it', () => {
    const rows = [
      row(1000, { description__user: 'Mine A' }),
      row(1100, { description__user: 'Mine B' }),
    ].map((t) => ({ row: t, leg: REVOLUT }))
    const r = covered(coverWrite(rows, wl(line(-2100, 'Market'), FOOD), { note: 'both' }, ctx()))
    const byId = new Map(r.rows.map((x) => [x.transaction_id, x.patch.description__user]))
    expect(byId.get(rows[0]!.row.id)).toBe('Mine A; Market')
    expect(byId.get(rows[1]!.row.id)).toBe('Mine B; Market')
  })
})

describe('"Use MoneyLover\'s category" beside a fee part in two currencies', () => {
  it('MLOVER-06.6 the fee part stays the same object and its own amounts; the category part takes the rest of both sides', () => {
    const { t, fee } = twoCurrencies()
    const r = writes(
      augmentWrite(
        t,
        REVOLUT,
        [wl(mlUsd(-3000, 'Lunch'), FOOD)],
        { category: true },
        ctx({ feePart: fee }),
      ),
    )
    const parts = r.patch.categories!
    expect(parts.find((p) => p.category_id === FEES)).toBe(t.categories[1])
    const mine = parts.find((p) => p.category_id === FOOD)!
    expect(mine.amount__from).toEqual(usd(2950))
    expect(mine.amount__to).toEqual(eur(2704))
  })

  it('MLOVER-06.6 a row of only the fee part and nothing beside it waits on the fee', () => {
    const fee = part(FEES, eur(3000))
    const t = row(3000, { categories: [fee], description__user: 'Lunch' })
    const r = augmentWrite(
      t,
      REVOLUT,
      [wl(line(-3000, 'Lunch'), FOOD)],
      { category: true },
      ctx({ feePart: fee }),
    )
    expect(r).toEqual({ waits: 'waits_fee' })
  })
})

describe("a value Pavel typed, then changed in MoneyLover: a conflict with both values, never an overwrite (Pavel's ruling)", () => {
  /** A row Add made from 12.40 on 10 Nov; Pavel typed 13.00 and the evening of 10 Nov since. */
  function typedSince() {
    const added = expense(-1240, '2026-11-10 12:00:00', {
      account_id__from: CASH,
      transaction_at_source: 'date',
      categories: [part(FOOD, eur(1240))],
      description__user: 'Lunch',
    })
    const was = line(-1240, 'Lunch', 'Meals', { product: 'Cash' })
    const written = createWritten(inputOf(added), [{ ref: 'old', leg: CASH }])['old']!
    return { added, was, old: recordedOn(was, added, written, CASH) }
  }

  it("MLOVER-03.5 R8 taken when Pavel typed another amount since does not write MoneyLover's amount over his", () => {
    const { added, old } = typedSince()
    const his = {
      ...added,
      amount__from: eur(1300),
      amount__to: eur(1300),
      categories: [part(FOOD, eur(1300))],
    }
    const now = line(-1420, 'Lunch', 'Meals', { product: 'Cash' })
    const r = updateWrite(his, [wl(now, FOOD, old)], [old], ctx(), { line: now })
    expect(r.patch.amount__from).toBeUndefined()
    expect(r.patch.amount__to).toBeUndefined()
  })

  it("MLOVER-03.5 R8 taken when Pavel typed another time since does not write MoneyLover's day over his", () => {
    const { added, old } = typedSince()
    const his = {
      ...added,
      transaction_at: wall('2026-11-10 18:30:00'),
      transaction_at_source: 'typed' as const,
    }
    const now = line(-1240, 'Lunch', 'Meals', { product: 'Cash', date: '2026-11-12' })
    const r = updateWrite(his, [wl(now, FOOD, old)], [old], ctx(), { line: now })
    expect(r.patch.transaction_at).toBeUndefined()
    expect(r.patch.transaction_at_source).toBeUndefined()
  })
})

describe('R8 over a value Pavel typed: the conflict, "Use MoneyLover\'s", and the row already at it (fix round 1, I2, M1)', () => {
  /** A row Add made from 12.40 on 10 Nov, its line recorded as a create records it. */
  function addedRow(over: Partial<Transaction> = {}) {
    const added = expense(-1240, '2026-11-10 12:00:00', {
      account_id__from: CASH,
      transaction_at_source: 'date',
      categories: [part(FOOD, eur(1240))],
      description__user: 'Lunch',
    })
    const was = line(-1240, 'Lunch', 'Meals', { product: 'Cash' })
    const written = createWritten(inputOf(added), [{ ref: 'old', leg: CASH }])['old']!
    return {
      added,
      row: { ...added, ...over },
      was,
      written,
      old: recordedOn(was, added, written, CASH),
    }
  }
  const typedAmount = {
    amount__from: eur(1300),
    amount__to: eur(1300),
    categories: [part(FOOD, eur(1300))],
  }
  const typedTime = {
    transaction_at: wall('2026-11-10 18:30:00'),
    transaction_at_source: 'typed' as const,
  }

  it('MLOVER-03.5 a typed amount and a typed time are conflicts with both values; his stay, and the record keeps what the old line wrote', () => {
    const { row: his, written, old } = addedRow({ ...typedAmount, ...typedTime })
    const now = line(-1420, 'Lunch', 'Meals', { product: 'Cash', date: '2026-11-12' })
    const r = updateWrite(his, [wl(now, FOOD, old)], [old], ctx(), { line: now })
    expect(r.patch).toEqual({})
    expect(r.conflicts).toEqual([
      { field: 'amount', app: eur(1300), moneylover: eur(1420) },
      {
        field: 'when',
        app: his.transaction_at,
        moneylover: momentFromWallSeconds('2026-11-12', '12:00:00', BERLIN),
      },
    ])
    expect(r.written[`ml:${now.position}`]).toEqual({ ...written, leg: CASH })
  })

  it("MLOVER-03.5 a conflict on one field leaves the other field's update to go through", () => {
    const { row: his, old } = addedRow(typedTime)
    const now = line(-1420, 'Lunch', 'Meals', { product: 'Cash', date: '2026-11-12' })
    const r = updateWrite(his, [wl(now, FOOD, old)], [old], ctx(), { line: now })
    expect(r.patch).toEqual({
      amount__from: eur(1420),
      amount__to: eur(1420),
      categories: [part(FOOD, eur(1420))],
    })
    expect(r.conflicts.map((c) => c.field)).toEqual(['when'])
  })

  it('MLOVER-03.5 "Use MoneyLover\'s" on a conflict writes MoneyLover\'s value over his', () => {
    const { row: his, old } = addedRow({ ...typedAmount, ...typedTime })
    const now = line(-1420, 'Lunch', 'Meals', { product: 'Cash', date: '2026-11-12' })
    const r = updateWrite(his, [wl(now, FOOD, old)], [old], ctx(), {
      line: now,
      use: ['amount', 'when'],
    })
    const noon = momentFromWallSeconds('2026-11-12', '12:00:00', BERLIN)
    expect(r.conflicts).toEqual([])
    expect(r.patch).toEqual({
      amount__from: eur(1420),
      amount__to: eur(1420),
      categories: [part(FOOD, eur(1420))],
      transaction_at: noon,
      transaction_at_source: 'date',
    })
    expect(r.written[`ml:${now.position}`]!.amount__from).toEqual(eur(1420))
  })

  it("MLOVER-03.5 Pavel's choice `update_fields` takes MoneyLover's value for the fields it names only", () => {
    const { row: his, written, old } = addedRow({ ...typedAmount, ...typedTime })
    const now = line(-1420, 'Lunch', 'Meals', { product: 'Cash', date: '2026-11-12' })
    const choice: MoneyLoverChoice = { update: true, update_fields: ['amount'] }
    const r = updateWrite(his, [wl(now, FOOD, old)], [old], ctx(), {
      line: now,
      use: choice.update_fields,
    })
    expect(r.patch).toEqual({
      amount__from: eur(1420),
      amount__to: eur(1420),
      categories: [part(FOOD, eur(1420))],
    })
    expect(r.conflicts.map((c) => c.field)).toEqual(['when'])
    const record = r.written[`ml:${now.position}`]!
    expect(record.amount__from).toEqual(eur(1420))
    expect(record.transaction_at).toEqual(written.transaction_at) // his time: the old line's record kept
  })

  it('MLOVER-03.5 a later change in MoneyLover does not offer again an amount it did not change since the conflict', () => {
    const { row: his, old } = addedRow(typedAmount)
    const now = line(-1420, 'Lunch', 'Meals', { product: 'Cash' })
    const first = updateWrite(his, [wl(now, FOOD, old)], [old], ctx(), { line: now })
    expect(first.conflicts.map((c) => c.field)).toEqual(['amount'])
    const kept = recordedOn(now, his, first.written[`ml:${now.position}`]!, CASH)
    const later = line(-1420, 'Lunch', 'Meals', { product: 'Cash', date: '2026-11-11' })
    const r = updateWrite(his, [wl(later, FOOD, kept)], [kept], ctx(), { line: later })
    expect(r.conflicts).toEqual([])
    expect(Object.keys(r.patch).sort()).toEqual(['transaction_at', 'transaction_at_source'])
  })

  it("MLOVER-03.5 a row already at MoneyLover's new amount and day writes nothing and records them (M1)", () => {
    const { row: his, old } = addedRow({
      amount__from: eur(1420),
      amount__to: eur(1420),
      categories: [part(FOOD, eur(1420))],
      transaction_at: wall('2026-11-12 18:30:00'),
      transaction_at_source: 'typed',
    })
    const now = line(-1420, 'Lunch', 'Meals', { product: 'Cash', date: '2026-11-12' })
    const r = updateWrite(his, [wl(now, FOOD, old)], [old], ctx(), { line: now })
    expect(r.patch).toEqual({})
    expect(r.conflicts).toEqual([])
    const noon = momentFromWallSeconds('2026-11-12', '12:00:00', BERLIN)
    const record = r.written[`ml:${now.position}`]!
    expect(record.amount__from).toEqual(eur(1420))
    expect(record.amount__to).toEqual(eur(1420))
    expect(record.transaction_at).toEqual({ local: noon.local, zone: BERLIN })
  })

  it("MLOVER-03.5 R8 on a transfer with his typed time: the other side's record keeps its moment", () => {
    const t = expense(-5000, '2026-11-10 12:00:00', {
      account_id__from: CASH,
      account_id__to: JOINT,
      transaction_at_source: 'date',
      categories: [part(null, eur(5000))],
    })
    const send = line(-5000, 'Send to Joint', 'Money out', { product: 'Cash' })
    const receive = line(5000, 'Received from Cash', 'Money in', { product: 'Joint' })
    const made = createWritten(inputOf(t), [
      { ref: 'send', leg: CASH },
      { ref: 'receive', leg: JOINT },
    ])
    const oldSend = recordedOn(send, t, made['send']!, CASH)
    const oldReceive = recordedOn(receive, t, made['receive']!, JOINT)
    const his = { ...t, ...typedTime }
    const now = line(-5000, 'Send to Joint', 'Money out', { product: 'Cash', date: '2026-11-12' })
    const r = updateWrite(his, [wl(now, null, oldSend)], [oldSend, oldReceive], ctx(), {
      line: now,
    })
    expect(r.patch).toEqual({})
    expect(r.conflicts.map((c) => c.field)).toEqual(['when'])
    expect(r.group).toEqual([{ line_id: oldReceive.id, written: made['receive'] }])
  })
})

describe("a cover's category (fix round 1, I1)", () => {
  it('MLOVER-06.6 "Use MoneyLover\'s category" on a cover goes on each covered row and in each row\'s record', () => {
    const head = row(1800)
    const other = row(1200)
    const r = covered(
      coverWrite(
        [
          { row: head, leg: REVOLUT },
          { row: other, leg: REVOLUT },
        ],
        wl(line(-3000, 'Market'), FOOD),
        { category: true },
        ctx(),
      ),
    )
    expect(r.rows.map((x) => x.patch.categories)).toEqual([
      [part(FOOD, eur(1800))],
      [part(FOOD, eur(1200))],
    ])
    expect(r.written.categories).toEqual([part(FOOD, eur(1800))])
    expect(r.written.covers![0]!.written.categories).toEqual([part(FOOD, eur(1200))])
  })

  it('MLOVER-06.6 a covered row that cannot take it keeps its own category, and the cover does not wait', () => {
    const fee = part(FEES, eur(50))
    const withFee = row(1800, { categories: [part(GROCERIES, eur(1750)), fee] })
    const feeOnly = row(50, { categories: [fee] })
    const plain = row(1150)
    const rows = [
      { row: withFee, leg: REVOLUT, feePart: fee },
      { row: feeOnly, leg: REVOLUT, feePart: fee },
      { row: plain, leg: REVOLUT },
    ]
    const take = (category: ShortId | null) =>
      covered(coverWrite(rows, wl(line(-3000, 'Market'), category), { category: true }, ctx()))
    const food = take(FOOD)
    expect(food.rows.map((x) => x.patch.categories)).toEqual([
      [part(FOOD, eur(1750)), fee],
      undefined, // a fee-only row: nothing beside the fee
      [part(FOOD, eur(1150))],
    ])
    expect(food.rows.every((x) => x.patch.description__user === 'Market')).toBe(true)
    const fees = take(FEES) // the bank fee part's own category: those rows keep theirs
    expect(fees.rows.map((x) => x.patch.categories)).toEqual([
      undefined,
      undefined,
      [part(FEES, eur(1150))],
    ])
    const none = take(null) // "No category" on an expense: every row keeps its own
    expect(none.rows.map((x) => x.patch.categories)).toEqual([undefined, undefined, undefined])
  })

  it("MLOVER-06.6 a cover waits only while MoneyLover's category has no answer and a row would take it", () => {
    const rows = [row(1800), row(1200)].map((t) => ({ row: t, leg: REVOLUT }))
    const l = line(-3000, 'Market')
    expect(coverWrite(rows, wl(l, undefined), { category: true }, ctx())).toEqual({
      waits: 'waits_category',
    })
    expect(coverWrite(rows, wl(l, FOOD), { category: true }, ctx({ resolve: () => null }))).toEqual(
      {
        waits: 'waits_category',
      },
    )
    expect(covered(coverWrite(rows, wl(l, undefined), {}, ctx())).rows.map((x) => x.patch)).toEqual(
      [{ description__user: 'Market' }, { description__user: 'Market' }],
    )
  })

  it("MLOVER-06.3 a cover's category changed in MoneyLover goes on each covered row that holds it; a row he edited keeps his", () => {
    const head = row(1800, { categories: [part(FOOD, eur(1800))], description__user: 'Market' })
    const other = row(1200, {
      categories: [part(HOUSEHOLD, eur(1200))],
      description__user: 'Market',
    })
    const was = line(-3000, 'Market', 'Meals')
    const recorded = recordedOn(was, head, {
      leg: REVOLUT,
      description__user: 'Market',
      categories: [part(FOOD, eur(1800))],
      covers: [
        {
          transaction_id: other.id,
          leg: REVOLUT,
          written: { description__user: 'Market', categories: [part(FOOD, eur(1200))] },
        },
      ],
    })
    const now = line(-3000, 'Market', 'Drinks', { position: was.position })
    const r = covered(
      coverWrite(
        [
          { row: head, leg: REVOLUT },
          { row: other, leg: REVOLUT },
        ],
        wl(now, DRINKS, recorded),
        {},
        ctx(),
      ),
    )
    expect(r.rows.map((x) => x.patch)).toEqual([{ categories: [part(DRINKS, eur(1800))] }, {}])
    expect(r.written.categories).toEqual([part(DRINKS, eur(1800))])
    expect(r.written.covers![0]!.written.categories).toEqual([part(FOOD, eur(1200))])
  })
})

describe("a transfer row's note across its two legs (fix round 1, I3)", () => {
  /** A transfer Add made from a send row "Rent" on Cash and a receive row "Utilities" on Joint. */
  function addedTransfer() {
    const t = expense(-5000, '2026-11-10 12:00:00', {
      account_id__from: CASH,
      account_id__to: JOINT,
      transaction_at_source: 'date',
      categories: [part(null, eur(5000))],
      description__user: 'Rent; Utilities',
    })
    const send = line(-5000, 'Rent', 'Money out', { product: 'Cash' })
    const receive = line(5000, 'Utilities', 'Money in', { product: 'Joint' })
    const made = createWritten(inputOf(t), [
      { ref: 'send', leg: CASH },
      { ref: 'receive', leg: JOINT },
    ])
    return {
      t,
      send,
      receive,
      made,
      recS: recordedOn(send, t, made['send']!, CASH),
      recR: recordedOn(receive, t, made['receive']!, JOINT),
    }
  }

  it("MLOVER-06.4 an update through either side writes one joined note, and rewrites the other side's record", () => {
    const { t, send, receive, made, recS, recR } = addedTransfer()
    const send2 = line(-5000, 'Rent December', 'Money out', {
      product: 'Cash',
      position: send.position,
    })
    const viaSend = updateWrite(t, [wl(send2, null, recS)], [recS, recR], ctx())
    const note = 'Rent December; Utilities'
    expect(viaSend.patch).toEqual({ description__user: note })
    expect(viaSend.written[`ml:${send2.position}`]).toEqual({
      ...made['send'],
      description__user: note,
    })
    expect(viaSend.group).toEqual([
      { line_id: recR.id, written: { ...made['receive'], description__user: note } },
    ])
    expect(viaSend.conflicts).toEqual([])

    const after = patched(t, viaSend.patch)
    const recS2 = recordedOn(send2, after, viaSend.written[`ml:${send2.position}`]!, CASH)
    const recR2 = recordedOn(receive, after, viaSend.group[0]!.written, JOINT)
    const receive2 = line(5000, 'Utilities December', 'Money in', {
      product: 'Joint',
      position: receive.position,
    })
    const viaReceive = updateWrite(after, [wl(receive2, null, recR2)], [recS2, recR2], ctx())
    const both = 'Rent December; Utilities December'
    expect(viaReceive.patch).toEqual({ description__user: both })
    expect(viaReceive.group).toEqual([
      { line_id: recS2.id, written: { ...made['send'], description__user: both } },
    ])
  })

  it('MLOVER-06.1 two noted lines augmenting both legs of a transfer in one build write the joined note once and record it on both', () => {
    const t = expense(-5000, '2026-11-10 12:00:00', {
      account_id__from: CASH,
      account_id__to: JOINT,
      categories: [part(null, eur(5000))],
    })
    const send = line(-5000, 'Rent', 'Money out', { product: 'Cash' })
    const receive = line(5000, 'Utilities', 'Money in', { product: 'Joint' })
    const r = writes(
      augmentWrite(t, CASH, [wl(send, null), { ...wl(receive, null), leg: JOINT }], {}, ctx()),
    )
    expect(r).toEqual({
      patch: { description__user: 'Rent; Utilities' },
      written: {
        [`ml:${send.position}`]: { leg: CASH, description__user: 'Rent; Utilities' },
        [`ml:${receive.position}`]: { leg: JOINT, description__user: 'Rent; Utilities' },
      },
    })
  })

  it("MLOVER-06.3 a category changed through one side rewrites the other side's parts record where it held them", () => {
    const { t, send, made, recS, recR } = addedTransfer()
    const send2 = line(-5000, 'Rent', 'Savings', { product: 'Cash', position: send.position })
    const r = updateWrite(t, [wl(send2, HOUSEHOLD, recS)], [recS, recR], ctx())
    expect(r.patch).toEqual({ categories: [part(HOUSEHOLD, eur(5000))] })
    expect(r.group).toEqual([
      { line_id: recR.id, written: { ...made['receive'], categories: r.patch.categories } },
    ])
  })

  it("MLOVER-06.3 Pavel's choice on one side's changed note, with the other side passed by its leg, rewrites both records", () => {
    const { t, send, receive, made, recS, recR } = addedTransfer()
    const his = { ...t, description__user: 'Flat costs' } // his edit since
    const send2 = line(-5000, 'Rent December', 'Money out', {
      product: 'Cash',
      position: send.position,
    })
    const lines = [wl(send2, null, recS), { ...wl(receive, null, recR), leg: JOINT }]
    const r = writes(augmentWrite(his, CASH, lines, { note: 'moneylover' }, ctx()))
    const note = 'Rent December; Utilities'
    expect(r.patch).toEqual({ description__user: note })
    expect(r.written).toEqual({
      [`ml:${send2.position}`]: { ...made['send'], description__user: note },
      [`ml:${receive.position}`]: { ...made['receive'], description__user: note },
    })
  })
})

describe('createWritten and a split missing a member (fix round 1, M2, M3)', () => {
  it('MLOVER-07.4 a create with no category records one part with no category, as the row stores it', () => {
    const input: TransactionCreateInput = {
      ...inputOf(expense(-5000, '2026-11-10 12:00:00', { account_id__to: JOINT })),
      categories: [],
    }
    const w = createWritten(input, [{ ref: 'a', leg: REVOLUT }])['a']!
    expect(w.categories).toEqual([part(null, eur(5000))])
  })

  it('MLOVER-05.1 "Use MoneyLover\'s split" with a member missing from the export keeps that member\'s part (R13)', () => {
    const parts = [part(HOUSEHOLD, eur(1800)), part(GARDEN, eur(1200))]
    const written: WrittenFields = {
      leg: REVOLUT,
      description__user: 'Shop; Garden things',
      categories: parts,
    }
    const t = row(3000, {
      categories: [part(HOUSEHOLD, eur(2000)), part(GARDEN, eur(1000))], // his edit since
      description__user: 'Shop; Garden things',
    })
    const a = line(-1800, 'Shop', 'Household')
    const b = line(-1200, 'Garden things', 'Garden')
    const recA = recordedOn(a, t, written)
    const recB = recordedOn(b, t, written) // gone from the export
    const a2 = line(-1800, 'Shop', 'Tools', { position: a.position })
    const kept = [{ recorded: recB, category: GARDEN }]
    expect(augmentWrite(t, REVOLUT, [wl(a2, TOOLS, recA)], {}, ctx(), kept)).toEqual({
      waits: 'waits_his_split',
    })
    const r = writes(
      augmentWrite(t, REVOLUT, [wl(a2, TOOLS, recA)], { split: 'moneylover' }, ctx(), kept),
    )
    expect(cents(addsUp(r.patch.categories, t))).toEqual([
      [TOOLS, 1800, 1800],
      [GARDEN, 1200, 1200],
    ])
    expect(r.patch.description__user).toBeUndefined()
    const a3 = line(-1800, 'Shop and bakery', 'Household', { position: a.position })
    const noted = writes(augmentWrite(t, REVOLUT, [wl(a3, HOUSEHOLD, recA)], {}, ctx(), kept))
    expect(noted.patch).toEqual({ description__user: 'Shop and bakery; Garden things' })
  })

  it("MLOVER-06.4 the kept line's record is rewritten with the rebuilt parts, so it holds what the row holds (N2)", () => {
    const parts = [part(HOUSEHOLD, eur(1800)), part(GARDEN, eur(1200))]
    const written: WrittenFields = {
      leg: REVOLUT,
      description__user: 'Shop; Garden things',
      categories: parts,
    }
    const t = row(3000, {
      categories: [part(HOUSEHOLD, eur(2000)), part(GARDEN, eur(1000))],
      description__user: 'Shop; Garden things',
    })
    const a = line(-1800, 'Shop', 'Household')
    const b = line(-1200, 'Garden things', 'Garden')
    const recA = recordedOn(a, t, written)
    const recB = recordedOn(b, t, written)
    const a2 = line(-1800, 'Shop', 'Tools', { position: a.position })
    const r = writes(
      augmentWrite(t, REVOLUT, [wl(a2, TOOLS, recA)], { split: 'moneylover' }, ctx(), [
        { recorded: recB, category: GARDEN },
      ]),
    )
    const after = patched(t, r.patch)
    expect(r.group).toEqual([
      {
        line_id: recB.id,
        written: {
          leg: REVOLUT,
          description__user: 'Shop; Garden things',
          categories: after.categories,
        },
      },
    ])
    expect(partsHold(r.group![0]!.written, after, same, null)).toBe(true)
    // With no kept line, no group comes back.
    const alone = augmentWrite(t, REVOLUT, [wl(a2, TOOLS, recA)], { split: 'moneylover' }, ctx())
    expect('group' in writes(alone)).toBe(false)
  })
})

describe('the note baseline across legs does not depend on order (fix round 2, N1)', () => {
  it("MLOVER-06.4 R2 through a line whose row's other leg holds a T5 line first in `group` writes the new note", () => {
    const t = row(10000, { categories: [part(FOOD, eur(10000))] })
    const cash = line(10000, 'Received from Bank', 'Money in', { product: 'Cash' }) // first in the file
    const l1 = line(-10000, 'Cash for the trip', 'Meals')
    const a = writes(augmentWrite(t, REVOLUT, [wl(l1, FOOD)], {}, ctx())) // W1
    const withNote = patched(t, a.patch)
    const recL1 = recordedOn(l1, withNote, a.written[`ml:${l1.position}`]!)
    const o = otherSideWrite(withNote, cash, CASH)
    const transfer = patched(withNote, o.patch)
    const recT5 = recordedOn(cash, transfer, o.written, CASH)
    const l1b = line(-10000, 'Cash for the ski trip', 'Meals', { position: l1.position })
    for (const group of [
      [recL1, recT5],
      [recT5, recL1],
    ]) {
      const u = updateWrite(transfer, [wl(l1b, FOOD, recL1)], group, ctx())
      expect(u.patch).toEqual({ description__user: 'Cash for the ski trip' })
      expect(u.written[`ml:${l1b.position}`]!.description__user).toBe('Cash for the ski trip')
      expect(u.group).toEqual([
        { line_id: recT5.id, written: { leg: CASH, description__user: 'Cash for the ski trip' } },
      ])
    }
  })

  it('MLOVER-06.4 two legs augmented in two builds, the second line alone (W3): R2 through the first writes, whatever the order', () => {
    let t = expense(-5000, '2026-11-10 12:00:00', {
      account_id__from: CASH,
      account_id__to: JOINT,
      categories: [part(null, eur(5000))],
    })
    const receive = line(5000, 'Utilities', 'Money in', { product: 'Joint' })
    const send = line(-5000, 'Rent', 'Money out', { product: 'Cash' })
    const a = writes(augmentWrite(t, CASH, [wl(send, null)], {}, ctx()))
    t = patched(t, a.patch)
    const recS = recordedOn(send, t, a.written[`ml:${send.position}`]!, CASH)
    const b = writes(augmentWrite(t, JOINT, [wl(receive, null)], {}, ctx()))
    expect(b).toEqual({ patch: {}, written: { [`ml:${receive.position}`]: { leg: JOINT } } }) // W3
    const recR = recordedOn(receive, t, b.written[`ml:${receive.position}`]!, JOINT)
    const send2 = line(-5000, 'Rent December', 'Money out', {
      product: 'Cash',
      position: send.position,
    })
    for (const [group, note] of [
      [[recR, recS], 'Utilities; Rent December'],
      [[recS, recR], 'Rent December; Utilities'],
    ] as const) {
      const u = updateWrite(t, [wl(send2, null, recS)], group, ctx())
      expect(u.patch).toEqual({ description__user: note })
      expect(u.written[`ml:${send2.position}`]!.description__user).toBe(note)
    }
    // The same through augmentWrite, the other leg's line first by position.
    const both = [wl(send2, null, recS), { ...wl(receive, null, recR), leg: JOINT }]
    const r = writes(augmentWrite(t, CASH, both, {}, ctx()))
    expect(r.patch).toEqual({ description__user: 'Utilities; Rent December' })
    expect(r.written[`ml:${send2.position}`]!.description__user).toBe('Utilities; Rent December')
  })
})
