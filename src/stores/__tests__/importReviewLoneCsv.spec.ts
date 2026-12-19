import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  cardPayment,
  CURRENT_PART,
  RAINY_PART,
  setupImportHarness,
  teardownImportHarness,
  type ImportHarness,
} from '@/components/import/__tests__/harness'
import { held } from '@/components/budgets/__tests__/dbInitMock'
import type { ImportRuleInput } from '@/db/repositories/ImportRulesRepository'
import type { ShortId } from '@/db/shortId'
import type { ImportRuleOutcome } from '@/db/types'
import { csv, row } from '@/import/__tests__/csvFixtures'
import { holderKey, ibanKey, type FileIdentity } from '@/import/identity'
import type { PartView } from '@/import/types'

vi.mock('@/db/init', async () => (await import('@/components/budgets/__tests__/dbInitMock')).dbInit)

// MTKR-330: a Revolut CSV staged without its PDF names no holder and no IBAN. Pavel (2026-12-16):
// "Yeah, balance is a great differentiator too. In the odd case it is the same, ask the user to
// manually provide the account we're importing." Every name, IBAN and amount is made up.

let h: ImportHarness
beforeEach(async () => {
  h = await setupImportHarness()
})
afterEach(() => teardownImportHarness(h))

/** Anna's account PDF, as a rule kept from it remembers whose it was. */
const ANNA: FileIdentity = {
  iban: ibanKey('DE00 1111 2222 3333 4444 55'),
  holders: [holderKey('Anna Example')],
}

/** A part rule as an earlier Import kept it: the family's question, for Anna's statement. */
async function partRule(part: string, outcome: ImportRuleOutcome) {
  await h.store.saveRule({
    source: null,
    account_id: null,
    pattern: { type: 'part', part, identity: ANNA },
    outcome,
  })
}

/** Anna's rules: her Current is Revolut EUR, her pocket "Rainy day" the account Rainy day. */
async function annasRules() {
  await partRule('revolut|Current|EUR|', { account_id: h.ids.revolut })
  await partRule('revolut|Deposit|EUR|Rainy day', { account_id: h.ids.rainy })
}

/** The account holds `euros` at noon on 31 Oct 2026 (a balance correction). */
const holds = (account: ShortId, euros: number) =>
  h.holds(account, euros.toFixed(2), '2026-10-31 12:00:00')

const money = (cents: number) => (cents / 100).toFixed(2)

/**
 * A month's CSV that opens at `opening` €: Lidl −12.34 on the 3rd, then 200.00 moved into "Rainy
 * day" on the 6th (out of Current, into the pocket). `month` is 'YYYY-MM', November by default.
 */
function monthCsv(opening: number, month = '2026-11'): string {
  const start = Math.round(opening * 100)
  const move = (product: string, amount: string, balance: string) =>
    row({
      Type: 'Transfer',
      Product: product,
      Description: 'To EUR Rainy day',
      'Started Date': `${month}-06 09:00:00`,
      'Completed Date': `${month}-06 09:00:00`,
      Amount: amount,
      Balance: balance,
    })
  return csv(
    cardPayment('Lidl', `${month}-03 18:41:07`, '-12.34', { Balance: money(start - 1234) }),
    move('Current', '-200.00', money(start - 1234 - 20000)),
    move('Deposit', '200.00', '200.00'),
  )
}

/** Lidl is known (Groceries), so its lines are complete and an Import takes them. */
const knownLidl = () =>
  h.store.saveRule({
    source: null,
    account_id: null,
    pattern: { type: 'text', text: 'Lidl', prefix: false, kind: null, sign: null },
    outcome: { category_id: h.ids.groceries },
  })

const partOf = (key: string): PartView => h.store.files[0]!.parts.find((p) => p.key === key)!

/** The rules staged so far, to be saved with the next Import. */
const stagedRules = async () => (await held.staging!.value<ImportRuleInput[]>('rules')) ?? []

/**
 * The part rules among `rules`, by question: their question, account (null: ignore), statement
 * and the Current account of a CSV alone they were kept with (`via`).
 */
const partRules = (rules: readonly ImportRuleInput[]) =>
  rules
    .flatMap((r) =>
      r.pattern.type === 'part'
        ? [
            [
              r.pattern.part,
              r.outcome.account_id ?? null,
              r.pattern.identity ?? null,
              r.pattern.via ?? null,
            ] as const,
          ]
        : [],
    )
    .sort((a, b) => a[0].localeCompare(b[0]) || String(a[3]).localeCompare(String(b[3])))

/** A part rule kept with no statement: before statements were kept, or for a CSV alone. */
const bareRule = (part: string, outcome: ImportRuleOutcome) =>
  h.store.saveRule({ source: null, account_id: null, pattern: { type: 'part', part }, outcome })

/** A part rule kept from a CSV alone whose Current was the account `via`. */
const viaRule = (part: string, via: ShortId, outcome: ImportRuleOutcome) =>
  h.store.saveRule({
    source: null,
    account_id: null,
    pattern: { type: 'part', part, via },
    outcome,
  })

const RAINY_FAMILY = 'revolut|Deposit|EUR|Rainy day'

/** Every part rule row, deleted ones too: id, question, when it was written, deleted when. */
const ruleRows = () =>
  held.db!.exec<{ id: string; updated_at_utc: string; deleted_at_utc: string | null }>(
    `SELECT id, updated_at_utc, deleted_at_utc FROM import_rules
     WHERE json_extract(pattern, '$.type') = 'part' ORDER BY id`,
  )

describe('a CSV staged alone: a rule answers it only when its balance continues the rule’s account', () => {
  it("STMT-03.22 Anna's own monthly CSV, continuing her Current's balance, goes in unasked, its pocket too", async () => {
    await annasRules()
    await holds(h.ids.revolut, 1000)
    await h.drop(monthCsv(1000), 'november.csv')
    expect(h.store.phase).toBe('review')
    expect(partOf(CURRENT_PART)).toMatchObject({
      answer: { account_id: h.ids.revolut },
      answer_source: 'balance',
    })
    // The pocket has no balance of its own to compare: the Current's balance shows whose the
    // file is, and her pocket's rule answers it.
    expect(partOf(RAINY_PART)).toMatchObject({
      answer: { account_id: h.ids.rainy },
      answer_source: 'rule',
    })
  })

  it("STMT-03.22 another holder's CSV, opening at another balance, is asked, each part pre-picked with the rule's account", async () => {
    await annasRules()
    await holds(h.ids.revolut, 1000)
    await h.drop(monthCsv(250), 'bea.csv')
    expect(h.store.phase).toBe('accounts')
    const current = partOf(CURRENT_PART)
    expect(current.answer).toBeNull()
    expect(current.cannot_tell).toBeUndefined()
    expect(current.ranked[0]).toMatchObject({ account_id: h.ids.revolut, reasons: ['Your rule'] })
    const rainy = partOf(RAINY_PART)
    expect(rainy.answer).toBeNull()
    expect(rainy.ranked[0]).toMatchObject({ account_id: h.ids.rainy })
  })

  it('STMT-03.22 a rule account with no rows yet has no balance to compare: the part is asked with nothing pre-picked', async () => {
    await annasRules()
    // Revolut EUR holds nothing yet: a CSV opening at 1000.00 cannot be told from it…
    await h.drop(monthCsv(1000), 'november.csv')
    expect(h.store.phase).toBe('accounts')
    expect(partOf(CURRENT_PART)).toMatchObject({ answer: null, cannot_tell: true })
    await h.store.removeFile(h.store.files[0]!.id)
    // …nor one opening at 0.00: an empty account's 0.00 is no balance it continues.
    await h.drop(monthCsv(0), 'first.csv')
    expect(partOf(CURRENT_PART)).toMatchObject({ answer: null, cannot_tell: true })
    expect(partOf(CURRENT_PART).ranked.flatMap((r) => r.reasons)).not.toContain(
      "The file's opening balance continues its balance",
    )
  })

  it('STMT-03.22 an opening that continues two accounts cannot tell them apart: the part is asked with nothing pre-picked', async () => {
    await annasRules()
    await holds(h.ids.revolut, 1000)
    await holds(h.ids.joint, 1000)
    await h.drop(monthCsv(1000), 'november.csv')
    expect(h.store.phase).toBe('accounts')
    const current = partOf(CURRENT_PART)
    expect(current).toMatchObject({ answer: null, cannot_tell: true })
    // Nor is any other part of the file pre-picked: its rule may be another holder's.
    expect(partOf(RAINY_PART)).toMatchObject({ answer: null, cannot_tell: true })
    // Both stay suggested, each with the balance among its reasons.
    expect(
      current.ranked
        .filter((r) => r.reasons.includes("The file's opening balance continues its balance"))
        .map((r) => r.account_id),
    ).toEqual([h.ids.revolut, h.ids.joint])
  })

  it('STMT-03.22 a balance that continues an account no Current rule names answers the Current, and no pocket by its rule', async () => {
    // Only the pocket has a rule: the Current was answered by its balance before and kept none.
    await partRule('revolut|Deposit|EUR|Rainy day', { account_id: h.ids.rainy })
    await holds(h.ids.revolut, 1000)
    await h.drop(monthCsv(1000), 'november.csv')
    expect(partOf(CURRENT_PART)).toMatchObject({
      answer: { account_id: h.ids.revolut },
      answer_source: 'balance',
    })
    const rainy = partOf(RAINY_PART)
    expect(rainy.answer).toBeNull()
    expect(rainy.ranked[0]).toMatchObject({ account_id: h.ids.rainy })
  })

  it("STMT-03.22 month after month: the next CSV alone opens at the balance the last one's Import left, and goes in unasked", async () => {
    await knownLidl()
    await annasRules()
    await holds(h.ids.revolut, 1000)
    await h.drop(monthCsv(1000), 'november.csv')
    expect(h.store.phase).toBe('review')
    await h.store.importSelected()
    h.store.dismissResult()
    expect(h.store.staged).toHaveLength(0)
    // November closed at 1000.00 − 12.34 − 200.00 = 787.66: December opens there.
    await h.drop(monthCsv(787.66, '2026-12'), 'december.csv')
    expect(h.store.phase).toBe('review')
    expect(partOf(CURRENT_PART)).toMatchObject({ answer: { account_id: h.ids.revolut } })
    expect(partOf(RAINY_PART)).toMatchObject({
      answer: { account_id: h.ids.rainy },
      answer_source: 'rule',
    })
  })

  it('STMT-03.22 STMT-03.23 a Current its balance answered keeps a rule as an answer does: the next CSV alone goes in unasked', async () => {
    await knownLidl()
    await holds(h.ids.revolut, 1000)
    const november = await h.drop(monthCsv(1000), 'november.csv')
    // The Current is answered by its balance; only the pocket is asked, and answered as Review does.
    expect(partOf(CURRENT_PART)).toMatchObject({ answer_source: 'balance' })
    await h.store.answerParts([
      { parts: [{ fileId: november.id, part: RAINY_PART }], answer: { account_id: h.ids.rainy } },
    ])
    // Reviewing the question stages the Current's rule beside the pocket's, for no statement.
    expect(partRules(await stagedRules())).toEqual([
      ['revolut|Current|EUR|', h.ids.revolut, null, null],
      ['revolut|Deposit|EUR|Rainy day', h.ids.rainy, null, h.ids.revolut],
    ])
    expect(partOf(CURRENT_PART)).toMatchObject({ answer_source: 'balance' })
    await h.store.importSelected()
    h.store.dismissResult()
    expect(partRules(h.store.rules)).toEqual([
      ['revolut|Current|EUR|', h.ids.revolut, null, null],
      ['revolut|Deposit|EUR|Rainy day', h.ids.rainy, null, h.ids.revolut],
    ])
    await h.drop(monthCsv(787.66, '2026-12'), 'december.csv')
    expect(h.store.phase).toBe('review')
    expect(partOf(RAINY_PART)).toMatchObject({
      answer: { account_id: h.ids.rainy },
      answer_source: 'rule',
    })
  })

  it('STMT-03.22 STMT-03.23 an Import keeps the rule of a Current its balance answered when no question was asked', async () => {
    await knownLidl()
    await holds(h.ids.revolut, 1000)
    // Lidl alone: the Current is the only part, answered by its balance, so nothing is asked.
    await h.drop(
      csv(cardPayment('Lidl', '2026-11-03 18:41:07', '-12.34', { Balance: '987.66' })),
      'november.csv',
    )
    expect(h.store.phase).toBe('review')
    expect(await stagedRules()).toEqual([])
    await h.store.importSelected()
    h.store.dismissResult()
    expect(partRules(h.store.rules)).toEqual([['revolut|Current|EUR|', h.ids.revolut, null, null]])
  })

  it('STMT-03.22 STMT-03.23 a Current whose balance continues the account its rule names keeps no second rule', async () => {
    await knownLidl()
    await annasRules()
    await holds(h.ids.revolut, 1000)
    await h.drop(monthCsv(1000), 'november.csv')
    await h.store.importSelected()
    h.store.dismissResult()
    // Anna's own rules stay the only ones: nothing is written again each month.
    expect(partRules(h.store.rules)).toEqual([
      ['revolut|Current|EUR|', h.ids.revolut, ANNA, null],
      ['revolut|Deposit|EUR|Rainy day', h.ids.rainy, ANNA, null],
    ])
  })

  it('STMT-03.22 an Ignore rule answers a pocket of a CSV its balance vouched for, and no other', async () => {
    await partRule('revolut|Current|EUR|', { account_id: h.ids.revolut })
    await partRule('revolut|Deposit|EUR|Rainy day', { ignore: true })
    await holds(h.ids.revolut, 1000)
    await h.drop(monthCsv(1000), 'november.csv')
    expect(partOf(RAINY_PART)).toMatchObject({ answer: { ignore: true }, answer_source: 'rule' })
    await h.store.removeFile(h.store.files[0]!.id)
    await h.drop(monthCsv(250), 'bea.csv')
    expect(partOf(RAINY_PART).answer).toBeNull()
  })

  it('STMT-03.22 a CSV alone some of whose lines an Import took keeps its parts answered as then', async () => {
    await knownLidl()
    await annasRules()
    await holds(h.ids.revolut, 1000)
    const file = await h.drop(monthCsv(1000), 'november.csv')
    // The move into the pocket waits; Lidl, the line whose balance vouched for the file, goes in.
    await h.store.setTicked([`${file.id}:1`, `${file.id}:2`], false)
    await h.store.importSelected()
    h.store.dismissResult()
    expect(h.store.staged.map((l) => l.ref)).toEqual([`${file.id}:1`, `${file.id}:2`])
    expect(h.store.phase).toBe('review')
    expect(partOf(CURRENT_PART).answer).toEqual({ account_id: h.ids.revolut })
    expect(partOf(RAINY_PART)).toMatchObject({
      answer: { account_id: h.ids.rainy },
      answer_source: 'rule',
    })
  })
})

describe('a CSV alone: whose its other parts are, by the Current account its balance shows (MTKR-330 review)', () => {
  it("STMT-03.22 a pocket rule kept with no statement never answers a CSV alone: another holder's pocket of the same name is asked", async () => {
    // Bea's Current rule and Anna's pocket rule were both kept for a CSV alone, before anchors.
    await bareRule('revolut|Current|EUR|', { account_id: h.ids.joint })
    await bareRule('revolut|Deposit|EUR|Rainy day', { account_id: h.ids.rainy })
    await holds(h.ids.joint, 1000)
    await h.drop(monthCsv(1000), 'bea.csv')
    expect(partOf(CURRENT_PART)).toMatchObject({ answer: { account_id: h.ids.joint } })
    expect(partOf(RAINY_PART).answer).toBeNull()
    expect(partOf(RAINY_PART).ranked[0]).toMatchObject({ account_id: h.ids.rainy })
  })

  it("STMT-03.22 STMT-03.16 a statement's pocket rule answers a CSV alone only when that statement's Current rule names the account it continues", async () => {
    // Bea's and Anna's Current rules keep no statement; Anna's pocket rule keeps hers (her PDF).
    await bareRule('revolut|Current|EUR|', { account_id: h.ids.joint })
    await bareRule('revolut|Current|EUR|', { account_id: h.ids.revolut })
    await partRule('revolut|Deposit|EUR|Rainy day', { account_id: h.ids.rainy })
    await holds(h.ids.joint, 1000)
    await holds(h.ids.revolut, 2000)
    await h.drop(monthCsv(1000), 'bea.csv')
    expect(partOf(CURRENT_PART)).toMatchObject({ answer: { account_id: h.ids.joint } })
    expect(partOf(RAINY_PART).answer).toBeNull()
    await h.store.removeFile(h.store.files[0]!.id)
    // Anna's own rules keep her statement: Bea's CSV, vouched by her Current, is not hers.
    await partRule('revolut|Current|EUR|', { account_id: h.ids.revolut })
    await h.drop(monthCsv(1000), 'bea.csv')
    expect(partOf(RAINY_PART).answer).toBeNull()
  })

  it("STMT-03.22 Pavel's rules as they are: his CSV alone asks once for its pocket, pre-picked, and the month after goes in unasked", async () => {
    // A Current and a pocket rule kept for the CSV's own source before statements were kept, and
    // the pocket's rule kept for his PDF.
    for (const part of ['revolut-csv|Current|EUR|', 'revolut-csv|Deposit|EUR|Rainy day'])
      await h.store.saveRule({
        source: 'revolut-csv',
        account_id: null,
        pattern: { type: 'part', part },
        outcome: { account_id: part.includes('Current') ? h.ids.revolut : h.ids.rainy },
      })
    await partRule('revolut|Deposit|EUR|Rainy day', { account_id: h.ids.rainy })
    await knownLidl()
    await holds(h.ids.revolut, 1000)
    const november = await h.drop(monthCsv(1000), 'november.csv')
    expect(partOf(CURRENT_PART)).toMatchObject({ answer: { account_id: h.ids.revolut } })
    expect(partOf(RAINY_PART).answer).toBeNull()
    expect(partOf(RAINY_PART).ranked[0]).toMatchObject({ account_id: h.ids.rainy })
    // Review: the pocket's rule is kept with the CSV's Current account as its statement.
    await h.store.answerParts([
      { parts: [{ fileId: november.id, part: RAINY_PART }], answer: { account_id: h.ids.rainy } },
    ])
    await h.store.importSelected()
    h.store.dismissResult()
    expect(partRules(h.store.rules)).toContainEqual([
      'revolut|Deposit|EUR|Rainy day',
      h.ids.rainy,
      null,
      h.ids.revolut,
    ])
    await h.drop(monthCsv(787.66, '2026-12'), 'december.csv')
    expect(h.store.phase).toBe('review')
    expect(partOf(RAINY_PART)).toMatchObject({
      answer: { account_id: h.ids.rainy },
      answer_source: 'rule',
    })
  })

  it("STMT-03.22 a rule anchored to one Current account never answers another's CSV alone", async () => {
    await bareRule('revolut|Current|EUR|', { account_id: h.ids.revolut })
    await bareRule('revolut|Current|EUR|', { account_id: h.ids.joint })
    await h.store.saveRule({
      source: null,
      account_id: null,
      pattern: { type: 'part', part: 'revolut|Deposit|EUR|Rainy day', via: h.ids.revolut },
      outcome: { account_id: h.ids.rainy },
    })
    await holds(h.ids.joint, 1000)
    await holds(h.ids.revolut, 2000)
    await h.drop(monthCsv(1000), 'bea.csv')
    expect(partOf(RAINY_PART).answer).toBeNull()
    await h.store.removeFile(h.store.files[0]!.id)
    await h.drop(monthCsv(2000), 'anna.csv')
    expect(partOf(RAINY_PART)).toMatchObject({ answer: { account_id: h.ids.rainy } })
  })

  it('STMT-03.22 the pocket answered with the Current in one step keeps that Current as its statement; answered before it, it follows it', async () => {
    await holds(h.ids.revolut, 300)
    const file = await h.drop(monthCsv(1000), 'november.csv')
    expect(partOf(CURRENT_PART).answer).toBeNull()
    // The pocket first, alone: no Current yet, no statement.
    await h.store.answerPart(file.id, RAINY_PART, { account_id: h.ids.rainy })
    expect(partRules(await stagedRules())).toEqual([
      ['revolut|Deposit|EUR|Rainy day', h.ids.rainy, null, null],
    ])
    // The Current answered after it: the pocket's staged rule follows it.
    await h.store.answerPart(file.id, CURRENT_PART, { account_id: h.ids.joint })
    expect(partRules(await stagedRules())).toEqual([
      ['revolut|Current|EUR|', h.ids.joint, null, null],
      ['revolut|Deposit|EUR|Rainy day', h.ids.rainy, null, h.ids.joint],
    ])
    // Changed in one step, the pocket listed first: the Current given in that step.
    await h.store.answerParts([
      { parts: [{ fileId: file.id, part: RAINY_PART }], answer: { account_id: h.ids.holiday } },
      { parts: [{ fileId: file.id, part: CURRENT_PART }], answer: { account_id: h.ids.revolut } },
    ])
    expect(partRules(await stagedRules())).toEqual([
      ['revolut|Current|EUR|', h.ids.revolut, null, null],
      ['revolut|Deposit|EUR|Rainy day', h.ids.holiday, null, h.ids.revolut],
    ])
  })

  it("STMT-03.23 STMT-03.22 an answer replaces the saved rule of its own CSV's statement, never another's", async () => {
    const anchored = (via: ShortId, outcome: ImportRuleOutcome) =>
      h.store.saveRule({
        source: null,
        account_id: null,
        pattern: { type: 'part', part: 'revolut|Deposit|EUR|Rainy day', via },
        outcome,
      })
    await bareRule('revolut|Current|EUR|', { account_id: h.ids.revolut })
    await bareRule('revolut|Current|EUR|', { account_id: h.ids.joint })
    await anchored(h.ids.revolut, { account_id: h.ids.rainy })
    await anchored(h.ids.joint, { account_id: h.ids.holiday })
    await holds(h.ids.joint, 1000)
    const bea = await h.drop(monthCsv(1000), 'bea.csv')
    expect(partOf(RAINY_PART)).toMatchObject({ answer: { account_id: h.ids.holiday } })
    // Bea leaves her pocket out: her rule goes with the Import, Anna's stays.
    await h.store.answerPart(bea.id, RAINY_PART, { ignore: true })
    const [staged] = (await stagedRules()).filter((r) => r.pattern.type === 'part')
    const ids = Object.fromEntries(
      h.store.rules.flatMap((r) =>
        r.pattern.type === 'part' && r.pattern.via ? [[r.pattern.via, r.id]] : [],
      ),
    )
    expect(staged!.replaces).toEqual([ids[h.ids.joint]])
  })

  it("STMT-03.22 an opening of exactly 0.00 never vouches: another holder's first CSV is asked, nothing pre-picked", async () => {
    // Anna's account was emptied: it holds 0.00, with rows.
    await annasRules()
    await holds(h.ids.revolut, 0)
    await h.drop(monthCsv(0), 'bea-first.csv')
    expect(h.store.phase).toBe('accounts')
    expect(partOf(CURRENT_PART)).toMatchObject({ answer: null, cannot_tell: true })
    expect(partOf(RAINY_PART)).toMatchObject({ answer: null, cannot_tell: true })
  })

  it('STMT-03.22 a line of last month left waiting: the next CSV alone opens elsewhere and is asked, pre-picked', async () => {
    await knownLidl()
    await annasRules()
    await holds(h.ids.revolut, 1000)
    const november = await h.drop(monthCsv(1000), 'november.csv')
    await h.store.setTicked([`${november.id}:1`, `${november.id}:2`], false)
    await h.store.importSelected()
    h.store.dismissResult()
    await h.drop(monthCsv(787.66, '2026-12'), 'december.csv')
    const december = h.store.files.find((f) => f.name === 'december.csv')!
    const current = december.parts.find((p) => p.key === CURRENT_PART)!
    expect(h.store.phase).toBe('accounts')
    expect(current.answer).toBeNull()
    expect(current.cannot_tell).toBeUndefined()
    expect(current.ranked[0]).toMatchObject({ account_id: h.ids.revolut })
  })

  it('STMT-03.23 STMT-03.22 a rule of a Current its balance answered, deleted in the rules list, is not brought back; an answer is', async () => {
    await knownLidl()
    await holds(h.ids.revolut, 1000)
    const lidl = (month: string, balance: string) =>
      csv(cardPayment('Lidl', `${month}-03 18:41:07`, '-12.34', { Balance: balance }))
    await h.drop(lidl('2026-11', '987.66'), 'nov.csv')
    await h.store.importSelected()
    h.store.dismissResult()
    const [kept] = await ruleRows()
    expect(kept).toMatchObject({ deleted_at_utc: null })
    // December writes nothing again.
    h.tick()
    await h.drop(lidl('2026-12', '975.32'), 'dec.csv')
    await h.store.importSelected()
    h.store.dismissResult()
    expect(await ruleRows()).toEqual([kept])
    // Deleted by Pavel: January's Current, answered by its balance again, keeps none.
    await h.store.removeRule(kept!.id as never)
    const [deleted] = await ruleRows()
    h.tick()
    await h.drop(monthCsv(975.32, '2027-01'), 'jan.csv')
    const january = h.store.files[0]!
    expect(partOf(CURRENT_PART)).toMatchObject({ answer_source: 'balance' })
    await h.store.answerPart(january.id, RAINY_PART, { account_id: h.ids.rainy })
    expect(partRules(await stagedRules()).map((r) => r[0])).toEqual([
      'revolut|Deposit|EUR|Rainy day',
    ])
    await h.store.importSelected()
    h.store.dismissResult()
    expect((await ruleRows()).find((r) => r.id === kept!.id)).toEqual(deleted)
    // His own answer in the question brings it back.
    h.tick()
    const february = await h.drop(lidl('2027-02', '450.00'), 'feb.csv')
    await h.store.answerPart(february.id, CURRENT_PART, { account_id: h.ids.revolut })
    await h.store.importSelected()
    h.store.dismissResult()
    expect((await ruleRows()).find((r) => r.id === kept!.id)).toMatchObject({
      deleted_at_utc: null,
    })
  })
})

describe('a CSV alone: its Current account, by the balance or by the answer, says whose its parts are (MTKR-330 re-check)', () => {
  it("STMT-03.22 a Current changed by hand to another account says whose the CSV is: the old account's pocket rule neither answers nor suggests", async () => {
    await knownLidl()
    await bareRule('revolut|Current|EUR|', { account_id: h.ids.revolut })
    await viaRule(RAINY_FAMILY, h.ids.revolut, { account_id: h.ids.rainy })
    await holds(h.ids.revolut, 1000)
    const file = await h.drop(monthCsv(1000), 'bea.csv')
    expect(partOf(RAINY_PART)).toMatchObject({
      answer: { account_id: h.ids.rainy },
      answer_source: 'rule',
    })
    // "Change" on the Current: the file is Bea's, Joint EUR's statement.
    await h.store.answerPart(file.id, CURRENT_PART, { account_id: h.ids.joint })
    expect(h.store.phase).toBe('accounts')
    const rainy = partOf(RAINY_PART)
    expect(rainy.answer).toBeNull()
    expect(rainy.ranked.find((r) => r.account_id === h.ids.rainy)!.reasons).not.toContain(
      'Your rule',
    )
  })

  it("STMT-03.22 a CSV whose balance cannot tell: picking its Current brings in that account's pocket rules", async () => {
    await bareRule('revolut|Current|EUR|', { account_id: h.ids.revolut })
    await viaRule(RAINY_FAMILY, h.ids.revolut, { account_id: h.ids.rainy })
    await holds(h.ids.revolut, 1000)
    await holds(h.ids.joint, 1000)
    const file = await h.drop(monthCsv(1000), 'anna.csv')
    expect(partOf(RAINY_PART)).toMatchObject({ answer: null, cannot_tell: true })
    await h.store.answerPart(file.id, CURRENT_PART, { account_id: h.ids.revolut })
    const rainy = partOf(RAINY_PART)
    expect(rainy).toMatchObject({ answer: { account_id: h.ids.rainy }, answer_source: 'rule' })
    expect(rainy.cannot_tell).toBeUndefined()
    expect(h.store.phase).toBe('review')
  })

  it('STMT-03.22 a month that opens at 0.00 costs one answer: the Current, and its pockets follow', async () => {
    await bareRule('revolut|Current|EUR|', { account_id: h.ids.revolut })
    await viaRule(RAINY_FAMILY, h.ids.revolut, { account_id: h.ids.rainy })
    // Emptied at the end of last month.
    await holds(h.ids.revolut, 0)
    const file = await h.drop(monthCsv(0), 'emptied.csv')
    expect(partOf(CURRENT_PART)).toMatchObject({ answer: null, cannot_tell: true })
    await h.store.answerPart(file.id, CURRENT_PART, { account_id: h.ids.revolut })
    expect(partOf(RAINY_PART)).toMatchObject({
      answer: { account_id: h.ids.rainy },
      answer_source: 'rule',
    })
    expect(h.store.phase).toBe('review')
  })

  it("STMT-03.22 a pocket rule kept with the account the balance continues vouches on its own, the Current's rule deleted", async () => {
    await knownLidl()
    await viaRule(RAINY_FAMILY, h.ids.revolut, { account_id: h.ids.rainy })
    await holds(h.ids.revolut, 1000)
    await h.drop(monthCsv(1000), 'november.csv')
    expect(partOf(CURRENT_PART)).toMatchObject({
      answer: { account_id: h.ids.revolut },
      answer_source: 'balance',
    })
    expect(partOf(RAINY_PART)).toMatchObject({
      answer: { account_id: h.ids.rainy },
      answer_source: 'rule',
    })
    expect(h.store.phase).toBe('review')
  })

  it("STMT-03.22 STMT-03.16 a vouched CSV alone's pocket is not even suggested the account another Current account's pocket rule names", async () => {
    await bareRule('revolut|Current|EUR|', { account_id: h.ids.revolut })
    await viaRule(RAINY_FAMILY, h.ids.joint, { account_id: h.ids.holiday })
    await holds(h.ids.revolut, 1000)
    await h.drop(monthCsv(1000), 'anna.csv')
    const rainy = partOf(RAINY_PART)
    expect(rainy.answer).toBeNull()
    expect(rainy.ranked[0]!.account_id).toBe(h.ids.rainy)
    expect(rainy.ranked.find((r) => r.account_id === h.ids.holiday)!.reasons).toEqual([])
  })
})

describe('a CSV alone: what an answer and its balance keep (MTKR-330 re-check)', () => {
  it("STMT-03.23 STMT-03.22 a pocket changed to Ignore in a CSV alone its statement's rules vouched for holds the month after", async () => {
    await knownLidl()
    // With the pocket left out, the move out of the Current is an expense: known, so it goes in.
    await h.store.saveRule({
      source: null,
      account_id: null,
      pattern: { type: 'text', text: 'To EUR Rainy day', prefix: false, kind: null, sign: null },
      outcome: { category_id: h.ids.savings },
    })
    await annasRules()
    await holds(h.ids.revolut, 1000)
    const november = await h.drop(monthCsv(1000), 'november.csv')
    expect(partOf(RAINY_PART)).toMatchObject({
      answer: { account_id: h.ids.rainy },
      answer_source: 'rule',
    })
    await h.store.answerPart(november.id, RAINY_PART, { ignore: true })
    await h.store.importSelected()
    h.store.dismissResult()
    // Her statement's rule naming Rainy day went with the Import; the Ignore is kept with her
    // Current account as its statement.
    expect(partRules(h.store.rules)).toEqual([
      ['revolut|Current|EUR|', h.ids.revolut, ANNA, null],
      [RAINY_FAMILY, null, null, h.ids.revolut],
    ])
    // The pocket's 200.00 was left out: November closed at 1000.00 − 12.34 − 200.00 = 787.66.
    await h.drop(monthCsv(787.66, '2026-12'), 'december.csv')
    expect(h.store.phase).toBe('review')
    expect(partOf(RAINY_PART)).toMatchObject({ answer: { ignore: true }, answer_source: 'rule' })
  })

  it("STMT-03.23 STMT-03.22 a pocket changed to another account in a CSV alone its statement's rules vouched for takes it the month after", async () => {
    await knownLidl()
    await annasRules()
    await holds(h.ids.revolut, 1000)
    const november = await h.drop(monthCsv(1000), 'november.csv')
    await h.store.answerPart(november.id, RAINY_PART, { account_id: h.ids.holiday })
    await h.store.importSelected()
    h.store.dismissResult()
    expect(partRules(h.store.rules)).toEqual([
      ['revolut|Current|EUR|', h.ids.revolut, ANNA, null],
      [RAINY_FAMILY, h.ids.holiday, null, h.ids.revolut],
    ])
    await h.drop(monthCsv(787.66, '2026-12'), 'december.csv')
    expect(h.store.phase).toBe('review')
    expect(partOf(RAINY_PART)).toMatchObject({
      answer: { account_id: h.ids.holiday },
      answer_source: 'rule',
    })
  })

  it('STMT-03.23 STMT-03.22 a pocket changed with its Current in one step replaces no rule of the statement the balance showed before', async () => {
    await annasRules()
    await holds(h.ids.revolut, 1000)
    const november = await h.drop(monthCsv(1000), 'november.csv')
    // The file is Bea's after all: her Joint EUR, and her pocket is the account Holiday.
    await h.store.answerParts([
      { parts: [{ fileId: november.id, part: CURRENT_PART }], answer: { account_id: h.ids.joint } },
      { parts: [{ fileId: november.id, part: RAINY_PART }], answer: { account_id: h.ids.holiday } },
    ])
    const staged = (await stagedRules()).filter((r) => r.pattern.type === 'part')
    expect(partRules(staged)).toEqual([
      ['revolut|Current|EUR|', h.ids.joint, null, null],
      [RAINY_FAMILY, h.ids.holiday, null, h.ids.joint],
    ])
    // Anna's rules stay: they are her statement's, not this one's.
    expect(staged.flatMap((r) => r.replaces ?? [])).toEqual([])
  })

  it('STMT-03.23 a Current its balance answered keeps no rule that would replace one the user gave: his Ignore stays', async () => {
    await knownLidl()
    await bareRule('revolut|Current|EUR|', { ignore: true })
    await holds(h.ids.revolut, 1000)
    await h.drop(
      csv(cardPayment('Lidl', '2026-11-03 18:41:07', '-12.34', { Balance: '987.66' })),
      'november.csv',
    )
    expect(partOf(CURRENT_PART)).toMatchObject({
      answer: { account_id: h.ids.revolut },
      answer_source: 'balance',
    })
    await h.store.importSelected()
    h.store.dismissResult()
    expect(await ruleRows()).toEqual([expect.objectContaining({ deleted_at_utc: null })])
    expect(partRules(h.store.rules)).toEqual([['revolut|Current|EUR|', null, null, null]])
  })
})

describe('a CSV alone some of whose lines an Import took: its Current changed by hand (MTKR-338)', () => {
  const partIn = (fileId: string, key: string): PartView =>
    h.store.files.find((f) => f.id === fileId)!.parts.find((p) => p.key === key)!

  /** The accounts the Import wrote the live transactions of `cents` on, as [from, to]. */
  const accountsOfAmount = async (cents: number) =>
    (
      await held.db!.exec<{ a: string | null; b: string | null }>(
        `SELECT account_id__from AS a, account_id__to AS b FROM transactions
         WHERE deleted_at_utc IS NULL AND abs(amount_value__from) = ?`,
        [cents],
      )
    ).map((r) => [r.a, r.b])

  /** Lidl, the line the file's balance was read from, goes in; the move into the pocket waits. */
  async function importLidlOnly(fileId: string) {
    await h.store.setTicked([`${fileId}:1`, `${fileId}:2`], false)
    await h.store.importSelected()
    h.store.dismissResult()
  }

  /** Revolut EUR's statement rules: its Current, and its pocket "Rainy day" kept with it. */
  async function revolutsRules() {
    await bareRule('revolut|Current|EUR|', { account_id: h.ids.revolut })
    await viaRule(RAINY_FAMILY, h.ids.revolut, { account_id: h.ids.rainy })
  }

  it("STMT-03.27 the Current changed by hand to another account after a partial Import: the pocket the old account's rule answered is asked, and the lines imported stay", async () => {
    await knownLidl()
    await revolutsRules()
    await holds(h.ids.revolut, 1000)
    const november = await h.drop(monthCsv(1000), 'bea.csv')
    expect(partIn(november.id, RAINY_PART)).toMatchObject({
      answer: { account_id: h.ids.rainy },
      answer_source: 'rule',
    })
    await importLidlOnly(november.id)
    // Another file opens the account question, where November's Current shows with "Change".
    const december = await h.drop(monthCsv(250, '2026-12'), 'december.csv')
    expect(h.store.phase).toBe('accounts')
    // November is Bea's after all, Joint EUR's statement.
    await h.store.answerPart(november.id, CURRENT_PART, { account_id: h.ids.joint })
    const rainy = partIn(november.id, RAINY_PART)
    expect(rainy).toMatchObject({ answer: null, answer_source: null })
    expect(rainy.ranked.find((r) => r.account_id === h.ids.rainy)!.reasons).not.toContain(
      'Your rule',
    )
    // Her pocket is Holiday.
    await h.store.answerPart(november.id, RAINY_PART, { account_id: h.ids.holiday })
    await h.store.removeFile(december.id)
    expect(h.store.phase).toBe('review')
    await h.store.setTicked([`${november.id}:1`, `${november.id}:2`], true)
    await h.store.importSelected()
    h.store.dismissResult()
    // The move went from Joint EUR into Holiday; Lidl, imported before, stays on Revolut EUR.
    expect(await accountsOfAmount(20000)).toEqual([[h.ids.joint, h.ids.holiday]])
    expect(await accountsOfAmount(1234)).toEqual([[h.ids.revolut, null]])
  })

  it("STMT-03.27 the Current changed by hand after a partial Import: the new account's statement rule answers the pocket", async () => {
    await knownLidl()
    await revolutsRules()
    await viaRule(RAINY_FAMILY, h.ids.joint, { account_id: h.ids.holiday })
    await holds(h.ids.revolut, 1000)
    const november = await h.drop(monthCsv(1000), 'bea.csv')
    await importLidlOnly(november.id)
    await h.store.answerPart(november.id, CURRENT_PART, { account_id: h.ids.joint })
    expect(partIn(november.id, RAINY_PART)).toMatchObject({
      answer: { account_id: h.ids.holiday },
      answer_source: 'rule',
    })
  })

  it('STMT-03.27 the Current changed to "Ignore these lines" after a partial Import: the pocket is asked', async () => {
    await knownLidl()
    await revolutsRules()
    await holds(h.ids.revolut, 1000)
    const november = await h.drop(monthCsv(1000), 'november.csv')
    await importLidlOnly(november.id)
    await h.store.answerPart(november.id, CURRENT_PART, { ignore: true })
    expect(partIn(november.id, RAINY_PART)).toMatchObject({ answer: null, answer_source: null })
  })

  it('STMT-03.27 STMT-03.13 a Current picked by hand before a partial Import: the pocket keeps its kept answer only while the Current is the account it was kept under', async () => {
    await knownLidl()
    await revolutsRules()
    // Two accounts hold 1000.00: the balance cannot tell, and the Current is picked by hand.
    await holds(h.ids.revolut, 1000)
    await holds(h.ids.joint, 1000)
    const november = await h.drop(monthCsv(1000), 'anna.csv')
    await h.store.answerPart(november.id, CURRENT_PART, { account_id: h.ids.revolut })
    expect(partIn(november.id, RAINY_PART)).toMatchObject({
      answer: { account_id: h.ids.rainy },
      answer_source: 'rule',
    })
    await importLidlOnly(november.id)
    // The pocket's rule removed in the rules list: the pocket falls back on the answer kept then.
    const rule = h.store.rules.find(
      (r) => r.pattern.type === 'part' && r.pattern.part === RAINY_FAMILY,
    )!
    await h.store.removeRule(rule.id)
    expect(partIn(november.id, RAINY_PART)).toMatchObject({
      answer: { account_id: h.ids.rainy },
      answer_source: 'kept',
    })
    // The Current changed to Joint EUR: that answer was Revolut EUR's statement's, and is asked.
    await h.store.answerPart(november.id, CURRENT_PART, { account_id: h.ids.joint })
    expect(partIn(november.id, RAINY_PART)).toMatchObject({ answer: null, answer_source: null })
    // Back to Revolut EUR: it stands again.
    await h.store.answerPart(november.id, CURRENT_PART, { account_id: h.ids.revolut })
    expect(partIn(november.id, RAINY_PART)).toMatchObject({
      answer: { account_id: h.ids.rainy },
      answer_source: 'kept',
    })
  })

  it("STMT-03.27 a rule's answer kept with no Current account on it is asked once the Current is answered by hand with another account, or Ignore", async () => {
    await knownLidl()
    await revolutsRules()
    await holds(h.ids.revolut, 1000)
    const november = await h.drop(monthCsv(1000), 'november.csv')
    await importLidlOnly(november.id)
    const kept = h.store.files.find((f) => f.id === november.id)!.kept_answers!
    // The Import kept the pocket's answer with the account its Current had.
    expect(kept[RAINY_PART]).toEqual({
      answer: { account_id: h.ids.rainy },
      source: 'rule',
      via: h.ids.revolut,
    })
    // One kept with none (while the CSV's PDF was in the review, or before answers kept it): it
    // counts under the account the Current's own kept answer names, Revolut EUR.
    await held.staging!.updateFile(november.id, {
      kept_answers: {
        ...kept,
        [RAINY_PART]: { answer: { account_id: h.ids.rainy }, source: 'rule' },
      },
    })
    await h.store.answerPart(november.id, CURRENT_PART, { ignore: true })
    expect(partIn(november.id, RAINY_PART)).toMatchObject({ answer: null, answer_source: null })
    await h.store.answerPart(november.id, CURRENT_PART, { account_id: h.ids.joint })
    expect(partIn(november.id, RAINY_PART)).toMatchObject({ answer: null, answer_source: null })
  })

  it("STMT-03.27 STMT-03.13 a rule's answer kept with no Current account counts under the Current's own kept account: a line naming no pocket keeps its pocket", async () => {
    await knownLidl()
    await revolutsRules()
    await holds(h.ids.revolut, 1000)
    const move = (product: string, amount: string, balance: string) =>
      row({
        Type: 'Transfer',
        Product: product,
        Description: 'To EUR Rainy day',
        'Started Date': '2026-11-06 09:00:00',
        'Completed Date': '2026-11-06 09:00:00',
        Amount: amount,
        Balance: balance,
      })
    const november = await h.drop(
      csv(
        cardPayment('Lidl', '2026-11-03 18:41:07', '-12.34', { Balance: '987.66' }),
        move('Current', '-200.00', '787.66'),
        move('Deposit', '200.00', '200.00'),
        cardPayment('Kiosk', '2026-11-08 12:00:00', '-5.00', { Balance: '782.66' }),
        // A Revolut Pay purchase funded from a pocket: it names none.
        row({
          Type: 'Transfer',
          Product: 'Deposit',
          Description: 'RevPayment supporting withdrawal',
          'Started Date': '2026-11-09 09:00:00',
          'Completed Date': '2026-11-09 09:00:00',
          Amount: '-3.00',
        }),
      ),
      'november.csv',
    )
    const noPocket = `${november.id}:4`
    const pocketsOffered = () =>
      h.store
        .review!.lines.find((l) => l.ref === noPocket || l.refs.includes(noPocket))!
        .choices.flatMap((c) => (c.kind === 'pocket' ? [c.account_id] : []))
    // Lidl and the move go in: every line of "Rainy day" leaves staging; Kiosk and the line naming
    // no pocket wait.
    await h.store.setTicked([`${november.id}:3`, noPocket], false)
    await h.store.importSelected()
    h.store.dismissResult()
    expect(pocketsOffered()).toEqual([h.ids.rainy])
    // The pocket's answer kept with no Current account (while the CSV's PDF was in the review).
    const kept = h.store.files.find((f) => f.id === november.id)!.kept_answers!
    await held.staging!.updateFile(november.id, {
      kept_answers: {
        ...kept,
        [RAINY_PART]: { answer: { account_id: h.ids.rainy }, source: 'rule' },
      },
    })
    // The Current answered by hand with the account it had: the pocket is still offered.
    await h.store.answerPart(november.id, CURRENT_PART, { account_id: h.ids.revolut })
    expect(pocketsOffered()).toEqual([h.ids.rainy])
    // With Joint EUR: Revolut EUR's pocket is not.
    await h.store.answerPart(november.id, CURRENT_PART, { account_id: h.ids.joint })
    expect(pocketsOffered()).toEqual([])
  })

  it('STMT-03.27 a pocket the user answered stays when the Current changes after a partial Import, its rule kept with the new Current', async () => {
    await knownLidl()
    await revolutsRules()
    await holds(h.ids.revolut, 1000)
    const november = await h.drop(monthCsv(1000), 'bea.csv')
    // "Change" on the pocket: it is Holiday.
    await h.store.answerPart(november.id, RAINY_PART, { account_id: h.ids.holiday })
    await importLidlOnly(november.id)
    await h.store.answerPart(november.id, CURRENT_PART, { account_id: h.ids.joint })
    expect(partIn(november.id, RAINY_PART)).toMatchObject({
      answer: { account_id: h.ids.holiday },
      answer_source: 'asked',
    })
    expect(partRules(await stagedRules())).toEqual([
      ['revolut|Current|EUR|', h.ids.joint, null, null],
      [RAINY_FAMILY, h.ids.holiday, null, h.ids.joint],
    ])
  })
})

describe('Undo of an Import takes back the rules it kept from a CSV’s balance (MTKR-337)', () => {
  /** The clock moves on by 10 ms: a write after it carries a stamp the Import's never had. */
  const later = () => {
    for (let i = 0; i < 10; i++) h.tick()
  }
  /** Lidl alone: the Current is answered by its balance, so its rule is kept from the balance. */
  async function importLidlAlone(month: string, balance: string, opening = 1000) {
    await holds(h.ids.revolut, opening)
    await h.drop(
      csv(cardPayment('Lidl', `${month}-03 18:41:07`, '-12.34', { Balance: balance })),
      'lidl.csv',
    )
    const imported = await h.store.importSelected()
    h.store.dismissResult()
    return imported
  }

  it('STMT-03.30 Undo removes the rule an Import kept from a CSV’s balance, so the dropped file asks again', async () => {
    await knownLidl()
    const imported = await importLidlAlone('2026-11', '987.66')
    expect(partRules(h.store.rules)).toEqual([['revolut|Current|EUR|', h.ids.revolut, null, null]])
    later()
    await h.store.undoLast(imported.stamp!)
    expect(partRules(h.store.rules)).toEqual([])
    const [row] = await ruleRows()
    // A tombstone, stamped by the Undo, which syncs like any soft delete.
    expect(row!.deleted_at_utc).not.toBeNull()
    expect(row!.updated_at_utc).toBe(row!.deleted_at_utc)
    // Dropped again, nothing vouches by a rule: the Current is answered by its balance alone and
    // its rule is kept again only with the next Import.
    await h.drop(
      csv(cardPayment('Lidl', '2026-11-03 18:41:07', '-12.34', { Balance: '987.66' })),
      'lidl.csv',
    )
    expect(partOf(CURRENT_PART)).toMatchObject({ answer_source: 'balance' })
    expect(partRules(h.store.rules)).toEqual([])
  })

  it('STMT-03.30 Undo says what it removed as a note, not as an error', async () => {
    await knownLidl()
    const imported = await importLidlAlone('2026-11', '987.66')
    later()
    await h.store.undoLast(imported.stamp!)
    expect(h.store.error).toBeNull()
    expect(h.store.undoError).toBeNull()
    expect(h.store.undoNote).toMatch(/removed too; the answers you gave stay/)
  })

  it('STMT-03.30 a rule an Undo removed is kept from the balance again by the next Import, unlike one the user deleted', async () => {
    await knownLidl()
    const imported = await importLidlAlone('2026-11', '987.66')
    later()
    await h.store.undoLast(imported.stamp!)
    expect(partRules(h.store.rules)).toEqual([])
    // The lines are back in the review: importing them again keeps the rule again.
    later()
    await h.store.importSelected()
    h.store.dismissResult()
    expect(partRules(h.store.rules)).toEqual([['revolut|Current|EUR|', h.ids.revolut, null, null]])
    // Deleted by the user, it stays deleted (STMT-03.23).
    const kept = h.store.rules.find((r) => r.pattern.type === 'part')!
    later()
    await h.store.removeRule(kept.id as never)
    later()
    await h.drop(
      csv(cardPayment('Lidl', '2026-12-03 18:41:07', '-12.34', { Balance: '975.32' })),
      'dec.csv',
    )
    await h.store.importSelected()
    h.store.dismissResult()
    expect(partRules(h.store.rules)).toEqual([])
  })

  it('STMT-03.30 a balance rule that turned live before the Import is not the Import’s to take back', async () => {
    await knownLidl()
    await holds(h.ids.revolut, 1000)
    const november = await h.drop(monthCsv(1000), 'nov.csv')
    await h.store.answerParts([
      { parts: [{ fileId: november.id, part: RAINY_PART }], answer: { account_id: h.ids.rainy } },
    ])
    // The Current's rule is staged from the balance; the same rule then arrives live (a sync).
    expect((await stagedRules()).some((r) => (r as { balance?: true }).balance === true)).toBe(true)
    later()
    await bareRule('revolut|Current|EUR|', { account_id: h.ids.revolut })
    later()
    const imported = await h.store.importSelected()
    h.store.dismissResult()
    later()
    await h.store.undoLast(imported.stamp!)
    expect(partRules(h.store.rules).some((r) => r[0] === 'revolut|Current|EUR|')).toBe(true)
  })

  it('STMT-03.30 a balance rule the user then answered himself is his: Undo keeps it', async () => {
    await knownLidl()
    await holds(h.ids.revolut, 1000)
    const nov = await h.drop(monthCsv(1000), 'nov.csv')
    // Another CSV of the same account, whose opening the app does not know: asked.
    const oct = await h.drop(
      csv(cardPayment('Lidl', '2026-10-03 18:41:07', '-12.34', { Balance: '5.00' })),
      'oct.csv',
    )
    await h.store.answerParts([
      { parts: [{ fileId: nov.id, part: RAINY_PART }], answer: { account_id: h.ids.rainy } },
    ])
    // One staged Current rule now serves both files: from the balance and from his answer.
    await h.store.answerParts([
      { parts: [{ fileId: oct.id, part: CURRENT_PART }], answer: { account_id: h.ids.revolut } },
    ])
    const current = (await stagedRules()).filter(
      (r) => r.pattern.type === 'part' && r.pattern.part.includes('Current'),
    )
    expect(current.map((r) => (r as { balance?: true }).balance ?? null)).toEqual([null])
    const imported = await h.store.importSelected()
    h.store.dismissResult()
    later()
    await h.store.undoLast(imported.stamp!)
    expect(partRules(h.store.rules).some((r) => r[0] === 'revolut|Current|EUR|')).toBe(true)
  })

  it('STMT-03.30 Undo keeps a rule the user answered, and removes only the balance’s', async () => {
    await knownLidl()
    await holds(h.ids.revolut, 1000)
    const november = await h.drop(monthCsv(1000), 'november.csv')
    await h.store.answerParts([
      { parts: [{ fileId: november.id, part: RAINY_PART }], answer: { account_id: h.ids.rainy } },
    ])
    const imported = await h.store.importSelected()
    h.store.dismissResult()
    expect(partRules(h.store.rules)).toHaveLength(2)
    later()
    await h.store.undoLast(imported.stamp!)
    expect(partRules(h.store.rules)).toEqual([
      ['revolut|Deposit|EUR|Rainy day', h.ids.rainy, null, h.ids.revolut],
    ])
  })

  it('STMT-03.30 a rule the user saved again or deleted since the Import stays as he left it', async () => {
    await knownLidl()
    const imported = await importLidlAlone('2026-11', '987.66')
    const kept = h.store.rules.find((r) => r.pattern.type === 'part')!
    later()
    // Saved again by hand: it is his now.
    await h.store.saveRule({ ...kept, outcome: { account_id: h.ids.revolut } })
    const [saved] = await ruleRows()
    later()
    await h.store.undoLast(imported.stamp!)
    expect(await ruleRows()).toEqual([saved])
    // Deleted by hand: Undo of an Import never brings a rule back.
    const second = await importLidlAlone('2026-12', '975.32', 987.66)
    void second
    later()
    await h.store.removeRule(kept.id as never)
    const [deleted] = await ruleRows()
    later()
    await h.store.undoLast(second.stamp!)
    expect(await ruleRows()).toEqual([deleted])
  })

  it('STMT-03.30 a rule an Import found live already is never recorded for Undo', async () => {
    await knownLidl()
    await bareRule('revolut|Current|EUR|', { account_id: h.ids.revolut })
    const imported = await importLidlAlone('2026-11', '987.66')
    later()
    await h.store.undoLast(imported.stamp!)
    expect(partRules(h.store.rules)).toEqual([['revolut|Current|EUR|', h.ids.revolut, null, null]])
  })
})

describe('a CSV alone’s Current changed by hand retires the rules saved under the old one (MTKR-358)', () => {
  const retiringIds = async () =>
    (await stagedRules()).flatMap((r) => (r as { retires?: string[] }).retires ?? [])

  async function revolutsRules() {
    await bareRule('revolut|Current|EUR|', { account_id: h.ids.revolut })
    await viaRule(RAINY_FAMILY, h.ids.revolut, { account_id: h.ids.rainy })
  }
  const liveVia = () => partRules(h.store.rules).map((r) => `${r[0]}|${r[1]}|${r[3]}`)

  it('STMT-03.31 changing the Current to another account retires the rules saved under the old one, and the Import relearns', async () => {
    await knownLidl()
    await revolutsRules()
    await holds(h.ids.revolut, 1000)
    const november = await h.drop(monthCsv(1000), 'bea.csv')
    expect(partOf(RAINY_PART)).toMatchObject({ answer_source: 'rule' })
    const old = h.store.rules.find((r) => r.pattern.type === 'part' && r.pattern.via)!
    await h.store.answerPart(november.id, CURRENT_PART, { account_id: h.ids.joint })
    expect(await retiringIds()).toEqual([old.id])
    expect(h.store.retiringRules).toBe(1)
    await h.store.answerPart(november.id, RAINY_PART, { account_id: h.ids.holiday })
    await h.store.importSelected()
    h.store.dismissResult()
    expect(h.store.retiringRules).toBe(0)
    // The old account's pocket rule is retired; the new answers are kept under the new Current.
    expect((await ruleRows()).find((r) => r.id === old.id)!.deleted_at_utc).not.toBeNull()
    expect(partRules(h.store.rules)).toEqual(
      [
        ['revolut|Current|EUR|', h.ids.revolut, null, null],
        ['revolut|Current|EUR|', h.ids.joint, null, null],
        [RAINY_FAMILY, h.ids.holiday, null, h.ids.joint],
      ].sort(
        (a, b) =>
          String(a[0]).localeCompare(String(b[0])) || String(a[3]).localeCompare(String(b[3])),
      ),
    )
    // Revolut EUR's next CSV alone no longer files the pocket by the old rule: it is asked.
    h.tick()
    await h.drop(monthCsv(1000, '2026-12'), 'december.csv')
    expect(partOf(CURRENT_PART)).toMatchObject({ answer: { account_id: h.ids.revolut } })
    expect(partOf(RAINY_PART)).toMatchObject({ answer: null })
  })

  it('STMT-03.31 rules of the new Current, and a Current changed back, retire nothing', async () => {
    await knownLidl()
    await revolutsRules()
    await viaRule(RAINY_FAMILY, h.ids.joint, { account_id: h.ids.holiday })
    await holds(h.ids.revolut, 1000)
    const november = await h.drop(monthCsv(1000), 'bea.csv')
    await h.store.answerPart(november.id, CURRENT_PART, { account_id: h.ids.joint })
    // Joint EUR's own pocket rule is not touched: only Revolut EUR's is retired.
    const joints = h.store.rules.find(
      (r) => r.pattern.type === 'part' && r.pattern.via === h.ids.joint,
    )!
    expect(await retiringIds()).not.toContain(joints.id)
    expect(h.store.retiringRules).toBe(1)
    // Back to Revolut EUR: nothing is retired any more.
    await h.store.answerPart(november.id, CURRENT_PART, { account_id: h.ids.revolut })
    expect(h.store.retiringRules).toBe(0)
    // The Current answered with the account it had retires nothing either.
    await h.store.answerPart(november.id, CURRENT_PART, { account_id: h.ids.revolut })
    expect(h.store.retiringRules).toBe(0)
    void liveVia
  })

  it('STMT-03.31 a Current answered by hand, an Import between, then changed again retires the rules of no account it was only given', async () => {
    await knownLidl()
    await revolutsRules()
    // Joint EUR's own pocket rule, kept from Bea's real statements.
    await viaRule(RAINY_FAMILY, h.ids.joint, { account_id: h.ids.holiday })
    await holds(h.ids.revolut, 1000)
    const november = await h.drop(monthCsv(1000), 'file.csv')
    await h.store.answerPart(november.id, CURRENT_PART, { account_id: h.ids.joint })
    await h.store.setTicked([`${november.id}:1`, `${november.id}:2`], false)
    await h.store.importSelected()
    h.store.dismissResult()
    const joints = h.store.rules.find(
      (r) => r.pattern.type === 'part' && r.pattern.via === h.ids.joint,
    )!
    await h.store.answerPart(november.id, CURRENT_PART, { account_id: h.ids.cash })
    expect(await retiringIds()).not.toContain(joints.id)
  })

  it('STMT-03.31 a Current changed twice still retires the rules of the account it started as', async () => {
    await knownLidl()
    await revolutsRules()
    await holds(h.ids.revolut, 1000)
    const november = await h.drop(monthCsv(1000), 'bea.csv')
    await h.store.answerPart(november.id, CURRENT_PART, { account_id: h.ids.joint })
    await h.store.answerPart(november.id, CURRENT_PART, { account_id: h.ids.holiday })
    expect(h.store.retiringRules).toBe(1)
  })
})
