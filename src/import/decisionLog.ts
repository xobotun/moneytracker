// The decision log (design §6.1): every recorded line keeps what the app proposed for it (the
// outcome, every candidate row with its score and reasons, each guess with its source: the rule
// or the memory's examples behind it) and what was chosen, by the app or by Pavel, and when.
// Pavel: "please make sure that we have a way to look back in time and see which decisions were
// correct, and which were not." Pure; the commit appends one record per line it records.

import type { DecisionRecord, Guess, ReviewLine } from './types'

type Guessed = DecisionRecord['proposed']['guesses'][number]

/** The guesses that name something, each with its source: a field the memory left empty is no guess. */
function guessesOf(guess: Guess | null): Guessed[] {
  if (guess === null) return []
  const out: Guessed[] = []
  const add = (
    field: Guessed['field'],
    g: { value: string | null; source: Guessed['source'] } | null,
  ) => {
    if (g !== null && g.value !== null) out.push({ field, value: g.value, source: g.source })
  }
  add('merchant', guess.merchant)
  add('category', guess.category)
  add('other_account', guess.other_account)
  add('zone', guess.zone)
  return out
}

/**
 * One record of the log: what the review proposed for `line` (a waiting line's outcome is `wait`,
 * with its reason; a line with nothing to do proposes nothing, `wait` too) and `chosen`, at `at`,
 * the Import's stamp.
 */
export function decisionFor(
  line: ReviewLine,
  chosen: DecisionRecord['chosen'],
  at: string,
): DecisionRecord {
  return {
    at,
    proposed: {
      outcome: line.group === 'waits' || line.proposal === null ? 'wait' : line.proposal.action,
      reason: line.reason,
      candidates: line.candidates.map((c) => ({
        transaction_id: c.transaction.id,
        score: c.score,
        reasons: [...c.reasons],
      })),
      guesses: guessesOf(line.guess),
    },
    chosen: { ...chosen },
  }
}
