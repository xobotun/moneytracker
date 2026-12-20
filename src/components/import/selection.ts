import type { RowGuessed } from '@/components/transactions/rowShared'
import type { ShortId } from '@/db/shortId'
import type { Tag, Transaction } from '@/db/types'
import type { UUID } from '@/db/uuid'
import { INTEREST_FEE } from '@/import/review'
import type {
  GuessSource,
  Missing,
  PromptKey,
  ReviewGroup,
  ReviewLine,
  StagedLine,
} from '@/import/types'
import type { AllAsIsCounts } from '@/stores/importReview'
import { pathLabel, tagPath } from '@/tags/tree'
import { categorySummary, liveTag, transactionKind } from '@/transactions/rowModel'

// The review's selection and its words (import design §9, §12; page plan Task P4): which lines a
// box, a Shift range or a group box ticks, what a guess is named by, the amounts inside the
// review's sentences, the question "Import all as is" asks, and the first-time question that
// holds an Import back.

/** What the review calls each group (design §9.1), and the phone's short labels (board 6). */
export const GROUP_WORDS: Record<ReviewGroup, { title: string; short: string; about: string }> = {
  waits: {
    title: 'Waits for you',
    short: 'Waits',
    about: 'Not imported unless you tick them, even by “Import all as is”.',
  },
  new: {
    title: 'New',
    short: 'New',
    about:
      'No row of yours is any of these: each becomes a new transaction. Faint values are guesses; hover one to see where it came from.',
  },
  pair: {
    title: 'Transfer pairs',
    short: 'Pairs',
    about: 'Lines of one move between your own accounts, made into one transfer.',
  },
  completes: {
    title: 'Completes a pending one',
    short: 'Completes',
    about: 'Rows an earlier import brought in while still pending.',
  },
  adds: {
    title: 'Adds to your row',
    short: 'Adds',
    about:
      'Each is a row you typed: the line adds the bank’s data to it, and nothing of yours changes.',
  },
  seen: {
    title: 'Seen before',
    short: 'Seen',
    about:
      'Imported or ignored before. One ignored earlier, or whose transaction was deleted, can be ticked and imported after all.',
  },
  dropped: {
    title: 'Dropped',
    short: 'Dropped',
    about: 'Reverted by the bank, or of zero amount: shown for reference, never imported.',
  },
}

/** "on 2 of them", "on both", "on all 3": how many of `of` rows a change is on. */
export function onHowMany(n: number, of: number): string {
  if (n < of) return `on ${n} of them`
  return of === 2 ? 'on both' : `on all ${of}`
}

/**
 * What lines adding to Pavel's rows change of his own rows (call 5, confirmed by Pavel on
 * 2026-11-29; the picker's "Nothing of yours changes." rule): `total` rows whose total changes to
 * match the bank (the fee added as a part of its own, the bank's amount used), `parts` rows whose
 * fee only becomes a part of its own, `time` rows whose time moves to the bank's, of `of` rows;
 * `past` for what an Import did. Null when nothing of his changes: only then may the page say so.
 */
export function rowChangeWords(o: {
  of: number
  total: number
  parts: number
  time: number
  past?: boolean
}): string | null {
  const changes = o.past ? 'changed' : 'changes'
  const said = [
    o.total > 0 ? ([o.total, `total ${changes} to match the bank`] as const) : null,
    o.parts > 0
      ? ([o.parts, `fee ${o.past ? 'became' : 'becomes'} a part of its own`] as const)
      : null,
    o.time > 0 ? ([o.time, `time ${changes} to match the bank`] as const) : null,
  ]
    .filter((w) => w !== null)
    .map(([n, what]) => (o.of === 1 ? `its ${what}` : `${onHowMany(n, o.of)} the ${what}`))
  if (said.length === 0) return null
  return said.length === 1
    ? said[0]!
    : `${said.slice(0, -1).join(', ')}, and ${said[said.length - 1]}`
}

/**
 * What MoneyLover's lines wrote on Pavel's rows (the result, the final review's m1 and the browser
 * pass): `added` rows got MoneyLover's note or category, `parts` of them their categories changed
 * (a split, MoneyLover's category taken); never the bank's words. `matched`: lines recorded on his
 * rows that wrote nothing. Empty when there is neither.
 */
export function moneyLoverAddWords(o: { added: number; parts: number; matched: number }): string[] {
  const out: string[] = []
  if (o.added > 0) {
    const rows = o.added === 1 ? 'row you have got' : 'rows you have got'
    const parts =
      o.parts === 0
        ? ''
        : o.added === 1
          ? '; its categories changed'
          : `; ${onHowMany(o.parts, o.added)} the categories changed`
    out.push(`${o.added} ${rows} MoneyLover's note or category${parts}`)
  }
  if (o.matched > 0)
    out.push(
      o.matched === 1
        ? '1 MoneyLover row matched a row you have, with nothing to write'
        : `${o.matched} MoneyLover rows matched rows you have, with nothing to write`,
    )
  return out
}

/**
 * "Adds to your row" when its lines are all MoneyLover's: they bring MoneyLover's note or category,
 * never the bank's data or a fee part; `parts` of `of` change the row's categories (a split, its
 * category taken).
 */
export function moneyLoverAddsAbout(of: number, parts: number): string {
  const said = 'Each is a row you have: its MoneyLover row adds its note or category to it'
  return parts === 0
    ? `${said}, and nothing else of yours changes.`
    : `${said}; ${of === 1 ? 'its' : `${onHowMany(parts, of)} the`} categories change.`
}

/**
 * The line a group shows under its title: `GROUP_WORDS`' own, except that "Adds to your row" says
 * what its lines change of Pavel's rows (`changes`, counted over all its lines), and that nothing
 * of his changes only when none does.
 */
export function groupAbout(
  group: ReviewGroup,
  changes: { of: number; total: number; parts: number; time: number },
): string {
  const changed = group === 'adds' ? rowChangeWords(changes) : null
  return changed === null
    ? GROUP_WORDS[group].about
    : `Each is a row you typed: the line adds the bank’s data to it; ${changed}.`
}

/** The groups shown open at first; the others are folded (design §12). */
export const OPEN_AT_FIRST: ReadonlySet<ReviewGroup> = new Set([
  'waits',
  'new',
  'pair',
  'completes',
])

/** The rows a group shows before "Show all <n>". */
export const FIRST_ROWS = 50

/**
 * A line a box can tick: something it would do, or something it lacks (an incomplete line, the
 * way through a first, years-long import); never a locked one (a choice comes first) or a dropped
 * one (never imported), and not a line seen before with nothing left to do.
 */
export function offered(line: ReviewLine): boolean {
  if (line.locked || line.group === 'dropped') return false
  return line.proposal !== null || line.missing.length > 0
}

/**
 * The rows a Shift-click ticks: those shown from the box clicked before (`from`) to the one
 * clicked now (`to`), either way. With `from` no longer shown, the box clicked alone.
 */
export function rangeRefs(shown: readonly string[], from: string, to: string): string[] {
  const end = shown.indexOf(to)
  if (end < 0) return []
  const start = shown.indexOf(from)
  if (start < 0) return [to]
  return shown.slice(Math.min(start, end), Math.max(start, end) + 1)
}

/** A group box: all its offered lines ticked, some, or none (locked and dropped lines left out). */
export function groupState(lines: readonly ReviewLine[]): 'all' | 'some' | 'none' {
  let on = 0
  let all = 0
  for (const l of lines) {
    if (!offered(l)) continue
    all++
    if (l.ticked) on++
  }
  if (on === 0) return 'none'
  return on === all ? 'all' : 'some'
}

const lines = (n: number, text: string | undefined) =>
  `${text === undefined ? '' : `${text} `}line${n === 1 ? '' : 's'}`

/**
 * Where a guess came from, for its hover (design §10): "from 4 earlier Lidl lines",
 * "7 of the last 10 REWE.de lines", "the last 3 Cafe lines in a row", "merchant name Rewe",
 * "rule: "ATM" → Cash EUR", "from your choice on the Kiosk line of 2 Mar". `text` is the line's
 * bank text; `rule` words a rule by its id; `day` a day ('YYYY-MM-DD'; as it is without one).
 */
export function guessWords(
  source: GuessSource,
  tagsById: ReadonlyMap<ShortId, Tag>,
  more: {
    text?: string
    rule?: (id: UUID) => string | null
    day?: (day: string) => string
  } = {},
): string {
  const name = (id: ShortId) => {
    const tag = liveTag(id, tagsById)
    return tag === undefined ? 'a deleted tag' : pathLabel(tagPath(tag, tagsById))
  }
  switch (source.kind) {
    case 'rule':
    case 'identifier': {
      const words = more.rule?.(source.rule_id) ?? null
      return words === null ? 'your rule' : `rule: ${words}`
    }
    case 'examples': {
      const { count, agreeing, streak } = source
      if (count === 0) return 'nothing found'
      if (streak) return `the last ${agreeing} ${lines(agreeing, more.text)} in a row`
      if (agreeing === count) return `from ${count} earlier ${lines(count, more.text)}`
      return `${agreeing} of the last ${count} ${lines(count, more.text)}`
    }
    case 'merchant_name':
      return `merchant name ${name(source.merchant_id)}`
    case 'merchant_default':
      return `default category of ${name(source.merchant_id)}`
    case 'refunded':
      return 'the payment it refunds'
    case 'journey':
      return `journey ${name(source.journey_id)}`
    case 'typed_row':
      return 'your row'
    case 'coordinates':
      return 'the place of your row'
    case 'statement':
      return 'the statement'
    case 'staged_choice':
      return `from your choice on the ${lines(1, more.text)} of ${more.day?.(source.day) ?? source.day}`
  }
}

/**
 * The parts of the row `t` that are guesses: a field is one when its guess has a value (a guess
 * known only by its source is none) and the row shows that value because the line put it there.
 * A line that adds to a row of Pavel's (add, complete, record) guesses only what its patch fills
 * in, the merchant; the row's categories are his. A kept edit is Pavel's: nothing in it is a guess.
 * Line 1 is a guess when what names the row is: the merchant, the other account of a transfer,
 * or, with neither a merchant, a place nor a description, the category.
 */
export function rowGuesses(
  line: ReviewLine,
  t: Transaction,
  o: { edited: boolean; tagsById: ReadonlyMap<ShortId, Tag>; words: (s: GuessSource) => string },
): RowGuessed | null {
  const g = line.guess
  const p = line.proposal
  if (o.edited || g === null || p === null) return null
  const onRow = p.action === 'add' || p.action === 'complete' || p.action === 'record'
  const patch = onRow ? p.patch : null
  const merchant =
    g.merchant.value !== null &&
    t.merchant_id === g.merchant.value &&
    (!onRow || patch?.merchant_id === g.merchant.value)
      ? o.words(g.merchant.source)
      : null
  const shownCategory = categorySummary(t, null, o.tagsById)?.categoryId ?? null
  const category =
    !onRow && g.category !== null && g.category.value !== null && shownCategory === g.category.value
      ? o.words(g.category.source)
      : null
  let title: string | null
  if (transactionKind(t) === 'transfer') {
    const other = g.other_account.value
    title =
      !onRow && other !== null && (t.account_id__from === other || t.account_id__to === other)
        ? o.words(g.other_account.source)
        : null
  } else if (liveTag(t.merchant_id, o.tagsById) !== undefined) title = merchant
  else if (liveTag(t.location_id, o.tagsById) !== undefined) title = null
  else if (t.description__user !== null && t.description__user !== '') title = null
  else title = category
  return title === null && category === null ? null : { title, category }
}

/** What a line lacks, as the confirmation words it. */
const LACKS: Record<Missing, string> = {
  category: 'a category',
  fee_category: 'the category for fees',
  tax_category: `the category for ${INTEREST_FEE}`,
  cash_account: 'the cash account',
  account: 'an account',
  rate: 'the amount that arrived',
  fee_part: 'its fee part shown again',
  fee_fit: 'a fee part that fits its amounts',
  ml_category: 'the MoneyLover category',
}

/** "a, b or c". */
function either(words: readonly string[]): string {
  if (words.length <= 1) return words[0] ?? ''
  return `${words.slice(0, -1).join(', ')} or ${words[words.length - 1]}`
}

/**
 * The question "Import all as is" asks first (design §9.5, STAGE-08.3): how many lines it takes,
 * how many that wait stay unless ticked, and how many of those lack something (`missing`) and stay
 * until it is given, ticked or not (STAGE-08.19), with what they lack, from `left` (the waiting
 * lines it leaves), so the words are true to what is missing.
 */
export function confirmText(counts: AllAsIsCounts, left: readonly ReviewLine[]): string {
  const { total, waitingLeft, incompleteLeft } = counts
  const ask = `Import ${total} ${total === 1 ? 'line as it is' : 'lines as they are'}?`
  if (waitingLeft === 0) return ask
  const kinds: string[] = []
  for (const l of left)
    for (const m of l.missing) if (!kinds.includes(LACKS[m])) kinds.push(LACKS[m])
  const one = waitingLeft === 1
  const waits = `${waitingLeft} ${one ? 'line that waits stays' : 'lines that wait stay'} here unless ticked`
  if (incompleteLeft === 0) return `${ask} ${waits}.`
  const lacking = one
    ? `it lacks ${either(kinds)} and stays`
    : `${incompleteLeft} of them ${incompleteLeft === 1 ? 'lacks' : 'lack'} ${either(kinds)} and ${incompleteLeft === 1 ? 'stays' : 'stay'}`
  return `${ask} ${waits}; ${lacking} until it is given.`
}

/**
 * What Import selected says while each of the ticked lines `ticked` lacks something (STAGE-08.19):
 * none of them can go in until it is given, "The ticked lines still lack a category or an account".
 * Null when none is ticked, or a ticked line lacks nothing.
 */
export function tickedLackWords(ticked: readonly ReviewLine[]): string | null {
  if (ticked.length === 0 || ticked.some((l) => l.missing.length === 0)) return null
  const kinds: string[] = []
  for (const l of ticked)
    for (const m of l.missing) if (!kinds.includes(LACKS[m])) kinds.push(LACKS[m])
  return ticked.length === 1
    ? `The ticked line still lacks ${either(kinds)}`
    : `The ticked lines still lack ${either(kinds)}`
}

/** What each first-time question answers: the `missing` it fills. */
const ANSWERS: Record<PromptKey['kind'], Missing> = {
  cash: 'cash_account',
  fee: 'fee_category',
  tax: 'tax_category',
  ml_category: 'ml_category',
}

/** The id of a first-time question's picker above the review (`ImportPrompts`), which a waiting line's "Go to the question" focuses. */
export function promptId(prompt: PromptKey): string {
  const suffix =
    prompt.kind === 'cash'
      ? `-${prompt.currency}`
      : // A MoneyLover category question is asked once per category: the name tells the pickers apart.
        prompt.kind === 'ml_category'
        ? `-${encodeURIComponent(prompt.name)}`
        : ''
  return `import-prompt-${prompt.kind}${suffix}`
}

/**
 * The currency a review line's cash question is asked in: the purchase currency a PDF line gives,
 * whether it is the line's own staged line or one shown as it (`ReviewLine.merged`: a foreign ATM
 * line's CSV line takes its PDF line's, as the review's question does), else the line's own.
 */
export function cashCurrency(
  line: Pick<ReviewLine, 'ref' | 'merged'>,
  staged: ReadonlyMap<string, StagedLine>,
): string | null {
  for (const ref of [line.ref, ...line.merged]) {
    const purchase = staged.get(ref)?.line.pdf?.purchase
    if (purchase) return purchase.currency
  }
  return staged.get(line.ref)?.line.currency ?? null
}

/**
 * The first open first-time question (`prompts`) one of `lines` (those an Import would take)
 * needs answered (page plan, "Import waits for a needed question"): a cash question by the
 * currency of the line that needs it (`currencyOf`, its staged line's purchase currency, else its
 * own). Null: none of them needs one.
 */
export function blockingPrompt(
  lines: readonly ReviewLine[],
  prompts: readonly PromptKey[],
  currencyOf: (ref: string) => string | null,
): PromptKey | null {
  for (const p of prompts) {
    const needs = lines.some(
      (l) =>
        l.missing.includes(ANSWERS[p.kind]) &&
        (p.kind !== 'cash' || (currencyOf(l.ref) ?? p.currency) === p.currency),
    )
    if (needs) return p
  }
  return null
}

/** The words that name a first-time question an Import waits for. */
export function promptWords(p: PromptKey): string {
  switch (p.kind) {
    case 'cash':
      return `Answer the cash account question for ${p.currency} first`
    case 'fee':
      return 'Answer the fee question first'
    case 'tax':
      return `Answer the question about ${INTEREST_FEE} first`
    case 'ml_category':
      return `Answer which category is MoneyLover's "${p.name}" first`
  }
}
