import { momentFromWall, wallOf, type LocalMoment } from '@/db/LocalMoment'
import { sumMoney, type MoneyAmount } from '@/db/MoneyAmount'
import type { BalanceCorrectionPatch } from '@/db/repositories/BalanceCorrectionsRepository'
import type { BalanceCorrection } from '@/db/types'

// The correction dialog's form (docs/plans/2026-11-29-balance-corrections-design.md §5), apart
// from the component: what is typed, the moment Save writes, why Save is refused, and what an
// edit changes.

export interface CorrectionForm {
  /** The amount the account holds, typed; null while nothing is. */
  balance: MoneyAmount | null
  /** The day and time typed; null while the derived moment shows (now, or the saved one). */
  when: { day: string; time: string } | null
  note: string
}

/** What the dialog opens with for a new correction: nothing typed, the moment now. */
export function newCorrectionForm(): CorrectionForm {
  return { balance: null, when: null, note: '' }
}

/** What the dialog opens with for a saved correction: its amount and note, its own moment. */
export function correctionFormOf(c: BalanceCorrection): CorrectionForm {
  return { balance: c.balance, when: null, note: c.note ?? '' }
}

/**
 * The moment Save writes. Typed: that day and time in the saved correction's zone (an edit keeps
 * its zone), else in the device's — the saved moment itself while its wall clock is what is typed,
 * so its seconds and offset stay. Not typed: the saved moment, or now, to the second (a count made
 * now comes after the rows typed to the minute before it).
 */
export function formMoment(
  form: CorrectionForm,
  base: { stored: LocalMoment | null; now: LocalMoment },
): LocalMoment {
  if (form.when === null) return base.stored ?? base.now
  const { day, time } = form.when
  if (base.stored) {
    const wall = wallOf(base.stored)
    if (wall.day === day && wall.time === time) return base.stored
  }
  return momentFromWall(day, time, base.stored?.zone ?? base.now.zone)
}

/** Why Save is refused; null when it is not. */
export function formRefusal(form: CorrectionForm): string | null {
  return form.balance === null ? 'Type how much the account holds.' : null
}

/** The difference the amount typed makes: it minus the balance before it; null without both. */
export function formDifference(
  form: CorrectionForm,
  before: MoneyAmount | null,
): MoneyAmount | null {
  const typed = form.balance
  if (typed === null || before === null || before.currency !== typed.currency) return null
  return sumMoney([typed, { ...before, value: -before.value }], typed.currency)
}

/** What an edit changes: only the fields that differ from the saved correction. */
export function correctionPatch(
  stored: BalanceCorrection,
  form: CorrectionForm,
  moment: LocalMoment,
): BalanceCorrectionPatch {
  const patch: BalanceCorrectionPatch = {}
  const b = form.balance
  if (b && (b.value !== stored.balance.value || b.scale !== stored.balance.scale)) patch.balance = b
  if (moment.local !== stored.corrected_at.local || moment.zone !== stored.corrected_at.zone) {
    patch.corrected_at = moment
  }
  const note = form.note.trim() === '' ? null : form.note.trim()
  if (note !== stored.note) patch.note = note
  return patch
}
