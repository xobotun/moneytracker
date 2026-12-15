import { describe, expect, it } from 'vitest'
import type { ShortId } from '@/db/shortId'
import type { Tag } from '@/db/types'
import type { UUID } from '@/db/uuid'
import type { GuessSource, PromptKey, ReviewLine } from '@/import/types'
import { promptQuestion, waitingForWords } from '@/import/review'
import { tag } from '@/tags/__tests__/fixtures'
import { ruleWords } from '../ruleWords'
import {
  blockingPrompt,
  confirmText,
  groupState,
  guessWords,
  offered,
  promptWords,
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
  })

  it('MATCH-14.15 a guess that follows a choice names the line it was made on, by its day', () => {
    const source: GuessSource = {
      kind: 'staged_choice',
      line_id: 'l1' as UUID,
      day: '2026-03-02',
    }
    expect(guessWords(source, byId, { text: 'Kiosk', day: (d) => `day ${d}` })).toBe(
      'from your choice on the Kiosk line of day 2026-03-02',
    )
    expect(guessWords(source, byId)).toBe('from your choice on the line of 2026-03-02')
  })
})

describe('confirmText', () => {
  it('STAGE-08.3 words what the lines left behind lack, never more than they do', () => {
    const counts = { total: 4, waitingTicked: 0, waitingLeft: 4, incompleteLeft: 2 }
    const left = [
      line({ group: 'waits', missing: ['category'] }),
      line({ group: 'waits', missing: ['account'] }),
      line({ group: 'waits', locked: true }),
      line({ group: 'waits' }),
    ]
    expect(confirmText(counts, left)).toBe(
      'Import 4 lines as they are? 4 lines that wait stay here unless ticked; 2 of them lack a category or an account and stay until it is given.',
    )
    expect(
      confirmText({ total: 1, waitingTicked: 0, waitingLeft: 1, incompleteLeft: 1 }, [
        line({ group: 'waits', missing: ['category'] }),
      ]),
    ).toBe(
      'Import 1 line as it is? 1 line that waits stays here unless ticked; it lacks a category and stays until it is given.',
    )
    expect(confirmText({ total: 3, waitingTicked: 0, waitingLeft: 0, incompleteLeft: 0 }, [])).toBe(
      'Import 3 lines as they are?',
    )
    expect(
      confirmText({ total: 133, waitingTicked: 1, waitingLeft: 6, incompleteLeft: 1 }, [
        line({ group: 'waits', missing: ['category'] }),
        line({ group: 'waits' }),
      ]),
    ).toBe(
      'Import 133 lines as they are? 6 lines that wait stay here unless ticked; 1 of them lacks a category and stays until it is given.',
    )
    expect(
      confirmText({ total: 2, waitingTicked: 0, waitingLeft: 2, incompleteLeft: 0 }, [
        line({ group: 'waits' }),
        line({ group: 'waits' }),
      ]),
    ).toBe('Import 2 lines as they are? 2 lines that wait stay here unless ticked.')
  })
})

describe('the fee on interest', () => {
  it('STAGE-07.9 STAGE-07.10 is named as the bank labels it, a fee, the tax withheld, in the question, the waiting words, what a line lacks, the bar and the rules list', () => {
    const tax: PromptKey = { kind: 'tax' }
    expect(promptQuestion(tax)).toBe(
      'Which category does the fee on interest (tax withheld) go to?',
    )
    expect(waitingForWords([tax])).toBe(
      'Waits for the question above the review: “Which category does the fee on interest (tax withheld) go to?” One answer there frees every line that waits for it.',
    )
    expect(
      confirmText({ total: 1, waitingTicked: 0, waitingLeft: 1, incompleteLeft: 1 }, [
        line({ group: 'waits', missing: ['tax_category'] }),
      ]),
    ).toBe(
      'Import 1 line as it is? 1 line that waits stays here unless ticked; it lacks the category for the fee on interest (tax withheld) and stays until it is given.',
    )
    expect(promptWords(tax)).toBe(
      'Answer the question about the fee on interest (tax withheld) first',
    )
    const names = { account: () => 'Revolut EUR', tag: () => 'Taxes' }
    expect(
      ruleWords(
        {
          source: null,
          account_id: null,
          pattern: { type: 'tax' },
          outcome: { category_id: 'catTaxes0001' as ShortId },
        },
        names,
      ),
    ).toBe('Fee on interest (tax withheld) → Taxes')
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

describe('the questions an Import waits for (MTKR-291)', () => {
  it('STAGE-07.10 are the fee, the fee on interest and the cash account questions; a move between own accounts waits for none', () => {
    const prompts: PromptKey[] = [
      { kind: 'fee' },
      { kind: 'tax' },
      { kind: 'cash', currency: 'EUR' },
    ]
    expect(prompts.map(promptWords)).toEqual([
      'Answer the fee question first',
      'Answer the question about the fee on interest (tax withheld) first',
      'Answer the cash account question for EUR first',
    ])
    const move = line({ group: 'pair', missing: [] })
    expect(blockingPrompt([move], prompts, () => 'EUR')).toBeNull()
  })
})
