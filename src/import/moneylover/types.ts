// The MoneyLover import's seam (docs/plans/2026-12-19-moneylover-import-design.md): the slice of a
// review snapshot only MoneyLover lines read, what Import writes for a MoneyLover review line, and
// the review and commit shapes of the MoneyLover half. Imports from `../types` are types only.

import type { UUID } from '../../db/uuid'
import type { ShortId } from '../../db/shortId'
import type { LocalMoment } from '../../db/LocalMoment'
import type { MoneyAmount } from '../../db/MoneyAmount'
import type { ImportLine, Transaction } from '../../db/types'
import type {
  TransactionCreateInput,
  TransactionUpdateInput,
} from '../../db/repositories/TransactionsRepository'
import type { CommitUnit } from '../commitPlan'
import type {
  KeyedLine,
  LineChoice,
  MoneyLoverChoice,
  MoneyLoverMode,
  PartView,
  PromptKey,
  ReviewLine,
  StagedFile,
  StagedLine,
  WrittenFields,
} from '../types'

export const MONEYLOVER_SOURCE = 'moneylover-csv' as const
export const isMoneyLoverFile = (f: Pick<StagedFile, 'format'>): boolean =>
  f.format === MONEYLOVER_SOURCE

/** The slice of a snapshot only MoneyLover lines read; `ReviewSnapshot.moneylover`, absent with no MoneyLover file in review. */
export interface MoneyLoverSnapshot {
  files: readonly StagedFile[] // the MoneyLover files in review: never in ReviewSnapshot.files
  lines: readonly StagedLine[] // their staged lines: never in ReviewSnapshot.lines
  missingChoices: ReadonlyMap<string, LineChoice> // staging's 'ml_missing'
  recorded: readonly ImportLine[] // every live 'moneylover-csv' line (`ofSource`)
  /** Live rows of every live account in the export's currencies, from its first day − 3 to now, and every row `recorded` names (transaction, covers). */
  rows: readonly Transaction[]
  /** Per row of `rows`, its live statement-source lines (O5, R14, S4's fee part). */
  statementLines: ReadonlyMap<UUID, readonly ImportLine[]>
  /** Per account, the day ('YYYY-MM-DD', home zone) of its newest statement line (M14, the §3.1 pre-pick). */
  statementDays: ReadonlyMap<ShortId, string>
  /** `${account}|${day}` of the statement lines staged in this review and not recorded (§4 "One review"). */
  stagedStatement: ReadonlySet<string>
  homeZone: string
}

export type MoneyLoverFold = 'account_ignored' | 'account_asked' | 'waits_for_statement'

/**
 * Both apps side by side for one row of the app (MLOVER-06.7): the category and the note, and the
 * amount and the moment, so an R8 conflict (`UpdateConflict`, outcomes.ts) shows both values.
 */
export interface MoneyLoverCompare {
  transaction_id: UUID
  /** `amount`: on the leg the MoneyLover line holds; `when`: the row's moment. */
  app: { categories: ShortId[]; note: string | null; amount: MoneyAmount; when: LocalMoment }
  /** `amount`: signed as the account saw it; `date`: 'YYYY-MM-DD' (MoneyLover has no time). */
  moneylover: {
    ref: string | null
    category: string
    note: string
    amount: MoneyAmount
    date: string
  }[]
}

/** A MoneyLover-only choice the panel offers; `decideMoneyLover` writes `set` into `LineChoice.ml` of each of `refs`. */
export interface MoneyLoverOffer {
  label: string
  set: MoneyLoverChoice
  refs: string[]
  chosen: boolean
}

/**
 * A recorded line that gives way to a staged line of the outcome (R8, R8a: a row edited in
 * MoneyLover): recorded `replaced`, `replaced_by` the line `by` (a ref among the outcome's refs) is
 * recorded as. Each old line once; one staged line may take the place of several.
 */
export interface MoneyLoverReplace {
  line_id: UUID
  by: string
}

/**
 * What Import writes for a MoneyLover review line. Task 15 works out each write (the patch of each
 * row, `{}` writing nothing, and the `written` of each line, by ref); Task 16 puts it on the line;
 * Task 17 only wraps it into units and records, so no write is worked out twice.
 */
export type MoneyLoverOutcome =
  // M1, M2, a proposal taken, a pick; a split when `refs` has 2–5 lines; T5 (the row's other side:
  // the patch then also carries `account_id__to` and `amount__to`)
  | {
      kind: 'augment'
      transaction_id: UUID
      leg: ShortId
      refs: string[]
      patch: TransactionUpdateInput
      written: Record<string, WrittenFields>
      replaces?: MoneyLoverReplace[]
      group?: { line_id: UUID; written: WrittenFields }[] // a split's lines missing from the export, rewritten (B2, `augmentWrite`'s `kept`)
    }
  // M10 confirmed: the head first; `written` the head line's, its `covers` the other rows'
  | {
      kind: 'cover'
      ref: string
      rows: { transaction_id: UUID; leg: ShortId; patch: TransactionUpdateInput }[]
      written: WrittenFields
      replaces?: MoneyLoverReplace[] // the missing lines that held its rows (S2), each `by` its `ref`
    }
  // M16, T1, T2, T6, "Add as a new row"
  | {
      kind: 'create'
      refs: string[]
      id: UUID
      input: TransactionCreateInput
      written: Record<string, WrittenFields>
      replaces?: MoneyLoverReplace[]
    }
  // T5 (the merged outcome is an `augment`: its patch carries `account_id__to` and `amount__to`,
  // the link, with the note); this kind remains only as a lone leg given its other side
  | {
      kind: 'other_side'
      ref: string
      transaction_id: UUID
      patch: TransactionUpdateInput
      written: WrittenFields
    }
  // R2, R5, R8 taken; `group`: the recorded lines of the group whose baseline is rewritten (B2)
  | {
      kind: 'update'
      refs: string[]
      transaction_id: UUID
      patch: TransactionUpdateInput
      written: Record<string, WrittenFields>
      group: { line_id: UUID; written: WrittenFields }[]
      replaces?: MoneyLoverReplace[]
    }
  // Ignore, M13, R8b (`forgets` the old skipped line). `replaces` (I1): "Changed in MoneyLover"
  // ignored on a row an Add made: the old line recorded `replaced` by this skipped line, its row
  // untouched and still held by it (`ignoredChanges`); in R8b, the lines replaced by the skipped
  // line it forgets, moved onto this one.
  | { kind: 'skip'; ref: string; forgets?: UUID; replaces?: MoneyLoverReplace[] }
  // R14: the row deleted, or kept and remembered; `line_ids` every missing line of the row (a
  // transfer Add made from two lines has two), the head (`missing_line`) first
  | { kind: 'missing'; line_ids: UUID[]; delete: boolean }
  // A row an Add made that no line holds (`strayRows`, after a sync): deleted, unticked by default
  | { kind: 'stray'; transaction_id: UUID }

export interface MoneyLoverLineView {
  account: string // the MoneyLover account
  mode: MoneyLoverMode | 'ignore' | null // null: its account is asked (MLOVER-02.7)
  missing_line: UUID | null // a review line of a recorded line missing from the export: its id
  fold: MoneyLoverFold | null
  compare: MoneyLoverCompare[]
  offers: MoneyLoverOffer[]
  waits_on: PromptKey[] // the ml_category questions it waits for
  outcome: MoneyLoverOutcome | null // what Import writes; null while it waits
  proposed: MoneyLoverOutcome['kind'] | 'wait' | 'seen' // without Pavel's choices, for the decision log
  by: 'app' | 'pavel'
  /**
   * The keyed line of every ref of `refs` (the head's equals `ReviewLine.key`), so the commit
   * records each line of a split, a create of two rows or an update under its own id; empty on a
   * missing, stray or folded line whose account is not answered (Task 17).
   */
  keys: Record<string, KeyedLine>
  /**
   * A new row that waits only for its MoneyLover categories: once they are answered, Import creates
   * it (the Add count, MLOVER-02.6). Absent on every other line, a proposal waiting for a category
   * too among them.
   */
  waits_to_create?: true
}

export interface MoneyLoverReview {
  lines: ReviewLine[] // each with `ml` set
  prompts: PromptKey[] // ml_category, in the order the categories first appear
  suggestions: ReadonlyMap<string, ShortId> // MoneyLover category → pre-filled app category (MLOVER-09.1)
  transferCategories: ReadonlySet<string> // the learned transfer categories of the staged lines: "No category" may answer these
  parts: ReadonlyMap<UUID, PartView[]> // per MoneyLover file
}

export interface MoneyLoverCommit {
  units: CommitUnit[]
  left: Record<string, UUID[]> // an entry for every MoneyLover ref it commits or takes out
  leaving: string[]
}

/**
 * A balance correction an Import of a MoneyLover export offers (MLOVER-08.1; an element of
 * `CommitResult.ml_corrections`): the app account holds `amount`, MoneyLover's balance, at `at`, the
 * end of the export's last day in the home zone. `done` once the store's `correctToMoneyLover` made
 * it, so the result shows it as made.
 */
export interface MoneyLoverCorrection {
  account_id: ShortId
  amount: MoneyAmount
  at: LocalMoment
  done?: true
}
