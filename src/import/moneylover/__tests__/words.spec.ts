import { describe, expect, it } from 'vitest'
import { asShortId } from '@/db/shortId'
import type { ImportRuleInput } from '@/db/repositories/ImportRulesRepository'
import { formatName } from '@/components/import/fileLabels'
import { matchWords, outcomeWords, ruleWords } from '@/components/import/ruleWords'
import { promptWords } from '@/components/import/selection'
import { autoSummary } from '../../autoSummary'
import { promptQuestion } from '../../review'
import { line } from '../../__tests__/fixtures'
import { mlLine } from './mlFixtures'

const CAT = asShortId('catFood00001')
const names = { account: () => 'Revolut EUR', tag: () => 'Food' }
const mlRule = (name: string, outcome: ImportRuleInput['outcome']): ImportRuleInput => ({
  source: 'moneylover-csv',
  account_id: null,
  pattern: { type: 'ml_category', name },
  outcome,
})

describe('the MoneyLover words', () => {
  it('MLOVER-09.1 reads an ml_category rule as its category and the app category', () => {
    expect(ruleWords(mlRule('Meals', { category_id: CAT }), names)).toBe(
      'MoneyLover category "Meals" → Food',
    )
  })

  it('MLOVER-09.1 reads an empty ml_category outcome as "no category", and no other rule so', () => {
    expect(ruleWords(mlRule('Transfers', {}), names)).toBe(
      'MoneyLover category "Transfers" → no category',
    )
    const text: ImportRuleInput = {
      source: null,
      account_id: null,
      pattern: { type: 'text', text: 'x', prefix: false, kind: null, sign: null },
      outcome: {},
    }
    expect(outcomeWords(text, names)).toBe('nothing set')
    expect(outcomeWords({ ...text, pattern: { type: 'fee' } }, names)).toBe('nothing set')
  })

  it('MLOVER-09.1 an ignored ml_category rule still reads "ignored"', () => {
    expect(outcomeWords(mlRule('Meals', { ignore: true }), names)).toBe('ignored')
  })

  it('MLOVER-09.1 names the category the question asks about, in every place it is worded', () => {
    const p = { kind: 'ml_category' as const, name: 'Meals' }
    expect(promptQuestion(p)).toBe('Which category is MoneyLover\'s "Meals"?')
    expect(promptWords(p)).toBe('Answer which category is MoneyLover\'s "Meals" first')
  })

  it('MLOVER-01.1 words the format and the summary source as MoneyLover', () => {
    expect(formatName('moneylover-csv')).toBe('MoneyLover CSV')
    expect(autoSummary(mlLine()).source).toBe('MoneyLover')
  })

  it('MLOVER-09.1 leaves the bank words as they were', () => {
    expect(formatName('revolut-csv')).toBe('Revolut CSV')
    expect(formatName('revolut-pdf')).toBe('Revolut PDF')
    expect(formatName('revolut-savings-pdf')).toBe('Revolut savings statement')
    expect(formatName('unknown')).toBe('Not recognised')
    expect(autoSummary(line({})).source).toBe('Revolut CSV')
    expect(autoSummary(line({ source: 'revolut-pdf' })).source).toBe('Revolut PDF')
    expect(promptQuestion({ kind: 'fee' })).toBe('Which category do fees go to?')
    expect(promptWords({ kind: 'fee' })).toBe('Answer the fee question first')
    expect(matchWords({ ...mlRule('x', {}), pattern: { type: 'fee' } }, names)).toBe('Fees')
    expect(
      matchWords({ ...mlRule('x', {}), pattern: { type: 'card', card: '****5678' } }, names),
    ).toBe('Top-ups from card ****5678')
  })
})
