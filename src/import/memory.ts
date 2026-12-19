import type { MoneyAmount } from '../db/MoneyAmount'
import type { ShortId } from '../db/shortId'
import type { UUID } from '../db/uuid'
import type {
  Account,
  ImportLine,
  ImportRule,
  ImportRulePattern,
  Tag,
  TagDetailValues,
  Transaction,
} from '../db/types'
import type { ImportExample } from '../db/repositories/ImportLinesRepository'
import { mergedNamesByTag } from '../tags/otherNames'
import { merchantText, textMatch } from './textMatch'
import type { Tolerances } from './tolerances'
import type { Guess, Guessed, GuessSource, LineKind } from './types'

/** What the memory needs to know of a line. */
export interface MemoryLine {
  ref: string
  source: string
  account_id: ShortId
  kind: LineKind
  amount: MoneyAmount
  text: string
  text_match: string
  at: Date
  reference: string | null
}

export interface MemoryContext {
  rules: readonly ImportRule[]
  examples: readonly ImportExample[]
  tags: readonly Tag[]
  details: ReadonlyMap<ShortId, TagDetailValues>
  accounts: readonly Account[]
  refundable: readonly Transaction[]
  /**
   * The transactions of every live exception line (STAGE-04.18), whatever the examples hold: none
   * of them is the payment a refund gives back. Absent: none known beyond the examples.
   */
  excepted?: ReadonlySet<UUID>
  tolerances: Tolerances
}

type StepContext = Omit<MemoryContext, 'examples' | 'refundable' | 'excepted'>

const DAY_MS = 86_400_000

// ---- shared helpers ----

/** The first tag of each id (what `find` gives), once per tags list: a list is never changed after it is made. */
const tagMaps = new WeakMap<readonly Tag[], Map<ShortId, Tag>>()
function tagById(tags: readonly Tag[], id: ShortId): Tag | undefined {
  let map = tagMaps.get(tags)
  if (!map) {
    map = new Map()
    for (const t of tags) if (!map.has(t.id)) map.set(t.id, t)
    tagMaps.set(tags, map)
  }
  return map.get(id)
}
const accountMaps = new WeakMap<readonly Account[], Map<ShortId, Account>>()
function accountById(accounts: readonly Account[], id: ShortId): Account | undefined {
  let map = accountMaps.get(accounts)
  if (!map) {
    map = new Map()
    for (const a of accounts) if (!map.has(a.id)) map.set(a.id, a)
    accountMaps.set(accounts, map)
  }
  return map.get(id)
}

function liveTag(tags: readonly Tag[], id: ShortId, kind: Tag['kind']): boolean {
  const tag = tagById(tags, id)
  return !!tag && tag.kind === kind && tag.deleted_at_utc === null
}
/**
 * A tag the examples may vote for: live and not archived. Rule outcomes and a merchant's default
 * category keep using `liveTag`, which accepts an archived tag (a rule names it on purpose).
 */
function votableTag(tags: readonly Tag[], id: ShortId, kind: Tag['kind']): boolean {
  const tag = tagById(tags, id)
  return !!tag && tag.kind === kind && tag.deleted_at_utc === null && tag.archived_at_utc === null
}
function liveAccount(accounts: readonly Account[], id: ShortId): boolean {
  const account = accountById(accounts, id)
  return !!account && account.deleted_at_utc === null
}
function sign(amount: MoneyAmount): number {
  return Math.sign(amount.value)
}
function number(amount: MoneyAmount): number {
  return amount.value / 10 ** amount.scale
}
function sameAmount(a: MoneyAmount, b: MoneyAmount): boolean {
  return a.currency === b.currency && a.value * 10 ** b.scale === b.value * 10 ** a.scale
}
function noSource(): GuessSource {
  // Nothing was found to go on: an examples source with no examples.
  return { kind: 'examples', count: 0, agreeing: 0, streak: false, line_ids: [] }
}

// ---- rules ----

interface TextRule {
  rule: ImportRule
  key: number[]
}

interface TextRuleEntry {
  rule: ImportRule
  pattern: Extract<ImportRulePattern, { type: 'text' }>
  text: string
}
// The live text rules with their normalised text, once per context object (one review pass).
const ruleIndexes = new WeakMap<StepContext, TextRuleEntry[]>()
function textRules(ctx: StepContext): TextRuleEntry[] {
  const known = ruleIndexes.get(ctx)
  if (known) return known
  const entries: TextRuleEntry[] = []
  for (const rule of ctx.rules) {
    const pattern = rule.pattern
    if (rule.deleted_at_utc !== null || pattern.type !== 'text') continue
    const text = textMatch(pattern.text)
    if (!text) continue
    entries.push({ rule, pattern, text })
  }
  ruleIndexes.set(ctx, entries)
  return entries
}

/** The live text rules that match the line and whose accounts and tags are live, most specific first. */
function matchingRules(line: MemoryLine, ctx: StepContext): ImportRule[] {
  const found: TextRule[] = []
  for (const { rule, pattern, text } of textRules(ctx)) {
    if (rule.source !== null && rule.source !== line.source) continue
    if (rule.account_id !== null && rule.account_id !== line.account_id) continue
    if (pattern.kind !== null && pattern.kind !== line.kind) continue
    if (pattern.sign !== null && pattern.sign !== sign(line.amount)) continue
    const equal = line.text_match === text
    if (!equal && !(pattern.prefix && line.text_match.startsWith(text))) continue
    const out = rule.outcome
    // A rule for an account or to ignore gives nothing a line's guess needs.
    if (
      out.merchant_id === undefined &&
      out.category_id === undefined &&
      out.other_account_id === undefined
    )
      continue
    if (out.merchant_id && !liveTag(ctx.tags, out.merchant_id, 'merchant')) continue
    if (out.category_id && !liveTag(ctx.tags, out.category_id, 'category')) continue
    if (out.other_account_id && !liveAccount(ctx.accounts, out.other_account_id)) continue
    if (rule.account_id !== null && !liveAccount(ctx.accounts, rule.account_id)) continue
    found.push({
      rule,
      key: [
        equal ? 1 : 0,
        rule.account_id !== null ? 1 : 0,
        rule.source !== null ? 1 : 0,
        pattern.kind !== null ? 1 : 0,
        pattern.sign !== null ? 1 : 0,
        text.length,
        rule.updated_at_utc.getTime(),
      ],
    })
  }
  found.sort((a, b) => {
    for (let i = 0; i < a.key.length; i++) if (a.key[i] !== b.key[i]) return b.key[i]! - a.key[i]!
    return a.rule.id < b.rule.id ? -1 : 1
  })
  return found.map((f) => f.rule)
}

// ---- merchant names ----

/** A name that finds a merchant, with how close to its own name it is (0 name, 1 synonym, 2 retired or merged). */
interface NameEntry {
  id: ShortId
  text: string
  rank: number
}
// Built once per context object (one review pass), not per line: a context is never changed after it is made.
const nameIndexes = new WeakMap<StepContext, NameEntry[]>()
function merchantNames(ctx: StepContext): NameEntry[] {
  const known = nameIndexes.get(ctx)
  if (known) return known
  const index = buildNames(ctx.tags)
  nameIndexes.set(ctx, index)
  return index
}
function buildNames(tags: readonly Tag[]): NameEntry[] {
  const merged = mergedNamesByTag(tags as Tag[])
  const names: { id: ShortId; text: string; rank: number }[] = []
  for (const tag of tags) {
    if (tag.kind !== 'merchant' || tag.deleted_at_utc !== null) continue
    names.push({ id: tag.id, text: textMatch(tag.name), rank: 0 })
    for (const s of tag.synonyms) names.push({ id: tag.id, text: textMatch(s), rank: 1 })
    for (const s of [...tag.retired_names, ...(merged.get(tag.id) ?? [])])
      names.push({ id: tag.id, text: textMatch(s), rank: 2 })
  }
  return names.filter((n) => n.text !== '')
}

function merchantByName(line: MemoryLine, ctx: StepContext): ShortId | null {
  const wanted = textMatch(merchantText(line.text))
  if (!wanted) return null
  let best: { id: ShortId; rank: number } | null = null
  for (const n of merchantNames(ctx)) {
    if (n.text !== wanted) continue
    if (ctx.details.get(n.id)?.auto_match === false) continue
    if (!best || n.rank < best.rank || (n.rank === best.rank && n.id < best.id)) best = n
  }
  return best ? best.id : null
}

interface MerchantStep {
  value: ShortId | null
  source: GuessSource
}

/** The merchant step: a rule, then a merchant's name. A rule can also say "no merchant" (null). */
function merchantStep(
  line: MemoryLine,
  ctx: StepContext,
  rules: readonly ImportRule[] = matchingRules(line, ctx),
): MerchantStep | null {
  for (const rule of rules) {
    if (rule.outcome.merchant_id !== undefined) {
      return { value: rule.outcome.merchant_id, source: { kind: 'rule', rule_id: rule.id } }
    }
  }
  const named = merchantByName(line, ctx)
  if (named) return { value: named, source: { kind: 'merchant_name', merchant_id: named } }
  return null
}

/** The merchant step alone: the merchant a rule gives, then the one a merchant name does. */
export function guessMerchant(line: MemoryLine, ctx: StepContext): Guessed<ShortId> | null {
  const step = merchantStep(line, ctx)
  return step && step.value !== null ? { value: step.value, source: step.source } : null
}

// ---- examples ----

interface Scored {
  example: ImportExample
  score: number
  at: number
}

/** The account-side amount of the example's transaction on the example line's account, signed. */
export function legOf(example: ImportExample): MoneyAmount | null {
  const t = example.transaction
  const account = example.line.account_id
  if (t.account_id__from === account) return { ...t.amount__from, value: -t.amount__from.value }
  if (t.account_id__to === account) return t.amount__to
  return null
}

/** What makes two lines alike (design §10): the account-side amount (signed; null when unknown), the account, the source, the kind. */
export interface AlikeLine {
  amount: MoneyAmount | null
  account_id: ShortId
  source: string
  kind: string
}

/**
 * How alike `other` is to `line` (MATCH-14.2): exactly the same amount, the same account, source,
 * line type and direction, and an amount within `nearPercent` %, each with its weight. The memory
 * weighs earlier lines by it, and the review the choices of the same text (MATCH-14.14).
 */
export function alikeness(
  line: AlikeLine & { amount: MoneyAmount },
  other: AlikeLine,
  t: Tolerances['memory'],
): number {
  let s = 0
  const w = t.alike
  const leg = other.amount
  if (leg && sameAmount(leg, line.amount)) s += w.amount
  if (other.account_id === line.account_id) s += w.account
  if (other.source === line.source) s += w.source
  if (other.kind === line.kind) s += w.kind
  if (leg && sign(leg) === sign(line.amount)) s += w.sign
  if (
    leg &&
    leg.currency === line.amount.currency &&
    Math.abs(number(leg) - number(line.amount)) <=
      (t.nearPercent / 100) * Math.abs(number(line.amount))
  )
    s += w.near
  return s
}

function score(line: MemoryLine, example: ImportExample, t: Tolerances['memory']): number {
  const { account_id, source, kind } = example.line
  return alikeness(line, { amount: legOf(example), account_id, source, kind }, t)
}

/**
 * The sample of earlier lines that decide (design §10): those with the same text, and those of
 * the merchant when it is known, whose transaction is live; the most alike, the newest `sample` by moment.
 */
function sampleOf(
  line: MemoryLine,
  examples: readonly ImportExample[],
  merchant: ShortId | null,
  t: Tolerances['memory'],
): ImportExample[] {
  const byTransaction = new Map<UUID, Scored>()
  for (const example of candidatesOf(examples, line.text_match, merchant)) {
    const at = example.line.line_at_utc.getTime()
    if (at >= line.at.getTime()) continue
    const same = example.line.text_match === line.text_match
    const ofMerchant = merchant !== null && example.transaction.merchant_id === merchant
    if (!same && !ofMerchant) continue
    // Two lines of one transaction (a CSV line and its PDF line) are one example: the newest.
    const known = byTransaction.get(example.transaction.id)
    if (known && known.at >= at) continue
    byTransaction.set(example.transaction.id, { example, score: score(line, example, t), at })
  }
  const all = [...byTransaction.values()]
  if (all.length === 0) return []
  const top = Math.max(...all.map((s) => s.score))
  return all
    .filter((s) => s.score === top)
    .sort((a, b) => a.at - b.at || (a.example.line.id < b.example.line.id ? -1 : 1))
    .slice(-t.sample)
    .map((s) => s.example)
}

/** Whether the line was kept as an exception the guesses never learn from (STAGE-04.18). */
export function isException(line: Pick<ImportLine, 'decision'>): boolean {
  return line.decision?.exception === true
}

/** The live examples (line and transaction both live), by text and by merchant, with their place in the list. */
interface ExampleIndex {
  byText: Map<string, { example: ImportExample; i: number }[]>
  byMerchant: Map<ShortId, { example: ImportExample; i: number }[]>
  /** By text, deleted ones included (the refund's same-text check never skipped them). */
  everyByText: Map<string, ImportExample[]>
  /** The transactions of exception lines (STAGE-04.18): never the payment a refund gives back. */
  excluded: Set<UUID>
}
// Once per examples list (one review pass): a list is never changed after it is made.
const exampleIndexes = new WeakMap<readonly ImportExample[], ExampleIndex>()
function exampleIndexOf(examples: readonly ImportExample[]): ExampleIndex {
  const known = exampleIndexes.get(examples)
  if (known) return known
  const byText: ExampleIndex['byText'] = new Map()
  const byMerchant: ExampleIndex['byMerchant'] = new Map()
  const everyByText: ExampleIndex['everyByText'] = new Map()
  const excluded: ExampleIndex['excluded'] = new Set()
  examples.forEach((example, i) => {
    // A line kept as an exception teaches nothing: not by text, not by merchant, not to a refund.
    if (isException(example.line)) {
      excluded.add(example.transaction.id)
      return
    }
    const every = everyByText.get(example.line.text_match)
    if (every) every.push(example)
    else everyByText.set(example.line.text_match, [example])
    if (example.line.deleted_at_utc !== null || example.transaction.deleted_at_utc !== null) return
    const text = example.line.text_match
    const entry = { example, i }
    const same = byText.get(text)
    if (same) same.push(entry)
    else byText.set(text, [entry])
    const merchant = example.transaction.merchant_id
    if (merchant) {
      const of = byMerchant.get(merchant)
      if (of) of.push(entry)
      else byMerchant.set(merchant, [entry])
    }
  })
  const index = { byText, byMerchant, everyByText, excluded }
  exampleIndexes.set(examples, index)
  return index
}
/** The live examples with this text or of this merchant, each once, in the list's order. */
function candidatesOf(
  examples: readonly ImportExample[],
  text: string,
  merchant: ShortId | null,
): ImportExample[] {
  const index = exampleIndexOf(examples)
  const a = index.byText.get(text) ?? []
  const b = merchant !== null ? (index.byMerchant.get(merchant) ?? []) : []
  const out: ImportExample[] = []
  let x = 0
  let y = 0
  while (x < a.length || y < b.length) {
    const from = y >= b.length || (x < a.length && a[x]!.i <= b[y]!.i) ? a[x++]! : b[y++]!
    // An example in both lists comes twice, one after the other.
    if (out.length > 0 && out[out.length - 1] === from.example) continue
    out.push(from.example)
  }
  return out
}

interface Decided<T> {
  value: T
  source: GuessSource
}

/** One field's decision over the sample: the newest `streak` in a row, else the weighted vote. `count` is the sample's size, which is never below `agreeing`. */
function decide<T extends string | null>(
  sample: readonly ImportExample[],
  outcome: (example: ImportExample) => { value: T } | null,
  t: Tolerances['memory'],
): Decided<T> | null {
  const outcomes: { value: T; id: UUID }[] = []
  for (const example of sample) {
    const o = outcome(example)
    if (o) outcomes.push({ value: o.value, id: example.line.id })
  }
  if (outcomes.length === 0) return null
  const count = outcomes.length
  const newest = outcomes.slice(-t.streak)
  const streak = count >= t.streak && newest.every((o) => o.value === newest[0]!.value)
  let winner: T
  if (streak) {
    winner = newest[0]!.value
  } else {
    const weights = new Map<T, { weight: number; newest: number }>()
    outcomes.forEach((o, index) => {
      const weight = t.sample - (count - 1 - index)
      const known = weights.get(o.value)
      if (known) {
        known.weight += weight
        known.newest = index
      } else weights.set(o.value, { weight, newest: index })
    })
    let best: { value: T; weight: number; newest: number } | null = null
    for (const [value, w] of weights) {
      if (!best || w.weight > best.weight || (w.weight === best.weight && w.newest > best.newest))
        best = { value, ...w }
    }
    winner = best!.value
  }
  return {
    value: winner,
    source: {
      kind: 'examples',
      count: sample.length,
      agreeing: outcomes.filter((o) => o.value === winner).length,
      streak,
      line_ids: sample.map((e) => e.line.id),
    },
  }
}

/**
 * The category of a transaction as the examples count it: its biggest part on the line's account
 * side; null when that part has no category (a transfer's, MTKR-291), never the next part's.
 */
export function mainCategory(t: Transaction): ShortId | null {
  let best: { id: ShortId | null; size: number } | null = null
  for (const part of t.categories) {
    const size = Math.abs(part.amount__from.value / 10 ** part.amount__from.scale)
    if (!best || size > best.size) best = { id: part.category_id, size }
  }
  return best ? best.id : null
}

/** The other account of a transfer: the end that is not the line's own account. */
function otherAccount(example: ImportExample): ShortId | null {
  const t = example.transaction
  const own = example.line.account_id
  if (t.account_id__from !== null && t.account_id__to !== null) {
    return t.account_id__from === own ? t.account_id__to : t.account_id__from
  }
  return null
}

// ---- refunds ----

/** The category of the payment a refund gives back (design §11.1), or null. */
function refundedCategory(
  line: MemoryLine,
  ctx: MemoryContext,
  merchant: ShortId | null,
): { category: ShortId; transaction_id: UUID } | null {
  const at = line.at.getTime()
  const sameTextTransactions = new Set(
    (exampleIndexOf(ctx.examples).everyByText.get(line.text_match) ?? []).map(
      (e) => e.transaction.id,
    ),
  )
  const fromExamples = exampleIndexOf(ctx.examples).excluded
  const excluded = { has: (id: UUID) => fromExamples.has(id) || ctx.excepted?.has(id) === true }
  const earlier = ctx.refundable
    .filter(
      (t) =>
        t.deleted_at_utc === null &&
        !excluded.has(t.id) &&
        t.account_id__from === line.account_id &&
        new Date(t.transaction_at.local).getTime() < at,
    )
    .sort(
      (a, b) =>
        new Date(b.transaction_at.local).getTime() - new Date(a.transaction_at.local).getTime(),
    )
  const live = (t: Transaction) => {
    const category = mainCategory(t)
    return category && liveTag(ctx.tags, category, 'category') ? category : null
  }
  // With the PDF, the acceptor's reference ties a refund to its payment.
  if (line.reference) {
    const byReference = earlier.find((t) => t.description__auto?.reference === line.reference)
    const category = byReference && live(byReference)
    if (byReference && category) return { category, transaction_id: byReference.id }
  }
  const within = ctx.tolerances.refundDays * DAY_MS
  for (const t of earlier) {
    if (at - new Date(t.transaction_at.local).getTime() > within) continue
    if (!sameAmount(t.amount__from, { ...line.amount, value: Math.abs(line.amount.value) }))
      continue
    const alike =
      (merchant !== null && t.merchant_id === merchant) || sameTextTransactions.has(t.id)
    if (!alike) continue
    const category = live(t)
    if (category) return { category, transaction_id: t.id }
  }
  return null
}

// ---- the guess ----

const MERCHANT_KINDS: readonly LineKind[] = ['card_payment', 'rev_payment', 'card_refund']

/**
 * What a line is (design §10): per field, rules set by hand first, then (for a refund) the
 * payment it gives back, then the examples, then merchant names and the merchant's default
 * category. Nothing found leaves the merchant and the category empty: the line is incomplete.
 */
export function guessLine(line: MemoryLine, ctx: MemoryContext): Omit<Guess, 'zone'> {
  const rules = matchingRules(line, ctx)
  const ruleFor = <K extends 'merchant_id' | 'category_id' | 'other_account_id'>(key: K) =>
    rules.find((r) => r.outcome[key] !== undefined)
  const step = merchantStep(line, ctx, rules)

  // Examples: the same text, and the lines of the merchant a rule or a name gives.
  const sample = sampleOf(line, ctx.examples, step ? step.value : null, ctx.tolerances.memory)

  // Merchant
  let merchant: Guessed<ShortId | null> = { value: null, source: noSource() }
  const ruleMerchant = ruleFor('merchant_id')
  if (ruleMerchant) {
    merchant = {
      value: ruleMerchant.outcome.merchant_id ?? null,
      source: { kind: 'rule', rule_id: ruleMerchant.id },
    }
  } else {
    const fromExamples = decide<ShortId | null>(
      sample,
      (e) => {
        const id = e.transaction.merchant_id
        if (!id) return { value: null }
        // A merchant kept out of matching abstains, as a category does (MATCH-14.5, MATCH-14.11):
        // archived, deleted or with automatic matching off, its examples cast no vote at all.
        const ok = votableTag(ctx.tags, id, 'merchant') && ctx.details.get(id)?.auto_match !== false
        return ok ? { value: id } : null
      },
      ctx.tolerances.memory,
    )
    if (fromExamples && fromExamples.value !== null) merchant = fromExamples
    else if (step && step.value !== null) merchant = { value: step.value, source: step.source }
    else if (fromExamples) merchant = fromExamples
  }

  // Category
  let category: Guessed<ShortId | null> | null = null
  const ruleCategory = ruleFor('category_id')
  if (ruleCategory) {
    category = {
      value: ruleCategory.outcome.category_id!,
      source: { kind: 'rule', rule_id: ruleCategory.id },
    }
  }
  if (!category && line.kind === 'card_refund') {
    const refunded = refundedCategory(line, ctx, merchant.value)
    if (refunded)
      category = {
        value: refunded.category,
        source: { kind: 'refunded', transaction_id: refunded.transaction_id },
      }
  }
  if (!category) {
    // A transaction whose biggest part has no category (a move between Pavel's own accounts,
    // MTKR-291) votes for none (MATCH-08.5); a deleted or archived category casts no vote
    // (MATCH-14.5), nor does a transaction with no part at all.
    const fromExamples = decide<ShortId | null>(
      sample,
      (e) => {
        if (e.transaction.categories.length === 0) return null
        const id = mainCategory(e.transaction)
        if (id === null) return { value: null }
        return votableTag(ctx.tags, id, 'category') ? { value: id } : null
      },
      ctx.tolerances.memory,
    )
    if (fromExamples) category = { value: fromExamples.value, source: fromExamples.source }
  }
  // A vote for none is the examples' answer: no merchant's default replaces it.
  if (!category && merchant.value !== null) {
    const fallback = ctx.details.get(merchant.value)?.default_category_id ?? null
    if (fallback && liveTag(ctx.tags, fallback, 'category'))
      category = {
        value: fallback,
        source: { kind: 'merchant_default', merchant_id: merchant.value },
      }
  }

  // Other account
  let other: Guessed<ShortId | null> = { value: null, source: noSource() }
  const ruleOther = ruleFor('other_account_id')
  if (ruleOther) {
    other = {
      value: ruleOther.outcome.other_account_id!,
      source: { kind: 'rule', rule_id: ruleOther.id },
    }
  } else {
    const fromExamples = decide<ShortId | null>(
      sample,
      (e) => {
        const id = otherAccount(e)
        // An example whose other side is this line's own account (its line recorded on the far
        // side of a transfer, MATCH-12.17) tells nothing of where this line's money went: it
        // abstains, so a line is never guessed a transfer to its own account (MATCH-12.19).
        if (id === line.account_id) return null
        return { value: id && liveAccount(ctx.accounts, id) ? id : null }
      },
      ctx.tolerances.memory,
    )
    if (fromExamples) other = fromExamples
  }

  // A new merchant is offered for a shop no merchant's name, other name or rule gives.
  let newMerchant: string | null = null
  if (
    merchant.value === null &&
    merchant.source.kind !== 'rule' &&
    MERCHANT_KINDS.includes(line.kind)
  ) {
    const text = merchantText(line.text)
    const wanted = textMatch(text)
    if (text && wanted && !merchantNames(ctx).some((n) => n.text === wanted)) newMerchant = text
  }

  return { merchant, category, other_account: other, new_merchant: newMerchant }
}
