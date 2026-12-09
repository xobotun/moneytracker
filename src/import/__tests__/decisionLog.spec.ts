import { describe, expect, it } from 'vitest'
import { asUuid } from '@/db/uuid'
import { decisionFor } from '../decisionLog'
import type { Guess, ReviewLine } from '../types'
import { expense, GROCERIES, REVOLUT, REWE } from './reviewFixtures'

// Every value is made up.

const AT = '2026-11-20T10:00:00.000Z'
const RULE = asUuid('0194d000-0000-7000-8000-000000000001')
const EXAMPLE = asUuid('0194e000-0000-7000-8000-000000000001')

function reviewLine(over: Partial<ReviewLine>): ReviewLine {
  return {
    ref: 'file:0',
    refs: ['file:0'],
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
    ticked: true,
    bridged: false,
    account_id: REVOLUT,
    key: null,
    proposal: null,
    preview: null,
    guess: null,
    recorded: null,
    transaction_deleted: false,
    ...over,
  }
}

describe('decisionFor', () => {
  it('decisionFor records the candidates, the guesses and who chose', () => {
    const near = expense(-1240, '2026-11-07 19:40:00')
    const far = expense(-1240, '2026-11-07 21:10:00')
    const guess: Guess = {
      merchant: { value: REWE, source: { kind: 'merchant_name', merchant_id: REWE } },
      category: {
        value: GROCERIES,
        source: { kind: 'examples', count: 4, agreeing: 3, streak: true, line_ids: [EXAMPLE] },
      },
      other_account: { value: null, source: { kind: 'statement' } },
      new_merchant: null,
      zone: { value: 'Europe/Berlin', source: { kind: 'statement' } },
    }
    const line = reviewLine({
      group: 'waits',
      reason: 'same_day_far',
      candidates: [
        {
          transaction: near,
          score: 0.25,
          gap_seconds: 37650,
          day_offset: 0,
          exact_amount: true,
          reasons: ['same day, 10 h 28 min apart'],
        },
        {
          transaction: far,
          score: 0,
          gap_seconds: 43050,
          day_offset: 0,
          exact_amount: true,
          reasons: ['same day, 11 h 58 min apart', 'typed'],
        },
      ],
      guess,
      proposal: {
        action: 'create',
        id: asUuid('0194f000-0000-7000-8000-000000000001'),
        input: null as never,
      },
    })
    const record = decisionFor(line, { outcome: 'add', transaction_id: near.id, by: 'pavel' }, AT)
    expect(record).toEqual({
      at: AT,
      proposed: {
        outcome: 'wait',
        reason: 'same_day_far',
        candidates: [
          { transaction_id: near.id, score: 0.25, reasons: ['same day, 10 h 28 min apart'] },
          { transaction_id: far.id, score: 0, reasons: ['same day, 11 h 58 min apart', 'typed'] },
        ],
        guesses: [
          { field: 'merchant', value: REWE, source: { kind: 'merchant_name', merchant_id: REWE } },
          {
            field: 'category',
            value: GROCERIES,
            source: { kind: 'examples', count: 4, agreeing: 3, streak: true, line_ids: [EXAMPLE] },
          },
          { field: 'zone', value: 'Europe/Berlin', source: { kind: 'statement' } },
        ],
      },
      chosen: { outcome: 'add', transaction_id: near.id, by: 'pavel' },
    })
    // The log is plain JSON: what it keeps survives the table's round trip as it is.
    expect(JSON.parse(JSON.stringify(record))).toEqual(record)

    // A line that went in by its default: the app proposed it and chose it.
    const plain = decisionFor(
      reviewLine({ proposal: { action: 'ignore' }, guess: { ...guess, category: null } }),
      { outcome: 'ignore', transaction_id: null, by: 'app' },
      AT,
    )
    expect(plain.proposed).toMatchObject({ outcome: 'ignore', reason: null, candidates: [] })
    expect(plain.proposed.guesses.map((g) => g.field)).toEqual(['merchant', 'zone'])
    expect(plain.chosen.by).toBe('app')
    expect(
      decisionFor(reviewLine({}), { outcome: 'create', transaction_id: null, by: 'app' }, AT)
        .proposed,
    ).toEqual({
      outcome: 'wait',
      reason: null,
      candidates: [],
      guesses: [],
    })
    // A guess pointing at a rule keeps the rule's id.
    const ruled = decisionFor(
      reviewLine({
        guess: {
          ...guess,
          category: { value: GROCERIES, source: { kind: 'rule', rule_id: RULE } },
        },
      }),
      { outcome: 'create', transaction_id: null, by: 'app' },
      AT,
    )
    expect(ruled.proposed.guesses).toContainEqual({
      field: 'category',
      value: GROCERIES,
      source: { kind: 'rule', rule_id: RULE },
    })
  })
})
