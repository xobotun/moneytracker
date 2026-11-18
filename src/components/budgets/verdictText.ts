import type { BudgetPeriodView } from '@/budgets/engine'
import { isTarget, periodVerdict, type PeriodVerdictKind } from '@/budgets/gauge'
import { moneyAmount, type MoneyAmount } from '@/db/MoneyAmount'
import { usualDecimals } from '@/format/currency'
import { gaugeInputOf, gaugeModel, GAUGE_COLOURS, type GaugeTone } from './gaugeModel'
import type { NotePart } from './budgetForm'

/** Where the verdict is written: the budget page, a history row, a side list. */
export type VerdictMode = 'page' | 'history' | 'side'

/** Words before and after the amount (null amount: the words alone) per kind and mode. */
const WORDS: Record<PeriodVerdictKind, Record<VerdictMode, [string, string]>> = {
  available: { page: ['Available ', ''], history: ['within, ', ' left'], side: ['', ' left'] },
  overspent: { page: ['Overspent ', ''], history: ['over by ', ''], side: ['over by ', ''] },
  to_reach: {
    page: ['Still to reach ', ''],
    history: ['short by ', ''],
    side: ['', ' to reach'],
  },
  reached: { page: ['Target reached', ''], history: ['reached', ''], side: ['reached', ''] },
  none: { page: ['No number yet', ''], history: ['no number', ''], side: ['no number', ''] },
}

/** A number of the budget's currency as an amount a note can show. */
function amountOf(value: number, currency: string): MoneyAmount {
  const scale = usualDecimals(currency)
  return moneyAmount(Math.round(value * 10 ** scale), scale, currency)
}

/**
 * The verdict as words and an amount (NotePart, so Hide amounts holds), with
 * the gauge's tone and its text class. The amount carries the relation (≈ or
 * a bound) of the total it is computed from when that total is not exact:
 * Received so far for "still to reach", else by the end. An envelope (flow
 * 'nothing') in `side` mode reads "holds N", ≈ when a rate is missing.
 */
export function verdictParts(
  view: BudgetPeriodView,
  today: string,
  thresholds: readonly number[],
  mode: VerdictMode,
): { parts: NotePart[]; tone: GaugeTone; toneClass: string } {
  const { tone } = gaugeModel(view, today, thresholds)
  const currency = view.settings.currency
  if (view.settings.flow === 'nothing' && mode === 'side') {
    const toneClass = GAUGE_COLOURS.spent[tone]
    // What it holds is the ledger's available: approximate when a rate was missing there.
    const held = view.available_missing_rates.length > 0 ? '≈ ' : ''
    return {
      parts: [`holds ${held}`, amountOf(view.ledger.available, currency)],
      tone,
      toneClass,
    }
  }
  const target = isTarget(view.settings)
  const { kind, amount } = periodVerdict(gaugeInputOf(view), view.spent.value, target)
  // An income or saving budget set to at most reads as a target, but the gauge's tone follows the limit kind: its words decide.
  const shownTone: GaugeTone =
    target && view.settings.limit_kind === 'at_most'
      ? kind === 'reached'
        ? 'reached'
        : 'neutral'
      : tone
  const toneClass = GAUGE_COLOURS.spent[shownTone]
  // The relation comes from the total the amount is computed from: Received so far
  // for "still to reach", else the by-the-end total the ledger's result follows.
  const source = kind === 'to_reach' ? view.spent : view.by_end
  const relation = source.exact === null ? `${source.relation} ` : ''
  const [before, after] = WORDS[kind][mode]
  if (amount === null) return { parts: [before], tone: shownTone, toneClass }
  const parts: NotePart[] = [`${before}${relation}`, amountOf(amount, currency)]
  if (after !== '') parts.push(after)
  return { parts, tone: shownTone, toneClass }
}
