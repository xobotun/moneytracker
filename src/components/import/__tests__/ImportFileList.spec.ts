import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import Button from 'primevue/button'
import { defineComponent, h as vh } from 'vue'
import type { VueWrapper } from '@vue/test-utils'
import { csv, row } from '@/import/__tests__/csvFixtures'
import {
  ACCOUNT_COLUMNS,
  type Column,
  fakePdfjs,
  page,
  row as pdfRow,
  SUB_SIZE,
} from '@/import/__tests__/runFixtures'
import { compareRuns, type PdfjsLike } from '@/import/pdfText'
import type { TextRun } from '@/import/types'
import type { UUID } from '@/db/uuid'
import { useImportStore } from '@/stores/importReview'
import { button, pageText, settle } from '@/components/tags/__tests__/dom'
import { DERIVED_CLASS } from '@/components/derived'
import ZonePicker from '@/components/ZonePicker.vue'
import { held } from '@/components/budgets/__tests__/dbInitMock'
import { momentAt } from '@/db/LocalMoment'
import { deviceZone } from '@/db/SyncedSettingKey'
import { zoneName } from '@/format/zoneName'
import { useTimeSettingsStore } from '@/stores/timeSettings'
import { zoneNote } from '@/transactions/entryInput'
import { fileLabels, filePeriods } from '../fileLabels'
import ImportFileList from '../ImportFileList.vue'
import {
  cardPayment,
  CURRENT_PART,
  setupImportHarness,
  teardownImportHarness,
  type ImportHarness,
} from './harness'

vi.mock('@/db/init', async () => (await import('@/components/budgets/__tests__/dbInitMock')).dbInit)

const mocks = vi.hoisted(() => ({
  saveFile: vi.fn<(file: File) => void>(),
  pdfjs: null as PdfjsLike | null,
}))
vi.mock('@/import/saveFile', () => ({ saveFile: mocks.saveFile }))
vi.mock('@/import/pdfText', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/import/pdfText')>()
  return {
    ...actual,
    loadPdfjs: async () => {
      if (mocks.pdfjs === null) throw new Error('no pdf.js in this test')
      return mocks.pdfjs
    },
  }
})

const SAVINGS_COLUMNS: readonly Column[] = [
  { name: 'Date', x: 40 },
  { name: 'Description', x: 110 },
  { name: 'Gross interest', x: 300 },
  { name: 'Money in', x: 380 },
  { name: 'Money out', x: 450 },
  { name: 'Balance', x: 520 },
]

let h: ImportHarness
beforeEach(async () => {
  mocks.saveFile.mockClear()
  mocks.pdfjs = null
  h = await setupImportHarness()
})
afterEach(() => teardownImportHarness(h))

/** The list as the page gives it: the store's files, followed as they change. */
const Host = defineComponent({
  emits: ['addFiles'],
  setup(_, { emit }) {
    const store = useImportStore()
    return () => vh(ImportFileList, { files: store.files, onAddFiles: () => emit('addFiles') })
  },
})
const mountList = () => h.mount(Host)

/** A made-up account PDF with one Lidl payment of `date`, and `foreign` payments paid in AMD. */
async function dropPdf(name: string, date: string, foreign = 0) {
  const rows = [
    pdfRow(date, 'Lidl', { out: '€12.34', balance: '€456.78', sub: ['Card: ******1234'] }),
    ...Array.from({ length: foreign }, (_, i) =>
      pdfRow(date, `Grocer ${i}`, {
        out: '€20.00',
        balance: '€400.00',
        sub: ['Revolut Rate €1.00 = 400.00 AMD', 'Card: ******1234'],
      }),
    ),
  ]
  let runs: TextRun[] = [
    ...page(1, rows),
    { page: 1, x: 365, y: 760, size: 8, width: 64, text: 'Revolut Bank UAB' },
    {
      page: 1,
      x: 40,
      y: 725,
      size: 12,
      width: 300,
      text: 'Account transactions from January 1, 2026 to January 31, 2026',
    },
  ]
  const column = ACCOUNT_COLUMNS.find((c) => c.name === 'Money out')!
  for (const line of runs.filter((r) => r.text === 'Revolut Rate €1.00 = 400.00 AMD'))
    runs = [
      ...runs,
      { page: 1, x: column.x, y: line.y, size: SUB_SIZE, width: 40, text: '8,000.00 AMD' },
    ]
  mocks.pdfjs = fakePdfjs([runs.sort(compareRuns)])
  await h.store.addFiles([
    new File([new TextEncoder().encode(`%PDF-1.7\n${name}`)], name, { type: 'application/pdf' }),
  ])
}

/** The short name the list gives a file (MTKR-322). */
const labelOf = (file: { id: UUID }) =>
  fileLabels(h.store.files, filePeriods(h.store.staged)).get(file.id)!.short
const buttonOf = (w: VueWrapper, label: string) =>
  w.findAllComponents(Button).find((c) => c.attributes('aria-label') === label)!
const buttons = (w: VueWrapper) => w.findAll('button')

/** The zone picker of the file named `name`: what it shows closed, and its list. */
const zoneShown = () =>
  (document.querySelector('[data-zone-shown]')?.textContent ?? '').replace(/\s+/g, ' ').trim()
async function openZones(name: string) {
  const combobox = document.querySelector(`[aria-label="Time zone of ${name}"]`)!
  ;(combobox.closest('.p-select') as HTMLElement).click()
  await settle()
}
/** The options of the open zone list (a group's heading is an option to PrimeVue too: left out). */
const zoneOptions = () =>
  [
    ...document.querySelectorAll<HTMLElement>(
      '.p-select-overlay [role=option]:not(.p-select-option-group)',
    ),
  ].map((o) => (o.textContent ?? '').trim())
async function pickZone(label: string) {
  const option = [
    ...document.querySelectorAll<HTMLElement>(
      '.p-select-overlay [role=option]:not(.p-select-option-group)',
    ),
  ].find((o) => (o.textContent ?? '').trim() === label)
  if (!option) throw new Error(`no zone "${label}": ${zoneOptions().join(' | ')}`)
  option.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }))
  await settle()
}

describe('ImportFileList', () => {
  it('STAGE-07.6 names each file by its short name, the file name on hover, and says what it brought', async () => {
    await h.drop(
      csv(
        cardPayment('Lidl', '2026-11-03 18:41:07', '-12.34'),
        cardPayment('Kiosk', '2026-11-04 12:00:00', '-5.00', { Product: 'Deposit' }),
      ),
      'jan.csv',
    )
    await dropPdf('jan.pdf', 'Nov 5, 2026')
    await mountList()
    const text = pageText()
    expect(text).toContain('Revolut EUR (CSV)')
    expect(text).toContain('Revolut EUR (PDF)')
    const titles = [...document.querySelectorAll('[title]')].map((e) => e.getAttribute('title'))
    expect(titles).toContain('jan.csv')
    expect(titles).toContain('jan.pdf')
    expect(text).toContain('Revolut CSV')
    expect(text).toContain('Revolut PDF')
    expect(text).toContain('2 lines · 3 Nov – 5 Nov 2026 · Current and Deposit')
    expect(text).toContain('Matches the CSV line by line')
    expect(text).not.toContain('dates only')
  })

  it('STAGE-07.6 tells two CSVs of one account apart by their period', async () => {
    await h.drop(csv(cardPayment('Lidl', '2026-11-03 18:41:07', '-12.34')), 'nov.csv')
    await h.drop(csv(cardPayment('Lidl', '2026-12-03 18:41:07', '-12.34')), 'dec.csv')
    await mountList()
    const names = [...document.querySelectorAll('li span.font-semibold')].map((e) =>
      (e.textContent ?? '').trim(),
    )
    expect(names).toHaveLength(2)
    expect(names[0]).toMatch(/^Revolut EUR \(CSV\), .*Nov 2026$/)
    expect(names[1]).toMatch(/^Revolut EUR \(CSV\), .*Dec 2026$/)
  })

  it('a CSV with two pockets says two pockets, however many kinds of account it holds', async () => {
    await h.drop(
      csv(
        cardPayment('Lidl', '2026-11-03 18:41:07', '-12.34'),
        cardPayment('Kiosk', '2026-11-04 12:00:00', '-5.00', {
          Product: 'Deposit',
          Type: 'Transfer',
          Description: 'To EUR Rainy day',
        }),
        cardPayment('Shop', '2026-11-04 13:00:00', '-5.00', {
          Product: 'Savings',
          Type: 'Transfer',
          Description: 'To EUR Holiday',
        }),
      ),
      'jan.csv',
    )
    await mountList()
    expect(pageText()).toContain('Current, Deposit and Savings (two pockets)')
  })

  it('counts the foreign payments a PDF beside its CSV adds', async () => {
    await h.drop(csv(cardPayment('Lidl', '2026-01-02 18:41:07', '-12.34')), 'jan.csv')
    await dropPdf('jan.pdf', 'Jan 5, 2026', 2)
    await mountList()
    expect(pageText()).toContain(
      'Matches the CSV line by line · adds the paid amount and currency for 2 foreign payments (AMD)',
    )
  })

  it('a PDF alone says it has dates only', async () => {
    await dropPdf('jan.pdf', 'Jan 5, 2026')
    await mountList()
    expect(pageText()).toContain('1 line · dates only')
    expect(pageText()).not.toContain('Matches the CSV')
  })

  it('an unrecognised file names the reason', async () => {
    await h.store.addFiles([new File(['hello'], 'notes.txt', { type: 'text/plain' })])
    await mountList()
    const text = pageText()
    expect(text).toContain('notes.txt')
    expect(text).toContain('Not recognised')
    expect(text).toContain('No reader knows this kind of file yet.')
  })

  it('an unreadable file shows the reader error on screen', async () => {
    // No pdf.js in this test: the PDF cannot be read, and the reason is shown.
    await h.store.addFiles([
      new File([new TextEncoder().encode('%PDF-1.7\nbroken')], 'bad.pdf', {
        type: 'application/pdf',
      }),
    ])
    await mountList()
    const text = pageText()
    expect(text).toContain('Not readable')
    expect(text).toContain('no pdf.js in this test')
  })

  it('a CSV with a row it cannot read stays in the list, its good rows counted and the row named', async () => {
    await h.store.addFiles([
      new File([csv(row(), row({ State: 'WEIRD' }), row())], 'part.csv', { type: 'text/csv' }),
    ])
    await mountList()
    const text = pageText()
    expect(text).toContain('2 lines')
    expect(text).not.toContain('Not readable')
    expect(text).toContain('1 row not read: row 3 (unknown state "WEIRD")')
    expect(text).toContain('can be imported')
  })

  const pocketMove = (pocket: string, amount: string) =>
    row({
      Type: 'Transfer',
      Product: 'Deposit',
      Description: `To EUR ${pocket}`,
      Amount: amount,
    })

  it('asks for the pocket statements missing', async () => {
    const file = await h.drop(
      csv(
        cardPayment('Lidl', '2026-11-03 18:41:07', '-12.34'),
        pocketMove('Holiday', '-6.00'),
        pocketMove('Rainy day', '-5.00'),
      ),
    )
    expect(file.missing_pockets).toEqual(['Holiday', 'Rainy day'])
    const w = await mountList()
    expect(pageText()).toContain(
      "Add your pockets' statements too (Holiday, Rainy day): each pocket's lines and balance are then checked",
    )
    const add = buttons(w).find((b) => b.text() === 'Add files')!
    expect(add.classes().join(' ')).toContain('p-button-outlined')
    await add.trigger('click')
    expect(w.emitted('addFiles')).toHaveLength(1)
  })

  it("names only the pockets still missing once Holiday's statement is dropped", async () => {
    await h.drop(csv(pocketMove('Holiday', '-6.00'), pocketMove('Rainy day', '-5.00')))
    const savings: TextRun[] = [
      ...page(
        1,
        [pdfRow('Jul 3, 2026', 'Deposit to "Holiday"', { in: '€500.00', balance: '€500.00' })],
        SAVINGS_COLUMNS,
      ),
      { page: 1, x: 360, y: 759, size: 22, width: 188, text: 'Savings Statement' },
      { page: 1, x: 48, y: 40, size: 9, width: 240, text: '© 2026 Revolut Bank UAB' },
    ].sort(compareRuns)
    mocks.pdfjs = fakePdfjs([savings])
    await h.store.addFiles([
      new File([new TextEncoder().encode('%PDF-1.7\nholiday')], 'holiday.pdf', {
        type: 'application/pdf',
      }),
    ])
    await mountList()
    const text = pageText()
    expect(text).toContain('Revolut savings statement')
    expect(text).toContain("Add your pockets' statements too (Rainy day):")
    expect(text).not.toContain('Holiday, Rainy day')
    expect(text).not.toContain('(Holiday')
  })

  it('counts the reverted and pending lines under the list', async () => {
    await h.drop(
      csv(
        cardPayment('Lidl', '2026-11-03 18:41:07', '-12.34'),
        row({ Description: 'Kiosk', State: 'REVERTED', 'Completed Date': '', Balance: '' }),
        row({ Description: 'Cafe', State: 'PENDING', 'Completed Date': '', Balance: '' }),
      ),
    )
    await mountList()
    expect(pageText()).toContain('1 reverted line is left out (the bank undid it).')
    expect(pageText()).toContain(
      '1 pending line comes in now and is updated when a later statement has it completed.',
    )
  })

  it('Remove asks, then takes a file and its lines out', async () => {
    const file = await h.drop(csv(cardPayment('Lidl', '2026-11-03 18:41:07', '-12.34')))
    const w = await mountList()
    await w.get(`[aria-label="Remove ${labelOf(file)}"]`).trigger('click')
    await settle()
    expect(pageText()).toContain(
      `Remove ${labelOf(file)} from this device? The transactions it imported stay. Download it first if you have no other copy.`,
    )
    // Asking removes nothing.
    expect(h.store.files).toHaveLength(1)
    button('Cancel').click()
    await settle()
    expect(h.store.files).toHaveLength(1)

    await w.get(`[aria-label="Remove ${labelOf(file)}"]`).trigger('click')
    await settle()
    button('Remove').click()
    await settle()
    expect(h.store.files).toHaveLength(0)
    expect(h.store.staged).toHaveLength(0)
    expect(h.store.deviceFiles).toHaveLength(0)
  })

  it('Download saves a file of the review under its name', async () => {
    const text = csv(cardPayment('Lidl', '2026-11-03 18:41:07', '-12.34'))
    const file = await h.drop(text, 'statement.csv')
    const w = await mountList()
    await w.get(`[aria-label="Download ${labelOf(file)}"]`).trigger('click')
    await settle()
    expect(mocks.saveFile).toHaveBeenCalledTimes(1)
    const saved = mocks.saveFile.mock.calls[0]![0]
    expect(saved.name).toBe('statement.csv')
    expect(await saved.text()).toBe(text)
  })

  it('TZ-11.3 picking a zone keys the file again', async () => {
    const file = await h.drop(csv(cardPayment('Lidl', '2026-11-03 18:41:07', '-12.34')))
    await mountList()
    expect(pageText()).toContain('Times are read as')
    expect(zoneShown()).toBe(zoneNote(momentAt(new Date(), file.zone)))
    await openZones(labelOf(file))
    await pickZone('Yerevan (UTC+4)')
    const now = h.store.files[0]!
    expect(now.zone).toBe('Asia/Yerevan')
    expect(now.zone_source).toBe('typed')
    expect(zoneShown()).toBe('Yerevan time (UTC+4)')
  })

  it("TZ-11.3 TXN-10.12 the file's zone is the shared picker: the file's own zone leads, then the zones of the most rows", async () => {
    vi.spyOn(held.transactions!, 'zoneCounts').mockResolvedValue([
      { zone: 'Europe/Lisbon', count: 9 },
      { zone: 'Asia/Tokyo', count: 4 },
    ])
    const file = await h.drop(csv(cardPayment('Lidl', '2026-11-03 18:41:07', '-12.34')))
    const w = await mountList()
    expect(w.findComponent(ZonePicker).exists()).toBe(true)
    await openZones(labelOf(file))
    const texts = zoneOptions()
    const start = texts.findIndex((t) => t.startsWith("This device's zone")) + 1
    const lead = [...new Set([file.zone, 'Europe/Lisbon', 'Asia/Tokyo'])].map(zoneName)
    expect(texts.slice(start, start + lead.length).map((t) => t.replace(/ \(.*$/, ''))).toEqual(
      lead,
    )
  })

  it('TZ-11.3 TXN-10.14 UTC−12 and UTC+14 are stored as Etc/GMT+12 and Etc/GMT-14 and read back with the true sign', async () => {
    const file = await h.drop(csv(cardPayment('Lidl', '2026-11-03 18:41:07', '-12.34')))
    await mountList()
    for (const [label, stored, shown] of [
      ['UTC−12', 'Etc/GMT+12', 'UTC−12 time'],
      ['UTC+14', 'Etc/GMT-14', 'UTC+14 time'],
    ] as const) {
      await openZones(labelOf(file))
      await pickZone(label)
      expect(h.store.files[0]!.zone).toBe(stored)
      expect(zoneShown()).toBe(shown)
      expect(pageText()).not.toMatch(/GMT[+-]/)
    }
  })

  it('TZ-11.3 TXN-10.14 a whole-hour offset picked is stored as Etc/GMT and read back as UTC±h', async () => {
    const file = await h.drop(csv(cardPayment('Lidl', '2026-11-03 18:41:07', '-12.34')))
    await mountList()
    await openZones(labelOf(file))
    await pickZone('UTC+3')
    expect(h.store.files[0]!.zone).toBe('Etc/GMT-3')
    expect(zoneShown()).toBe('UTC+3 time')
    expect(pageText()).not.toContain('GMT')
  })

  it('TXN-10.14 TZ-11.1 a home zone of UTC+3 reads "UTC+3" in the file\'s zone note, never GMT-3', async () => {
    await useTimeSettingsStore().setHomeZone('Etc/GMT-3')
    await h.drop(csv(cardPayment('Lidl', '2026-11-03 18:41:07', '-12.34')))
    await mountList()
    expect(h.store.files[0]!.zone).toBe('Etc/GMT-3')
    expect(pageText()).toContain(
      `Times are read as UTC+3 time: no earlier import of these lines says otherwise, and this device is set to ${zoneName(deviceZone()!)} time.`,
    )
    expect(zoneShown()).toBe('UTC+3 time')
    expect(pageText()).not.toContain('GMT')
  })

  it("TZ-11.3 the file's own zone leads the picker's frequent zones", async () => {
    const file = await h.drop(csv(cardPayment('Lidl', '2026-11-03 18:41:07', '-12.34')))
    await h.store.setZone(file.id, 'America/Sao_Paulo')
    await mountList()
    await openZones(labelOf(file))
    // After "This device's zone", the frequent group starts with the file's zone.
    expect(zoneOptions()[1]).toBe('Sao Paulo (UTC−3)')
  })

  it("the zone picker still offers the file's own zone and the device's without Intl.supportedValuesOf", async () => {
    const intl = Intl as { supportedValuesOf?: unknown }
    const saved = intl.supportedValuesOf
    intl.supportedValuesOf = undefined
    try {
      const file = await h.drop(csv(cardPayment('Lidl', '2026-11-03 18:41:07', '-12.34')))
      await h.store.setZone(file.id, 'Asia/Yerevan')
      await mountList()
      await openZones(labelOf(file))
      expect(zoneOptions()).toContain('Yerevan (UTC+4)')
      expect(zoneOptions()[0]).toMatch(/^This device's zone \(/)
      expect(zoneOptions()).toContain('UTC+14')
    } finally {
      intl.supportedValuesOf = saved
    }
  })

  it("TZ-11.3 the zone's Change is the zone picker, drawn derived while the app chose the zone", async () => {
    const file = await h.drop(csv(cardPayment('Lidl', '2026-11-03 18:41:07', '-12.34')))
    const w = await mountList()
    expect(() => buttonOf(w, `Change the time zone of ${labelOf(file)}`).exists()).toThrow()
    const picker = w.findComponent(ZonePicker)
    expect(picker.props('label')).toBe(`Time zone of ${labelOf(file)}`)
    expect(picker.props('derived')).toBe(true)
    const shown = () => document.querySelector('[data-zone-shown]')!
    expect(shown().classList.contains(DERIVED_CLASS)).toBe(true)
    expect(shown().closest('[title]')?.getAttribute('title')).toBe(
      'Your home time zone, from Settings: the file names none',
    )
    await openZones(labelOf(file))
    await pickZone('Tokyo (UTC+9)')
    expect(h.store.files[0]!.zone_source).toBe('typed')
    expect(shown().classList.contains(DERIVED_CLASS)).toBe(false)
    expect(shown().closest('[title]')).toBeNull()
  })

  it('the file actions are outlined Buttons', async () => {
    const file = await h.drop(csv(cardPayment('Lidl', '2026-11-03 18:41:07', '-12.34')))
    const w = await mountList()
    for (const label of [`Download ${labelOf(file)}`, `Remove ${labelOf(file)}`]) {
      const b = buttonOf(w, label)
      expect(b.props('outlined')).toBe(true)
      expect(b.props('severity')).toBe('secondary')
      expect(b.props('pt')).toEqual({ label: { class: 'hidden md:inline' } })
    }
  })

  it('answering the account question still works beside the list', async () => {
    const file = await h.drop(csv(cardPayment('Lidl', '2026-11-03 18:41:07', '-12.34')))
    await h.store.answerPart(file.id, CURRENT_PART, { account_id: h.ids.revolut })
    await mountList()
    expect(pageText()).toContain('1 line')
  })
})
