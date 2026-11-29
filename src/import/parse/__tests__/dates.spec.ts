import { describe, expect, it } from 'vitest'
import { inferDateStyle, parseDate, type DateStyle } from '../dates'
import { MONTH_NAMES } from '../months'

const DMY: DateStyle = { order: 'DMY', twoDigitYear: false }

describe('inferDateStyle and parseDate', () => {
  it('reads each order once inferred', () => {
    const dmy = inferDateStyle(['03.11.2026', '28.11.2026'], 'MDY')
    expect(dmy).toEqual({ order: 'DMY', twoDigitYear: false })
    expect(parseDate('03.11.2026', dmy as DateStyle)).toBe('2026-11-03')
    const mdy = inferDateStyle(['11/03/2026', '11/28/2026'], 'DMY')
    expect(mdy).toEqual({ order: 'MDY', twoDigitYear: false })
    expect(parseDate('11/03/2026', mdy as DateStyle)).toBe('2026-11-03')
    const ymd = inferDateStyle(['2026-11-28'], 'DMY')
    expect(ymd).toEqual({ order: 'YMD', twoDigitYear: false })
    expect(parseDate('2026-11-28', ymd as DateStyle)).toBe('2026-11-28')
  })

  it('a file of small days takes the declared default', () => {
    expect(inferDateStyle(['03.11.2026', '04.11.2026'], 'MDY')).toEqual({
      order: 'MDY',
      twoDigitYear: false,
    })
    expect(inferDateStyle(['03.11.2026', '04.11.2026'], 'DMY')).toEqual({
      order: 'DMY',
      twoDigitYear: false,
    })
  })

  it('reads month names in every listed language', () => {
    for (const text of [
      'Nov 3, 2026',
      '3. November 2026',
      '3 ноября 2026 г.',
      '3 ноябрь 2026',
      '3 նոյեմբերի 2026',
      '3 նոյեմբեր 2026',
      '3 қараша 2026',
      '3-XI-2026',
      '3 Nov. 2026',
      '3.11.2026.',
    ]) {
      expect(parseDate(text, DMY), text).toBe('2026-11-03')
    }
    const ymd: DateStyle = { order: 'YMD', twoDigitYear: false }
    for (const text of ['2026年11月3日', '2026년 11월 3일', '2026. 11. 3.', '2026.11.03']) {
      expect(parseDate(text, ymd), text).toBe('2026-11-03')
    }
    expect(MONTH_NAMES.get('ноября')).toBe(11)
  })

  it('reads two-digit years', () => {
    const style = inferDateStyle(['03.11.26', '28.11.71'], 'DMY') as DateStyle
    expect(style).toEqual({ order: 'DMY', twoDigitYear: true })
    expect(parseDate('03.11.26', style)).toBe('2026-11-03')
    expect(parseDate('03.11.71', style)).toBe('1971-11-03')
    expect(parseDate('03.11.00', style)).toBe('2000-11-03')
    expect(parseDate('03.11.2026', style)).toBeNull()
  })

  it('never infers the Kazakh year-day-month', () => {
    const style = inferDateStyle(['2026.03.11'], 'DMY') as DateStyle
    expect(style.order).toBe('YMD')
    expect(parseDate('2026.03.11', style)).toBe('2026-03-11')
    expect(parseDate('2026.03.11', { order: 'YDM', twoDigitYear: false })).toBe('2026-11-03')
    expect(inferDateStyle(['2026.03.11'], 'YDM')).toEqual({ order: 'YDM', twoDigitYear: false })
  })

  it('a file of mixed orders is an error', () => {
    expect(inferDateStyle(['28.11.2026', '11/28/2026'], 'DMY')).toHaveProperty('error')
    expect(inferDateStyle(['28.11.2026', '2026-11-28'], 'DMY')).toHaveProperty('error')
    expect(inferDateStyle(['28.11.2026', '11.28.2026'], 'DMY')).toHaveProperty('error')
    expect(inferDateStyle(['28.11.2026', '28.11.26'], 'DMY')).toHaveProperty('error')
  })

  it('rejects what is not a date', () => {
    expect(inferDateStyle(['hello'], 'DMY')).toHaveProperty('error')
    expect(parseDate('31.02.2026', DMY)).toBeNull()
    expect(parseDate('29.02.2028', DMY)).toBe('2028-02-29')
    expect(parseDate('13.13.2026', DMY)).toBeNull()
    expect(parseDate('1.2', DMY)).toBeNull()
  })

  it('is an error for no samples or samples of month words only', () => {
    expect(inferDateStyle([], 'DMY')).toHaveProperty('error')
    expect(inferDateStyle(['Mar Mar Mar'], 'DMY')).toHaveProperty('error')
    expect(inferDateStyle(['May May May'], 'DMY')).toHaveProperty('error')
  })

  it('puts the two-digit year pivot between 69 and 70', () => {
    const style: DateStyle = { order: 'DMY', twoDigitYear: true }
    expect(parseDate('01.01.69', style)).toBe('2069-01-01')
    expect(parseDate('01.01.70', style)).toBe('1970-01-01')
  })

  it('reads every month in each language', () => {
    const months: Record<string, string[]> = {
      en: [
        'January',
        'February',
        'March',
        'April',
        'May',
        'June',
        'July',
        'August',
        'September',
        'October',
        'November',
        'December',
      ],
      de: [
        'Januar',
        'Februar',
        'März',
        'April',
        'Mai',
        'Juni',
        'Juli',
        'August',
        'September',
        'Oktober',
        'November',
        'Dezember',
      ],
      ruNom: [
        'январь',
        'февраль',
        'март',
        'апрель',
        'май',
        'июнь',
        'июль',
        'август',
        'сентябрь',
        'октябрь',
        'ноябрь',
        'декабрь',
      ],
      ruGen: [
        'января',
        'февраля',
        'марта',
        'апреля',
        'мая',
        'июня',
        'июля',
        'августа',
        'сентября',
        'октября',
        'ноября',
        'декабря',
      ],
      hy: [
        'հունվար',
        'փետրվար',
        'մարտ',
        'ապրիլ',
        'մայիս',
        'հունիս',
        'հուլիս',
        'օգոստոս',
        'սեպտեմբեր',
        'հոկտեմբեր',
        'նոյեմբեր',
        'դեկտեմբեր',
      ],
      hyGen: [
        'հունվարի',
        'փետրվարի',
        'մարտի',
        'ապրիլի',
        'մայիսի',
        'հունիսի',
        'հուլիսի',
        'օգոստոսի',
        'սեպտեմբերի',
        'հոկտեմբերի',
        'նոյեմբերի',
        'դեկտեմբերի',
      ],
      kk: [
        'қаңтар',
        'ақпан',
        'наурыз',
        'сәуір',
        'мамыр',
        'маусым',
        'шілде',
        'тамыз',
        'қыркүйек',
        'қазан',
        'қараша',
        'желтоқсан',
      ],
      enAbbr: ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'],
    }
    for (const [language, names] of Object.entries(months)) {
      expect(names).toHaveLength(12)
      names.forEach((name, index) => {
        const expected = `2026-${String(index + 1).padStart(2, '0')}-03`
        expect(parseDate(`3 ${name} 2026`, DMY), `${language} ${name}`).toBe(expected)
      })
    }
    ;['I', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII', 'IX', 'X', 'XI', 'XII'].forEach((r, i) => {
      expect(parseDate(`3-${r}-2026`, DMY)).toBe(`2026-${String(i + 1).padStart(2, '0')}-03`)
    })
  })
})
