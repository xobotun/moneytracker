import { describe, expect, it } from 'vitest'
import { localMoment } from '@/db/LocalMoment'
import { moneyAmount } from '@/db/MoneyAmount'
import type { ShortId } from '@/db/shortId'
import type { BalanceCorrection } from '@/db/types'
import type { UUID } from '@/db/uuid'
import {
  correctionFormOf,
  correctionPatch,
  formDifference,
  formMoment,
  formRefusal,
  newCorrectionForm,
  pickFormZone,
} from '../correctionForm'

const eur = (cents: number) => moneyAmount(cents, 2, 'EUR')
const NOW = localMoment('2026-11-29T14:30:27.123+01:00', 'Europe/Berlin')
const SAVED: BalanceCorrection = {
  id: '0193aaaa-0000-7000-8000-000000000001' as UUID,
  account_id: 'cash00000001' as ShortId,
  balance: eur(12379),
  corrected_at: localMoment('2026-11-20T15:00:41.000+04:00', 'Asia/Tbilisi'),
  note: 'Pockets',
  created_at_utc: new Date('2026-11-20T11:00:41.000Z'),
  updated_at_utc: new Date('2026-11-20T11:00:41.000Z'),
  deleted_at_utc: null,
}

describe('the correction form', () => {
  it('ACCT-07.7 saves now, to the second, while no moment is typed', () => {
    expect(formMoment(newCorrectionForm(), { stored: null, now: NOW })).toBe(NOW)
  })

  it("TZ-10.1 puts a typed day and time in the device's zone for a new correction", () => {
    const form = { ...newCorrectionForm(), when: { day: '2026-11-28', time: '20:15' } }
    expect(formMoment(form, { stored: null, now: NOW })).toEqual(
      localMoment('2026-11-28T20:15:00.000+01:00', 'Europe/Berlin'),
    )
  })

  it('ACCT-08.3 TZ-10.1 keeps an edit in its own zone, and its saved moment while its wall clock is typed', () => {
    const base = { stored: SAVED.corrected_at, now: NOW }
    expect(formMoment(correctionFormOf(SAVED), base)).toBe(SAVED.corrected_at)
    const same = { ...correctionFormOf(SAVED), when: { day: '2026-11-20', time: '15:00' } }
    expect(formMoment(same, base)).toBe(SAVED.corrected_at)
    const other = { ...correctionFormOf(SAVED), when: { day: '2026-11-21', time: '09:00' } }
    expect(formMoment(other, base)).toEqual(
      localMoment('2026-11-21T09:00:00.000+04:00', 'Asia/Tbilisi'),
    )
  })

  it('ACCT-07.5 refuses Save until an amount is typed', () => {
    expect(formRefusal(newCorrectionForm())).toBe('Type how much the account holds.')
    expect(formRefusal({ ...newCorrectionForm(), balance: eur(0) })).toBeNull()
  })

  it('ACCT-07.1 works out the difference from the balance before it', () => {
    const form = { ...newCorrectionForm(), balance: eur(12379) }
    expect(formDifference(form, eur(15000))).toEqual(eur(-2621))
    expect(formDifference(newCorrectionForm(), eur(15000))).toBeNull()
    expect(formDifference(form, null)).toBeNull()
  })

  it('changes only what differs from the saved correction', () => {
    const moment = SAVED.corrected_at
    expect(correctionPatch(SAVED, correctionFormOf(SAVED), moment)).toEqual({})
    const later = localMoment('2026-11-21T09:00:00.000+04:00', 'Asia/Tbilisi')
    expect(
      correctionPatch(SAVED, { balance: eur(12000), when: null, zone: null, note: '  ' }, later),
    ).toEqual({ balance: eur(12000), corrected_at: later, note: null })
  })

  it("TZ-10.1 a new correction's now keeps its instant in the zone picked; a typed day and time keep their wall clock", () => {
    const base = { stored: null, now: NOW }
    const tbilisi = pickFormZone(newCorrectionForm(), 'Asia/Tbilisi', base)
    // 14:30:27.123 in Berlin is 17:30:27.123 in Tbilisi.
    expect(formMoment(tbilisi, base)).toEqual(
      localMoment('2026-11-29T17:30:27.123+04:00', 'Asia/Tbilisi'),
    )
    const typed = { ...tbilisi, when: { day: '2026-11-28', time: '20:15' } }
    expect(formMoment(typed, base)).toEqual(
      localMoment('2026-11-28T20:15:00.000+04:00', 'Asia/Tbilisi'),
    )
    // The device's zone picked again is no pick: the form is as it opened.
    expect(pickFormZone(tbilisi, 'Europe/Berlin', base)).toEqual(newCorrectionForm())
  })

  it('TZ-10.1 an edit keeps its wall clock, to the second, in the zone picked, and a zone-only change is saved', () => {
    const base = { stored: SAVED.corrected_at, now: NOW }
    const berlin = pickFormZone(correctionFormOf(SAVED), 'Europe/Berlin', base)
    const moment = formMoment(berlin, base)
    expect(moment).toEqual(localMoment('2026-11-20T15:00:41.000+01:00', 'Europe/Berlin'))
    expect(correctionPatch(SAVED, berlin, moment)).toEqual({ corrected_at: moment })
    // The wall clock typed as saved: still the saved clock, to the second, in the zone picked.
    const retyped = { ...berlin, when: { day: '2026-11-20', time: '15:00' } }
    expect(formMoment(retyped, base)).toEqual(moment)
    // Its own zone picked back: nothing to save.
    const back = pickFormZone(berlin, 'Asia/Tbilisi', base)
    expect(back).toEqual(correctionFormOf(SAVED))
    expect(correctionPatch(SAVED, back, formMoment(back, base))).toEqual({})
  })
})
