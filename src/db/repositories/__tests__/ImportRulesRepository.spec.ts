import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { newMigratedDb, seedAccount } from '@/sync/__tests__/helpers'
import type { Database } from '../../Database'
import { asShortId } from '../../shortId'
import { nameBasedId } from '../../uuid'
import { ImportRulesRepository, ruleId, type ImportRuleInput } from '../ImportRulesRepository'

const AT = '2026-01-01T00:00:00.000Z'
const STAMP = '2026-11-29T10:00:00.000Z'
const LATER = '2026-11-30T10:00:00.000Z'

const PERSONAL = asShortId('personal0001')
const JOINT = asShortId('joint0000001')
const OTHER_BANK = asShortId('otherbank001')
const FOOD = asShortId('food00000001')
const GROCERIES = asShortId('groceries001')

const part = (account: typeof PERSONAL | null): ImportRuleInput => ({
  source: 'revolut-csv',
  account_id: null,
  pattern: { type: 'part', part: 'revolut-csv|Current|EUR|' },
  outcome: account === null ? { ignore: true } : { account_id: account },
})
const text = (category: typeof FOOD): ImportRuleInput => ({
  source: null,
  account_id: PERSONAL,
  pattern: { type: 'text', text: 'lidl', prefix: false, kind: 'card_payment', sign: -1 },
  outcome: { category_id: category },
})
const identifier = (value: string, account: typeof PERSONAL): ImportRuleInput => ({
  source: null,
  account_id: null,
  pattern: { type: 'identifier', identifier: value },
  outcome: { account_id: account },
})

describe('ImportRulesRepository', () => {
  let db: Database
  let repo: ImportRulesRepository

  beforeEach(async () => {
    db = await newMigratedDb()
    repo = new ImportRulesRepository(db)
    for (const id of [PERSONAL, JOINT, OTHER_BANK]) {
      await seedAccount(db, { id, name: id, created: AT, updated: AT })
    }
  })
  afterEach(async () => {
    await db.close()
  })

  const save = (rules: ImportRuleInput[], stamp = STAMP) =>
    db.transaction((tx) => repo.saveIn(tx, rules, stamp))

  it('names a part rule by its part and its answer, and any other by its question', () => {
    expect(ruleId(part(PERSONAL))).toBe(
      nameBasedId('import_rule', 'revolut-csv', 'part', 'revolut-csv|Current|EUR|', PERSONAL),
    )
    expect(ruleId(part(null))).toBe(
      nameBasedId('import_rule', 'revolut-csv', 'part', 'revolut-csv|Current|EUR|', 'ignore'),
    )
    expect(ruleId(text(FOOD))).toBe(
      nameBasedId(
        'import_rule',
        '',
        PERSONAL,
        '{"kind":"card_payment","prefix":false,"sign":-1,"text":"lidl","type":"text"}',
      ),
    )
    // The pattern's key order does not change the question.
    const reordered: ImportRuleInput = {
      ...text(GROCERIES),
      pattern: { sign: -1, kind: 'card_payment', prefix: false, text: 'lidl', type: 'text' },
    }
    expect(ruleId(reordered)).toBe(ruleId(text(FOOD)))
  })

  it('STMT-03.23 a part rule per account keeps two accounts for one part', async () => {
    await save([part(PERSONAL), part(JOINT)])
    await save([part(PERSONAL)], LATER)

    const rules = await repo.list()
    expect(rules.map((r) => r.outcome.account_id).sort()).toEqual([JOINT, PERSONAL].sort())
    expect(rules.map((r) => r.id).sort()).toEqual(
      [ruleId(part(PERSONAL)), ruleId(part(JOINT))].sort(),
    )
  })

  it('STMT-03.22 a rule kept from a CSV alone keeps its Current account as its statement: in its id, which a rule with none keeps unchanged', async () => {
    const pocket = (via?: typeof PERSONAL): ImportRuleInput => ({
      source: null,
      account_id: null,
      pattern: {
        type: 'part',
        part: 'revolut|Deposit|EUR|Rainy day',
        ...(via === undefined ? {} : { via }),
      },
      outcome: { account_id: OTHER_BANK },
    })
    expect(ruleId(pocket())).toBe(
      nameBasedId('import_rule', '', 'part', 'revolut|Deposit|EUR|Rainy day', OTHER_BANK),
    )
    expect(ruleId(pocket(PERSONAL))).not.toBe(ruleId(pocket()))
    expect(ruleId(pocket(PERSONAL))).not.toBe(ruleId(pocket(JOINT)))
    await save([pocket(PERSONAL), pocket(JOINT)])
    expect((await repo.list()).map((r) => r.pattern)).toEqual(
      expect.arrayContaining([pocket(PERSONAL).pattern, pocket(JOINT).pattern]),
    )
  })

  it('STMT-03.22 tells which rules were deleted', async () => {
    await save([part(PERSONAL), part(JOINT)])
    await repo.remove(ruleId(part(JOINT)))
    expect(await repo.deletedAmong([ruleId(part(PERSONAL)), ruleId(part(JOINT))])).toEqual(
      new Set([ruleId(part(JOINT))]),
    )
    expect(await repo.deletedAmong([])).toEqual(new Set())
  })

  it('STMT-03.16 a part rule per statement: its identity is in its id and its pattern, a rule with none keeps its id', async () => {
    const family = (identity?: { iban: string | null; holders: string[] }): ImportRuleInput => ({
      source: null,
      account_id: null,
      pattern: {
        type: 'part',
        part: 'revolut|Current|EUR|',
        ...(identity === undefined ? {} : { identity }),
      },
      outcome: { account_id: PERSONAL },
    })
    const anna = { iban: 'hash-of-an-iban', holders: ['hash-of-a-name'] }
    const bea = { iban: 'hash-of-another-iban', holders: ['hash-of-another-name'] }
    expect(ruleId(family())).toBe(
      nameBasedId('import_rule', '', 'part', 'revolut|Current|EUR|', PERSONAL),
    )
    expect(ruleId(family(anna))).not.toBe(ruleId(family()))
    expect(ruleId(family(anna))).not.toBe(ruleId(family(bea)))
    // Two statements answered with one account are two rules, each keeping its identity.
    await save([family(anna), family(bea)])
    expect((await repo.list()).map((r) => r.pattern)).toEqual(
      expect.arrayContaining([family(anna).pattern, family(bea).pattern]),
    )
    expect(await repo.list()).toHaveLength(2)
  })

  it('STMT-03.6 a rule saved in place of another removes it in the same save, stamped like a removal', async () => {
    await save([part(PERSONAL)])
    const ignore: ImportRuleInput = { ...part(null), replaces: [ruleId(part(PERSONAL))] }
    await save([ignore], LATER)
    expect((await repo.list()).map((r) => r.outcome)).toEqual([{ ignore: true }])
    const [gone] = await db.exec<{ deleted_at_utc: string | null; updated_at_utc: string }>(
      'SELECT deleted_at_utc, updated_at_utc FROM import_rules WHERE id = ?',
      [ruleId(part(PERSONAL))],
    )
    expect(gone).toEqual({ deleted_at_utc: LATER, updated_at_utc: LATER })
    // A replaced rule saved again in the same batch stays.
    await save([part(PERSONAL), { ...part(JOINT), replaces: [ruleId(part(PERSONAL))] }], LATER)
    expect((await repo.list()).map((r) => r.outcome.account_id).sort()).toEqual(
      [undefined, JOINT, PERSONAL].sort(),
    )
  })

  it('stating a text rule again replaces its outcome', async () => {
    await save([text(FOOD)])
    await save([text(GROCERIES)], LATER)

    expect(await repo.list()).toEqual([
      {
        id: ruleId(text(FOOD)),
        source: null,
        account_id: PERSONAL,
        pattern: { type: 'text', text: 'lidl', prefix: false, kind: 'card_payment', sign: -1 },
        outcome: { category_id: GROCERIES },
        created_at_utc: new Date(STAMP),
        updated_at_utc: new Date(LATER),
        deleted_at_utc: null,
      },
    ])
  })

  it('an identifier rule is one row per identifier', async () => {
    await save([identifier('****1234', PERSONAL), identifier('****5678', JOINT)])
    await save([identifier('****1234', OTHER_BANK)], LATER)

    const rules = await repo.list()
    expect(
      rules
        .map((r) => [(r.pattern as { identifier: string }).identifier, r.outcome.account_id])
        .sort(),
    ).toEqual([
      ['****1234', OTHER_BANK],
      ['****5678', JOINT],
    ])
  })

  it('remove forgets it; saving it again brings it back', async () => {
    await save([text(FOOD), identifier('****1234', PERSONAL)])
    const id = ruleId(text(FOOD))
    await repo.remove(id)

    expect((await repo.list()).map((r) => r.id)).toEqual([ruleId(identifier('****1234', PERSONAL))])
    const [row] = await db.exec<{ deleted_at_utc: string | null }>(
      'SELECT deleted_at_utc FROM import_rules WHERE id = ?',
      [id],
    )
    expect(row!.deleted_at_utc).not.toBeNull()

    await save([text(GROCERIES)], LATER)
    const back = (await repo.list()).find((r) => r.id === id)
    expect(back).toMatchObject({
      outcome: { category_id: GROCERIES },
      created_at_utc: new Date(STAMP),
      updated_at_utc: new Date(LATER),
      deleted_at_utc: null,
    })
  })
})
