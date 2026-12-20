// The transaction dialog's view of a line of the import's review (page plan, Task P6): the line's
// kept edit, else its preview, with what each field was guessed from, the bank's raw line and the
// merchant its text names.
import type { ShortId } from '@/db/shortId'
import { deviceZone } from '@/db/SyncedSettingKey'
import { formatShortDate } from '@/format/date'
import { zoneName } from '@/format/zoneName'
import { todayLocal } from '@/money/dates'
import type { NewTagInput, TransactionCreateInput } from '@/db/repositories/TransactionsRepository'
import { sumMoney } from '@/db/MoneyAmount'
import { FEE_STAND_IN, feeSlotOf, keptEditFor } from '@/import/keptEdit'
import { accountSide, feeOf } from '@/import/revolutPlan'
import { REOPENED_HINT, questionsFor, waitingForWords, waitingPartName } from '@/import/review'
import type { GuessSource, ParsedLine, ReviewLine } from '@/import/types'
import { useAccountsStore } from '@/stores/accounts'
import { useImportStore } from '@/stores/importReview'
import { useTagsStore } from '@/stores/tags'
import type { ImportDialogLine, ImportHints } from '@/views/useTransactionDialog'
import { fileLabels, filePeriods } from './fileLabels'
import { MONEYLOVER_ROW, moneyLoverRowFields } from './waitWords'
import { cashCurrency } from './selection'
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
    case 'staged_choice':
      return `from your choice on the “${text}” line of ${formatShortDate(source.day, todayLocal())}`
  }
}

/**
 * What the dialog fills once the far side of `line`'s transfer between currencies is typed, the
 * review having no rate for it (`ImportDialogLine.noRate`): the side, the fee part among the
 * parts of `input`, and, for money coming in, the fee over what was paid (MATCH-07.10).
 */
function noRateOf(
  line: ReviewLine,
  input: TransactionCreateInput,
  parsed: ParsedLine | null,
  feeAnswer: ShortId | null,
): ImportDialogLine['noRate'] {
  if (!line.missing.includes('rate') || parsed === null || line.account_id === null)
    return undefined
  if (input.account_id__from === null || input.account_id__to === null) return undefined
  const side = input.account_id__from === line.account_id ? ('to' as const) : ('from' as const)
  const fee = feeOf(parsed)
  const feeId =
    fee.value === 0
      ? null
      : ([feeAnswer, FEE_STAND_IN.fee].find(
          (id) => id !== null && input.categories.some((c) => c.category_id === id),
        ) ?? null)
  const paid = sumMoney([accountSide(parsed), fee], fee.currency)
  const share = side === 'from' && feeId !== null ? { fee, of: paid } : null
  return { side, feeId, share }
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
export function dialogLineOf(
  ref: string,
  where: 'review' | 'result' = 'review',
): ImportDialogLine | null {
  const store = useImportStore()
  const review = store.review
  const line = reviewLineOf(ref)
  if (review === null || line === null) return null

  // A MoneyLover export's lines are staged apart from the bank's (`moneyloverStaged`).
  const staged = [...store.staged, ...store.moneyloverStaged]
  const own = staged.find((l) => l.ref === line.ref)
  // Pavel's kept edit, when made for exactly this line's lines (`keptEditFor`): its new tags.
  const edit = keptEditFor(own?.choice ?? null, line.ref, line.refs)
  // What Pavel kept, else what the line would write as one of its own (the store's `draftInputOf`).
  const input: TransactionCreateInput | null = store.draftInputOf(line.ref)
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
  const noRate = noRateOf(line, input, own?.line ?? null, store.answers.fee)
  // The line's fee and interest-fee parts: in the answers' categories, or under their stand-ins.
  const feeIds = [store.answers.fee, store.answers.tax, FEE_STAND_IN.fee, FEE_STAND_IN.tax].filter(
    (id): id is ShortId => id !== null && input.categories.some((c) => c.category_id === id),
  )

  // A fee part waiting on its question is a part of its own under its stand-in (MTKR-312): named,
  // drawn as no answer, its hint naming the question.
  const waiting = input.categories.flatMap((c) => {
    const slot = c.category_id === null ? null : feeSlotOf(c.category_id)
    if (slot === null || c.category_id === null) return []
    const hint = waitingForWords([{ kind: slot }], where)
    return [{ id: c.category_id, slot, name: waitingPartName(slot), hint }]
  })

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
  } else if (waiting.length > 0 && input.categories.length === 1) {
    // The whole line is the fee part (a Charge): it opens with no category, the question named.
    hints.category = { text: waiting[0]!.hint, guessed: false, value: null }
  }
  const other = guess?.other_account
  if (other && other.value !== null) {
    hints.account = {
      text: sourceWords(other.source, text, ruleText),
      guessed: true,
      value: other.value,
    }
  }
  // What the line lacks that the dialog cannot give: the far side's rate, an account, in the
  // review's own words; else the first-time questions above the review it waits for (the cash
  // account of a withdrawal, the fee's or the tax's category, STAGE-07.8), which no
  // edit here answers. Said under the amount.
  const waitsFor = waitingForWords(
    questionsFor(line.missing, cashCurrency(line, new Map(staged.map((s) => [s.ref, s]))) ?? ''),
    where,
  )
  const reopen = line.missing.find((m) => m === 'fee_part' || m === 'fee_fit')
  if (line.missing.some((m) => m === 'rate' || m === 'account')) {
    hints.amount = { text: line.why, guessed: false, value: null }
  } else if (reopen !== undefined) {
    hints.amount = { text: REOPENED_HINT[reopen], guessed: false, value: null }
  } else if (waitsFor !== '') {
    hints.amount = { text: waitsFor, guessed: false, value: null }
  }
  if (guess !== null && guess.zone.value !== deviceZone()) {
    hints.when = {
      text: `Time in ${zoneName(guess.zone.value)}: ${sourceWords(guess.zone.source, text, ruleText)}`,
      guessed: false,
      value: guess.zone.value,
    }
  }

  // The tags the import staged to make (a merchant the text names) are in the commit's
  // pool already: the dialog names them, and never puts them into the edit it keeps.
  const used = new Set<ShortId>([
    ...input.categories.flatMap((c) => (c.category_id === null ? [] : [c.category_id])),
    ...(input.merchant_id ? [input.merchant_id] : []),
  ])
  // Every merchant the import staged is offered in the merchant picker, used here or not (MTKR-349,
  // STAGE-04.19); a staged category only where this line uses it.
  const stagedTags = store.newTags
    .filter((t) => used.has(t.id) || t.kind === 'merchant')
    .map((t) => ({ ...t }))
  // A line with no edit of its own may follow another line's choice (MATCH-14.12), which can name
  // a tag that choice makes: the dialog names it, and keeps it with this line's edit too.
  const followed = new Map<string, NewTagInput>()
  if (edit === undefined) {
    for (const l of staged)
      for (const t of l.choice?.edit?.newTags ?? [])
        if (used.has(t.id) && !followed.has(t.id)) followed.set(t.id, t)
  }
  const newTags = edit?.newTags ?? [...followed.values()]
  // The merchants other lines' kept edits make, offered here too: picking one makes it with this
  // line's edit as well, and one tag per id is made at Import.
  // One offer per name (the key the Create merchant box dedupes by), also against the ones held.
  const nameKey = (name: string) => name.trim().toLowerCase()
  const held = new Set<string>([...newTags.map((t) => t.id), ...stagedTags.map((t) => t.id)])
  const heldNames = new Set<string>(
    [...newTags.map((t) => t.input), ...stagedTags]
      .filter((t) => t.kind === 'merchant')
      .map((t) => nameKey(t.name)),
  )
  const offeredTags: { id: ShortId; kind: 'merchant'; name: string }[] = []
  for (const l of staged)
    for (const t of l.choice?.edit?.newTags ?? [])
      if (t.input.kind === 'merchant' && !held.has(t.id) && !heldNames.has(nameKey(t.input.name))) {
        held.add(t.id)
        heldNames.add(nameKey(t.input.name))
        offeredTags.push({ id: t.id, kind: 'merchant', name: t.input.name })
      }
  const heldRefs = [line.ref, ...line.refs, ...line.merged].filter(
    (r, i, all) => all.indexOf(r) === i,
  )
  // The first line of the group a PDF's row is behind (a CSV line linked to a PDF line shows the PDF's).
  const pdfOf = heldRefs
    .map((r) => staged.find((l) => l.ref === r))
    .find((l) => l?.line.pdf?.area != null)
  const crop =
    pdfOf?.line.pdf?.area == null ? null : { fileId: pdfOf.file_id, area: pdfOf.line.pdf.area }

  const rawOf = (l: { raw: Record<string, string>; text: string }) => {
    const cells = Object.values(l.raw).filter((v) => v !== '')
    return cells.length > 0 ? cells.join(' · ') : l.text
  }
  const heldLines = heldRefs
    .map((r) => staged.find((l) => l.ref === r))
    .filter((l) => l !== undefined)
  // A MoneyLover line shows its nine fields under "MoneyLover's row", a group's rows one after
  // the other, in place of the bank's line (MLOVER-07.3).
  const isMoneyLover = line.ml !== undefined
  const raw = isMoneyLover
    ? heldLines.map((l) => moneyLoverRowFields(l.line.raw)).join('\n\n')
    : heldLines.map((l) => rawOf(l.line)).join('\n')
  // With several files staged, each source of the line names its file and part, with its own PDF
  // crop when it has an area; on a transfer it also says which side it is (STAGE-04.17).
  const isTransfer = input.account_id__from !== null && input.account_id__to !== null
  const labels = store.files.length < 2 ? null : fileLabels(store.files, filePeriods(staged))
  const sources =
    store.files.length < 2 || isMoneyLover
      ? null
      : heldLines.map((l) => {
          const label = labels?.get(l.file_id)
          const area = l.line.pdf?.area
          return {
            file: label?.short ?? 'Unknown file',
            title: label?.full ?? 'Unknown file',
            part: l.line.pocket === null ? l.line.product : `${l.line.product} "${l.line.pocket}"`,
            side: isTransfer
              ? accountSide(l.line).value > 0
                ? ('in' as const)
                : ('out' as const)
              : null,
            raw: rawOf(l.line),
            crop: area == null ? null : { fileId: l.file_id, area },
          }
        })
  if (isTransfer && sources !== null) {
    // Money out first, each side in the order the lines are held.
    sources.sort((a, b) => (a.side === b.side ? 0 : a.side === 'out' ? -1 : 1))
  }

  return {
    ref: line.ref,
    input,
    newTags,
    stagedTags,
    offeredTags,
    ...(waiting.length > 0 ? { waiting } : {}),
    ...(noRate === undefined ? {} : { noRate }),
    ...(feeIds.length > 0 ? { feeIds } : {}),
    feeSlots: store.feeSlotsOf(line.ref),
    hints,
    ...(edit?.exception === true ? { exception: true } : {}),
    raw,
    ...(isMoneyLover ? { rawTitle: MONEYLOVER_ROW, noRule: true as const } : {}),
    crop,
    followers: (kept) => store.followersOf(line.ref, kept),
    ruleNames: (kept) => {
      const given = store.ruleGivenBy(kept)
      const nameOf = (id: ShortId | null) =>
        id === null
          ? null
          : (kept.newTags.find((t) => t.id === id)?.input.name ??
            store.newTags.find((t) => t.id === id)?.name ??
            tags.byId.get(id)?.name ??
            null)
      return { merchant: nameOf(given.merchant), category: nameOf(given.category) }
    },
    sources,
    textLabel: text,
    accountLabel:
      line.account_id === null
        ? 'No account'
        : (accounts.byId.get(line.account_id)?.name ?? 'Account'),
    newMerchant: guess?.new_merchant ?? null,
    // The grouping this opening is made on, for every press in it (`MadeOn`).
    madeOn: store.madeOn(line.ref),
  }
}
