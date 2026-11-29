import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { eur, line, stagedFile } from '@/import/__tests__/fixtures'
import type { KeptEdit, LineChoice, StagedLine } from '@/import/types'
import { Database } from '../../Database'
import { localMoment } from '../../LocalMoment'
import { moneyAmount } from '../../MoneyAmount'
import { STAGING_MIGRATIONS } from '../../migrations/staging'
import { runMigrations } from '../../migrations'
import { asShortId } from '../../shortId'
import { asUuid } from '../../uuid'
import { ImportStagingRepository } from '../ImportStagingRepository'

const FILE = asUuid('0194a000-0000-7000-8000-000000000001')
const PDF = asUuid('0194a000-0000-7000-8000-000000000002')
const AGAIN = asUuid('0194a000-0000-7000-8000-000000000003')
const ACCOUNT = asShortId('revolut00001')
const FOOD = asShortId('food00000001')
const IMPORTED = new Date('2026-11-29T10:00:00.000Z')

const bytes = (...values: number[]) => new Uint8Array(values)
const usd = (cents: number) => moneyAmount(cents, 2, 'USD')

/** A file's three lines: a card payment, a pending one started a day earlier, a refund. */
const csvLines = () => [
  line({ position: 0 }),
  line({
    position: 1,
    started: '2026-01-01 09:00:00',
    completed: null,
    state: 'pending',
    balance: null,
  }),
  line({ position: 2, started: '2026-01-04 10:00:00', completed: '2026-01-04 10:00:01' }),
]

/** A PDF line with every extra filled. */
const pdfLine = () =>
  line({
    source: 'revolut-pdf',
    position: 0,
    started: null,
    completed: null,
    date: '2026-01-10',
    fee: eur(50),
    pdf: {
      purchase: usd(-1500),
      rate: '1.1765',
      to: null,
      city: 'Berlin',
      card: '****1234',
      reference: null,
      iban: null,
      fee: eur(50),
      area: { page: 1, top: 100, bottom: 120 },
    },
  })

const keptEdit = (): KeptEdit => ({
  input: {
    account_id__from: ACCOUNT,
    account_id__to: null,
    amount__from: eur(-1234),
    amount__to: eur(-1234),
    transaction_at: localMoment('2026-01-02T18:41:07.000+01:00', 'Europe/Berlin'),
    date_override: null,
    tags: [],
    categories: [{ category_id: FOOD, amount__from: eur(-1234), amount__to: eur(-1234) }],
    location_lat: null,
    location_lon: null,
    location_id: null,
  },
  newTags: [],
})

describe('ImportStagingRepository', () => {
  let db: Database
  let repo: ImportStagingRepository

  beforeEach(async () => {
    db = new Database()
    await db.init()
    await runMigrations(db, STAGING_MIGRATIONS)
    repo = new ImportStagingRepository(db)
  })
  afterEach(async () => {
    await db.close()
  })

  /** What a commit does in staging: takes the lines out and marks their files imported. */
  const commit = (refs: string[], fileIds = [FILE], at: Date | null = IMPORTED) =>
    repo.transaction(async (tx) => {
      await repo.removeLinesIn(tx, refs)
      await repo.setImportedIn(tx, fileIds, at)
    })

  it('adds a file with its lines and reads them back', async () => {
    const file = stagedFile({
      answers: { 'revolut-csv|Current|EUR|': { account_id: ACCOUNT } },
      hints: { ...stagedFile().hints, iban: 'XX00 0000', first_balance: eur(45678) },
    })
    const lines = [...csvLines(), pdfLine()].map((l, position) => ({ ...l, position }))
    await repo.addFile(file, lines, bytes(1, 2, 3))

    expect(await repo.files()).toEqual([file])
    const staged = await repo.lines()
    expect(staged).toEqual(
      lines.map((l) => ({ ref: `${FILE}:${l.position}`, file_id: FILE, line: l, choice: null })),
    )
    // The amounts come back as MoneyAmounts, made again at the boundary.
    expect(Object.isFrozen(staged[0]!.line.amount)).toBe(true)
    expect(Object.isFrozen(staged[3]!.line.pdf!.purchase)).toBe(true)
    expect(Object.isFrozen((await repo.files())[0]!.hints.first_balance)).toBe(true)
  })

  it("keeps every file's bytes and its period", async () => {
    await repo.addFile(stagedFile(), csvLines(), bytes(1, 2, 3))
    await repo.addFile(
      stagedFile({ id: PDF, name: 'statement.pdf', format: 'revolut-pdf', content_hash: 'pdf' }),
      [pdfLine()],
      bytes(37, 80, 68, 70),
    )

    // A CSV's bytes come back byte for byte under its name, as a PDF's do.
    expect(await repo.download(FILE)).toEqual({ name: 'statement.csv', bytes: bytes(1, 2, 3) })
    expect(await repo.download(PDF)).toEqual({
      name: 'statement.pdf',
      bytes: bytes(37, 80, 68, 70),
    })
    expect(await repo.content(PDF)).toEqual(bytes(37, 80, 68, 70))
    expect(await repo.content(AGAIN)).toBeNull()
    expect(await repo.download(AGAIN)).toBeNull()
    // The period: from the pending line's start to the last line's completion; a PDF line's date.
    expect((await repo.keptFiles()).map((f) => [f.id, f.period])).toEqual([
      [PDF, { from: '2026-01-10', to: '2026-01-10' }],
      [FILE, { from: '2026-01-01', to: '2026-01-04' }],
    ])
  })

  it('lists the kept files with their size, period and imported marker', async () => {
    await repo.addFile(stagedFile(), csvLines(), bytes(1, 2, 3))
    await repo.addFile(
      stagedFile({
        id: PDF,
        name: 'statement.pdf',
        format: 'revolut-pdf',
        content_hash: 'pdf',
        added_at: new Date('2026-01-06T09:00:00.000Z'),
      }),
      [pdfLine()],
      bytes(37, 80, 68, 70, 45),
    )
    await repo.addFile(
      stagedFile({
        id: AGAIN,
        name: 'notes.txt',
        format: 'unknown',
        content_hash: 'txt',
        added_at: new Date('2026-01-07T09:00:00.000Z'),
        note: 'Not a statement this app reads.',
      }),
      [],
      bytes(),
    )
    await commit([`${FILE}:0`, `${FILE}:2`])

    expect(await repo.keptFiles()).toEqual([
      {
        id: AGAIN,
        name: 'notes.txt',
        format: 'unknown',
        period: null,
        size: 0,
        added_at: new Date('2026-01-07T09:00:00.000Z'),
        imported_at: null,
        staged_lines: 0,
      },
      {
        id: PDF,
        name: 'statement.pdf',
        format: 'revolut-pdf',
        period: { from: '2026-01-10', to: '2026-01-10' },
        size: 5,
        added_at: new Date('2026-01-06T09:00:00.000Z'),
        imported_at: null,
        staged_lines: 1,
      },
      {
        id: FILE,
        name: 'statement.csv',
        format: 'revolut-csv',
        period: { from: '2026-01-01', to: '2026-01-04' },
        size: 3,
        added_at: new Date('2026-01-05T09:00:00.000Z'),
        imported_at: IMPORTED,
        staged_lines: 1,
      },
    ])
  })

  it('a file dropped twice is found by its hash', async () => {
    expect(await repo.hasContent('sha256:statement')).toBe(false)
    await repo.addFile(stagedFile(), csvLines(), bytes(1))
    expect(await repo.hasContent('sha256:statement')).toBe(true)
    expect(await repo.hasContent('sha256:other')).toBe(false)
  })

  it('updateFile changes what the review answered for a file', async () => {
    await repo.addFile(stagedFile(), csvLines(), bytes(1))
    await repo.addFile(stagedFile({ id: PDF, content_hash: 'pdf' }), [pdfLine()], bytes(2))
    await repo.updateFile(FILE, {
      zone: 'Europe/Lisbon',
      zone_source: 'typed',
      answers: { 'revolut-csv|Current|EUR|': { ignore: true } },
      linked_to: PDF,
      note: 'Read in Lisbon',
    })
    await repo.updateFile(PDF, { note: 'Kept' })

    const [file, pdf] = await repo.files()
    expect(file).toEqual(
      stagedFile({
        zone: 'Europe/Lisbon',
        zone_source: 'typed',
        answers: { 'revolut-csv|Current|EUR|': { ignore: true } },
        linked_to: PDF,
        note: 'Read in Lisbon',
      }),
    )
    expect(pdf).toEqual(stagedFile({ id: PDF, content_hash: 'pdf', note: 'Kept' }))
  })

  it('setChoices writes several choices in one go', async () => {
    await repo.addFile(stagedFile(), csvLines(), bytes(1))
    const ignore: LineChoice = { ticked: true, decision: { kind: 'ignore' } }
    const kept: LineChoice = { ticked: false, edit: keptEdit(), create_merchant: true }

    const run = vi.spyOn(db, 'run')
    await repo.setChoices([
      { ref: `${FILE}:0`, choice: ignore },
      { ref: `${FILE}:2`, choice: kept },
    ])
    expect(run).toHaveBeenCalledTimes(1)
    run.mockRestore()

    const choices = async () => (await repo.lines()).map((l) => l.choice)
    expect(await choices()).toEqual([ignore, null, kept])
    const edit = (await repo.lines())[2]!.choice!.edit!
    expect(Object.isFrozen(edit.input.amount__from)).toBe(true)
    expect(Object.isFrozen(edit.input.categories[0]!.amount__to)).toBe(true)
    expect(Object.isFrozen(edit.input.transaction_at)).toBe(true)

    await repo.setChoices([{ ref: `${FILE}:0`, choice: null }])
    expect(await choices()).toEqual([null, null, kept])
  })

  it('keeps the review values, and forgets one set to null', async () => {
    const answers = { cash: { EUR: ACCOUNT }, fee: FOOD, tax: null }
    await repo.setValue('answers', answers)
    await repo.transaction((tx) => repo.valueIn(tx, 'rules', [{ id: 'r' }]))

    expect(await repo.value('answers')).toEqual(answers)
    expect(await repo.value('rules')).toEqual([{ id: 'r' }])
    expect(await repo.value('new_tags')).toBeNull()

    await repo.setValue('answers', { ...answers, fee: null })
    expect(await repo.value('answers')).toEqual({ ...answers, fee: null })
    await repo.transaction((tx) => repo.valueIn(tx, 'rules', null))
    expect(await repo.value('rules')).toBeNull()
  })

  it('removeLinesIn keeps the file when its last line goes', async () => {
    await repo.addFile(stagedFile(), csvLines(), bytes(1, 2, 3))
    await repo.transaction((tx) => repo.removeLinesIn(tx, [`${FILE}:0`, `${FILE}:2`]))
    expect((await repo.lines()).map((l) => l.ref)).toEqual([`${FILE}:1`])

    await repo.transaction((tx) => repo.removeLinesIn(tx, [`${FILE}:1`]))
    expect(await repo.lines()).toEqual([])
    expect((await repo.keptFiles()).map((f) => f.id)).toEqual([FILE])
    expect(await repo.download(FILE)).toEqual({ name: 'statement.csv', bytes: bytes(1, 2, 3) })
  })

  it('a file leaves the review once its lines are committed, and stays on the device', async () => {
    await repo.addFile(stagedFile(), csvLines(), bytes(1, 2, 3))
    await repo.addFile(
      stagedFile({ id: PDF, content_hash: 'pdf', added_at: new Date('2026-01-06T00:00:00Z') }),
      [pdfLine()],
      bytes(4),
    )

    // Some lines committed: the file is still in the review, with its rest.
    await commit([`${FILE}:0`])
    expect((await repo.files()).map((f) => f.id)).toEqual([FILE, PDF])
    expect((await repo.keptFiles()).find((f) => f.id === FILE)!.imported_at).toEqual(IMPORTED)

    // The last ones: it leaves the review and keeps its period, bytes and marker.
    const later = new Date('2026-11-30T10:00:00.000Z')
    await commit([`${FILE}:1`, `${FILE}:2`], [FILE], later)
    expect((await repo.files()).map((f) => f.id)).toEqual([PDF])
    expect((await repo.keptFiles()).find((f) => f.id === FILE)).toMatchObject({
      period: { from: '2026-01-01', to: '2026-01-04' },
      size: 3,
      imported_at: later,
    })
  })

  it('a kept file not in review takes its lines again under the same row', async () => {
    await repo.addFile(stagedFile(), csvLines(), bytes(1, 2, 3))
    await commit([`${FILE}:0`, `${FILE}:1`, `${FILE}:2`])
    expect(await repo.files()).toEqual([])
    expect(await repo.hasContent('sha256:statement')).toBe(false)

    // Dropped again under another name, read in another zone.
    const again = stagedFile({
      id: AGAIN,
      name: 'statement (1).csv',
      added_at: new Date('2026-02-01T00:00:00.000Z'),
      zone: 'Europe/Lisbon',
      zone_source: 'overlap',
    })
    expect(await repo.addFile(again, csvLines(), bytes(1, 2, 3))).toBe(FILE)

    expect(await repo.hasContent('sha256:statement')).toBe(true)
    expect((await repo.lines()).map((l) => l.ref)).toEqual([`${FILE}:0`, `${FILE}:1`, `${FILE}:2`])
    // The row keeps its id, name, drop time, bytes and marker; the review's answers are the new ones.
    expect(await repo.files()).toEqual([
      stagedFile({ zone: 'Europe/Lisbon', zone_source: 'overlap' }),
    ])
    expect(await repo.keptFiles()).toMatchObject([
      { id: FILE, name: 'statement.csv', imported_at: IMPORTED, staged_lines: 3 },
    ])
  })

  it('a file still in the review is not staged twice', async () => {
    await repo.addFile(stagedFile(), csvLines(), bytes(1))
    await expect(repo.addFile(stagedFile({ id: AGAIN }), csvLines(), bytes(1))).rejects.toThrow(
      /UNIQUE constraint failed/,
    )
    expect((await repo.lines()).every((l) => l.file_id === FILE)).toBe(true)
  })

  it("removeFile takes the file's staged lines with it", async () => {
    await repo.addFile(stagedFile(), csvLines(), bytes(1, 2, 3))
    await repo.addFile(
      stagedFile({ id: PDF, content_hash: 'pdf', linked_to: FILE }),
      [pdfLine()],
      bytes(4),
    )
    await repo.setChoices([{ ref: `${FILE}:0`, choice: { ticked: true } }])

    await repo.removeFile(FILE)

    expect((await repo.lines()).map((l) => l.ref)).toEqual([`${PDF}:0`])
    expect(await repo.files()).toEqual([stagedFile({ id: PDF, content_hash: 'pdf' })])
    expect((await repo.keptFiles()).map((f) => f.id)).toEqual([PDF])
    expect(await repo.download(FILE)).toBeNull()
  })

  it("restoreIn puts lines and a file's former marker back", async () => {
    const file = stagedFile({ answers: { 'revolut-csv|Current|EUR|': { account_id: ACCOUNT } } })
    await repo.addFile(file, csvLines(), bytes(1, 2, 3))
    await commit([`${FILE}:1`]) // an earlier Import
    await repo.setChoices([{ ref: `${FILE}:2`, choice: { ticked: true, edit: keptEdit() } }])
    const removed: StagedLine[] = await repo.lines()

    // The Import to undo: its staging step gives each file's former marker.
    const later = new Date('2026-11-30T10:00:00.000Z')
    const former = await repo.transaction(async (tx) => {
      await repo.removeLinesIn(tx, [`${FILE}:0`, `${FILE}:2`])
      return repo.setImportedIn(tx, [FILE], later)
    })
    expect(former).toEqual(new Map([[FILE, IMPORTED]]))
    expect(await repo.files()).toEqual([])
    await repo.updateFile(FILE, { zone: 'Europe/Lisbon', zone_source: 'typed' })

    await repo.transaction((tx) =>
      repo.restoreIn(tx, [{ ...file, imported_at: former.get(FILE)! }], removed),
    )

    expect(await repo.lines()).toEqual(removed)
    // The file is as the Import found it; its bytes stay.
    expect(await repo.files()).toEqual([file])
    expect(await repo.download(FILE)).toEqual({ name: 'statement.csv', bytes: bytes(1, 2, 3) })
    expect((await repo.keptFiles())[0]!.imported_at).toEqual(IMPORTED)

    // A file only in review before the Import goes back to no marker.
    await repo.transaction(async (tx) => {
      await repo.removeLinesIn(
        tx,
        removed.map((l) => l.ref),
      )
      await repo.setImportedIn(tx, [FILE], later)
      await repo.restoreIn(tx, [{ ...file, imported_at: null }], removed)
    })
    expect((await repo.keptFiles())[0]!.imported_at).toBeNull()
  })

  it('restoreIn leaves out the lines of a file removed since', async () => {
    await repo.addFile(stagedFile(), csvLines(), bytes(1, 2, 3))
    await repo.addFile(stagedFile({ id: PDF, content_hash: 'pdf' }), [pdfLine()], bytes(4))
    const removed = await repo.lines()
    const files = (await repo.files()).map((f) => ({ ...f, imported_at: null }))
    await commit(
      removed.map((l) => l.ref),
      [FILE, PDF],
    )
    await repo.removeFile(FILE)

    await repo.transaction((tx) => repo.restoreIn(tx, files, removed))

    expect((await repo.lines()).map((l) => l.ref)).toEqual([`${PDF}:0`])
    expect((await repo.keptFiles()).map((f) => f.id)).toEqual([PDF])
  })

  it('clear empties the review and keeps the imported files', async () => {
    await repo.addFile(stagedFile({ linked_to: PDF }), csvLines(), bytes(1, 2, 3))
    await repo.addFile(
      stagedFile({ id: PDF, content_hash: 'pdf', linked_to: FILE }),
      [pdfLine()],
      bytes(4),
    )
    await repo.addFile(
      stagedFile({ id: AGAIN, content_hash: 'again', linked_to: PDF }),
      [],
      bytes(),
    )
    await commit([`${FILE}:0`])
    await repo.setValue('answers', { cash: {}, fee: null, tax: null })
    await repo.setValue('last_commit', { stamp: 'x' })

    await repo.clear()

    expect(await repo.lines()).toEqual([])
    expect(await repo.files()).toEqual([])
    expect(await repo.value('answers')).toBeNull()
    expect(await repo.value('last_commit')).toBeNull()
    expect((await repo.keptFiles()).map((f) => [f.id, f.imported_at])).toEqual([[FILE, IMPORTED]])
    expect(await repo.download(FILE)).toEqual({ name: 'statement.csv', bytes: bytes(1, 2, 3) })
    // Its link to a file the clear removed goes with that file.
    expect(await db.exec('SELECT linked_to FROM import_staged_files')).toEqual([
      { linked_to: null },
    ])
  })
})
