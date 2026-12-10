import { describe, it, expect } from 'vitest'
import {
  localMoment,
  momentAt,
  momentFromWall,
  momentFromWallSeconds,
  wallOf,
} from '../LocalMoment'

describe('LocalMoment', () => {
  it('constructs a frozen { local, zone } pair', () => {
    const m = localMoment('2013-10-07T04:23:19.120+04:00', 'Europe/Berlin')
    expect(m.local).toBe('2013-10-07T04:23:19.120+04:00')
    expect(m.zone).toBe('Europe/Berlin')
    expect(Object.isFrozen(m)).toBe(true)
  })

  it('rejects empty local string', () => {
    expect(() => localMoment('', 'UTC')).toThrow()
  })

  it('rejects empty zone', () => {
    expect(() => localMoment('2013-10-07T04:23:19.120Z', '')).toThrow()
  })
})

describe('zone helpers', () => {
  it('keeps the seconds of a wall clock', () => {
    expect(momentFromWallSeconds('2026-01-02', '18:41:07', 'Europe/Berlin').local).toBe(
      '2026-01-02T18:41:07.000+01:00',
    )
  })

  it('TZ-14.1 momentFromWall writes the wall time with the zone offset then', () => {
    expect(momentFromWall('2026-07-01', '14:32', 'Europe/Berlin').local).toBe(
      '2026-07-01T14:32:00.000+02:00',
    )
  })

  it('TZ-14.2 keeps a wall time in the spring gap: east of UTC the offset before the jump, west after', () => {
    expect(momentFromWall('2026-03-29', '02:30', 'Europe/Berlin').local).toBe(
      '2026-03-29T02:30:00.000+01:00',
    )
    expect(momentFromWall('2026-03-08', '02:30', 'America/New_York').local).toBe(
      '2026-03-08T02:30:00.000-04:00',
    )
  })

  it('momentAt gives each copy of the hour a fall-back repeats its own offset', () => {
    // Berlin goes back from 03:00 CEST to 02:00 CET at 01:00Z on 25 Oct 2026.
    expect(momentAt(new Date('2026-10-25T00:30:00Z'), 'Europe/Berlin').local).toBe(
      '2026-10-25T02:30:00.000+02:00',
    )
    expect(momentAt(new Date('2026-10-25T01:30:00Z'), 'Europe/Berlin').local).toBe(
      '2026-10-25T02:30:00.000+01:00',
    )
    // New York goes back from 02:00 EDT to 01:00 EST at 06:00Z on 1 Nov 2026.
    expect(momentAt(new Date('2026-11-01T05:30:00Z'), 'America/New_York').local).toBe(
      '2026-11-01T01:30:00.000-04:00',
    )
    expect(momentAt(new Date('2026-11-01T06:30:00Z'), 'America/New_York').local).toBe(
      '2026-11-01T01:30:00.000-05:00',
    )
  })

  it('TZ-14.1 momentAt reads an instant as the zone wall clock, keeping seconds and ms', () => {
    expect(momentAt(new Date('2026-11-01T13:32:00Z'), 'Europe/Berlin').local).toBe(
      '2026-11-01T14:32:00.000+01:00',
    )
    expect(momentAt(new Date('2026-07-01T10:00:07.250Z'), 'Asia/Kolkata').local).toBe(
      '2026-07-01T15:30:07.250+05:30',
    )
  })

  it('wallOf reads the day and time from local without converting', () => {
    expect(wallOf(localMoment('2026-10-27T01:05:00+04:00', 'Asia/Tbilisi'))).toEqual({
      day: '2026-10-27',
      time: '01:05',
    })
  })
})
