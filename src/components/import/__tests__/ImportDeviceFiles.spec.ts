import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import Button from 'primevue/button'
import { csv } from '@/import/__tests__/csvFixtures'
import { button, pageText, settle } from '@/components/tags/__tests__/dom'
import ImportDeviceFiles from '../ImportDeviceFiles.vue'
import {
  cardPayment,
  CURRENT_PART,
  setupImportHarness,
  teardownImportHarness,
  type ImportHarness,
} from './harness'

vi.mock('@/db/init', async () => (await import('@/components/budgets/__tests__/dbInitMock')).dbInit)

const mocks = vi.hoisted(() => ({ saveFile: vi.fn<(file: File) => void>() }))
vi.mock('@/import/saveFile', () => ({ saveFile: mocks.saveFile }))

let h: ImportHarness
beforeEach(async () => {
  mocks.saveFile.mockClear()
  h = await setupImportHarness()
})
afterEach(() => teardownImportHarness(h))

const NAME = 'account-statement.csv'
const TEXT = csv(cardPayment('Lidl', '2026-11-03 18:41:07', '-12.34'))

/** Drops the file, answers its part and saves its one line now: imported, nothing left in review. */
async function dropImported(text = TEXT, name = NAME) {
  const file = await h.drop(text, name)
  await h.store.answerPart(file.id, CURRENT_PART, { account_id: h.ids.revolut })
  const ref = `${file.id}:0`
  h.tick()
  await h.store.saveNow(ref, h.editOf(h.lineOf(ref), h.ids.groceries), {
    applyToOthers: false,
    always: false,
  })
  return file
}

describe('ImportDeviceFiles', () => {
  it('lists every kept file with its format, period, size and state', async () => {
    await dropImported()
    h.tick()
    await h.drop(csv(cardPayment('Lidl', '2026-10-05 10:00:00', '-9.99')), 'october.csv')
    await h.mount(ImportDeviceFiles, { props: { open: true } })
    const rows = document.querySelectorAll('[data-testid=device-file]')
    expect(pageText()).toContain('Files on this device (2)')
    // Newest first: the one still in review.
    expect(rows[0]!.textContent).toContain('october.csv')
    expect(rows[0]!.textContent).toContain('Revolut CSV')
    expect(rows[0]!.textContent).toContain('5 Oct – 6 Oct 2026')
    expect(rows[0]!.textContent).toMatch(/\d+ bytes/)
    expect(rows[0]!.textContent).toContain('In review')
    expect(rows[0]!.textContent).not.toContain('Imported')
    expect(rows[1]!.textContent).toContain(NAME)
    expect(rows[1]!.textContent).toContain('3 Nov – 4 Nov 2026')
    expect(rows[1]!.textContent).toContain('Imported 28 Nov 2026')
    expect(rows[1]!.textContent).not.toContain('In review')
    expect(pageText()).toContain(
      'These files stay on this device only: they are never synced or uploaded.',
    )
  })

  it('says both when a file is imported and has lines still in review', async () => {
    const file = await h.drop(
      csv(
        cardPayment('Lidl', '2026-11-03 18:41:07', '-12.34'),
        cardPayment('nahkauf', '2026-11-05 12:00:00', '-11.99'),
      ),
    )
    await h.store.answerPart(file.id, CURRENT_PART, { account_id: h.ids.revolut })
    const ref = `${file.id}:0`
    h.tick()
    await h.store.saveNow(ref, h.editOf(h.lineOf(ref), h.ids.groceries), {
      applyToOthers: false,
      always: false,
    })
    await h.mount(ImportDeviceFiles, { props: { open: true } })
    expect(pageText()).toContain('Imported 28 Nov 2026 · 1 line still in review')
  })

  it('does not count the lines recorded as ignored as still in review', async () => {
    const file = await h.drop(
      csv(
        cardPayment('Lidl', '2026-11-03 18:41:07', '-12.34'),
        cardPayment('nahkauf', '2026-11-05 12:00:00', '-11.99'),
      ),
    )
    await h.store.answerPart(file.id, CURRENT_PART, { account_id: h.ids.revolut })
    const ref = `${file.id}:0`
    h.tick()
    await h.store.saveNow(ref, h.editOf(h.lineOf(ref), h.ids.groceries), {
      applyToOthers: false,
      always: false,
    })
    h.tick()
    await h.store.setTicked([`${file.id}:1`], true)
    await h.store.ignoreSelected()
    await h.mount(ImportDeviceFiles, { props: { open: true } })
    expect(pageText()).toContain('Imported 28 Nov 2026')
    expect(pageText()).not.toContain('still in review')
  })

  it('reads a never-imported file whose lines are all ignored as Ignored, not In review', async () => {
    const text = csv(cardPayment('Lidl', '2026-11-03 18:41:07', '-12.34'))
    const first = await h.drop(text, 'first.csv')
    await h.store.answerPart(first.id, CURRENT_PART, { account_id: h.ids.revolut })
    h.tick()
    await h.store.setTicked([`${first.id}:0`], true)
    await h.store.ignoreSelected()
    // The same statement again, in a file no Import has read: its line is Ignored earlier.
    h.tick()
    const again = await h.drop(
      csv(cardPayment('Lidl', '2026-11-03 18:41:07', '-12.34', { Balance: '99.00' })),
      'again.csv',
    )
    await h.store.answerPart(again.id, CURRENT_PART, { account_id: h.ids.revolut })
    await h.mount(ImportDeviceFiles, { props: { open: true } })
    const row = [...document.querySelectorAll('[data-testid=device-file]')].find((r) =>
      r.textContent!.includes('again.csv'),
    )!
    expect(h.store.deviceFiles.find((f) => f.id === again.id)!.imported_at).toBeNull()
    expect(h.store.deviceFiles.find((f) => f.id === again.id)!.waiting).toBeGreaterThan(0)
    expect(row.textContent).toContain('Ignored')
    expect(row.textContent).not.toContain('In review')
  })

  it('is folded unless open, with a count, and says so when empty', async () => {
    const w = await h.mount(ImportDeviceFiles, { props: { open: false } })
    expect(pageText()).toContain('Files on this device (0)')
    const body = w.get('#device-files-body')
    expect(body.attributes('style')).toContain('display: none')
    await w.get('button[aria-expanded]').trigger('click')
    expect(body.attributes('style') ?? '').not.toContain('display: none')
    expect(pageText()).toContain('No files on this device yet.')
  })

  it('Download saves the file byte for byte under its name', async () => {
    await dropImported()
    const w = await h.mount(ImportDeviceFiles, { props: { open: true } })
    await w.get(`[aria-label="Download ${NAME}"]`).trigger('click')
    await settle()
    expect(mocks.saveFile).toHaveBeenCalledTimes(1)
    const saved = mocks.saveFile.mock.calls[0]![0]
    expect(saved).toBeInstanceOf(File)
    expect(saved.name).toBe(NAME)
    expect(Array.from(new Uint8Array(await saved.arrayBuffer()))).toEqual(
      Array.from(new TextEncoder().encode(TEXT)),
    )
  })

  it('Remove asks, then takes the file off the device, and its transactions stay', async () => {
    await dropImported()
    const before = await h.db.exec<{ n: number }>(
      'SELECT COUNT(*) AS n FROM transactions WHERE deleted_at_utc IS NULL',
    )
    const w = await h.mount(ImportDeviceFiles, { props: { open: true } })
    await w.get(`[aria-label="Remove ${NAME}"]`).trigger('click')
    await settle()
    expect(pageText()).toContain(
      `Remove ${NAME} from this device? The transactions it imported stay. Download it first if you have no other copy.`,
    )
    expect(h.store.deviceFiles).toHaveLength(1)
    button('Cancel').click()
    await settle()
    expect(h.store.deviceFiles).toHaveLength(1)

    await w.get(`[aria-label="Remove ${NAME}"]`).trigger('click')
    await settle()
    button('Remove').click()
    await settle()
    expect(h.store.deviceFiles).toHaveLength(0)
    expect(pageText()).toContain('No files on this device yet.')
    const after = await h.db.exec<{ n: number }>(
      'SELECT COUNT(*) AS n FROM transactions WHERE deleted_at_utc IS NULL',
    )
    expect(after[0]!.n).toBe(before[0]!.n)
    expect(before[0]!.n).toBeGreaterThan(0)
  })

  it('Download and Remove are outlined Buttons, labelled on a PC, with aria-labels naming the file', async () => {
    await dropImported()
    const w = await h.mount(ImportDeviceFiles, { props: { open: true } })
    for (const [verb, icon] of [
      ['Download', 'pi pi-download'],
      ['Remove', 'pi pi-trash'],
    ] as const) {
      const b = w
        .findAllComponents(Button)
        .find((c) => c.attributes('aria-label') === `${verb} ${NAME}`)!
      expect(b.props('outlined')).toBe(true)
      expect(b.props('severity')).toBe('secondary')
      expect(b.props('label')).toBe(verb)
      expect(b.props('icon')).toBe(icon)
      expect(b.props('pt')).toEqual({ label: { class: 'hidden md:inline' } })
    }
  })

  it("says a file's lasting note as the file list does: Not readable, Not recognised", async () => {
    await h.store.addFiles([
      new File(
        [csv(cardPayment('Lidl', '2026-11-04 18:41:07', '-1.00', { State: 'WEIRD' }))],
        'bad.csv',
        { type: 'text/csv' },
      ),
      new File(['hello'], 'notes.txt', { type: 'text/plain' }),
    ])
    await h.mount(ImportDeviceFiles, { props: { open: true } })
    const rowOf = (name: string) =>
      [...document.querySelectorAll('[data-testid=device-file]')].find((r) =>
        r.textContent?.includes(name),
      )!.textContent!
    expect(rowOf('bad.csv')).toContain('Not readable')
    expect(rowOf('bad.csv')).not.toContain('Not recognised')
    expect(rowOf('notes.txt')).toContain('Not recognised')
    // A file no reader read has no review: it is not "In review".
    expect(rowOf('notes.txt')).not.toContain('In review')
    expect(rowOf('bad.csv')).not.toContain('In review')
    // The one-time reading error may quote the statement: never here.
    expect(pageText()).not.toContain('WEIRD')
  })
})
