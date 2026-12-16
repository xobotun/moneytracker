import { describe, it, expect } from 'vitest'
import { moneyAmount, type MoneyAmount } from '@/db/MoneyAmount'
import { localMoment } from '@/db/LocalMoment'
import { asShortId, type ShortId } from '@/db/shortId'
import { asUuid } from '@/db/uuid'
import type {
  Account,
  ImportLine,
  ImportRule,
  ImportRuleOutcome,
  Tag,
  TagDetailValues,
  Transaction,
} from '@/db/types'
import type { ImportExample } from '@/db/repositories/ImportLinesRepository'
import { distinctCases, seededRandom, type SeededRandom } from '@/test-utils/seededRandom'
import { DEFAULT_TOLERANCES } from '../tolerances'
import { textMatch } from '../textMatch'
import { guessLine, guessMerchant, type MemoryContext, type MemoryLine } from '../memory'
import * as reference from './memoryReference'

// MTKR-331 (2c): the indexed memory must answer exactly as the version before it did
// (`memoryReference.ts`, a copy of `memory.ts` from before the indexes), whatever the context.

const D = new Date('2026-01-01T00:00:00.000Z')
const sid = (s: string) => asShortId(s.padEnd(12, '_'))
const eur = (v: number): MoneyAmount => moneyAmount(Math.round(v * 100), 2, 'EUR')
const ACCOUNTS = [sid('acc-a'), sid('acc-b'), sid('acc-c')]
const CATEGORIES = ['c1', 'c2', 'c3', 'c4', 'c5'].map((s) => sid('cat-' + s))
const MERCHANTS = ['m1', 'm2', 'm3', 'm4'].map((s) => sid('mer-' + s))
const TEXTS = [
  'Rewe',
  'REWE  ',
  ' rewe markt',
  'Amazon',
  'amazon prime',
  'Spotify',
  'Café Noir',
  'Cafe noir',
  'Lidl',
]
const KINDS = ['card_payment', 'card_refund', 'rev_payment', 'transfer', 'atm']
const SOURCES = ['revolut-csv', 'revolut-pdf']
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

function randomTags(r: SeededRandom): Tag[] {
  const flag = (p: number) => r.next() < p
  const tags: Tag[] = []
  for (const id of CATEGORIES) {
    tags.push(
      tag(id, 'category', id, {
        deleted_at_utc: flag(0.15) ? D : null,
        archived_at_utc: flag(0.15) ? D : null,
      }),
    )
  }
  MERCHANTS.forEach((id, i) => {
    tags.push(
      tag(id, 'merchant', ['Rewe', 'Amazon', 'Spotify', 'Café Noir'][i]!, {
        synonyms: flag(0.5) ? ['Lidl', 'Rewe Markt'] : [],
        retired_names: flag(0.3) ? ['amazon prime'] : [],
        deleted_at_utc: flag(0.15) ? D : null,
        archived_at_utc: flag(0.15) ? D : null,
      }),
    )
  })
  // A merged merchant (its name lives on in the live one) and a duplicate id (`find` takes the first).
  if (flag(0.5))
    tags.push(
      tag(sid('mer-old'), 'merchant', 'Lidl', {
        merged_into_id: r.pick(MERCHANTS),
        deleted_at_utc: D,
      }),
    )
  if (flag(0.3))
    tags.push(tag(r.pick(CATEGORIES), 'category', 'dup', { deleted_at_utc: flag(0.5) ? D : null }))
  return r.shuffle(tags)
}

function randomRules(r: SeededRandom): ImportRule[] {
  const rules: ImportRule[] = []
  const count = r.int(0, 12)
  for (let i = 0; i < count; i++) {
    n += 1
    const outcome: ImportRuleOutcome = {}
    const which = r.int(0, 6)
    if (which === 0) outcome.merchant_id = r.next() < 0.3 ? null : r.pick(MERCHANTS)
    else if (which === 1) outcome.category_id = r.pick(CATEGORIES)
    else if (which === 2) outcome.other_account_id = r.pick(ACCOUNTS)
    else if (which === 3) outcome.ignore = true
    else if (which === 4) outcome.account_id = r.pick(ACCOUNTS)
    else {
      outcome.merchant_id = r.pick(MERCHANTS)
      outcome.category_id = r.pick(CATEGORIES)
    }
    const isText = r.next() < 0.9
    rules.push({
      id: asUuid(`0194c000-0000-7000-8000-${String(r.int(0, 999999)).padStart(12, '0')}`),
      source: r.next() < 0.3 ? r.pick(SOURCES) : null,
      account_id: r.next() < 0.4 ? r.pick(ACCOUNTS) : null,
      pattern: isText
        ? {
            type: 'text',
            text: r.pick([...TEXTS, '', '2026 jan', 'rew']),
            prefix: r.next() < 0.4,
            kind: r.next() < 0.3 ? (r.pick(KINDS) as never) : null,
            sign: r.next() < 0.3 ? r.pick([-1, 1]) : null,
          }
        : ({ type: 'part', key: 'x' } as never),
      outcome,
      created_at_utc: D,
      updated_at_utc: new Date(D.getTime() + r.int(0, 3) * 1000),
      deleted_at_utc: r.next() < 0.1 ? D : null,
    } as ImportRule)
  }
  // Unique ids keep the order total (the sort's last key is the id).
  const seen = new Set<string>()
  return rules.filter((x) => !seen.has(x.id) && seen.add(x.id))
}

function randomTransaction(
  r: SeededRandom,
  account: ShortId,
  at: Date,
  amount: number,
): Transaction {
  n += 1
  const category = r.next() < 0.8 ? r.pick(CATEGORIES) : null
  const other = r.next() < 0.2 ? r.pick(ACCOUNTS) : null
  return {
    id: asUuid(`0194a000-0000-7000-8000-${String(n).padStart(12, '0')}`),
    account_id__from: amount < 0 || other ? account : null,
    account_id__to: other ?? (amount > 0 ? account : null),
    amount__from: eur(Math.abs(amount)),
    amount__to: eur(Math.abs(amount)),
    transaction_at: localMoment(at.toISOString().replace('Z', '+00:00'), 'Europe/Berlin'),
    transaction_at_source: 'bank',
    date_override: null,
    tags: [],
    categories:
      r.next() < 0.1
        ? []
        : [
            {
              category_id: category,
              amount__from: eur(Math.abs(amount)),
              amount__to: eur(Math.abs(amount)),
            },
          ],
    merchant_id: r.next() < 0.6 ? r.pick(MERCHANTS) : null,
    location_lat: null,
    location_lon: null,
    location_id: null,
    journey_id: null,
    description__user: null,
    description__auto: r.next() < 0.3 ? ({ reference: r.pick(['ref1', 'ref2']) } as never) : null,
    created_at_utc: D,
    updated_at_utc: D,
    deleted_at_utc: r.next() < 0.1 ? D : null,
  }
}

function randomExamples(r: SeededRandom): ImportExample[] {
  const out: ImportExample[] = []
  const count = r.int(0, 40)
  for (let i = 0; i < count; i++) {
    n += 1
    const account = r.pick(ACCOUNTS)
    const amount = r.pick([-10, -10, -25, 10, -9.5])
    const at = new Date(`2026-02-${String(r.int(1, 10)).padStart(2, '0')}T10:00:00.000Z`)
    const transaction =
      out.length > 0 && r.next() < 0.15
        ? r.pick(out).transaction // two lines of one transaction
        : randomTransaction(r, account, at, amount)
    const line: ImportLine = {
      id: asUuid(`0194b000-0000-7000-8000-${String(n).padStart(12, '0')}`),
      source: r.pick(SOURCES),
      account_id: account,
      line_key: `k${n}`,
      occurrence: 1,
      line_at_utc: at,
      state: 'imported',
      replaced_by: null,
      transaction_id: transaction.id,
      text_match: textMatch(r.pick(TEXTS)),
      kind: r.pick(KINDS),
      raw: {},
      written: null,
      decision: null,
      created_at_utc: D,
      updated_at_utc: D,
      deleted_at_utc: r.next() < 0.1 ? D : null,
    }
    out.push({ line, transaction })
  }
  return r.shuffle(out)
}

function randomContext(r: SeededRandom): MemoryContext {
  const detailsMap = new Map<ShortId, TagDetailValues>()
  for (const m of MERCHANTS) {
    if (r.next() < 0.5)
      detailsMap.set(
        m,
        details({
          auto_match: r.pick([true, false, null]),
          default_category_id: r.next() < 0.5 ? r.pick(CATEGORIES) : null,
        }),
      )
  }
  const examples = randomExamples(r)
  return {
    rules: randomRules(r),
    examples,
    tags: randomTags(r),
    details: detailsMap,
    accounts: ACCOUNTS.map((id) => account(id, { deleted_at_utc: r.next() < 0.15 ? D : null })),
    refundable: examples.filter(() => r.next() < 0.7).map((e) => e.transaction),
    tolerances: DEFAULT_TOLERANCES,
  }
}

function randomLine(r: SeededRandom, i: number): MemoryLine {
  const text = r.pick(TEXTS)
  const amount = r.pick([-10, -10, -25, 10, -9.5, 0])
  return {
    ref: `r${i}`,
    source: r.pick(SOURCES),
    account_id: r.pick(ACCOUNTS),
    kind: r.pick(KINDS) as never,
    amount: eur(amount),
    text,
    text_match: textMatch(r.next() < 0.1 ? text + ' extra' : text),
    at: new Date(`2026-02-${String(r.int(1, 12)).padStart(2, '0')}T10:00:00.000Z`),
    reference: r.next() < 0.3 ? r.pick(['ref1', 'ref2', 'ref3']) : null,
  }
}

describe('the indexed memory answers as the one before it (MTKR-331)', () => {
  it('guessLine and guessMerchant give the same answer over generated contexts', () => {
    const cases = distinctCases()
    for (let seed = 1; seed <= 400; seed++) {
      const r = seededRandom(seed)
      const ctx = randomContext(r)
      for (let i = 0; i < 12; i++) {
        const line = randomLine(r, i)
        const expected = reference.guessLine(line, ctx)
        expect(guessLine(line, ctx), `seed ${seed} line ${i}`).toEqual(expected)
        expect(guessMerchant(line, ctx), `seed ${seed} line ${i}`).toEqual(
          reference.guessMerchant(line, ctx),
        )
        cases.add(`${seed}/${i}`)
        cases.add(`answer/${JSON.stringify(expected)}`)
      }
    }
    // 4,800 line cases and many different answers: the generator did not collapse.
    expect(cases.total).toBe(400 * 12 * 2)
    expect(cases.count).toBeGreaterThan(4800)
  })
})
