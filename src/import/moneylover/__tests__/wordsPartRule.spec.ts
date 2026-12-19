import { describe, expect, it } from 'vitest'
import { asShortId } from '@/db/shortId'
import type { ImportRuleInput } from '@/db/types'
import { matchWords } from '@/components/import/ruleWords'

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
