import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { held } from '@/components/budgets/__tests__/dbInitMock'
import {
  CURRENT_PART,
  RAINY_PART,
  cardPayment,
  setupImportHarness,
  teardownImportHarness,
  type ImportHarness,
} from '@/components/import/__tests__/harness'
import { csv, row } from '@/import/__tests__/csvFixtures'
import type { ReviewLine } from '@/import/types'

vi.mock('@/db/init', async () => (await import('@/components/budgets/__tests__/dbInitMock')).dbInit)

// What the import store keeps for the page across an Import (task R2), over the Import page's
// harness: the month of the recipe, every line made up.

let h: ImportHarness
beforeEach(async () => {
  h = await setupImportHarness()
})
afterEach(() => teardownImportHarness(h))

const DEPOSIT_PART = 'revolut-csv|Deposit|EUR|'

/** What a line naming no pocket shows of its account: its own, why it waits, the pockets offered. */
function accountOf(line: ReviewLine) {
  return {
    group: line.group,
    reason: line.reason,
    account_id: line.account_id,
    locked: line.locked,
    pockets: line.choices.filter((c) => c.kind === 'pocket'),
  }
}

/** Each file's parts as the account question shows them: key, line count, answer. */
const partsShown = () => h.store.files.map((f) => f.parts.map((p) => [p.key, p.lines, p.answer]))

/** A Deposit line naming no pocket: a Revolut Pay purchase paid from a pocket. */
const revPayment = (started: string, amount: string, balance: string) =>
  row({
    Type: 'Transfer',
    Product: 'Deposit',
    Description: 'RevPayment supporting withdrawal',
    'Started Date': started,
    'Completed Date': started,
    Amount: amount,
    Balance: balance,
  })

/** One leg of a move from Current into the Rainy day pocket. */
const pocketMove = (product: string, started: string, amount: string, balance: string) =>
  row({
    Type: 'Transfer',
    Product: product,
    Description: 'To EUR Rainy day',
    'Started Date': started,
    'Completed Date': started,
    Amount: amount,
    Balance: balance,
  })

/** December's parts as the rules saved with November's Import answer them. */
const byRules = () => [
  [CURRENT_PART, { account_id: h.ids.revolut }, 'rule'],
  [RAINY_PART, { account_id: h.ids.rainy }, 'rule'],
  [DEPOSIT_PART, { line_by_line: true }, null],
]

/** Each part of each file in review: key, answer and where the answer came from. */
const answersShown = () =>
  h.store.files.flatMap((f) => f.parts.map((p) => [p.key, p.answer, p.answer_source]))

/**
 * November's month imported, then December's statement, whose parts the rules saved with
 * November's Import answer: a card payment, a move into Rainy day and a line naming no pocket.
 */
async function december() {
  await h.month()
  await h.store.importSelected()
  h.store.dismissResult()
  await h.store.discard()
  const file = await h.drop(
    csv(
      cardPayment('Lidl', '2026-12-01 18:00:00', '-3.00', { Balance: '500.00' }),
      pocketMove('Current', '2026-12-02 09:00:00', '-50.00', '450.00'),
      pocketMove('Deposit', '2026-12-02 09:00:00', '50.00', '225.01'),
      revPayment('2026-12-03 09:00:00', '-5.00', '220.01'),
    ),
    'december.csv',
  )
  const ref = (position: number) => `${file.id}:${position}`
  return { file, lidl: ref(0), pocketOut: ref(1), pocketIn: ref(2), revPayment: ref(3) }
}

describe('a partial Import keeps the answers a file part was given', () => {
  it('the line naming no pocket keeps its pockets after the pocket move it was read beside goes in', async () => {
    const m = await h.month()
    const before = accountOf(h.lineOf(m.refs.revPayment))
    expect(before).toEqual({
      group: 'waits',
      reason: 'no_pocket',
      account_id: null,
      locked: true,
      pockets: [{ kind: 'pocket', account_id: h.ids.rainy }],
    })
    expect(h.lineOf(m.refs.pocketIn)).toMatchObject({ group: 'pair', ticked: true })

    await h.store.importSelected()
    // The pocket move went in; the line naming no pocket waits as it did.
    expect(h.store.staged.map((l) => l.ref)).not.toContain(m.refs.pocketIn)
    expect(h.store.staged.map((l) => l.ref)).toContain(m.refs.revPayment)
    h.store.dismissResult()

    expect(h.store.phase).toBe('review')
    expect(partsShown()).toEqual([
      [
        [CURRENT_PART, 3, { account_id: h.ids.revolut }],
        [DEPOSIT_PART, 1, { line_by_line: true }],
      ],
    ])
    expect(accountOf(h.lineOf(m.refs.revPayment))).toEqual(before)
  })

  it('a second statement whose parts the rules answer keeps them too after a partial Import', async () => {
    const d = await december()
    expect(answersShown()).toEqual(byRules())
    const ref = d.revPayment
    const before = accountOf(h.lineOf(ref))
    expect(before).toMatchObject({
      reason: 'no_pocket',
      pockets: [{ kind: 'pocket', account_id: h.ids.rainy }],
    })

    await h.store.importSelected()
    h.store.dismissResult()

    expect(h.store.phase).toBe('review')
    expect(h.store.staged.map((l) => l.ref)).toEqual([ref])
    expect(accountOf(h.lineOf(ref))).toEqual(before)
    // With no pocket line left beside it, its part's own answering gives none: the kept answer does.
    expect(answersShown()).toEqual([[DEPOSIT_PART, { line_by_line: true }, 'kept']])
  })

  it('a failed Import leaves every part answered as it was', async () => {
    const d = await december()
    vi.spyOn(held.transactions!, 'writePlannedBatch').mockRejectedValueOnce(new Error('disk full'))
    await expect(h.store.importSelected()).rejects.toThrow('disk full')
    expect(h.store.staged.map((l) => l.ref)).toContain(d.lidl)
    expect(answersShown()).toEqual(byRules())
  })

  it('after Undo of a partial Import, the parts answer as before it', async () => {
    const d = await december()
    const result = await h.store.importSelected()
    expect(h.store.staged.map((l) => l.ref)).toEqual([d.revPayment])
    await h.store.undoLast(result.stamp)
    expect(h.store.staged.map((l) => l.ref).sort()).toEqual(
      [d.lidl, d.pocketOut, d.pocketIn, d.revPayment].sort(),
    )
    expect(answersShown()).toEqual(byRules())
  })

  /** The live part rule that answers `part`. */
  const partRule = (part: string) =>
    h.store.rules.find((r) => r.pattern.type === 'part' && r.pattern.part === part)!

  it('after a failed Import, a part whose rule is removed is asked again', async () => {
    await december()
    vi.spyOn(held.transactions!, 'writePlannedBatch').mockRejectedValueOnce(new Error('disk full'))
    await expect(h.store.importSelected()).rejects.toThrow('disk full')
    await h.store.removeRule(partRule(RAINY_PART).id)
    expect(answersShown()).toEqual([byRules()[0], [RAINY_PART, null, null], byRules()[2]])
    expect(h.store.phase).toBe('accounts')
  })

  it('after Undo of a partial Import, a part whose rule is removed is asked again', async () => {
    await december()
    const result = await h.store.importSelected()
    await h.store.undoLast(result.stamp)
    await h.store.removeRule(partRule(RAINY_PART).id)
    expect(answersShown()).toEqual([byRules()[0], [RAINY_PART, null, null], byRules()[2]])
    expect(h.store.phase).toBe('accounts')
  })

  it('a part one of whose lines went in keeps its answer when its rule is removed', async () => {
    const d = await december()
    await h.store.setTicked([d.pocketOut, d.pocketIn], false)
    await h.store.importSelected()
    h.store.dismissResult()
    // The Lidl line went in under the Current rule; the pocket move out of Current waits.
    expect(h.store.staged.map((l) => l.ref)).toContain(d.pocketOut)
    await h.store.removeRule(partRule(CURRENT_PART).id)
    expect(answersShown()).toEqual([
      [CURRENT_PART, { account_id: h.ids.revolut }, 'kept'],
      byRules()[1],
      byRules()[2],
    ])
    expect(h.store.phase).toBe('review')
  })

  it('parts none of whose lines went in still follow the rules', async () => {
    const d = await december()
    await h.store.setTicked([d.pocketOut, d.pocketIn], false)
    await h.store.importSelected()
    h.store.dismissResult()
    expect(h.store.staged.map((l) => l.ref).sort()).toEqual(
      [d.pocketOut, d.pocketIn, d.revPayment].sort(),
    )
    expect(answersShown()).toEqual(byRules())
    // A rule stated now reaches the parts still in review: Rainy day's lines are left out.
    await h.store.saveRule({
      source: 'revolut-csv',
      account_id: null,
      pattern: { type: 'part', part: RAINY_PART },
      outcome: { ignore: true },
    })
    expect(answersShown()).toEqual([
      byRules()[0],
      [RAINY_PART, { ignore: true }, 'rule'],
      byRules()[2],
    ])
  })

  it('a file whose only Deposit line names no pocket asks for its account, before and after Import', async () => {
    await h.month()
    await h.store.importSelected()
    h.store.dismissResult()
    await h.store.discard()

    // The rules November left name the Rainy day part, but this file has no line of it.
    const file = await h.drop(
      csv(
        cardPayment('Lidl', '2026-12-01 18:00:00', '-3.00', { Balance: '500.00' }),
        revPayment('2026-12-03 09:00:00', '-5.00', '220.01'),
      ),
      'december.csv',
    )
    expect(h.store.phase).toBe('accounts')
    expect(file.parts.map((p) => [p.key, p.answer])).toEqual([
      [CURRENT_PART, { account_id: h.ids.revolut }],
      [DEPOSIT_PART, null],
    ])

    // The Current line goes in; the Deposit part is still asked, never left without an account.
    await h.store.importSelected()
    h.store.dismissResult()
    expect(h.store.staged.map((l) => l.ref)).toEqual([`${file.id}:1`])
    expect(h.store.phase).toBe('accounts')
    expect(partsShown()).toEqual([[[DEPOSIT_PART, 1, null]]])
    expect(h.lineOf(`${file.id}:1`)).toMatchObject({ account_id: null, key: null })
  })

  it('a part never answered is still asked after the other part of its file went in', async () => {
    const file = await h.drop(
      csv(
        // Rewe's default category makes the Current line complete.
        cardPayment('REWE.de', '2026-12-01 18:00:00', '-3.00', { Balance: '500.00' }),
        cardPayment('Lidl', '2026-12-02 18:00:00', '-4.00', {
          Product: 'Savings',
          Balance: '96.00',
        }),
      ),
      'december.csv',
    )
    await h.store.answerPart(file.id, CURRENT_PART, { account_id: h.ids.revolut })
    expect(h.store.phase).toBe('accounts')
    await h.store.importSelected()
    h.store.dismissResult()
    expect(h.store.staged.map((l) => l.ref)).toEqual([`${file.id}:1`])
    expect(h.store.phase).toBe('accounts')
    expect(partsShown()).toEqual([[['revolut-csv|Savings|EUR|', 1, null]]])
  })
})
