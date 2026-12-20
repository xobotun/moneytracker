// The import's contract (docs/plans/2026-11-28-import-design.md; § numbers refer
// to it): the parsed line every parser produces, the review's staged state on
// this device, what the review shows, what an Import proposes and records, and
// the decision log kept on every recorded line. The rows of the synced import
// tables (`ImportLine`, `ImportRule`) are in src/db/types.ts.

import type { MoneyAmount } from '../db/MoneyAmount'
import type { UUID } from '../db/uuid'
import type { ShortId } from '../db/shortId'
import type { LocalMoment } from '../db/LocalMoment'
import type { CategoryPart, ImportLine, Transaction } from '../db/types'
import type { MoneyLoverLineView } from './moneylover/types'
import type {
  NewTagInput,
  TransactionCreateInput,
  TransactionUpdateInput,
} from '../db/repositories/TransactionsRepository'

export type ImportSource = 'revolut-csv' | 'revolut-pdf' | 'revolut-savings-pdf' | 'moneylover-csv'
export type FileFormat = ImportSource | 'unknown'
/** The bank-statement sources: one statement family per account (§7). MoneyLover is not one (moneylover design §4). */
export const STATEMENT_SOURCES: readonly ImportSource[] = [
  'revolut-csv',
  'revolut-pdf',
  'revolut-savings-pdf',
]
/** How a MoneyLover account's rows that match nothing go in (moneylover design §3.1). */
export type MoneyLoverMode = 'augment' | 'add'

/** What only a MoneyLover row has (moneylover design §2, §4, ruling R-transfer-names). Its event stays in `raw` only (MLOVER-01.4). */
export interface MoneyLoverExtras {
  category: string // the Category column as written
  /**
   * By the note, trimmed and in any letter case: "Send to …" → `send`, "Received from …" →
   * `receive`; else, a row in a transfer category its file learned, by its sign (one-sided), unless
   * it is a balance adjustment (`adjustment`), which is never a transfer side; else null.
   */
  transfer: 'send' | 'receive' | null
  /** The row's category is one its file learned as a transfer category. */
  transfer_category: boolean
  /** The note, trimmed and in any letter case, is "Adjust Balance" (M13). */
  adjustment: boolean
}

/** What Pavel chose on a MoneyLover line (moneylover design §3.5); each key is its own choice. */
export interface MoneyLoverChoice {
  note?: 'moneylover' | 'both' // W3, R3: absent = his note stays
  category?: true // W5, R7: "Use MoneyLover's category"
  split?: 'mine' | 'moneylover' // S5, R6: on the line a group is shown as
  covers?: UUID[] // M10 confirmed: the rows it covers, the head (smallest id) first
  missing?: 'delete' | 'keep' // R14, on a missing line's review line
  update?: true // R8: "Changed in MoneyLover" taken
  order?: 'take' | 'new' // R12: the survivor takes the earlier line, or is a new row
  partner?: UUID // a transfer line's other side Pavel picked (`partner_unclear`): that line's id, stable across exports
  update_fields?: ('amount' | 'when')[] // R8 conflict: "Use MoneyLover's" taken over his value (`updateWrite`'s `r8.use`)
  join?: UUID // "These rows are one charge" taken from a group's offer: the row the line's split goes onto (as `decision` add of it, on every member)
  alone?: UUID // "Your … alone" taken on a line that is this row or this group: the line's own row (as `decision` pick of it)
}

export type LineKind =
  | 'card_payment'
  | 'card_refund'
  | 'rev_payment'
  | 'transfer'
  | 'top_up'
  | 'card_top_up'
  | 'interest'
  | 'atm'
  | 'charge'
  | 'other'
export type BankState = 'completed' | 'pending' | 'reverted'
export type BalanceModel = 'per_line' | 'shared_by_pockets' | 'per_pocket' | 'none' // declared by each format per product (design §11.2)

/** What a parser knows about its file's account, for the shared account ranking (§11.2). */
export interface AccountHints {
  iban: string | null
  card: string | null
  currency: string | null
  file_name: string
  pockets: string[]
  first_balance: MoneyAmount | null
  /**
   * Who the statement is of, each holder's name as the header writes it (MTKR-324): the account
   * PDF's holders (a joint account's every one), a savings statement's one holder. Absent: the
   * file names none (a CSV), or it was staged before the readers read it. Kept on the device only
   * (staging); a rule keeps them hashed (`FileIdentity`).
   */
  holders?: string[]
}

/** What only a PDF line has (§7.2). */
export interface PdfExtras {
  purchase: MoneyAmount | null
  rate: string | null
  to: string | null
  city: string | null
  card: string | null
  reference: string | null
  iban: string | null
  fee: MoneyAmount | null
  area: { page: number; top: number; bottom: number } | null // where the row sits, for the dialog's crop
}

/** One statement line, in the shape every parser produces (§5 step 3). */
export interface ParsedLine {
  source: ImportSource
  position: number
  product: string
  currency: string
  pocket: string | null // the pocket a Deposit or Savings line names in its text; a savings statement line: its pocket
  started: string | null // 'YYYY-MM-DD HH:MM:SS' as written (CSV); null otherwise
  completed: string | null // 'YYYY-MM-DD HH:MM:SS' as written (CSV); null otherwise
  date: string | null // a PDF line's 'YYYY-MM-DD': the booking date, or the start date in Pending and Reverted
  amount: MoneyAmount // CSV: Amount, signed; PDF: the account side, signed by its column
  /**
   * CSV: Fee, charged on top of Amount. A PDF or savings line's is 0: its amount already is the
   * account side, and a PDF line's fee is in `pdf.fee` (`feeOf`, revolutPlan.ts, reads either).
   */
  fee: MoneyAmount
  balance: MoneyAmount | null
  kind: LineKind
  type: string
  state: BankState
  text: string
  pdf: PdfExtras | null
  raw: Record<string, string>
  ml?: MoneyLoverExtras // absent on every bank line
}

/** A run of text on a PDF page, as pdf.js places it: what the PDF parsers read (§7.2, §7.3). */
export interface TextRun {
  page: number
  x: number
  y: number
  size: number
  width: number
  text: string
} // PDF units, y up

export interface ParsedFile {
  format: FileFormat
  lines: ParsedLine[]
  note: string | null
  period: { from: string; to: string } | null
  hints: AccountHints
  balance_models: Record<string, BalanceModel>
}

export type PartKey = string // `${source}|${product}|${currency}|${pocket ?? ''}`
export type PartAnswer =
  | { account_id: ShortId; mode?: MoneyLoverMode }
  | { ignore: true }
  | { line_by_line: true }

/** A file staged for review on this device (`import_staged_files`, §6.3). */
export interface StagedFile {
  id: UUID
  name: string
  format: FileFormat
  content_hash: string
  added_at: Date
  zone: string
  zone_source: 'default' | 'overlap' | 'typed'
  answers: Record<PartKey, PartAnswer>
  hints: AccountHints
  linked_to: UUID | null
  note: string | null
  /**
   * The import lines this file's lines left staging as at an Import (recorded, or seen as
   * recorded): a pending line still staged from the file is never paired with one of them, since a
   * statement lists each payment once (design §9.4). Read from staging; absent: none.
   */
  left_lines?: UUID[]
  /**
   * The answers its parts had, other than Pavel's own (`answers`), when an Import took some of its
   * lines (`KeptPartAnswer`): a part whose own answering gives none once those lines left staging
   * (a line naming no pocket with no pocket line left beside it) falls back on it. Read from
   * staging; absent: none.
   */
  kept_answers?: Record<PartKey, KeptPartAnswer>
}

/**
 * A part's answer kept on its file when an Import took some of the file's lines (§11.2): the
 * answer, and where it came from then (a rule, the ranking's evidence, or none for the line-by-line
 * reading of a pocket product's lines naming no pocket).
 */
export interface KeptPartAnswer {
  answer: PartAnswer
  source: 'recorded' | 'balance' | 'identifier' | 'rule' | null
  /**
   * For a part other than the Current of a CSV that does not say whose it is: the account its
   * Current had then, whose statement's rules answered it (as a rule kept from a CSV alone keeps
   * `via`). A rule's answer kept under another account stops counting once the Current is answered
   * by hand with another one (MTKR-338, STMT-03.27). Absent: the Current had no account, or the
   * file is another (a CSV with its PDF in the review); a rule's answer kept so counts under the
   * account of the Current's own kept answer, and under none when there is none.
   */
  via?: ShortId
}

export type Decision =
  | { kind: 'add'; transaction_id: UUID; use_bank_amount: boolean } // "Add to this row", "Use the bank's amount"
  // "Two separate transactions": the line is a transaction of its own, never Pavel's row. Where one
  // of his transfers fits a pair (or a line naming the other account), an expense and an income
  // (the line alone: an expense or an income), his transfer untouched (call 343, Pavel's option c).
  | { kind: 'separate' }
  // "A new transfer, not my row": offered only beside "Two separate transactions" where one of his
  // transfers fits; the pair (or the line naming the other account) is a transfer of its own.
  | { kind: 'new_transfer' }
  | { kind: 'ignore' }
  // A pocket or an account for a line that has none of its own: what the page offers as a choice.
  // Deciding one sets `LineChoice.account_id`, never `decision`, so the line keeps it while Pavel
  // decides what becomes of it.
  | { kind: 'pocket'; account_id: ShortId }
  | { kind: 'account'; account_id: ShortId }
  | { kind: 'link_transfer'; transaction_id: UUID } // a transfer between banks, or a lone first leg
  | { kind: 'pick'; transaction_id: UUID } // "Pick one of my rows…": adds to that row and corrects its amount and time (design §9.3)
  // "Update" (`overwrite: true`) or "Keep" (`overwrite: false`) a row a line has written before: a
  // pending row's completion writes the bank's amount over fields Pavel edited, or keeps his; a
  // seen line whose fee changed puts the new fee into the fee part, or is only recorded again.
  // `transaction_id` names the pending row's transaction when the line has several to choose among
  // (`ambiguous`); without it, the one the review found.
  | { kind: 'update_pending'; overwrite: boolean; transaction_id?: UUID }
  | { kind: 'delete_pending'; transaction_id?: UUID } // a reverted line: deletes its pending row's transaction
  | { kind: 'import_again' }
  // A pending line that one of several completed lines may complete: it is the completed line
  // staged as `ref`, or the one recorded as `line_id` (an import line's id), and is recorded
  // replaced by it (design §9.4, 2026-12-01).
  | { kind: 'completed_by'; ref: string }
  | { kind: 'completed_by'; line_id: UUID }

/** A fee slot of a line's own transaction: its fee (`fee`), or an interest line's fee on interest, the tax withheld (`tax`). */
export type FeeSlot = 'fee' | 'tax'
/** A fee or interest-fee part with its own amounts, while it waits on its first-time question (MTKR-312). */
export interface FeePart {
  slot: FeeSlot
  from: MoneyAmount
  to: MoneyAmount
}

export interface KeptEdit {
  input: TransactionCreateInput
  newTags: NewTagInput[]
  /**
   * The fields the edit kept as the guess the line followed from another line's choice
   * (MATCH-14.17), set by the store when it keeps the edit: the main category, the merchant, each
   * the id it held then. They go on following that choice in the review; the rest is Pavel's.
   */
  follows?: { category?: ShortId; merchant?: ShortId }
  /**
   * The fee and interest-fee parts the edit keeps waiting on their first-time question, each with
   * its own amounts (the dialog showed them as parts with no category, STAGE-08.17). They are not
   * among `input.categories`, which add up to the totals only with them. Once the question is
   * answered each goes into the answer's category, and only then.
   */
  waiting?: FeePart[]
  /**
   * The fee slots of the line the dialog showed as parts of their own when it kept the edit, set
   * by the dialog since MTKR-312 (empty for a line with none). Absent: an edit kept before, whose
   * dialog merged a fee waiting on its question into another part. A fee part of the line's plan
   * whose slot is not listed was never shown: unless the edit holds it as a part of its own in a
   * category, the line waits until it is opened again (`fee_part`).
   */
  fee_slots?: FeeSlot[]
  /**
   * "Never learn from this" (STAGE-04.18): the line is recorded as an exception the guesses never
   * learn from, and the review's other lines of its text do not follow this edit. `false` clears a
   * mark; absent: the edit says nothing about it.
   */
  exception?: boolean
}
/**
 * A line an Import of this review took with a kept edit of its own (`kept_lines`, MATCH-14.12):
 * by its import line's id, and whether its category and its merchant were Pavel's choice. The
 * lines of its text left in the review go on following it until none is left, or Discard.
 */
export interface KeptLineChoice {
  line_id: UUID
  category: boolean
  merchant: boolean
}
export interface LineChoice {
  ticked?: boolean
  decision?: Decision
  edit?: KeptEdit
  /**
   * The staged lines the kept `edit` was made for: the refs of the review line its dialog showed
   * (the line alone, a "Combine into one" group, a pair), stamped by the store with the edit. The
   * review uses the edit only for a review line of exactly these lines (`keptEditFor`). None: made
   * for the line it is kept on, alone. Empty: carried to this line by Remove file from the line it showed as (STAGE-06.9); it applies to no line until Pavel answers Keep mine.
   */
  edit_refs?: string[]
  create_merchant?: boolean
  combine?: string // the ref of the first line of a "Combine into one" group (design §9.8)
  /**
   * The account Pavel gave a line that has none of its own (a line naming no pocket, a part not
   * answered yet), staged like an answer and kept apart from `decision`, so deciding what becomes
   * of the line keeps it.
   */
  account_id?: ShortId
  ml?: MoneyLoverChoice
}

/** A parsed line staged for review, with the user's choice (`import_staged_lines`, §6.3). */
export interface StagedLine {
  ref: string
  file_id: UUID
  line: ParsedLine
  choice: LineChoice | null
}
// 'failed_import': the last Import that failed after writing some of its batches, its stamp and
// counts (`FailedImport`, the import store's `lastFailure`), kept so a reload still offers its Undo.
// 'kept_lines': the lines this review's Imports took with a choice of Pavel's (`KeptLineChoice`).
export type StagedValueKey =
  | 'answers'
  | 'rules'
  | 'new_tags'
  | 'last_commit'
  | 'failed_import'
  | 'kept_lines'
  | 'undone_rules'
  | 'ml_missing' // Record<ref, LineChoice>: the choices of the review lines of recorded MoneyLover lines missing from the export, which have no staged line
export interface StagedAnswers {
  cash: Record<string, ShortId>
  fee: ShortId | null
  tax: ShortId | null
}
export interface StagedTag {
  id: ShortId
  kind: 'category' | 'merchant'
  name: string
}

export type ReviewGroup = 'waits' | 'new' | 'pair' | 'completes' | 'adds' | 'seen' | 'dropped'
export const GROUP_ORDER: readonly ReviewGroup[] = [
  'waits',
  'new',
  'pair',
  'completes',
  'adds',
  'seen',
  'dropped',
]
export type WaitReason =
  | 'ambiguous'
  | 'near_day'
  | 'booking_date'
  | 'foreign_amount_differs'
  | 'foreign_likely'
  | 'same_day_far'
  | 'now_time'
  | 'hour_off'
  | 'transfer_suggested'
  | 'lone_leg'
  | 'changed'
  | 'pending_edited'
  | 'pending_reverted'
  | 'amount_differs'
  | 'no_pocket'
  | 'no_account'
  | 'incomplete'
  | 'no_rate' // a transfer between currencies with no rate for its day: the far amount is Pavel's to type
  | 'edit_and_row' // Pavel kept an edit of a line that one of his rows is: which one stands is his to say
  | 'pending_completed' // a pending line that one of several completed lines (staged or recorded) may complete: which, Pavel says
  | 'ml_group' // MoneyLover lines that may be one charge of his (moneylover design §3.2)
  | 'ml_unmatched' // a MoneyLover line that matches none of his rows
  | 'ml_his_split' // a MoneyLover line against a split of his
  | 'ml_update' // a recorded MoneyLover line changed in MoneyLover
  | 'ml_missing' // a recorded MoneyLover line no longer in the export
  | 'ml_folded' // a MoneyLover line that waits quietly (account ignored, asked, or waits for the statement)
export type Missing =
  | 'category' // an expense or an income with a part that has no category; a transfer needs none (MTKR-291)
  | 'fee_category'
  | 'tax_category'
  | 'cash_account'
  | 'account'
  | 'rate' // a transfer between currencies whose day has no rate: the far side's amount is left for Pavel
  // A kept edit that does not show a fee part the line's plan has (`KeptEdit.fee_slots`): made
  // before its dialog showed such parts, it cannot be told from Pavel's choice; the line waits
  // until it is opened again (MTKR-312).
  | 'fee_part'
  // A kept edit with no category whose amounts the plan's fee part does not fit (a price typed in
  // another currency): the line waits until it is opened again and its parts made to add up.
  | 'fee_fit'
  | 'ml_category' // waits on the MoneyLover category question (MLOVER-09.1)

export type GuessSource =
  | { kind: 'rule'; rule_id: UUID }
  | { kind: 'examples'; count: number; agreeing: number; streak: boolean; line_ids: UUID[] } // streak: "the last 3 in a row"; line_ids: the import lines whose examples backed the guess (design §6.1)
  | { kind: 'merchant_name'; merchant_id: ShortId }
  | { kind: 'merchant_default'; merchant_id: ShortId }
  | { kind: 'refunded'; transaction_id: UUID }
  | { kind: 'identifier'; rule_id: UUID }
  | { kind: 'journey'; journey_id: ShortId }
  | { kind: 'typed_row'; transaction_id: UUID }
  | { kind: 'coordinates'; transaction_id: UUID }
  | { kind: 'statement' }
  // Pavel's kept edit on another staged line of the review with the same `text_match` (MATCH-14.12):
  // `line_id` its import line's id (`KeyedLine.id`, the one it is recorded under), `day` its day at
  // the bank ('YYYY-MM-DD'), for the words; the review works it out, nothing is stored for it.
  | { kind: 'staged_choice'; line_id: UUID; day: string }
export interface Guessed<T> {
  value: T
  source: GuessSource
}
export interface Guess {
  merchant: Guessed<ShortId | null>
  /**
   * Null: nothing gave a category. A value of null: the examples voted for none, the earlier lines
   * of the text having gone in with no category (moves between Pavel's own accounts, MATCH-08.5).
   */
  category: Guessed<ShortId | null> | null
  other_account: Guessed<ShortId | null>
  new_merchant: string | null
  zone: Guessed<string>
}

/** A staged line with its account and key worked out (§7). */
export interface KeyedLine {
  ref: string
  account_id: ShortId
  source: ImportSource
  line_key: string
  occurrence: number
  id: UUID
  line_at: Date
  text_match: string
  bridges: string[]
}
/** A row of the app a line may belong to (§8). */
export interface Candidate {
  transaction: Transaction
  score: number
  gap_seconds: number | null
  day_offset: number
  exact_amount: boolean
  reasons: string[]
}

/**
 * What a new transaction's proposal adds for the dialog (MTKR-312): `waiting`, its fee and
 * interest-fee parts that wait on their first-time question, not among `input.categories` while
 * they wait (the line is not imported until they are answered); `fee_slots`, the fee slots its
 * plan has, answered or not. Each absent when empty.
 */
export interface CreateFees {
  waiting?: FeePart[]
  fee_slots?: FeeSlot[]
}
export type Proposal =
  | ({ action: 'create'; id: UUID; input: TransactionCreateInput } & CreateFees)
  | ({ action: 'revive'; id: UUID; input: TransactionCreateInput } & CreateFees)
  | { action: 'add'; transaction_id: UUID; patch: TransactionUpdateInput } // adds to a row, a bridged source, a lone leg made a transfer
  | { action: 'complete'; transaction_id: UUID; patch: TransactionUpdateInput | null }
  | { action: 'record'; transaction_id: UUID | null; patch: TransactionUpdateInput | null }
  | { action: 'ignore' }
  | { action: 'delete'; transaction_id: UUID }
  // A pending line whose completed line is recorded: recorded `replaced` by that line's row
  // (`line_id`), on its transaction; `skipped` when that line was ignored (design §9.4, 2026-12-01).
  | { action: 'replace'; transaction_id: UUID | null; line_id: UUID }

/** One decision on a line (§6.1): what the app proposed, and what was chosen, by whom. */
export interface DecisionRecord {
  at: string // ISO instant of the Import
  proposed: {
    outcome: Proposal['action'] | 'wait'
    reason: WaitReason | null
    candidates: { transaction_id: UUID; score: number; reasons: string[] }[]
    guesses: {
      field: 'merchant' | 'category' | 'other_account' | 'zone'
      value: string | null
      source: GuessSource
    }[]
  }
  chosen: { outcome: Proposal['action']; transaction_id: UUID | null; by: 'app' | 'pavel' }
  undone_at?: string
}
export interface DecisionLog {
  records: DecisionRecord[] // every record kept, newest last
  /**
   * Set when Pavel kept the line as an exception (STAGE-04.18): the memory never uses it as an
   * example, nor its transaction as the payment a refund gives back. Absent: an ordinary line.
   * Written with the line, so it syncs with the `decision` column.
   */
  exception?: true
}

/** A line as the review shows it (§9, §12). */
export interface ReviewLine {
  ref: string
  refs: string[]
  /**
   * The staged lines shown as this one and leaving staging with it: a PDF or savings line of the
   * same bank line in another source of the account (design §7.2), and the copy of a line in a
   * second file of the same source and account, never recorded themselves; and the pending lines
   * of the hold this completed line is (design §9.4, 2026-12-01), recorded `replaced` by it.
   */
  merged: string[]
  group: ReviewGroup
  reason: WaitReason | null
  missing: Missing[]
  highlight: boolean // highlight: Pavel's amount differs by more than the fee explains (design §9.3)
  why: string
  default_text: string | null // default_text: "Default: …", what importing it without deciding does
  choices: Decision[]
  preselected: Decision | null
  candidates: Candidate[]
  locked: boolean
  ticked: boolean
  bridged: boolean
  account_id: ShortId | null
  key: KeyedLine | null
  proposal: Proposal | null
  preview: Transaction | null
  guess: Guess | null
  recorded: ImportLine | null
  transaction_deleted: boolean
  ml?: MoneyLoverLineView // set on every MoneyLover line
}
/**
 * The completed line a `completed_by` choice names (§9.4), as the page words it: staged in this
 * review (`ref`), or recorded by an earlier Import (`line_id`, an import line's id).
 */
export interface CompletedByLine {
  ref: string | null // the staged line's ref; null for a recorded one
  line_id: UUID | null // the recorded line's id; null for a staged one
  account_id: ShortId | null // the account it is in the review, or was recorded under; null while the review gives it none
  day: string | null // 'YYYY-MM-DD', its day at the bank: its Started day, else its date, else its Completed day
  time: string | null // 'HH:MM:SS', its Started time as the statement wrote it; null for a line dated by day only
  amount: MoneyAmount | null // what the account moved by (a CSV's Amount − Fee), in the account's currency; null when the record does not say
  text: string // its text as the bank gave it
}

/** A part of a file and the account question's answer for it (§11.2). */
export interface PartView {
  file_id: UUID
  key: PartKey
  product: string
  currency: string
  pocket: string | null
  lines: number
  answer: PartAnswer | null
  /** An Add answer: the rows Import creates on it (MLOVER-02.6). */
  add_count?: number
  /** Of `add_count`, the rows still waiting for their MoneyLover category's answer. */
  add_need_category?: number
  // 'kept': the answer kept on the file when an Import took some of its lines (`kept_answers`),
  // given only when the part's own answering gives none
  answer_source:
    | 'asked'
    | 'recorded'
    | 'balance'
    | 'identifier'
    | 'rule'
    | 'kept'
    | 'suggested'
    | null
  ranked: RankedAccount[]
  /**
   * A part of a CSV alone whose opening balance cannot tell its Current account (it opens at
   * 0.00, continues two accounts, or a rule's account has no rows yet; `LoneCsv`, MTKR-330): the
   * question pre-picks no account for any part of the file. Absent otherwise.
   */
  cannot_tell?: true
  /**
   * The part whose opening the file's balance is read from opens at exactly 0.00, which any
   * emptied account continues: a balance that answers it keeps no rule (MTKR-330, STMT-03.23).
   * Absent otherwise.
   */
  zero_opening?: true
  /**
   * The accounts this part's lines are recorded under already, in either format of its statement
   * (`recordedOn`, MTKR-364): an account answer must be one of them, or its lines would come in
   * twice. Absent when none.
   */
  recorded_on?: ShortId[]
  /**
   * The answers that disagree for this part of one statement (MTKR-364): its files', where its
   * lines are recorded already, the rules that answer it. It is asked, naming them, with no account
   * pre-picked. Absent otherwise.
   */
  conflict?: PartAnswer[]
}
export interface RankedAccount {
  account_id: ShortId
  score: number
  reasons: string[]
}
export type PromptKey =
  | { kind: 'cash'; currency: string }
  | { kind: 'fee' }
  | { kind: 'tax' }
  | { kind: 'ml_category'; name: string }

/** A balance compared before or after Import (§11.2). */
export interface BalanceCheck {
  model: BalanceModel
  /** The balance group's product ("Current", "Deposit", "Savings"): two products on one account are two balances. */
  product: string
  account_ids: ShortId[]
  /** The staged files whose check agrees (folded across files, MTKR-322), in the order they were staged. */
  files: UUID[]
  /** The day of the check's own first line: it continues the balance of the day before. */
  first_day: string
  /** The day of the check's own last line: the statement's balance is as of that day. */
  last_day: string
  app: MoneyAmount
  statement: MoneyAmount
  waiting: string[] // refs of the lines still staged on these accounts
  ignored: { id: UUID; text: string; day: string; amount: MoneyAmount }[] // the lines ignored in the statement's period (import_lines ids), as the bank wrote them
  unmatched_rows: UUID[] // Pavel's rows in the period that no bank line was matched to or added to (design §11.2)
  probable_opening: UUID | null // an income no import line made, equal to the difference: named, never called wrong
}
export interface Review {
  lines: ReviewLine[]
  counts: Record<ReviewGroup, number>
  prompts: PromptKey[]
  before: BalanceCheck[]
  /**
   * The tags the proposals name that neither the tags table nor the staged `new_tags` hold yet
   * (a new merchant Pavel ticked): the store stages them, and their ids stay the same in
   * every rebuild of the review until it does. The commit creates one only when a unit it writes
   * names it.
   */
  new_tags: StagedTag[]
}

/**
 * What a recorded line wrote into its transaction (`import_lines.written`, design §6.1, §9.7): the
 * transaction's columns it set or filled, with the values it wrote, and `fee_part`, the fee
 * category's part it wrote. "Edited since" compares only these (`writtenOf`, reviewPatch.ts, reads it).
 */
export interface WrittenFields {
  amount__from?: MoneyAmount
  amount__to?: MoneyAmount
  transaction_at?: { local: string; zone: string }
  merchant_id?: ShortId | null
  description__auto?: Record<string, unknown> | null
  fee_part?: { category_id: ShortId; amount__from: MoneyAmount; amount__to: MoneyAmount }
  // moneylover design §3.5
  leg?: ShortId // the account of the leg the line holds (§3.3)
  description__user?: string // the whole note field as written
  description_kept?: string // Pavel's part kept before MoneyLover's ("Keep both", W3)
  categories?: CategoryPart[] // the whole parts list as written, when the line wrote parts
  covers?: { transaction_id: UUID; leg: ShortId; written: WrittenFields }[] // §3.3 option A
}
export interface CommitResult {
  stamp: string
  lines: number
  files: number
  created: number
  /** Transfers between Pavel's own accounts the Import made: a pair of lines, or a lone first leg given its other side. */
  pairs: number
  /** Pavel's rows the Import added the bank's data to, each once: a pair that added to a transfer of his included. MoneyLover's lines are counted in `ml_added` and `ml_matched`. */
  added: number
  /** Of `added`, the rows whose total became the bank's amount (a fee added as its own part, the bank's amount). */
  added_total: number
  /** Of `added`, the rows whose fee became a part of its own while the total stayed. */
  added_parts: number
  /** Of `added`, the rows whose time moved to the bank's (another day or minute; a date-only row given a time). */
  added_time: number
  /** Rows of the app a MoneyLover line wrote its note or category to, each once (a cover counts each row it wrote). Absent: no MoneyLover line added to a row. */
  ml_added?: number
  /** Of `ml_added`, the rows whose categories changed (a split confirmed, MoneyLover's category taken). */
  ml_added_parts?: number
  /** MoneyLover lines recorded on rows of the app that wrote nothing: the rows said it already (W2), or the note is MoneyLover's transfer wording (§6.1). */
  ml_matched?: number
  completed: number
  /**
   * Rows of the app a MoneyLover Import deleted: a row Add made that is no longer in MoneyLover
   * ("Delete the row it made", MLOVER-03.4) and a row Add made that no line holds (a stray row).
   * Never counted in `completed`, which is the bank's pending rows. Absent: none.
   */
  deleted?: number
  ignored: number
  not_again: number
  still_waiting: number
  after: BalanceCheck[]
  /** MLOVER-08.1: the corrections an Import of a MoneyLover file makes (Task 20 fills it). */
  ml_corrections?: { account_id: ShortId; amount: MoneyAmount; at: LocalMoment }[]
}
