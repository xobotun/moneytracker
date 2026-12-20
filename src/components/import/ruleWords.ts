import type { ShortId } from '@/db/shortId'
import type { ImportRuleInput } from '@/db/repositories/ImportRulesRepository'
import type { ImportRule, Tag } from '@/db/types'
import { ML_WORDS } from '@/import/moneylover/words'
import { pathLabel, tagPath } from '@/tags/tree'

// An import rule in words (design §6.2), for the rules list on the Import page.

/** What a rule's words need to name the ids it holds. */
export interface RuleNaming {
  account(id: ShortId): string
  tag(id: ShortId): string
}

/** Names from the stores' maps; an id the stores no longer know is said as unknown. */
export function namingFrom(
  accounts: ReadonlyMap<ShortId, { name: string }>,
  tags: ReadonlyMap<ShortId, Tag>,
): RuleNaming {
  return {
    account: (id) => accounts.get(id)?.name ?? 'an unknown account',
    tag: (id) => {
      const tag = tags.get(id)
      return tag === undefined ? 'an unknown tag' : pathLabel(tagPath(tag, tags))
    },
  }
}

const SOURCES: Record<string, string> = {
  // A part rule kept for Revolut's CSV and account PDF together (`ruleKeyOf`, MTKR-324).
  revolut: 'Revolut',
  'revolut-csv': 'Revolut CSV',
  'revolut-pdf': 'Revolut PDF',
  'revolut-savings-pdf': 'Revolut savings statement',
  'moneylover-csv': 'MoneyLover',
}
export const sourceName = (source: string): string => SOURCES[source] ?? source

/** `Revolut · Current · EUR` (a rule for the CSV and the PDF), `Revolut CSV · Current · EUR` (one kept for the CSV before), or, with a pocket, `Revolut · Savings · "Rainy day"`. */
function partWords(part: string): string {
  const [source = '', product = '', currency = '', pocket = ''] = part.split('|')
  const last = pocket !== '' ? `"${pocket}"` : currency
  return [sourceName(source), product, last].filter((s) => s !== '').join(' · ')
}

/** Whether an identifier is a masked card (`****5678`) rather than an IBAN. */
export const isMaskedCard = (identifier: string): boolean => identifier.includes('*')

/**
 * What the rule matches, in words. A part rule kept from a CSV alone names the Current account it
 * was kept with as its statement (`pattern.via`, MTKR-330, STMT-03.22), so two holders' rules for
 * one pocket read apart: `Revolut · Deposit · "Rainy day" · Revolut EUR's statement`.
 */
export function matchWords(rule: ImportRuleInput, names: RuleNaming): string {
  const p = rule.pattern
  switch (p.type) {
    case 'part':
      return p.via === undefined
        ? partWords(p.part)
        : `${partWords(p.part)} · ${names.account(p.via)}'s statement`
    case 'text': {
      const text = p.prefix ? `Starting with "${p.text}"` : `"${p.text}"`
      const sign = p.sign === 1 ? ' (income)' : p.sign === -1 ? ' (expense)' : ''
      const where =
        rule.account_id !== null
          ? ` on ${names.account(rule.account_id)}`
          : rule.source !== null
            ? ` in ${sourceName(rule.source)}`
            : ''
      return `${text}${sign}${where}`
    }
    case 'identifier':
      return isMaskedCard(p.identifier)
        ? `Card ${p.identifier}`
        : `IBAN ${p.identifier.replace(/(.{4})(?=.)/g, '$1 ')}`
    case 'cash':
      return `ATM withdrawals in ${p.currency}`
    case 'fee':
      return 'Fees'
    case 'tax':
      return 'Fee on interest (tax withheld)'
    case 'card':
      return `Top-ups from card ${p.card}`
    case 'ml_category':
      return `MoneyLover category "${p.name}"`
  }
}

/** What the rule gives, in words. */
export function outcomeWords(rule: ImportRuleInput, names: RuleNaming): string {
  const o = rule.outcome
  if (o.ignore) return 'ignored'
  const parts: string[] = []
  if (o.account_id) {
    // A MoneyLover part rule says its mode: `Wallet (Add)`.
    const account = names.account(o.account_id)
    parts.push(o.mode === undefined ? account : `${account} (${ML_WORDS[o.mode]})`)
  }
  if (o.merchant_id) parts.push(names.tag(o.merchant_id))
  if (o.category_id) parts.push(names.tag(o.category_id))
  if (o.other_account_id) parts.push(`transfer with ${names.account(o.other_account_id)}`)
  if (parts.length === 0 && rule.pattern.type === 'ml_category') return 'no category'
  return parts.length > 0 ? parts.join(' · ') : 'nothing set'
}

/** The whole rule: `Card ****5678 → idbank AMD`. */
export function ruleWords(rule: ImportRule | ImportRuleInput, names: RuleNaming): string {
  return `${matchWords(rule, names)} → ${outcomeWords(rule, names)}`
}
