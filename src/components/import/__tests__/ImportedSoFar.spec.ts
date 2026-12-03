import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { csv, row } from '@/import/__tests__/csvFixtures'
import { useAccountsStore } from '@/stores/accounts'
import { pageText } from '@/components/tags/__tests__/dom'
import ImportedSoFar from '../ImportedSoFar.vue'
import {
  CURRENT_PART,
  setupImportHarness,
  teardownImportHarness,
  type ImportHarness,
} from './harness'

vi.mock('@/db/init', async () => (await import('@/components/budgets/__tests__/dbInitMock')).dbInit)

let h: ImportHarness
beforeEach(async () => {
  h = await setupImportHarness()
  await useAccountsStore().load()
})
afterEach(() => teardownImportHarness(h))

describe('ImportedSoFar', () => {
  it('lists what each account imported up to when, and the accounts never imported', async () => {
    const file = await h.drop(
      csv(
        row({ 'Started Date': '2026-11-03 18:41:07', 'Completed Date': '2026-11-04 09:00:00' }),
        row({ 'Started Date': '2026-11-20 21:14:00', 'Completed Date': '2026-11-21 09:00:00' }),
      ),
    )
    await h.store.answerPart(file.id, CURRENT_PART, { account_id: h.ids.revolut })
    for (const position of [0, 1]) {
      const ref = `${file.id}:${position}`
      h.tick()
      await h.store.saveNow(ref, h.editOf(h.lineOf(ref), h.ids.groceries), {
        applyToOthers: false,
        always: false,
      })
    }

    const w = await h.mount(ImportedSoFar)
    const rows = w.findAll('[data-testid=so-far-row]').map((r) => r.text())
    expect(rows[0]).toContain('Revolut EUR')
    expect(rows[0]).toContain('Revolut CSV')
    expect(rows[0]).toContain('up to Fri, 20 Nov, 21:14')
    // Never imported: every other live account but the cash one.
    expect(rows.slice(1).map((r) => r.replace(/never imported/, '').trim())).toEqual([
      'Rainy day',
      'Holiday',
      'Joint EUR',
      'idbank AMD',
    ])
    expect(rows.slice(1).every((r) => r.includes('never imported'))).toBe(true)
    expect(pageText()).not.toContain('Cash EUR')
  })
})
