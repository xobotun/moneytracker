import { describe, it, expect } from 'vitest'
import { asShortId } from '@/db/shortId'
import {
  applyOtherNames,
  carriedNames,
  cleanOtherNames,
  mergedNames,
  mergedNamesByTag,
  namesAddedByMerge,
  namesFindingTargetAfterMerge,
  retiredAfterMerge,
  looksLikeTypoFix,
  withOtherName,
} from '../otherNames'
import { merged, tag } from './fixtures'

describe('cleanOtherNames', () => {
  it('trims, drops empty ones, the main name and repeats ignoring case', () => {
    expect(cleanOtherNames('Rewe', [' REWE Markt ', '', 'rewe', 'Rewe markt', 'Billa'])).toEqual([
      'REWE Markt',
      'Billa',
    ])
  })
})

describe('carriedNames', () => {
  const work = tag('work')
  const job = merged('job', 'work', { synonyms: ['occupation'] })
  const side = merged('side job', 'job')
  const other = tag('other')

  it('follows the merge chains that end at the tag', () => {
    expect(carriedNames(work.id, [job, other, side, work])).toEqual([
      'job',
      'occupation',
      'side job',
    ])
    expect(carriedNames(other.id, [job, other, side, work])).toEqual([])
  })

  it('lists a name once, in its first spelling', () => {
    const jobs = merged('Jobs', 'work', { synonyms: ['JOB'] })
    expect(carriedNames(work.id, [job, jobs, work])).toEqual(['job', 'occupation', 'Jobs'])
  })

  it('stops on a merge cycle', () => {
    const a = merged('a', 'b')
    const b = merged('b', 'a')
    expect(carriedNames(asShortId('a'), [a, b])).toEqual([])
  })
})

describe('mergedNames', () => {
  it("leaves out the tag's own names and retired ones", () => {
    const work = tag('work', { synonyms: ['Job'], retired_names: ['occupation'] })
    const job = merged('job', 'work', { synonyms: ['occupation', 'gig', 'WORK'] })
    expect(mergedNames(work, [job, work])).toEqual(['gig'])
  })
})

describe('applyOtherNames', () => {
  const plain = { name: 'work', synonyms: [] as string[], retired_names: [] as string[] }
  /** Shown as `shown`, kept as `kept`. */
  const edit = (shown: string[], kept: string[]) => ({ shown, kept })

  it('retires a removed merged name', () => {
    expect(applyOtherNames({ ...plain, synonyms: ['job'] }, ['job'], edit(['job'], []))).toEqual({
      synonyms: [],
      retired_names: ['job'],
    })
  })

  it('retires a removed merged name that was not a synonym', () => {
    expect(applyOtherNames(plain, ['job'], edit(['job'], []))).toEqual({
      synonyms: [],
      retired_names: ['job'],
    })
  })

  it('drops a plain synonym without retiring it, ignoring case', () => {
    expect(applyOtherNames({ ...plain, synonyms: ['WB'] }, [], edit(['wb'], []))).toEqual({
      synonyms: [],
      retired_names: [],
    })
  })

  it('keeps a merged-only name out of the synonyms', () => {
    expect(applyOtherNames(plain, ['job'], edit(['job'], ['job']))).toEqual({
      synonyms: [],
      retired_names: [],
    })
    // Typed in another spelling, it still finds the tag through the merged one.
    expect(applyOtherNames(plain, ['job'], edit(['job'], ['Job']))).toEqual({
      synonyms: [],
      retired_names: [],
    })
  })

  it('un-retires a name typed again', () => {
    expect(
      applyOtherNames({ ...plain, retired_names: ['job'] }, ['job'], edit([], ['Job'])),
    ).toEqual({ synonyms: ['Job'], retired_names: [] })
  })

  it('keeps earlier retired names and adds new synonyms', () => {
    expect(
      applyOtherNames({ ...plain, retired_names: ['gig'] }, ['gig', 'job'], {
        shown: ['job'],
        kept: [' WB ', 'job'],
      }),
    ).toEqual({ synonyms: ['WB'], retired_names: ['gig'] })
  })

  it('never retires the main name', () => {
    expect(applyOtherNames({ ...plain, name: 'job' }, ['job'], edit(['job'], []))).toEqual({
      synonyms: [],
      retired_names: [],
    })
  })

  it('drops a synonym that became the main name', () => {
    // Renamed to one of its synonyms: `name` is the new name.
    const renamed = { ...plain, name: 'job', synonyms: ['wb', 'Job'] }
    expect(applyOtherNames(renamed, [], edit(['wb', 'Job'], ['wb', 'Job']))).toEqual({
      synonyms: ['wb'],
      retired_names: [],
    })
  })

  it('takes a synonym typed again in another spelling', () => {
    expect(
      applyOtherNames(
        { ...plain, synonyms: ['wb', 'job'] },
        [],
        edit(['wb', 'job'], ['wb', 'Job']),
      ),
    ).toEqual({ synonyms: ['wb', 'Job'], retired_names: [] })
  })

  describe('names changed since they were shown', () => {
    it('keeps a name merged in meanwhile, as a synonym and through the merged tag', () => {
      // Shown ['wb']; then X was merged in, adding its name and its own merged name.
      const now = { ...plain, synonyms: ['wb', 'X'] }
      expect(applyOtherNames(now, ['X', 'old X'], edit(['wb'], ['wb']))).toEqual({
        synonyms: ['wb', 'X'],
        retired_names: [],
      })
    })

    it('keeps a plain synonym added meanwhile, while applying a removal', () => {
      const now = { ...plain, synonyms: ['wb', 'new'] }
      expect(applyOtherNames(now, [], edit(['wb'], []))).toEqual({
        synonyms: ['new'],
        retired_names: [],
      })
    })

    it('adds a typed name after those added meanwhile, once', () => {
      const now = { ...plain, synonyms: ['wb', 'X'] }
      expect(applyOtherNames(now, ['X'], edit(['wb'], ['wb', 'gig', 'x']))).toEqual({
        synonyms: ['wb', 'X', 'gig'],
        retired_names: [],
      })
    })

    it('retires a removed name that a tag merged in meanwhile carries', () => {
      const now = { ...plain, synonyms: ['wb'] }
      expect(applyOtherNames(now, ['wb'], edit(['wb'], []))).toEqual({
        synonyms: [],
        retired_names: ['wb'],
      })
    })

    it('does nothing for a removed name that is gone already', () => {
      expect(applyOtherNames(plain, [], edit(['wb'], []))).toEqual({
        synonyms: [],
        retired_names: [],
      })
    })

    it('leaves a name retired meanwhile retired when it was kept untouched', () => {
      const now = { ...plain, synonyms: ['wb'], retired_names: ['X'] }
      expect(applyOtherNames(now, ['X'], edit(['wb', 'X'], ['wb', 'X']))).toEqual({
        synonyms: ['wb'],
        retired_names: ['X'],
      })
    })

    it('leaves a synonym removed meanwhile removed when it was kept untouched', () => {
      expect(applyOtherNames(plain, [], edit(['wb'], ['wb']))).toEqual({
        synonyms: [],
        retired_names: [],
      })
    })
  })
})

describe('mergedNamesByTag', () => {
  it('gives each tag its mergedNames in one pass', () => {
    const work = tag('work', { synonyms: ['Job'] })
    const other = tag('other')
    const tags = [
      work,
      other,
      merged('job', 'work', { synonyms: ['gig'] }),
      merged('side', 'job'),
      merged('a', 'b'),
      merged('b', 'a'),
    ]
    const byTag = mergedNamesByTag(tags)
    expect(byTag.get(work.id)).toEqual(mergedNames(work, tags))
    expect(byTag.get(work.id)).toEqual(['gig', 'side'])
    expect(byTag.get(other.id) ?? []).toEqual([])
  })
})

describe('retiredAfterMerge', () => {
  const target = { name: 'work', retired_names: ['old'] }

  it("keeps both sides' retired names", () => {
    expect(retiredAfterMerge(target, { retired_names: ['gone'] }, [], [])).toEqual(['old', 'gone'])
  })

  it('does not retire a name the target still has, as a synonym or a merged name', () => {
    const source = { retired_names: ['WB', 'gig', 'work'] }
    expect(retiredAfterMerge(target, source, ['wb'], ['Gig'])).toEqual(['old'])
  })
})

describe('namesAddedByMerge', () => {
  const food = { name: 'Food', synonyms: ['lunch', 'Eats'] }

  it("adds the source's name and synonyms the target lacks, in order", () => {
    expect(namesAddedByMerge({ name: 'Groceries', synonyms: ['Market'] }, food)).toEqual([
      'Groceries',
      'Market',
    ])
  })

  it("leaves out the target's name and synonyms, ignoring case", () => {
    const lunch = { name: 'Lunch', synonyms: ['Midday', 'FOOD', 'eats'] }
    expect(namesAddedByMerge(lunch, food)).toEqual(['Midday'])
  })

  it('keeps the first spelling of a repeated name', () => {
    const snack = { name: 'Snack', synonyms: ['snack', 'Bite', 'BITE'] }
    expect(namesAddedByMerge(snack, food)).toEqual(['Snack', 'Bite'])
  })

  it('adds nothing when the target has every name already', () => {
    expect(namesAddedByMerge({ name: 'LUNCH', synonyms: ['eats'] }, food)).toEqual([])
  })
})

describe('namesFindingTargetAfterMerge', () => {
  const work = tag('work', { synonyms: ['occupation'] })
  const job = merged('job', 'work', { synonyms: ['gig'] })
  const side = merged('side job', 'job')

  it("lists the source's own names, then the names merged into it, along the chain", () => {
    const career = tag('career')
    expect(namesFindingTargetAfterMerge(work, career, [job, side, work, career])).toEqual([
      'work',
      'occupation',
      'job',
      'gig',
      'side job',
    ])
  })

  it('leaves out the names the target has, merged ones included, ignoring case', () => {
    const career = tag('career', { synonyms: ['GIG'] })
    const oldJob = merged('old job', 'career', { name: 'JOB' })
    const oldWork = merged('old work', 'career', { name: 'Work' })
    expect(
      namesFindingTargetAfterMerge(work, career, [job, side, work, career, oldJob, oldWork]),
    ).toEqual(['occupation', 'side job'])
  })

  it('leaves out a merged name the target retired, but not an own name it retired', () => {
    const career = tag('career', { retired_names: ['Job', 'occupation'] })
    expect(namesFindingTargetAfterMerge(work, career, [job, side, work, career])).toEqual([
      'work',
      'occupation',
      'gig',
      'side job',
    ])
  })

  it("leaves out the source's retired names", () => {
    const retiring = tag('work', { retired_names: ['gig'] })
    const career = tag('career')
    expect(namesFindingTargetAfterMerge(retiring, career, [job, retiring, career])).toEqual([
      'work',
      'job',
    ])
  })
})

describe('withOtherName', () => {
  it('adds the name at the end, trimmed, unless it is there ignoring case', () => {
    expect(withOtherName(['Tinkoff Bank'], ' Tinkoff ')).toEqual(['Tinkoff Bank', 'Tinkoff'])
    expect(withOtherName(['TINKOFF', 'TCS'], 'Tinkoff')).toEqual(['TINKOFF', 'TCS'])
    expect(withOtherName([], 'Tinkoff')).toEqual(['Tinkoff'])
  })
})

describe('looksLikeTypoFix', () => {
  it('is true for one or two letters added, dropped, changed or swapped', () => {
    expect(looksLikeTypoFix('Reve', 'Rewe')).toBe(true) // changed
    expect(looksLikeTypoFix('Rewee', 'Rewe')).toBe(true) // dropped
    expect(looksLikeTypoFix('Edka', 'Edeka')).toBe(true) // added
    expect(looksLikeTypoFix('Lidl', 'Lild')).toBe(true) // two neighbours swapped: one edit
    expect(looksLikeTypoFix('Starbcuks Cofee', 'Starbucks Coffee')).toBe(true) // a swap and an addition
    expect(looksLikeTypoFix('Edeka Center', 'Edeka Centre')).toBe(true) // two neighbours swapped
  })

  it('ignores case, so a case change counts for nothing', () => {
    expect(looksLikeTypoFix('REWE MARKT', 'Rewe Markt')).toBe(true)
    expect(looksLikeTypoFix('ÄRZTE', 'ärzte')).toBe(true)
  })

  it('is false for three edits or more', () => {
    expect(looksLikeTypoFix('Tinkoff', 'T-Bank')).toBe(false)
    expect(looksLikeTypoFix('Rewe', 'Rewe City')).toBe(false)
    expect(looksLikeTypoFix('Netto', 'Penny')).toBe(false)
  })

  it('is false when either name is shorter than 3 characters', () => {
    expect(looksLikeTypoFix('DM', 'DB')).toBe(false)
    expect(looksLikeTypoFix('Ab', 'Abc')).toBe(false)
    expect(looksLikeTypoFix('  Ab  ', 'Abc')).toBe(false) // trimmed first
  })

  it('counts letters beyond the basic plane as one each', () => {
    expect(looksLikeTypoFix('Café 🍕', 'Café 🍔')).toBe(true)
  })
})
