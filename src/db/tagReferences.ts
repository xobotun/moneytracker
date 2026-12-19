import { redirectRuleTags } from '@/aggregation/ruleReferences'
import type { RuleNode } from '@/aggregation/types'
import type { SqlExecutor } from './Database'
import type { ShortId } from './shortId'
import type { CategoryPart } from './types'
import { sumMoney } from './MoneyAmount'
import {
  categoryPartsFromColumn,
  categoryPartsToColumn,
  instantToColumn,
  jsonArrayFromColumn,
  jsonArrayToColumn,
} from './columnMappers'

// Every place a tag id is stored, apart from the tags table's own merged_into_id
// (a merge chain is history: sync follows it to its end). Keep these lists in
// step with the schema when a column referencing tags is added: the id
// columns, the JSON lists of ids, the category parts, the `history` JSON
// of budgets and named periods (`HISTORY_TABLES`), and an import rule's
// `outcome` (`redirectOutcome`).

/** Columns holding a single tag id, as [table, column]. */
const SINGLE_REFERENCES = [
  ['transactions', 'merchant_id'],
  ['transactions', 'location_id'],
  ['transactions', 'journey_id'],
  ['location_details', 'merchant_id'],
  ['merchant_details', 'default_category_id'],
  // A correction's category, a label only (MTKR-291, ACCT-07.14).
  ['balance_corrections', 'category_id'],
] as const

/** Tables with a `tags` column: a JSON array of plain-tag ids. */
const TAG_LIST_TABLES = ['transactions', 'accounts'] as const

type Fields = Record<string, unknown>

function isFields(value: unknown): value is Fields {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** A budget history entry's `set` with the tags of its rule redirected; the same object when none is. */
function redirectBudgetSet(set: Fields, redirects: TagRedirects): Fields {
  if (!isFields(set.rule)) return set
  const rule = redirectRuleTags(set.rule as RuleNode, redirects)
  return rule === set.rule ? set : { ...set, rule }
}

/**
 * A named period's history entry's `set` with the tags of its salary rule and
 * its journey redirected; the same object when none is. A merged journey has
 * no dates of its own any more: a journey period left naming one would make
 * no period.
 */
function redirectPeriodSet(set: Fields, redirects: TagRedirects): Fields {
  let next = set
  if (isFields(set.salary) && isFields(set.salary.rule)) {
    const rule = redirectRuleTags(set.salary.rule as RuleNode, redirects)
    if (rule !== set.salary.rule) next = { ...next, salary: { ...set.salary, rule } }
  }
  if (typeof set.journey_id === 'string') {
    const to = redirects.get(set.journey_id as ShortId)
    if (to !== undefined) next = { ...next, journey_id: to }
  }
  return next
}

/** Tables with a `history` column (data design §2) naming tags, and how one entry's `set` names them. */
const HISTORY_TABLES = [
  ['budgets', redirectBudgetSet],
  ['budget_periods', redirectPeriodSet],
] as const

/** An import rule's outcome fields naming a tag (`ImportRuleOutcome`); its accounts are not tags. */
const OUTCOME_TAG_FIELDS = ['merchant_id', 'category_id'] as const

/**
 * An import rule's `outcome` with its merchant and category redirected; null
 * when neither is. The rest of the JSON keeps its keys and their order, so
 * every device that makes the same rewrite writes the same text. Throws when
 * it is not an object.
 */
function redirectOutcome(outcome: string, redirects: TagRedirects): string | null {
  const fields: unknown = JSON.parse(outcome)
  if (!isFields(fields)) throw new Error('An outcome is an object')
  let next = fields
  for (const field of OUTCOME_TAG_FIELDS) {
    const id = fields[field]
    const to = typeof id === 'string' ? redirects.get(id as ShortId) : undefined
    if (to !== undefined) next = { ...next, [field]: to }
  }
  return next === fields ? null : JSON.stringify(next)
}

/**
 * The `history` value with each entry's `set` redirected (`redirectSet`);
 * null when no entry changes. Throws when it is not a list of entries
 * ({ from, set }). The rest of the JSON keeps its keys and their order, so
 * every device that makes the same rewrite writes the same text.
 */
function redirectHistory(history: string, redirectSet: (set: Fields) => Fields): string | null {
  const entries: unknown = JSON.parse(history)
  if (!Array.isArray(entries)) throw new Error('A history is a list of entries')
  let changed = false
  const rewritten = entries.map((entry: unknown) => {
    if (!isFields(entry) || !isFields(entry.set)) {
      throw new Error('A history entry has a `set` object')
    }
    const set = redirectSet(entry.set)
    if (set === entry.set) return entry
    changed = true
    return { ...entry, set }
  })
  return changed ? JSON.stringify(rewritten) : null
}

// The JSON columns are valid JSON (a CHECK), but nothing guarantees their
// shape. These guards keep one malformed row from being misread or failing a
// whole statement.

/**
 * SQL: the JSON array in `column` has an element (`element`) passing `test`.
 * A value that is not an array has none — json_each would walk an object's
 * members as if they were the list.
 */
export function arrayHas(column: string, test: string): string {
  return `(json_type(${column}) = 'array'
           AND EXISTS (SELECT 1 FROM json_each(${column}) AS element WHERE ${test}))`
}

/**
 * SQL: the category id of the part `element`; NULL when the element is not an
 * object (json_extract on a bare string fails the whole statement).
 */
export const PART_CATEGORY_ID = `CASE element.type WHEN 'object' THEN json_extract(element.value, '$.category_id') END`

/** Where references move: each tag id to the id that replaces it. */
export type TagRedirects = ReadonlyMap<ShortId, ShortId>

/** The ids, each redirected, each kept once, in its first place. */
export function redirectIds(ids: readonly ShortId[], redirects: TagRedirects): ShortId[] {
  return [...new Set(ids.map((id) => redirects.get(id) ?? id))]
}

/**
 * The parts, each category redirected. Two parts of one category become one,
 * in the first one's place, each side summed exactly: the transaction's
 * amounts do not change, so the parts still add up to them.
 */
export function redirectParts(
  parts: readonly CategoryPart[],
  redirects: TagRedirects,
): CategoryPart[] {
  const result: CategoryPart[] = []
  for (const part of parts) {
    // A part with no category (a transfer's, MTKR-291) stays as it is: no redirect makes one.
    const category_id =
      part.category_id === null
        ? null
        : (redirects.get(part.category_id) ?? part.category_id)
    const i = result.findIndex((p) => p.category_id === category_id)
    if (i === -1) {
      result.push({ ...part, category_id })
      continue
    }
    const first = result[i]!
    result[i] = {
      category_id,
      amount__from: sumMoney([first.amount__from, part.amount__from], part.amount__from.currency),
      amount__to: sumMoney([first.amount__to, part.amount__to], part.amount__to.currency),
    }
  }
  return result
}

/**
 * Rewrites every reference to `fromId` into `toId`, in rows of any liveness:
 * the transactions' merchant, location, journey, plain tags and category
 * parts, the accounts' plain tags, a location's merchant, a merchant's
 * default category, a balance correction's category, the parent of
 * `fromId`'s children, and in every entry of
 * a history, a budget's rule, a named period's salary rule and a journey
 * period's journey, and an import rule's merchant and category. A list that
 * would hold `toId` twice keeps it once; two parts of one category are
 * summed. A history none of whose entries names `fromId`, and a rule whose
 * outcome does not, are not written. Writes plain SQL, without the
 * repositories' rules: rows may keep references to deleted tags.
 *
 * `bump`: set `updated_at_utc` to `now` (default: the current instant) on the
 * rewritten live rows — a merge is a user edit — and `moved_at_utc` on the
 * live children it moves. Deleted rows are rewritten without a stamp: it
 * would make an old delete look new to sync, and "delete wins" would then
 * drop another device's restore of the row. Without `bump`, timestamps stay,
 * as for sync repairs that every device computes alike.
 */
export async function redirectTagReferences(
  tx: SqlExecutor,
  fromId: ShortId,
  toId: ShortId,
  opts: { bump: boolean; now?: string },
): Promise<void> {
  await redirectTagReferencesByMap(tx, new Map([[fromId, toId]]), opts)
}

/**
 * `redirectTagReferences` for many tags at once: every reference to a key of
 * `redirects` moves to its value (the values are final — not redirected
 * again). Runs the same statements whatever the number of redirects: one per
 * single-id column, a read and a write per JSON column (the write only when a
 * row changes).
 *
 * A row whose JSON column is valid JSON but not a list of ids / parts /
 * history entries cannot be rewritten: it is skipped and left as it is (with
 * a warning), so one malformed row does not block every merge and sync.
 */
export async function redirectTagReferencesByMap(
  tx: SqlExecutor,
  redirects: TagRedirects,
  opts: { bump: boolean; now?: string },
): Promise<void> {
  const map = new Map([...redirects].filter(([from, to]) => from !== to))
  if (map.size === 0) return
  const now = opts.now ?? instantToColumn(new Date())
  /** SET items (and their parameters) that stamp `columns` with `now` on a live row of `table`. */
  const stamp = (table: string, columns: readonly string[] = ['updated_at_utc']) =>
    opts.bump
      ? {
          sql: columns
            .map(
              (c) =>
                `, ${c} = CASE WHEN ${table}.deleted_at_utc IS NULL THEN ? ELSE ${table}.${c} END`,
            )
            .join(''),
          params: columns.map(() => now),
        }
      : { sql: '', params: [] }
  // One JSON object { from: to } — `json_each` reads it as rows (key, value).
  const redirectsJson = JSON.stringify(Object.fromEntries(map))

  for (const [table, column] of SINGLE_REFERENCES) {
    const { sql, params } = stamp(table)
    await tx.run(
      `UPDATE ${table} SET ${column} = redirect.value${sql}
       FROM json_each(?) AS redirect
       WHERE ${table}.${column} = redirect.key`,
      [...params, redirectsJson],
    )
  }

  // The children move to the target, unplaced there: their old positions belong to the
  // source's level (TAGS-16.4). The target itself is left alone: sync can
  // make it a child of the source (one device moves Y under X, another merges
  // X into Y), and a tag cannot be its own parent. It keeps the merged source
  // as its parent, which the sync repair has to lift.
  const children = stamp('tags', ['updated_at_utc', 'moved_at_utc'])
  await tx.run(
    `UPDATE tags SET parent_id = redirect.value, sort_order = NULL${children.sql}
     FROM json_each(?) AS redirect
     WHERE tags.parent_id = redirect.key AND tags.id <> redirect.value`,
    [...children.params, redirectsJson],
  )

  // JSON columns: rewritten here, then written back in one statement per
  // column (each awaited call into the database is costly). `rewrite` gives
  // null for a row it leaves as it is.
  const writeBack = async <R extends { id: string }>(
    table: string,
    column: string,
    rows: R[],
    rewrite: (row: R) => string | null,
  ) => {
    const rewritten: { id: string; value: string }[] = []
    for (const row of rows) {
      try {
        const value = rewrite(row)
        if (value !== null) rewritten.push({ id: row.id, value })
      } catch (e) {
        console.warn(`Left ${table}.${column} of ${row.id} as it is: not a valid list.`, e)
      }
    }
    if (rewritten.length === 0) return
    const { sql, params } = stamp(table)
    await tx.run(
      `UPDATE ${table} SET ${column} = json_extract(rewritten.value, '$.value')${sql}
       FROM json_each(?) AS rewritten
       WHERE ${table}.id = json_extract(rewritten.value, '$.id')`,
      [...params, JSON.stringify(rewritten)],
    )
  }

  for (const table of TAG_LIST_TABLES) {
    const rows = await tx.exec<{ id: string; tags: string }>(
      `SELECT id, tags FROM ${table}
       WHERE ${arrayHas(`${table}.tags`, 'element.value IN (SELECT key FROM json_each(?))')}`,
      [redirectsJson],
    )
    await writeBack(table, 'tags', rows, (row) =>
      jsonArrayToColumn(redirectIds(jsonArrayFromColumn<ShortId>(row.tags), map)),
    )
  }

  const rows = await tx.exec<{
    id: string
    categories: string
    amount_currency__from: string
    amount_currency__to: string
  }>(
    `SELECT id, categories, amount_currency__from, amount_currency__to FROM transactions
     WHERE ${arrayHas('transactions.categories', `${PART_CATEGORY_ID} IN (SELECT key FROM json_each(?))`)}`,
    [redirectsJson],
  )
  await writeBack('transactions', 'categories', rows, (row) => {
    const parts = categoryPartsFromColumn(
      row.categories,
      row.amount_currency__from,
      row.amount_currency__to,
    )
    return categoryPartsToColumn(redirectParts(parts, map))
  })

  // Histories: every row is read (budgets and named periods are few) and only
  // the ones naming a redirected tag are written.
  for (const [table, redirectSet] of HISTORY_TABLES) {
    const histories = await tx.exec<{ id: string; history: string }>(
      `SELECT id, history FROM ${table}`,
    )
    await writeBack(table, 'history', histories, (row) =>
      redirectHistory(row.history, (set) => redirectSet(set, map)),
    )
  }

  // Import rules: only the ones whose outcome names a redirected tag are read.
  const rules = await tx.exec<{ id: string; outcome: string }>(
    `SELECT id, outcome FROM import_rules
     WHERE json_type(outcome) = 'object'
       AND (json_extract(outcome, '$.merchant_id') IN (SELECT key FROM json_each(?1))
            OR json_extract(outcome, '$.category_id') IN (SELECT key FROM json_each(?1)))`,
    [redirectsJson],
  )
  await writeBack('import_rules', 'outcome', rules, (row) => redirectOutcome(row.outcome, map))
}

/**
 * How many live transactions, live accounts and live balance corrections use
 * the tag, in any field (a transaction's merchant, location, journey, plain
 * tags and category parts; an account's plain tags; a correction's category).
 * Each row counts once, however many of its fields hold the tag. A malformed
 * tags or categories value (not a list) does not count.
 */
export async function countTagUsage(db: SqlExecutor, id: ShortId): Promise<number> {
  const rows = await db.exec<{ uses: number }>(
    `SELECT
       (SELECT COUNT(*) FROM transactions t
        WHERE t.deleted_at_utc IS NULL
          AND (t.merchant_id = ?1 OR t.location_id = ?1 OR t.journey_id = ?1
               OR ${arrayHas('t.tags', 'element.value = ?1')}
               OR ${arrayHas('t.categories', `${PART_CATEGORY_ID} = ?1`)}))
     + (SELECT COUNT(*) FROM accounts a
        WHERE a.deleted_at_utc IS NULL
          AND ${arrayHas('a.tags', 'element.value = ?1')})
     + (SELECT COUNT(*) FROM balance_corrections c
        WHERE c.deleted_at_utc IS NULL AND c.category_id = ?1)
       AS uses`,
    [id],
  )
  return rows[0]!.uses
}

/**
 * SQL: transaction `t` is an expense or an income — a side is the world. Only
 * those need a category (MTKR-291: a transfer may have none, and a
 * correction's category is a label).
 */
const NEEDS_A_CATEGORY = '(t.account_id__from IS NULL OR t.account_id__to IS NULL)'

/**
 * How many live expenses and incomes have a part in the category (each
 * counted once): the uses that keep it from being deleted, since an expense or
 * an income needs a category (TAGS-07.4). Transfers and corrections that use
 * it do not count. A malformed categories value (not a list) does not count.
 */
export async function countCategoryNeeds(db: SqlExecutor, id: ShortId): Promise<number> {
  const rows = await db.exec<{ uses: number }>(
    `SELECT COUNT(*) AS uses FROM transactions t
     WHERE t.deleted_at_utc IS NULL AND ${NEEDS_A_CATEGORY}
       AND ${arrayHas('t.categories', `${PART_CATEGORY_ID} = ?1`)}`,
    [id],
  )
  return rows[0]!.uses
}

/**
 * The deleted, unmerged categories that a live expense's or income's category
 * parts use, by id — what sync brings together when one device deletes a
 * category another device still records an expense or an income on (TAGS-07.4:
 * a category one uses cannot be deleted, so that use was never in view of the
 * delete). A merged one is left out: its references move to its target. A
 * category only transfers or corrections use is `deletedTagsInUse`'s
 * (SYNC-07.10). A malformed categories value (not a list of parts) does not
 * count.
 */
export async function deletedCategoriesInUse(db: SqlExecutor): Promise<ShortId[]> {
  const rows = await db.exec<{ id: ShortId }>(
    `SELECT c.id FROM tags c
     WHERE c.kind = 'category' AND c.deleted_at_utc IS NOT NULL AND c.merged_into_id IS NULL
       AND EXISTS (SELECT 1 FROM transactions t
                   WHERE t.deleted_at_utc IS NULL AND ${NEEDS_A_CATEGORY}
                     AND ${arrayHas('t.categories', `${PART_CATEGORY_ID} = c.id`)})
     ORDER BY c.id`,
  )
  return rows.map((row) => row.id)
}

/** A transaction's columns naming a merchant, a place and a journey, with the kind each names. */
const KIND_COLUMNS = [
  ['merchant_id', 'merchant'],
  ['location_id', 'location'],
  ['journey_id', 'journey'],
] as const

/** SQL: tag `g` is a deleted, unmerged category. */
const DELETED_CATEGORY =
  "g.kind = 'category' AND g.deleted_at_utc IS NOT NULL AND g.merged_into_id IS NULL"

/**
 * The deleted, unmerged merchants, places and journeys that live transactions
 * use (as their merchant, place or journey), and the deleted, unmerged
 * categories that live transfers' parts or live balance corrections use, each
 * with its users as `transactions:<id>` or `balance_corrections:<id>`. Unlike
 * a category an expense or an income uses (`deletedCategoriesInUse`), each of
 * these may be deleted while rows use it: they keep it, hidden (decisions
 * §2.5; TAGS-07.4 for a category, MTKR-291). Sync reads this on each side
 * before a merge and on the merged rows after it, to tell a use the deleting
 * side never saw from one it had in view (TAGS-07.7, SYNC-07.10).
 */
export async function deletedTagsInUse(db: SqlExecutor): Promise<Map<ShortId, Set<string>>> {
  // CROSS JOIN keeps the deleted tags as the outer loop: each finds its
  // transactions through the column's index (a category: by a scan of the
  // transfers' parts), and with none deleted nothing else is read.
  const rows = await db.exec<{ id: ShortId; used_by: string }>(
    [
      ...KIND_COLUMNS.map(
        ([column, kind]) =>
          `SELECT g.id AS id, 'transactions:' || t.id AS used_by
           FROM tags g CROSS JOIN transactions t ON t.${column} = g.id
           WHERE g.kind = '${kind}' AND g.deleted_at_utc IS NOT NULL AND g.merged_into_id IS NULL
             AND t.deleted_at_utc IS NULL`,
      ),
      `SELECT g.id, 'transactions:' || t.id
       FROM tags g CROSS JOIN transactions t
       WHERE ${DELETED_CATEGORY} AND t.deleted_at_utc IS NULL AND NOT ${NEEDS_A_CATEGORY}
         AND ${arrayHas('t.categories', `${PART_CATEGORY_ID} = g.id`)}`,
      `SELECT g.id, 'balance_corrections:' || c.id
       FROM tags g CROSS JOIN balance_corrections c ON c.category_id = g.id
       WHERE ${DELETED_CATEGORY} AND c.deleted_at_utc IS NULL`,
    ].join(' UNION ALL ') + ' ORDER BY id, used_by',
  )
  const uses = new Map<ShortId, Set<string>>()
  for (const row of rows) {
    const users = uses.get(row.id) ?? new Set<string>()
    users.add(row.used_by)
    uses.set(row.id, users)
  }
  return uses
}

/**
 * The deleted, unmerged tags that something live still uses, by id: the tags
 * the Tags page's list of deleted tags offers to restore (TAGS-07.8). A tag
 * is used when a live transaction names it (merchant, place, journey, plain
 * tag, category part), a live account has it as a plain tag, a live balance
 * correction has it as its category, a live merchant has it as its default
 * category, a live place has it as its merchant, a live budget, budget group,
 * named period or import rule names it anywhere in its history or outcome, or
 * a deleted tag under it (a deleted tag keeps its parent) is used. One query
 * per place, however many tags are deleted; with none deleted, nothing else
 * is read. A malformed list does not count.
 */
export async function usedDeletedTagIds(db: SqlExecutor): Promise<Set<ShortId>> {
  const deleted = await db.exec<{ id: ShortId; parent_id: ShortId | null }>(
    `SELECT id, parent_id FROM tags WHERE deleted_at_utc IS NOT NULL AND merged_into_id IS NULL`,
  )
  const used = new Set<ShortId>()
  if (deleted.length === 0) return used
  const isDeleted = `(SELECT id FROM tags WHERE deleted_at_utc IS NOT NULL AND merged_into_id IS NULL)`
  const add = (rows: { id: ShortId }[]) => rows.forEach((row) => used.add(row.id))

  for (const [column] of KIND_COLUMNS) {
    add(
      await db.exec<{ id: ShortId }>(
        `SELECT DISTINCT t.${column} AS id FROM transactions t
         WHERE t.deleted_at_utc IS NULL AND t.${column} IN ${isDeleted}`,
      ),
    )
  }
  add(
    await db.exec<{ id: ShortId }>(
      `SELECT DISTINCT g.id FROM tags g CROSS JOIN transactions t
       WHERE g.deleted_at_utc IS NOT NULL AND g.merged_into_id IS NULL AND t.deleted_at_utc IS NULL
         AND (${arrayHas('t.tags', 'element.value = g.id')}
              OR ${arrayHas('t.categories', `${PART_CATEGORY_ID} = g.id`)})`,
    ),
  )
  add(
    await db.exec<{ id: ShortId }>(
      `SELECT DISTINCT g.id FROM tags g CROSS JOIN accounts a
       WHERE g.deleted_at_utc IS NOT NULL AND g.merged_into_id IS NULL AND a.deleted_at_utc IS NULL
         AND ${arrayHas('a.tags', 'element.value = g.id')}`,
    ),
  )
  add(
    await db.exec<{ id: ShortId }>(
      `SELECT DISTINCT c.category_id AS id FROM balance_corrections c
       WHERE c.deleted_at_utc IS NULL AND c.category_id IN ${isDeleted}`,
    ),
  )
  add(
    await db.exec<{ id: ShortId }>(
      `SELECT DISTINCT d.default_category_id AS id FROM merchant_details d
       JOIN tags m ON m.id = d.tag_id
       WHERE d.deleted_at_utc IS NULL AND m.deleted_at_utc IS NULL
         AND d.default_category_id IN ${isDeleted}`,
    ),
  )
  add(
    await db.exec<{ id: ShortId }>(
      `SELECT DISTINCT d.merchant_id AS id FROM location_details d
       JOIN tags l ON l.id = d.tag_id
       WHERE d.deleted_at_utc IS NULL AND l.deleted_at_utc IS NULL
         AND d.merchant_id IN ${isDeleted}`,
    ),
  )

  // Budgets, groups, named periods and import rules keep tag ids deep in JSON
  // (rule trees, histories, an outcome): a deleted tag's quoted id appearing
  // in a live row's text is a use. Those tables are small.
  for (const [table, column] of [
    ['budgets', 'history'],
    ['budget_groups', 'history'],
    ['budget_periods', 'history'],
    ['import_rules', 'outcome'],
  ] as const) {
    const texts = await db.exec<{ text: string }>(
      `SELECT ${column} AS text FROM ${table} WHERE deleted_at_utc IS NULL`,
    )
    for (const { id } of deleted) {
      if (texts.some((row) => row.text.includes(`"${id}"`))) used.add(id)
    }
  }

  // A deleted tag keeps its parent: the deleted ones above a used one stay too.
  const parentOf = new Map(deleted.map((tag) => [tag.id, tag.parent_id]))
  for (const id of used) {
    for (
      let parent = parentOf.get(id) ?? null, steps = 0;
      parent !== null && parentOf.has(parent) && !used.has(parent) && steps < 1000;
      parent = parentOf.get(parent) ?? null, steps++
    ) {
      used.add(parent)
    }
  }
  return used
}
