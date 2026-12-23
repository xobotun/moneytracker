import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import type { VueWrapper } from '@vue/test-utils'
import { createPinia, type Pinia } from 'pinia'
import { stubBrowser } from '@/components/tags/__tests__/dom'
import { DERIVED_CLASS } from '@/components/derived'
import { localMoment } from '@/db/LocalMoment'
import { noDetails } from '@/db/repositories/TagDetailsRepository'
import type { ShortId } from '@/db/shortId'
import type { TagDetailValues } from '@/db/types'
import { formatShortDate, setDateTimeDisplay } from '@/format/date'
import { byId, tag } from '@/tags/__tests__/fixtures'
import {
  draftFromInput,
  newDraft,
  resolveDraft,
  setDateOnly,
  setDescription,
  setOverride,
  setTags,
  type DraftContext,
  type TransactionDraft,
} from '@/transactions/draft'
import { ACCOUNTS, euros, mountWith, seedStores } from '../../__tests__/fixtures'
import EntryChips, { type ChipField } from '../EntryChips.vue'

const TODAY = '2026-11-01'
/** The dialog opened at 14:32 on 1 Nov in Berlin. */
const OPENED = localMoment('2026-11-01T14:32:41.250+01:00', 'Europe/Berlin')

const rewe = tag('Rewe', { kind: 'merchant' })
const reweAlex = tag('Rewe Alexanderplatz', { kind: 'location' })
const lisbon = tag('Lisbon', { kind: 'journey' })
const weekly = tag('weekly-shop', { kind: 'tag' })
const gift = tag('gift', { kind: 'tag' })
const TAGS = [rewe, reweAlex, lisbon, weekly, gift]

function ctx(over: Partial<DraftContext> = {}): DraftContext {
  return {
    accountsById: new Map(ACCOUNTS.map((a) => [a.id, a])),
    tagsById: byId(...TAGS),
    details: new Map<ShortId, TagDetailValues>([
      [reweAlex.id, { ...noDetails(), merchant_id: rewe.id }],
    ]),
    listAccountId: null,
    lastAccounts: { from: null, to: null },
    openedAt: OPENED,
    today: TODAY,
    baseCurrency: 'EUR',
    matchedPlace: null,
    journey: null,
    rate: () => null,
    ...over,
  }
}

describe('EntryChips', () => {
  let pinia: Pinia
  let wrapper: VueWrapper | null = null

  beforeEach(() => {
    pinia = createPinia()
    seedStores(pinia, TAGS)
    stubBrowser()
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-11-01T13:32:41.250Z'))
    setDateTimeDisplay({ time: '24h', date: 'system' })
  })
  afterEach(() => {
    wrapper?.unmount()
    wrapper = null
    vi.useRealTimers()
    vi.unstubAllGlobals()
    setDateTimeDisplay({ time: 'system', date: 'system' })
  })

  function mountChips(
    draft: TransactionDraft,
    over: Partial<DraftContext> = {},
    open: ChipField[] = [],
  ) {
    wrapper = mountWith(
      EntryChips,
      { draft, resolved: resolveDraft(draft, ctx(over)), open: new Set(open) },
      pinia,
    )
    return wrapper
  }
  /** The chips in order: their text, and how each looks. */
  const chips = () =>
    wrapper!.findAll('button').map((b) => ({
      text: b.text(),
      outlined: b.classes().includes('p-button-outlined'),
      faint: b.find('.p-button-label').classes().includes(DERIVED_CLASS),
      title: b.attributes('title') ?? null,
    }))

  it('label the values, faint when derived', () => {
    mountChips(newDraft('expense', OPENED), { matchedPlace: reweAlex.id })

    expect(chips()).toEqual([
      { text: 'Now, 14:32', outlined: false, faint: true, title: 'now' },
      {
        text: 'Rewe Alexanderplatz',
        outlined: false,
        faint: true,
        title: 'from your position at Rewe Alexanderplatz',
      },
      { text: 'Journey', outlined: true, faint: false, title: null },
      { text: 'Tags', outlined: true, faint: false, title: null },
      { text: 'Note', outlined: true, faint: false, title: null },
      { text: 'Accounted for…', outlined: true, faint: false, title: null },
    ])
    // An empty chip offers to add: a + icon.
    expect(wrapper!.findAll('.p-button-outlined .pi-plus')).toHaveLength(4)
  })

  it('TXN-10.16 a remembered day shows as its date and the opening time, faint, not as "Now"', () => {
    mountChips(newDraft('expense', OPENED), { rememberedDay: '2026-10-17' })
    expect(chips()[0]).toEqual({
      text: formatShortDate('2026-10-17', TODAY) + ', 14:32',
      outlined: false,
      faint: true,
      title: 'the day of your last new transaction',
    })
  })

  it('a journey under way shows faint; a transfer has no journey chip, nor a place chip (its Place waits under "More fields")', () => {
    mountChips(newDraft('expense', OPENED), { journey: lisbon.id })
    expect(chips()[2]).toEqual({ text: 'Lisbon', outlined: false, faint: true, title: 'under way' })
    wrapper!.unmount()

    mountChips(newDraft('transfer', OPENED), { journey: lisbon.id })
    expect(chips().map((c) => c.text)).toEqual([
      'Now, 14:32',
      'Tags',
      'Note',
      'Accounted for…',
    ])
  })

  it('a date only shows its day and no time', () => {
    // "Today" is read in the run's zone; 09:00 UTC is 1 Nov everywhere from New York to Kiritimati
    // (the zones scripts/test-zones.mjs runs), so the chip's day is the draft's TODAY in each.
    vi.setSystemTime(new Date('2026-11-01T09:00:00Z'))
    mountChips(setDateOnly(newDraft('expense', OPENED), true, { day: TODAY, time: '14:32' }))
    expect(chips()[0]).toEqual({ text: 'Today', outlined: false, faint: true, title: 'now' })
  })

  it('typed values show as typed', () => {
    let d = newDraft('expense', OPENED)
    d = setTags(d, [weekly.id, gift.id])
    d = setDescription(d, 'Lunch with Ana')
    d = setOverride(d, '2026-10-01')
    mountChips(d)

    expect(chips().slice(3)).toEqual([
      { text: '#weekly-shop #gift', outlined: false, faint: false, title: null },
      { text: 'Lunch with Ana', outlined: false, faint: false, title: null },
      {
        text: `Accounted for ${formatShortDate('2026-10-01', TODAY)}`,
        outlined: false,
        faint: false,
        title: null,
      },
    ])
  })

  it('an edited expense without a journey still offers the Journey chip', () => {
    const saved = euros('saved', 1250, {
      transaction_at: localMoment('2026-10-24T19:05:00.000+02:00', 'Europe/Berlin'),
      journey_id: null,
    })
    mountChips(draftFromInput(saved))

    expect(chips().map((c) => c.text)).toEqual([
      `${formatShortDate('2026-10-24', TODAY)}, 19:05`,
      'Place',
      'Journey',
      'Tags',
      'Note',
      'Accounted for…',
    ])
    // Saved, nothing is derived.
    expect(chips()[0]!.faint).toBe(false)
  })

  it('a tapped chip asks to open its field; an open one leaves the row', async () => {
    mountChips(newDraft('expense', OPENED), {}, ['note'])
    expect(chips().map((c) => c.text)).not.toContain('Note')

    const tags = wrapper!.findAll('button').find((b) => b.text() === 'Tags')!
    await tags.trigger('click')

    expect(wrapper!.emitted('open')).toEqual([['tags']])
  })
})
