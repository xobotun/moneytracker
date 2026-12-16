import { describe, expect, it } from 'vitest'
import { moneyAmount } from '@/db/MoneyAmount'
import { asShortId, type ShortId } from '@/db/shortId'
import { asUuid } from '@/db/uuid'
import type { Account, ImportRule, ImportRulePattern, ImportRuleOutcome } from '@/db/types'
import {
  ACCOUNT_SCORE,
  answerFromRanking,
  answerPart,
  loneCsvVerdict,
  openingBalance,
  rankAccounts,
  type LoneCsv,
  type RankInput,
} from '../accounts'
import type { AccountHints, PartAnswer } from '../types'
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

  it('STMT-03.22 an account PDF whose header says not whose it is is answered by the rules while they are of one statement, and asked once they are of two', () => {
    const one = [rule({ type: 'part', part: FAMILY, identity: mine }, { account_id: id('main') })]
    expect(answers(one, PDF_KEY, null).answer).toEqual({ account_id: id('main') })
    const two = [
      ...one,
      rule({ type: 'part', part: FAMILY, identity: hers }, { account_id: id('joint') }),
    ]
    expect(answers(two, PDF_KEY, null)).toEqual({ answer: null, answer_source: null })
    // Both accounts stay suggested; a balance that continues one of them still answers the part.
    expect(rankAccounts(input({ rules: two })).map((r) => r.evidence)).toEqual([['rule'], ['rule']])
    const ranked = rankAccounts(input({ rules: two, continues: [id('joint')] }))
    expect(answerFromRanking(ranked, two, PDF_KEY, null)).toEqual({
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
    expect(answers(oneStatement, PDF_KEY, null).answer).toEqual({ account_id: id('main') })
    // Two holders naming the same account: still two statements, still asked.
    const same = [
      ...one,
      rule({ type: 'part', part: FAMILY, identity: hers }, { account_id: id('main') }),
    ]
    expect(answers(same, PDF_KEY, null).answer).toBeNull()
  })
})

// MTKR-330: a CSV with no PDF of it in the review says not whose it is; its opening balance does.
// Every name, IBAN and amount is made up.
describe('a CSV alone, told by its balance', () => {
  const FAMILY = 'revolut|Current|EUR|'
  const POCKET = 'revolut-csv|Deposit|EUR|Rainy day'
  const POCKET_FAMILY = 'revolut|Deposit|EUR|Rainy day'
  const mine: FileIdentity = {
    iban: ibanKey('DE00 1111 2222 3333 4444 55'),
    holders: [holderKey('Anna Example')],
  }
  const hers: FileIdentity = {
    iban: ibanKey('DE00 9999 8888 7777 6666 55'),
    holders: [holderKey('Bea Sample')],
  }
  const current = (account: string, identity?: FileIdentity) =>
    rule(
      { type: 'part', part: FAMILY, ...(identity ? { identity } : {}) },
      { account_id: id(account) },
    )
  const pocket = (account: string, identity?: FileIdentity) =>
    rule(
      { type: 'part', part: POCKET_FAMILY, ...(identity ? { identity } : {}) },
      { account_id: id(account) },
    )
  const verdict = (rules: ImportRule[], continues: string[], empty: string[] = []): LoneCsv =>
    loneCsvVerdict({
      rules,
      anchor: KEY,
      continues: continues.map(id),
      empty: empty.map(id),
    })
  /** A part of the CSV answered as the review does it, with the CSV's verdict. */
  const answered = (rules: ImportRule[], key: string, lone: LoneCsv, continues: string[] = []) => {
    const part = { key, product: 'Current', currency: 'EUR', pocket: null }
    const accounts = [
      account('Main', 'main'),
      account('Joint', 'joint'),
      account('Rainy', 'rainy'),
      account('Holiday', 'holiday'),
    ]
    const ranked = rankAccounts(input({ rules, part, accounts, continues: continues.map(id), lone }))
    return answerFromRanking(ranked, rules, key, null, lone)
  }
  /** A pocket rule kept from a CSV alone whose Current was the account `via`. */
  const anchored = (account: string, via: string) =>
    rule({ type: 'part', part: POCKET_FAMILY, via: id(via) }, { account_id: id(account) })

  it('STMT-03.22 the opening continuing the one account a Current rule names vouches for the whole CSV', () => {
    const rules = [current('main', mine), pocket('rainy', mine)]
    const lone = verdict(rules, ['main'])
    expect(lone).toEqual({
      kind: 'vouched',
      anchor: KEY,
      account_id: id('main'),
      identity: mine,
      others: [],
    })
    expect(answered(rules, KEY, lone, ['main']).answer).toEqual({ account_id: id('main') })
    // The pocket has no opening of its own: the rule answers it because the Current vouched.
    expect(answered(rules, POCKET, lone)).toEqual({
      answer: { account_id: id('rainy') },
      answer_source: 'rule',
    })
  })

  it('STMT-03.22 an opening that continues no rule account answers nothing by a rule: each part is asked', () => {
    const rules = [current('main', mine), pocket('rainy', mine)]
    // It continues no account at all.
    const none = verdict(rules, [])
    expect(none).toEqual({ kind: 'not_vouched' })
    expect(answered(rules, KEY, none)).toEqual({ answer: null, answer_source: null })
    expect(answered(rules, POCKET, none)).toEqual({ answer: null, answer_source: null })
    // It continues another account than the rule's: that account is the answer, by the balance.
    const other = verdict(rules, ['joint'])
    expect(other).toEqual({ kind: 'not_vouched' })
    expect(answered(rules, KEY, other, ['joint'])).toEqual({
      answer: { account_id: id('joint') },
      answer_source: 'balance',
    })
    expect(answered(rules, POCKET, other).answer).toBeNull()
  })

  it('STMT-03.22 two continuing accounts, or a rule account with no rows yet, cannot tell: neither the balance nor a rule answers', () => {
    const rules = [current('main', mine)]
    const two = verdict(rules, ['main', 'joint'])
    expect(two).toEqual({ kind: 'cannot_tell' })
    // The rule would make Main lead by 60, enough for the balance to answer any other file.
    expect(answered(rules, KEY, two, ['main', 'joint'])).toEqual({
      answer: null,
      answer_source: null,
    })
    expect(verdict(rules, [], ['main'])).toEqual({ kind: 'cannot_tell' })
    // An empty account no rule names is no candidate: the rule's account simply does not continue.
    expect(verdict(rules, [], ['joint'])).toEqual({ kind: 'not_vouched' })
  })

  it("STMT-03.22 STMT-03.16 a CSV its balance shows is Anna's is never answered by Bea's pocket rule", () => {
    const rules = [current('main', mine), current('joint', hers), pocket('rainy', hers)]
    const lone = verdict(rules, ['main'])
    expect(lone).toMatchObject({ kind: 'vouched', identity: mine, others: [hers] })
    expect(answered(rules, POCKET, lone).answer).toBeNull()
    // Her pocket rule alone, with no Current rule of hers: kept for another holder than the one
    // whose Current rule vouched, it does not answer either.
    const hersAlone = [current('main', mine), pocket('rainy', hers)]
    expect(answered(hersAlone, POCKET, verdict(hersAlone, ['main'])).answer).toBeNull()
    // Her CSV, continuing her Current, is.
    const herCsv = verdict(rules, ['joint'])
    expect(answered(rules, POCKET, herCsv).answer).toEqual({ account_id: id('rainy') })
  })

  it('STMT-03.22 a Current rule kept for a CSV alone vouches too; the statements other Current rules name are not the CSV’s', () => {
    // Anna's Current rule was kept for a CSV alone (no identity); Bea's from her PDF.
    const rules = [current('main'), current('joint', hers), pocket('rainy', hers)]
    const lone = verdict(rules, ['main'])
    expect(lone).toMatchObject({ kind: 'vouched', identity: null, others: [hers] })
    expect(answered(rules, POCKET, lone).answer).toBeNull()
    // A pocket rule kept with no statement cannot tell whose it is: it never answers.
    const kept = [current('main'), pocket('rainy')]
    expect(answered(kept, POCKET, verdict(kept, ['main'])).answer).toBeNull()
    // Nor does one kept for a statement while the Current rule naming the account keeps none.
    const ofHers = [current('main'), pocket('rainy', mine)]
    expect(answered(ofHers, POCKET, verdict(ofHers, ['main'])).answer).toBeNull()
  })

  it('STMT-03.22 a pocket rule kept from a CSV alone answers the CSV whose Current is the account it was kept with', () => {
    const rules = [current('main'), current('joint'), anchored('rainy', 'main')]
    expect(answered(rules, POCKET, verdict(rules, ['main'])).answer).toEqual({
      account_id: id('rainy'),
    })
    expect(answered(rules, POCKET, verdict(rules, ['joint'])).answer).toBeNull()
    // Each Current account's own pocket of one name.
    const two = [...rules, anchored('joint', 'joint')]
    expect(answered(two, POCKET, verdict(two, ['joint'])).answer).toEqual({
      account_id: id('joint'),
    })
  })

  it('STMT-03.22 an opening of exactly 0.00 cannot tell, whatever it continues', () => {
    const rules = [current('main', mine)]
    expect(
      loneCsvVerdict({ rules, anchor: KEY, continues: [id('main')], empty: [], zero: true }),
    ).toEqual({ kind: 'cannot_tell' })
  })

  it('STMT-03.22 a CSV with no line carrying a balance is not vouched for', () => {
    const rules = [current('main', mine)]
    expect(loneCsvVerdict({ rules, anchor: null, continues: [], empty: [] })).toEqual({
      kind: 'not_vouched',
    })
  })

  it('STMT-03.22 a pocket rule kept from a CSV alone with the account the balance continues vouches on its own, once the balance can tell', () => {
    // Its Current's rule was deleted in the rules list; only the pocket's rule of that account is left.
    const rules = [anchored('rainy', 'main')]
    expect(verdict(rules, ['main'])).toEqual({
      kind: 'vouched',
      anchor: KEY,
      account_id: id('main'),
      identity: null,
      others: [],
    })
    expect(answered(rules, POCKET, verdict(rules, ['main'])).answer).toEqual({
      account_id: id('rainy'),
    })
    // Another account's pocket rule says nothing of this one.
    expect(verdict(rules, ['joint'])).toEqual({ kind: 'not_vouched' })
    // The balance must tell first: 0.00, or two accounts, still cannot.
    expect(verdict(rules, ['main', 'joint'])).toEqual({ kind: 'cannot_tell' })
    expect(
      loneCsvVerdict({ rules, anchor: KEY, continues: [id('main')], empty: [], zero: true }),
    ).toEqual({ kind: 'cannot_tell' })
    // A deleted rule vouches for nothing.
    const deleted = { ...anchored('rainy', 'main'), deleted_at_utc: new Date(1) }
    expect(verdict([deleted], ['main'])).toEqual({ kind: 'not_vouched' })
  })

  it("STMT-03.22 a Current answered by hand says whose the CSV is, whatever its balance; Ignore says it is no one's", () => {
    const rules = [
      current('main', mine),
      pocket('rainy', mine),
      current('joint', hers),
      rule({ type: 'part', part: POCKET_FAMILY, identity: hers }, { account_id: id('holiday') }),
    ]
    const byHand = (answer: PartAnswer, continues: string[], zero = false): LoneCsv =>
      loneCsvVerdict({
        rules,
        anchor: KEY,
        continues: continues.map(id),
        empty: [],
        zero,
        given: { key: KEY, answer },
      })
    // The balance continues Anna's account; the user says it is Bea's Joint.
    const joint = byHand({ account_id: id('joint') }, ['main'])
    expect(joint).toEqual({
      kind: 'vouched',
      anchor: KEY,
      account_id: id('joint'),
      identity: hers,
      others: [mine],
    })
    expect(answered(rules, POCKET, joint).answer).toEqual({ account_id: id('holiday') })
    // Where the balance cannot tell (0.00, two accounts), one answer settles the whole file.
    expect(byHand({ account_id: id('main') }, ['main', 'joint'], true)).toMatchObject({
      kind: 'vouched',
      account_id: id('main'),
      identity: mine,
    })
    // An account no Current rule names: the CSV is its statement, no one else's.
    expect(byHand({ account_id: id('rainy') }, [])).toEqual({
      kind: 'vouched',
      anchor: KEY,
      account_id: id('rainy'),
      identity: null,
      others: [mine, hers],
    })
    // A CSV with no line carrying a balance too.
    expect(
      loneCsvVerdict({
        rules,
        anchor: null,
        continues: [],
        empty: [],
        given: { key: KEY, answer: { account_id: id('main') } },
      }),
    ).toMatchObject({ kind: 'vouched', anchor: KEY, account_id: id('main') })
    expect(byHand({ ignore: true }, ['main'])).toEqual({ kind: 'not_vouched' })
  })

  it("STMT-03.23 STMT-03.16 a pocket rule kept from a CSV alone in place of her PDF's suggests its account to her next PDF, and answers it not", () => {
    // She changed "Rainy day" to Holiday in her CSV alone: her PDF's pocket rule was replaced.
    const rules = [current('main', mine), anchored('holiday', 'main')]
    const part = {
      key: 'revolut-pdf|Deposit|EUR|Rainy day',
      product: 'Deposit',
      currency: 'EUR',
      pocket: 'Rainy day',
    }
    const accounts = [account('Rainy day', 'rainy'), account('Holiday', 'holiday')]
    const ranked = rankAccounts(input({ rules, part, accounts, identity: mine }))
    expect(ranked[0]).toMatchObject({ account_id: id('holiday'), reasons: ['Your rule'] })
    expect(answerFromRanking(ranked, rules, part.key, mine)).toEqual({
      answer: null,
      answer_source: null,
    })
  })

  it("STMT-03.22 STMT-03.16 a vouched CSV alone's pocket is not even suggested the account of another holder's statement's rule", () => {
    const part = { key: POCKET, product: 'Deposit', currency: 'EUR', pocket: 'Rainy day' }
    const accounts = [account('Main', 'main'), account('Holiday', 'holiday')]
    const reasonsOfHoliday = (rules: ImportRule[], lone: LoneCsv) =>
      rankAccounts(input({ rules, part, accounts, lone })).find(
        (r) => r.account_id === id('holiday'),
      )!.reasons
    // Bea's Current rule names Joint: her pocket rule is another statement's than Anna's CSV.
    const theirs = [current('main', mine), current('joint', hers), pocket('holiday', hers)]
    expect(reasonsOfHoliday(theirs, verdict(theirs, ['main']))).not.toContain('Your rule')
    // Kept for a statement whose identity differs from the one the CSV's Current rules show.
    const differs = [current('main', mine), pocket('holiday', hers)]
    expect(reasonsOfHoliday(differs, verdict(differs, ['main']))).not.toContain('Your rule')
    // A statement nothing says is another's (no Current rule of it) still suggests its account.
    const unknown = [current('main'), pocket('holiday', hers)]
    expect(reasonsOfHoliday(unknown, verdict(unknown, ['main']))).toContain('Your rule')
    // Her own CSV, vouched for Joint, is suggested it.
    expect(reasonsOfHoliday(theirs, verdict(theirs, ['joint']))).toContain('Your rule')
  })

  it("STMT-03.22 STMT-03.16 a vouched CSV alone's pocket is not even suggested the account of another Current account's pocket rule", () => {
    const rules = [current('main'), anchored('holiday', 'joint')]
    const part = { key: POCKET, product: 'Deposit', currency: 'EUR', pocket: 'Rainy day' }
    const accounts = [account('Main', 'main'), account('Holiday', 'holiday')]
    const reasonsOfHoliday = (lone: LoneCsv) =>
      rankAccounts(input({ rules, part, accounts, lone })).find(
        (r) => r.account_id === id('holiday'),
      )!.reasons
    expect(reasonsOfHoliday(verdict(rules, ['main']))).not.toContain('Your rule')
    // A CSV its balance does not vouch for may be anyone's: the rule still suggests its account.
    expect(reasonsOfHoliday(verdict(rules, []))).toContain('Your rule')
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
