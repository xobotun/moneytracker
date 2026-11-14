import { BUDGET_THRESHOLD_COUNT, BUDGET_THRESHOLD_RANGE } from '@/stores/layout-types'

// The warning thresholds as Settings → Budgets shows them: percentages of the
// limit ("80, 100"), stored as fractions ([0.8, 1]) under the device's
// `budgets.thresholds` (design §10.6).

/** The thresholds as percentages: [0.8, 1] → '80, 100'. */
export function thresholdsText(t: readonly number[]): string {
  return t.map((x) => String(Math.round(x * 10_000) / 100)).join(', ')
}

const PERCENTAGE = /^\d+(\.\d+)?$/

/**
 * The thresholds typed as percentages, separated by commas or spaces, each
 * with or without "%": '80, 100' and '80 %,100%' → [0.8, 1]. What
 * `isBudgetThresholds` accepts, or the reason it is not that.
 */
export function parseThresholds(text: string): number[] | { error: string } {
  const parts = text
    .replace(/%/g, ' ')
    .split(/[\s,;]+/)
    .filter((p) => p !== '')
  if (parts.length < BUDGET_THRESHOLD_COUNT.min) {
    return { error: 'Type at least one percentage, such as 80.' }
  }
  const wrong = parts.find((p) => !PERCENTAGE.test(p))
  if (wrong !== undefined) return { error: `"${wrong}" is not a percentage.` }
  if (parts.length > BUDGET_THRESHOLD_COUNT.max) {
    return { error: `Up to ${BUDGET_THRESHOLD_COUNT.max} thresholds.` }
  }
  const values = parts.map((p) => Number(p) / 100)
  const { min, max } = BUDGET_THRESHOLD_RANGE
  if (values.some((v) => v < min || v > max)) {
    return { error: `Each threshold is from ${min * 100} % to ${max * 100} %.` }
  }
  if (values.some((v, i) => i > 0 && v <= values[i - 1]!)) {
    return { error: 'List them smallest first, each above the one before: 80, 100.' }
  }
  return values
}
