import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { held } from '@/components/budgets/__tests__/dbInitMock'
import {
  CURRENT_PART,
  RAINY_PART,
  cardPayment,
  setupImportHarness,
  teardownImportHarness,
  type ImportHarness,
} from '@/components/import/__tests__/harness'
import { moneyAmount } from '@/db/MoneyAmount'
import { asShortId } from '@/db/shortId'
import { csv, row } from '@/import/__tests__/csvFixtures'
import { ruleKeyOf } from '@/import/parts'
import type { Decision, KeptEdit, ReviewLine } from '@/import/types'
import type { TransactionCreateInput } from '@/db/repositories/TransactionsRepository'
import { useImportStore } from '@/stores/importReview'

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

/**
 * December's parts as the rules saved with November's Import answer them, once an Import took some
 * of its lines (December's accounts were settled then, STMT-03.22).
 */
const byRules = () => [
  [CURRENT_PART, { account_id: h.ids.revolut }, 'rule'],
  [RAINY_PART, { account_id: h.ids.rainy }, 'rule'],
  [DEPOSIT_PART, { line_by_line: true }, null],
]

/**
 * December's parts as staged, its opening continuing Revolut EUR's balance (STMT-03.22): the
 * Current by that balance, the rest as the rules answer them.
 */
const asStaged = () => [
  [CURRENT_PART, { account_id: h.ids.revolut }, 'balance'],
  ...byRules().slice(1),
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
  // The app agrees with the bank at the end of November: December, a CSV alone, continues it.
  await h.holds(h.ids.revolut, '503.00', '2026-11-30 12:00:00')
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
    expect(answersShown()).toEqual(asStaged())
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
    expect(answersShown()).toEqual(asStaged())
  })

  it('after Undo of a partial Import, the parts answer as before it', async () => {
    const d = await december()
    const result = await h.store.importSelected()
    expect(h.store.staged.map((l) => l.ref)).toEqual([d.revPayment])
    await h.store.undoLast(result.stamp)
    expect(h.store.staged.map((l) => l.ref).sort()).toEqual(
      [d.lidl, d.pocketOut, d.pocketIn, d.revPayment].sort(),
    )
    expect(answersShown()).toEqual(asStaged())
  })

  /** The live part rule that answers `part`. */
  const partRule = (part: string) =>
    h.store.rules.find((r) => r.pattern.type === 'part' && r.pattern.part === ruleKeyOf(part))!

  it('after a failed Import, a part whose rule is removed is asked again', async () => {
    await december()
    vi.spyOn(held.transactions!, 'writePlannedBatch').mockRejectedValueOnce(new Error('disk full'))
    await expect(h.store.importSelected()).rejects.toThrow('disk full')
    await h.store.removeRule(partRule(RAINY_PART).id)
    expect(answersShown()).toEqual([asStaged()[0], [RAINY_PART, null, null], asStaged()[2]])
    expect(h.store.phase).toBe('accounts')
  })

  it('after Undo of a partial Import, a part whose rule is removed is asked again', async () => {
    await december()
    const result = await h.store.importSelected()
    await h.store.undoLast(result.stamp)
    await h.store.removeRule(partRule(RAINY_PART).id)
    expect(answersShown()).toEqual([asStaged()[0], [RAINY_PART, null, null], asStaged()[2]])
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
    // A rule stated now reaches the parts still in review. Beside the rule naming Rainy day, an
    // ignore rule for its part disagrees: the part is asked, and its kept answer stands (MTKR-324).
    const old = partRule(RAINY_PART)
    await h.store.saveRule({
      source: 'revolut-csv',
      account_id: null,
      pattern: { type: 'part', part: RAINY_PART },
      outcome: { ignore: true },
    })
    expect(answersShown()).toEqual([
      byRules()[0],
      [RAINY_PART, { account_id: h.ids.rainy }, 'kept'],
      byRules()[2],
    ])
    // Changed in the rules list (the new rule saved, the old one gone): Rainy day's lines are left out.
    await h.store.removeRule(old.id)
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

    // The rules November left name the Rainy day part, but this file has no line of it. Its
    // opening continues Revolut EUR's balance, so the Current rule answers (STMT-03.22).
    await h.holds(h.ids.revolut, '503.00', '2026-11-30 12:00:00')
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

describe('a kept edit when another line becomes the shown one (STAGE-06.9)', () => {
  const keep: Decision = { kind: 'update_pending', overwrite: false }
  const update: Decision = { kind: 'update_pending', overwrite: true }
  /** A Lidl card payment started 20 Nov 18:41:07 in Berlin. */
  const lidl = (amount: string, over: Record<string, string> = {}) =>
    cardPayment('Lidl', '2026-11-20 18:41:07', amount, over)
  async function lidlInGroceries(): Promise<void> {
    await h.store.saveRule({
      source: null,
      account_id: null,
      pattern: { type: 'text', text: 'Lidl', prefix: false, kind: null, sign: null },
      outcome: { category_id: h.ids.groceries },
    })
  }
  /** Drops a CSV whose Current part goes to Revolut EUR. */
  async function dropAnswered(text: string, name: string) {
    const file = await h.drop(text, name)
    if (file.parts.some((p) => p.answer === null))
      await h.store.answerPart(file.id, CURRENT_PART, { account_id: h.ids.revolut })
    return file
  }
  /** The review line holding `ref` in a store opened afresh over the same databases: the page opened again. */
  async function afterReload(ref: string): Promise<ReviewLine> {
    setActivePinia(createPinia())
    const fresh = useImportStore()
    await fresh.load()
    const line = fresh.review?.lines.find((l) => l.refs.includes(ref) || l.merged.includes(ref))
    setActivePinia(h.pinia)
    await h.store.load()
    if (line === undefined) throw new Error(`No review line for ${ref}`)
    return line
  }

  it('STAGE-06.9 a kept edit survives a later file and the line waits', async () => {
    await lidlInGroceries()
    const first = await dropAnswered(
      csv(lidl('-12.40', { State: 'PENDING', 'Completed Date': '', Balance: '' })),
      'pending.csv',
    )
    const pending = `${first.id}:0`
    // Pavel keeps an edit of the pending line: a merchant he makes in the dialog, Household, a note.
    const merchant = asShortId('cornerLidl01')
    const edit = h.editOf(h.lineOf(pending), h.ids.household, {
      merchant_id: merchant,
      description__user: 'mine',
    })
    await h.store.keep(
      pending,
      { ...edit, newTags: [{ id: merchant, input: { kind: 'merchant', name: 'Corner Lidl' } }] },
      { always: false },
    )
    // The export of five days later has the payment completed, 6 cents less.
    const second = await dropAnswered(csv(lidl('-12.34', { Balance: '100.00' })), 'completed.csv')
    const done = `${second.id}:0`

    const waiting = await afterReload(done)
    expect(waiting).toMatchObject({
      ref: done,
      merged: [pending],
      group: 'waits',
      reason: 'pending_edited',
      locked: true,
      proposal: null,
    })
    expect(waiting.choices.slice(0, 2)).toEqual([keep, update])

    // Keep mine: the edit is kept on the completed line, and Import writes it, the merchant with it.
    await h.store.decide(done, keep)
    expect(h.lineOf(done)).toMatchObject({
      group: 'new',
      ticked: true,
      proposal: {
        action: 'create',
        input: {
          merchant_id: merchant,
          description__user: 'mine',
          categories: [{ category_id: h.ids.household }],
        },
      },
    })
    h.tick()
    await h.store.importSelected()
    const made = (await held.transactions!.list()).filter((t) => t.description__user === 'mine')
    expect(made).toHaveLength(1)
    expect(made[0]).toMatchObject({
      merchant_id: merchant,
      amount__from: moneyAmount(1240, 2, 'EUR'),
    })
    expect((await held.tags!.list('merchant')).map((t) => [t.id, t.name])).toContainEqual([
      merchant,
      'Corner Lidl',
    ])
    expect(h.store.staged).toEqual([])
  })

  it('STAGE-06.9 removing the file of the line that holds the edit keeps the waiting line asking', async () => {
    await lidlInGroceries()
    const first = await dropAnswered(
      csv(lidl('-12.40', { State: 'PENDING', 'Completed Date': '', Balance: '' })),
      'pending.csv',
    )
    const pending = `${first.id}:0`
    await h.store.keep(
      pending,
      h.editOf(h.lineOf(pending), h.ids.household, { description__user: 'mine' }),
      { always: false },
    )
    const second = await dropAnswered(csv(lidl('-12.34', { Balance: '100.00' })), 'completed.csv')
    const done = `${second.id}:0`
    expect(h.lineOf(done)).toMatchObject({ merged: [pending], reason: 'pending_edited' })

    // The pending export goes, with the line the edit was kept on: the completed line still asks.
    await h.store.removeFile(first.id)
    expect(h.lineOf(done)).toMatchObject({
      ref: done,
      merged: [],
      group: 'waits',
      reason: 'pending_edited',
      proposal: null,
    })
    await h.store.decide(done, keep)
    expect(h.lineOf(done)).toMatchObject({
      group: 'new',
      proposal: {
        input: { description__user: 'mine', categories: [{ category_id: h.ids.household }] },
      },
    })
  })

  it('STAGE-06.9 Remove file carries the kept edit to the line’s copy, which waits; Update it takes the bank’s line', async () => {
    await lidlInGroceries()
    const first = await dropAnswered(csv(lidl('-12.34')), 'october.csv')
    const ref = `${first.id}:0`
    await h.store.keep(
      ref,
      h.editOf(h.lineOf(ref), h.ids.household, { description__user: 'mine' }),
      { always: false },
    )
    // A later export has the same line: the copy merges into it, which keeps its edit (STAGE-06.8).
    const second = await dropAnswered(
      csv(lidl('-12.34'), cardPayment('Bakery', '2026-11-22 08:00:00', '-3.00')),
      'november.csv',
    )
    const copy = `${second.id}:0`
    expect(h.lineOf(ref)).toMatchObject({
      ref,
      merged: [copy],
      group: 'new',
      proposal: { input: { description__user: 'mine' } },
    })

    await h.store.removeFile(first.id)
    expect(h.lineOf(copy)).toMatchObject({
      ref: copy,
      merged: [],
      group: 'waits',
      reason: 'pending_edited',
      locked: true,
      proposal: null,
    })
    expect(await afterReload(copy)).toMatchObject({ group: 'waits', reason: 'pending_edited' })

    // Update it: the bank's line as the review proposes it, without the edit.
    await h.store.decide(copy, update)
    expect(h.lineOf(copy)).toMatchObject({
      group: 'new',
      ticked: true,
      proposal: {
        action: 'create',
        input: { description__user: null, categories: [{ category_id: h.ids.groceries }] },
      },
    })
  })

  it('STAGE-06.9 an edit kept in another tab is carried when this tab removes the file', async () => {
    await lidlInGroceries()
    const first = await dropAnswered(csv(lidl('-12.34')), 'october.csv')
    const ref = `${first.id}:0`
    const second = await dropAnswered(
      csv(lidl('-12.34'), cardPayment('Bakery', '2026-11-22 08:00:00', '-3.00')),
      'november.csv',
    )
    const copy = `${second.id}:0`
    expect(h.lineOf(ref)).toMatchObject({ merged: [copy] })

    // Tab B, a second Pinia over the same databases, keeps an edit tab A has not read.
    const pinia = createPinia()
    setActivePinia(pinia)
    const b = useImportStore()
    await b.load()
    setActivePinia(h.pinia)
    const shownInB = b.review!.lines.find((l) => l.ref === ref)!
    await b.keep(ref, h.editOf(shownInB, h.ids.household, { description__user: 'mine' }), {
      always: false,
    })

    await h.store.removeFile(first.id)
    expect(h.lineOf(copy)).toMatchObject({
      ref: copy,
      merged: [],
      group: 'waits',
      reason: 'pending_edited',
      locked: true,
      proposal: null,
    })
    await h.store.decide(copy, keep)
    expect(h.lineOf(copy)).toMatchObject({
      group: 'new',
      proposal: {
        input: { description__user: 'mine', categories: [{ category_id: h.ids.household }] },
      },
    })
  })

  /** A pending Lidl line with a kept edit, in its own file. */
  async function pendingWithEdit() {
    await lidlInGroceries()
    const first = await dropAnswered(
      csv(lidl('-12.40', { State: 'PENDING', 'Completed Date': '', Balance: '' })),
      'pending.csv',
    )
    const pending = `${first.id}:0`
    await h.store.keep(
      pending,
      h.editOf(h.lineOf(pending), h.ids.household, { description__user: 'mine' }),
      { always: false },
    )
    return { first, pending }
  }

  it('STAGE-06.9 two later files that both show the completed line leave it waiting on the kept edit', async () => {
    const { pending } = await pendingWithEdit()
    const second = await dropAnswered(csv(lidl('-12.34', { Balance: '100.00' })), 'completed.csv')
    const third = await dropAnswered(
      csv(
        lidl('-12.34', { Balance: '100.00' }),
        cardPayment('Bakery', '2026-11-22 08:00:00', '-3.00'),
      ),
      'again.csv',
    )
    const all = [pending, `${second.id}:0`, `${third.id}:0`]
    const waiting = await afterReload(`${third.id}:0`)
    expect(waiting).toMatchObject({
      group: 'waits',
      reason: 'pending_edited',
      locked: true,
      proposal: null,
    })
    expect(waiting.choices.slice(0, 2)).toEqual([keep, update])
    // One line asks, and it holds all three.
    const asking = h.store.review!.lines.filter((l) => l.reason === 'pending_edited')
    expect(asking).toHaveLength(1)
    const shown = asking[0]!
    expect(all.every((r) => shown.refs.includes(r) || shown.merged.includes(r))).toBe(true)

    // Keep mine still writes the edit once, whole.
    await h.store.decide(shown.ref, keep)
    h.tick()
    await h.store.importSelected()
    const made = (await held.transactions!.list()).filter((t) => t.description__user === 'mine')
    expect(made).toHaveLength(1)
    expect(made[0]!.amount__from).toEqual(moneyAmount(1240, 2, 'EUR'))
    expect(h.store.staged.map((l) => l.ref).filter((r) => all.includes(r))).toEqual([])
  })

  it('STAGE-06.9 Import all as is never takes the bank’s line over a kept edit that waits', async () => {
    await pendingWithEdit()
    const second = await dropAnswered(csv(lidl('-12.34', { Balance: '100.00' })), 'completed.csv')
    const done = `${second.id}:0`
    expect(h.lineOf(done)).toMatchObject({ reason: 'pending_edited' })
    const before = (await held.transactions!.list()).length
    h.tick()
    await h.store.importAllAsIs().catch(() => undefined)
    // Nothing of the completed line went in, and the line still asks.
    expect(await held.transactions!.list()).toHaveLength(before)
    expect(h.store.staged.map((l) => l.ref)).toContain(done)
    expect(h.lineOf(done)).toMatchObject({ group: 'waits', reason: 'pending_edited' })
  })

  it('STAGE-06.9 after Keep mine, removing the completing file leaves the pending line proposing its own edit', async () => {
    const { pending } = await pendingWithEdit()
    const second = await dropAnswered(csv(lidl('-12.34', { Balance: '100.00' })), 'completed.csv')
    const done = `${second.id}:0`
    await h.store.decide(done, keep)
    expect(h.lineOf(done)).toMatchObject({ proposal: { input: { description__user: 'mine' } } })
    // Its own edit stays its own: Remove file hands nothing over it.
    await h.store.removeFile(second.id)
    expect(h.lineOf(pending)).toMatchObject({
      ref: pending,
      group: 'new',
      reason: null,
      proposal: { input: { description__user: 'mine' } },
    })
  })

  it('STAGE-06.9 an edit carried by Remove file onto a pending line whose completed line is recorded still asks', async () => {
    await lidlInGroceries()
    // The completed line is imported first (on this device, or on another and synced).
    await dropAnswered(csv(lidl('-12.34', { Balance: '100.00' })), 'completed.csv')
    h.tick()
    await h.store.importSelected()
    h.store.dismissResult()
    // An older export holds the payment pending: recorded replaced by the completed line's row.
    const pendingRow = lidl('-12.40', { State: 'PENDING', 'Completed Date': '', Balance: '' })
    const older = await dropAnswered(csv(pendingRow), 'older.csv')
    const pending = `${older.id}:0`
    expect(h.lineOf(pending)).toMatchObject({ group: 'seen', proposal: { action: 'replace' } })
    // An edit kept of it (as the dialog keeps one), then another export with the same pending line.
    const input = h.store.draftInputOf(pending)!
    await h.store.keep(
      pending,
      { input: { ...input, description__user: 'mine' }, newTags: [] },
      { always: false },
    )
    expect(h.lineOf(pending)).toMatchObject({ group: 'waits', reason: 'pending_edited' })
    const again = await dropAnswered(
      csv(pendingRow, cardPayment('Bakery', '2026-11-22 08:00:00', '-3.00')),
      'older-again.csv',
    )
    const copy = `${again.id}:0`
    expect(h.lineOf(pending).merged).toEqual([copy])

    // The first older export goes: its copy takes the edit over and asks, as the line did.
    await h.store.removeFile(older.id)
    expect(h.lineOf(copy)).toMatchObject({
      ref: copy,
      group: 'waits',
      reason: 'pending_edited',
      locked: true,
      proposal: null,
    })
    h.tick()
    await h.store.importSelected()
    expect(h.store.staged.map((l) => l.ref)).toContain(copy)
  })

  it('STAGE-06.9 an edit carried onto a line seen before whose transaction was deleted asks, and Keep mine imports it again with the edit', async () => {
    await lidlInGroceries()
    const imported = await dropAnswered(csv(lidl('-12.34', { Balance: '100.00' })), 'first.csv')
    h.tick()
    await h.store.importSelected()
    h.store.dismissResult()
    await h.store.discard()
    // Pavel deletes the transaction; two later exports still list the line.
    const [made] = await held.transactions!.list()
    h.tick()
    await held.transactions!.softDelete(made!.id)
    const again = await dropAnswered(
      csv(
        lidl('-12.34', { Balance: '100.00' }),
        cardPayment('Bakery', '2026-11-22 08:00:00', '-3.00'),
      ),
      'again.csv',
    )
    const ref = `${again.id}:0`
    const third = await dropAnswered(
      csv(
        lidl('-12.34', { Balance: '100.00' }),
        cardPayment('Bakery', '2026-11-23 08:00:00', '-4.00'),
      ),
      'third.csv',
    )
    const copy = `${third.id}:0`
    expect(h.lineOf(ref)).toMatchObject({ transaction_deleted: true, merged: [copy] })
    const input = h.store.draftInputOf(ref)!
    await h.store.keep(
      ref,
      { input: { ...input, description__user: 'mine' }, newTags: [] },
      { always: false },
    )
    await h.store.removeFile(again.id)
    expect(h.lineOf(copy)).toMatchObject({
      ref: copy,
      group: 'waits',
      reason: 'pending_edited',
      transaction_deleted: true,
      proposal: null,
    })
    await h.store.decide(copy, keep)
    expect(h.lineOf(copy)).toMatchObject({
      reason: null,
      ticked: true,
      proposal: { action: 'revive', input: { description__user: 'mine' } },
    })
    expect(imported.id).not.toBe(third.id)
  })

  it('STAGE-06.9 after Update it the edit stays on its line: with the completing file removed it is proposed again', async () => {
    const { pending } = await pendingWithEdit()
    const second = await dropAnswered(csv(lidl('-12.34', { Balance: '100.00' })), 'completed.csv')
    const done = `${second.id}:0`
    await h.store.decide(done, update)
    expect(h.lineOf(done)).toMatchObject({
      group: 'new',
      proposal: { input: { description__user: null } },
    })
    await h.store.removeFile(second.id)
    expect(h.lineOf(pending)).toMatchObject({
      group: 'new',
      proposal: { input: { description__user: 'mine' } },
    })
  })
})

describe('a failed Import and its Undo (STAGE-16.10)', () => {
  /** 302 complete Lidl lines in review: two batches of 151. */
  async function bigReview(): Promise<void> {
    await h.store.saveRule({
      source: null,
      account_id: null,
      pattern: { type: 'text', text: 'Lidl', prefix: false, kind: null, sign: null },
      outcome: { category_id: h.ids.groceries },
    })
    const start = new Date('2026-11-01T08:00:00.000Z').getTime()
    const wall = (ms: number) => new Date(ms).toISOString().replace('T', ' ').slice(0, 19)
    const rows = Array.from({ length: 302 }, (_, i) =>
      cardPayment('Lidl', wall(start + i * 7 * 60_000), `-${i + 1}.00`),
    )
    const file = await h.drop(csv(...rows), 'big.csv')
    await h.store.answerPart(file.id, CURRENT_PART, { account_id: h.ids.revolut })
  }
  /** The second of the two batches is refused in the app's database. */
  function refuseTheSecondBatch() {
    const real = held.transactions!.writePlannedBatch.bind(held.transactions!)
    let calls = 0
    return vi.spyOn(held.transactions!, 'writePlannedBatch').mockImplementation(async (...args) => {
      calls += 1
      if (calls === 2) throw new Error('disk full')
      return real(...args)
    })
  }

  it('STAGE-16.10 a failed commit keeps its stamp and counts, and the next commit clears them', async () => {
    await bigReview()
    expect(h.store.lastFailure).toBeNull()
    const write = refuseTheSecondBatch()
    h.tick()
    await expect(h.store.importSelected()).rejects.toThrow('disk full')
    expect(h.store.undoStamp).not.toBeNull()
    expect(h.store.lastFailure).toEqual({ stamp: h.store.undoStamp, written: 151, planned: 302 })
    expect(h.store.canUndo).toBe(true)

    write.mockRestore()
    h.tick()
    await h.store.importSelected()
    expect(h.store.lastFailure).toBeNull()
  })

  it('STAGE-16.10 a second Import that succeeds after a failed one writes the rest and clears the failure', async () => {
    await bigReview()
    const write = refuseTheSecondBatch()
    h.tick()
    await expect(h.store.importSelected()).rejects.toThrow('disk full')
    const failedStamp = h.store.undoStamp
    expect(h.store.staged).toHaveLength(151)
    expect(await held.transactions!.list()).toHaveLength(151)

    write.mockRestore()
    h.tick()
    await h.store.importSelected()
    expect(h.store.lastFailure).toBeNull()
    expect(h.store.undoStamp).not.toBeNull()
    expect(h.store.undoStamp).not.toBe(failedStamp)
    expect(h.store.staged).toEqual([])
    expect(await held.transactions!.list()).toHaveLength(302)
  })

  it('STAGE-16.10 Undo after a partial failure takes back exactly the written lines and puts them back in the review', async () => {
    await bigReview()
    const before = new Set((await held.transactions!.list()).map((t) => t.id))
    const reviewed = h.store.staged.map((l) => l.ref).sort()
    expect(reviewed).toHaveLength(302)
    refuseTheSecondBatch()
    h.tick()
    await expect(h.store.importSelected()).rejects.toThrow('disk full')
    const stamp = h.store.lastFailure!.stamp
    expect(h.store.staged).toHaveLength(151)
    expect((await held.transactions!.list()).length).toBe(before.size + 151)

    await h.store.undoLast(stamp)
    expect(new Set((await held.transactions!.list()).map((t) => t.id))).toEqual(before)
    expect(h.store.staged.map((l) => l.ref).sort()).toEqual(reviewed)
    expect(h.store.canUndo).toBe(false)
    expect(h.store.lastFailure).toBeNull()
  })

  it('STAGE-16.10 after a reload the failed Import still holds its Undo, with the lines it left in the review', async () => {
    await bigReview()
    refuseTheSecondBatch()
    h.tick()
    await expect(h.store.importSelected()).rejects.toThrow('disk full')
    const stamp = h.store.undoStamp

    // The page opened afresh: the failed Import's counts are kept in staging, and so is its Undo.
    setActivePinia(createPinia())
    const fresh = useImportStore()
    await fresh.load()
    expect(fresh.lastFailure).toEqual({ stamp, written: 151, planned: 302 })
    expect(fresh.undoStamp).toBe(stamp)
    expect(fresh.canUndo).toBe(true)
    expect(fresh.staged).toHaveLength(151)
    await fresh.undoLast(stamp!)
    expect(fresh.staged).toHaveLength(302)
    expect(await held.transactions!.list()).toHaveLength(0)
    setActivePinia(h.pinia)
  })

  it('STAGE-16.10 STAGE-16.4 a retry that writes nothing keeps the first failed Import’s counts and Undo', async () => {
    await bigReview()
    refuseTheSecondBatch()
    h.tick()
    await expect(h.store.importSelected()).rejects.toThrow('disk full')
    const first = h.store.lastFailure
    expect(first).toMatchObject({ written: 151, planned: 302 })
    // Pressed again, the disk still full: its first batch is refused, nothing is written.
    vi.mocked(held.transactions!.writePlannedBatch).mockRejectedValue(new Error('disk still full'))
    h.tick()
    await expect(h.store.importSelected()).rejects.toThrow('disk still full')
    expect(h.store.error).toBe('Nothing was imported: disk still full')
    expect(h.store.undoStamp).toBe(first!.stamp)
    expect(h.store.canUndo).toBe(true)
    expect(h.store.lastFailure).toEqual(first)
    expect(await held.transactions!.list()).toHaveLength(151)
  })

  it('STAGE-16.10 a failed Import whose counts cannot be kept in staging still offers its Undo', async () => {
    await bigReview()
    const real = held.staging!.setValue.bind(held.staging!)
    vi.spyOn(held.staging!, 'setValue').mockImplementation(async (key, value) => {
      if (key === 'failed_import') throw new Error('quota exceeded')
      return real(key, value)
    })
    refuseTheSecondBatch()
    h.tick()
    await expect(h.store.importSelected()).rejects.toThrow('disk full')
    const stamp = h.store.undoStamp
    expect(stamp).not.toBeNull()
    expect(h.store.lastFailure).toEqual({ stamp, written: 151, planned: 302 })
    expect(h.store.canUndo).toBe(true)

    // Its Undo still works, and takes the counts with it.
    await h.store.undoLast(stamp!)
    expect(await held.transactions!.list()).toHaveLength(0)
    expect(h.store.lastFailure).toBeNull()
    await h.store.undoLast(stamp!).catch(() => undefined)
    expect(h.store.lastFailure).toBeNull()
  })

  it('STAGE-16.10 STAGE-16.4 an Import whose every picked line was changed in another tab keeps the failed Import’s Undo', async () => {
    await bigReview()
    refuseTheSecondBatch()
    h.tick()
    await expect(h.store.importSelected()).rejects.toThrow('disk full')
    const failed = h.store.lastFailure
    const ref = h.store.staged[0]!.ref
    await h.store.setTicked(
      h.store.staged.map((l) => l.ref).filter((r) => r !== ref),
      false,
    )

    // Tab B, opened after the failure, keeps an edit on the one ticked line.
    const pinia = createPinia()
    setActivePinia(pinia)
    const b = useImportStore()
    await b.load()
    setActivePinia(h.pinia)
    const shownInB = b.review!.lines.find((l) => l.ref === ref)!
    await b.keep(ref, h.editOf(shownInB, h.ids.household, { description__user: 'mine' }), {
      always: false,
    })

    h.tick()
    await h.store.importSelected()
    expect(h.store.changedSince).toEqual([ref])
    expect(await held.transactions!.list()).toHaveLength(151)
    expect(h.store.undoStamp).toBe(failed!.stamp)
    expect(h.store.canUndo).toBe(true)
    expect(h.store.lastFailure).toEqual(failed)
    expect(h.store.result).toBeNull()
  })

  it('STAGE-16.10 STAGE-08.16 an Import whose every picked line was held back keeps the failed Import’s Undo while lines seen before are staged', async () => {
    await bigReview()
    refuseTheSecondBatch()
    h.tick()
    await expect(h.store.importSelected()).rejects.toThrow('disk full')
    const failed = h.store.lastFailure
    // The first line again, in a file of its own: it is already in the app, a line seen before.
    const again = await h.drop(
      csv(cardPayment('Lidl', '2026-11-01 08:00:00', '-1.00')),
      'again.csv',
    )
    await h.store.answerPart(again.id, CURRENT_PART, { account_id: h.ids.revolut })
    expect(h.store.staged.some((l) => l.ref.startsWith(again.id))).toBe(true)
    const ref = h.store.staged.find((l) => !l.ref.startsWith(again.id))!.ref
    await h.store.setTicked(
      h.store.staged.map((l) => l.ref).filter((r) => r !== ref),
      false,
    )

    const pinia = createPinia()
    setActivePinia(pinia)
    const b = useImportStore()
    await b.load()
    setActivePinia(h.pinia)
    const shownInB = b.review!.lines.find((l) => l.ref === ref)!
    await b.keep(ref, h.editOf(shownInB, h.ids.household, { description__user: 'mine' }), {
      always: false,
    })

    h.tick()
    await h.store.importSelected()
    expect(h.store.changedSince).toEqual([ref])
    expect(await held.transactions!.list()).toHaveLength(151)
    expect(h.store.undoStamp).toBe(failed!.stamp)
    expect(h.store.canUndo).toBe(true)
    expect(h.store.lastFailure).toEqual(failed)
  })

  /** The held-back Import of the test above: seen-before lines staged, every picked line changed in tab B. */
  async function heldBackWithSeenBefore(): Promise<{
    failedStamp: string
    ref: string
    againId: string
  }> {
    await bigReview()
    refuseTheSecondBatch()
    h.tick()
    await expect(h.store.importSelected()).rejects.toThrow('disk full')
    const failed = h.store.lastFailure!
    const again = await h.drop(
      csv(cardPayment('Lidl', '2026-11-01 08:00:00', '-1.00')),
      'again.csv',
    )
    await h.store.answerPart(again.id, CURRENT_PART, { account_id: h.ids.revolut })
    const ref = h.store.staged.find((l) => !l.ref.startsWith(again.id))!.ref
    await h.store.setTicked(
      h.store.staged.map((l) => l.ref).filter((r) => r !== ref),
      false,
    )
    const pinia = createPinia()
    setActivePinia(pinia)
    const b = useImportStore()
    await b.load()
    setActivePinia(h.pinia)
    const shownInB = b.review!.lines.find((l) => l.ref === ref)!
    await b.keep(ref, h.editOf(shownInB, h.ids.household, { description__user: 'mine' }), {
      always: false,
    })
    h.tick()
    await h.store.importSelected()
    expect(h.store.changedSince).toEqual([ref])
    return { failedStamp: failed.stamp, ref, againId: again.id }
  }

  it('STAGE-16.10 STAGE-08.16 a held-back Import leaves the seen-before lines staged and the record in staging', async () => {
    const { failedStamp, againId } = await heldBackWithSeenBefore()
    expect(h.store.staged.some((l) => l.ref.startsWith(againId))).toBe(true)
    expect(await held.staging!.value('failed_import')).toMatchObject({ stamp: failedStamp })
  })

  it('STAGE-16.10 STAGE-08.16 the next Import that writes takes the seen-before lines out of the review', async () => {
    const { ref, againId } = await heldBackWithSeenBefore()
    // Tab B's kept edit is shown now; the Import that follows writes the line it was held back for.
    await h.store.load()
    await h.store.setTicked([ref], true)
    h.tick()
    await h.store.importSelected()
    expect(h.store.staged.some((l) => l.ref.startsWith(againId))).toBe(false)
    expect(h.store.staged.some((l) => l.ref === ref)).toBe(false)
    expect(await held.transactions!.list()).toHaveLength(152)
  })

  it('STAGE-16.10 STAGE-08.16 Undo still undoes the earlier partial Import after a held-back one', async () => {
    const { failedStamp } = await heldBackWithSeenBefore()
    expect(h.store.canUndo).toBe(true)
    await h.store.undoLast(failedStamp)
    expect(await held.transactions!.list()).toHaveLength(0)
    expect(h.store.lastFailure).toBeNull()
  })

  it('STAGE-16.10 STAGE-16.4 a held-back Import keeps the failed record in staging too when its Undo is blocked', async () => {
    await bigReview()
    refuseTheSecondBatch()
    h.tick()
    await expect(h.store.importSelected()).rejects.toThrow('disk full')
    const failed = h.store.lastFailure
    // A written row is deleted since: the Undo is blocked, the record still stands.
    await held.transactions!.softDelete((await held.transactions!.list())[0]!.id)
    const ref = h.store.staged[0]!.ref
    await h.store.setTicked(
      h.store.staged.map((l) => l.ref).filter((r) => r !== ref),
      false,
    )
    const pinia = createPinia()
    setActivePinia(pinia)
    const b = useImportStore()
    await b.load()
    setActivePinia(h.pinia)
    const shownInB = b.review!.lines.find((l) => l.ref === ref)!
    await b.keep(ref, h.editOf(shownInB, h.ids.household, { description__user: 'mine' }), {
      always: false,
    })

    h.tick()
    await h.store.importSelected()
    expect(h.store.changedSince).toEqual([ref])
    expect(h.store.lastFailure).toEqual(failed)
    expect(await held.staging!.value('failed_import')).toEqual(failed)
    expect((await held.staging!.lastCommitSummary())?.stamp).toBe(failed!.stamp)
  })

  it('STAGE-16.10 a retry after a batch whose staging step failed takes the lines seen before out of the review', async () => {
    await h.store.saveRule({
      source: null,
      account_id: null,
      pattern: { type: 'text', text: 'Lidl', prefix: false, kind: null, sign: null },
      outcome: { category_id: h.ids.groceries },
    })
    const file = await h.drop(
      csv(
        cardPayment('Lidl', '2026-11-01 08:00:00', '-1.00'),
        cardPayment('Lidl', '2026-11-01 09:00:00', '-2.00'),
      ),
      'two.csv',
    )
    await h.store.answerPart(file.id, CURRENT_PART, { account_id: h.ids.revolut })
    vi.spyOn(held.staging!, 'transaction').mockRejectedValueOnce(new Error('quota exceeded'))
    h.tick()
    await expect(h.store.importSelected()).rejects.toThrow('quota exceeded')
    expect(await held.transactions!.list()).toHaveLength(2)
    expect(h.store.staged).toHaveLength(2)
    h.tick()
    await h.store.importSelected()
    expect(h.store.staged).toEqual([])
    expect(await held.transactions!.list()).toHaveLength(2)
  })

  it('STAGE-16.10 Undo after Remove file says which lines could not be put back', async () => {
    await bigReview()
    refuseTheSecondBatch()
    h.tick()
    await expect(h.store.importSelected()).rejects.toThrow('disk full')
    const stamp = h.store.undoStamp!
    await h.store.removeFile(h.store.files[0]!.id)

    await h.store.undoLast(stamp)
    expect(await held.transactions!.list()).toHaveLength(0)
    expect(h.store.staged).toHaveLength(0)
    expect(h.store.error).toContain('151 lines could not be put back into the review')
    expect(h.store.error).toContain('their files were removed')
  })

  it('STAGE-16.10 Discard clears what an Undo said, so a later page does not show it', async () => {
    await bigReview()
    refuseTheSecondBatch()
    h.tick()
    await expect(h.store.importSelected()).rejects.toThrow('disk full')
    const stamp = h.store.undoStamp!
    await h.store.removeFile(h.store.files[0]!.id)
    await h.store.undoLast(stamp)
    expect(h.store.undoError).toContain('could not be put back')
    await h.store.discard()
    expect(h.store.undoError).toBeNull()
  })

  it('STAGE-16.10 Save now after a failed Import clears the failed record, also in staging', async () => {
    await bigReview()
    refuseTheSecondBatch()
    h.tick()
    await expect(h.store.importSelected()).rejects.toThrow('disk full')
    expect(h.store.lastFailure).not.toBeNull()
    expect(await held.staging!.value('failed_import')).not.toBeNull()
    const line = h.store.review!.lines[0]!
    await h.store.saveNow(line.ref, null, { always: false })
    expect(h.store.lastFailure).toBeNull()
    expect(await held.staging!.value('failed_import')).toBeNull()
  })

  it('STAGE-16.10 Discard clears the Undo error and the failed Import, and a tab that reads again finds neither', async () => {
    await bigReview()
    refuseTheSecondBatch()
    h.tick()
    await expect(h.store.importSelected()).rejects.toThrow('disk full')
    const stamp = h.store.undoStamp!
    await h.store.removeFile(h.store.files[0]!.id)
    await h.store.undoLast(stamp)
    expect(h.store.undoError).not.toBeNull()
    await h.store.discard()
    expect(h.store.undoError).toBeNull()
    expect(h.store.lastFailure).toBeNull()
    expect(await held.staging!.value('failed_import')).toBeNull()
    setActivePinia(createPinia())
    const fresh = useImportStore()
    await fresh.load()
    expect(fresh.lastFailure).toBeNull()
    expect(fresh.undoError).toBeNull()
    setActivePinia(h.pinia)
  })

  it('STAGE-16.10 Discard forgets the failed Import’s counts, also after a reload', async () => {
    await bigReview()
    refuseTheSecondBatch()
    h.tick()
    await expect(h.store.importSelected()).rejects.toThrow('disk full')
    expect(h.store.lastFailure).not.toBeNull()
    await h.store.discard()
    expect(h.store.lastFailure).toBeNull()
    setActivePinia(createPinia())
    const fresh = useImportStore()
    await fresh.load()
    expect(fresh.lastFailure).toBeNull()
    setActivePinia(h.pinia)
  })

  it('STAGE-16.10 a failed Ignore selected is no Import to undo beside its error', async () => {
    await bigReview()
    refuseTheSecondBatch()
    h.tick()
    await expect(h.store.ignoreSelected()).rejects.toThrow('disk full')
    expect(h.store.error).toContain('151 lines of 302')
    expect(h.store.lastFailure).toBeNull()
  })
})

describe('a kept edit that names the account answers a line naming no pocket (MTKR-353)', () => {
  const full = (ref: string, over: Partial<TransactionCreateInput>): KeptEdit => {
    const input = h.store.draftInputOf(ref)!
    const categories = [
      {
        category_id: h.ids.household,
        amount__from: input.amount__from,
        amount__to: input.amount__to,
      },
    ]
    return { input: { ...input, categories, ...over }, newTags: [] }
  }
  /** The line's dialog draft with the account of its own side (out: From) set to `account`, as Keep for import keeps it. */
  const filled = (ref: string, account: ReturnType<typeof asShortId>): KeptEdit =>
    full(ref, { account_id__from: account })

  it('STAGE-03.11 a locked line leaves Waits when Keep for import names one of its pockets', async () => {
    const m = await h.month()
    const ref = m.refs.revPayment
    expect(h.lineOf(ref)).toMatchObject({ group: 'waits', reason: 'no_pocket', locked: true })
    const rulesBefore = h.store.rules.length

    await h.store.keep(ref, filled(ref, h.ids.rainy), { always: false })

    expect(h.lineOf(ref)).toMatchObject({ locked: false, account_id: h.ids.rainy, ticked: true })
    expect(h.lineOf(ref).group).not.toBe('waits')
    // It answers this line alone: no part rule is saved.
    expect(h.store.rules.length).toBe(rulesBefore)
    expect(
      h.store.rules.some((r) => r.pattern.type === 'part' && r.pattern.part.includes('Rainy')),
    ).toBe(false)
  })

  it('STAGE-03.11 the page keeps with the build later: the line is unlocked and ticked at once', async () => {
    const m = await h.month()
    const ref = m.refs.revPayment
    await h.store.keep(ref, filled(ref, h.ids.rainy), { always: false }, undefined, {
      later: true,
    })
    expect(h.lineOf(ref)).toMatchObject({ locked: false, account_id: h.ids.rainy, ticked: true })
    await h.store.settled()
  })

  it("STAGE-03.11 money in is answered by the edit's To account", async () => {
    await h.month()
    const file = await h.drop(csv(revPayment('2026-12-03 09:00:00', '5.00', '220.01')), 'in.csv')
    const ref = `${file.id}:0`
    expect(h.lineOf(ref)).toMatchObject({ locked: true })
    // From alone names none of the line's side.
    await h.store.keep(ref, full(ref, { account_id__from: h.ids.rainy, account_id__to: null }), {
      always: false,
    })
    expect(h.lineOf(ref)).toMatchObject({ locked: true })
    await h.store.keep(ref, full(ref, { account_id__from: null, account_id__to: h.ids.rainy }), {
      always: false,
    })
    expect(h.lineOf(ref)).toMatchObject({ locked: false, account_id: h.ids.rainy, ticked: true })
  })

  it('STAGE-03.11 a line naming no account at all is answered the same way', async () => {
    await h.month()
    const file = await h.drop(
      csv(cardPayment('Kiosk', '2026-12-04 10:00:00', '-4.00', { Product: 'Savings' })),
      'nope.csv',
    )
    const ref = `${file.id}:0`
    const before = h.lineOf(ref)
    if (before.reason !== 'no_account') throw new Error(`fixture gives ${before.reason}`)
    await h.store.keep(ref, filled(ref, h.ids.cash), { always: false })
    expect(h.lineOf(ref)).toMatchObject({ locked: false, account_id: h.ids.cash })
  })

  it('STAGE-03.12 an edit naming an account that is not offered leaves the line locked', async () => {
    const m = await h.month()
    const ref = m.refs.revPayment
    await h.store.keep(ref, filled(ref, asShortId('NoSuchAcct01')), { always: false })
    expect(h.lineOf(ref)).toMatchObject({ group: 'waits', reason: 'no_pocket', locked: true })
  })
})
