// Month names and abbreviations for the shared date reader (dates.ts), keyed by the folded form:
// lower case, NFC, `ё` as `е`, a trailing dot removed (see `foldMonth`). Languages: English, German,
// Russian (nominative and genitive), Armenian (nominative and genitive), Kazakh. Roman numerals
// (Romanian `d-XII-yyyy`) are in `ROMAN_MONTHS`.

export function foldMonth(word: string): string {
  return word.normalize('NFC').toLowerCase().replace(/ё/g, 'е').replace(/\.$/, '')
}

const NAMES: readonly (readonly string[])[] = [
  // January
  ['january', 'jan', 'januar', 'jänner', 'janner', 'январь', 'января', 'янв', 'հունվար', 'қаңтар'],
  // February
  ['february', 'feb', 'februar', 'февраль', 'февраля', 'фев', 'февр', 'փետրվար', 'ақпан'],
  // March
  ['march', 'mar', 'märz', 'maerz', 'marz', 'mär', 'mrz', 'март', 'марта', 'մարտ', 'наурыз'],
  // April
  ['april', 'apr', 'апрель', 'апреля', 'апр', 'ապրիլ', 'сәуір'],
  // May
  ['may', 'mai', 'май', 'мая', 'մայիս', 'мамыр'],
  // June
  ['june', 'jun', 'juni', 'июнь', 'июня', 'июн', 'հունիս', 'маусым'],
  // July
  ['july', 'jul', 'juli', 'июль', 'июля', 'июл', 'հուլիս', 'шілде'],
  // August
  ['august', 'aug', 'август', 'августа', 'авг', 'օգոստոս', 'тамыз'],
  // September
  [
    'september',
    'sep',
    'sept',
    'сентябрь',
    'сентября',
    'сен',
    'сент',
    'սեպտեմբեր',
    'қыркүйек',
  ],
  // October
  ['october', 'oct', 'oktober', 'okt', 'октябрь', 'октября', 'окт', 'հոկտեմբեր', 'қазан'],
  // November
  ['november', 'nov', 'ноябрь', 'ноября', 'ноя', 'нояб', 'նոյեմբեր', 'қараша'],
  // December
  [
    'december',
    'dec',
    'dezember',
    'dez',
    'декабрь',
    'декабря',
    'дек',
    'դեկտեմբեր',
    'желтоқсан',
  ],
]

/** The Armenian nominative names; the genitive adds `ի` (`նոյեմբերի`), added below for all of them. */
const ARMENIAN = new Set([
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
])

function buildMonthNames(): ReadonlyMap<string, number> {
  const map = new Map<string, number>()
  NAMES.forEach((names, index) => {
    for (const name of names) {
      const key = foldMonth(name)
      map.set(key, index + 1)
      if (ARMENIAN.has(name)) map.set(key + 'ի', index + 1)
    }
  })
  return map
}

/** Folded month name or abbreviation → 1–12. */
export const MONTH_NAMES: ReadonlyMap<string, number> = buildMonthNames()

/** Folded Roman numeral → 1–12. */
export const ROMAN_MONTHS: ReadonlyMap<string, number> = new Map(
  ['i', 'ii', 'iii', 'iv', 'v', 'vi', 'vii', 'viii', 'ix', 'x', 'xi', 'xii'].map(
    (numeral, index) => [numeral, index + 1] as const,
  ),
)
