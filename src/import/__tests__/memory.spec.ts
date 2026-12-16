import { describe, it, expect } from 'vitest'
import { moneyAmount, type MoneyAmount } from '@/db/MoneyAmount'
import { localMoment } from '@/db/LocalMoment'
import { asShortId, type ShortId } from '@/db/shortId'
import { asUuid } from '@/db/uuid'
import type {
  Account,
  ImportLine,
  ImportRule,
  ImportRulePattern,
  ImportRuleOutcome,
  Tag,
  TagDetailValues,
  Transaction,
} from '@/db/types'
import type { ImportExample } from '@/db/repositories/ImportLinesRepository'
import { DEFAULT_TOLERANCES } from '../tolerances'
import { textMatch } from '../textMatch'
import {
  guessLine,
  guessMerchant,
  mainCategory,
  type MemoryContext,
  type MemoryLine,
} from '../memory'
import { kindOf } from '../revolutCsv'

const D = new Date('2026-01-01T00:00:00.000Z')
const sid = (s: string) => asShortId(s.padEnd(12, '_'))
const ACCOUNT = sid('acc-main')
const OTHER = sid('acc-other')
const FOOD = sid('cat-food')
const HOUSEHOLD = sid('cat-house')
const MOBILE = sid('cat-mobile')
const MUSIC = sid('cat-music')
const ELECTRONICS = sid('cat-electr')
const BOOKS = sid('cat-books')
const REWE = sid('mer-rewe')
const AMAZON = sid('mer-amazon')
const eur = (v: number): MoneyAmount => moneyAmount(Math.round(v * 100), 2, 'EUR')
let n = 0

function tag(id: ShortId, kind: Tag['kind'], name: string, over: Partial<Tag> = {}): Tag {
  return {
    id,
    kind,
    name,
    parent_id: null,
    moved_at_utc: D,
    description: null,
    synonyms: [],
    retired_names: [],
    colour: null,
    icon: null,
    is_income: null,
    merged_into_id: null,
    archived_at_utc: null,
    created_at_utc: D,
    updated_at_utc: D,
    deleted_at_utc: null,
    ...over,
  }
}
function account(id: ShortId, over: Partial<Account> = {}): Account {
  return {
    id,
    name: id,
    balance: eur(0),
    is_cash: false,
    tags: [],
    colour: '#000',
    icon: { kind: 'emoji', value: 'x' } as never,
    grouping_id: null,
    sort_order: 0,
    archived_at_utc: null,
    created_at_utc: D,
    updated_at_utc: D,
    deleted_at_utc: null,
    ...over,
  }
}
const details = (over: Partial<TagDetailValues> = {}): TagDetailValues => ({
  address: null,
  position: null,
  merchant_id: null,
  radius_metres: null,
  auto_match: null,
  is_online: null,
  default_category_id: null,
  start_date: null,
  end_date: null,
  currency: null,
  ...over,
})

const TAGS = [
  tag(FOOD, 'category', 'Food'),
  tag(HOUSEHOLD, 'category', 'Household'),
  tag(MOBILE, 'category', 'Mobile phone'),
  tag(MUSIC, 'category', 'Music'),
  tag(ELECTRONICS, 'category', 'Electronics'),
  tag(BOOKS, 'category', 'Books'),
]

interface Ex {
  day: string
  text?: string
  amount?: number
  category?: ShortId
  account?: ShortId
  source?: string
  kind?: string
  merchant?: ShortId | null
  to?: ShortId
  deletedTx?: boolean
  /** The line was kept as an exception (STAGE-04.18): the decision log says so. */
  exception?: boolean
}
function example(e: Ex): ImportExample {
  n += 1
  const account = e.account ?? ACCOUNT
  const amount = e.amount ?? -10
  const at = new Date(`${e.day}T10:00:00.000Z`)
  const to = e.to ?? null
  const tx: Transaction = {
    id: asUuid(`0194a000-0000-7000-8000-${String(n).padStart(12, '0')}`),
    account_id__from: amount < 0 || to ? account : null,
    account_id__to: to ?? (amount > 0 ? account : null),
    amount__from: eur(Math.abs(amount)),
    amount__to: eur(Math.abs(amount)),
    transaction_at: localMoment(at.toISOString().replace('Z', '+00:00'), 'Europe/Berlin'),
    transaction_at_source: 'bank',
    date_override: null,
    tags: [],
    categories: e.category
      ? [
          {
            category_id: e.category,
            amount__from: eur(Math.abs(amount)),
            amount__to: eur(Math.abs(amount)),
          },
        ]
      : [],
    merchant_id: e.merchant ?? null,
    location_lat: null,
    location_lon: null,
    location_id: null,
    journey_id: null,
    description__user: null,
    description__auto: null,
    created_at_utc: D,
    updated_at_utc: D,
    deleted_at_utc: e.deletedTx ? D : null,
  }
  const l: ImportLine = {
    id: asUuid(`0194b000-0000-7000-8000-${String(n).padStart(12, '0')}`),
    source: e.source ?? 'revolut-csv',
    account_id: account,
    line_key: `k${n}`,
    occurrence: 1,
    line_at_utc: at,
    state: 'imported',
    replaced_by: null,
    transaction_id: tx.id,
    text_match: textMatch(e.text ?? 'Shop'),
    kind: e.kind ?? 'card_payment',
    raw: {},
    written: null,
    decision: e.exception ? { records: [], exception: true } : null,
    created_at_utc: D,
    updated_at_utc: D,
    deleted_at_utc: null,
  }
  return { line: l, transaction: tx }
}

function rule(
  pattern: Partial<Extract<ImportRulePattern, { type: 'text' }>>,
  outcome: ImportRuleOutcome,
  over: Partial<ImportRule> = {},
): ImportRule {
  n += 1
  return {
    id: asUuid(`0194c000-0000-7000-8000-${String(n).padStart(12, '0')}`),
    source: null,
    account_id: null,
    pattern: { type: 'text', text: 'shop', prefix: false, kind: null, sign: null, ...pattern },
    outcome,
    created_at_utc: D,
    updated_at_utc: D,
    deleted_at_utc: null,
    ...over,
  }
}

const LINE: MemoryLine = {
  ref: 'r1',
  source: 'revolut-csv',
  account_id: ACCOUNT,
  kind: 'card_payment',
  amount: eur(-10),
  text: 'Shop',
  text_match: 'shop',
  at: new Date('2026-03-01T10:00:00.000Z'),
  reference: null,
}
const ctx = (over: Partial<MemoryContext> = {}): MemoryContext => ({
  rules: [],
  examples: [],
  tags: TAGS,
  details: new Map(),
  accounts: [account(ACCOUNT), account(OTHER)],
  refundable: [],
  tolerances: DEFAULT_TOLERANCES,
  ...over,
})
const days = (count: number, from = 1) =>
  Array.from({ length: count }, (_, i) => `2026-02-${String(from + i).padStart(2, '0')}`)

describe('guessLine: rules', () => {
  it('a rule beats the examples', () => {
    const r = rule({}, { category_id: BOOKS })
    const g = guessLine(
      LINE,
      ctx({ rules: [r], examples: days(5).map((day) => example({ day, category: FOOD })) }),
    )
    expect(g.category).toEqual({ value: BOOKS, source: { kind: 'rule', rule_id: r.id } })
  })
  it('an account rule beats a rule for any account', () => {
    const any = rule({}, { category_id: BOOKS })
    const mine = rule({}, { category_id: MUSIC }, { account_id: ACCOUNT })
    expect(guessLine(LINE, ctx({ rules: [any, mine] })).category?.value).toBe(MUSIC)
    expect(guessLine(LINE, ctx({ rules: [mine, any] })).category?.value).toBe(MUSIC)
  })
  it('skips a rule naming a deleted tag, and a deleted rule', () => {
    const dead = rule({}, { category_id: BOOKS })
    const gone = rule({}, { category_id: MUSIC }, { deleted_at_utc: D })
    const tags = TAGS.map((t) => (t.id === BOOKS ? { ...t, deleted_at_utc: D } : t))
    expect(guessLine(LINE, ctx({ rules: [dead, gone], tags })).category).toBeNull()
  })
  it('a prefix rule matches the start of the text, an exact one only the whole', () => {
    const prefix = rule({ text: 'sho', prefix: true }, { category_id: BOOKS })
    const exact = rule({ text: 'sho' }, { category_id: MUSIC })
    expect(guessLine(LINE, ctx({ rules: [exact] })).category).toBeNull()
    expect(guessLine(LINE, ctx({ rules: [prefix] })).category?.value).toBe(BOOKS)
  })
  it('a rule for the other sign or kind does not apply', () => {
    expect(
      guessLine(LINE, ctx({ rules: [rule({ sign: 1 }, { category_id: BOOKS })] })).category,
    ).toBeNull()
    expect(
      guessLine(LINE, ctx({ rules: [rule({ kind: 'atm' }, { category_id: BOOKS })] })).category,
    ).toBeNull()
  })
  it('a rule gives the other account of a transfer', () => {
    const r = rule({}, { other_account_id: OTHER })
    expect(guessLine(LINE, ctx({ rules: [r] })).other_account.value).toBe(OTHER)
  })
})

describe('guessLine: examples', () => {
  const category = (day: string, c: ShortId, extra: Partial<Ex> = {}) =>
    example({ day, category: c, ...extra })

  it('a year of Food is not undone by one Household', () => {
    const examples = [...days(9).map((d) => category(d, FOOD)), category('2026-02-20', HOUSEHOLD)]
    const g = guessLine(LINE, ctx({ examples }))
    expect(g.category?.value).toBe(FOOD)
    expect(g.category?.source).toEqual({
      kind: 'examples',
      count: 10,
      agreeing: 9,
      streak: false,
      line_ids: examples.map((e) => e.line.id),
    })
  })
  it('the last 3 in a row decide', () => {
    const examples = [
      ...days(7).map((d) => category(d, FOOD)),
      ...days(3, 10).map((d) => category(d, HOUSEHOLD)),
    ]
    const g = guessLine(LINE, ctx({ examples }))
    expect(g.category?.value).toBe(HOUSEHOLD)
    expect(g.category?.source).toMatchObject({ kind: 'examples', streak: true, agreeing: 3 })
  })
  it('a tie goes to the newer outcome', () => {
    // Weights from the newest: 10, 9, 8, 7. Food 10 + 7 and Household 9 + 8 are equal, and Food's newest line is newer.
    const examples = [
      category('2026-02-01', FOOD),
      category('2026-02-02', HOUSEHOLD),
      category('2026-02-03', HOUSEHOLD),
      category('2026-02-04', FOOD),
    ]
    expect(guessLine(LINE, ctx({ examples })).category?.value).toBe(FOOD)
    const swapped = [
      category('2026-02-01', HOUSEHOLD),
      category('2026-02-02', FOOD),
      category('2026-02-03', FOOD),
      category('2026-02-04', HOUSEHOLD),
    ]
    expect(guessLine(LINE, ctx({ examples: swapped })).category?.value).toBe(HOUSEHOLD)
  })
  it('only the last 10 count', () => {
    const examples = [
      ...days(3).map((d) => category(d, HOUSEHOLD)),
      ...days(10, 5).map((d) => category(d, FOOD)),
    ]
    const g = guessLine(LINE, ctx({ examples }))
    expect(g.category?.source).toMatchObject({ count: 10, agreeing: 10 })
    expect(g.category?.value).toBe(FOOD)
  })
  it('the exact amount is the most alike', () => {
    const l = { ...LINE, text: 'PayPal', text_match: 'paypal', amount: eur(-24.91) }
    const examples = [
      example({ day: '2026-02-01', text: 'PayPal', amount: -24.91, category: MOBILE }),
      ...days(5, 5).map((day) => example({ day, text: 'PayPal', amount: -9.99, category: MUSIC })),
    ]
    expect(guessLine(l, ctx({ examples })).category?.value).toBe(MOBILE)
  })
  it('an example on the same account beats more examples elsewhere', () => {
    const examples = [
      category('2026-02-01', BOOKS),
      ...days(5, 5).map((d) => category(d, FOOD, { account: OTHER })),
    ]
    expect(guessLine(LINE, ctx({ examples })).category?.value).toBe(BOOKS)
  })
  it('reads what the transaction says now, and leaves out deleted ones', () => {
    const examples = [
      category('2026-02-01', FOOD, { deletedTx: true }),
      category('2026-02-02', FOOD, { deletedTx: true }),
      category('2026-02-03', HOUSEHOLD),
    ]
    const g = guessLine(LINE, ctx({ examples }))
    expect(g.category?.value).toBe(HOUSEHOLD)
    expect(g.category?.source).toMatchObject({ count: 1, agreeing: 1 })
  })
  it('ignores lines at or after the line', () => {
    const examples = [category('2026-03-01', FOOD), category('2026-04-01', FOOD)]
    expect(guessLine(LINE, ctx({ examples })).category).toBeNull()
  })
  it('the merchant of a name brings its other lines in', () => {
    const tags = [...TAGS, tag(REWE, 'merchant', 'Rewe')]
    const examples = days(3).map((d) =>
      example({ day: d, text: 'REWE Markt 42', category: FOOD, merchant: REWE }),
    )
    const l = { ...LINE, text: 'Rewe', text_match: 'rewe' }
    const g = guessLine(l, ctx({ tags, examples }))
    expect(g.merchant).toEqual({
      value: REWE,
      source: {
        kind: 'examples',
        count: 3,
        agreeing: 3,
        streak: true,
        line_ids: examples.map((e) => e.line.id),
      },
    })
    expect(g.category?.value).toBe(FOOD)
  })
  it('counts the whole sample, even where a line has no category to give', () => {
    const bare = (day: string) => example({ day })
    const examples = [
      ...days(4).map((d) => category(d, FOOD)),
      bare('2026-02-10'),
      bare('2026-02-11'),
    ]
    const g = guessLine(LINE, ctx({ examples }))
    expect(g.category?.value).toBe(FOOD)
    expect(g.category?.source).toMatchObject({ count: 6, agreeing: 4 })
    expect(g.category?.source.kind === 'examples' && g.category.source.line_ids).toHaveLength(6)
  })
  it('reads its numbers from the tolerances', () => {
    const examples = days(5).map((d) => category(d, FOOD))
    const tolerances = {
      ...DEFAULT_TOLERANCES,
      memory: { ...DEFAULT_TOLERANCES.memory, sample: 2 },
    }
    expect(guessLine(LINE, ctx({ examples, tolerances })).category?.source).toMatchObject({
      count: 2,
    })
  })
  it('decides the other account of a transfer', () => {
    const examples = days(3).map((d) =>
      example({ day: d, amount: -50, to: OTHER, kind: 'transfer' }),
    )
    const l = { ...LINE, kind: 'transfer' as const, amount: eur(-50) }
    expect(guessLine(l, ctx({ examples })).other_account.value).toBe(OTHER)
  })
})

describe('guessLine: examples and kept-out tags', () => {
  const archived = D
  it('MATCH-14.5 an archived merchant in earlier examples gives no merchant guess', () => {
    const tags = [...TAGS, tag(REWE, 'merchant', 'Rewe', { archived_at_utc: archived })]
    const examples = days(3).map((d) => example({ day: d, category: FOOD, merchant: REWE }))
    expect(guessLine(LINE, ctx({ tags, examples })).merchant.value).toBeNull()
  })
  it('MATCH-14.5 an archived category gives no category guess', () => {
    const tags = [
      tag(FOOD, 'category', 'Food', { archived_at_utc: archived }),
      ...TAGS.filter((t) => t.id !== FOOD),
    ]
    const examples = days(3).map((d) => example({ day: d, category: FOOD }))
    expect(guessLine(LINE, ctx({ tags, examples })).category).toBeNull()
  })
  it('MATCH-14.11 a merchant with automatic matching off is not guessed from examples', () => {
    const tags = [...TAGS, tag(REWE, 'merchant', 'Rewe')]
    const examples = days(3).map((d) => example({ day: d, category: FOOD, merchant: REWE }))
    const d = new Map([[REWE, details({ auto_match: false })]])
    expect(guessLine(LINE, ctx({ tags, examples, details: d })).merchant.value).toBeNull()
    // With matching on, the same examples do give it.
    expect(guessLine(LINE, ctx({ tags, examples })).merchant.value).toBe(REWE)
  })
  it('a rule outcome naming an archived tag behaves as before', () => {
    const tags = [
      tag(FOOD, 'category', 'Food', { archived_at_utc: archived }),
      tag(REWE, 'merchant', 'Rewe', { archived_at_utc: archived }),
      ...TAGS.filter((t) => t.id !== FOOD),
    ]
    const r = rule({}, { merchant_id: REWE, category_id: FOOD })
    const g = guessLine(LINE, ctx({ tags, rules: [r] }))
    expect(g.merchant.value).toBe(REWE)
    expect(g.category?.value).toBe(FOOD)
  })
})

describe('guessLine: kept-out tags beside others', () => {
  it('MATCH-14.5 examples of an archived category do not outvote a live one', () => {
    const tags = [
      tag(FOOD, 'category', 'Food', { archived_at_utc: D }),
      ...TAGS.filter((t) => t.id !== FOOD),
    ]
    const examples = [
      ...days(3).map((d) => example({ day: d, category: FOOD })),
      ...days(2, 10).map((d) => example({ day: d, category: HOUSEHOLD })),
    ]
    const g = guessLine(LINE, ctx({ tags, examples }))
    expect(g.category?.value).not.toBe(FOOD)
  })
  it('MATCH-14.11 examples of a merchant kept out do not outvote a live merchant', () => {
    const tags = [...TAGS, tag(REWE, 'merchant', 'Rewe'), tag(AMAZON, 'merchant', 'Amazon')]
    const examples = [
      ...days(3).map((d) => example({ day: d, category: FOOD, merchant: REWE })),
      ...days(2, 10).map((d) => example({ day: d, category: FOOD, merchant: AMAZON })),
    ]
    const d = new Map([[REWE, details({ auto_match: false })]])
    expect(guessLine(LINE, ctx({ tags, examples, details: d })).merchant.value).toBe(AMAZON)
  })
  it('MATCH-14.5 MATCH-14.11 examples of an archived merchant do not vote, so a live one wins', () => {
    const tags = [
      ...TAGS,
      tag(REWE, 'merchant', 'Rewe', { archived_at_utc: D }),
      tag(AMAZON, 'merchant', 'Amazon'),
    ]
    const examples = [
      ...days(3).map((d) => example({ day: d, category: FOOD, merchant: REWE })),
      ...days(2, 10).map((d) => example({ day: d, category: FOOD, merchant: AMAZON })),
    ]
    expect(guessLine(LINE, ctx({ tags, examples })).merchant.value).toBe(AMAZON)
  })
  it('MATCH-14.5 a deleted merchant in earlier examples still gives no merchant guess', () => {
    const tags = [...TAGS, tag(REWE, 'merchant', 'Rewe', { deleted_at_utc: D })]
    const examples = days(3).map((d) => example({ day: d, category: FOOD, merchant: REWE }))
    expect(guessLine(LINE, ctx({ tags, examples })).merchant.value).toBeNull()
  })
  it('MATCH-14.5 a merchant default category that is archived behaves as before', () => {
    const tags = [
      ...TAGS.filter((t) => t.id !== FOOD),
      tag(FOOD, 'category', 'Food', { archived_at_utc: D }),
      tag(REWE, 'merchant', 'Rewe'),
    ]
    const d = new Map([[REWE, details({ default_category_id: FOOD })]])
    const l = { ...LINE, text: 'Rewe', text_match: 'rewe' }
    const g = guessLine(l, ctx({ tags, details: d }))
    expect(g.merchant.value).toBe(REWE)
    expect(g.category?.value).toBe(FOOD)
  })
})

describe('merchant names', () => {
  const tags = [
    ...TAGS,
    tag(REWE, 'merchant', 'Rewe', { synonyms: ['Rewe Markt'] }),
    tag(AMAZON, 'merchant', 'Amazon', { retired_names: ['Amzn'] }),
  ]
  const l = (text: string): MemoryLine => ({ ...LINE, text, text_match: textMatch(text) })

  it('finds a merchant by a synonym, and its default category', () => {
    const d = new Map([[REWE, details({ default_category_id: FOOD })]])
    const g = guessLine(l('REWE MARKT*Berlin'), ctx({ tags, details: d }))
    expect(g.merchant).toEqual({
      value: REWE,
      source: { kind: 'merchant_name', merchant_id: REWE },
    })
    expect(g.category).toEqual({
      value: FOOD,
      source: { kind: 'merchant_default', merchant_id: REWE },
    })
    expect(g.new_merchant).toBeNull()
  })
  it('finds a merchant by a merged name', () => {
    const merged = tag(sid('mer-old'), 'merchant', 'Amazon Prime', {
      merged_into_id: AMAZON,
      deleted_at_utc: D,
    })
    expect(guessLine(l('Amazon Prime 123'), ctx({ tags: [...tags, merged] })).merchant.value).toBe(
      AMAZON,
    )
    expect(guessLine(l('Amzn'), ctx({ tags })).merchant.value).toBe(AMAZON)
  })
  it('the merchant step alone gives a rule, then a merchant name', () => {
    const r = rule({ text: 'rewe' }, { merchant_id: AMAZON })
    expect(guessMerchant(l('Rewe'), ctx({ tags, rules: [r] }))).toEqual({
      value: AMAZON,
      source: { kind: 'rule', rule_id: r.id },
    })
    expect(guessMerchant(l('Rewe'), ctx({ tags }))).toEqual({
      value: REWE,
      source: { kind: 'merchant_name', merchant_id: REWE },
    })
    expect(guessMerchant(l('Unknown'), ctx({ tags }))).toBeNull()
  })
  it('skips a merchant whose auto match is off, and offers no new one of that name', () => {
    const d = new Map([[REWE, details({ auto_match: false })]])
    const g = guessLine(l('Rewe'), ctx({ tags, details: d }))
    expect(g.merchant.value).toBeNull()
    expect(g.new_merchant).toBeNull()
  })
  it('a name that only starts the same is no match, and a new merchant is offered', () => {
    const g = guessLine(l('Rewe City*Köln 12'), ctx({ tags }))
    expect(g.merchant.value).toBeNull()
    expect(g.new_merchant).toBe('Rewe City')
  })
  it('a rule that says no merchant offers no new one', () => {
    const r = rule({ text: 'nahkauf' }, { merchant_id: null })
    const g = guessLine(l('Nahkauf'), ctx({ tags, rules: [r] }))
    expect(g.merchant).toEqual({ value: null, source: { kind: 'rule', rule_id: r.id } })
    expect(g.new_merchant).toBeNull()
  })
  it('two merchants of one name: the lower id wins whatever the order', () => {
    const a = tag(sid('mer-a'), 'merchant', 'Spar')
    const b = tag(sid('mer-b'), 'merchant', 'Spar')
    expect(guessLine(l('Spar'), ctx({ tags: [...TAGS, b, a] })).merchant.value).toBe(a.id)
    expect(guessLine(l('Spar'), ctx({ tags: [...TAGS, a, b] })).merchant.value).toBe(a.id)
  })
  it('nothing known leaves the category empty', () => {
    const g = guessLine(l('Nahkauf'), ctx({ tags }))
    expect(g.category).toBeNull()
    expect(g.merchant.value).toBeNull()
  })
  it('offers a new merchant for an unknown shop, but not for a transfer', () => {
    expect(guessLine(l('Nahkauf*Köln'), ctx({ tags })).new_merchant).toBe('Nahkauf')
    expect(guessLine({ ...l('Nahkauf'), kind: 'transfer' }, ctx({ tags })).new_merchant).toBeNull()
  })
})

describe('refunds', () => {
  const tags = [...TAGS, tag(AMAZON, 'merchant', 'Amazon')]
  const payment = (day: string, amount: number, category: ShortId, extra: Partial<Ex> = {}) =>
    example({ day, text: 'Amazon', amount, category, merchant: AMAZON, ...extra }).transaction
  const refund: MemoryLine = {
    ...LINE,
    kind: 'card_refund',
    amount: eur(20),
    text: 'Amazon',
    text_match: 'amazon',
    at: new Date('2026-11-30T10:00:00.000Z'),
  }

  it('takes the category of a payment of exactly its amount within 90 days', () => {
    const refundable = [payment('2026-11-07', -20, ELECTRONICS), payment('2026-11-20', -35, BOOKS)]
    const g = guessLine(refund, ctx({ tags, refundable }))
    expect(g.category).toEqual({
      value: ELECTRONICS,
      source: { kind: 'refunded', transaction_id: refundable[0]!.id },
    })
  })
  it('does not reach back beyond the window', () => {
    const refundable = [payment('2026-08-01', -20, ELECTRONICS)]
    expect(guessLine(refund, ctx({ tags, refundable })).category).toBeNull()
  })
  it('takes the newest of two payments of that amount', () => {
    const refundable = [payment('2026-10-01', -20, BOOKS), payment('2026-11-07', -20, ELECTRONICS)]
    expect(guessLine(refund, ctx({ tags, refundable })).category?.value).toBe(ELECTRONICS)
  })
  it('the same reference comes first', () => {
    const tied = { ...payment('2026-06-01', -35, BOOKS), description__auto: { reference: 'ref-1' } }
    const refundable = [payment('2026-11-07', -20, ELECTRONICS), tied]
    const g = guessLine({ ...refund, reference: 'ref-1' }, ctx({ tags, refundable }))
    expect(g.category?.value).toBe(BOOKS)
  })
  it('the same bank text is enough when the payment has no merchant', () => {
    const paid = example({
      day: '2026-11-07',
      text: 'Mystery Shop',
      amount: -20,
      category: ELECTRONICS,
    })
    const other = example({ day: '2026-11-08', text: 'Other Shop', amount: -20, category: BOOKS })
    const l = { ...refund, text: 'Mystery Shop', text_match: 'mystery shop' }
    const g = guessLine(
      l,
      ctx({ tags, examples: [paid, other], refundable: [paid.transaction, other.transaction] }),
    )
    expect(g.category).toEqual({
      value: ELECTRONICS,
      source: { kind: 'refunded', transaction_id: paid.transaction.id },
    })
  })
  it('a payment on another account is no match', () => {
    const refundable = [payment('2026-11-07', -20, ELECTRONICS, { account: OTHER })]
    expect(guessLine(refund, ctx({ tags, refundable })).category).toBeNull()
  })
  it("STMT-04.14 a Rev Payment Refund takes its payment's category and a merchant from its name, as a Card Refund does", () => {
    const refundable = [payment('2026-11-07', -20, ELECTRONICS)]
    const revRefund = { ...refund, kind: kindOf('Rev Payment Refund', 'Amazon') }
    expect(guessLine(revRefund, ctx({ tags, refundable })).category).toEqual({
      value: ELECTRONICS,
      source: { kind: 'refunded', transaction_id: refundable[0]!.id },
    })
    const unknownShop = { ...revRefund, text: 'Nahkauf*Köln', text_match: textMatch('Nahkauf*Köln') }
    expect(guessLine(unknownShop, ctx({ tags })).new_merchant).toBe('Nahkauf')
    // A Rev Payment is offered a merchant from its name like a card payment.
    const revPayment = { ...unknownShop, kind: kindOf('Rev Payment', 'Nahkauf*Köln') }
    expect(guessLine(revPayment, ctx({ tags })).new_merchant).toBe('Nahkauf')
  })
})

describe('mainCategory', () => {
  it('is none when the biggest part has no category, never the fee beside it (MTKR-291)', () => {
    // An ATM withdrawal: no category 100.00 € moved, Bank fees 2.00 € on the paying side.
    const fees = sid('fees')
    const atm = {
      categories: [
        { category_id: null, amount__from: eur(100), amount__to: eur(100) },
        { category_id: fees, amount__from: eur(2), amount__to: eur(0) },
      ],
    } as unknown as Transaction
    expect(mainCategory(atm)).toBeNull()
  })
})

describe('guessLine: a move with no category (MTKR-291)', () => {
  const MOVE: MemoryLine = {
    ...LINE,
    kind: 'transfer',
    amount: eur(-50),
    text: 'To EUR Trip fund',
    text_match: 'to eur trip fund',
  }
  /** An earlier move of the text into OTHER, in `category`, or with no category at all. */
  const move = (day: string, category: ShortId | null) => {
    const e = example({ day, amount: -50, to: OTHER, kind: 'transfer', text: 'To EUR Trip fund' })
    e.transaction.categories = [
      { category_id: category, amount__from: eur(50), amount__to: eur(50) },
    ]
    return e
  }

  it('MATCH-08.5 an earlier move whose transaction has no category votes for none', () => {
    // Weights from the newest: none 7 + 8 + 9 against Household 10.
    const examples = [
      move('2026-02-01', null),
      move('2026-02-02', null),
      move('2026-02-03', null),
      move('2026-02-04', HOUSEHOLD),
    ]
    const g = guessLine(MOVE, ctx({ examples }))
    expect(g.category).toMatchObject({
      value: null,
      source: { kind: 'examples', count: 4, agreeing: 3, streak: false },
    })
  })

  it('MATCH-08.5 moves mostly filed under a category still take it', () => {
    const examples = [
      move('2026-02-01', HOUSEHOLD),
      move('2026-02-02', null),
      move('2026-02-03', HOUSEHOLD),
      move('2026-02-04', HOUSEHOLD),
    ]
    expect(guessLine(MOVE, ctx({ examples })).category?.value).toBe(HOUSEHOLD)
  })

  it('MATCH-08.5 MATCH-14.5 a deleted category in earlier moves still casts no vote, so it is no vote for none', () => {
    const tags = TAGS.map((t) => (t.id === BOOKS ? { ...t, deleted_at_utc: D } : t))
    const examples = [
      move('2026-02-01', BOOKS),
      move('2026-02-02', BOOKS),
      move('2026-02-03', BOOKS),
      move('2026-02-04', HOUSEHOLD),
    ]
    expect(guessLine(MOVE, ctx({ tags, examples })).category?.value).toBe(HOUSEHOLD)
  })

  it("MATCH-08.5 a vote for none is the memory's answer: the merchant's default category does not replace it", () => {
    const byMerchant = new Map([[REWE, details({ default_category_id: FOOD })]])
    const examples = [1, 2, 3].map((d) => {
      const e = move(`2026-02-0${d}`, null)
      e.transaction.merchant_id = REWE
      return e
    })
    const tags = [...TAGS, tag(REWE, 'merchant', 'Rewe')]
    const g = guessLine(MOVE, ctx({ tags, examples, details: byMerchant }))
    expect(g.merchant.value).toBe(REWE)
    expect(g.category).toMatchObject({ value: null, source: { kind: 'examples' } })
  })
})

describe('guessLine: lines kept as an exception', () => {
  it('STAGE-04.18 an exception line is no example by text, an ordinary one still is', () => {
    const examples = [
      example({ day: '2026-02-01', category: FOOD }),
      ...days(3, 2).map((d) => example({ day: d, category: HOUSEHOLD, exception: true })),
    ]
    const g = guessLine(LINE, ctx({ examples }))
    expect(g.category?.value).toBe(FOOD)
    expect(g.category?.source).toMatchObject({ kind: 'examples', count: 1, agreeing: 1 })
    const only = guessLine(
      LINE,
      ctx({ examples: days(3).map((d) => example({ day: d, category: FOOD, exception: true })) }),
    )
    expect(only.category).toBeNull()
  })
  it('STAGE-04.18 an exception line is no example by merchant, an ordinary one still is', () => {
    const tags = [...TAGS, tag(REWE, 'merchant', 'Rewe')]
    const l = { ...LINE, text: 'Rewe', text_match: 'rewe' }
    const make = (exception: boolean) =>
      days(3).map((d) =>
        example({ day: d, text: 'REWE Markt 42', category: FOOD, merchant: REWE, exception }),
      )
    expect(guessLine(l, ctx({ tags, examples: make(false) })).merchant.value).toBe(REWE)
    const g = guessLine(l, ctx({ tags, examples: make(true) }))
    expect(g.category).toBeNull()
    expect(g.merchant.source).not.toMatchObject({ kind: 'examples' })
  })
  it('STAGE-04.18 an exception payment is not the payment a refund gives back', () => {
    const tags = [...TAGS, tag(AMAZON, 'merchant', 'Amazon')]
    const refund: MemoryLine = {
      ...LINE,
      kind: 'card_refund',
      amount: eur(20),
      text: 'Amazon',
      text_match: 'amazon',
      at: new Date('2026-11-30T10:00:00.000Z'),
    }
    const paid = (exception: boolean) =>
      example({
        day: '2026-11-07',
        text: 'Amazon',
        amount: -20,
        category: ELECTRONICS,
        merchant: AMAZON,
        exception,
      })
    const normal = paid(false)
    expect(
      guessLine(
        refund,
        ctx({ tags, examples: [normal], refundable: [normal.transaction] }),
      ).category,
    ).toMatchObject({ value: ELECTRONICS, source: { kind: 'refunded' } })
    const odd = paid(true)
    expect(
      guessLine(refund, ctx({ tags, examples: [odd], refundable: [odd.transaction] })).category,
    ).toBeNull()
  })
  it('STAGE-04.18 an exception payment tied to a refund by its reference is no match, whatever its text', () => {
    const refund: MemoryLine = {
      ...LINE,
      kind: 'card_refund',
      amount: eur(20),
      text: 'Refund Zalando',
      text_match: 'refund zalando',
      at: new Date('2026-11-30T10:00:00.000Z'),
      reference: 'REF1',
    }
    const paid = example({ day: '2026-11-07', text: 'Zalando Berlin', amount: -20, category: BOOKS })
    const tied = { ...paid.transaction, description__auto: { reference: 'REF1' } }
    // Its text and merchant are in no example of the review: only the exception ids say so.
    expect(guessLine(refund, ctx({ refundable: [tied] })).category?.value).toBe(BOOKS)
    expect(
      guessLine(refund, ctx({ refundable: [tied], excepted: new Set([tied.id]) })).category,
    ).toBeNull()
  })
})
