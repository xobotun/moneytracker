import { describe, expect, it } from 'vitest'
import { asUuid, type UUID } from '@/db/uuid'
import { asShortId, type ShortId } from '@/db/shortId'
import {
  disagreeing,
  matchedOn,
  recordedOn,
  recordedRefusal,
  recordedStatements,
  splitOf,
  type StatementFile,
} from '../oneStatement'
import type { ParsedLine, PartAnswer } from '../types'
import { eur, line } from './fixtures'
import { JOINT, recorded, REVOLUT } from './reviewFixtures'

// One statement, one account (MTKR-364): where a part's lines are recorded already, and when the
// answers of one statement's files disagree. Every amount is made up.

const jan = (d: number) => `2026-01-${String(d).padStart(2, '0')}`
/** A completed card payment on day `d` of January with its own balance, as the CSV and the account PDF give it. */
function pay(d: number, balanceBase = 90000) {
  const amount = eur(-(100 + d))
  const balance = eur(balanceBase + d * 1000)
  return {
    csv: line({ started: `${jan(d)} 10:00:00`, completed: `${jan(d)} 12:00:00`, amount, balance }),
    pdf: line({
      source: 'revolut-pdf',
      started: null,
      completed: null,
      date: jan(d),
      amount,
      balance,
    }),
  }
}
const days = (from: number, to: number) =>
  Array.from({ length: to - from + 1 }, (_, i) => pay(from + i))
const live = () => true
const NAMES: Record<string, string> = { [REVOLUT]: 'Revolut EUR', [JOINT]: 'Joint EUR' }
const nameOf = (id: ShortId) => NAMES[id] ?? id

describe('STMT-03.33 where the lines of a part are recorded already', () => {
  it('STMT-03.33 in the other format, by the majority that ties a CSV to its PDF: never by a few lines in common', () => {
    const month = days(1, 10)
    // The PDF was imported to Joint: the CSV's lines are recorded there.
    const byAccount = recordedStatements(
      recorded(month.map((p) => ({ line: p.pdf, account: JOINT }))),
      live,
    )
    expect(
      recordedOn(
        month.map((p) => p.csv),
        byAccount,
        new Set(),
      ),
    ).toEqual([JOINT])
    // Another account's statement that shares one line, then two of ten, by chance: none.
    const other = days(1, 10).map((p, i) => (i < 2 ? p.csv : pay(i + 1, 50000).csv))
    expect(recordedOn(other.slice(1), byAccount, new Set())).toEqual([])
    expect(recordedOn(other, byAccount, new Set())).toEqual([])
    // In its own format too: an overlapping export of the same account.
    const csvAccount = recordedStatements(
      recorded(month.slice(0, 6).map((p) => ({ line: p.csv, account: REVOLUT }))),
      live,
    )
    expect(
      recordedOn(
        month.map((p) => p.csv),
        csvAccount,
        new Set(),
      ),
    ).toEqual([REVOLUT])
  })

  it('STMT-03.33 a single line another file of its statement left at an Import of this review counts', () => {
    const [first, ...rest] = days(1, 5)
    const rows = recorded([{ line: first!.csv, account: REVOLUT }])
    const byAccount = recordedStatements(rows, live)
    const pdf = [first!.pdf, ...rest.map((p) => p.pdf)]
    expect(recordedOn(pdf, byAccount, new Set())).toEqual([])
    expect(recordedOn(pdf, byAccount, new Set<string>([rows[0]!.id]))).toEqual([REVOLUT])
  })

  it('STMT-03.33 a line recorded as ignored, or whose row was deleted, holds no row: it does not count', () => {
    const month = days(1, 6)
    const ignored = recorded(
      month.map((p) => ({ line: p.pdf, account: JOINT, over: { transaction_id: null } })),
    )
    expect(
      recordedOn(
        month.map((p) => p.csv),
        recordedStatements(ignored, live),
        new Set(),
      ),
    ).toEqual([])
    const rows = recorded(month.map((p) => ({ line: p.pdf, account: JOINT })))
    const deleted = new Set<UUID>(rows.map((r) => r.transaction_id!))
    expect(
      recordedOn(
        month.map((p) => p.csv),
        recordedStatements(rows, (id) => !deleted.has(id)),
        new Set(),
      ),
    ).toEqual([])
  })

  it("STMT-03.33 a savings statement's lines, which carry no statement balance, are never placed this way", () => {
    const savings: ParsedLine = line({
      source: 'revolut-savings-pdf',
      product: 'Deposit',
      pocket: 'Rainy day',
      started: null,
      completed: null,
      date: jan(6),
      amount: eur(20000),
      balance: eur(20000),
    })
    const byAccount = recordedStatements(
      recorded(days(1, 6).map((p) => ({ line: p.pdf, account: JOINT }))),
      live,
    )
    expect(recordedOn([savings], byAccount, new Set())).toEqual([])
  })
})

describe('STMT-03.32 STMT-03.34 when the answers of one statement disagree', () => {
  const main: PartAnswer = { account_id: REVOLUT }
  const joint: PartAnswer = { account_id: JOINT }
  const ignore: PartAnswer = { ignore: true }
  /** A file's part answered by a rule, or by the user, or open. */
  const ruled = (answer: PartAnswer) => ({ answer, answer_source: 'rule' as const })
  const byHand = (answer: PartAnswer) => ({ answer, answer_source: 'asked' as const })
  const open = { answer: null, answer_source: null }

  it('STMT-03.32 its files with two answers disagree; one answer, or one and an open file, do not', () => {
    expect(disagreeing([ruled(main), ruled(joint)], [], [], [])).toEqual([main, joint])
    expect(disagreeing([ruled(main), ruled(ignore)], [], [], [])).toEqual([main, ignore])
    expect(disagreeing([ruled(main), ruled(main)], [], [], [])).toBeNull()
    expect(disagreeing([ruled(main), open], [], [], [])).toBeNull()
    expect(disagreeing([open], [], [], [])).toBeNull()
  })

  it('STMT-03.33 its lines recorded under another account disagree with an account, never with Ignore', () => {
    expect(disagreeing([ruled(main)], [JOINT], [], [])).toEqual([main, joint])
    expect(disagreeing([ruled(joint)], [JOINT], [], [])).toBeNull()
    expect(disagreeing([ruled(ignore)], [JOINT], [], [])).toBeNull()
    expect(disagreeing([open], [JOINT], [], [])).toBeNull()
  })

  it('STMT-03.34 the rules answering it disagree only once the statement is placed on another account', () => {
    expect(disagreeing([ruled(main)], [], [], [JOINT])).toBeNull()
    expect(disagreeing([ruled(main)], [], [REVOLUT], [JOINT])).toEqual([main, joint])
    expect(disagreeing([ruled(main)], [], [REVOLUT], [REVOLUT])).toBeNull()
  })

  it("STMT-03.32 STMT-03.33 the user's answer in every file settles it, once it is Ignore or one of the accounts its lines are recorded under", () => {
    // Its lines are recorded under both accounts already: a derived answer asks, his answer settles.
    expect(disagreeing([ruled(main), ruled(main)], [JOINT, REVOLUT], [], [])).toEqual([main, joint])
    expect(disagreeing([byHand(main), byHand(main)], [JOINT, REVOLUT], [], [])).toBeNull()
    expect(disagreeing([byHand(ignore), byHand(ignore)], [JOINT, REVOLUT], [], [])).toBeNull()
    // Not where its lines are, or not in every file: asked.
    expect(disagreeing([byHand(main)], [JOINT], [], [])).toEqual([main, joint])
    expect(disagreeing([byHand(main), ruled(joint)], [], [], [])).toEqual([main, joint])
  })
})

describe('STMT-03.33 an Import refuses one statement on two accounts', () => {
  const CSV = asUuid('0194a000-0000-7000-8000-000000000001')
  const PDF = asUuid('0194a000-0000-7000-8000-000000000002')
  const file = (
    id: UUID,
    name: string,
    twins: UUID[],
    key: string,
    answer: PartAnswer | null,
    recorded_on?: ShortId[],
  ): StatementFile => ({
    id,
    name,
    twins,
    parts: [{ key, answer, ...(recorded_on ? { recorded_on } : {}) }],
  })

  it('STMT-03.32 the same part of a CSV and its PDF with two answers', () => {
    expect(
      splitOf(
        [
          file(CSV, 'jan.csv', [PDF], 'revolut-csv|Current|EUR|', { account_id: REVOLUT }),
          file(PDF, 'jan.pdf', [CSV], 'revolut-pdf|Current|EUR|', { account_id: JOINT }),
        ],
        nameOf,
      ),
    ).toBe('jan.csv and jan.pdf are one statement: Current · EUR goes to one account, not two.')
    expect(
      splitOf(
        [
          file(CSV, 'jan.csv', [PDF], 'revolut-csv|Current|EUR|', { account_id: REVOLUT }),
          file(PDF, 'jan.pdf', [CSV], 'revolut-pdf|Current|EUR|', { account_id: REVOLUT }),
        ],
        nameOf,
      ),
    ).toBeNull()
  })

  it('STMT-03.33 a part answered with an account other than the ones its lines are recorded under', () => {
    const words =
      'The Current · EUR lines of jan.csv were imported to Joint EUR already: importing them to Revolut EUR would add them twice. Pick Joint EUR, or delete those rows first.'
    expect(
      splitOf(
        [file(CSV, 'jan.csv', [], 'revolut-csv|Current|EUR|', { account_id: REVOLUT }, [JOINT])],
        nameOf,
      ),
    ).toBe(words)
    const part = { key: 'revolut-csv|Current|EUR|', recorded_on: [JOINT] }
    expect(recordedRefusal('jan.csv', part, { account_id: REVOLUT }, nameOf)).toBe(words)
    expect(recordedRefusal('jan.csv', part, { account_id: JOINT }, nameOf)).toBeNull()
    expect(recordedRefusal('jan.csv', part, { ignore: true }, nameOf)).toBeNull()
  })
})

describe('STMT-03.33 a single line of a part on another account', () => {
  it('STMT-03.33 a line of the same day, amount, balance and text in either format is found; the same numbers with another text are not', () => {
    const [first] = days(1, 1)
    const byAccount = recordedStatements(recorded([{ line: first!.csv, account: JOINT }]), live)
    expect(matchedOn([first!.pdf], byAccount)).toEqual([JOINT])
    expect(matchedOn([{ ...first!.pdf, text: 'Rewe' }], byAccount)).toEqual([])
    // One line binds nothing: it is no account the part's lines are recorded under.
    expect(recordedOn([first!.pdf], byAccount, new Set())).toEqual([])
  })

  it("STMT-03.33 a text that starts with all the words of the other's is the same line's: one format may word it longer", () => {
    const [first] = days(1, 1)
    const byAccount = recordedStatements(
      recorded([{ line: { ...first!.csv, text: 'Lidl' }, account: JOINT }]),
      live,
    )
    expect(matchedOn([{ ...first!.pdf, text: 'LIDL Dienstleistung 4711' }], byAccount)).toEqual([
      JOINT,
    ])
    expect(matchedOn([{ ...first!.pdf, text: 'Rewe Markt' }], byAccount)).toEqual([])
    // Two people's transfers that share day, amount and balance by chance start alike, no more.
    const transfer = recordedStatements(
      recorded([{ line: { ...first!.csv, text: 'Transfer to Anna Example' }, account: JOINT }]),
      live,
    )
    expect(matchedOn([{ ...first!.pdf, text: 'Transfer to Bea Sample' }], transfer)).toEqual([])
  })

  it('STMT-03.33 a line with no text on one side is compared by day, amount and balance alone', () => {
    const [first] = days(1, 1)
    const blank = recordedStatements(
      recorded([{ line: { ...first!.csv, text: '' }, account: JOINT }]),
      live,
    )
    expect(matchedOn([{ ...first!.pdf, text: 'Lidl' }], blank)).toEqual([JOINT])
    const named = recordedStatements(recorded([{ line: first!.csv, account: JOINT }]), live)
    expect(matchedOn([{ ...first!.pdf, text: '' }], named)).toEqual([JOINT])
  })

  it("STMT-03.33 it makes the part asked, naming that account, until the user's answer in every file settles it", () => {
    const main: PartAnswer = { account_id: REVOLUT }
    const joint: PartAnswer = { account_id: JOINT }
    expect(disagreeing([{ answer: joint, answer_source: 'rule' }], [], [], [], [REVOLUT])).toEqual([
      joint,
      main,
    ])
    expect(
      disagreeing([{ answer: null, answer_source: null }], [], [], [JOINT], [REVOLUT]),
    ).toEqual([main, joint])
    expect(
      disagreeing([{ answer: joint, answer_source: 'asked' }], [], [], [], [REVOLUT]),
    ).toBeNull()
  })

  it('STMT-03.33 a refusal over lines on two accounts offers one or the other', () => {
    const part = { key: 'revolut-csv|Current|EUR|', recorded_on: [JOINT, REVOLUT] }
    expect(
      recordedRefusal('jan.csv', part, { account_id: asShortId('accHoliday01') }, nameOf),
    ).toBe(
      'The Current · EUR lines of jan.csv were imported to Joint EUR and Revolut EUR already: importing them to accHoliday01 would add them twice. Pick Joint EUR or Revolut EUR, or delete those rows first.',
    )
  })
})
