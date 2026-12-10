import type { BudgetPeriodView } from '@/budgets/engine'
import { periodVerdict, wordsReading, type PeriodVerdictKind } from '@/budgets/gauge'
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
  room_left: { page: ['Room left ', ''], history: ['within, ', ' left'], side: ['', ' left'] },
  over_cap: {
    page: ['Over the cap by ', ''],
    history: ['over the cap by ', ''],
    side: ['over the cap by ', ''],
  },
  to_spend: {
    page: ['Still to spend ', ''],
    history: ['short by ', ''],
    side: ['', ' to spend'],
  },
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
 * What a period has available to give, as the From line of the Move dialog reads it (and the
 * Move dialog's note compares with): a spending cap's or an income cap's signed ledger `result`
 * (negative once over), an envelope's `ledger.available` ("holds N"); null for an at-least budget
 * (its gauge says "still to reach" / "still to spend", no available figure) and for a period with
 * no number (`by_end` null). Signed: the caller floors it, after adding any amount of its own.
 */
export function availableToGive(view: BudgetPeriodView): number | null {
  if (view.settings.flow === 'nothing') return view.ledger.available
  if (view.by_end.value === null) return null
  const reading = wordsReading(view.settings)
  return reading === 'spend_cap' || reading === 'cap' ? view.ledger.result : null
}

/**
 * The verdict as words and an amount (NotePart, so Hide amounts holds), with
 * the gauge's tone and its text class (red over a cap). The amount carries the relation (≈ or
 * a bound) of the total it is computed from when that total is not exact:
 * Received so far for "still to reach" (spent so far for "still to spend"), else by the end. An envelope (flow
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
      parts: [`holds ${held}`, amountOf(availableToGive(view) ?? view.ledger.available, currency)],
      tone,
      toneClass,
    }
  }
  const { kind, amount } = periodVerdict(
    gaugeInputOf(view),
    view.spent.value,
    wordsReading(view.settings),
  )
  // The tone follows the limit kind (the engine's), the words follow the flow too. Over a cap
  // the words are red (design §11), where "Overspent" keeps the over tone's amber.
  const shownTone: GaugeTone = tone
  const toneClass = kind === 'over_cap' ? GAUGE_COLOURS.overSpent : GAUGE_COLOURS.spent[shownTone]
  // The relation comes from the total the amount is computed from: what is spent or
  // received so far for "still to reach / spend", else the by-the-end total the ledger's result follows.
  const source = kind === 'to_reach' || kind === 'to_spend' ? view.spent : view.by_end
  const relation = source.exact === null ? `${source.relation} ` : ''
  const [before, after] = WORDS[kind][mode]
  if (amount === null) return { parts: [before], tone: shownTone, toneClass }
  const parts: NotePart[] = [`${before}${relation}`, amountOf(amount, currency)]
  if (after !== '') parts.push(after)
  return { parts, tone: shownTone, toneClass }
}
