import { describe, expect, it } from 'vitest'
import { moneyAmount } from '@/db/MoneyAmount'
import { asShortId, type ShortId } from '@/db/shortId'
import { asUuid } from '@/db/uuid'
import type { Account, ImportRule, ImportRulePattern, ImportRuleOutcome } from '@/db/types'
import {
  ACCOUNT_SCORE,
  answerFromRanking,
  answerPart,
  openingBalance,
  rankAccounts,
  type RankInput,
} from '../accounts'
import type { AccountHints } from '../types'
import { holderKey, ibanKey, type FileIdentity } from '../identity'
import { isLineByLine, partsOf } from '../parts'
import { eur, line } from './fixtures'

const id = (s: string) => asShortId(s.padEnd(12, '0'))
const KEY = 'revolut-csv|Current|EUR|'

function account(name: string, shortId: string, currency = 'EUR'): Account {
  return {
    id: id(shortId),
    name,
    balance: moneyAmount(0, 2, currency),
    is_cash: false,
    tags: [],
    colour: '#000000',
    icon: { kind: 'emoji', value: 'x' },
    grouping_id: null,
    sort_order: 0,
    archived_at_utc: null,
    created_at_utc: new Date(0),
    updated_at_utc: new Date(0),
    deleted_at_utc: null,
  } as unknown as Account
}

let n = 0
function rule(pattern: ImportRulePattern, outcome: ImportRuleOutcome): ImportRule {
  n += 1
  return {
    id: asUuid(`0194a000-0000-7000-8000-${String(n).padStart(12, '0')}`),
    source: null,
    account_id: null,
    pattern,
    outcome,
    created_at_utc: new Date(0),
    updated_at_utc: new Date(0),
    deleted_at_utc: null,
  }
}

const hints: AccountHints = {
  iban: 'DE00 1111 2222 3333 4444 55',
  card: null,
  currency: 'EUR',
  file_name: 'statement.csv',
  pockets: [],
  first_balance: null,
}

function input(over: Partial<RankInput> = {}): RankInput {
  return {
    hints,
    part: { key: KEY, product: 'Current', currency: 'EUR', pocket: null },
    recorded: [],
    continues: [],
    rules: [],
    accounts: [account('Main', 'main'), account('Joint', 'joint')],
    ...over,
  }
}

const ids = (r: { account_id: ShortId }[]) => r.map((x) => x.account_id)

describe('rankAccounts and answerFromRanking', () => {
  it('recorded lines rank an account first and answer the part', () => {
    const ranked = rankAccounts(input({ recorded: [id('joint')] }))
    expect(ids(ranked)[0]).toBe(id('joint'))
    expect(ranked[0]!.score).toBe(ACCOUNT_SCORE.recorded)
    expect(answerFromRanking(ranked, [], KEY)).toEqual({
      answer: { account_id: id('joint') },
      answer_source: 'recorded',
    })
  })

  it('a header IBAN that an identifier rule names answers the part', () => {
    const rules = [
      rule(
        { type: 'identifier', identifier: 'de00111122223333444455' },
        { account_id: id('main') },
      ),
    ]
    const ranked = rankAccounts(input({ rules }))
    expect(ranked[0]).toMatchObject({ account_id: id('main'), score: ACCOUNT_SCORE.identifier })
    expect(answerFromRanking(ranked, rules, KEY)).toEqual({
      answer: { account_id: id('main') },
      answer_source: 'identifier',
    })
  })

  it('a continuing balance answers the part', () => {
    const ranked = rankAccounts(input({ continues: [id('joint')] }))
    expect(answerFromRanking(ranked, [], KEY)).toEqual({
      answer: { account_id: id('joint') },
      answer_source: 'balance',
    })
  })

  it('does not answer when two accounts are within 20 of each other', () => {
    const ranked = rankAccounts(input({ recorded: [id('main')], continues: [id('joint')] }))
    // recorded 100 vs balance 80: exactly 20 apart answers; identifier 90 vs recorded 100 does not
    expect(answerFromRanking(ranked, [], KEY).answer).toEqual({ account_id: id('main') })
    const rules = [
      rule({ type: 'identifier', identifier: hints.iban! }, { account_id: id('joint') }),
    ]
    const close = rankAccounts(input({ recorded: [id('main')], rules }))
    expect(answerFromRanking(close, rules, KEY)).toEqual({ answer: null, answer_source: null })
  })

  it('one part rule answers the part', () => {
    const rules = [rule({ type: 'part', part: KEY }, { account_id: id('main') })]
    const ranked = rankAccounts(input({ rules }))
    expect(answerFromRanking(ranked, rules, KEY)).toEqual({
      answer: { account_id: id('main') },
      answer_source: 'rule',
    })
  })

  it('two part rules for Current only rank', () => {
    const rules = [
      rule({ type: 'part', part: KEY }, { account_id: id('main') }),
      rule({ type: 'part', part: KEY }, { account_id: id('joint') }),
    ]
    const ranked = rankAccounts(input({ rules }))
    expect(ranked.map((r) => r.reasons)).toEqual([['Your rule'], ['Your rule']])
    expect(answerFromRanking(ranked, rules, KEY)).toEqual({ answer: null, answer_source: null })
  })

  it('an ignore rule answers the part', () => {
    const rules = [rule({ type: 'part', part: KEY }, { ignore: true })]
    expect(answerFromRanking(rankAccounts(input({ rules })), rules, KEY)).toEqual({
      answer: { ignore: true },
      answer_source: 'rule',
    })
  })

  it('a rule for another part does not count', () => {
    const rules = [
      rule({ type: 'part', part: 'revolut-csv|Deposit|EUR|' }, { account_id: id('main') }),
    ]
    const ranked = rankAccounts(input({ rules }))
    expect(ranked.every((r) => r.score === 0)).toBe(true)
    expect(answerFromRanking(ranked, rules, KEY).answer).toBeNull()
  })

  it('a pocket ranks the account of the same name', () => {
    const key = 'revolut-csv|Deposit|EUR|Holiday'
    const ranked = rankAccounts(
      input({
        part: { key, product: 'Deposit', currency: 'EUR', pocket: 'Holiday' },
        accounts: [account('Main', 'main'), account('holiday', 'hol')],
      }),
    )
    expect(ranked[0]).toMatchObject({ account_id: id('hol'), score: ACCOUNT_SCORE.sameName })
    expect(answerFromRanking(ranked, [], key).answer).toBeNull()
  })

  it('the file name naming an account adds its score', () => {
    const ranked = rankAccounts(input({ hints: { ...hints, file_name: 'Joint-2026.csv' } }))
    expect(ranked[0]).toMatchObject({ account_id: id('joint'), score: ACCOUNT_SCORE.fileName })
  })

  it('only accounts in the part currency are ranked', () => {
    const ranked = rankAccounts(
      input({ accounts: [account('Main', 'main'), account('Dollars', 'usd', 'USD')] }),
    )
    expect(ids(ranked)).toEqual([id('main')])
  })

  it('leaves out deleted and archived accounts', () => {
    const gone = { ...account('Gone', 'gone'), deleted_at_utc: new Date(1) }
    const old = { ...account('Old', 'old'), archived_at_utc: new Date(1) }
    expect(ids(rankAccounts(input({ accounts: [gone, old, account('Main', 'main')] })))).toEqual([
      id('main'),
    ])
  })
})

describe('rules and file names', () => {
  it('two rules naming the same account for the part still answer it', () => {
    const rules = [
      rule({ type: 'part', part: KEY }, { account_id: id('main') }),
      rule({ type: 'part', part: KEY }, { account_id: id('main') }),
    ]
    expect(answerFromRanking(rankAccounts(input({ rules })), rules, KEY)).toEqual({
      answer: { account_id: id('main') },
      answer_source: 'rule',
    })
  })

  it('the file name alone never answers a part', () => {
    const ranked = rankAccounts(input({ hints: { ...hints, file_name: 'Joint-2026.csv' } }))
    expect(ranked[0]!.score).toBe(ACCOUNT_SCORE.fileName)
    expect(answerFromRanking(ranked, [], KEY)).toEqual({ answer: null, answer_source: null })
  })

  it('an account name shorter than 3 characters never matches a file name', () => {
    const ranked = rankAccounts(
      input({ hints: { ...hints, file_name: 'ab-2026.csv' }, accounts: [account('ab', 'ab')] }),
    )
    expect(ranked[0]!.score).toBe(0)
  })

  it('an account without structured evidence is not answered from its words', () => {
    const fake = [{ account_id: id('main'), score: 100, reasons: ['Your rule named it'] }]
    expect(answerFromRanking(fake, [], KEY).answer).toBeNull()
  })
})

describe('answerPart', () => {
  const deposit = (pocket: string | null) => line({ product: 'Deposit', pocket })
  const FILE = asUuid('0194a000-0000-7000-8000-000000000001')

  it('answers the lines naming no pocket line by line', () => {
    const parts = partsOf(FILE, [line(), deposit('Holiday'), deposit(null)])
    const none = parts[2]!
    expect(isLineByLine(none, parts)).toBe(true)
    expect(answerPart(none, parts, [], [])).toEqual({
      answer: { line_by_line: true },
      answer_source: null,
    })
  })

  it('gives any other part what the ranking gives', () => {
    const parts = partsOf(FILE, [line(), deposit('Holiday'), deposit(null)])
    const ranked = rankAccounts(input({ recorded: [id('joint')] }))
    expect(answerPart(parts[0]!, parts, ranked, [])).toEqual({
      answer: { account_id: id('joint') },
      answer_source: 'recorded',
    })
    const rules = [rule({ type: 'part', part: parts[1]!.key }, { ignore: true })]
    expect(answerPart(parts[1]!, parts, [], rules)).toEqual({
      answer: { ignore: true },
      answer_source: 'rule',
    })
  })
})

// Whose statement a part's rule was answered for (MTKR-324). Every name and IBAN is made up.
describe("the part rules of the Revolut family and of a statement's holder", () => {
  const PDF_KEY = 'revolut-pdf|Current|EUR|'
  const FAMILY = 'revolut|Current|EUR|'
  const mine: FileIdentity = {
    iban: ibanKey('DE00 1111 2222 3333 4444 55'),
    holders: [holderKey('Anna Example')],
  }
  const hers: FileIdentity = {
    iban: ibanKey('DE00 9999 8888 7777 6666 55'),
    holders: [holderKey('Bea Sample')],
  }
  const answers = (rules: ImportRule[], key: string, identity: FileIdentity | null) =>
    answerFromRanking(rankAccounts(input({ rules, identity })), rules, key, identity)

  it("STMT-03.15 a rule answered for a CSV's part answers the same part of the PDF, and the other way round", () => {
    const rules = [rule({ type: 'part', part: FAMILY, identity: mine }, { account_id: id('main') })]
    for (const key of [KEY, PDF_KEY])
      expect(answers(rules, key, mine)).toEqual({
        answer: { account_id: id('main') },
        answer_source: 'rule',
      })
    // A rule kept under one format's own key before is the same question.
    const old = [rule({ type: 'part', part: KEY }, { account_id: id('main') })]
    expect(answers(old, PDF_KEY, null).answer).toEqual({ account_id: id('main') })
    // A savings statement's part is a question of its own.
    expect(answers(rules, 'revolut-savings-pdf|Current|EUR|', mine).answer).toBeNull()
  })

  it("STMT-03.16 a rule never answers, nor suggests, another IBAN's or another holder's statement", () => {
    const rules = [rule({ type: 'part', part: FAMILY, identity: mine }, { account_id: id('main') })]
    expect(answers(rules, PDF_KEY, hers)).toEqual({ answer: null, answer_source: null })
    expect(rankAccounts(input({ rules, identity: hers })).every((r) => r.score === 0)).toBe(true)
    // Her savings statement: no IBAN, her name.
    const herSavings: FileIdentity = { iban: null, holders: hers.holders }
    expect(answers(rules, PDF_KEY, herSavings).answer).toBeNull()
    // An ignore rule of mine does not leave her lines out either.
    const ignore = [rule({ type: 'part', part: FAMILY, identity: mine }, { ignore: true })]
    expect(answers(ignore, PDF_KEY, hers).answer).toBeNull()
  })

  it('STMT-03.16 a rule answers its own statement: the same IBAN, or the holder among its holders', () => {
    const rules = [rule({ type: 'part', part: FAMILY, identity: mine }, { account_id: id('main') })]
    // The same IBAN settles it, whatever the names read.
    expect(
      answers(rules, PDF_KEY, { iban: mine.iban, holders: [holderKey('A. Example')] }).answer,
    ).toEqual({
      account_id: id('main'),
    })
    // A file naming only the holder (a savings statement) agrees with a rule naming the IBAN too.
    expect(answers(rules, PDF_KEY, { iban: null, holders: mine.holders }).answer).toEqual({
      account_id: id('main'),
    })
  })

  it('STMT-03.16 a rule kept with no statement suggests its account but answers no file that says whose it is', () => {
    const rules = [rule({ type: 'part', part: FAMILY }, { account_id: id('main') })]
    expect(answers(rules, PDF_KEY, hers).answer).toBeNull()
    expect(rankAccounts(input({ rules, identity: hers }))[0]).toMatchObject({
      account_id: id('main'),
      evidence: ['rule'],
    })
  })

  it('STMT-03.15 rules of one question that disagree, one ignoring and one naming an account, ask', () => {
    const rules = [
      rule({ type: 'part', part: KEY }, { account_id: id('main') }),
      rule({ type: 'part', part: PDF_KEY }, { ignore: true }),
    ]
    expect(answers(rules, KEY, null)).toEqual({ answer: null, answer_source: null })
    const ofMine = [
      rule({ type: 'part', part: FAMILY, identity: mine }, { account_id: id('main') }),
      rule({ type: 'part', part: FAMILY, identity: mine }, { ignore: true }),
    ]
    expect(answers(ofMine, PDF_KEY, mine).answer).toBeNull()
    // An ignore rule alone still answers.
    expect(answers([ofMine[1]!], PDF_KEY, mine).answer).toEqual({ ignore: true })
  })

  it('STMT-03.17 a CSV alone is answered by the rules while they are of one statement, and asked once they are of two', () => {
    const one = [rule({ type: 'part', part: FAMILY, identity: mine }, { account_id: id('main') })]
    expect(answers(one, KEY, null).answer).toEqual({ account_id: id('main') })
    const two = [
      ...one,
      rule({ type: 'part', part: FAMILY, identity: hers }, { account_id: id('joint') }),
    ]
    expect(answers(two, KEY, null)).toEqual({ answer: null, answer_source: null })
    // Both accounts stay suggested; a balance that continues one of them still answers the part.
    expect(rankAccounts(input({ rules: two })).map((r) => r.evidence)).toEqual([['rule'], ['rule']])
    const ranked = rankAccounts(input({ rules: two, continues: [id('joint')] }))
    expect(answerFromRanking(ranked, two, KEY, null)).toEqual({
      answer: { account_id: id('joint') },
      answer_source: 'balance',
    })
    // Rules answered for one statement, once with its IBAN and once from its holder alone (a
    // savings statement's), are one statement's.
    const oneStatement = [
      ...one,
      rule(
        { type: 'part', part: FAMILY, identity: { iban: null, holders: mine.holders } },
        { account_id: id('main') },
      ),
    ]
    expect(answers(oneStatement, KEY, null).answer).toEqual({ account_id: id('main') })
    // Two holders naming the same account: still two statements, still asked.
    const same = [
      ...one,
      rule({ type: 'part', part: FAMILY, identity: hers }, { account_id: id('main') }),
    ]
    expect(answers(same, KEY, null).answer).toBeNull()
  })
})

describe('openingBalance', () => {
  const first = line({ amount: eur(-1000), fee: eur(50), balance: eur(10000) })
  const h = { ...hints, first_balance: eur(10000) }

  it('with the fee on top, takes the fee back too', () => {
    expect(openingBalance(h, [line({ balance: null }), first], { feeOnTop: true })).toEqual(
      eur(11050),
    )
  })

  it('without it, only the amount moved the balance', () => {
    expect(openingBalance(h, [first], { feeOnTop: false })).toEqual(eur(11000))
  })

  it('is null when no line has the first balance', () => {
    expect(openingBalance(h, [line({ balance: eur(5) })], { feeOnTop: true })).toBeNull()
  })

  it('is null without a first balance', () => {
    expect(openingBalance(hints, [line()], { feeOnTop: true })).toBeNull()
  })
})
