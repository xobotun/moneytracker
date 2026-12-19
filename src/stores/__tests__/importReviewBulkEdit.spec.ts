import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { held } from '@/components/budgets/__tests__/dbInitMock'
import { csv, row } from '@/import/__tests__/csvFixtures'
import {
  CURRENT_PART,
  setupImportHarness,
  teardownImportHarness,
  type ImportHarness,
} from '@/components/import/__tests__/harness'

vi.mock('@/db/init', async () => (await import('@/components/budgets/__tests__/dbInitMock')).dbInit)

// MTKR-350: the bulk edit of the selected lines. Every statement line is made up.

let h: ImportHarness
beforeEach(async () => {
  h = await setupImportHarness()
})
afterEach(() => teardownImportHarness(h))

const categoriesOf = (ref: string) =>
  h.lineOf(ref).proposal !== null && 'input' in h.lineOf(ref).proposal!
    ? (h.lineOf(ref).proposal as { input: { categories: { category_id: string | null }[] } }).input
        .categories
    : []

describe('bulk edit of the selected lines', () => {
  it('STAGE-02.8 gives the category to the main part of each line that can take it, nothing else changes', async () => {
    const m = await h.month()
    const before = h.lineOf(m.refs.yerevan).proposal as { input: { amount__from: unknown; categories: unknown[] } }
    const feeParts = before.input.categories.length
    const result = await h.store.bulkEdit([m.refs.lidl, m.refs.yerevan, m.refs.nahkauf], {
      category: h.ids.household,
    })
    expect(result).toMatchObject({ changed: 3 })
    for (const ref of [m.refs.lidl, m.refs.nahkauf]) {
      expect(categoriesOf(ref).map((c) => c.category_id)).toEqual([h.ids.household])
      expect(h.lineOf(ref).ticked).toBe(true)
    }
    // The fee part of a line with a fee keeps its own category; the amount stays.
    const yerevan = h.lineOf(m.refs.yerevan).proposal as typeof before
    expect(yerevan.input.categories).toHaveLength(feeParts)
    expect(yerevan.input.amount__from).toEqual(before.input.amount__from)
    expect(
      (yerevan.input.categories as { category_id: string | null }[]).filter(
        (c) => c.category_id === h.ids.household,
      ),
    ).toHaveLength(1)
    // nahkauf had no category: it no longer waits for one.
    expect(h.lineOf(m.refs.nahkauf).missing).not.toContain('category')
  })

  it('STAGE-02.8 writes only the fields given: a merchant alone leaves the category as it was', async () => {
    const m = await h.month()
    const was = categoriesOf(m.refs.lidl).map((c) => c.category_id)
    const result = await h.store.bulkEdit([m.refs.lidl], { merchant: h.ids.rewe })
    expect(result.changed).toBe(1)
    expect(categoriesOf(m.refs.lidl).map((c) => c.category_id)).toEqual(was)
    const line = h.lineOf(m.refs.lidl).proposal as { input: { merchant_id: string | null } }
    expect(line.input.merchant_id).toBe(h.ids.rewe)
  })

  it('STAGE-02.10 leaves a line that is no new transaction of its own as it is, and counts it', async () => {
    const m = await h.month()
    // uber is locked and ambiguous, revPayment locked, lidlFar waits on a far row.
    const others = [m.refs.pocketOut, m.refs.rewe, m.refs.uber, m.refs.revPayment, m.refs.lidlFar]
    const before = JSON.stringify(others.map((r) => h.lineOf(r)))
    const result = await h.store.bulkEdit([m.refs.lidl, ...others], { category: h.ids.household })
    expect(result.changed).toBe(1)
    expect(result.skipped.not_own).toBe(others.length)
    expect(JSON.stringify(others.map((r) => h.lineOf(r)))).toBe(before)
  })

  it('STAGE-02.10 a transfer takes no category: it is left as it is', async () => {
    const m = await h.month()
    const result = await h.store.bulkEdit([m.refs.pocketOut], { category: h.ids.household })
    expect(result.changed).toBe(0)
  })

  it('STAGE-02.11 writes the lines in one staging transaction and builds the review once', async () => {
    const m = await h.month()
    const refs = [m.refs.lidl, m.refs.yerevan, m.refs.nahkauf]
    const writes = vi.spyOn(held.staging!, 'transaction')
    const reads = vi.spyOn(held.staging!, 'lines')
    await h.store.bulkEdit(refs, { category: h.ids.household }, { later: true })
    expect(writes).toHaveBeenCalledTimes(1)
    expect(reads).not.toHaveBeenCalled()
    await h.store.settled()
    expect(reads).toHaveBeenCalledTimes(1)
    for (const ref of refs) expect(categoriesOf(ref).map((c) => c.category_id)).toContain(h.ids.household)
  })

  it('STAGE-02.12 an edited line is kept as the user’s own choice, ticked, not as one it follows', async () => {
    const m = await h.month()
    const result = await h.store.bulkEdit([m.refs.lidl], { category: h.ids.household })
    expect(result.changed).toBe(1)
    await h.store.settled()
    const kept = h.store.staged.find((l) => l.ref === m.refs.lidl)!.choice!
    expect(kept.edit?.follows).toBeUndefined()
    expect(kept.ticked).toBe(true)
  })

  const keptOf = (ref: string) => h.store.staged.find((l) => l.ref === ref)!.choice!

  it('STAGE-02.8 keeps what an edit kept before has: its note and its exception, and only changes the field given', async () => {
    const m = await h.month()
    const line = h.lineOf(m.refs.lidl)
    const before = h.editOf(line, h.ids.groceries, { description__user: 'MYNOTE' })
    await h.store.keep(m.refs.lidl, { ...before, exception: true }, { always: false })
    await h.store.bulkEdit([m.refs.lidl], { merchant: h.ids.rewe })
    const edit = keptOf(m.refs.lidl).edit!
    expect(edit.input.description__user).toBe('MYNOTE')
    expect(edit.exception).toBe(true)
    expect(edit.input.categories.map((c) => c.category_id)).toEqual([h.ids.groceries])
    expect(edit.input.merchant_id).toBe(h.ids.rewe)
  })

  it('STAGE-02.11 leaves a line another tab regrouped since the review was read, and counts it', async () => {
    const m = await h.month()
    const was = JSON.stringify(keptOf(m.refs.lidl))
    vi.spyOn(held.staging!, 'groupsIn').mockImplementationOnce(
      async () => new Map([[m.refs.lidl, { combine: m.refs.lidl, refs: [m.refs.lidl, 'other'] }]]),
    )
    const result = await h.store.bulkEdit([m.refs.lidl], { category: h.ids.household })
    expect(result.changed).toBe(0)
    expect(result.skipped.not_own).toBe(1)
    expect(JSON.stringify(h.store.staged.find((l) => l.ref === m.refs.lidl)!.choice)).toBe(was)
  })

  it('STAGE-02.10 a combined group is left as it is', async () => {
    const m = await h.month()
    await h.store.combine([m.refs.lidl, m.refs.yerevan])
    const result = await h.store.bulkEdit([m.refs.lidl], { category: h.ids.household })
    expect(result).toMatchObject({ changed: 0, skipped: { not_own: 1 } })
  })

  it('STAGE-02.10 a line shown for a copy of it in another file is left as it is, its neighbour is edited', async () => {
    const at = (d: string, desc: string, amount: string, balance: string) =>
      row({ Description: desc, 'Started Date': `${d} 10:00:00`, 'Completed Date': `${d} 10:00:30`, Amount: amount, Balance: balance })
    const one = at('2026-03-05', 'Zeta Shop', '-3.00', '10.00')
    const two = at('2026-03-06', 'Eta Shop', '-4.00', '6.00')
    for (const [name, text] of [['a.csv', csv(one)], ['b.csv', csv(one, two)]] as const) {
      const file = await h.drop(text, name)
      await h.store.answerPart(file.id, CURRENT_PART, { account_id: h.ids.revolut })
    }
    const lines = h.store.review!.lines
    const copied = lines.find((l) => l.merged.length > 0)!
    const other = lines.find((l) => l.merged.length === 0)!
    expect(copied.reason).toBe('incomplete')
    const result = await h.store.bulkEdit([copied.ref, other.ref], { category: h.ids.household })
    expect(result).toMatchObject({ changed: 1, skipped: { not_own: 1 } })
    expect(keptOf(other.ref).edit).toBeDefined()
    expect(h.store.staged.find((l) => l.ref === copied.ref)!.choice?.edit).toBeUndefined()
  })

  it('STAGE-02.12 a field left Unchanged goes on following another line’s choice', async () => {
    const at = (d: string, amount: string) =>
      row({ Description: 'Omega Mart', 'Started Date': `${d} 10:00:00`, 'Completed Date': `${d} 10:00:30`, Amount: amount, Balance: '50.00' })
    const file = await h.drop(csv(at('2026-03-05', '-3.00'), at('2026-03-07', '-4.00')), 'follow.csv')
    await h.store.answerPart(file.id, CURRENT_PART, { account_id: h.ids.revolut })
    const [first, second] = h.store.review!.lines.map((l) => l.ref)
    await h.store.keep(first!, h.editOf(h.lineOf(first!), h.ids.groceries), { always: false })
    expect(h.lineOf(second!).guess?.category?.source.kind).toBe('staged_choice')
    await h.store.bulkEdit([second!], { merchant: h.ids.rewe })
    expect(keptOf(second!).edit!.follows).toEqual({ category: h.ids.groceries })
    // Giving the category itself makes it the user's own: nothing is followed then.
    await h.store.bulkEdit([second!], { category: h.ids.household })
    expect(keptOf(second!).edit!.follows).toBeUndefined()
  })

  describe('the account fields', () => {
    /** A line kept as a transfer from Revolut EUR to Rainy day. */
    async function transferLine() {
      const m = await h.month()
      const line = h.lineOf(m.refs.lidl)
      const base = h.editOf(line, h.ids.groceries)
      const edit = {
        ...base,
        input: {
          ...base.input,
          account_id__to: h.ids.rainy,
          amount__to: { ...base.input.amount__from, value: -base.input.amount__from.value },
          categories: [
            {
              category_id: null,
              amount__from: base.input.amount__from,
              amount__to: { ...base.input.amount__from, value: -base.input.amount__from.value },
            },
          ],
        },
      }
      await h.store.keep(m.refs.lidl, edit, { always: false })
      return { ref: m.refs.lidl, yerevan: m.refs.yerevan }
    }

    it('STAGE-02.9 writes the far side of a transfer, and nothing else', async () => {
      const { ref } = await transferLine()
      const was = keptOf(ref).edit!.input
      const result = await h.store.bulkEdit([ref], { to: h.ids.holiday })
      expect(result.changed).toBe(1)
      const input = keptOf(ref).edit!.input
      expect(input.account_id__to).toBe(h.ids.holiday)
      expect(input.account_id__from).toBe(was.account_id__from)
      expect(input.amount__from).toEqual(was.amount__from)
      expect(input.amount__to).toEqual(was.amount__to)
    })

    it('STAGE-02.9 refuses the statement’s own account, an account of another currency, and an expense', async () => {
      const { ref, yerevan } = await transferLine()
      const was = JSON.stringify(keptOf(ref))
      expect(await h.store.bulkEdit([ref], { from: h.ids.holiday })).toMatchObject({
        changed: 0,
        skipped: { account: 1 },
      })
      expect(await h.store.bulkEdit([ref], { to: h.ids.idbank })).toMatchObject({
        changed: 0,
        skipped: { account: 1 },
      })
      expect(JSON.stringify(keptOf(ref))).toBe(was)
      expect(await h.store.bulkEdit([yerevan], { to: h.ids.holiday })).toMatchObject({
        changed: 0,
        skipped: { account: 1 },
      })
    })
  })
})
