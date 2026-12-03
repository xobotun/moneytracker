import { describe, expect, it } from 'vitest'
import { moneyAmount } from '@/db/MoneyAmount'
import type { ShortId } from '@/db/shortId'
import type { Tag } from '@/db/types'
import type { UUID } from '@/db/uuid'
import type { GuessSource, PromptKey, ReviewLine } from '@/import/types'
import { tag } from '@/tags/__tests__/fixtures'
import {
  amountSplitter,
  blockingPrompt,
  confirmText,
  groupState,
  guessWords,
  offered,
  rangeRefs,
} from '../selection'

/** A review line with only what selection reads; the rest left empty. */
function line(over: Partial<ReviewLine> = {}): ReviewLine {
  return {
    ref: 'f:0',
    refs: ['f:0'],
    merged: [],
    group: 'new',
    reason: null,
    missing: [],
    highlight: false,
    why: '',
    default_text: null,
    choices: [],
    preselected: null,
    candidates: [],
    locked: false,
    ticked: false,
    bridged: false,
    account_id: null,
    key: null,
    proposal: { action: 'ignore' },
    preview: null,
    guess: null,
    recorded: null,
    transaction_deleted: false,
    ...over,
  }
}

describe('rangeRefs', () => {
  const shown = ['a', 'b', 'c', 'd', 'e']
  it('takes the rows shown from one box to the other, either way', () => {
    expect(rangeRefs(shown, 'b', 'd')).toEqual(['b', 'c', 'd'])
    expect(rangeRefs(shown, 'd', 'b')).toEqual(['b', 'c', 'd'])
    expect(rangeRefs(shown, 'c', 'c')).toEqual(['c'])
  })
  it('takes the box clicked alone when the first is not shown', () => {
    expect(rangeRefs(shown, 'x', 'c')).toEqual(['c'])
    expect(rangeRefs(shown, 'c', 'x')).toEqual([])
  })
})

describe('groupState', () => {
  it('leaves locked lines and lines not offered out, and counts incomplete ones in', () => {
    const incomplete = line({ group: 'waits', missing: ['category'], ticked: true })
    const locked = line({ group: 'waits', locked: true, proposal: null })
    const dropped = line({ group: 'dropped', proposal: null })
    expect(groupState([incomplete, locked, dropped])).toBe('all')
    expect(groupState([incomplete, line({ group: 'waits' })])).toBe('some')
    expect(groupState([line({ group: 'waits' }), locked])).toBe('none')
    expect(groupState([locked, dropped])).toBe('none')
  })
  it('offers a line with something to do, or that lacks something; never a locked or dropped one', () => {
    expect(offered(line())).toBe(true)
    expect(offered(line({ proposal: null, missing: ['rate'] }))).toBe(true)
    expect(offered(line({ group: 'seen', proposal: null }))).toBe(false)
    expect(offered(line({ locked: true }))).toBe(false)
    expect(offered(line({ group: 'dropped' }))).toBe(false)
  })
})

describe('guessWords', () => {
  const rewe = tag('rewe', { kind: 'merchant', name: 'Rewe' })
  const byId = new Map<ShortId, Tag>([[rewe.id, rewe]])
  const examples = (count: number, agreeing: number, streak = false): GuessSource => ({
    kind: 'examples',
    count,
    agreeing,
    streak,
    line_ids: [],
  })
  it('names where each guess came from', () => {
    expect(guessWords(examples(1, 1), byId, { text: 'Lidl' })).toBe('from 1 earlier Lidl line')
    expect(guessWords(examples(4, 4), byId, { text: 'Lidl' })).toBe('from 4 earlier Lidl lines')
    expect(guessWords(examples(10, 7), byId, { text: 'REWE.de' })).toBe(
      '7 of the last 10 REWE.de lines',
    )
    expect(guessWords(examples(5, 3, true), byId, { text: 'Cafe' })).toBe(
      'the last 3 Cafe lines in a row',
    )
    expect(guessWords({ kind: 'merchant_name', merchant_id: rewe.id }, byId)).toBe(
      'merchant name Rewe',
    )
    expect(guessWords({ kind: 'merchant_default', merchant_id: rewe.id }, byId)).toBe(
      'default category of Rewe',
    )
    expect(
      guessWords({ kind: 'rule', rule_id: 'r1' as UUID }, byId, { rule: () => '"ATM" → Cash EUR' }),
    ).toBe('rule: "ATM" → Cash EUR')
    expect(guessWords({ kind: 'transfer_category' }, byId)).toBe(
      'your answer for moves between your own accounts',
    )
  })
})

describe('amountSplitter', () => {
  it('finds the amounts the review writes into its sentences, and leaves times alone', () => {
    const split = amountSplitter(['EUR', 'AMD'])
    expect(split('Your row −31.20 € at 10:05, 10 h 28 min apart; paid 8000 ֏.')).toEqual([
      { text: 'Your row ' },
      { amount: moneyAmount(-3120, 2, 'EUR') },
      { text: ' at 10:05, 10 h 28 min apart; paid ' },
      { amount: moneyAmount(8000, 0, 'AMD') },
      { text: '.' },
    ])
    expect(split('No category yet.')).toEqual([{ text: 'No category yet.' }])
  })
})

describe('confirmText', () => {
  it('words what the lines left behind lack, never more than they do', () => {
    const counts = { total: 4, waitingTicked: 0, waitingLeft: 4, incompleteLeft: 2 }
    const left = [
      line({ group: 'waits', missing: ['category'] }),
      line({ group: 'waits', missing: ['account'] }),
      line({ group: 'waits', locked: true }),
      line({ group: 'waits' }),
    ]
    expect(confirmText(counts, left)).toBe(
      'Import 4 lines as they are? 4 lines that wait, 2 of them missing a category or an account, stay here unless ticked.',
    )
    expect(
      confirmText({ total: 1, waitingTicked: 0, waitingLeft: 1, incompleteLeft: 1 }, [
        line({ group: 'waits', missing: ['category'] }),
      ]),
    ).toBe(
      'Import 1 line as it is? 1 line that waits, missing a category, stays here unless ticked.',
    )
    expect(confirmText({ total: 3, waitingTicked: 0, waitingLeft: 0, incompleteLeft: 0 }, [])).toBe(
      'Import 3 lines as they are?',
    )
  })
})

describe('blockingPrompt', () => {
  const fee: PromptKey = { kind: 'fee' }
  it('names the open question a line to be imported needs, none for lines that need none', () => {
    const needs = line({ group: 'waits', missing: ['fee_category'], ticked: true })
    expect(blockingPrompt([needs], [fee], () => null)).toEqual(fee)
    expect(blockingPrompt([line()], [fee], () => null)).toBeNull()
    expect(blockingPrompt([needs], [], () => null)).toBeNull()
  })
  it('matches a cash question by the currency of the line that needs it', () => {
    const atm = line({ group: 'waits', missing: ['cash_account'] })
    const usd: PromptKey = { kind: 'cash', currency: 'USD' }
    const eur: PromptKey = { kind: 'cash', currency: 'EUR' }
    expect(blockingPrompt([atm], [usd, eur], () => 'EUR')).toEqual(eur)
  })
})
