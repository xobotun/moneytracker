import type { Tolerances } from './tolerances'

/**
 * Tuned pairs, keyed by the two currency codes sorted and joined with a slash. Pavel: "Or 3.5% for
 * KZT, and 0.25% for EUR, idk." A pair is tuned like this (a partial `Tolerances`, the rest stays
 * default):
 *
 *     'EUR/KZT': { nearPercent: 3.5 }
 *
 * Empty for now.
 */
// Its own module so that a test can replace the table.
export const PAIR_OVERRIDES: Readonly<Record<string, Partial<Tolerances>>> = {}
