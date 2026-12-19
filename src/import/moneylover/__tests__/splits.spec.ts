import { describe, expect, it } from 'vitest'
import { moneyAmount, sumMoney, type MoneyAmount } from '@/db/MoneyAmount'
import { asShortId, type ShortId } from '@/db/shortId'
import type { CategoryPart, Transaction } from '@/db/types'
import { sameNumber } from '@/db/repositories/transactionRules'
import {
  amd,
  csv,
  eur,
  expense,
  FEES,
  FOOD,
  GROCERIES,
  HOUSEHOLD,
  INTEREST,
  OWN_MOVES,
  REVOLUT,
  CASH,
  IDBANK,
  TAXES,
} from '@/import/__tests__/reviewFixtures'
import { redirectParts } from '@/db/tagReferences'
import { distinctCases, seededRandom } from '@/test-utils/seededRandom'
import { addPatch, patched, withSideAmount } from '../../reviewPatch'
import { tagResolver } from '../../reviewSetup'
import type { WrittenFields } from '../../types'
import { partsHold, splitOutcome, type SplitInput, type SplitMember } from '../splits'

// The parts a MoneyLover split writes (design §6.2, §3.5, R5–R7): one test per row of the build
// plan's Task 7 parts table, then the calls made beside it. Every amount is made up.

const GARDEN = asShortId('catGarden001')
const TOOLS = asShortId('catTools0001')
const SNACKS = asShortId('catSnacks001')
const DRINKS = asShortId('catDrinks001')
const SAVINGS = asShortId('catSavings01')
const usd = (cents: number) => moneyAmount(cents, 2, 'USD')
const same = (id: ShortId) => id

const part = (category_id: ShortId | null, from: MoneyAmount, to: MoneyAmount = from): CategoryPart => ({
  category_id,
  amount__from: from,
  amount__to: to,
})

/** An expense from Revolut of `cents` (positive) with `parts`. */
function row(cents: number, parts: CategoryPart[], over: Partial<Transaction> = {}): Transaction {
  return expense(-cents, '2026-11-07 12:00:00', { categories: parts, ...over })
}

let refs = 0
const member = (cents: number, category: ShortId | null | undefined, amount = eur): SplitMember => {
  refs += 1
  return { ref: `ml:${refs}`, amount: amount(cents), category }
}

function input(t: Transaction, members: SplitMember[], over: Partial<SplitInput> = {}): SplitInput {
  return {
    row: t,
    leg: REVOLUT,
    members,
    feePart: null,
    feeCategory: FEES,
    written: null,
    resolve: same,
    ...over,
  }
}

/** The parts of a `parts` outcome, each side checked to add up exactly to the row's total (`assertParts`' rule). */
function partsOf(outcome: ReturnType<typeof splitOutcome>, t: Transaction): CategoryPart[] {
  if (outcome.kind !== 'parts') throw new Error(`expected parts, got ${outcome.kind}`)
  for (const key of ['amount__from', 'amount__to'] as const) {
    const sum = sumMoney(
      outcome.categories.map((c) => c[key]),
      t[key].currency,
    )
    expect(sameNumber(sum, t[key]), `${key} adds up to ${t[key].value}`).toBe(true)
  }
  return outcome.categories
}

/** Parts as `[category, from cents, to cents]`, for short expectations. */
const cents = (parts: CategoryPart[]) =>
  parts.map((p) => [
    p.category_id,
    Math.round(p.amount__from.value * 10 ** (2 - p.amount__from.scale)),
    Math.round(p.amount__to.value * 10 ** (2 - p.amount__to.scale)),
  ])

describe('splitOutcome: the decision table', () => {
  it('MLOVER-05.1 S1: a confirmed split onto a row with one part becomes its parts', () => {
    const t = row(3000, [part(GROCERIES, eur(3000))])
    const outcome = splitOutcome(input(t, [member(-1800, HOUSEHOLD), member(-1200, GARDEN)]), undefined)
    expect(cents(partsOf(outcome, t))).toEqual([
      [HOUSEHOLD, 1800, 1800],
      [GARDEN, 1200, 1200],
    ])
    expect(outcome).toMatchObject({ highlight: false })
  })

  it('MLOVER-05.2 S1: two rows of one category fold into one part', () => {
    const t = row(3000, [part(GROCERIES, eur(3000))])
    const members = [member(-1000, HOUSEHOLD), member(-800, HOUSEHOLD), member(-1200, GARDEN)]
    expect(cents(partsOf(splitOutcome(input(t, members), undefined), t))).toEqual([
      [HOUSEHOLD, 1800, 1800],
      [GARDEN, 1200, 1200],
    ])
  })

  it('MLOVER-05.5 S1a: members all of one category are no split, a plain augment', () => {
    const t = row(3000, [part(GROCERIES, eur(3000))])
    const outcome = splitOutcome(input(t, [member(-1800, HOUSEHOLD), member(-1200, HOUSEHOLD)]), undefined)
    expect(outcome).toEqual({ kind: 'single', category_id: HOUSEHOLD })
  })

  it('MLOVER-05.2 S2: the far side is spread in proportion and its total stays', () => {
    const t = row(3000, [part(GROCERIES, eur(3000), amd(330000))], { amount__to: amd(330000) })
    const outcome = splitOutcome(input(t, [member(-1800, HOUSEHOLD), member(-1200, GARDEN)]), undefined)
    expect(cents(partsOf(outcome, t))).toEqual([
      [HOUSEHOLD, 1800, 198000],
      [GARDEN, 1200, 132000],
    ])
  })

  it('MLOVER-05.2 S2: the far parts add up to the far total, the rounding remainder on the largest', () => {
    const t = row(1000, [part(GROCERIES, eur(1000), usd(3333))], { amount__to: usd(3333) })
    const members = [member(-333, HOUSEHOLD), member(-333, GARDEN), member(-334, TOOLS)]
    expect(cents(partsOf(splitOutcome(input(t, members), undefined), t))).toEqual([
      [HOUSEHOLD, 333, 1110],
      [GARDEN, 333, 1110],
      [TOOLS, 334, 1113],
    ])
    // A remainder that is not 0: 3 × 3.333… rounds to 9.99 of 10.00; the largest (the first of equals) takes 0.01.
    const u = row(300, [part(GROCERIES, eur(300), usd(1000))], { amount__to: usd(1000) })
    const even = [member(-100, HOUSEHOLD), member(-100, GARDEN), member(-100, TOOLS)]
    expect(cents(partsOf(splitOutcome(input(u, even), undefined), u))).toEqual([
      [HOUSEHOLD, 100, 334],
      [GARDEN, 100, 333],
      [TOOLS, 100, 333],
    ])
  })

  it('MLOVER-05.2 S3: a group one cent off keeps the totals, the difference on the largest part, highlighted', () => {
    const t = row(3000, [part(GROCERIES, eur(3000))])
    const outcome = splitOutcome(input(t, [member(-1800, HOUSEHOLD), member(-1201, GARDEN)]), undefined)
    expect(cents(partsOf(outcome, t))).toEqual([
      [HOUSEHOLD, 1799, 1799],
      [GARDEN, 1201, 1201],
    ])
    expect(outcome).toMatchObject({ highlight: true })
  })

  it("MLOVER-05.2 S4: the bank's fee part stays and the fee comes out of the largest part", () => {
    const fee = part(FEES, eur(50))
    const t = row(3050, [part(GROCERIES, eur(3000)), fee])
    const outcome = splitOutcome(
      input(t, [member(-1800, HOUSEHOLD), member(-1250, GARDEN)], { feePart: fee }),
      undefined,
    )
    const parts = partsOf(outcome, t)
    expect(cents(parts)).toEqual([
      [HOUSEHOLD, 1750, 1750],
      [GARDEN, 1250, 1250],
      [FEES, 50, 50],
    ])
    expect(parts[2]).toBe(fee)
    expect(outcome).toMatchObject({ highlight: false })
  })

  it('MLOVER-05.2 S4: a fee bigger than the largest part makes the group wait', () => {
    const fee = part(FEES, eur(150))
    const t = row(200, [part(GROCERIES, eur(50)), fee])
    expect(
      splitOutcome(input(t, [member(-120, HOUSEHOLD), member(-80, GARDEN)], { feePart: fee }), undefined),
    ).toEqual({ kind: 'waits_fee' })
  })

  it('MLOVER-05.2 S4: a member in the fee category for exactly the fee is the fee part, not a second one', () => {
    const fee = part(FEES, eur(50))
    const t = row(3050, [part(GROCERIES, eur(3000)), fee])
    const outcome = splitOutcome(
      input(t, [member(-3000, HOUSEHOLD), member(-50, FEES)], { feePart: fee }),
      undefined,
    )
    expect(cents(partsOf(outcome, t))).toEqual([
      [HOUSEHOLD, 3000, 3000],
      [FEES, 50, 50],
    ])
  })

  it("MLOVER-05.3 S5: onto parts no line wrote it waits as his split; Use MoneyLover's split writes it", () => {
    const t = row(3000, [part(GROCERIES, eur(2000)), part(HOUSEHOLD, eur(1000))])
    const members = [member(-1800, HOUSEHOLD), member(-1200, GARDEN)]
    expect(splitOutcome(input(t, members), undefined)).toEqual({ kind: 'waits_his_split' })
    expect(cents(partsOf(splitOutcome(input(t, members), 'moneylover'), t))).toEqual([
      [HOUSEHOLD, 1800, 1800],
      [GARDEN, 1200, 1200],
    ])
  })

  it('MLOVER-05.1 S6: a member with no mapped category makes the group wait, naming it', () => {
    const t = row(3000, [part(GROCERIES, eur(3000))])
    const unmapped = member(-1200, undefined)
    expect(splitOutcome(input(t, [member(-1800, HOUSEHOLD), unmapped]), undefined)).toEqual({
      kind: 'waits_category',
      refs: [unmapped.ref],
    })
  })

  it('MLOVER-06.3 R5: parts the row still holds are written again with the changed category', () => {
    const t = row(3000, [part(HOUSEHOLD, eur(1800)), part(GARDEN, eur(1200))])
    const written: WrittenFields = { leg: REVOLUT, categories: t.categories }
    expect(partsHold(written, t, same, null)).toBe(true)
    const outcome = splitOutcome(
      input(t, [member(-1800, HOUSEHOLD), member(-1200, TOOLS)], { written }),
      undefined,
    )
    expect(cents(partsOf(outcome, t))).toEqual([
      [HOUSEHOLD, 1800, 1800],
      [TOOLS, 1200, 1200],
    ])
  })

  it('MLOVER-06.3 R6: parts he moved 2.00 between since do not hold, and the group waits as his split', () => {
    const written: WrittenFields = {
      leg: REVOLUT,
      categories: [part(HOUSEHOLD, eur(1800)), part(GARDEN, eur(1200))],
    }
    const t = row(3000, [part(HOUSEHOLD, eur(2000)), part(GARDEN, eur(1000))])
    expect(partsHold(written, t, same, null)).toBe(false)
    expect(
      splitOutcome(input(t, [member(-1800, HOUSEHOLD), member(-1200, TOOLS)], { written }), undefined),
    ).toEqual({ kind: 'waits_his_split' })
  })

  it('MLOVER-06.3 parts the bank rescaled 30.00 → 30.60 in proportion still hold', () => {
    const before = row(3000, [part(HOUSEHOLD, eur(1800)), part(GARDEN, eur(1200))])
    const written: WrittenFields = { leg: REVOLUT, categories: before.categories }
    const t = { ...before, ...withSideAmount(before, 'from', eur(3060), null, null) }
    expect(cents(t.categories)).toEqual([
      [HOUSEHOLD, 1836, 1836],
      [GARDEN, 1224, 1224],
    ])
    expect(partsHold(written, t, same, null)).toBe(true)
  })

  it('MLOVER-06.3 parts the bank split its 0.50 fee part off since still hold', () => {
    const before = row(3050, [part(HOUSEHOLD, eur(1800)), part(GARDEN, eur(1250))])
    const written: WrittenFields = { leg: REVOLUT, categories: before.categories }
    // A completion: the fee in its part, the others in proportion (`withSideAmount`).
    const completed = { ...before, ...withSideAmount(before, 'from', eur(3050), eur(50), FEES) }
    const fee = completed.categories.find((c) => c.category_id === FEES)!
    expect(cents(completed.categories)).toEqual([
      [HOUSEHOLD, 1770, 1770],
      [GARDEN, 1230, 1230],
      [FEES, 50, 50],
    ])
    expect(partsHold(written, completed, same, fee)).toBe(true)
    // An add onto a row that held what left the account: the fee from the main part alone.
    const line = csv(1, '2026-11-07 12:00:00', -3000, 'Garden Centre', { fee: eur(50) })
    const options = { merchant: null, feeCategory: FEES, at: null, bankAmount: false, bankTime: false }
    const added = patched(before, addPatch(line, before, options))
    expect(cents(added.categories)).toEqual([
      [HOUSEHOLD, 1750, 1750],
      [GARDEN, 1250, 1250],
      [FEES, 50, 50],
    ])
    expect(partsHold(written, added, same, added.categories[2]!)).toBe(true)
  })

  it('MLOVER-06.5 a written category merged into another since still holds', () => {
    const written: WrittenFields = {
      leg: REVOLUT,
      categories: [part(SNACKS, eur(1800)), part(DRINKS, eur(1200))],
    }
    // The merge rewrote the row's part; the line's record still names Snacks.
    const t = row(3000, [part(FOOD, eur(1800)), part(DRINKS, eur(1200))])
    const resolve = tagResolver([
      { id: SNACKS, merged_into_id: FOOD, deleted_at_utc: new Date('2026-11-12T10:00:00.000Z') },
      { id: FOOD, merged_into_id: null, deleted_at_utc: null },
      { id: DRINKS, merged_into_id: null, deleted_at_utc: null },
    ])
    expect(partsHold(written, t, resolve, null)).toBe(true)
    expect(partsHold(written, t, same, null)).toBe(false)
    const outcome = splitOutcome(
      input(t, [member(-1800, SNACKS), member(-1200, GROCERIES)], { written, resolve }),
      undefined,
    )
    expect(cents(partsOf(outcome, t))).toEqual([
      [FOOD, 1800, 1800],
      [GROCERIES, 1200, 1200],
    ])
  })
})

describe('the calls made beside the table', () => {
  it('MLOVER-05.2 money in: a negative tax part stays, the largest part takes it back to the gross', () => {
    // Interest of 10.00 gross, 1.00 withheld: the row holds 9.00, its tax part −1.00 on both sides.
    const tax = part(TAXES, eur(-100))
    const t = row(900, [part(INTEREST, eur(1000)), tax], {
      account_id__from: null,
      account_id__to: REVOLUT,
    })
    const outcome = splitOutcome(
      input(t, [member(500, INTEREST), member(400, SAVINGS)], { feePart: tax, feeCategory: TAXES }),
      undefined,
    )
    expect(cents(partsOf(outcome, t))).toEqual([
      [INTEREST, 600, 600],
      [SAVINGS, 400, 400],
      [TAXES, -100, -100],
    ])
  })

  it('MLOVER-05.2 money in: a fee part with 0 where the money arrives keeps the paying side whole', () => {
    // Paid 101.00, 100.00 arrived: the fee part is 1.00 on the paying side and 0 where it arrives.
    const fee = part(FEES, eur(100), eur(0))
    const t = row(10100, [part(GROCERIES, eur(10000)), fee], {
      account_id__from: null,
      account_id__to: REVOLUT,
      amount__to: eur(10000),
    })
    const outcome = splitOutcome(
      input(t, [member(6000, HOUSEHOLD), member(4000, GARDEN)], { feePart: fee }),
      undefined,
    )
    expect(cents(partsOf(outcome, t))).toEqual([
      [HOUSEHOLD, 6000, 6000],
      [GARDEN, 4000, 4000],
      [FEES, 100, 0],
    ])
  })

  it("MLOVER-05.2 a transfer's receiving leg: the parts on its side, the far side in proportion", () => {
    const t = row(3000, [part(OWN_MOVES, eur(3000), amd(1200000))], {
      account_id__from: REVOLUT,
      account_id__to: IDBANK,
      amount__from: eur(3000),
      amount__to: amd(1200000),
    })
    const members = [member(800000, HOUSEHOLD, amd), member(400000, null, amd)]
    expect(cents(partsOf(splitOutcome(input(t, members, { leg: IDBANK }), undefined), t))).toEqual([
      [HOUSEHOLD, 2000, 800000],
      [null, 1000, 400000],
    ])
  })

  it('MLOVER-06.3 R5 after the bank rescaled the row: the new parts in proportion to its total now', () => {
    const before = row(3000, [part(HOUSEHOLD, eur(1800)), part(GARDEN, eur(1200))])
    const written: WrittenFields = { leg: REVOLUT, categories: before.categories }
    const t = { ...before, ...withSideAmount(before, 'from', eur(3060), null, null) }
    const outcome = splitOutcome(
      input(t, [member(-1800, HOUSEHOLD), member(-1200, TOOLS)], { written }),
      undefined,
    )
    expect(cents(partsOf(outcome, t))).toEqual([
      [HOUSEHOLD, 1836, 1836],
      [TOOLS, 1224, 1224],
    ])
    expect(outcome).toMatchObject({ highlight: false })
  })

  it('MLOVER-05.2 a largest part equal to the fee waits: no part of 0', () => {
    const fee = part(FEES, eur(120))
    const t = row(200, [part(GROCERIES, eur(80)), fee])
    expect(
      splitOutcome(input(t, [member(-120, HOUSEHOLD), member(-80, GARDEN)], { feePart: fee }), undefined),
    ).toEqual({ kind: 'waits_fee' })
  })

  it("MLOVER-05.2 a member in the fee part's category that is not exactly the fee waits: a category takes one part", () => {
    const fee = part(FEES, eur(50))
    const t = row(3050, [part(GROCERIES, eur(3000)), fee])
    expect(
      splitOutcome(input(t, [member(-2000, HOUSEHOLD), member(-1050, FEES)], { feePart: fee }), undefined),
    ).toEqual({ kind: 'waits_fee' })
  })

  it('MLOVER-05.1 "No category" on a row that is not a transfer waits on the category', () => {
    const t = row(3000, [part(GROCERIES, eur(3000))])
    const none = member(-1200, null)
    expect(splitOutcome(input(t, [member(-1800, HOUSEHOLD), none]), undefined)).toEqual({
      kind: 'waits_category',
      refs: [none.ref],
    })
  })

  it('MLOVER-05.1 a mapped category deleted since makes the group wait on it', () => {
    const gone = member(-1200, GARDEN)
    const resolve = (id: ShortId) => (id === GARDEN ? null : id)
    const t = row(3000, [part(GROCERIES, eur(3000))])
    expect(splitOutcome(input(t, [member(-1800, HOUSEHOLD), gone], { resolve }), undefined)).toEqual({
      kind: 'waits_category',
      refs: [gone.ref],
    })
  })

  it('MLOVER-05.5 a group of "No category" alone is no split onto any transfer: single with no category, no parts written', () => {
    const transfer = (category: ShortId | null) =>
      row(5000, [part(category, eur(5000))], { account_id__to: CASH })
    const members = () => [member(-3000, null), member(-2000, null)]
    for (const category of [null, OWN_MOVES]) {
      expect(splitOutcome(input(transfer(category), members()), undefined), String(category)).toEqual({
        kind: 'single',
        category_id: null,
      })
    }
    // Onto a transfer Pavel split himself it is still no split: nothing to wait on.
    const his = row(5000, [part(OWN_MOVES, eur(3000)), part(SAVINGS, eur(2000))], { account_id__to: CASH })
    expect(splitOutcome(input(his, members()), undefined)).toEqual({ kind: 'single', category_id: null })
  })

  it('MLOVER-05.5 a group of "No category" alone on a row that is not a transfer waits on its categories', () => {
    const t = row(5000, [part(GROCERIES, eur(5000))])
    const members = [member(-3000, null), member(-2000, null)]
    expect(splitOutcome(input(t, members), undefined)).toEqual({
      kind: 'waits_category',
      refs: members.map((m) => m.ref),
    })
  })

  it('MLOVER-06.3 a held split whose members all turn "No category" is rewritten as one part with none (R5); one he edited is no split (R6)', () => {
    const written: WrittenFields = {
      leg: REVOLUT,
      categories: [part(OWN_MOVES, eur(3000)), part(SAVINGS, eur(2000))],
    }
    const held = row(5000, written.categories!, { account_id__to: CASH })
    const members = () => [member(-3000, null), member(-2000, null)]
    expect(cents(partsOf(splitOutcome(input(held, members(), { written }), undefined), held))).toEqual([
      [null, 5000, 5000],
    ])
    const edited = row(5000, [part(OWN_MOVES, eur(2500)), part(SAVINGS, eur(2500))], {
      account_id__to: CASH,
    })
    expect(splitOutcome(input(edited, members(), { written }), undefined)).toEqual({
      kind: 'single',
      category_id: null,
    })
  })

  it("MLOVER-05.3 Keep mine chosen is as the default: his split stays", () => {
    const t = row(3000, [part(GROCERIES, eur(2000)), part(HOUSEHOLD, eur(1000))])
    expect(
      splitOutcome(input(t, [member(-1800, HOUSEHOLD), member(-1200, GARDEN)]), 'mine'),
    ).toEqual({ kind: 'waits_his_split' })
  })

  it("MLOVER-05.3 the bank's fee part is not his split: a row of one part and the fee takes the split", () => {
    const fee = part(FEES, eur(50))
    const t = row(3050, [part(GROCERIES, eur(3000)), fee])
    expect(
      splitOutcome(input(t, [member(-1800, HOUSEHOLD), member(-1250, GARDEN)], { feePart: fee }), undefined)
        .kind,
    ).toBe('parts')
  })

  it('MLOVER-06.3 R6 with members now of one category: no split, the category offered', () => {
    const written: WrittenFields = {
      leg: REVOLUT,
      categories: [part(HOUSEHOLD, eur(1800)), part(GARDEN, eur(1200))],
    }
    const t = row(3000, [part(HOUSEHOLD, eur(2000)), part(GARDEN, eur(1000))])
    expect(
      splitOutcome(input(t, [member(-1800, TOOLS), member(-1200, TOOLS)], { written }), undefined),
    ).toEqual({ kind: 'single', category_id: TOOLS })
  })

  it('MLOVER-06.5 two written categories merged into one since fold into one part and still hold', () => {
    const written: WrittenFields = {
      leg: REVOLUT,
      categories: [part(SNACKS, eur(1000)), part(DRINKS, eur(800)), part(GARDEN, eur(1200))],
    }
    // The merge folds the row's two parts into Food (`redirectParts`); the line's record keeps both.
    const merged = redirectParts(written.categories!, new Map([[SNACKS, FOOD], [DRINKS, FOOD]]))
    const t = row(3000, merged)
    expect(cents(t.categories)).toEqual([
      [FOOD, 1800, 1800],
      [GARDEN, 1200, 1200],
    ])
    const resolve = tagResolver([
      { id: SNACKS, merged_into_id: FOOD, deleted_at_utc: new Date('2026-11-12T10:00:00.000Z') },
      { id: DRINKS, merged_into_id: FOOD, deleted_at_utc: new Date('2026-11-12T10:00:00.000Z') },
      { id: FOOD, merged_into_id: null, deleted_at_utc: null },
    ])
    expect(partsHold(written, t, resolve, null)).toBe(true)
  })

  it('MLOVER-06.3 a bank rescale or fee split of 2 to 5 parts always holds; money moved between parts never does', () => {
    const random = seededRandom(7366)
    const cases = distinctCases()
    const ids = [HOUSEHOLD, GARDEN, TOOLS, SNACKS, DRINKS]
    let moves = 0
    for (let n = 0; n < 500; n++) {
      const amounts = Array.from({ length: random.int(2, 5) }, () => random.int(1, 50000))
      const total = amounts.reduce((a, b) => a + b, 0)
      const before = row(
        total,
        amounts.map((c, i) => part(ids[i]!, eur(c))),
      )
      const written: WrittenFields = { leg: REVOLUT, categories: before.categories }
      const rescaled = random.int(Math.ceil(total / 2), total * 2)
      const fee = random.int(1, Math.max(1, Math.floor(total / 10)))
      cases.add(`${amounts.join(',')}|${rescaled}|${fee}`)
      const scaled = { ...before, ...withSideAmount(before, 'from', eur(rescaled), null, null) }
      expect(partsHold(written, scaled, same, null), `${amounts} rescaled to ${rescaled}`).toBe(true)
      const split = { ...before, ...withSideAmount(before, 'from', eur(total), eur(fee), FEES) }
      const feePart = split.categories.find((c) => c.category_id === FEES)!
      expect(partsHold(written, split, same, feePart), `${amounts}, fee ${fee}`).toBe(true)
      const from = amounts.findIndex((a) => a >= 3)
      if (from === -1) continue
      const to = (from + random.int(1, amounts.length - 1)) % amounts.length
      const k = random.int(2, amounts[from]! - 1)
      const moved = amounts.map((a, i) => (i === from ? a - k : i === to ? a + k : a))
      const edited = row(
        total,
        moved.map((c, i) => part(ids[i]!, eur(c))),
      )
      expect(partsHold(written, edited, same, null), `${amounts}: ${k} moved`).toBe(false)
      moves += 1
    }
    expect(cases.count).toBeGreaterThan(490)
    expect(moves).toBeGreaterThan(490)
  })

  it('MLOVER-05.2 a group more than a cent off its leg on a first import is a matching error', () => {
    const t = row(3000, [part(GROCERIES, eur(3000))])
    expect(() =>
      splitOutcome(input(t, [member(-1800, HOUSEHOLD), member(-1300, GARDEN)]), undefined),
    ).toThrow(/units off its leg/)
  })

  it('MLOVER-06.3 partsHold: a line that wrote no parts holds; another category or one gone does not', () => {
    const t = row(3000, [part(HOUSEHOLD, eur(1800)), part(GARDEN, eur(1200))])
    expect(partsHold({ leg: REVOLUT }, t, same, null)).toBe(true)
    const other = { categories: [part(HOUSEHOLD, eur(1800)), part(TOOLS, eur(1200))] }
    expect(partsHold(other, t, same, null)).toBe(false)
    const fewer = { categories: [part(HOUSEHOLD, eur(3000))] }
    expect(partsHold(fewer, t, same, null)).toBe(false)
  })

  it('MLOVER-06.3 partsHold: a cent either way holds, two cents moved do not', () => {
    const written: WrittenFields = { categories: [part(HOUSEHOLD, eur(1800)), part(GARDEN, eur(1200)), part(TOOLS, eur(1000))] }
    const near = row(4000, [part(HOUSEHOLD, eur(1801)), part(GARDEN, eur(1199)), part(TOOLS, eur(1000))])
    expect(partsHold(written, near, same, null)).toBe(true)
    const moved = row(4000, [part(HOUSEHOLD, eur(1800)), part(GARDEN, eur(1202)), part(TOOLS, eur(998))])
    expect(partsHold(written, moved, same, null)).toBe(false)
  })
})

describe('two currencies, fees, merges and odd cents (test-writer)', () => {
  const USD_GAP = (cs: number) => usd(cs)

  it('MLOVER-05.2 S2 S4: the far side of a row with a fee part adds up exactly, odd cents on both sides', () => {
    // 30.51 EUR paid = 33.47 USD at the shop; the bank's part holds 0.51 EUR / 0.56 USD.
    const fee = part(FEES, eur(51), USD_GAP(56))
    const t = row(3051, [part(GROCERIES, eur(3000), USD_GAP(3291)), fee], { amount__to: USD_GAP(3347) })
    const members = [member(-1800, HOUSEHOLD), member(-701, GARDEN), member(-550, TOOLS)]
    const outcome = splitOutcome(input(t, members, { feePart: fee }), undefined)
    const parts = partsOf(outcome, t)
    expect(parts[parts.length - 1]).toBe(fee)
    expect(cents(parts.slice(0, 3)).map((p) => p[1])).toEqual([1749, 701, 550])
    // The far parts other than the fee part add up to the far total less the fee's far amount.
    const far = sumMoney(
      parts.slice(0, 3).map((p) => p.amount__to),
      'USD',
    )
    expect(far.value * 10 ** (2 - far.scale)).toBe(3291)
  })

  it('MLOVER-05.2 S2 S3: a cent off on a row with two currencies keeps both totals', () => {
    const t = row(1000, [part(GROCERIES, eur(1000), usd(3333))], { amount__to: usd(3333) })
    const outcome = splitOutcome(
      input(t, [member(-333, HOUSEHOLD), member(-333, GARDEN), member(-335, TOOLS)]),
      undefined,
    )
    partsOf(outcome, t)
    expect(outcome).toMatchObject({ highlight: true })
  })

  it('MLOVER-05.2 S2 S4: a member paying the fee in the fee category still leaves each side whole, far side included', () => {
    const fee = part(FEES, eur(51), usd(56))
    const t = row(3051, [part(GROCERIES, eur(3000), usd(3291)), fee], { amount__to: usd(3347) })
    const outcome = splitOutcome(
      input(t, [member(-1800, HOUSEHOLD), member(-1200, GARDEN), member(-51, FEES)], { feePart: fee }),
      undefined,
    )
    const parts = partsOf(outcome, t)
    expect(parts).toHaveLength(3)
    expect(parts.filter((p) => p.category_id === FEES)).toHaveLength(1)
  })

  it('MLOVER-05.2 S4: a fee that leaves exactly one cent on the largest part still builds, and sums', () => {
    const fee = part(FEES, eur(119))
    const t = row(200, [part(GROCERIES, eur(81)), fee])
    const outcome = splitOutcome(
      input(t, [member(-120, HOUSEHOLD), member(-80, GARDEN)], { feePart: fee }),
      undefined,
    )
    expect(cents(partsOf(outcome, t)).map((p) => p[1])).toEqual([1, 80, 119])
  })

  it('MLOVER-05.5 a split collapsing to one part through a merge is that one category, never a second part', () => {
    const resolve = tagResolver([
      { id: SNACKS, merged_into_id: FOOD, deleted_at_utc: new Date('2026-11-12T10:00:00.000Z') },
      { id: FOOD, merged_into_id: null, deleted_at_utc: null },
    ])
    const t = row(3000, [part(GROCERIES, eur(3000))])
    expect(
      splitOutcome(input(t, [member(-1800, SNACKS), member(-1200, FOOD)], { resolve }), undefined),
    ).toEqual({ kind: 'single', category_id: FOOD })
  })

  it('MLOVER-06.5 a held split whose members now merge into one category writes one part of the whole total', () => {
    const resolve = tagResolver([
      { id: SNACKS, merged_into_id: FOOD, deleted_at_utc: new Date('2026-11-12T10:00:00.000Z') },
      { id: FOOD, merged_into_id: null, deleted_at_utc: null },
    ])
    const t = row(3000, [part(HOUSEHOLD, eur(1800), usd(1800)), part(GARDEN, eur(1200), usd(1200))], {
      amount__to: usd(3000),
    })
    const written: WrittenFields = { leg: REVOLUT, categories: t.categories }
    const outcome = splitOutcome(
      input(t, [member(-1800, SNACKS), member(-1200, FOOD)], { written, resolve }),
      undefined,
    )
    expect(cents(partsOf(outcome, t))).toEqual([[FOOD, 3000, 3000]])
  })

  it('MLOVER-06.5 a merge chain Snacks → Food → Meals is followed to its end on both sides of "still holds"', () => {
    const MEALS = asShortId('catMeals0001')
    const gone = new Date('2026-11-12T10:00:00.000Z')
    const resolve = tagResolver([
      { id: SNACKS, merged_into_id: FOOD, deleted_at_utc: gone },
      { id: FOOD, merged_into_id: MEALS, deleted_at_utc: gone },
      { id: MEALS, merged_into_id: null, deleted_at_utc: null },
    ])
    const written: WrittenFields = {
      leg: REVOLUT,
      categories: [part(SNACKS, eur(1800)), part(GARDEN, eur(1200))],
    }
    expect(partsHold(written, row(3000, [part(MEALS, eur(1800)), part(GARDEN, eur(1200))]), resolve, null)).toBe(true)
    expect(partsHold(written, row(3000, [part(FOOD, eur(1800)), part(GARDEN, eur(1200))]), resolve, null)).toBe(true)
    // Moved by 2.00 onto the other part: not held, merged or not.
    expect(partsHold(written, row(3000, [part(MEALS, eur(2000)), part(GARDEN, eur(1000))]), resolve, null)).toBe(false)
  })

  it('MLOVER-06.5 the bank’s fee part in a category merged since is still left out of the comparison', () => {
    const OLD_FEES = asShortId('catOldFees01')
    const gone = new Date('2026-11-12T10:00:00.000Z')
    const resolve = tagResolver([
      { id: OLD_FEES, merged_into_id: FEES, deleted_at_utc: gone },
      { id: FEES, merged_into_id: null, deleted_at_utc: null },
    ])
    const written: WrittenFields = {
      leg: REVOLUT,
      categories: [part(HOUSEHOLD, eur(1800)), part(GARDEN, eur(1250))],
    }
    const t = row(3100, [part(HOUSEHOLD, eur(1800)), part(GARDEN, eur(1250)), part(FEES, eur(50))])
    expect(partsHold(written, t, resolve, part(OLD_FEES, eur(50)))).toBe(true)
    expect(partsHold(written, t, resolve, null)).toBe(false)
  })

  it('MLOVER-06.3 a rescale of a row of two currencies holds on both sides; one far part moved does not', () => {
    const before = row(3000, [part(HOUSEHOLD, eur(1800), usd(1980)), part(GARDEN, eur(1200), usd(1320))], {
      amount__to: usd(3300),
    })
    const written: WrittenFields = { leg: REVOLUT, categories: before.categories }
    expect(partsHold(written, before, same, null)).toBe(true)
    const moved = row(3000, [part(HOUSEHOLD, eur(1800), usd(2180)), part(GARDEN, eur(1200), usd(1120))], {
      amount__to: usd(3300),
    })
    expect(partsHold(written, moved, same, null)).toBe(false)
  })

  it('MLOVER-05.2 S4: a member in the fee category through a merge that is not exactly the fee waits', () => {
    const OLD_FEES = asShortId('catOldFees01')
    const resolve = tagResolver([
      { id: OLD_FEES, merged_into_id: FEES, deleted_at_utc: new Date('2026-11-12T10:00:00.000Z') },
      { id: FEES, merged_into_id: null, deleted_at_utc: null },
    ])
    const fee = part(OLD_FEES, eur(50))
    const t = row(3050, [part(GROCERIES, eur(3000)), fee])
    expect(
      splitOutcome(
        input(t, [member(-3000, HOUSEHOLD), member(-60, FEES)], { feePart: fee, feeCategory: null, resolve }),
        undefined,
      ),
    ).toEqual({ kind: 'waits_fee' })
  })
})
