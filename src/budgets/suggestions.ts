// The limit suggestion next to the limit field (design §7), phase 1's
// placeholder: one number, the median of what the last six complete periods
// counted, rounded to 10 in the budget's currency. With fewer periods, the
// median of those there are (plan call 35); with none, no suggestion. Which
// periods, and what they counted, is the engine's `suggestionOf`: the named
// period's full-length ones, before the budget's start too, with the rule
// as drafted.

const PERIODS = 6

/** `spending`: what each complete period counted, oldest first. */
export function suggestLimit(spending: readonly number[]): number | null {
  const last = spending.slice(-PERIODS).sort((a, b) => a - b)
  if (last.length === 0) return null
  const middle = Math.floor(last.length / 2)
  const median = last.length % 2 === 1 ? last[middle]! : (last[middle - 1]! + last[middle]!) / 2
  // + 0 turns a -0 (a median just below zero) into 0.
  return Math.round(median / 10) * 10 + 0
}
