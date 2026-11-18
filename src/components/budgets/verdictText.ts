import type { BudgetPeriodView } from '@/budgets/engine'
import { periodVerdict, type PeriodVerdictKind } from '@/budgets/gauge'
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
 * the gauge's tone and its text class. The amount carries the by-the-end
 * total's relation (≈ or a bound) when that total is not exact. An envelope
 * (flow 'nothing') in `side` mode reads "holds N".
 */
export function verdictParts(
  view: BudgetPeriodView,
  today: string,
  thresholds: readonly number[],
  mode: VerdictMode,
): { parts: NotePart[]; tone: GaugeTone; toneClass: string } {
  const { tone } = gaugeModel(view, today, thresholds)
  const toneClass = GAUGE_COLOURS.spent[tone]
  const currency = view.settings.currency
  const relation = view.by_end.exact === null ? `${view.by_end.relation} ` : ''
  if (view.settings.flow === 'nothing' && mode === 'side') {
    const value = view.ledger.available
    return { parts: [`holds ${relation}`, amountOf(value, currency)], tone, toneClass }
  }
  const { kind, amount } = periodVerdict(gaugeInputOf(view), view.spent.value)
  const [before, after] = WORDS[kind][mode]
  if (amount === null) return { parts: [before], tone, toneClass }
  const parts: NotePart[] = [`${before}${relation}`, amountOf(amount, currency)]
  if (after !== '') parts.push(after)
  return { parts, tone, toneClass }
}
