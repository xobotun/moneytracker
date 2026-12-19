import { describe, expect, it } from 'vitest'
import { moneyAmount, type MoneyAmount } from '@/db/MoneyAmount'
import { asShortId, type ShortId } from '@/db/shortId'
import { asUuid } from '@/db/uuid'
import type { Account, ImportLine, ImportRule, Transaction } from '@/db/types'
import { ruleId, type ImportRuleInput } from '@/db/repositories/ImportRulesRepository'
import { expense } from '@/import/__tests__/reviewFixtures'
import type { ReviewSnapshot } from '../../reviewSetup'
import type { ParsedLine, PartAnswer, PartKey, PartView } from '../../types'
import { mlLineKey } from '../keys'
import { moneyLoverAnswerRefusal, moneyLoverPartRule, moneyLoverParts } from '../accounts'
import { ML_ACCOUNTS } from './mlWorld'
import { ML_FILE, mlFile, mlLine, mlRecorded, mlSnapshot, mlStaged } from './mlFixtures'

// Every name and value is made up (never copied from a real export). The account question's logic
// for MoneyLover parts (moneylover design §3.1): one test per row of Task 11's decision table, then
// the calls the table leaves open. No outcome here reads a day in any zone.

const MAIN = ML_ACCOUNTS.main.id // "Main card", EUR, not cash
const WALLET = ML_ACCOUNTS.wallet.id // "Wallet", EUR, cash
const KIDS = ML_ACCOUNTS.kids.id // "Kids wallet", EUR, cash
const TRAVEL = ML_ACCOUNTS.travel.id // "Travel card", USD, not cash
const ACCOUNTS: Account[] = Object.values(ML_ACCOUNTS)

const eur = (cents: number): MoneyAmount => moneyAmount(cents, 2, 'EUR')
const usd = (cents: number): MoneyAmount => moneyAmount(cents, 2, 'USD')

const STAMP = new Date('2026-11-20T09:00:00.000Z')
const keyOf = (product: string, currency = 'EUR'): PartKey =>
  `moneylover-csv|${product}|${currency}|`
const nameOf = (id: ShortId) => ACCOUNTS.find((a) => a.id === id)?.name ?? id

let position = 0
/** A row of the export on `product` (its MoneyLover account): by default 12.50 € "Lunch" on 10 Nov. */
function line(product: string, over: Partial<ParsedLine> = {}): ParsedLine {
  position += 1
  return mlLine({ product, position, ...over })
}

/**
 * The line an earlier Import recorded for `l` under the app account `account`, its row live: the
 * row was in MoneyLover account `asAccount` then (`raw.Account`), and the export numbered it
 * otherwise (`ID` renumbers on every export).
 */
function recordedOf(
  l: ParsedLine,
  account: ShortId,
  asAccount = l.product,
  over: Partial<ImportLine> = {},
): { line: ImportLine; row: Transaction } {
  const row = expense(l.amount.value, '2026-11-10 12:00:00', { account_id__from: account })
  const line = mlRecorded({
    ...(l.date === null ? {} : { date: l.date }),
    account,
    line_key: mlLineKey(l),
    raw: { ...l.raw, Account: asAccount, ID: '999' },
    transaction_id: row.id,
    ...over,
  })
  return { line, row }
}

/** A live MoneyLover part rule for `product`, as the repository keeps it. */
function rule(product: string, outcome: ImportRule['outcome'], currency = 'EUR'): ImportRule {
  const input: ImportRuleInput = {
    source: 'moneylover-csv',
    account_id: null,
    pattern: { type: 'part', part: keyOf(product, currency) },
    outcome,
  }
  return {
    id: ruleId(input),
    source: input.source,
    account_id: null,
    pattern: input.pattern,
    outcome,
    created_at_utc: STAMP,
    updated_at_utc: STAMP,
    deleted_at_utc: null,
  }
}

/** Another export staged beside the first one (his wife's, say). */
const OTHER_FILE = asUuid('0194a000-0000-7000-8000-0000000000b2')

/**
 * The review's snapshot with one MoneyLover file holding `lines`, and `otherLines` in another,
 * staged at `otherAddedAt` (by default when the first was).
 */
function world(o: {
  lines: ParsedLine[]
  otherLines?: ParsedLine[]
  otherAddedAt?: Date
  recorded?: { line: ImportLine; row: Transaction | null }[]
  statementDays?: [ShortId, string][]
  rules?: ImportRule[]
  answers?: Record<PartKey, PartAnswer>
  accounts?: Account[]
}): ReviewSnapshot {
  const recorded = o.recorded ?? []
  const other = o.otherLines ?? []
  return mlSnapshot({
    accounts: o.accounts ?? ACCOUNTS,
    rules: o.rules ?? [],
    moneylover: {
      files: [
        mlFile({ answers: o.answers ?? {} }),
        ...(other.length > 0
          ? [
              mlFile({
                id: OTHER_FILE,
                name: 'other.csv',
                ...(o.otherAddedAt === undefined ? {} : { added_at: o.otherAddedAt }),
              }),
            ]
          : []),
      ],
      lines: [
        ...o.lines.map((l) => mlStaged(ML_FILE, l)),
        ...other.map((l) => mlStaged(OTHER_FILE, l)),
      ],
      missingChoices: new Map(),
      recorded: recorded.map((r) => r.line),
      rows: recorded.flatMap((r) => (r.row === null ? [] : [r.row])),
      statementLines: new Map(),
      statementDays: new Map(o.statementDays ?? []),
      stagedStatement: new Set(),
      homeZone: 'Europe/Berlin',
    },
  })
}

/** The part of the file for the MoneyLover account `product`. */
function partOf(s: ReviewSnapshot, product: string): PartView {
  const part = moneyLoverParts(s)
    .get(ML_FILE)
    ?.find((p) => p.product === product)
  if (part === undefined) throw new Error(`No part for ${product}`)
  return part
}

describe('moneyLoverParts: the decision table', () => {
  it('MLOVER-02.2 pre-picks Main card with Augment: an account of its name with statement lines', () => {
    const s = world({
      lines: [line('Main card', { amount: eur(-1240) })],
      statementDays: [[MAIN, '2026-11-08']],
    })
    const part = partOf(s, 'Main card')
    expect(part.answer).toEqual({ account_id: MAIN, mode: 'augment' })
    expect(part.answer_source).toBe('suggested')
    expect(part.ranked[0]?.account_id).toBe(MAIN)
  })

  it('MLOVER-02.2 pre-picks Wallet with Add: an account of its name that is cash', () => {
    const s = world({ lines: [line('Wallet')] })
    const part = partOf(s, 'Wallet')
    expect(part.answer).toEqual({ account_id: WALLET, mode: 'add' })
    expect(part.answer_source).toBe('suggested')
  })

  it('MLOVER-02.2 pre-picks Ignore for Travel card: its account has no statement lines and is not cash, ranked first all the same', () => {
    const s = world({ lines: [line('Travel card', { amount: usd(-500) })] })
    const part = partOf(s, 'Travel card')
    expect(part.answer).toEqual({ ignore: true })
    expect(part.answer_source).toBe('suggested')
    expect(part.ranked[0]?.account_id).toBe(TRAVEL)
  })

  it('MLOVER-02.2 pre-picks Ignore for Old card, which nothing suggests: nothing ranked, though accounts of its currency exist', () => {
    const s = world({ lines: [line('Old card')] })
    const part = partOf(s, 'Old card')
    expect(part.answer).toEqual({ ignore: true })
    expect(part.answer_source).toBe('suggested')
    expect(part.ranked).toEqual([])
  })

  it('MLOVER-02.5 pre-picks Wallet for Wallet 2, renamed in MoneyLover: its rows were recorded under Wallet as "Wallet"', () => {
    const renamed = line('Wallet 2')
    const s = world({
      lines: [renamed],
      recorded: [recordedOf(renamed, WALLET, 'Wallet')],
    })
    const part = partOf(s, 'Wallet 2')
    expect(part.answer).toEqual({ account_id: WALLET, mode: 'add' })
    expect(part.answer_source).toBe('suggested')
    expect(part.recorded_on).toEqual([WALLET])
    expect(part.ranked[0]?.account_id).toBe(WALLET)
  })

  it('MLOVER-02.1 answers Wallet by its live part rule', () => {
    const s = world({
      lines: [line('Wallet')],
      rules: [rule('Wallet', { account_id: WALLET, mode: 'add' })],
    })
    const part = partOf(s, 'Wallet')
    expect(part.answer).toEqual({ account_id: WALLET, mode: 'add' })
    expect(part.answer_source).toBe('rule')
  })

  it('MLOVER-02.3 answers Old card Ignore by its ignore rule', () => {
    const s = world({
      lines: [line('Old card')],
      rules: [rule('Old card', { ignore: true })],
    })
    const part = partOf(s, 'Old card')
    expect(part.answer).toEqual({ ignore: true })
    expect(part.answer_source).toBe('rule')
  })

  it("MLOVER-02.1 takes Pavel's staged answer over the live rule", () => {
    const s = world({
      lines: [line('Wallet')],
      answers: { [keyOf('Wallet')]: { account_id: KIDS, mode: 'add' } },
      rules: [rule('Wallet', { account_id: WALLET, mode: 'add' })],
    })
    const part = partOf(s, 'Wallet')
    expect(part.answer).toEqual({ account_id: KIDS, mode: 'add' })
    expect(part.answer_source).toBe('asked')
  })

  it('MLOVER-02.7 asks Wallet again, naming both accounts, when two devices kept two rules for it', () => {
    const s = world({
      lines: [line('Wallet')],
      rules: [
        rule('Wallet', { account_id: WALLET, mode: 'add' }),
        rule('Wallet', { account_id: KIDS, mode: 'add' }),
      ],
    })
    const part = partOf(s, 'Wallet')
    expect(part.answer).toBeNull()
    expect(part.answer_source).toBeNull()
    expect(part.conflict).toEqual([
      { account_id: WALLET, mode: 'add' },
      { account_id: KIDS, mode: 'add' },
    ])
  })

  it("MLOVER-02.4 refuses Kids wallet for Wallet, whose rows are recorded under Wallet, in recordedRefusal's words", () => {
    const lunch = line('Wallet')
    const s = world({ lines: [lunch], recorded: [recordedOf(lunch, WALLET)] })
    const part = partOf(s, 'Wallet')
    expect(part.recorded_on).toEqual([WALLET])
    expect(
      moneyLoverAnswerRefusal('export.csv', part, { account_id: KIDS, mode: 'add' }, nameOf),
    ).toBe(
      'The Wallet · EUR lines of export.csv were imported to Wallet already: importing them to Kids wallet would add them twice. Pick Wallet, or delete those rows first.',
    )
  })

  it('MLOVER-02.4 never refuses Ignore for Wallet, whose rows are recorded under Wallet: ignoring adds nothing', () => {
    const lunch = line('Wallet')
    const s = world({ lines: [lunch], recorded: [recordedOf(lunch, WALLET)] })
    const part = partOf(s, 'Wallet')
    expect(part.recorded_on).toEqual([WALLET])
    expect(moneyLoverAnswerRefusal('export.csv', part, { ignore: true }, nameOf)).toBeNull()
  })

  it('MLOVER-02.7 keeps the same rule when only the mode changes: Wallet from Add to Augment', () => {
    const was = rule('Wallet', { account_id: WALLET, mode: 'add' })
    const next = moneyLoverPartRule(keyOf('Wallet'), { account_id: WALLET, mode: 'augment' }, [was])
    expect(ruleId(next)).toBe(was.id)
    expect(next.replaces).toBeUndefined()
    expect(next).toEqual({
      source: 'moneylover-csv',
      account_id: null,
      pattern: { type: 'part', part: keyOf('Wallet') },
      outcome: { account_id: WALLET, mode: 'augment' },
    })
  })

  it('MLOVER-02.7 retires the ignore rule as Wallet is answered with an account', () => {
    const ignored = rule('Wallet', { ignore: true })
    const next = moneyLoverPartRule(keyOf('Wallet'), { account_id: WALLET, mode: 'add' }, [ignored])
    expect(ruleId(next)).not.toBe(ignored.id)
    expect(next.outcome).toEqual({ account_id: WALLET, mode: 'add' })
    expect(next.replaces).toEqual([ignored.id])
  })

  it("MLOVER-02.7 retires Wallet's rule as Wallet is answered with Kids wallet", () => {
    const was = rule('Wallet', { account_id: WALLET, mode: 'add' })
    const other = rule('Main card', { account_id: MAIN, mode: 'augment' })
    const next = moneyLoverPartRule(keyOf('Wallet'), { account_id: KIDS, mode: 'add' }, [
      was,
      other,
    ])
    expect(ruleId(next)).not.toBe(was.id)
    expect(next.outcome).toEqual({ account_id: KIDS, mode: 'add' })
    expect(next.replaces).toEqual([was.id])
  })

  it('MLOVER-02.2 ranks only the Main card of the part’s currency, not its namesake in USD', () => {
    const mainUsd: Account = { ...ML_ACCOUNTS.main, id: asShortId('mlAcctMnUS01'), balance: usd(0) }
    const s = world({
      lines: [line('Main card', { amount: eur(-1240) })],
      accounts: [...ACCOUNTS, mainUsd],
      statementDays: [
        [MAIN, '2026-11-08'],
        [mainUsd.id, '2026-11-08'],
      ],
    })
    const part = partOf(s, 'Main card')
    expect(part.ranked.map((r) => r.account_id)).toEqual([MAIN])
    expect(part.answer).toEqual({ account_id: MAIN, mode: 'augment' })
  })
})

describe('moneyLoverParts: the calls the table leaves open', () => {
  it('MLOVER-02.4 binds no part by a row of another MoneyLover account the file holds: an identical row on two accounts', () => {
    // The same lunch, to the cent and the word, on Main card and on Wallet; Main card's was recorded.
    const onMain = line('Main card')
    const onWallet = line('Wallet')
    const s = world({
      lines: [onMain, onWallet],
      recorded: [recordedOf(onMain, MAIN)],
      statementDays: [[MAIN, '2026-11-08']],
    })
    expect(partOf(s, 'Main card').recorded_on).toEqual([MAIN])
    const wallet = partOf(s, 'Wallet')
    expect(wallet.recorded_on).toBeUndefined()
    expect(wallet.answer).toEqual({ account_id: WALLET, mode: 'add' })
    expect(wallet.ranked.map((r) => r.account_id)).toEqual([WALLET])
  })

  it('MLOVER-02.4 binds no part by a row of an account another export staged with it or after it holds', () => {
    // His export holds Wallet; hers, staged with it (or before it), has the same lunch on Her wallet.
    const his = line('Wallet')
    const hers = line('Her wallet')
    for (const otherAddedAt of [undefined, new Date('2026-11-21T09:00:00.000Z')]) {
      const s = world({
        lines: [hers],
        otherLines: [his],
        ...(otherAddedAt === undefined ? {} : { otherAddedAt }),
        recorded: [recordedOf(his, WALLET)],
        rules: [rule('Her wallet', { account_id: KIDS, mode: 'add' })],
      })
      const part = partOf(s, 'Her wallet')
      expect(part.recorded_on).toBeUndefined()
      expect(part.answer).toEqual({ account_id: KIDS, mode: 'add' })
      expect(part.answer_source).toBe('rule')
    }
  })

  it('MLOVER-02.5 takes Wallet 2 for Wallet renamed while an older export still holds a waiting Wallet row', () => {
    // Export 1 was imported: its Wallet rows Lunch and Cinema were recorded under Wallet; its
    // Bakery row waits, still staged. Wallet was then renamed Wallet 2 and export 2 staged: it
    // holds all three under Wallet 2, so export 1 keeps its Bakery line (supersede goes by name).
    const lunchOld = line('Wallet')
    const cinemaOld = line('Wallet', { date: '2026-11-12', text: 'Cinema', amount: eur(-900) })
    const bakeryOld = line('Wallet', { date: '2026-11-15', text: 'Bakery', amount: eur(-420) })
    const lunch = line('Wallet 2')
    const cinema = line('Wallet 2', { date: '2026-11-12', text: 'Cinema', amount: eur(-900) })
    const bakery = line('Wallet 2', { date: '2026-11-15', text: 'Bakery', amount: eur(-420) })
    const older = {
      lines: [lunch, cinema, bakery],
      otherLines: [bakeryOld],
      otherAddedAt: new Date('2026-11-16T09:00:00.000Z'),
      recorded: [recordedOf(lunchOld, WALLET), recordedOf(cinemaOld, WALLET)],
      rules: [rule('Wallet', { account_id: WALLET, mode: 'add' })],
    }
    const part = partOf(world(older), 'Wallet 2')
    expect(part.recorded_on).toEqual([WALLET])
    expect(part.ranked[0]?.account_id).toBe(WALLET)
    expect(part.answer).toEqual({ account_id: WALLET, mode: 'add' })
    expect(part.answer_source).toBe('suggested')
    expect(
      moneyLoverAnswerRefusal('export.csv', part, { account_id: KIDS, mode: 'add' }, nameOf),
    ).not.toBeNull()
    // Kids wallet staged for it on another device before the rows were seen: asked, naming both.
    const staged = partOf(
      world({ ...older, answers: { [keyOf('Wallet 2')]: { account_id: KIDS, mode: 'add' } } }),
      'Wallet 2',
    )
    expect(staged.answer).toBeNull()
    expect(staged.conflict).toEqual([{ account_id: KIDS, mode: 'add' }, { account_id: WALLET }])
  })

  it('MLOVER-02.4 binds no part by a row moved to it from another account of its own export (R8a)', () => {
    // A lunch recorded under Wallet from "Wallet" was moved in MoneyLover to Main card.
    const moved = line('Main card')
    const stays = line('Wallet', { date: '2026-11-12', text: 'Cinema', amount: eur(-900) })
    const s = world({
      lines: [moved, stays],
      recorded: [recordedOf(moved, WALLET, 'Wallet')],
      rules: [rule('Main card', { account_id: MAIN, mode: 'augment' })],
    })
    const part = partOf(s, 'Main card')
    expect(part.recorded_on).toBeUndefined()
    expect(part.answer).toEqual({ account_id: MAIN, mode: 'augment' })
    expect(part.answer_source).toBe('rule')
  })

  it('MLOVER-02.4 counts identical old rows once per row: one of four reappearing binds nothing', () => {
    // "Old wallet" (in no staged export) has four rows recorded under Wallet in the part's days:
    // two identical no-note coffees on 10 Nov, Bus and Bread. Her cash has one such coffee.
    const coffee = line('Her cash', { text: '', amount: eur(-350) })
    const cinema = line('Her cash', { date: '2026-11-12', text: 'Cinema', amount: eur(-900) })
    const coffeeOld = mlLine({ product: 'Old wallet', text: '', amount: eur(-350) })
    const bus = mlLine({
      product: 'Old wallet',
      date: '2026-11-11',
      text: 'Bus',
      amount: eur(-300),
    })
    const bread = mlLine({
      product: 'Old wallet',
      date: '2026-11-12',
      text: 'Bread',
      amount: eur(-250),
    })
    const s = world({
      lines: [coffee, cinema],
      recorded: [
        recordedOf(coffeeOld, WALLET, 'Old wallet', { occurrence: 1 }),
        recordedOf(coffeeOld, WALLET, 'Old wallet', { occurrence: 2 }),
        recordedOf(bus, WALLET),
        recordedOf(bread, WALLET),
      ],
      rules: [rule('Her cash', { account_id: KIDS, mode: 'add' })],
    })
    const part = partOf(s, 'Her cash')
    expect(part.recorded_on).toBeUndefined()
    expect(part.answer).toEqual({ account_id: KIDS, mode: 'add' })
    expect(part.answer_source).toBe('rule')
  })

  it('MLOVER-02.5 counts each of two identical rows of a rename: two of four reappearing bind it', () => {
    // Wallet's rows recorded: two identical no-note coffees on 10 Nov, Bus and Bread; Wallet 2,
    // its new name, holds both coffees.
    const coffee1 = line('Wallet 2', { text: '', amount: eur(-350) })
    const coffee2 = line('Wallet 2', { text: '', amount: eur(-350) })
    const cinema = line('Wallet 2', { date: '2026-11-12', text: 'Cinema', amount: eur(-900) })
    const coffeeOld = mlLine({ product: 'Wallet', text: '', amount: eur(-350) })
    const bus = mlLine({ product: 'Wallet', date: '2026-11-11', text: 'Bus', amount: eur(-300) })
    const bread = mlLine({
      product: 'Wallet',
      date: '2026-11-12',
      text: 'Bread',
      amount: eur(-250),
    })
    const s = world({
      lines: [coffee1, coffee2, cinema],
      recorded: [
        recordedOf(coffeeOld, WALLET, 'Wallet', { occurrence: 1 }),
        recordedOf(coffeeOld, WALLET, 'Wallet', { occurrence: 2 }),
        recordedOf(bus, WALLET),
        recordedOf(bread, WALLET),
      ],
    })
    expect(partOf(s, 'Wallet 2').recorded_on).toEqual([WALLET])
  })

  it('MLOVER-02.4 binds no part by one identical row of an account the review does not hold, among many of its rows', () => {
    // Her export alone: one row with no note matches, by chance, a row of his Wallet recorded
    // earlier; his Wallet has three rows recorded in her export's days.
    const twin = line('Her wallet', { text: '' })
    const later = line('Her wallet', { date: '2026-11-12', text: 'Cinema', amount: eur(-900) })
    const bus = mlLine({ product: 'Wallet', date: '2026-11-11', text: 'Bus', amount: eur(-300) })
    const bread = mlLine({
      product: 'Wallet',
      date: '2026-11-12',
      text: 'Bread',
      amount: eur(-250),
    })
    const s = world({
      lines: [twin, later],
      recorded: [
        recordedOf(twin, WALLET, 'Wallet'),
        recordedOf(bus, WALLET),
        recordedOf(bread, WALLET),
      ],
      rules: [rule('Her wallet', { account_id: KIDS, mode: 'add' })],
    })
    const part = partOf(s, 'Her wallet')
    expect(part.recorded_on).toBeUndefined()
    expect(part.answer).toEqual({ account_id: KIDS, mode: 'add' })
    expect(part.answer_source).toBe('rule')
  })

  it('MLOVER-02.4 binds Wallet by one of its own rows recorded, however many of its other rows are gone', () => {
    // Wallet's rows recorded: Lunch (in the export), Bus and Bread (deleted in MoneyLover since).
    const lunch = line('Wallet')
    const cinema = line('Wallet', { date: '2026-11-12', text: 'Cinema', amount: eur(-900) })
    const bus = mlLine({ product: 'Wallet', date: '2026-11-11', text: 'Bus', amount: eur(-300) })
    const bread = mlLine({
      product: 'Wallet',
      date: '2026-11-12',
      text: 'Bread',
      amount: eur(-250),
    })
    const s = world({
      lines: [lunch, cinema],
      recorded: [recordedOf(lunch, WALLET), recordedOf(bus, WALLET), recordedOf(bread, WALLET)],
    })
    expect(partOf(s, 'Wallet').recorded_on).toEqual([WALLET])
  })

  it('MLOVER-02.5 takes Wallet 2 for Wallet renamed when half of Wallet’s rows in its days are among its rows', () => {
    // Wallet's rows recorded: Lunch (10 Nov, in the export as Wallet 2), Bus (11 Nov, deleted in
    // MoneyLover since) and Rent (20 Nov, after the export's last day): one of two in its days.
    const lunch = line('Wallet 2')
    const cinema = line('Wallet 2', { date: '2026-11-12', text: 'Cinema', amount: eur(-900) })
    const bus = mlLine({ product: 'Wallet', date: '2026-11-11', text: 'Bus', amount: eur(-300) })
    const rent = mlLine({
      product: 'Wallet',
      date: '2026-11-20',
      text: 'Rent',
      amount: eur(-40000),
    })
    const s = world({
      lines: [lunch, cinema],
      recorded: [
        recordedOf(lunch, WALLET, 'Wallet'),
        recordedOf(bus, WALLET),
        recordedOf(rent, WALLET),
      ],
    })
    const part = partOf(s, 'Wallet 2')
    expect(part.recorded_on).toEqual([WALLET])
    expect(part.answer).toEqual({ account_id: WALLET, mode: 'add' })
  })

  it('MLOVER-02.4 asks, naming both, when the rule names an account other than where its rows are recorded', () => {
    const lunch = line('Wallet')
    const s = world({
      lines: [lunch],
      recorded: [recordedOf(lunch, KIDS)],
      rules: [rule('Wallet', { account_id: WALLET, mode: 'add' })],
    })
    const part = partOf(s, 'Wallet')
    expect(part.answer).toBeNull()
    expect(part.answer_source).toBeNull()
    expect(part.conflict).toEqual([{ account_id: WALLET, mode: 'add' }, { account_id: KIDS }])
    expect(part.recorded_on).toEqual([KIDS])
  })

  it('MLOVER-02.4 binds nothing by a line whose row was deleted since, nor by a replaced line', () => {
    const lunch = line('Wallet')
    const deleted = recordedOf(lunch, KIDS)
    const replaced = recordedOf(lunch, MAIN, 'Wallet', { state: 'replaced' })
    const s = world({
      lines: [lunch],
      recorded: [{ line: deleted.line, row: null }, replaced],
    })
    const part = partOf(s, 'Wallet')
    expect(part.recorded_on).toBeUndefined()
    expect(part.answer).toEqual({ account_id: WALLET, mode: 'add' })
  })

  it('MLOVER-02.4 pre-picks Ignore, not its namesake, for Wallet whose rows are recorded under an archived account', () => {
    const lunch = line('Wallet')
    const archived: Account = { ...ML_ACCOUNTS.kids, archived_at_utc: STAMP }
    const s = world({
      lines: [lunch],
      recorded: [recordedOf(lunch, KIDS)],
      accounts: [ML_ACCOUNTS.main, ML_ACCOUNTS.wallet, archived],
    })
    const part = partOf(s, 'Wallet')
    expect(part.recorded_on).toEqual([KIDS])
    expect(part.ranked.map((r) => r.account_id)).toEqual([WALLET])
    expect(part.answer).toEqual({ ignore: true })
    expect(part.answer_source).toBe('suggested')
  })

  it('MLOVER-02.1 gives a rule kept with no mode the pre-pick’s mode, else Augment', () => {
    const s = world({
      lines: [line('Wallet'), line('Travel card', { amount: usd(-500) })],
      rules: [
        rule('Wallet', { account_id: WALLET }),
        rule('Travel card', { account_id: TRAVEL }, 'USD'),
      ],
    })
    expect(partOf(s, 'Wallet').answer).toEqual({ account_id: WALLET, mode: 'add' })
    expect(partOf(s, 'Travel card').answer).toEqual({ account_id: TRAVEL, mode: 'augment' })
  })

  it('MLOVER-02.1 lets no rule answer with an archived account: the pre-pick answers', () => {
    const archived: Account = { ...ML_ACCOUNTS.kids, archived_at_utc: STAMP }
    const s = world({
      lines: [line('Wallet')],
      accounts: [ML_ACCOUNTS.main, ML_ACCOUNTS.wallet, archived],
      rules: [rule('Wallet', { account_id: KIDS, mode: 'add' })],
    })
    const part = partOf(s, 'Wallet')
    expect(part.answer).toEqual({ account_id: WALLET, mode: 'add' })
    expect(part.answer_source).toBe('suggested')
  })

  it('MLOVER-02.2 pre-picks Ignore when two accounts are suggested alike', () => {
    const twin: Account = { ...ML_ACCOUNTS.wallet, id: asShortId('mlAcctWalt02') }
    const s = world({ lines: [line('Wallet')], accounts: [...ACCOUNTS, twin] })
    const part = partOf(s, 'Wallet')
    expect(part.answer).toEqual({ ignore: true })
    expect(part.answer_source).toBe('suggested')
    expect(part.ranked.map((r) => r.account_id)).toEqual([WALLET, twin.id])
  })
})

describe('moneyLoverParts and moneyLoverPartRule: answers changed, split and repeated', () => {
  it('MLOVER-02.2 pre-picks Augment, not Add, for a cash account that has statement lines', () => {
    const s = world({ lines: [line('Wallet')], statementDays: [[WALLET, '2026-11-08']] })
    expect(partOf(s, 'Wallet').answer).toEqual({ account_id: WALLET, mode: 'augment' })
  })

  it('MLOVER-02.2 never ranks or pre-picks an archived namesake: Ignore, ranked empty', () => {
    const archived: Account = { ...ML_ACCOUNTS.wallet, archived_at_utc: STAMP }
    const s = world({
      lines: [line('Wallet')],
      accounts: [ML_ACCOUNTS.main, archived],
    })
    const part = partOf(s, 'Wallet')
    expect(part.ranked).toEqual([])
    expect(part.answer).toEqual({ ignore: true })
    expect(part.answer_source).toBe('suggested')
  })

  it('MLOVER-02.2 never ranks a deleted namesake', () => {
    const deleted: Account = { ...ML_ACCOUNTS.wallet, deleted_at_utc: STAMP }
    const s = world({ lines: [line('Wallet')], accounts: [ML_ACCOUNTS.main, deleted] })
    expect(partOf(s, 'Wallet').ranked).toEqual([])
    expect(partOf(s, 'Wallet').answer).toEqual({ ignore: true })
  })

  it('MLOVER-02.7 retires the account rule as Wallet is answered Ignore', () => {
    const was = rule('Wallet', { account_id: WALLET, mode: 'add' })
    const next = moneyLoverPartRule(keyOf('Wallet'), { ignore: true }, [was])
    expect(ruleId(next)).not.toBe(was.id)
    expect(next.outcome).toEqual({ ignore: true })
    expect(next.replaces).toEqual([was.id])
  })

  it('MLOVER-02.7 retires every other rule of the part when two devices left two, keeping the answered one', () => {
    const a = rule('Wallet', { account_id: WALLET, mode: 'add' })
    const b = rule('Wallet', { account_id: KIDS, mode: 'add' })
    const next = moneyLoverPartRule(keyOf('Wallet'), { account_id: WALLET, mode: 'add' }, [a, b])
    expect(ruleId(next)).toBe(a.id)
    expect(next.replaces).toEqual([b.id])
    const ignored = moneyLoverPartRule(keyOf('Wallet'), { ignore: true }, [a, b])
    expect(ignored.replaces?.slice().sort()).toEqual([a.id, b.id].sort())
  })

  it('MLOVER-02.7 leaves the rules of other parts alone, also the same account in another currency', () => {
    const eurRule = rule('Wallet', { account_id: WALLET, mode: 'add' })
    const usdRule = rule('Wallet', { account_id: TRAVEL, mode: 'add' }, 'USD')
    const next = moneyLoverPartRule(keyOf('Wallet', 'USD'), { ignore: true }, [eurRule, usdRule])
    expect(next.pattern).toEqual({ type: 'part', part: keyOf('Wallet', 'USD') })
    expect(next.replaces).toEqual([usdRule.id])
  })

  it('MLOVER-02.7 does not ask when two rules differ only in the mode: the answer holds', () => {
    const s = world({
      lines: [line('Wallet')],
      rules: [
        rule('Wallet', { account_id: WALLET, mode: 'add' }),
        rule('Wallet', { account_id: WALLET, mode: 'augment' }),
      ],
    })
    const part = partOf(s, 'Wallet')
    expect(part.conflict).toBeUndefined()
    expect(part.answer_source).toBe('rule')
    expect(part.answer).toMatchObject({ account_id: WALLET })
  })

  it('MLOVER-02.7 asks when one device ignores and another names an account', () => {
    const s = world({
      lines: [line('Wallet')],
      rules: [
        rule('Wallet', { ignore: true }),
        rule('Wallet', { account_id: WALLET, mode: 'add' }),
      ],
    })
    const part = partOf(s, 'Wallet')
    expect(part.answer).toBeNull()
    expect(part.conflict).toHaveLength(2)
    expect(part.conflict).toContainEqual({ ignore: true })
  })

  it("MLOVER-02.7 takes Pavel's staged answer over two rules that disagree", () => {
    const s = world({
      lines: [line('Wallet')],
      answers: { [keyOf('Wallet')]: { account_id: WALLET, mode: 'augment' } },
      rules: [
        rule('Wallet', { account_id: WALLET, mode: 'add' }),
        rule('Wallet', { account_id: KIDS, mode: 'add' }),
      ],
    })
    const part = partOf(s, 'Wallet')
    expect(part.answer).toEqual({ account_id: WALLET, mode: 'augment' })
    expect(part.answer_source).toBe('asked')
    expect(part.conflict).toBeUndefined()
  })

  it('MLOVER-02.4 asks again, naming both, when a staged answer names an account other than where the rows are recorded', () => {
    const lunch = line('Wallet')
    const s = world({
      lines: [lunch],
      recorded: [recordedOf(lunch, WALLET)],
      answers: { [keyOf('Wallet')]: { account_id: KIDS, mode: 'add' } },
    })
    const part = partOf(s, 'Wallet')
    expect(part.answer).toBeNull()
    expect(part.conflict).toEqual([{ account_id: KIDS, mode: 'add' }, { account_id: WALLET }])
  })

  it('MLOVER-02.4 keeps a staged Ignore for a part whose rows are recorded: ignoring adds nothing', () => {
    const lunch = line('Wallet')
    const s = world({
      lines: [lunch],
      recorded: [recordedOf(lunch, WALLET)],
      answers: { [keyOf('Wallet')]: { ignore: true } },
    })
    const part = partOf(s, 'Wallet')
    expect(part.answer).toEqual({ ignore: true })
    expect(part.answer_source).toBe('asked')
    expect(part.conflict).toBeUndefined()
  })

  it('MLOVER-02.4 does not refuse the account the rows are recorded under, in any mode', () => {
    const lunch = line('Wallet')
    const s = world({ lines: [lunch], recorded: [recordedOf(lunch, WALLET)] })
    const part = partOf(s, 'Wallet')
    for (const mode of ['add', 'augment'] as const) {
      expect(
        moneyLoverAnswerRefusal('export.csv', part, { account_id: WALLET, mode }, nameOf),
      ).toBeNull()
    }
  })

  it('MLOVER-02.4 never refuses any answer for a part nothing is recorded for', () => {
    const s = world({ lines: [line('Wallet')] })
    expect(
      moneyLoverAnswerRefusal(
        'export.csv',
        partOf(s, 'Wallet'),
        { account_id: KIDS, mode: 'add' },
        nameOf,
      ),
    ).toBeNull()
  })

  it('MLOVER-02.2 keeps one MoneyLover account in two currencies as two parts, each answered by its own rule and ranking', () => {
    const walletUsd: Account = {
      ...ML_ACCOUNTS.wallet,
      id: asShortId('mlAcctWalU01'),
      balance: usd(0),
    }
    const s = world({
      lines: [line('Wallet'), line('Wallet', { amount: usd(-300) })],
      accounts: [...ACCOUNTS, walletUsd],
      rules: [rule('Wallet', { ignore: true }, 'USD')],
    })
    const parts = (moneyLoverParts(s).get(ML_FILE) ?? []).filter((p) => p.product === 'Wallet')
    expect(parts).toHaveLength(2)
    const eurPart = parts.find((p) => p.key === keyOf('Wallet'))
    const usdPart = parts.find((p) => p.key === keyOf('Wallet', 'USD'))
    expect(eurPart?.answer).toEqual({ account_id: WALLET, mode: 'add' })
    expect(eurPart?.answer_source).toBe('suggested')
    expect(eurPart?.ranked.map((r) => r.account_id)).toEqual([WALLET])
    expect(usdPart?.answer).toEqual({ ignore: true })
    expect(usdPart?.answer_source).toBe('rule')
    expect(usdPart?.ranked.map((r) => r.account_id)).toEqual([walletUsd.id])
  })

  it('MLOVER-02.5 binds a rename to the account of the rows, not to an account of the new name', () => {
    // "Wallet 2" has rows recorded under Kids wallet as "Wallet"; an account named "Wallet 2" exists too.
    const renamed = line('Wallet 2')
    const namesake: Account = {
      ...ML_ACCOUNTS.wallet,
      id: asShortId('mlAcctWal201'),
      name: 'Wallet 2',
    }
    const s = world({
      lines: [renamed],
      accounts: [...ACCOUNTS, namesake],
      recorded: [recordedOf(renamed, KIDS, 'Wallet')],
    })
    const part = partOf(s, 'Wallet 2')
    expect(part.recorded_on).toEqual([KIDS])
    expect(part.answer).toEqual({ account_id: KIDS, mode: 'add' })
  })
})
