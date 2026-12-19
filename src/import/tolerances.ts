import { PAIR_OVERRIDES } from './pairOverrides'

/**
 * Every number the import's matching uses, in one place (design §8.6): a named default with a
 * comment saying why, and overrides per currency pair.
 */
export interface Tolerances {
  /**
   * Two instants this close (in seconds, either way) are the same moment. It is ±60 s rather than
   * "the same clock minute" because a receipt printed at 12:30:58 and a bank entry at 12:31:03 are
   * the same payment in different minutes (design §8.1; Pavel: "Just add a comment somewhere why
   * we decided to do so.").
   */
  sameMomentSeconds: number
  /**
   * A time typed without seconds (":00", typed or of unknown source) stands for its whole minute:
   * the line is measured against [m, m + this), so `sameMomentSeconds` reaches from m − 60 s to
   * m + 120 s. A receipt printed at 12:30:58 and typed "12:30" is then the bank's 12:31:03 (design
   * §8.1's example). Confirmed by Pavel, 2026-12-01 (Task 14 review ruling).
   */
  typedMinuteSeconds: number
  /** A till clock that stays on winter time is exactly one hour off: proposed as the same payment (§8.1). */
  hourOffSeconds: number
  /** Amounts in one currency agree within this many minor units (a bank's rounding); otherwise exact. */
  minorUnits: number
  /**
   * Amounts in two currencies agree within this percent (the bank's own rate against the day's
   * rate, §8.3, §8.5). Never applied to two amounts in the same currency.
   */
  nearPercent: number
  /** The two sides of a transfer between banks are booked within this many days of each other (§8.5). */
  transferDays: number
  /** A booking-dated PDF line may be this many days after the payment's own date (§7.2). */
  bookingLookbackDays: number
  /** A time typed without a zone is read in a zone within this many hours of the account's (§8.1). */
  typedZoneHours: number
  /** A refund is looked for among payments up to this many days before it (§11.1). */
  refundDays: number
  /** A pending card hold may differ from the booked amount by this percent (tips, fuel pre-authorisations). */
  pendingPercent: number
  /**
   * A completed line dated only by its booking day (an account PDF's) completes a pending row
   * whose start day is at most this many days before it (the same day included). Card payments
   * book 1–5 days after the payment (design §7.2), so 7 leaves room for a weekend on top.
   */
  pendingDays: number
  /** What the memory's guesses weigh (design §10); see `MemoryTolerances`. */
  memory: MemoryTolerances
  /** Scoring weights of a candidate (§8.3); none is negative: a city that disagrees removes nothing (§8.4). */
  score: {
    /** The exact amount beats a near one. */
    exact: number
    /** Off by up to `minorUnits`: weaker than exact. */
    minorUnit: number
    /** A small time gap adds this on top. */
    time: number
    /** The same merchant (the memory's guess or the row's tag). */
    merchant: number
    /** The row's location tag agrees with the acceptor's city. */
    cityAgrees: number
    /** How far ahead of the second-best a candidate must be to be taken without asking Pavel. */
    lead: number
  }
}

/** The numbers of the memory's examples (design §10, confirmed in round 2). */
export interface MemoryTolerances {
  /** Only the newest this many of the most alike lines count: a year of habit must not outvote a new one. */
  sample: number
  /** When this many of the newest agree they decide at once ("I think that three main categories in a row should trigger the new autodecision"). */
  streak: number
  /** How alike an example is: each is added when it holds. Exactly the same amount outweighs all the rest together up to the account (32 > 16), so "PayPal −24.91" goes like the last "PayPal −24.91". */
  alike: {
    amount: number
    account: number
    source: number
    kind: number
    sign: number
    near: number
  }
  /** An amount of the same currency within this percent counts as near (`alike.near`). */
  nearPercent: number
}

export const DEFAULT_TOLERANCES: Tolerances = {
  sameMomentSeconds: 60,
  typedMinuteSeconds: 60,
  hourOffSeconds: 3600,
  minorUnits: 1,
  nearPercent: 3,
  transferDays: 5,
  bookingLookbackDays: 5,
  typedZoneHours: 36,
  refundDays: 90,
  pendingPercent: 10,
  pendingDays: 7,
  memory: {
    sample: 10,
    streak: 3,
    alike: { amount: 32, account: 16, source: 8, kind: 4, sign: 2, near: 1 },
    nearPercent: 20,
  },
  score: { exact: 100, minorUnit: 50, time: 10, merchant: 20, cityAgrees: 10, lead: 20 },
}

export { PAIR_OVERRIDES }

/**
 * How far from a row typed to the minute the bank's moment may be and still give the row its
 * seconds when a line adds to it (design §9.3): as far as matching reaches for such a row, its
 * whole minute plus `sameMomentSeconds` (60 + 60 = 120 s by default). Further away, the row keeps
 * its time.
 */
export function typedMinuteReach(t: Tolerances): number {
  return t.typedMinuteSeconds + t.sameMomentSeconds
}

/** The tolerances for amounts in these two currencies, whichever way round they are given. */
export function tolerancesFor(currencyA: string, currencyB: string): Tolerances {
  const key = [currencyA, currencyB].sort().join('/')
  const override = PAIR_OVERRIDES[key]
  return {
    ...DEFAULT_TOLERANCES,
    ...override,
    memory: {
      ...DEFAULT_TOLERANCES.memory,
      ...override?.memory,
      alike: { ...DEFAULT_TOLERANCES.memory.alike, ...override?.memory?.alike },
    },
    score: { ...DEFAULT_TOLERANCES.score, ...override?.score },
  }
}

/**
 * The numbers of the MoneyLover import's matching (moneylover design §3, §4), apart from the bank
 * import's: a MoneyLover line carries a date, not a time, so its windows are in days.
 */
export const ML_TOLERANCES = {
  /** M3a: an exact row 2–3 days away is proposed, never taken (ml-date-window-proposal); also §4's fold window. */
  proposeDays: 3,
  /** M5, M8: one minor unit off waits proposed, since an app rounds where another truncates. */
  minorUnits: 1,
  /** M5a: a near row is within 5 % of the line… */
  nearPercent: 5,
  /** …or 2.00, whichever is more (in the line's currency's units): a small amount's percent is below a coin. */
  nearMinimum: { value: 200, scale: 2 },
  /** M16: an Add row with an exact candidate within 3 days is never ticked, so a row of his is not added twice. */
  addGuardDays: 3,
  /** M7: up to 5 lines make one charge (a bill split in MoneyLover's own rows). */
  splitMax: 5,
  /** M10: one line covers up to 4 rows (a charge Pavel typed in parts). */
  coverMax: 4,
  /** §3.4: a category pre-fill needs at least 3 agreeing one-to-one matches, so one odd match is no habit. */
  suggestAgree: 3,
} as const
