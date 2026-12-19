import type { Database, SqlExecutor } from '../Database'
import type { ImportRule, ImportRuleIdentity, ImportRuleOutcome, ImportRulePattern } from '../types'
import {
  instantFromColumn,
  instantFromNullableColumn,
  instantToColumn,
  jsonObjectFromColumn,
  jsonObjectToCanonicalNullableColumn,
  shortIdFromNullableColumn,
  uuidFromColumn,
} from '../columnMappers'
import { nameBasedId, type UUID } from '../uuid'

// The rules the user states once (`import_rules`, migration 010; design §6.2):
// which account a part of a file is, what a text or an identifier means, the
// cash account per currency, the fee and tax categories. Synced. One rule per
// question: its id is name-based, so stating it again replaces its outcome.

type ImportRuleRow = {
  id: string
  source: string | null
  account_id: string | null
  pattern: string
  outcome: string
  created_at_utc: string
  updated_at_utc: string
  deleted_at_utc: string | null
}

/**
 * A rule as stated: what it applies to, what it matches and what it gives; `replaces`, the saved
 * rules it takes the place of (the account question answered a part differently from the rule
 * that answered it, MTKR-324), which `saveIn` removes as it saves this one.
 */
export type ImportRuleInput = Pick<ImportRule, 'source' | 'account_id' | 'pattern' | 'outcome'> & {
  replaces?: readonly UUID[]
}

/** `value` as JSON with every object's keys sorted: the same value is always the same text. */
function canonicalJson(value: ImportRulePattern | ImportRuleOutcome | ImportRuleIdentity): string {
  return jsonObjectToCanonicalNullableColumn(value as unknown as Record<string, unknown>)!
}

/**
 * The rule's id: one per question. A part of a file keeps one rule per
 * answer (several accounts may claim one part: a personal and a joint
 * account can both have a `Current`, design §6.2) and per statement it was
 * answered for (`identity`, MTKR-324: two people's statements have the same
 * parts; `via`, a CSV alone's Current account, MTKR-330; a rule with neither
 * keeps the id it had before); any other rule is one per source, account and
 * pattern, so stating it again replaces its outcome.
 */
export function ruleId(rule: ImportRuleInput): UUID {
  const source = rule.source ?? ''
  if (rule.pattern.type === 'part') {
    const { identity, via } = rule.pattern
    return nameBasedId(
      'import_rule',
      source,
      'part',
      rule.pattern.part,
      rule.outcome.account_id ?? 'ignore',
      ...(identity === undefined ? [] : [canonicalJson(identity)]),
      ...(via === undefined ? [] : ['via', via]),
    )
  }
  return nameBasedId('import_rule', source, rule.account_id ?? '', canonicalJson(rule.pattern))
}

function rowToRule(row: ImportRuleRow): ImportRule {
  return {
    id: uuidFromColumn(row.id),
    source: row.source,
    account_id: shortIdFromNullableColumn(row.account_id),
    pattern: jsonObjectFromColumn<unknown>(row.pattern) as unknown as ImportRulePattern,
    outcome: jsonObjectFromColumn<unknown>(row.outcome) as ImportRuleOutcome,
    created_at_utc: instantFromColumn(row.created_at_utc),
    updated_at_utc: instantFromColumn(row.updated_at_utc),
    deleted_at_utc: instantFromNullableColumn(row.deleted_at_utc),
  }
}

export class ImportRulesRepository {
  constructor(private readonly db: Database) {}

  /** The live rules, oldest first. */
  async list(): Promise<ImportRule[]> {
    const rows = await this.db.exec<ImportRuleRow>(
      `SELECT * FROM import_rules WHERE deleted_at_utc IS NULL ORDER BY created_at_utc, id`,
    )
    return rows.map(rowToRule)
  }

  /**
   * Saves the rules (an upsert by `ruleId`, in one statement): a new rule is
   * inserted, stamped `stamp`; an existing one, live or removed, gets every
   * field written, `updated_at_utc = stamp` and is live again. The pattern
   * and the outcome are written as canonical JSON, so every device writes
   * the same text. The live rules they `replaces` are removed in the same
   * transaction, stamped `stamp` as `remove` stamps a rule, unless saved here.
   */
  async saveIn(tx: SqlExecutor, rules: readonly ImportRuleInput[], stamp: string): Promise<void> {
    if (rules.length === 0) return
    const saved = new Set<string>(rules.map(ruleId))
    const replaced = [
      ...new Set(rules.flatMap((r) => r.replaces ?? []).filter((id) => !saved.has(id))),
    ]
    if (replaced.length > 0)
      await tx.run(
        `UPDATE import_rules SET deleted_at_utc = ?1, updated_at_utc = ?1
         WHERE deleted_at_utc IS NULL AND id IN (SELECT value FROM json_each(?2))`,
        [stamp, JSON.stringify(replaced)],
      )
    const written = rules.map((rule) => ({
      id: ruleId(rule),
      source: rule.source,
      account_id: rule.account_id,
      pattern: canonicalJson(rule.pattern),
      outcome: canonicalJson(rule.outcome),
    }))
    await tx.run(
      `INSERT INTO import_rules (id, source, account_id, pattern, outcome,
         created_at_utc, updated_at_utc)
       SELECT json_extract(r.value, '$.id'), json_extract(r.value, '$.source'),
              json_extract(r.value, '$.account_id'), json_extract(r.value, '$.pattern'),
              json_extract(r.value, '$.outcome'), ?1, ?1
       FROM json_each(?2) AS r WHERE true
       ON CONFLICT (id) DO UPDATE SET
         source = excluded.source, account_id = excluded.account_id,
         pattern = excluded.pattern, outcome = excluded.outcome,
         updated_at_utc = excluded.updated_at_utc, deleted_at_utc = NULL`,
      [stamp, JSON.stringify(written)],
    )
  }

  /** Of `ids`, those of rules deleted (forgotten in the rules list, or replaced). */
  async deletedAmong(ids: readonly UUID[]): Promise<Set<UUID>> {
    if (ids.length === 0) return new Set()
    const rows = await this.db.exec<{ id: string }>(
      `SELECT id FROM import_rules
       WHERE deleted_at_utc IS NOT NULL AND id IN (SELECT value FROM json_each(?))`,
      [JSON.stringify(ids)],
    )
    return new Set(rows.map((r) => uuidFromColumn(r.id)))
  }

  /** The ids among `ids` of live rules, read in `tx` (MTKR-337: what an Import saved is new). */
  async liveAmongIn(tx: SqlExecutor, ids: readonly UUID[]): Promise<Set<UUID>> {
    if (ids.length === 0) return new Set()
    const rows = await tx.exec<{ id: string }>(
      `SELECT id FROM import_rules
       WHERE deleted_at_utc IS NULL AND id IN (SELECT value FROM json_each(?))`,
      [JSON.stringify(ids)],
    )
    return new Set(rows.map((r) => uuidFromColumn(r.id)))
  }

  /**
   * Removes (a soft delete, stamped `stamp`, so the tombstone syncs) those of the rules `ids` that
   * are live and still carry the stamp `wrote` they were saved with: a rule edited, saved again or
   * deleted since is not this Import's any more and stays as it is (MTKR-337). Returns the ids removed.
   */
  async removeWrittenIn(
    tx: SqlExecutor,
    ids: readonly UUID[],
    wrote: string,
    stamp: string,
  ): Promise<UUID[]> {
    if (ids.length === 0) return []
    const rows = await tx.exec<{ id: string }>(
      `SELECT id FROM import_rules
       WHERE deleted_at_utc IS NULL AND updated_at_utc = ?1
         AND id IN (SELECT value FROM json_each(?2))`,
      [wrote, JSON.stringify(ids)],
    )
    if (rows.length === 0) return []
    await tx.run(
      `UPDATE import_rules SET deleted_at_utc = ?1, updated_at_utc = ?1
       WHERE id IN (SELECT value FROM json_each(?2))`,
      [stamp, JSON.stringify(rows.map((r) => r.id))],
    )
    return rows.map((r) => uuidFromColumn(r.id))
  }

  /** Of `ids`, the deleted rules' delete stamps (a rule still live, or unknown, is left out). */
  async deletedStampsAmong(ids: readonly UUID[]): Promise<Map<UUID, string>> {
    if (ids.length === 0) return new Map()
    const rows = await this.db.exec<{ id: string; deleted_at_utc: string }>(
      `SELECT id, deleted_at_utc FROM import_rules
       WHERE deleted_at_utc IS NOT NULL AND id IN (SELECT value FROM json_each(?))`,
      [JSON.stringify(ids)],
    )
    return new Map(rows.map((r) => [uuidFromColumn(r.id), r.deleted_at_utc]))
  }

  /** Forgets the rule (a soft delete); saving it again brings it back. */
  async remove(id: UUID): Promise<void> {
    const now = instantToColumn(new Date())
    await this.db.run(
      `UPDATE import_rules SET deleted_at_utc = ?1, updated_at_utc = ?1
       WHERE id = ?2 AND deleted_at_utc IS NULL`,
      [now, id],
    )
  }
}
