import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { held } from '@/components/budgets/__tests__/dbInitMock'
import {
  CURRENT_PART,
  setupImportHarness,
  teardownImportHarness,
  type ImportHarness,
} from '@/components/import/__tests__/harness'
import { csv, row } from '@/import/__tests__/csvFixtures'
import { distinctCases, seededRandom } from '@/test-utils/seededRandom'
import type { UUID } from '@/db/uuid'

vi.mock('@/db/init', async () => (await import('@/components/budgets/__tests__/dbInitMock')).dbInit)

// MTKR-351: Keep for import and a decision hand the page back once the choice is written; the
// review is built again once, later (STAGE-20.2), and equals a full build (STAGE-20.3). Every
// statement line is made up.

let h: ImportHarness
beforeEach(async () => {
  h = await setupImportHarness()
})
afterEach(() => teardownImportHarness(h))

const NO_ALSO = { always: false }
const LATER = { later: true }

const SHOPS = ['Alpha Mart', 'Beta Cafe', 'Gamma Kiosk', 'Delta Books']
const day = (i: number) => `2026-03-${String(1 + (i % 20)).padStart(2, '0')}`

async function stage(count: number) {
  for (let i = 0; i < count; i += 5)
    await h.typed(-((i % 90) * 100 + 100), `${day(i)} ${String(8 + (i % 12)).padStart(2, '0')}:${String(i % 60).padStart(2, '0')}:10`, h.ids.food)
  const file = await h.drop(
    csv(
      ...Array.from({ length: count }, (_, i) =>
        row({
          Description: SHOPS[i % SHOPS.length]!,
          'Started Date': `${day(i)} ${String(8 + (i % 12)).padStart(2, '0')}:${String(i % 60).padStart(2, '0')}:00`,
          'Completed Date': `${day(i)} ${String(8 + (i % 12)).padStart(2, '0')}:${String(i % 60).padStart(2, '0')}:30`,
          Amount: `-${(i % 90) + 1}.${String(i % 100).padStart(2, '0')}`,
          Balance: '5000.00',
        }),
      ),
    ),
    'later.csv',
  )
  await h.store.answerPart(file.id, CURRENT_PART, { account_id: h.ids.revolut })
  return file
}

/** Whether the line proposes a new transaction of its own, which a dialog edit can be kept for. */
const creates = (ref: string) => {
  const p = h.lineOf(ref).proposal
  return p !== null && (p.action === 'create' || p.action === 'revive')
}

/** The review's lines as a full build gives them: a rule removal that matches nothing builds it again. */
async function builtAgain() {
  await h.store.removeRule('00000000-0000-7000-8000-000000000000' as UUID)
  return JSON.stringify(h.store.review!.lines)
}

describe('Keep for import and decisions, the review built later', () => {
  it('STAGE-20.2 hands back once the choice is written and builds the review once for a burst', async () => {
    await stage(30)
    const refs = h.store.review!.lines.map((l) => l.ref).filter(creates)
    expect(refs.length).toBeGreaterThan(8)
    const reads = vi.spyOn(held.staging!, 'lines')
    for (const ref of refs.slice(0, 6)) {
      await h.store.keep(ref, h.editOf(h.lineOf(ref), h.ids.groceries), NO_ALSO, undefined, LATER)
      expect(h.lineOf(ref).ticked).toBe(true)
    }
    await h.store.decide(refs[7]!, { kind: 'ignore' }, LATER)
    // Nothing read staging again for any of the seven actions.
    expect(reads).not.toHaveBeenCalled()
    await h.store.settled()
    expect(reads).toHaveBeenCalledTimes(1)
    // The built review shows each kept edit.
    expect(h.lineOf(refs[0]!)).toMatchObject({ ticked: true, proposal: { action: 'create' } })
    expect(h.lineOf(refs[7]!).group).toBe('seen')
    await h.store.settled()
    expect(reads).toHaveBeenCalledTimes(1)
  })

  it('STAGE-20.2 a failed build later is said, and tried again by the next settle', async () => {
    await stage(30)
    const refs = h.store.review!.lines.map((l) => l.ref).filter(creates)
    const reads = vi.spyOn(held.staging!, 'lines')
    reads.mockRejectedValueOnce(new Error('disk full'))
    await h.store.keep(refs[0]!, h.editOf(h.lineOf(refs[0]!), h.ids.groceries), NO_ALSO, undefined, LATER)
    // The page's own timer builds it, fails, and says so.
    await vi.waitFor(() => expect(h.store.error).toContain('disk full'), { timeout: 3000 })
    reads.mockRestore()
    const again = vi.spyOn(held.staging!, 'lines')
    await h.store.settled()
    expect(again).toHaveBeenCalledTimes(1)
    expect(h.lineOf(refs[0]!)).toMatchObject({ ticked: true, proposal: { action: 'create' } })
  })

  it('STAGE-20.3 settles to the review a full build gives, over random sequences of actions', async () => {
    const cases = distinctCases()
    for (let seed = 1; seed <= 24; seed++) {
      await teardownImportHarness(h)
      h = await setupImportHarness()
      await stage(24)
      const rnd = seededRandom(seed)
      const refs = h.store.review!.lines.map((l) => l.ref)
      const trace: string[] = []
      for (let step = 0; step < 8; step++) {
        const ref = rnd.pick(refs)
        const kind = rnd.int(0, 3)
        trace.push(`${kind}:${ref}`)
        if (kind === 0 && creates(ref)) {
          const category = rnd.pick([h.ids.groceries, h.ids.household, h.ids.food])
          await h.store.keep(ref, h.editOf(h.lineOf(ref), category), NO_ALSO, undefined, LATER)
        } else if (kind <= 1) {
          await h.store.decide(ref, { kind: 'ignore' }, LATER)
        } else if (kind === 2) {
          await h.store.setTicked([ref], rnd.int(0, 1) === 1)
        } else {
          // A burst boundary: the review is built now, as the page does after a pause.
          await h.store.settled()
        }
      }
      // The patched review has every line the full one will have.
      expect(h.store.review!.lines.map((l) => l.ref).sort()).toEqual([...refs].sort())
      await h.store.settled()
      const settled = JSON.stringify(h.store.review!.lines)
      expect(await builtAgain(), `seed ${seed}: ${trace.join(' ')}`).toBe(settled)
      cases.add(trace.join(' '))
    }
    expect(cases.count).toBe(24)
  }, 120000)
})
