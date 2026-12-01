import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { settle } from '@/components/tags/__tests__/dom'
import type { ImportRule } from '@/db/types'
import { setupImportHarness, teardownImportHarness, type ImportHarness } from './harness'
import ImportRuleDialog from '../ImportRuleDialog.vue'

vi.mock('@/db/init', async () => (await import('@/components/budgets/__tests__/dbInitMock')).dbInit)

let h: ImportHarness
beforeEach(async () => {
  h = await setupImportHarness()
})
afterEach(() => teardownImportHarness(h))

const dialogButton = (text: string) =>
  [...document.querySelectorAll('[role=dialog] button')].find(
    (b) => b.textContent?.trim() === text,
  ) as HTMLButtonElement

async function partRule(): Promise<ImportRule> {
  await h.store.saveRule({
    source: null,
    account_id: null,
    pattern: { type: 'part', part: 'revolut-csv|Current|EUR|' },
    outcome: { account_id: h.ids.revolut },
  })
  return h.store.rules.find((r) => r.pattern.type === 'part')!
}

describe('ImportRuleDialog', () => {
  it('turns a part rule into "ignore these lines" and keeps one rule for the part', async () => {
    const rule = await partRule()
    await h.mount(ImportRuleDialog, { props: { rule, adding: false, visible: true } })
    const box = document.querySelector('#rule-ignore') as HTMLInputElement
    box.click()
    await settle()
    dialogButton('Save').click()
    await settle()
    const parts = h.store.rules.filter((r) => r.pattern.type === 'part')
    expect(parts.map((r) => r.outcome)).toEqual([{ ignore: true }])
  })

  it('refuses a card with no account', async () => {
    await h.mount(ImportRuleDialog, { props: { rule: null, adding: true, visible: true } })
    const input = document.querySelector('#rule-identifier') as HTMLInputElement
    input.value = '****5678'
    input.dispatchEvent(new Event('input'))
    dialogButton('Save').click()
    await settle()
    expect(document.querySelector('[data-refusal]')?.textContent).toContain('account')
    expect(h.store.rules.some((r) => r.pattern.type === 'identifier')).toBe(false)
  })

  it('keeps the rule and says why when the save fails', async () => {
    const rule = await partRule()
    await h.mount(ImportRuleDialog, { props: { rule, adding: false, visible: true } })
    vi.spyOn(h.store, 'saveRule').mockRejectedValueOnce(new Error('disk full'))
    dialogButton('Save').click()
    await settle()
    expect(document.querySelector('[data-refusal]')?.textContent).toContain('disk full')
    expect(document.querySelector('[role=dialog]')).not.toBeNull()
  })

  it('refuses an IBAN with a wrong shape', async () => {
    await h.mount(ImportRuleDialog, { props: { rule: null, adding: true, visible: true } })
    const input = document.querySelector('#rule-identifier') as HTMLInputElement
    input.value = 'DE12'
    input.dispatchEvent(new Event('input'))
    dialogButton('Save').click()
    await settle()
    expect(document.querySelector('[data-refusal]')?.textContent).toContain('IBAN')
  })
})
