import { describe, expect, it } from 'vitest'
import { asShortId } from '@/db/shortId'
import { asUuid } from '@/db/uuid'
import { balanceGroups } from '../balanceModels'
import type { BalanceModel, PartAnswer } from '../types'
import { partsOf } from '../parts'
import { line, stagedFile } from './fixtures'

const FILE = asUuid('0194a000-0000-7000-8000-000000000001')
const A = asShortId('aaaaaaaaaaaa')
const B = asShortId('bbbbbbbbbbbb')
const C = asShortId('cccccccccccc')
const answered = (account: typeof A): PartAnswer => ({ account_id: account })

function run(
  models: Record<string, BalanceModel>,
  byKey: Record<string, typeof A>,
  lines = Object.keys(byKey).map((k) => {
    const [source, product, currency, pocket] = k.split('|')
    return line({ source: source as 'revolut-csv', product, currency, pocket: pocket || null })
  }),
) {
  const file = stagedFile({
    id: FILE,
    answers: Object.fromEntries(Object.entries(byKey).map(([k, a]) => [k, answered(a)])),
  })
  return balanceGroups([file], { [FILE]: models }, (_f, key) => byKey[key] ?? null, {
    [FILE]: partsOf(FILE, lines),
  })
}

describe('balanceGroups', () => {
  it('sums the pockets of a product declared shared', () => {
    const groups = run(
      { Current: 'per_line', Deposit: 'shared_by_pockets' },
      {
        'revolut-csv|Deposit|EUR|Holiday': A,
        'revolut-csv|Deposit|EUR|Car': B,
        'revolut-csv|Deposit|EUR|': A,
      },
    )
    expect(groups).toEqual([
      { model: 'shared_by_pockets', file_id: FILE, product: 'Deposit', account_ids: [A, B] },
    ])
  })

  it('a per-line product checks one account', () => {
    const groups = run(
      { Current: 'per_line' },
      { 'revolut-csv|Current|EUR|': C, 'revolut-csv|Current|USD|': C },
    )
    expect(groups).toEqual([
      { model: 'per_line', file_id: FILE, product: 'Current', account_ids: [C] },
    ])
  })

  it('a per-pocket statement is one group per pocket', () => {
    const groups = run(
      { Savings: 'per_pocket' },
      { 'x|Savings|EUR|Holiday': A, 'x|Savings|EUR|Car': B },
    )
    expect(groups.map((g) => g.account_ids)).toEqual([[A], [B]])
  })

  it('a format declaring none is not checked', () => {
    expect(run({ Current: 'none' }, { 'revolut-csv|Current|EUR|': A })).toEqual([])
  })

  it('a part with no account joins no group', () => {
    const file = stagedFile({ id: FILE, answers: { 'revolut-csv|Current|EUR|': { ignore: true } } })
    expect(
      balanceGroups([file], { [FILE]: { Current: 'per_line' } }, () => null, {
        [FILE]: partsOf(FILE, [line()]),
      }),
    ).toEqual([])
  })

  it('a shared product in two currencies is one group per currency', () => {
    const groups = run(
      { Deposit: 'shared_by_pockets' },
      {
        'revolut-csv|Deposit|EUR|Holiday': A,
        'revolut-csv|Deposit|EUR|Car': B,
        'revolut-csv|Deposit|USD|Trip': C,
      },
    )
    expect(groups.map((g) => g.account_ids)).toEqual([[A, B], [C]])
  })
})
