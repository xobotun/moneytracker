import { describe, expect, it } from 'vitest'
import { moneyAmount } from '@/db/MoneyAmount'
import type { WrittenFields } from '../../types'
import { joinedNote, mlNote, noteHolds, noteWrite } from '../notes'
import { eur, mlLine } from './mlFixtures'

// The note a MoneyLover line writes (design §6.1, §3.5, R2–R4): one test per row of the build
// plan's Task 7 notes table, then the calls made beside it. Every note is made up.

const row = (note: string | null) => ({ description__user: note })
/** A transfer row's extras: MoneyLover's side, in a made-up transfer category of the file. */
const sent = (transfer_category: boolean) => ({
  category: 'Moves out',
  transfer: 'send' as const,
  transfer_category,
  adjustment: false,
})
const OFFERS = ['moneylover', 'both']

describe('noteWrite: the note on a row', () => {
  it('MLOVER-06.1 W1: an empty description takes the note, recorded, ticked', () => {
    expect(noteWrite(row(null), 'Bakery', null, undefined)).toEqual({
      description__user: 'Bakery',
      written: { description__user: 'Bakery' },
      offers: [],
      ticked: true,
    })
  })

  it('MLOVER-06.1 W2: the same description writes nothing and records no note, ticked', () => {
    const w = noteWrite(row('Bakery'), 'Bakery', null, undefined)
    expect(w.description__user).toBeUndefined()
    expect(w.written).toEqual({})
    expect('description__user' in w.written).toBe(false)
    expect(w.offers).toEqual([])
    expect(w.ticked).toBe(true)
  })

  it("MLOVER-06.1 W3: his description stays, ticked, with Use MoneyLover's and Keep both offered", () => {
    expect(noteWrite(row('Bread and milk'), 'Bakery', null, undefined)).toEqual({
      description__user: undefined,
      written: {},
      offers: OFFERS,
      ticked: true,
    })
  })

  it("MLOVER-06.1 Use MoneyLover's writes MoneyLover's note over his", () => {
    const w = noteWrite(row('Bread and milk'), 'Bakery', null, 'moneylover')
    expect(w.description__user).toBe('Bakery')
    expect(w.written).toEqual({ description__user: 'Bakery' })
    expect(w.ticked).toBe(true)
  })

  it("MLOVER-06.1 Keep both writes his, '; ', then MoneyLover's, and records his part as kept", () => {
    const w = noteWrite(row('Bread and milk'), 'Bakery', null, 'both')
    expect(w.description__user).toBe('Bread and milk; Bakery')
    expect(w.written).toEqual({
      description__user: 'Bread and milk; Bakery',
      description_kept: 'Bread and milk',
    })
  })

  it('MLOVER-06.3 R2: a note the row still holds is updated to the new one, ticked', () => {
    const w = noteWrite(
      row('Bakery'),
      'Bakery, rye bread',
      { description__user: 'Bakery' },
      undefined,
    )
    expect(w).toEqual({
      description__user: 'Bakery, rye bread',
      written: { description__user: 'Bakery, rye bread' },
      offers: [],
      ticked: true,
    })
  })

  it('MLOVER-06.3 R3: a note he edited since stays, the new one offered, ticked', () => {
    expect(
      noteWrite(row('Bread'), 'Bakery, rye bread', { description__user: 'Bakery' }, undefined),
    ).toEqual({ description__user: undefined, written: {}, offers: OFFERS, ticked: true })
  })

  it('MLOVER-06.3 R4: a line that wrote no note fills an empty description as on a first import', () => {
    expect(noteWrite(row(null), 'Bakery, rye bread', {}, undefined)).toEqual({
      description__user: 'Bakery, rye bread',
      written: { description__user: 'Bakery, rye bread' },
      offers: [],
      ticked: true,
    })
  })

  it('MLOVER-06.1 a later change in MoneyLover never replaces his kept part', () => {
    const written: WrittenFields = {
      description__user: 'Bread and milk; Bakery',
      description_kept: 'Bread and milk',
    }
    const w = noteWrite(row('Bread and milk; Bakery'), 'Bakery 2', written, undefined)
    expect(w.description__user).toBe('Bread and milk; Bakery 2')
    expect(w.written).toEqual({
      description__user: 'Bread and milk; Bakery 2',
      description_kept: 'Bread and milk',
    })
    expect(w.offers).toEqual([])
  })

  it("MLOVER-06.1 MoneyLover's 'Send to' wording writes nothing and offers nothing", () => {
    const note = mlNote(mlLine({ text: 'Send to Kids wallet', kind: 'transfer', ml: sent(true) }))
    expect(note).toBeNull()
    expect(noteWrite(row(null), note, null, undefined)).toEqual({
      description__user: undefined,
      written: {},
      offers: [],
      ticked: true,
    })
  })

  it("MLOVER-06.1 MoneyLover's 'Received from' wording is told trimmed and in any letter case", () => {
    const note = mlNote(mlLine({ text: ' received from wallet', amount: eur(2000) }))
    expect(note).toBeNull()
    expect(noteWrite(row(null), note, null, undefined).description__user).toBeUndefined()
  })

  it('MLOVER-06.1 a one-sided transfer row writes its own note', () => {
    const line = mlLine({
      text: 'Pocket top-up',
      kind: 'transfer',
      ml: sent(true),
    })
    const note = mlNote(line)
    expect(note).toBe('Pocket top-up')
    expect(noteWrite(row(null), note, null, undefined).description__user).toBe('Pocket top-up')
  })
})

describe('joinedNote: a split group’s notes as one text', () => {
  it("MLOVER-05.6 the bank total's number is taken out and a case repeat kept once", () => {
    expect(joinedNote(['Shop 18.00', 'shop'], eur(-1800))).toBe('Shop')
  })

  it("MLOVER-05.6 the total's value counts, not its digits", () => {
    expect(joinedNote(['Shop 18'], eur(-1800))).toBe('Shop')
  })

  it('MLOVER-05.6 a note contained in another is dropped', () => {
    expect(joinedNote(['Coffee', 'Coffee and cake'], eur(-900))).toBe('Coffee and cake')
  })

  it('MLOVER-05.6 the rest are joined by "; " in file order', () => {
    expect(joinedNote(['Taxi', 'Bus'], eur(-900))).toBe('Taxi; Bus')
  })

  it('MLOVER-05.6 a line with no note adds nothing', () => {
    expect(joinedNote([null, 'Gift'], eur(-900))).toBe('Gift')
  })

  it('MLOVER-05.6 no notes at all give none', () => {
    expect(joinedNote([null, null], eur(-900))).toBeNull()
  })
})

describe('the calls made beside the tables', () => {
  it('MLOVER-05.6 the story example: "Rewe 45.30", "rewe", "Rewe groceries" give "Rewe groceries"', () => {
    expect(joinedNote(['Rewe 45.30', 'rewe', 'Rewe groceries'], eur(-4530))).toBe('Rewe groceries')
  })

  it('MLOVER-05.6 a note is contained only as whole words: "Bus" stays beside "Business lunch"', () => {
    expect(joinedNote(['Bus', 'Business lunch'], eur(-900))).toBe('Bus; Business lunch')
  })

  it('MLOVER-05.6 only a whole number worth the total goes: not a time, a date or a bigger number', () => {
    expect(joinedNote(['Dinner 18:00', 'Ticket 180', 'Paid 2026-11-18'], eur(-1800))).toBe(
      'Dinner 18:00; Ticket 180; Paid 2026-11-18',
    )
  })

  it('MLOVER-05.6 a total written with a sign, a currency sign, brackets or a decimal comma goes', () => {
    const total = moneyAmount(198000, 2, 'AMD')
    expect(joinedNote(['Market -1980.00', 'Market ֏1980', 'Fruit (1980,00)'], total)).toBe(
      'Market; Fruit',
    )
    expect(joinedNote(['Bread 18.5'], eur(-1850))).toBe('Bread')
  })

  it('MLOVER-05.6 a number with thousands separators or three decimals is no total, as matching reads it (M6a)', () => {
    const total = moneyAmount(198000, 2, 'AMD')
    expect(joinedNote(['Market 1,980.00', 'Bulk 1980.000'], total)).toBe(
      'Market 1,980.00; Bulk 1980.000',
    )
  })

  it('MLOVER-05.6 a note that was only the total is left out', () => {
    expect(joinedNote(['18.00', 'Garden'], eur(-1800))).toBe('Garden')
  })

  it('MLOVER-06.3 a written note MoneyLover emptied is emptied while the row still holds it', () => {
    const w = noteWrite(row('Bakery'), null, { description__user: 'Bakery' }, undefined)
    expect(w.description__user).toBeNull()
    expect(w.written).toEqual({})
  })

  it('MLOVER-06.1 MoneyLover emptying its note leaves his kept part alone', () => {
    const written = { description__user: 'Bread and milk; Bakery', description_kept: 'Bread and milk' }
    const w = noteWrite(row('Bread and milk; Bakery'), null, written, undefined)
    expect(w.description__user).toBe('Bread and milk')
    expect(w.written).toEqual({ description__user: 'Bread and milk', description_kept: 'Bread and milk' })
    const next = noteWrite(row('Bread and milk'), 'Bakery 3', w.written, undefined)
    expect(next.description__user).toBe('Bread and milk; Bakery 3')
  })

  it('MLOVER-06.3 an unchanged note the row holds writes nothing and keeps its record', () => {
    const written = { description__user: 'Bread and milk; Bakery', description_kept: 'Bread and milk' }
    const w = noteWrite(row('Bread and milk; Bakery'), 'Bakery', written, undefined)
    expect(w.description__user).toBeUndefined()
    expect(w.written).toEqual(written)
    expect(w.offers).toEqual([])
  })

  it('MLOVER-06.3 his edit stands with nothing offered while MoneyLover’s note is unchanged (R1)', () => {
    const written = { description__user: 'Bakery' }
    expect(noteWrite(row('Bread'), 'Bakery', written, undefined)).toEqual({
      description__user: undefined,
      written,
      offers: [],
      ticked: true,
    })
    // Erased: the record stays as it was, so a group's rewrite of it never makes the empty note fill again.
    const erased = noteWrite(row(null), 'Bakery', written, undefined)
    expect(erased.description__user).toBeUndefined()
    expect(erased.written).toEqual(written)
    expect(noteWrite(row(null), 'Bakery', erased.written, undefined).description__user).toBeUndefined()
    const kept = { description__user: 'Bread and milk; Bakery', description_kept: 'Bread and milk' }
    expect(noteWrite(row('Bread'), 'Bakery', kept, undefined)).toMatchObject({
      description__user: undefined,
      written: kept,
      offers: [],
    })
  })

  it('MLOVER-06.3 a note he erased is filled again once MoneyLover’s note changes (as W1)', () => {
    const w = noteWrite(row(null), 'Bakery, rye bread', { description__user: 'Bakery' }, undefined)
    expect(w.description__user).toBe('Bakery, rye bread')
  })

  it('MLOVER-06.1 a choice applies only against his note: an empty one takes the note alone', () => {
    expect(noteWrite(row(null), 'Bakery', null, 'both')).toEqual({
      description__user: 'Bakery',
      written: { description__user: 'Bakery' },
      offers: [],
      ticked: true,
    })
    const holds = noteWrite(row('Bakery'), 'Bakery 2', { description__user: 'Bakery' }, 'both')
    expect(holds.description__user).toBe('Bakery 2')
  })

  it('MLOVER-06.1 his note is compared trimmed: spaces around it are no other description', () => {
    expect(noteWrite(row('  Bakery '), 'Bakery', null, undefined).offers).toEqual([])
    expect(noteWrite(row('   '), 'Bakery', null, undefined).description__user).toBe('Bakery')
    expect(noteWrite(row('bakery'), 'Bakery', null, undefined).offers).toEqual(OFFERS)
  })

  it('MLOVER-06.3 noteHolds: the exact text written, and a line that wrote none holds', () => {
    expect(noteHolds({ description__user: 'Bakery' }, row('Bakery'))).toBe(true)
    expect(noteHolds({ description__user: 'Bakery' }, row('Bakery '))).toBe(false)
    expect(noteHolds({ description__user: 'Bakery' }, row(null))).toBe(false)
    expect(noteHolds({}, row('anything'))).toBe(true)
  })

  it('MLOVER-06.1 mlNote: the note trimmed, an empty one none', () => {
    expect(mlNote(mlLine({ text: '  Lunch  ' }))).toBe('Lunch')
    expect(mlNote(mlLine({ text: '   ' }))).toBeNull()
    expect(mlNote(mlLine({ text: 'Sending flowers' }))).toBe('Sending flowers')
  })
})

describe('the notes of a group and the wording, further edges (test-writer)', () => {
  it('MLOVER-05.6 one note repeated, in any case and spacing, is written once, the first as typed', () => {
    expect(joinedNote(['Rewe  groceries', 'rewe groceries', 'REWE GROCERIES'], eur(-900))).toBe(
      'Rewe  groceries',
    )
    expect(joinedNote(['Taxi', 'Taxi', 'Taxi'], eur(-900))).toBe('Taxi')
  })

  it('MLOVER-05.6 a note contained in another is dropped in either order and any case, the longer one keeps its case', () => {
    expect(joinedNote(['coffee', 'COFFEE and Cake', 'Coffee'], eur(-900))).toBe('COFFEE and Cake')
    expect(joinedNote(['Coffee and cake', 'coffee'], eur(-900))).toBe('Coffee and cake')
    expect(joinedNote(['Coffee', 'Coffee, cake'], eur(-900))).toBe('Coffee, cake')
  })

  it('MLOVER-05.6 a note contained only once the total is taken out of the other is dropped too', () => {
    expect(joinedNote(['Shop', 'Shop 18.00 and cake'], eur(-1800))).toBe('Shop and cake')
  })

  it('MLOVER-05.6 the total in any shape goes: 18, 18.0, 18,00, (18.00), a currency sign, either sign of the row', () => {
    for (const note of ['Shop 18', 'Shop 18.0', 'Shop 18,00', 'Shop (18.00)', 'Shop €18', 'Shop -18.00']) {
      expect(joinedNote([note], eur(-1800)), note).toBe('Shop')
      expect(joinedNote([note], eur(1800)), `${note} on money in`).toBe('Shop')
    }
    expect(joinedNote(['Shop 18', 'Shop 18.00', 'shop 18,00'], eur(-1800))).toBe('Shop')
  })

  it('MLOVER-05.6 a note of nothing but the total twice leaves none; another amount stays', () => {
    expect(joinedNote(['18.00 18,00', '€18'], eur(-1800))).toBeNull()
    expect(joinedNote(['Shop 18.01'], eur(-1800))).toBe('Shop 18.01')
  })

  it('MLOVER-05.6 a total in a currency of three decimals counts by value', () => {
    expect(joinedNote(['Fee 0.5'], moneyAmount(500, 3, 'KWD'))).toBe('Fee')
  })

  it("MLOVER-06.1 wording that only looks like MoneyLover's is a note: no trailing space, other words, a later position", () => {
    for (const text of ['Send to', 'Sent to Anna', 'Send tomorrow', 'Received fromage', 'Gift: send to Anna']) {
      expect(mlNote(mlLine({ text })), text).toBe(text)
    }
    expect(mlNote(mlLine({ text: '\tSEND TO Kids wallet ' }))).toBeNull()
    expect(mlNote(mlLine({ text: '  Received From Anna' }))).toBeNull()
  })

  it('MLOVER-06.3 after "Keep both" he edited the row: MoneyLover’s changed note is offered, not written, and his edit is the kept part', () => {
    const written = { description__user: 'Bread; Bakery', description_kept: 'Bread' }
    const idle = noteWrite(row('Mine'), 'Bakery 2', written, undefined)
    expect(idle).toEqual({ description__user: undefined, written: {}, offers: OFFERS, ticked: true })
    const both = noteWrite(row('Mine'), 'Bakery 2', written, 'both')
    expect(both.description__user).toBe('Mine; Bakery 2')
    expect(both.written).toEqual({ description__user: 'Mine; Bakery 2', description_kept: 'Mine' })
  })

  it('MLOVER-06.1 his note is never replaced without the choice, whatever the wording of the difference', () => {
    for (const his of ['bakery', 'Bakery.', 'Bread and milk', 'Bakery; bread']) {
      const w = noteWrite(row(his), 'Bakery', null, undefined)
      expect(w.description__user, his).toBeUndefined()
      expect(w.written, his).toEqual({})
      expect(w.offers, his).toEqual(OFFERS)
    }
  })

  it('MLOVER-06.1 a note with spaces around his equal one is left alone: nothing written, no offers', () => {
    const w = noteWrite(row('  Bakery '), 'Bakery', null, 'both')
    expect(w.description__user).toBeUndefined()
    expect(w.offers).toEqual([])
  })
})
