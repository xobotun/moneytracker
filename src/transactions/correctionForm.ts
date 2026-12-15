import {
  momentAt,
  momentFromWall,
  momentFromWallSeconds,
  wallOf,
  type LocalMoment,
} from '@/db/LocalMoment'
import { sumMoney, type MoneyAmount } from '@/db/MoneyAmount'
import type { BalanceCorrectionPatch } from '@/db/repositories/BalanceCorrectionsRepository'
import type { ShortId } from '@/db/shortId'
import type { BalanceCorrection } from '@/db/types'

// The correction dialog's form (docs/plans/2026-11-29-balance-corrections-design.md §5), apart
// from the component: what is typed, the moment Save writes, why Save is refused, and what an
// edit changes.

export interface CorrectionForm {
  /** The amount the account holds, typed; null while nothing is. */
  balance: MoneyAmount | null
  /** The day and time typed; null while the derived moment shows (now, or the saved one). */
  when: { day: string; time: string } | null
  /** The zone picked; null while it is the saved one (an edit) or the device's (a new correction). */
  zone: string | null
  note: string
  /** The category picked, a label only (ACCT-07.14, ACCT-07.15); null for none. */
  categoryId: ShortId | null
}

/** What the dialog opens with for a new correction: nothing typed, the moment now, no category. */
export function newCorrectionForm(): CorrectionForm {
  return { balance: null, when: null, zone: null, note: '', categoryId: null }
}

/** What the dialog opens with for a saved correction: its amount, note and category, its own moment. */
export function correctionFormOf(c: BalanceCorrection): CorrectionForm {
  return { balance: c.balance, when: null, zone: null, note: c.note ?? '', categoryId: c.category_id }
}

/** The zone the form starts in: the saved correction's, else the device's (the moment now's). */
export function formZoneOf(base: { stored: LocalMoment | null; now: LocalMoment }): string {
  return base.stored?.zone ?? base.now.zone
}

/** The form with `zone` picked; the zone it starts in is no pick (null: derived again). */
export function pickFormZone(
  form: CorrectionForm,
  zone: string,
  base: { stored: LocalMoment | null; now: LocalMoment },
): CorrectionForm {
  return { ...form, zone: zone === formZoneOf(base) ? null : zone }
}

/**
 * The moment Save writes, in the zone picked, else the saved correction's (an edit keeps its zone),
 * else the device's. Typed: that day and time there. An edit's saved wall clock (not typed, or typed
 * as it was) stays, to the second: the saved moment itself in its own zone, the same clock in a zone
 * picked (stories-build design §8.2, ruling C4). A new correction not typed: now, to the second (a
 * count made now comes after the rows typed to the minute before it), the same instant in a zone
 * picked.
 */
export function formMoment(
  form: CorrectionForm,
  base: { stored: LocalMoment | null; now: LocalMoment },
): LocalMoment {
  const zone = form.zone ?? formZoneOf(base)
  const { stored, now } = base
  if (stored) {
    const wall = wallOf(stored)
    if (form.when === null || (form.when.day === wall.day && form.when.time === wall.time)) {
      if (zone === stored.zone) return stored
      return momentFromWallSeconds(wall.day, stored.local.slice(11, 19), zone)
    }
  } else if (form.when === null) {
    return zone === now.zone ? now : momentAt(new Date(now.local), zone)
  }
  return momentFromWall(form.when!.day, form.when!.time, zone)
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
  if (form.categoryId !== stored.category_id) patch.category_id = form.categoryId
  return patch
}
