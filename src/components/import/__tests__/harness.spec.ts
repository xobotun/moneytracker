import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { setupImportHarness, teardownImportHarness, type ImportHarness } from './harness'

vi.mock('@/db/init', async () => (await import('@/components/budgets/__tests__/dbInitMock')).dbInit)

let h: ImportHarness
/** The machine's TZ, as it was before the harness. */
const zoneOutside = process.env.TZ
beforeEach(async () => {
  h = await setupImportHarness()
})
afterEach(() => teardownImportHarness(h))

// The harness is test code; this pins what every page spec relies on: the month's lines, each in
// the group the recipe names, with its reason, lock, gaps and tick.
describe('the Import page test harness', () => {
  it('starts with nothing staged and the answers for fees, tax and cash in euros', () => {
    expect(h.store.phase).toBe('empty')
    expect(h.store.answers).toEqual({
      cash: { EUR: h.ids.cash },
      fee: h.ids.fees,
      tax: h.ids.taxes,
      transfer: null,
    })
  })

  it('stages the month of the recipe, each line in its group', async () => {
    const m = await h.month()
    expect(h.store.phase).toBe('review')
    expect(h.store.prompts).toEqual([])
    const shown = (ref: string) => {
      const l = h.lineOf(ref)
      return {
        group: l.group,
        reason: l.reason,
        locked: l.locked,
        missing: l.missing,
        ticked: l.ticked,
      }
    }
    const r = m.refs
    expect(Object.fromEntries(Object.entries(r).map(([name, ref]) => [name, shown(ref)]))).toEqual({
      rewe: { group: 'adds', reason: null, locked: false, missing: [], ticked: true },
      lidl: { group: 'new', reason: null, locked: false, missing: [], ticked: true },
      yerevan: { group: 'new', reason: null, locked: false, missing: [], ticked: true },
      nahkauf: {
        group: 'waits',
        reason: 'incomplete',
        locked: false,
        missing: ['category'],
        ticked: false,
      },
      pocketOut: { group: 'pair', reason: null, locked: false, missing: [], ticked: true },
      pocketIn: { group: 'pair', reason: null, locked: false, missing: [], ticked: true },
      // Two rows fit and neither is the default: nothing to propose, so its box is locked.
      uber: { group: 'waits', reason: 'ambiguous', locked: true, missing: [], ticked: false },
      lidlFar: {
        group: 'waits',
        reason: 'same_day_far',
        locked: false,
        missing: [],
        ticked: false,
      },
      revPayment: {
        group: 'waits',
        reason: 'no_pocket',
        locked: true,
        missing: ['account'],
        ticked: false,
      },
      reverted: { group: 'dropped', reason: null, locked: false, missing: [], ticked: false },
    })
    // The pocket move is one line of the review, both legs in it.
    expect(h.lineOf(r.pocketOut).refs).toEqual([r.pocketOut, r.pocketIn])
    // Rewe adds to the typed row; Uber's two rows are its candidates; Lidl's far row is its.
    expect(h.lineOf(r.rewe).proposal).toMatchObject({
      action: 'add',
      transaction_id: m.rows.rewe.id,
    })
    expect(
      h
        .lineOf(r.uber)
        .candidates.map((c) => c.transaction.id)
        .sort(),
    ).toEqual([m.rows.uberEarly.id, m.rows.uberLate.id].sort())
    expect(h.lineOf(r.lidlFar).candidates.map((c) => c.transaction.id)).toEqual([m.rows.lidl.id])
    // Lidl and Yerevan City are known from the October lines; nahkauf from nothing.
    expect(h.lineOf(r.lidl).guess?.category).toMatchObject({
      value: h.ids.groceries,
      source: { kind: 'examples', count: 1 },
    })
    expect(h.lineOf(r.yerevan).guess?.category).toMatchObject({
      value: h.ids.groceries,
      source: { kind: 'examples', count: 1 },
    })
    expect(h.lineOf(r.nahkauf).guess?.category?.value ?? null).toBeNull()
    // Yerevan City's fee goes to Bank fees.
    expect(h.lineOf(r.yerevan).proposal).toMatchObject({
      action: 'create',
      input: { categories: [{ category_id: h.ids.groceries }, { category_id: h.ids.fees }] },
    })
    // The counts the action bar's specs rely on: nahkauf lacks a category, RevPayment an account.
    expect(h.store.allAsIsCounts).toEqual({
      total: 4,
      waitingTicked: 0,
      waitingLeft: 4,
      incompleteLeft: 2,
    })
    // The device is in Berlin, as the file's times: no zone note, on any machine.
    expect(m.file).toMatchObject({ zone: 'Europe/Berlin', zone_source: 'default', zone_note: null })
    // The October file stays on the device, imported; November's is in review.
    expect(h.store.files.map((f) => f.name)).toEqual(['account-statement.csv'])
    expect(h.store.deviceFiles.map((f) => [f.name, f.imported_at !== null, f.waiting])).toEqual([
      ['account-statement.csv', false, 10],
      ['october.csv', true, 0],
    ])
  })

  it("puts the device in Berlin, and the machine's zone back at teardown", async () => {
    expect(Intl.DateTimeFormat().resolvedOptions().timeZone).toBe('Europe/Berlin')
    const before = zoneOutside
    await teardownImportHarness(h)
    h = undefined as unknown as ImportHarness
    expect(process.env.TZ).toBe(before)
  })

  it('teardown skips a wrapper the test already unmounted', async () => {
    const Empty = { template: '<div />' }
    const left = await h.mount(Empty)
    left.unmount()
    const entered = await h.mount(Empty)
    const unmountLeft = vi.spyOn(left, 'unmount')
    const unmountEntered = vi.spyOn(entered, 'unmount')
    await teardownImportHarness(h)
    h = undefined as unknown as ImportHarness
    expect(unmountLeft).not.toHaveBeenCalled()
    expect(unmountEntered).toHaveBeenCalledOnce()
    expect(document.body.innerHTML).toBe('')
  })
})
