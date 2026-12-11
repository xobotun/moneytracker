import { describe, it, expect } from 'vitest'
import { momentAt, momentFromWall } from '@/db/LocalMoment'
import { zoneNote } from '@/transactions/entryInput'
import { zoneCity } from '@/components/import/waitWords'
import {
  WHOLE_HOUR_OFFSETS,
  canonicalZone,
  etcZoneOf,
  fixedOffset,
  offsetAt,
  offsetWords,
  zoneName,
  zoneRegion,
  zoneTitle,
} from '../zoneName'

// How a zone is named (stories-build design §8.2): "UTC+3" for `Etc/GMT-3`, a city otherwise.

describe('zoneName', () => {
  it('TXN-10.14 "UTC+3" is stored as Etc/GMT-3 and read back as "UTC+3", never "GMT-3"', () => {
    expect(etcZoneOf(3)).toBe('Etc/GMT-3')
    expect(zoneName('Etc/GMT-3')).toBe('UTC+3')
    expect(zoneName('Etc/GMT+5')).toBe('UTC−5')
    // The zone note and the import's words name it the same way.
    const at = momentFromWall('2026-01-14', '18:00', 'Etc/GMT-3')
    expect(at.local).toBe('2026-01-14T18:00:00.000+03:00')
    expect(zoneNote(at)).toBe('UTC+3 time')
    expect(zoneCity('Etc/GMT-3')).toBe('UTC+3')
  })

  it('TXN-10.14 the zone note, the import word and the row hover read UTC−12, UTC+14 and a half hour with the true sign', () => {
    const cases = [
      { zone: 'Etc/GMT+12', name: 'UTC−12', hover: 'UTC−12' },
      { zone: 'Etc/GMT-14', name: 'UTC+14', hover: 'UTC+14' },
      { zone: 'Etc/GMT-3', name: 'UTC+3', hover: 'UTC+3' },
      { zone: 'Etc/GMT+3', name: 'UTC−3', hover: 'UTC−3' },
      { zone: 'Asia/Kolkata', name: 'Kolkata', hover: 'Asia/Kolkata' },
    ]
    for (const { zone, name, hover } of cases) {
      const at = momentFromWall('2026-01-14', '18:00', zone)
      const words = name === 'Kolkata' ? 'Kolkata time (UTC+5:30)' : `${name} time`
      expect(zoneNote(at)).toBe(words)
      expect(zoneCity(zone)).toBe(name)
      expect(zoneTitle(zone)).toBe(hover)
      expect(`${zoneNote(at)}${zoneTitle(zone)}`).not.toMatch(/GMT[+-]/)
    }
    // The stored name keeps IANA's inverted sign; only its reading is the true one.
    expect(fixedOffset('Etc/GMT+12')).toBe(-720)
    expect(fixedOffset('Etc/GMT-14')).toBe(840)
  })

  it("TXN-10.14 names a place's zone by its city", () => {
    expect(zoneName('Asia/Tbilisi')).toBe('Tbilisi')
    expect(zoneName('America/Argentina/Buenos_Aires')).toBe('Buenos Aires')
    expect(zoneRegion('America/Argentina/Buenos_Aires')).toBe('America/Argentina')
    expect(zoneRegion('Etc/GMT-3')).toBe('')
    expect(zoneNote(momentFromWall('2026-01-14', '18:00', 'Asia/Tbilisi'))).toBe(
      'Tbilisi time (UTC+4)',
    )
  })

  it('TXN-10.14 UTC in any spelling is "UTC"', () => {
    for (const zone of ['UTC', 'Etc/UTC', 'Etc/GMT', 'Etc/GMT+0', 'Etc/GMT-0', 'GMT']) {
      expect(zoneName(zone)).toBe('UTC')
      expect(fixedOffset(zone)).toBe(0)
    }
    expect(zoneNote(momentAt(new Date('2026-01-14T18:00:00Z'), 'Etc/UTC'))).toBe('UTC time')
  })

  it('TXN-10.14 an offset zone reads as UTC with its offset', () => {
    expect(zoneName('+05:30')).toBe('UTC+5:30')
    expect(zoneName('-03:00')).toBe('UTC−3')
    expect(offsetWords(-150)).toBe('UTC−2:30')
  })

  it('TXN-10.14 the sign table: every whole hour from UTC−12 to UTC+14 round-trips, and Intl agrees', () => {
    expect(WHOLE_HOUR_OFFSETS[0]).toBe(-12)
    expect(WHOLE_HOUR_OFFSETS[WHOLE_HOUR_OFFSETS.length - 1]).toBe(14)
    expect(WHOLE_HOUR_OFFSETS).toHaveLength(27)
    const at = new Date('2026-07-01T12:00:00Z')
    for (const hours of WHOLE_HOUR_OFFSETS) {
      const zone = etcZoneOf(hours)
      const words = hours === 0 ? 'UTC' : `UTC${hours < 0 ? '−' : '+'}${Math.abs(hours)}`
      expect(zoneName(zone)).toBe(words)
      expect(fixedOffset(zone)).toBe(hours * 60)
      // What Intl itself says of the zone at an instant: the same offset, not its mirror.
      expect(offsetAt(zone, at)).toBe(hours * 60)
      const local = momentAt(at, zone).local
      const sign = hours < 0 ? '-' : '+'
      expect(local.endsWith(`${sign}${String(Math.abs(hours)).padStart(2, '0')}:00`)).toBe(true)
    }
    expect(() => etcZoneOf(15)).toThrow()
    expect(() => etcZoneOf(2.5)).toThrow()
  })

  it('TZ-16.4 TXN-10.14 canonicalZone: the name Intl gives back, an offset zone as its Etc/GMT name', () => {
    expect(canonicalZone('asia/tokyo')).toBe('Asia/Tokyo')
    expect(canonicalZone('Etc/GMT-3')).toBe('Etc/GMT-3')
    expect(canonicalZone('+05:00')).toBe('Etc/GMT-5')
    expect(canonicalZone('-03:00')).toBe('Etc/GMT+3')
    expect(canonicalZone('+00:00')).toBe('UTC')
    expect(() => canonicalZone('+05:30')).toThrow()
    expect(() => canonicalZone('+15:00')).toThrow()
    expect(() => canonicalZone('Mars/Base')).toThrow()
  })

  it("TXN-10.12 a place's offset is the one in force at the instant", () => {
    expect(offsetAt('Europe/Berlin', new Date('2026-01-14T12:00:00Z'))).toBe(60)
    expect(offsetAt('Europe/Berlin', new Date('2026-07-14T12:00:00Z'))).toBe(120)
    expect(offsetAt('Asia/Kolkata', new Date('2026-07-14T12:00:00Z'))).toBe(330)
  })
})
