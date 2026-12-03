// The transaction dialog's view of a line of the import's review (page plan, Task P6): the line's
// kept edit, else its preview, with what each field was guessed from, the bank's raw line, how
// many other lines share its text and the merchant its text names.
import type { ShortId } from '@/db/shortId'
import { deviceZone } from '@/format/date'
import type { NewTagInput, TransactionCreateInput } from '@/db/repositories/TransactionsRepository'
import type { GuessSource, ReviewLine } from '@/import/types'
import { TO_SORT } from '@/import/review'
import { useAccountsStore } from '@/stores/accounts'
import { useImportStore } from '@/stores/importReview'
import { useTagsStore } from '@/stores/tags'
import { newTagLook } from '@/tags/look'
import type { ImportDialogLine, ImportHints } from '@/views/useTransactionDialog'
import { namingFrom, ruleWords } from './ruleWords'

/** The words a guess is named by under its field: where it came from. */
function sourceWords(source: GuessSource, text: string, ruleText: (id: string) => string): string {
  switch (source.kind) {
    case 'rule':
    case 'identifier':
      return ruleText(source.rule_id)
    case 'examples': {
      const n = source.count
      return `from ${n} earlier “${text}” ${n === 1 ? 'line' : 'lines'}${source.streak ? ', the last ones in a row' : ''}`
    }
    case 'merchant_name':
      return `the merchant's name matches “${text}”`
    case 'merchant_default':
      return "the merchant's usual category"
    case 'refunded':
      return 'the payment it gives back'
    case 'journey':
      return 'the journey under way'
    case 'typed_row':
      return 'a row of yours at the same time'
    case 'coordinates':
      return 'where the payment was made'
    case 'statement':
      return 'the statement'
    case 'transfer_category':
      return 'your answer for moves between your own accounts'
  }
}

/** The line of the review that holds `ref` (a line combined or merged into another is shown in that one). */
function reviewLineOf(ref: string): ReviewLine | null {
  const review = useImportStore().review
  if (review === null) return null
  return (
    review.lines.find((l) => l.ref === ref) ??
    review.lines.find((l) => l.refs.includes(ref) || l.merged.includes(ref)) ??
    null
  )
}

/** The dialog's line for the review line that holds `ref`; null when no line holds it, or it has no transaction to edit. */
export function dialogLineOf(ref: string): ImportDialogLine | null {
  const store = useImportStore()
  const review = store.review
  const line = reviewLineOf(ref)
  if (review === null || line === null) return null

  const staged = store.staged
  const own = staged.find((l) => l.ref === line.ref)
  const edit = own?.choice?.edit
  // What Pavel kept, else what the line would make (or, for a line that adds to a row, the row as it would be).
  const input: TransactionCreateInput | null = edit?.input ?? line.preview
  if (input === null) return null

  const accounts = useAccountsStore()
  const tags = useTagsStore()
  const names = namingFrom(accounts.byId, tags.byId)
  const ruleText = (id: string) => {
    const rule = store.rules.find((r) => r.id === id)
    return rule === undefined ? 'a rule' : `rule: ${ruleWords(rule, names)}`
  }
  const text = own?.line.text ?? ''
  const guess = line.guess

  const hints: ImportHints = {}
  const merchant = guess?.merchant
  if (merchant && merchant.value !== null) {
    hints.merchant = {
      text: sourceWords(merchant.source, text, ruleText),
      guessed: true,
      value: merchant.value,
    }
  }
  // An `examples` source that found nothing (count 0) names no category: a field with no guess.
  const category = guess?.category
  const found =
    category !== null &&
    category !== undefined &&
    category.value !== null &&
    !(category.source.kind === 'examples' && category.source.count === 0)
  if (found) {
    hints.category = {
      text: sourceWords(category.source, text, ruleText),
      guessed: true,
      value: category.value,
    }
  } else if (line.missing.includes('category')) {
    hints.category = {
      text: 'Nothing found to go by: pick a category',
      guessed: false,
      value: null,
    }
  }
  const other = guess?.other_account
  if (other && other.value !== null) {
    hints.account = {
      text: sourceWords(other.source, text, ruleText),
      guessed: true,
      value: other.value,
    }
  }
  if (line.missing.includes('rate')) {
    hints.amount = { text: line.why, guessed: false, value: null }
  }
  if (guess !== null && guess.zone.value !== deviceZone()) {
    hints.when = {
      text: `Time in ${guess.zone.value}: ${sourceWords(guess.zone.source, text, ruleText)}`,
      guessed: false,
      value: guess.zone.value,
    }
  }

  // The tags the dialog names by name: the edit's own, and the ones the import has staged to make
  // ("To sort", a merchant the text names), which the store does not hand out: a tag the tags
  // store does not know is one of those, by what it stands for.
  const taken = new Set<ShortId>((edit?.newTags ?? []).map((t) => t.id))
  const stagedTag = (id: ShortId, kind: 'category' | 'merchant', name: string): NewTagInput[] =>
    tags.byId.has(id) || taken.has(id)
      ? []
      : [{ id, input: { kind, name, parent_id: null, ...newTagLook(kind) } }]
  const made: NewTagInput[] = [
    ...(edit?.newTags ?? []),
    ...input.categories.flatMap((c) => stagedTag(c.category_id, 'category', TO_SORT)),
    ...(input.merchant_id
      ? stagedTag(input.merchant_id, 'merchant', guess?.new_merchant ?? text)
      : []),
  ]

  const newTags = [...new Map(made.map((t) => [t.id, t])).values()]

  const raw = [line.ref, ...line.refs, ...line.merged]
    .filter((r, i, all) => all.indexOf(r) === i)
    .map((r) => staged.find((l) => l.ref === r)?.line)
    .filter((l) => l !== undefined)
    .map((l) => {
      const cells = Object.values(l.raw).filter((v) => v !== '')
      return cells.length > 0 ? cells.join(' · ') : l.text
    })
    .join('\n')

  const sameText =
    line.key === null
      ? 0
      : review.lines.filter(
          (l) =>
            l.ref !== line.ref &&
            l.key?.text_match === line.key!.text_match &&
            l.group !== 'seen' &&
            l.group !== 'dropped',
        ).length

  return {
    ref: line.ref,
    input,
    newTags,
    hints,
    raw,
    sameText,
    textLabel: text,
    accountLabel:
      line.account_id === null
        ? 'No account'
        : (accounts.byId.get(line.account_id)?.name ?? 'Account'),
    newMerchant: guess?.new_merchant ?? null,
  }
}
