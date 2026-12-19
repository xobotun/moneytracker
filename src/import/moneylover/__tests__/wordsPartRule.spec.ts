import { describe, expect, it } from 'vitest'
import { asShortId } from '@/db/shortId'
import type { ImportRuleInput } from '@/db/repositories/ImportRulesRepository'
import { matchWords } from '@/components/import/ruleWords'
import { fileTypeOf } from '../../fileType'

const names = { account: () => 'Revolut EUR', tag: () => 'Food' }

describe('the MoneyLover part rule words', () => {
  it('MLOVER-02.7 names MoneyLover, not its source key, in a part rule', () => {
    const rule: ImportRuleInput = {
      source: 'moneylover-csv',
      account_id: null,
      pattern: { type: 'part', part: 'moneylover-csv|Wallet|EUR|' },
      outcome: { account_id: asShortId('accRevolutEU') },
    }
    expect(matchWords(rule, names)).toBe('MoneyLover · Wallet · EUR')
  })
})

describe('MoneyLover as a source in the words and the download type', () => {
  it('MLOVER-02.7 words a text rule of source moneylover-csv " in MoneyLover"', () => {
    const rule: ImportRuleInput = {
      source: 'moneylover-csv',
      account_id: null,
      pattern: { type: 'text', text: 'lunch', prefix: false, kind: null, sign: -1 },
      outcome: { category_id: asShortId('catFood00001') },
    }
    expect(matchWords(rule, names)).toBe('"lunch" (expense) in MoneyLover')
  })

  it('MLOVER-01.1 gives a MoneyLover file the CSV type whatever its name', () => {
    expect(fileTypeOf('moneylover-csv', 'export')).toBe('text/csv')
  })
})
