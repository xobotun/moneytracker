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
import {
  ImportStagingRepository,
  summaryOf,
  type FileMarker,
  type LastCommit,
} from '../ImportStagingRepository'

const FILE = asUuid('0194a000-0000-7000-8000-000000000001')
const PDF = asUuid('0194a000-0000-7000-8000-000000000002')
const AGAIN = asUuid('0194a000-0000-7000-8000-000000000003')
const ACCOUNT = asShortId('revolut00001')
const FOOD = asShortId('food00000001')
const IMPORTED = new Date('2026-11-29T10:00:00.000Z')

const bytes = (...values: number[]) => new Uint8Array(values)
/** The periods the parsers give: the CSV's lines' first and last day, the PDF statement's own. */
const CSV_PERIOD = { from: '2026-01-01', to: '2026-01-04' }
const PDF_PERIOD = { from: '2026-01-01', to: '2026-01-31' }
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
    await repo.addFile(file, lines, bytes(1, 2, 3), CSV_PERIOD)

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
    await repo.addFile(stagedFile(), csvLines(), bytes(1, 2, 3), CSV_PERIOD)
    await repo.addFile(
      stagedFile({ id: PDF, name: 'statement.pdf', format: 'revolut-pdf', content_hash: 'pdf' }),
      [pdfLine()],
      bytes(37, 80, 68, 70),
      PDF_PERIOD,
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
    // The period is the one the parser gave: the PDF statement's own month, wider than its line.
    expect((await repo.keptFiles()).map((f) => [f.id, f.period])).toEqual([
      [PDF, PDF_PERIOD],
      [FILE, CSV_PERIOD],
    ])
  })

  it('a file without its bytes is refused', async () => {
    await expect(
      repo.addFile(stagedFile(), csvLines(), undefined as unknown as Uint8Array, CSV_PERIOD),
    ).rejects.toThrow(/keeps its bytes/)
    expect(await repo.keptFiles()).toEqual([])
    expect(await repo.lines()).toEqual([])
  })

  it('lists the kept files with their size, period and imported marker', async () => {
    await repo.addFile(stagedFile(), csvLines(), bytes(1, 2, 3), CSV_PERIOD)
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
      PDF_PERIOD,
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
      null,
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
        note: 'Not a statement this app reads.',
      },
      {
        id: PDF,
        name: 'statement.pdf',
        format: 'revolut-pdf',
        period: PDF_PERIOD,
        size: 5,
        added_at: new Date('2026-01-06T09:00:00.000Z'),
        imported_at: null,
        staged_lines: 1,
        note: null,
      },
      {
        id: FILE,
        name: 'statement.csv',
        format: 'revolut-csv',
        period: CSV_PERIOD,
        size: 3,
        added_at: new Date('2026-01-05T09:00:00.000Z'),
        imported_at: IMPORTED,
        staged_lines: 1,
        note: null,
      },
    ])
  })

  it('a file dropped twice is found by its hash', async () => {
    expect(await repo.hasContent('sha256:statement')).toBe(false)
    await repo.addFile(stagedFile(), csvLines(), bytes(1), CSV_PERIOD)
    expect(await repo.hasContent('sha256:statement')).toBe(true)
    expect(await repo.hasContent('sha256:other')).toBe(false)
  })

  it('updateFile changes what the review answered for a file', async () => {
    await repo.addFile(stagedFile(), csvLines(), bytes(1), CSV_PERIOD)
    await repo.addFile(
      stagedFile({ id: PDF, content_hash: 'pdf' }),
      [pdfLine()],
      bytes(2),
      PDF_PERIOD,
    )
    await repo.updateFile(FILE, {
      zone: 'Europe/Lisbon',
      zone_source: 'typed',
      answers: { 'revolut-csv|Current|EUR|': { ignore: true } },
      kept_answers: {
        'revolut-csv|Deposit|EUR|': { answer: { line_by_line: true }, source: null },
      },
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
        kept_answers: {
          'revolut-csv|Deposit|EUR|': { answer: { line_by_line: true }, source: null },
        },
        linked_to: PDF,
        note: 'Read in Lisbon',
      }),
    )
    expect(pdf).toEqual(stagedFile({ id: PDF, content_hash: 'pdf', note: 'Kept' }))
  })

  it('setChoices writes several choices in one go', async () => {
    await repo.addFile(stagedFile(), csvLines(), bytes(1), CSV_PERIOD)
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

  it('updateChoices changes each choice as staged now, in one transaction', async () => {
    await repo.addFile(stagedFile(), csvLines(), bytes(1), CSV_PERIOD)
    const kept: LineChoice = { ticked: false, edit: keptEdit(), create_merchant: true }
    // Written meanwhile by another tab: the copies the updates were made from never saw them.
    await repo.setChoices([
      { ref: `${FILE}:0`, choice: { decision: { kind: 'ignore' } } },
      { ref: `${FILE}:2`, choice: kept },
    ])

    const seen: (LineChoice | null)[] = []
    await repo.updateChoices([
      { ref: `${FILE}:0`, update: (c) => ({ ...c, ticked: true }) },
      { ref: `${FILE}:1`, update: (c) => (seen.push(c), { ...c, ticked: true }) },
      // A ref given twice gets both, in order.
      { ref: `${FILE}:1`, update: (c) => ({ ...c, combine: `${FILE}:1` }) },
      { ref: `${FILE}:2`, update: () => null },
      // Not staged: passed over.
      { ref: `${FILE}:9`, update: () => ({ ticked: true }) },
    ])
    expect(seen).toEqual([null])
    const choices = async () => (await repo.lines()).map((l) => l.choice)
    expect(await choices()).toEqual([
      { decision: { kind: 'ignore' }, ticked: true },
      { ticked: true, combine: `${FILE}:1` },
      null,
    ])

    // The kept edit comes to an update revived, as `lines()` gives it.
    await repo.setChoices([{ ref: `${FILE}:2`, choice: kept }])
    let given = null as LineChoice | null
    await repo.updateChoices([{ ref: `${FILE}:2`, update: (c) => (given = c) }])
    expect(given).toEqual(kept)
    expect(Object.isFrozen(given!.edit!.input.amount__from)).toBe(true)
    expect((await choices())[2]).toEqual(kept)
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
    await repo.addFile(stagedFile(), csvLines(), bytes(1, 2, 3), CSV_PERIOD)
    await repo.transaction((tx) => repo.removeLinesIn(tx, [`${FILE}:0`, `${FILE}:2`]))
    expect((await repo.lines()).map((l) => l.ref)).toEqual([`${FILE}:1`])

    await repo.transaction((tx) => repo.removeLinesIn(tx, [`${FILE}:1`]))
    expect(await repo.lines()).toEqual([])
    expect((await repo.keptFiles()).map((f) => f.id)).toEqual([FILE])
    expect(await repo.download(FILE)).toEqual({ name: 'statement.csv', bytes: bytes(1, 2, 3) })
  })

  it('a file leaves the review once its lines are committed, and stays on the device', async () => {
    await repo.addFile(stagedFile(), csvLines(), bytes(1, 2, 3), CSV_PERIOD)
    await repo.addFile(
      stagedFile({ id: PDF, content_hash: 'pdf', added_at: new Date('2026-01-06T00:00:00Z') }),
      [pdfLine()],
      bytes(4),
      PDF_PERIOD,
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
    await repo.addFile(stagedFile(), csvLines(), bytes(1, 2, 3), CSV_PERIOD)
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
    expect(await repo.addFile(again, csvLines(), bytes(1, 2, 3), CSV_PERIOD)).toBe(FILE)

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
    await repo.addFile(stagedFile(), csvLines(), bytes(1), CSV_PERIOD)
    await expect(
      repo.addFile(stagedFile({ id: AGAIN }), csvLines(), bytes(1), CSV_PERIOD),
    ).rejects.toThrow(/UNIQUE constraint failed/)
    expect((await repo.lines()).every((l) => l.file_id === FILE)).toBe(true)
  })

  it('a file keeps the import lines its lines left as, read in again or not', async () => {
    const left = [
      asUuid('0194b000-0000-7000-8000-000000000001'),
      asUuid('0194b000-0000-7000-8000-000000000002'),
    ]
    await repo.addFile(stagedFile({ id: FILE }), [line({ position: 0 })], bytes(1, 2, 3), null)
    await repo.transaction((tx) => repo.rememberLeftIn(tx, new Map([[FILE, [left[0]!]]])))
    await repo.transaction((tx) => repo.rememberLeftIn(tx, new Map([[FILE, [left[0]!, left[1]!]]])))
    expect((await repo.files())[0]!.left_lines).toEqual(left)
    // Imported, it leaves the review; dropped again, it comes back with what it remembers.
    await repo.transaction(async (tx) => {
      await repo.removeLinesIn(tx, [`${FILE}:0`])
      await repo.setImportedIn(tx, [FILE], IMPORTED)
    })
    expect(await repo.files()).toEqual([])
    await repo.addFile(stagedFile({ id: AGAIN }), [line({ position: 0 })], bytes(1, 2, 3), null)
    expect((await repo.files()).map((f) => [f.id, f.left_lines])).toEqual([[FILE, left]])
  })

  it('a commit step learns what it changed, and Undo takes the left lines out again', async () => {
    const left = [
      asUuid('0194b000-0000-7000-8000-000000000001'),
      asUuid('0194b000-0000-7000-8000-000000000002'),
    ]
    await repo.addFile(stagedFile(), csvLines(), bytes(1, 2, 3), CSV_PERIOD)
    await repo.setChoices([{ ref: `${FILE}:2`, choice: { ticked: true, edit: keptEdit() } }])
    const before = await repo.lines()
    await repo.transaction((tx) => repo.rememberLeftIn(tx, new Map([[FILE, [left[0]!]]])))

    const step = await repo.transaction(async (tx) => ({
      removed: await repo.removeLinesIn(tx, [`${FILE}:2`, `${FILE}:0`, 'nowhere:9']),
      added: await repo.rememberLeftIn(tx, new Map([[FILE, [left[0]!, left[1]!]]])),
    }))

    // The lines as they were, with their choices; a ref not staged is left out.
    expect(step.removed).toEqual([before[0], before[2]])
    // Only the id the file did not hold yet.
    expect(step.added).toEqual(new Map([[FILE, [left[1]!]]]))
    await repo.transaction((tx) => repo.forgetLeftIn(tx, step.added))
    expect((await repo.files())[0]!.left_lines).toEqual([left[0]])
    // A file removed since is passed over.
    await repo.removeFile(FILE)
    await repo.transaction((tx) => repo.forgetLeftIn(tx, new Map([[FILE, left]])))
  })

  it("removeFile takes the file's staged lines with it", async () => {
    await repo.addFile(stagedFile(), csvLines(), bytes(1, 2, 3), CSV_PERIOD)
    await repo.addFile(
      stagedFile({ id: PDF, content_hash: 'pdf', linked_to: FILE }),
      [pdfLine()],
      bytes(4),
      PDF_PERIOD,
    )
    await repo.setChoices([{ ref: `${FILE}:0`, choice: { ticked: true } }])

    await repo.removeFile(FILE)

    expect((await repo.lines()).map((l) => l.ref)).toEqual([`${PDF}:0`])
    expect(await repo.files()).toEqual([stagedFile({ id: PDF, content_hash: 'pdf' })])
    expect((await repo.keptFiles()).map((f) => f.id)).toEqual([PDF])
    expect(await repo.download(FILE)).toBeNull()
  })

  it('removeFile changes, in its transaction, the choice of each line of another file whose kept edit names one of its lines', async () => {
    await repo.addFile(stagedFile(), csvLines(), bytes(1, 2, 3), CSV_PERIOD)
    await repo.addFile(
      stagedFile({ id: PDF, content_hash: 'pdf' }),
      [pdfLine()],
      bytes(4),
      PDF_PERIOD,
    )
    await repo.addFile(
      stagedFile({ id: AGAIN, content_hash: 'again' }),
      csvLines(),
      bytes(5),
      CSV_PERIOD,
    )
    // The PDF's line keeps an edit made with a line of FILE; AGAIN's first line one made for itself
    // alone, its second one made with a line of the PDF; AGAIN's third has no choice.
    const madeWithFile: LineChoice = {
      edit: keptEdit(),
      edit_refs: [`${PDF}:0`, `${FILE}:1`],
      ticked: true,
    }
    const ownOnly: LineChoice = { edit: keptEdit(), edit_refs: [`${AGAIN}:0`], ticked: true }
    const madeWithPdf: LineChoice = { edit: keptEdit(), edit_refs: [`${AGAIN}:1`, `${PDF}:0`] }
    await repo.setChoices([
      { ref: `${PDF}:0`, choice: madeWithFile },
      { ref: `${AGAIN}:0`, choice: ownOnly },
      { ref: `${AGAIN}:1`, choice: madeWithPdf },
    ])
    const seen: (LineChoice | null)[] = []

    await repo.removeFile(FILE, (choice) => {
      seen.push(choice)
      return { ticked: false }
    })

    expect(seen).toEqual([madeWithFile])
    const choices = new Map((await repo.lines()).map((l) => [l.ref, l.choice]))
    expect(Object.fromEntries(choices)).toEqual({
      [`${PDF}:0`]: { ticked: false },
      [`${AGAIN}:0`]: ownOnly,
      [`${AGAIN}:1`]: madeWithPdf,
      [`${AGAIN}:2`]: null,
    })
  })

  it('setImportedIn keeps the part answers given, and restoreIn gives back those the file had', async () => {
    const CURRENT_PART = 'revolut-csv|Current|EUR|'
    const DEPOSIT_PART = 'revolut-csv|Deposit|EUR|'
    const byRule = { answer: { account_id: ACCOUNT }, source: 'rule' as const }
    const byReading = { answer: { line_by_line: true as const }, source: null }
    await repo.addFile(stagedFile(), csvLines(), bytes(1), CSV_PERIOD)
    await repo.updateFile(FILE, { kept_answers: { [CURRENT_PART]: byRule } })
    const at = new Date('2026-11-30T10:00:00.000Z')
    const former = await repo.transaction((tx) =>
      repo.setImportedIn(tx, [FILE], at, { [FILE]: { [DEPOSIT_PART]: byReading } }),
    )
    // The marker holds the kept answers as they were; the file keeps both.
    expect(former).toEqual([
      { id: FILE, imported_at: null, kept_answers: { [CURRENT_PART]: byRule } },
    ])
    const keptNow = async () =>
      (
        await db.exec<{ kept_answers: string }>(
          'SELECT kept_answers FROM import_staged_files WHERE id = ?',
          [FILE],
        )
      ).map((r) => JSON.parse(r.kept_answers) as unknown)[0]
    expect(await keptNow()).toEqual({ [CURRENT_PART]: byRule, [DEPOSIT_PART]: byReading })
    // A marker without kept answers leaves them as they are; one with them puts them back.
    await repo.transaction((tx) => repo.restoreIn(tx, [{ id: FILE, imported_at: null }], []))
    expect(await keptNow()).toEqual({ [CURRENT_PART]: byRule, [DEPOSIT_PART]: byReading })
    await repo.transaction((tx) => repo.restoreIn(tx, former, []))
    expect(await keptNow()).toEqual({ [CURRENT_PART]: byRule })
  })

  it("restoreIn puts lines and a file's former marker back", async () => {
    await repo.addFile(stagedFile(), csvLines(), bytes(1, 2, 3), CSV_PERIOD)
    await commit([`${FILE}:1`]) // an earlier Import
    await repo.setChoices([{ ref: `${FILE}:2`, choice: { ticked: true, edit: keptEdit() } }])
    const removed: StagedLine[] = await repo.lines()

    // The Import to undo: its staging step gives each file's former marker.
    const later = new Date('2026-11-30T10:00:00.000Z')
    const former = await repo.transaction(async (tx) => {
      await repo.removeLinesIn(tx, [`${FILE}:0`, `${FILE}:2`])
      return repo.setImportedIn(tx, [FILE], later)
    })
    expect(former).toEqual([{ id: FILE, imported_at: IMPORTED }])
    expect(await repo.files()).toEqual([])
    // A zone corrected after the Import, before its Undo.
    await repo.updateFile(FILE, { zone: 'Europe/Lisbon', zone_source: 'typed' })

    await repo.transaction((tx) => repo.restoreIn(tx, former, removed))

    expect(await repo.lines()).toEqual(removed)
    expect((await repo.keptFiles())[0]!.imported_at).toEqual(IMPORTED)
    // Only the marker goes back: what the user changed since stays, and so do the bytes.
    expect(await repo.files()).toEqual([
      stagedFile({ zone: 'Europe/Lisbon', zone_source: 'typed' }),
    ])
    expect(await repo.download(FILE)).toEqual({ name: 'statement.csv', bytes: bytes(1, 2, 3) })

    // A file only in review before the Import goes back to no marker.
    await repo.transaction(async (tx) => {
      await repo.removeLinesIn(
        tx,
        removed.map((l) => l.ref),
      )
      await repo.setImportedIn(tx, [FILE], later)
      await repo.restoreIn(tx, [{ id: FILE, imported_at: null }], removed)
    })
    expect((await repo.keptFiles())[0]!.imported_at).toBeNull()
  })

  it('restoreIn leaves out the lines of a file removed since', async () => {
    await repo.addFile(stagedFile(), csvLines(), bytes(1, 2, 3), CSV_PERIOD)
    await repo.addFile(
      stagedFile({ id: PDF, content_hash: 'pdf' }),
      [pdfLine()],
      bytes(4),
      PDF_PERIOD,
    )
    const removed = await repo.lines()
    const former = await repo.transaction(async (tx) => {
      await repo.removeLinesIn(
        tx,
        removed.map((l) => l.ref),
      )
      return repo.setImportedIn(tx, [FILE, PDF], IMPORTED)
    })
    await repo.removeFile(FILE)

    await repo.transaction((tx) => repo.restoreIn(tx, former, removed))

    expect((await repo.lines()).map((l) => l.ref)).toEqual([`${PDF}:0`])
    expect((await repo.keptFiles()).map((f) => [f.id, f.imported_at])).toEqual([[PDF, null]])
  })

  it('restoreIn changes the choice of a line put back whose kept edit names a line of a file removed since', async () => {
    await repo.addFile(stagedFile(), csvLines(), bytes(1, 2, 3), CSV_PERIOD)
    await repo.addFile(
      stagedFile({ id: PDF, content_hash: 'pdf' }),
      [pdfLine()],
      bytes(4),
      PDF_PERIOD,
    )
    await repo.addFile(
      stagedFile({ id: AGAIN, content_hash: 'again' }),
      csvLines(),
      bytes(5),
      CSV_PERIOD,
    )
    const withFile: LineChoice = {
      edit: keptEdit(),
      edit_refs: [`${PDF}:0`, `${FILE}:1`],
      ticked: true,
    }
    const withAgain: LineChoice = {
      edit: keptEdit(),
      edit_refs: [`${AGAIN}:0`, `${AGAIN}:1`],
      ticked: true,
    }
    await repo.setChoices([
      { ref: `${PDF}:0`, choice: withFile },
      { ref: `${AGAIN}:0`, choice: withAgain },
    ])
    const taken = (await repo.lines()).filter((l) => l.ref === `${PDF}:0` || l.ref === `${AGAIN}:0`)
    await repo.transaction((tx) =>
      repo.removeLinesIn(
        tx,
        taken.map((l) => l.ref),
      ),
    )
    await repo.removeFile(FILE)
    const seen: (LineChoice | null)[] = []

    await repo.transaction((tx) =>
      repo.restoreIn(tx, [], taken, (choice) => {
        seen.push(choice)
        return { ticked: false }
      }),
    )

    expect(seen).toEqual([withFile])
    const choices = new Map((await repo.lines()).map((l) => [l.ref, l.choice]))
    expect(choices.get(`${PDF}:0`)).toEqual({ ticked: false })
    expect(choices.get(`${AGAIN}:0`)).toEqual(withAgain)
  })

  it("keeps the last Import's record as it was, through storage, for its Undo", async () => {
    await repo.addFile(stagedFile(), csvLines(), bytes(1, 2, 3), CSV_PERIOD)
    await repo.setChoices([{ ref: `${FILE}:2`, choice: { ticked: true, edit: keptEdit() } }])
    const taken = (await repo.lines()).filter((l) => l.ref !== `${FILE}:1`)
    const input = keptEdit().input
    const commitRecord = (files: FileMarker[]): LastCommit => ({
      stamp: '2026-11-29T10:00:00.000Z',
      created: [asUuid('created-1')],
      added: [
        {
          transaction_id: asUuid('added-1'),
          values: {
            description__auto: null,
            transaction_at: input.transaction_at,
            transaction_at_source: 'typed',
          },
        },
        {
          transaction_id: asUuid('pending-tx'),
          values: {
            amount__from: eur(-1000),
            amount__to: eur(-1000),
            categories: input.categories,
            date_override: null,
          },
        },
      ],
      deleted: [
        {
          transaction_id: asUuid('deleted-tx'),
          input: {
            ...input,
            date_override: localMoment('2026-01-03T09:00:00.000+01:00', 'Europe/Berlin'),
            merchant_id: null,
            journey_id: null,
            description__user: 'mine',
            description__auto: { text: 'Corner Shop' },
            transaction_at_source: 'bank',
          },
        },
      ],
      recorded: [asUuid('line-1')],
      rewritten: [
        {
          id: asUuid('pending-line'),
          source: 'revolut-csv',
          account_id: ACCOUNT,
          line_key: 'key',
          occurrence: 1,
          line_at_utc: new Date('2026-01-02T17:41:07.000Z'),
          state: 'pending',
          replaced_by: null,
          transaction_id: asUuid('pending-tx'),
          text_match: 'corner shop',
          kind: 'card_payment',
          raw: { Description: 'Corner Shop' },
          written: { amount__from: { value: -1000, scale: 2, currency: 'EUR' } },
        },
      ],
      files,
      lines: taken,
      left: [{ file_id: FILE, ids: [asUuid('line-1')] }],
    })

    // The commit's staging step, then Undo reading it back.
    let written: LastCommit | null = null
    await repo.transaction(async (tx) => {
      await repo.removeLinesIn(
        tx,
        taken.map((l) => l.ref),
      )
      written = commitRecord(await repo.setImportedIn(tx, [FILE], IMPORTED))
      await repo.setLastCommitIn(tx, written)
    })
    const read = await repo.lastCommit()
    expect(read).toEqual(commitRecord([{ id: FILE, imported_at: null }]))
    expect(read).toEqual(written)
    expect(read!.files[0]!.imported_at).toBeNull()
    expect(Object.isFrozen(read!.added[1]!.values.amount__from)).toBe(true)
    expect(Object.isFrozen(read!.added[1]!.values.categories![0]!.amount__to)).toBe(true)
    expect(Object.isFrozen(read!.added[0]!.values.transaction_at)).toBe(true)
    expect(Object.isFrozen(read!.deleted[0]!.input.amount__from)).toBe(true)
    expect(Object.isFrozen(read!.deleted[0]!.input.transaction_at)).toBe(true)
    expect(Object.isFrozen(read!.deleted[0]!.input.date_override)).toBe(true)
    expect(Object.isFrozen(read!.deleted[0]!.input.categories[0]!.amount__from)).toBe(true)
    expect(read!.rewritten[0]!.line_at_utc).toEqual(new Date('2026-01-02T17:41:07.000Z'))
    expect(Object.isFrozen(read!.lines[1]!.choice!.edit!.input.amount__from)).toBe(true)

    await repo.transaction(async (tx) => {
      await repo.restoreIn(tx, read!.files, read!.lines)
      await repo.setLastCommitIn(tx, null)
    })
    expect((await repo.keptFiles())[0]!.imported_at).toBeNull()
    expect((await repo.lines()).map((l) => l.ref)).toEqual([`${FILE}:0`, `${FILE}:1`, `${FILE}:2`])
    expect(await repo.lastCommit()).toBeNull()

    // A marker that was set comes back as the instant it was.
    await repo.transaction(async (tx) => {
      await repo.setLastCommitIn(tx, commitRecord([{ id: FILE, imported_at: IMPORTED }]))
    })
    expect((await repo.lastCommit())!.files).toEqual([{ id: FILE, imported_at: IMPORTED }])
  })

  it('keeps the record of an Import in a part per batch, read as one, the earlier batch winning', async () => {
    const STAMP = '2026-11-29T10:00:00.000Z'
    const record = (over: Partial<LastCommit>): LastCommit => ({
      stamp: STAMP,
      created: [],
      added: [],
      deleted: [],
      recorded: [],
      rewritten: [],
      files: [],
      lines: [],
      left: [],
      ...over,
    })
    const [a, b] = [asUuid('tx-a'), asUuid('tx-b')]
    const [l1, l2] = [asUuid('line-1'), asUuid('line-2')]
    await repo.addFile(stagedFile(), csvLines(), bytes(1, 2, 3), CSV_PERIOD)
    const staged = await repo.lines()
    // An Import before: its record goes once the next Import's first batch adds its part.
    await repo.transaction((tx) =>
      repo.setLastCommitIn(tx, record({ stamp: '2026-11-28T10:00:00.000Z', created: [b] })),
    )

    const first = record({
      created: [a],
      added: [{ transaction_id: b, values: { description__auto: null } }],
      recorded: [l1],
      files: [{ id: FILE, imported_at: null }],
      lines: [staged[0]!],
      left: [{ file_id: FILE, ids: [l1] }],
    })
    // The second batch marks the file again, writes over the line the first recorded, changes the
    // row again: the first batch's view of each stays.
    const second = record({
      added: [
        { transaction_id: b, values: { description__auto: { text: 'x' }, merchant_id: null } },
      ],
      rewritten: [
        {
          id: l1,
          source: 'revolut-csv',
          account_id: ACCOUNT,
          line_key: 'key',
          occurrence: 1,
          line_at_utc: IMPORTED,
          state: 'imported',
          replaced_by: null,
          transaction_id: a,
          text_match: 'x',
          kind: 'card_payment',
          raw: {},
          written: null,
        },
      ],
      recorded: [l2],
      files: [{ id: FILE, imported_at: new Date(STAMP) }],
      lines: [staged[1]!],
      left: [{ file_id: FILE, ids: [l2] }],
    })
    await repo.transaction((tx) => repo.addToLastCommitIn(tx, first))
    await repo.transaction((tx) => repo.addToLastCommitIn(tx, second))

    // Each part with its summary beside it.
    expect(
      (await db.exec<{ key: string }>('SELECT key FROM import_staged_values ORDER BY key')).map(
        (r) => r.key,
      ),
    ).toEqual(['last_commit', 'last_commit#2', 'last_commit~1', 'last_commit~2'])
    expect(await repo.lastCommit()).toEqual(
      record({
        created: [a],
        added: [{ transaction_id: b, values: { description__auto: null, merchant_id: null } }],
        recorded: [l1, l2],
        files: [{ id: FILE, imported_at: null }],
        lines: [staged[0]!, staged[1]!],
        left: [{ file_id: FILE, ids: [l1, l2] }],
      }),
    )
    // Its summary, read in SQL, names what the whole record names; an incomplete part marks it all.
    expect(await repo.lastCommitSummary()).toEqual(summaryOf((await repo.lastCommit())!))
    expect((await repo.lastCommitSummary())!.incomplete).toBe(false)
    await repo.transaction((tx) => repo.addToLastCommitIn(tx, record({ incomplete: true })))
    expect((await repo.lastCommit())!.incomplete).toBe(true)
    expect(await repo.lastCommitSummary()).toEqual({
      stamp: STAMP,
      incomplete: true,
      created: [a],
      added: [b],
      deleted: [],
      recorded: [l1, l2],
      rewritten: [],
    })
    // Discard keeps every part; forgetting the record takes them all.
    await repo.clear()
    expect((await repo.lastCommit())!.recorded).toEqual([l1, l2])
    expect((await repo.lastCommitSummary())!.recorded).toEqual([l1, l2])
    await repo.transaction((tx) => repo.setLastCommitIn(tx, null))
    expect(await db.exec('SELECT key FROM import_staged_values')).toEqual([])
    expect(await repo.lastCommit()).toBeNull()
  })

  it('clear empties the review and keeps the imported files', async () => {
    await repo.addFile(stagedFile({ linked_to: PDF }), csvLines(), bytes(1, 2, 3), CSV_PERIOD)
    await repo.addFile(
      stagedFile({ id: PDF, content_hash: 'pdf', linked_to: FILE }),
      [pdfLine()],
      bytes(4),
      PDF_PERIOD,
    )
    await repo.addFile(
      stagedFile({ id: AGAIN, content_hash: 'again', linked_to: PDF }),
      [],
      bytes(),
      null,
    )
    await commit([`${FILE}:0`])
    await repo.setValue('answers', { cash: {}, fee: null, tax: null })
    await repo.setValue('rules', [])

    await repo.clear()

    expect(await repo.lines()).toEqual([])
    expect(await repo.files()).toEqual([])
    expect(await repo.value('answers')).toBeNull()
    expect(await repo.value('rules')).toBeNull()
    expect((await repo.keptFiles()).map((f) => [f.id, f.imported_at])).toEqual([[FILE, IMPORTED]])
    expect(await repo.download(FILE)).toEqual({ name: 'statement.csv', bytes: bytes(1, 2, 3) })
    // The bytes of the files it removed go with them.
    expect(await db.exec('SELECT file_id FROM import_staged_contents')).toEqual([{ file_id: FILE }])
    // Its link to a file the clear removed goes with that file.
    expect(await db.exec('SELECT linked_to FROM import_staged_files')).toEqual([
      { linked_to: null },
    ])
  })

  it('Discard keeps the last Import, which can still be undone', async () => {
    await repo.addFile(stagedFile(), csvLines(), bytes(1, 2, 3), CSV_PERIOD)
    await repo.addFile(
      stagedFile({ id: PDF, content_hash: 'pdf' }),
      [pdfLine()],
      bytes(4),
      PDF_PERIOD,
    )
    const taken = (await repo.lines()).filter((l) => l.file_id === FILE && l.ref !== `${FILE}:1`)
    await repo.transaction(async (tx) => {
      await repo.removeLinesIn(
        tx,
        taken.map((l) => l.ref),
      )
      const files = await repo.setImportedIn(tx, [FILE], IMPORTED)
      await repo.setLastCommitIn(tx, {
        stamp: IMPORTED.toISOString(),
        created: [],
        added: [],
        deleted: [],
        recorded: [],
        rewritten: [],
        files,
        lines: taken,
        left: [],
      })
    })

    await repo.clear()

    // The rest of the review is gone, with the file no Import read; the Import's record stays.
    expect(await repo.lines()).toEqual([])
    expect((await repo.keptFiles()).map((f) => f.id)).toEqual([FILE])
    const last = await repo.lastCommit()
    expect(last).not.toBeNull()

    await repo.transaction((tx) => repo.restoreIn(tx, last!.files, last!.lines))
    expect((await repo.lines()).map((l) => l.ref)).toEqual([`${FILE}:0`, `${FILE}:2`])
    expect((await repo.files()).map((f) => f.id)).toEqual([FILE])
    expect((await repo.keptFiles())[0]!.imported_at).toBeNull()
  })
})
