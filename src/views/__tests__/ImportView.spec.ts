import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { VueWrapper } from '@vue/test-utils'
import { button, input, pageText, settle } from '@/components/tags/__tests__/dom'
import {
  cardPayment,
  CURRENT_PART,
  setupImportHarness,
  teardownImportHarness,
  type ImportHarness,
} from '@/components/import/__tests__/harness'
import ImportActionBar from '@/components/import/ImportActionBar.vue'
import ImportDeviceFiles from '@/components/import/ImportDeviceFiles.vue'
import ImportDropZone from '@/components/import/ImportDropZone.vue'
import ImportedSoFar from '@/components/import/ImportedSoFar.vue'
import ImportFileList from '@/components/import/ImportFileList.vue'
import ImportPrompts from '@/components/import/ImportPrompts.vue'
import ImportResult from '@/components/import/ImportResult.vue'
import ImportResume from '@/components/import/ImportResume.vue'
import ImportRulesList from '@/components/import/ImportRulesList.vue'
import PartQuestions from '@/components/import/PartQuestions.vue'
import ReviewHeader from '@/components/import/ReviewHeader.vue'
import ReviewList from '@/components/import/ReviewList.vue'
import { dialogLineOf } from '@/components/import/dialogLine'
import TransactionDialog from '@/components/transactions/dialog/TransactionDialog.vue'
import { held } from '@/components/budgets/__tests__/dbInitMock'
import type { UUID } from '@/db/uuid'
import { csv } from '@/import/__tests__/csvFixtures'
import { moneyLoverPartRule } from '@/import/moneylover/accounts'
import { NOT_KEPT_REGROUPED } from '@/stores/importReview'
import { useTagsStore } from '@/stores/tags'
import type { ImportDialogLine } from '@/views/useTransactionDialog'
import ImportView from '../ImportView.vue'

vi.mock('@/db/init', async () => (await import('@/components/budgets/__tests__/dbInitMock')).dbInit)

const mocks = vi.hoisted(() => ({
  inbox: { files: [] as File[], clear: null as null | (() => Promise<void>) },
  realDialogLineOf: null as null | ((ref: string) => ImportDialogLine | null),
}))
// The shared-files inbox (P14 fills it): what the service worker kept, here made up per test.
vi.mock('@/pwa/shareInbox', () => ({
  readSharedInbox: async () => ({
    files: mocks.inbox.files,
    clear: mocks.inbox.clear ?? (async () => {}),
  }),
}))
// The dialog's line (P6 fills it): the real one, which a test may answer for once.
vi.mock('@/components/import/dialogLine', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/components/import/dialogLine')>()
  mocks.realDialogLineOf = actual.dialogLineOf
  return { ...actual, dialogLineOf: vi.fn(actual.dialogLineOf) }
})

let h: ImportHarness
beforeEach(async () => {
  mocks.inbox.files = []
  mocks.inbox.clear = null
  // A test's answers for a line it did not open must not reach the next test.
  vi.mocked(dialogLineOf).mockReset().mockImplementation(mocks.realDialogLineOf!)
  h = await setupImportHarness()
})
afterEach(() => teardownImportHarness(h))

const STUBS = { TransactionDialog: true }
const csvFile = (name: string, text: string) => new File([text], name, { type: 'text/csv' })
const aLidlCsv = (name = 'account-statement.csv') =>
  csvFile(name, csv(cardPayment('Lidl', '2026-11-03 18:41:07', '-12.34')))
/** A statement of a part no answer covers yet (Current in dollars): it asks for its account. */
const aDollarCsv = () =>
  csv(cardPayment('Lidl', '2026-11-20 10:00:00', '-3.00', { Currency: 'USD' }))

/** The page's shells and what each shows, by name. */
function shown(w: VueWrapper) {
  return {
    resume: w.findComponent(ImportResume).exists(),
    dropZone: w.findComponent(ImportDropZone).exists(),
    soFar: w.findComponent(ImportedSoFar).exists(),
    rules: w.findComponent(ImportRulesList).exists(),
    fileList: w.findComponent(ImportFileList).exists(),
    questions: w.findComponent(PartQuestions).exists(),
    header: w.findComponent(ReviewHeader).exists(),
    prompts: w.findComponent(ImportPrompts).exists(),
    list: w.findComponent(ReviewList).exists(),
    bar: w.findComponent(ImportActionBar).exists(),
    result: w.findComponent(ImportResult).exists(),
    deviceFiles: w.findComponent(ImportDeviceFiles).exists(),
  }
}

const START = {
  dropZone: true,
  soFar: true,
  rules: true,
  fileList: false,
  questions: false,
  header: false,
  prompts: false,
  list: false,
  bar: false,
  result: false,
  deviceFiles: true,
}
const REVIEW = {
  resume: false,
  dropZone: false,
  soFar: false,
  rules: false,
  fileList: false,
  questions: false,
  header: true,
  prompts: true,
  list: true,
  bar: true,
  result: false,
  deviceFiles: true,
}

/** The bytes of the file in review `id`, as staging keeps them. */
async function keptBytes(id: UUID): Promise<ArrayBuffer> {
  const kept = await held.staging!.download(id)
  if (kept === null) throw new Error('no such file')
  return kept.bytes.slice().buffer
}

/** The page mounted on a review in progress, past the start screen. */
async function inReview(): Promise<VueWrapper> {
  const w = await h.mount(ImportView, { stubs: STUBS })
  w.findComponent(ImportResume).vm.$emit('continue')
  await settle()
  return w
}

/** A made-up dialog line for `ref`, with the transaction `from`'s line proposes (by default its own). */
function dialogLine(ref: string, from = ref): ImportDialogLine {
  const p = h.lineOf(from).proposal
  if (p?.action !== 'create') throw new Error('no create proposal')
  return {
    ref,
    input: p.input,
    newTags: [],
    stagedTags: [],
    hints: {},
    raw: 'nahkauf',
    textLabel: 'nahkauf',
    accountLabel: 'Revolut EUR',
    newMerchant: null,
  }
}

describe('ImportView', () => {
  it('shows the drop zone with nothing staged', async () => {
    const w = await h.mount(ImportView, { stubs: STUBS })
    expect(w.find('h1').text()).toBe('Import')
    expect(shown(w)).toEqual({ ...START, resume: false })
    expect(w.findComponent(ImportDropZone).props('compact')).toBeFalsy()
  })

  it('asks for the accounts after a drop', async () => {
    const w = await h.mount(ImportView, { stubs: STUBS })
    w.findComponent(ImportDropZone).vm.$emit('dropped', [aLidlCsv()])
    await vi.waitFor(() => expect(h.store.phase).toBe('accounts'))
    await settle()
    expect(shown(w)).toMatchObject({
      dropZone: true,
      fileList: true,
      questions: true,
      soFar: false,
      list: false,
    })
    expect(w.findComponent(ImportDropZone).props('compact')).toBe(true)
    const files = w.findComponent(PartQuestions).props('files') as readonly { name: string }[]
    expect(files.map((f) => f.name)).toEqual(['account-statement.csv'])
    expect(w.findComponent(ImportFileList).props('files')).toEqual(files)
  })

  it('STMT-01.14 the notice names the staged file when its name differs', async () => {
    const w = await h.mount(ImportView, { stubs: STUBS })
    w.findComponent(ImportDropZone).vm.$emit('dropped', [aLidlCsv()])
    await vi.waitFor(() => expect(h.store.files).toHaveLength(1))
    await settle()
    const first = h.store.files[0]!.name
    w.findComponent(ImportDropZone).vm.$emit('dropped', [aLidlCsv('again.csv')])
    await vi.waitFor(() =>
      expect(pageText()).toContain(
        `again.csv is already in this review (same content as ${first})`,
      ),
    )
  })

  it('STMT-01.15 the notice says "same data" for a statement exported again with other bytes', async () => {
    const w = await h.mount(ImportView, { stubs: STUBS })
    w.findComponent(ImportDropZone).vm.$emit('dropped', [aLidlCsv()])
    await vi.waitFor(() => expect(h.store.files).toHaveLength(1))
    await settle()
    const first = h.store.files[0]!.name
    const bytes = await keptBytes(h.store.files[0]!.id)
    const again = new TextDecoder().decode(bytes).replace(/\n/g, '\r\n') + '\r\n'
    w.findComponent(ImportDropZone).vm.$emit('dropped', [
      new File([again], 'export (2).csv', { type: 'text/csv' }),
    ])
    await vi.waitFor(() =>
      expect(pageText()).toContain(
        `export (2).csv is already in this review (same data as ${first})`,
      ),
    )
    expect(h.store.files).toHaveLength(1)
  })

  it('names a file dropped again under the drop zone', async () => {
    const w = await h.mount(ImportView, { stubs: STUBS })
    w.findComponent(ImportDropZone).vm.$emit('dropped', [aLidlCsv()])
    await vi.waitFor(() => expect(h.store.files).toHaveLength(1))
    await settle()
    expect(w.findComponent(ImportDropZone).props('already')).toEqual([])
    w.findComponent(ImportDropZone).vm.$emit('dropped', [aLidlCsv('again.csv')])
    await vi.waitFor(() =>
      expect(w.findComponent(ImportDropZone).props('already')).toEqual(['again.csv']),
    )
    await settle()
    expect(w.findComponent(ImportDropZone).props('already')).toEqual(['again.csv'])
    // The zone names it (page Task P2); the page does not say it twice.
    expect(pageText().split('again.csv is already in this review')).toHaveLength(2)
    expect(h.store.files).toHaveLength(1)
  })

  it("leaves the lines recorded as ignored out of the unfinished-import banner's count", async () => {
    await h.month()
    const w = await h.mount(ImportView, { stubs: STUBS })
    const one = h.store.review!.lines[0]!
    h.tick()
    await h.store.setTicked([one.ref], true)
    await h.store.ignoreSelected()
    await settle()
    expect(h.store.staged).toHaveLength(10)
    // Ignore selected took every ticked line (the New ones come ticked): those shown as Ignored
    // earlier are not counted.
    const ignoredEarlier = h.store.review!.lines.filter((l) => l.why.startsWith('Ignored earlier'))
    expect(ignoredEarlier.length).toBeGreaterThan(1)
    const own = ignoredEarlier.length
    expect(w.findComponent(ImportResume).props('waiting')).toBe(10 - own)
    w.unmount()
  })

  it('shows no unfinished-import banner when every staged line is recorded as ignored', async () => {
    const file = await h.drop(csv(cardPayment('Lidl', '2026-11-03 18:41:07', '-12.34')))
    await h.store.answerPart(file.id, CURRENT_PART, { account_id: h.ids.revolut })
    const w = await h.mount(ImportView, { stubs: STUBS })
    h.tick()
    await h.store.setTicked([`${file.id}:0`], true)
    await h.store.ignoreSelected()
    await settle()
    expect(h.store.staged).toHaveLength(1)
    expect(w.findComponent(ImportResume).exists()).toBe(false)
    w.unmount()
  })

  it('shows no unfinished-import banner for an unrecognised file alone; the files on this device name it', async () => {
    await h.store.addFiles([
      new File(['a shopping list, not a statement'], 'notes.txt', { type: 'text/plain' }),
    ])
    const w = await h.mount(ImportView, { stubs: STUBS })
    // No line waits: no "0 lines still wait for you".
    expect(w.findComponent(ImportResume).exists()).toBe(false)
    expect(pageText()).not.toContain('still wait')
    // Files on this device, open on the start screen, says what the file is and offers Remove.
    const item = document.querySelector('[data-testid=device-file]')
    expect(item?.textContent).toContain('notes.txt')
    expect(item?.textContent).toContain('Not recognised')
    expect(button('Remove notes.txt')).toBeDefined()
    w.unmount()
  })

  it('offers to continue an unfinished review', async () => {
    await h.month()
    const w = await h.mount(ImportView, { stubs: STUBS })
    expect(shown(w)).toEqual({ ...START, resume: true })
    // Every statement line still staged, from the first day of theirs to the last.
    expect(w.findComponent(ImportResume).props()).toEqual({ waiting: 10, period: '1 Nov – 11 Nov' })
    w.findComponent(ImportResume).vm.$emit('continue')
    await settle()
    expect(shown(w)).toEqual(REVIEW)
    expect(w.findComponent(ReviewList).props('review')).toBe(h.store.review)
    expect(w.findComponent(ReviewHeader).props()).toEqual({
      review: h.store.review,
      files: h.store.files,
    })
    expect(w.findComponent(ImportActionBar).props('review')).toBe(h.store.review)
    expect(w.findComponent(ImportPrompts).props('prompts')).toEqual([])
  })

  it("lists an unrecognised file in the review's file list", async () => {
    const w = await h.mount(ImportView, { stubs: STUBS })
    w.findComponent(ImportDropZone).vm.$emit('dropped', [
      new File(['a shopping list, not a statement'], 'notes.txt', { type: 'text/plain' }),
    ])
    await vi.waitFor(() => expect(h.store.phase).toBe('review'))
    await settle()
    // With no line to review, the header shows its file list open.
    expect(shown(w)).toEqual({ ...REVIEW, fileList: true })
    const files = w.findComponent(ReviewHeader).props('files') as readonly {
      name: string
      format: string
    }[]
    expect(files.map((f) => [f.name, f.format])).toEqual([['notes.txt', 'unknown']])
    expect(w.findComponent(ReviewList).props('review')).toMatchObject({ lines: [] })
  })

  it('Add files in the review opens the file picker and stages what is chosen', async () => {
    await h.month()
    const w = await inReview()
    const picker = w.find<HTMLInputElement>('input[type=file]')
    expect(picker.attributes('multiple')).toBeDefined()
    const click = vi.spyOn(picker.element, 'click').mockImplementation(() => {})
    w.findComponent(ReviewHeader).vm.$emit('addFiles')
    expect(click).toHaveBeenCalledOnce()
    Object.defineProperty(picker.element, 'files', {
      value: [csvFile('dollars.csv', aDollarCsv())],
      configurable: true,
    })
    await picker.trigger('change')
    await vi.waitFor(() => expect(h.store.files.map((f) => f.name)).toContain('dollars.csv'))
    await settle()
    expect(shown(w)).toMatchObject({ questions: true })

    // The file list's own Add files (the pocket statements it lacks) takes the same way.
    w.findComponent(ImportFileList).vm.$emit('addFiles')
    expect(click).toHaveBeenCalledTimes(2)
    Object.defineProperty(picker.element, 'files', {
      value: [new File(['not a statement'], 'pockets.txt', { type: 'text/plain' })],
      configurable: true,
    })
    await picker.trigger('change')
    await vi.waitFor(() => expect(h.store.files.map((f) => f.name)).toContain('pockets.txt'))
    await settle()
  })

  it('shows the result after Import', async () => {
    await h.month()
    const w = await inReview()
    await h.store.importSelected()
    await settle()
    expect(shown(w)).toMatchObject({ result: true, list: false, header: false, dropZone: false })
    expect(w.findComponent(ImportResult).props('result')).toBe(h.store.result)
    expect(w.findComponent(ImportDeviceFiles).props('open')).toBe(false)
  })

  it('from the result, Review the lines that wait goes back to the review, Import more to the start', async () => {
    await h.month()
    await h.store.importSelected()
    const w = await h.mount(ImportView, { stubs: STUBS })
    // A result shows: no start screen on entry.
    expect(shown(w)).toMatchObject({ result: true, resume: false })
    w.findComponent(ImportResult).vm.$emit('review')
    await settle()
    expect(h.store.result).toBeNull()
    expect(shown(w)).toEqual(REVIEW)

    await h.store.importSelected()
    await settle()
    expect(shown(w)).toMatchObject({ result: true })
    w.findComponent(ImportResult).vm.$emit('more')
    await settle()
    expect(h.store.result).toBeNull()
    expect(shown(w)).toEqual({ ...START, resume: true })
  })

  it('routes a waiting line of the result into the dialog', async () => {
    const m = await h.month()
    await h.store.importSelected()
    const w = await h.mount(ImportView, { stubs: STUBS })
    const line = dialogLine(m.refs.nahkauf)
    vi.mocked(dialogLineOf).mockImplementationOnce((ref) => (ref === line.ref ? line : null))
    const dialog = w.findComponent(TransactionDialog)
    expect(dialog.props('target')).toBeNull()
    w.findComponent(ImportResult).vm.$emit('open', m.refs.nahkauf)
    await settle()
    expect(dialogLineOf).toHaveBeenLastCalledWith(m.refs.nahkauf, 'result')
    expect(dialog.props('target')).toEqual({ mode: 'import', line })
    dialog.vm.$emit('close')
    await settle()
    expect(dialog.props('target')).toBeNull()
  })

  it('routes a review line into the dialog, and opens nothing for a line that left the review', async () => {
    const m = await h.month()
    const w = await inReview()
    const line = dialogLine(m.refs.nahkauf)
    vi.mocked(dialogLineOf).mockImplementationOnce((ref) => (ref === line.ref ? line : null))
    const dialog = w.findComponent(TransactionDialog)
    w.findComponent(ReviewList).vm.$emit('open', m.refs.nahkauf)
    await settle()
    expect(dialog.props('target')).toEqual({ mode: 'import', line })
    dialog.vm.$emit('close')
    vi.mocked(dialogLineOf).mockImplementationOnce(() => null)
    w.findComponent(ReviewList).vm.$emit('open', 'gone:0')
    await settle()
    expect(dialog.props('target')).toBeNull()
  })

  it('a kept edit and a Save now reach the store', async () => {
    const m = await h.month()
    const w = await inReview()
    const keep = vi.spyOn(h.store, 'keep')
    const saveNow = vi.spyOn(h.store, 'saveNow')
    const dialog = w.findComponent(TransactionDialog)
    const also = { always: true }

    const kept = h.editOf(h.lineOf(m.refs.nahkauf), h.ids.household)
    vi.mocked(dialogLineOf).mockImplementationOnce(() => dialogLine(m.refs.nahkauf))
    w.findComponent(ReviewList).vm.$emit('open', m.refs.nahkauf)
    await settle()
    dialog.vm.$emit('kept', m.refs.nahkauf, kept, also)
    await settle()
    // A line built by hand carries no grouping it opened on: the store takes the line as it is.
    expect(keep).toHaveBeenCalledWith(m.refs.nahkauf, kept, also, undefined, { later: true })
    expect(h.store.staged.find((l) => l.ref === m.refs.nahkauf)?.choice?.edit).toEqual(kept)
    expect(dialog.props('target')).toBeNull()

    const saved = h.editOf(h.lineOf(m.refs.lidl), h.ids.groceries)
    vi.mocked(dialogLineOf).mockImplementationOnce(() => dialogLine(m.refs.lidl))
    w.findComponent(ReviewList).vm.$emit('open', m.refs.lidl)
    await settle()
    expect(dialog.props('target')).toMatchObject({ mode: 'import', line: { ref: m.refs.lidl } })
    dialog.vm.$emit('savedNow', m.refs.lidl, saved, also)
    await settle()
    expect(saveNow).toHaveBeenCalledWith(m.refs.lidl, saved, also, undefined)
    expect(h.store.staged.some((l) => l.ref === m.refs.lidl)).toBe(false)
    expect(dialog.props('target')).toBeNull()
  })

  it('a refused Save now keeps the dialog open and hands it the reason', async () => {
    const m = await h.month()
    const w = await inReview()
    const dialog = w.findComponent(TransactionDialog)
    // The locked Uber line (two rows fit, none is the default), saved with an edit of its own.
    const line = dialogLine(m.refs.uber, m.refs.nahkauf)
    vi.mocked(dialogLineOf).mockImplementationOnce(() => line)
    w.findComponent(ReviewList).vm.$emit('open', m.refs.uber)
    await settle()
    const edit = h.editOf(h.lineOf(m.refs.nahkauf), h.ids.household)
    const also = { always: false }
    dialog.vm.$emit('savedNow', m.refs.uber, edit, also)
    await settle()
    const reason = 'Kept for import, but not saved: pick one of its choices first.'
    expect(dialog.props()).toMatchObject({ target: { mode: 'import', line }, refusal: reason })
    // Said in the dialog, not on the page behind it; the store kept the edit.
    expect(pageText()).not.toContain(reason)
    expect(h.store.staged.find((l) => l.ref === m.refs.uber)?.choice?.edit).toEqual(edit)
    // Closing takes the reason with it.
    dialog.vm.$emit('close')
    await settle()
    expect(dialog.props()).toMatchObject({ target: null, refusal: null })
  })

  it('a failed Keep for import keeps the dialog open with its edit, and the next try clears the reason', async () => {
    const m = await h.month()
    const w = await inReview()
    const dialog = w.findComponent(TransactionDialog)
    const line = dialogLine(m.refs.nahkauf)
    vi.mocked(dialogLineOf).mockImplementationOnce(() => line)
    w.findComponent(ReviewList).vm.$emit('open', m.refs.nahkauf)
    await settle()
    const keep = vi.spyOn(h.store, 'keep').mockRejectedValueOnce(new Error('the disk is full'))
    const edit = h.editOf(h.lineOf(m.refs.nahkauf), h.ids.household)
    const also = { always: false }
    dialog.vm.$emit('kept', m.refs.nahkauf, edit, also)
    await settle()
    // The same opening stays, so the dialog keeps what was typed.
    expect(dialog.props('target')).toEqual({ mode: 'import', line })
    expect((dialog.props('target') as { line: ImportDialogLine }).line).toBe(line)
    expect(dialog.props('refusal')).toBe('Could not keep the edit (the disk is full).')
    expect(h.store.staged.find((l) => l.ref === m.refs.nahkauf)?.choice?.edit).toBeUndefined()

    dialog.vm.$emit('kept', m.refs.nahkauf, edit, also)
    await settle()
    expect(keep).toHaveBeenCalledTimes(2)
    expect(dialog.props()).toMatchObject({ target: null, refusal: null })
    const kept = h.store.staged.find((l) => l.ref === m.refs.nahkauf)?.choice
    expect(kept?.edit).toEqual(edit)
    expect(kept?.edit_refs).toEqual([m.refs.nahkauf])
  })

  it('every Keep for import and Save now from one opening is made on the grouping it opened on (m1)', async () => {
    const m = await h.month()
    const w = await inReview()
    const dialog = w.findComponent(TransactionDialog)
    const madeOn = h.store.madeOn(m.refs.nahkauf)
    const line = { ...dialogLine(m.refs.nahkauf), madeOn }
    vi.mocked(dialogLineOf).mockImplementationOnce(() => line)
    w.findComponent(ReviewList).vm.$emit('open', m.refs.nahkauf)
    await settle()
    const keep = vi.spyOn(h.store, 'keep').mockRejectedValue(new Error(NOT_KEPT_REGROUPED))
    const saveNow = vi.spyOn(h.store, 'saveNow').mockRejectedValue(new Error(NOT_KEPT_REGROUPED))
    const edit = h.editOf(h.lineOf(m.refs.nahkauf), h.ids.household)
    const also = { always: false }

    dialog.vm.$emit('kept', m.refs.nahkauf, edit, also)
    await settle()
    dialog.vm.$emit('kept', m.refs.nahkauf, edit, also)
    await settle()
    dialog.vm.$emit('savedNow', m.refs.nahkauf, edit, also)
    await settle()
    // The same grouping each time, the one the dialog opened on, whatever the refusals rebuilt.
    expect(keep).toHaveBeenCalledTimes(2)
    for (const call of [...keep.mock.calls, ...saveNow.mock.calls]) expect(call[3]).toBe(madeOn)
    expect(saveNow).toHaveBeenCalledTimes(1)
    expect(dialog.props()).toMatchObject({
      target: { mode: 'import', line },
      refusal: NOT_KEPT_REGROUPED,
    })
  })

  it('a Keep for import refused for a line regrouped since says the store’s refusal once, as it is', async () => {
    const m = await h.month()
    const w = await inReview()
    const dialog = w.findComponent(TransactionDialog)
    const line = dialogLine(m.refs.nahkauf)
    vi.mocked(dialogLineOf).mockImplementationOnce(() => line)
    w.findComponent(ReviewList).vm.$emit('open', m.refs.nahkauf)
    await settle()
    vi.spyOn(h.store, 'keep').mockRejectedValueOnce(new Error(NOT_KEPT_REGROUPED))
    const edit = h.editOf(h.lineOf(m.refs.nahkauf), h.ids.household)
    dialog.vm.$emit('kept', m.refs.nahkauf, edit, { always: false })
    await settle()
    expect(dialog.props('target')).toEqual({ mode: 'import', line })
    expect(dialog.props('refusal')).toBe(
      'Not kept: this line was combined or split since you opened it.',
    )
  })

  it('names a file chosen again in the review above it, and Discard clears that', async () => {
    await h.month()
    const w = await inReview()
    const picker = w.find<HTMLInputElement>('input[type=file]')
    // The bytes of a file in review again, under another name.
    const bytes = await keptBytes(h.store.files[0]!.id)
    Object.defineProperty(picker.element, 'files', {
      value: [new File([bytes], 'copy.csv', { type: 'text/csv' })],
    })
    await picker.trigger('change')
    await vi.waitFor(() => expect(pageText()).toContain('copy.csv is already in this review'))
    await settle()
    w.findComponent(ReviewHeader).vm.$emit('discarded')
    await settle()
    expect(pageText()).not.toContain('copy.csv is already in this review')
  })

  /** The page on the month's review and a way to choose a file there. */
  async function reviewToChooseIn() {
    await h.month()
    const w = await inReview()
    const picker = w.find<HTMLInputElement>('input[type=file]')
    const choose = async (file: File) => {
      Object.defineProperty(picker.element, 'files', { value: [file], configurable: true })
      await picker.trigger('change')
      await settle()
    }
    return { w, choose }
  }

  it("a note of the page goes with an Import made elsewhere (the action bar's)", async () => {
    const { w, choose } = await reviewToChooseIn()
    vi.spyOn(h.store, 'addFiles').mockRejectedValueOnce(new Error('the disk is full'))
    await choose(csvFile('dollars.csv', aDollarCsv()))
    await vi.waitFor(() =>
      expect(pageText()).toContain('Could not add the files (the disk is full).'),
    )
    await h.store.importSelected()
    await settle()
    expect(shown(w)).toMatchObject({ result: true })
    expect(pageText()).not.toContain('Could not add the files')
  })

  it("a note of the page goes with a Discard that is not the header's (the phone's ⋯ menu)", async () => {
    const { w, choose } = await reviewToChooseIn()
    const bytes = await keptBytes(h.store.files[0]!.id)
    await choose(new File([bytes], 'copy.csv', { type: 'text/csv' }))
    expect(pageText()).toContain('copy.csv is already in this review')
    await h.store.discard()
    await settle()
    // The start screen: neither the page nor its drop zone names copy.csv any more.
    expect(shown(w)).toMatchObject({ dropZone: true, list: false })
    expect(w.findComponent(ImportDropZone).props('already')).toEqual([])
    expect(pageText()).not.toContain('copy.csv is already in this review')
  })

  /** `onMounted` ends with the route's `shared` query gone: the files were read, hashed and staged by then. */
  const mountedEnd = async () => {
    await vi.waitFor(() => expect(h.router!.currentRoute.value.query).toEqual({}))
    await settle()
  }

  it('stages the files another app shared, then empties the inbox', async () => {
    const shared = aLidlCsv('shared.csv')
    const stagedWhenCleared: number[] = []
    const clear = vi.fn(async () => {
      stagedWhenCleared.push(h.store.files.length)
    })
    mocks.inbox.files = [shared]
    mocks.inbox.clear = clear
    const w = await h.mount(ImportView, { stubs: STUBS, path: '/import?shared=1' })
    await mountedEnd()
    expect(shown(w)).toMatchObject({ questions: true, dropZone: true, resume: false })
    expect(pageText()).toContain('Received from another app: Revolut EUR (CSV)')
    expect(clear).toHaveBeenCalledOnce()
    expect(stagedWhenCleared).toEqual([1])
    expect(h.router!.currentRoute.value.query).toEqual({})
  })

  it('names the shared files already in this review', async () => {
    await h.drop(csv(cardPayment('Lidl', '2026-11-03 18:41:07', '-12.34')), 'first.csv')
    mocks.inbox.files = [aLidlCsv('again.csv'), aLidlCsv('other.csv')]
    // other.csv holds the same bytes as first.csv: both are already here.
    await h.mount(ImportView, { stubs: STUBS, path: '/import?shared=1' })
    await mountedEnd()
    expect(pageText()).toContain('again.csv is already in this review')
    expect(pageText()).toContain('other.csv is already in this review')
    expect(pageText()).not.toContain('Received from another app:')
  })

  it('keeps the inbox when staging the shared files fails', async () => {
    const clear = vi.fn(async () => {})
    mocks.inbox.files = [aLidlCsv('shared.csv')]
    mocks.inbox.clear = clear
    vi.spyOn(h.store, 'receiveShared').mockRejectedValue(new Error('the disk is full'))
    const w = await h.mount(ImportView, { stubs: STUBS, path: '/import?shared=1' })
    expect(clear).not.toHaveBeenCalled()
    expect(pageText()).toContain(
      'Could not add the files shared from another app (the disk is full). They are kept for your next visit to this page.',
    )
    expect(h.store.files).toEqual([])
    expect(shown(w)).toMatchObject({ dropZone: true, questions: false })
    expect(h.router!.currentRoute.value.query).toEqual({})
  })

  it('says when shared files could not be received', async () => {
    await h.mount(ImportView, { stubs: STUBS, path: '/import?shared=error' })
    expect(pageText()).toContain(
      'The shared files could not be received. Save them on the phone, then drop them here or choose them.',
    )
    expect(h.router!.currentRoute.value.query).toEqual({})
  })

  it('shows the files on this device in every phase', async () => {
    const empty = await h.mount(ImportView, { stubs: STUBS })
    // The start screen: open.
    expect(empty.findComponent(ImportDeviceFiles).props('open')).toBe(true)
    empty.unmount()

    await h.month()
    const w = await h.mount(ImportView, { stubs: STUBS })
    const deviceFiles = () => w.findComponent(ImportDeviceFiles)
    // The start screen of a review in progress: open.
    expect(deviceFiles().props('open')).toBe(true)
    w.findComponent(ImportResume).vm.$emit('continue')
    await settle()
    expect(h.store.phase).toBe('review')
    expect(deviceFiles().props('open')).toBe(false)
    await h.drop(aDollarCsv(), 'dollars.csv')
    await settle()
    expect(h.store.phase).toBe('accounts')
    expect(deviceFiles().exists()).toBe(true)
    expect(deviceFiles().props('open')).toBe(false)
  })

  // --- The transaction dialog for an imported line (page plan Task P6) ---------------------------

  /** The page on a review in progress, with the real dialog (the dialog tests above stub it). */
  async function withDialog(): Promise<VueWrapper> {
    const w = await h.mount(ImportView)
    w.findComponent(ImportResume).vm.$emit('continue')
    await settle()
    return w
  }
  const openRef = async (w: VueWrapper, ref: string) => {
    w.findComponent(ReviewList).vm.$emit('open', ref)
    await vi.waitFor(() => expect(document.querySelector('[role=dialog]')).not.toBeNull())
    await settle()
  }
  const click = async (label: string) => {
    button(label).click()
    await settle()
    await h.store.settled()
  }
  const dialogOpen = () => document.querySelector('[role=dialog]') !== null
  const live = () => held.transactions!.list()

  it('Save now shows a toast with Undo, and Undo stages the line again', async () => {
    const m = await h.month()
    const w = await withDialog()
    const before = (await live()).length
    await openRef(w, m.refs.lidl)
    expect(pageText()).toContain('Edit imported line')
    await click('Save now')
    // The line is imported at once, the dialog is gone, the toast offers Undo.
    expect(dialogOpen()).toBe(false)
    expect(await live()).toHaveLength(before + 1)
    expect(h.store.staged.some((l) => l.ref === m.refs.lidl)).toBe(false)
    // The other lines of the month stay staged.
    expect(h.store.staged.some((l) => l.ref === m.refs.yerevan)).toBe(true)
    expect(h.store.staged.some((l) => l.ref === m.refs.nahkauf)).toBe(true)
    expect(pageText()).toContain('Imported Lidl')
    expect(h.store.canUndo).toBe(true)

    await click('Undo')
    expect(await live()).toHaveLength(before)
    expect(h.store.staged.some((l) => l.ref === m.refs.lidl)).toBe(true)
    expect(pageText()).not.toContain('Imported Lidl')
    w.unmount()
  })

  it('an Undo that goes through but cannot put the lines back says so on the page', async () => {
    const m = await h.month()
    const w = await withDialog()
    const before = (await live()).length
    await openRef(w, m.refs.lidl)
    await click('Save now')
    expect(pageText()).toContain('Imported Lidl')
    // The first step (the rows) succeeds; the second (the lines back into staging) fails.
    vi.spyOn(held.staging!, 'restoreIn').mockRejectedValueOnce(new Error('the disk is full'))
    await click('Undo')
    await settle()
    expect(await live()).toHaveLength(before)
    expect(h.store.error).toContain('the disk is full')
    expect(pageText()).toContain('The import is undone, but its lines could not be put back')
    expect(pageText()).toContain('the disk is full')
    // The next action takes the note away.
    await h.store.discard()
    await settle()
    expect(pageText()).not.toContain('The import is undone')
    w.unmount()
  })

  it("a refused Undo from the toast is said on the page, and a later Undo's note still shows", async () => {
    const m = await h.month()
    const w = await withDialog()
    await openRef(w, m.refs.lidl)
    await click('Save now')
    expect(pageText()).toContain('Imported Lidl')
    // The row Save now made is edited in another tab within the 10 s: this tab is not told.
    const made = (await live()).find((t) => t.amount__from.value === 1234)!
    h.tick()
    await held.transactions!.update(made.id, { description__user: 'Edited elsewhere' })
    await click('Undo')
    await settle()
    // Refused: the toast goes (nothing left to undo), and the page says why, once.
    expect(h.store.canUndo).toBe(false)
    expect(document.querySelectorAll('[data-undo-corner]')).toHaveLength(0)
    expect(pageText().split('Nothing was undone:')).toHaveLength(2)

    // Then an Import, and its Undo from the result, whose second step fails: said on the page.
    h.tick()
    await h.store.importAllAsIs()
    await settle()
    vi.spyOn(held.staging!, 'restoreIn').mockRejectedValueOnce(new Error('the disk is full'))
    await click('Undo this import')
    await settle()
    expect(h.store.result).toBeNull()
    expect(pageText()).toContain('The import is undone, but its lines could not be put back')
    w.unmount()
  })

  it("STAGE-16.8 STAGE-16.7 the result screen's Undo, with one of two files removed, keeps the note on the page", async () => {
    await h.store.saveRule({
      source: null,
      account_id: null,
      pattern: { type: 'text', text: 'Lidl', prefix: false, kind: null, sign: null },
      outcome: { category_id: h.ids.groceries },
    })
    const a = await h.drop(csv(cardPayment('Lidl', '2026-11-01 08:00:00', '-1.00')), 'a.csv')
    await h.store.answerPart(a.id, CURRENT_PART, { account_id: h.ids.revolut })
    const b = await h.drop(csv(cardPayment('Lidl', '2026-11-02 08:00:00', '-2.00')), 'b.csv')
    await h.store.answerPart(b.id, CURRENT_PART, { account_id: h.ids.revolut })
    h.tick()
    await h.store.importAllAsIs()
    await h.store.removeFile(a.id)
    const w = await h.mount(ImportView)
    await settle()
    await click('Undo this import')
    await settle()
    // The line of the file that is still here came back: the review is not empty.
    expect(h.store.staged).toHaveLength(1)
    expect(h.store.undoError).toContain('1 line could not be put back')
    expect(pageText()).toContain('1 line could not be put back into the review')
    expect(pageText()).toContain('drop that file again to review its line')
    // The next action takes the note away.
    await h.store.discard()
    await settle()
    expect(pageText()).not.toContain('could not be put back')
    w.unmount()
  })

  it('a failed Import is said once, in the action bar', async () => {
    await h.month()
    await inReview()
    vi.spyOn(held.transactions!, 'writePlannedBatch').mockRejectedValueOnce(
      new Error('the disk is full'),
    )
    button('Import selected').click()
    await vi.waitFor(() => expect(h.store.error).toContain('the disk is full'))
    await settle()
    expect(document.querySelector('[data-failure]')?.textContent).toContain(
      'Nothing was imported: the disk is full',
    )
    expect(pageText().split('Nothing was imported: the disk is full')).toHaveLength(2)
  })

  // --- A failed Import that wrote some of its batches (STAGE-16.10) ------------------------------

  /**
   * 302 Lidl lines in review (two batches of 151), every one complete; the review list stubbed, so
   * the lines are not drawn. Import selected then fails at the second batch: 151 lines are in.
   */
  async function failedAtTheSecondBatch(
    error = 'the disk is full',
    refuseSecondWrite = true,
  ): Promise<VueWrapper> {
    await h.store.saveRule({
      source: null,
      account_id: null,
      pattern: { type: 'text', text: 'Lidl', prefix: false, kind: null, sign: null },
      outcome: { category_id: h.ids.groceries },
    })
    const start = new Date('2026-11-01T08:00:00.000Z').getTime()
    const wall = (ms: number) => new Date(ms).toISOString().replace('T', ' ').slice(0, 19)
    const rows = Array.from({ length: 302 }, (_, i) =>
      cardPayment('Lidl', wall(start + i * 7 * 60_000), `-${i + 1}.00`),
    )
    const file = await h.drop(csv(...rows), 'big.csv')
    await h.store.answerPart(file.id, CURRENT_PART, { account_id: h.ids.revolut })
    const w = await h.mount(ImportView, { stubs: { ...STUBS, ReviewList: true } })
    w.findComponent(ImportResume).vm.$emit('continue')
    await settle()
    const real = held.transactions!.writePlannedBatch.bind(held.transactions!)
    let calls = 0
    vi.spyOn(held.transactions!, 'writePlannedBatch').mockImplementation(async (...args) => {
      calls += 1
      if (refuseSecondWrite && calls === 2) throw new Error('the disk is full')
      return real(...args)
    })
    h.tick() // the clock is frozen: a stamp names its Import by its time
    button('Import selected').click()
    await vi.waitFor(() => expect(h.store.error).toContain(error))
    await settle()
    return w
  }
  const failedUndo = () => document.querySelector('[data-failed-import]')

  it('STAGE-16.10 a failed Import that wrote batches offers Undo beside its error, saying Imported N of M lines', async () => {
    await failedAtTheSecondBatch()
    expect(document.querySelector('[data-failure]')?.textContent).toContain(
      'The other lines stay in the review: the disk is full',
    )
    // The counts are said once, by the Undo's section (STAGE-16.10).
    expect(pageText().match(/of 302/g)).toHaveLength(1)
    expect(document.querySelector('[data-failure]')?.textContent).not.toMatch(/\d+ of \d+|151/)
    expect(failedUndo()).not.toBeNull()
    expect(failedUndo()!.textContent).toContain('Imported 151 of 302 lines')
    expect(failedUndo()?.querySelector('button')?.textContent).toContain('Undo this import')
    // Right above the action bar, which holds the error.
    expect(failedUndo()?.nextElementSibling?.matches('[data-action-bar]')).toBe(true)
    expect(await held.transactions!.list()).toHaveLength(151)
  })

  it('STAGE-16.10 Undo there undoes the written batches', async () => {
    const before = (await held.transactions!.list()).length
    await failedAtTheSecondBatch()
    expect(await held.transactions!.list()).toHaveLength(before + 151)
    expect(failedUndo()).not.toBeNull()
    button('Undo this import').click()
    await vi.waitFor(async () => expect(await held.transactions!.list()).toHaveLength(before))
    await settle()
    expect(h.store.staged).toHaveLength(302)
    expect(failedUndo()).toBeNull()
    // The error spoke of lines that are no longer in: it goes with them.
    expect(document.querySelector('[data-failure]')).toBeNull()
    expect(pageText()).not.toContain('were imported')
  })

  it('STAGE-16.10 the failure line counts with one line written and with all but one written', async () => {
    const w = await failedAtTheSecondBatch()
    const stamp = h.store.lastFailure!.stamp
    // The batches are even (151 and 151); the counts the line reads are the store's.
    for (const [written, planned] of [
      [1, 2],
      [301, 302],
    ] as const) {
      h.store.lastFailure = { stamp, written, planned }
      await settle()
      expect(failedUndo()!.textContent).toContain(`Imported ${written} of ${planned} lines`)
      expect(failedUndo()?.querySelector('button')?.textContent).toContain('Undo this import')
    }
    expect(w.exists()).toBe(true)
  })

  it('STAGE-16.10 a later Import that succeeds takes the failure line and its Undo away', async () => {
    await failedAtTheSecondBatch()
    expect(failedUndo()).not.toBeNull()
    vi.mocked(held.transactions!.writePlannedBatch).mockRestore()
    h.tick()
    button('Import selected').click()
    await vi.waitFor(() => expect(h.store.lastFailure).toBeNull())
    await settle()
    expect(failedUndo()).toBeNull()
    expect(document.querySelector('[data-failure]')).toBeNull()
    expect(pageText()).not.toMatch(/Imported \d+ of \d+ lines/)
    expect(await held.transactions!.list()).toHaveLength(302)
  })

  it('STAGE-16.10 leaving the Import page and entering it again keeps the failed Import’s Undo', async () => {
    const first = await failedAtTheSecondBatch()
    first.unmount()
    const again = await h.mount(ImportView, { stubs: { ...STUBS, ReviewList: true } })
    await settle()
    again.findComponent(ImportResume).vm.$emit('continue')
    await settle()
    expect(failedUndo()?.textContent).toContain('Imported 151 of 302 lines')
    expect(failedUndo()?.querySelector('button')?.textContent).toContain('Undo this import')
  })

  it('STAGE-16.10 STAGE-16.4 a retry that writes nothing keeps the first failed Import’s Undo beside the error', async () => {
    await failedAtTheSecondBatch()
    expect(failedUndo()!.textContent).toContain('Imported 151 of 302 lines')
    // Import selected again, the disk still full: its first batch is refused too.
    vi.mocked(held.transactions!.writePlannedBatch).mockRejectedValue(
      new Error('the disk is still full'),
    )
    h.tick()
    button('Import selected').click()
    await vi.waitFor(() => expect(h.store.error).toContain('the disk is still full'))
    await settle()
    expect(document.querySelector('[data-failure]')?.textContent).toContain(
      'Nothing was imported: the disk is still full',
    )
    // The 151 lines written first can still be taken back, from beside the error.
    expect(failedUndo()?.textContent).toContain('Imported 151 of 302 lines')
    expect(failedUndo()?.querySelector('button')?.textContent).toContain('Undo this import')
    expect(await held.transactions!.list()).toHaveLength(151)
  })

  it('STAGE-16.10 after a reload the page still offers the failed Import’s Undo with its counts', async () => {
    const first = await failedAtTheSecondBatch()
    first.unmount()
    // The app opened afresh: nothing of the failure is held in memory, the store reads staging.
    h.store.lastFailure = null
    await h.store.load()
    const again = await h.mount(ImportView, { stubs: { ...STUBS, ReviewList: true } })
    again.findComponent(ImportResume).vm.$emit('continue')
    await settle()
    expect(failedUndo()?.textContent).toContain('Imported 151 of 302 lines')
    button('Undo this import').click()
    await vi.waitFor(async () => expect(await held.transactions!.list()).toHaveLength(0))
    await settle()
    expect(failedUndo()).toBeNull()
  })

  it('STAGE-16.10 after a reload the failure reason of the session is gone: the section says its counts and the bar no reason', async () => {
    const first = await failedAtTheSecondBatch()
    expect(h.store.failureReason).toEqual({
      reason: 'the disk is full',
      written: 151,
      stuck: false,
    })
    first.unmount()
    h.store.lastFailure = null
    h.store.failureReason = null
    h.store.error = null
    await h.store.load()
    const again = await h.mount(ImportView, { stubs: { ...STUBS, ReviewList: true } })
    again.findComponent(ImportResume).vm.$emit('continue')
    await settle()
    expect(failedUndo()?.textContent).toContain('Imported 151 of 302 lines')
    expect(document.querySelector('[data-failure]')).toBeNull()
    expect(pageText()).not.toContain('the disk is full')
    expect(pageText().match(/of 302/g)).toHaveLength(1)
  })

  it('STAGE-16.10 the page offers the failed Import’s Undo when its counts could not be kept in staging', async () => {
    const real = held.staging!.setValue.bind(held.staging!)
    vi.spyOn(held.staging!, 'setValue').mockImplementation(async (key, value) => {
      if (key === 'failed_import') throw new Error('quota exceeded')
      return real(key, value)
    })
    await failedAtTheSecondBatch()
    expect(failedUndo()?.textContent).toContain('Imported 151 of 302 lines')
    expect(failedUndo()?.querySelector('button')?.textContent).toContain('Undo this import')
  })

  it('STAGE-16.10 STAGE-16.5 a failed Import whose record could not be kept whole says why it cannot be undone', async () => {
    // The second batch is written, but its staging step (its part of the Undo record) fails.
    const real = held.staging!.addToLastCommitIn.bind(held.staging!)
    let calls = 0
    vi.spyOn(held.staging!, 'addToLastCommitIn').mockImplementation(async (...args) => {
      calls += 1
      if (calls === 2) throw new Error('quota exceeded')
      return real(...args)
    })
    await failedAtTheSecondBatch('quota exceeded', false)
    expect(failedUndo()?.textContent).toContain('Imported 302 of 302 lines')
    expect(failedUndo()?.textContent).toContain(
      'This import cannot be undone: part of what it did could not be kept for Undo.',
    )
    expect(failedUndo()?.querySelector('button')).toBeNull()
  })

  it('STAGE-16.10 a failed Import that wrote nothing says Nothing was imported and offers no Undo', async () => {
    await h.month()
    await inReview()
    vi.spyOn(held.transactions!, 'writePlannedBatch').mockRejectedValueOnce(
      new Error('the disk is full'),
    )
    h.tick()
    button('Import selected').click()
    await vi.waitFor(() => expect(h.store.error).toContain('the disk is full'))
    await settle()
    expect(document.querySelector('[data-failure]')?.textContent).toContain(
      'Nothing was imported: the disk is full',
    )
    expect(failedUndo()).toBeNull()
    expect(pageText()).not.toMatch(/Imported \d+ of/)
    const labels = [...document.querySelectorAll('button')].map((b) => b.textContent ?? '')
    expect(labels.some((l) => l.includes('Undo this import'))).toBe(false)
  })

  it('Save now and Ignore selected show their toasts in one place, the latest in it', async () => {
    const m = await h.month()
    const w = await withDialog()
    await openRef(w, m.refs.lidl)
    await click('Save now')
    const corners = () => document.querySelectorAll('[data-undo-corner]')
    expect(corners()).toHaveLength(1)
    expect(corners()[0]!.textContent).toContain('Imported Lidl')
    h.tick() // the clock is frozen: a stamp names its Import by its time
    await h.store.setTicked([m.refs.yerevan], true)
    await click('Ignore selected')
    expect(corners()).toHaveLength(1)
    expect(corners()[0]!.textContent).toContain('Ignored 3 lines')
    expect(corners()[0]!.textContent).not.toContain('Imported Lidl')
    expect(corners()[0]!.closest('[data-action-bar]')).toBeNull()
    // The corner takes no room in the page's flow: the bar does not jump when the toast comes and goes.
    expect(corners()[0]!.classList.contains('h-0')).toBe(true)
    expect(corners()[0]!.classList.contains('-mt-4')).toBe(true) // against the column's gap
    w.unmount()
  })

  it('offers no Undo for a Save now that an Import after it has superseded', async () => {
    const m = await h.month()
    const w = await withDialog()
    await openRef(w, m.refs.lidl)
    await click('Save now')
    expect(pageText()).toContain('Imported Lidl')
    // Another Import replaces the record Undo would take back.
    h.tick() // the clock is frozen: a stamp names its Import by its time
    await h.store.importAllAsIs()
    await settle()
    expect(pageText()).not.toContain('Imported Lidl')
    w.unmount()
  })

  it('Keep for import keeps the edit in the review and writes no transaction', async () => {
    const m = await h.month()
    const w = await withDialog()
    const before = (await live()).length
    await openRef(w, m.refs.nahkauf)
    // The statement's line sits under the fields.
    const bread = input('transaction-note')
    bread.value = 'bread'
    bread.dispatchEvent(new Event('input', { bubbles: true }))
    await settle()
    expect(pageText()).toContain("The bank's line")
    expect(document.querySelector('[data-raw-line]')?.textContent).toContain('nahkauf')
    await click('Keep for import')
    expect(dialogOpen()).toBe(false)
    expect(await live()).toHaveLength(before)
    expect(h.store.staged.find((l) => l.ref === m.refs.nahkauf)?.choice?.edit).toBeDefined()
    w.unmount()
  })

  it('offers to create the new merchant, unticked, and the merchant is made with the Import', async () => {
    const m = await h.month()
    const w = await withDialog()
    await openRef(w, m.refs.nahkauf)
    const box = document.querySelector<HTMLInputElement>('[data-create-merchant] input')!
    expect(pageText()).toContain('Create merchant “nahkauf”')
    expect(box.checked).toBe(false)
    box.click()
    await settle()
    expect(input('transaction-merchant').value).toBe('nahkauf')
    await click('Keep for import')
    const kept = h.store.staged.find((l) => l.ref === m.refs.nahkauf)!.choice!.edit!
    expect(kept.newTags.map((t) => t.input.name)).toContain('nahkauf')
    w.unmount()
  })

  it('Always is offered unticked, and no box copies the edit to the other lines', async () => {
    const m = await h.month()
    const w = await withDialog()
    const keep = vi.spyOn(h.store, 'keep')
    await openRef(w, m.refs.lidl)
    expect(pageText()).not.toContain('Apply to the')
    await vi.waitFor(() =>
      expect(pageText()).toMatch(
        /Always give lines reading “Lidl” the category \S.* \(a rule for every account, ahead of the guesses\)/,
      ),
    )
    expect(pageText()).toContain('From the import')
    expect(document.querySelectorAll('[data-raw-source]')).toHaveLength(0) // one file staged
    expect(document.querySelector<HTMLInputElement>('#import-always')!.checked).toBe(false)
    const bread = input('transaction-note')
    bread.value = 'bread'
    bread.dispatchEvent(new Event('input', { bubbles: true }))
    await settle()
    await click('Keep for import')
    // Made on the grouping the dialog opened on: the line alone.
    expect(keep).toHaveBeenCalledWith(
      m.refs.lidl,
      expect.anything(),
      { always: false },
      { ref: m.refs.lidl, group: { combine: null, refs: [m.refs.lidl] }, refs: [m.refs.lidl] },
      { later: true },
    )
    w.unmount()
  })

  it('STAGE-04.17 the bank line of a dialog names its file once a second file is staged', async () => {
    const m = await h.month()
    const w = await withDialog()
    const second = await h.drop(
      csv(cardPayment('Aldi', '2026-11-04 18:41:07', '-5.00')),
      'second-invented.csv',
    )
    // A CSV alone whose opening continues no account is asked (STMT-03.22): its Current is answered.
    await h.store.answerPart(second.id, CURRENT_PART, { account_id: h.ids.revolut })
    await openRef(w, m.refs.lidl)
    const source = document.querySelector('[data-raw-source]')
    expect(source?.textContent).toMatch(/\(CSV\)/)
    expect(source?.textContent).toContain('Lidl')
    expect(source?.textContent).not.toContain('Aldi')
    w.unmount()
  })

  it('discarding an edited imported line keeps the staged line', async () => {
    const m = await h.month()
    const w = await withDialog()
    const before = JSON.stringify(h.store.staged.find((l) => l.ref === m.refs.lidl)?.choice ?? null)
    await openRef(w, m.refs.lidl)
    const note = input('transaction-note')
    note.value = 'bread'
    note.dispatchEvent(new Event('input', { bubbles: true }))
    await settle()
    document.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }),
    )
    await settle()
    expect(pageText()).toContain('Discard your changes?')
    await click('Discard')
    expect(dialogOpen()).toBe(false)
    expect(JSON.stringify(h.store.staged.find((l) => l.ref === m.refs.lidl)?.choice ?? null)).toBe(
      before,
    )
    expect(h.lineOf(m.refs.lidl).proposal?.action).toBe('create')
    w.unmount()
  })

  it('a refused Save now has kept the edit: closing asks nothing, a refused Keep still asks', async () => {
    const m = await h.month()
    const w = await withDialog()
    // The locked Uber line (two rows fit, none is the default), saved with an edit of its own.
    const line = dialogLine(m.refs.uber, m.refs.nahkauf)
    vi.mocked(dialogLineOf).mockImplementationOnce(() => line)
    w.findComponent(ReviewList).vm.$emit('open', m.refs.uber)
    await vi.waitFor(() => expect(dialogOpen()).toBe(true))
    await settle()
    const typed = input('transaction-note')
    typed.value = 'bread'
    typed.dispatchEvent(new Event('input', { bubbles: true }))
    await settle()
    await click('Save now')
    expect(pageText()).toContain('Kept for import, but not saved: pick one of its choices first.')
    expect(h.store.staged.find((l) => l.ref === m.refs.uber)?.choice?.edit).toBeDefined()
    document.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }),
    )
    await settle()
    expect(pageText()).not.toContain('Discard your changes?')
    expect(dialogOpen()).toBe(false)

    // A Keep that failed kept nothing: the edit is still only in the dialog.
    vi.mocked(dialogLineOf).mockImplementationOnce(() => dialogLine(m.refs.nahkauf))
    w.findComponent(ReviewList).vm.$emit('open', m.refs.nahkauf)
    await vi.waitFor(() => expect(dialogOpen()).toBe(true))
    await settle()
    const note = input('transaction-note')
    note.value = 'bread'
    note.dispatchEvent(new Event('input', { bubbles: true }))
    await settle()
    vi.spyOn(h.store, 'keep').mockRejectedValueOnce(new Error('the disk is full'))
    await click('Keep for import')
    expect(pageText()).toContain('Could not keep the edit (the disk is full).')
    document.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }),
    )
    await settle()
    expect(pageText()).toContain('Discard your changes?')
    w.unmount()
  })

  it('a second refused Save now still asks nothing, and text typed while one is out is still a change', async () => {
    const m = await h.month()
    const w = await withDialog()
    const line = dialogLine(m.refs.uber, m.refs.nahkauf)
    vi.mocked(dialogLineOf).mockImplementation((ref) => (ref === line.ref ? line : null))
    w.findComponent(ReviewList).vm.$emit('open', m.refs.uber)
    await vi.waitFor(() => expect(dialogOpen()).toBe(true))
    await settle()
    const type = async (text: string) => {
      const note = input('transaction-note')
      note.value = text
      note.dispatchEvent(new Event('input', { bubbles: true }))
      await settle()
    }
    const escape = async () => {
      document.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }),
      )
      await settle()
    }
    await type('bread')
    await click('Save now')
    expect(pageText()).toContain('Kept for import, but not saved')
    // Again: the page clears the reason as the try starts, and says it again. The draft is the
    // edit kept already, so this Save now sends none and keeps nothing: it says only "Not saved".
    await click('Save now')
    expect(pageText()).not.toContain('Kept for import, but not saved')
    expect(pageText()).toContain('Not saved: pick one of its choices first.')
    await escape()
    expect(pageText()).not.toContain('Discard your changes?')
    expect(dialogOpen()).toBe(false)

    // Typed while a Save now is out: staging holds only the text sent.
    w.findComponent(ReviewList).vm.$emit('open', m.refs.uber)
    await vi.waitFor(() => expect(dialogOpen()).toBe(true))
    await settle()
    const real = h.store.saveNow.bind(h.store)
    let release: () => void = () => {}
    const slow = new Promise<void>((resolve) => (release = resolve))
    vi.spyOn(h.store, 'saveNow').mockImplementationOnce(async (...args) => {
      await slow
      return real(...args)
    })
    await type('bread and milk')
    await click('Save now')
    await type('bread and milk and eggs')
    release()
    await settle()
    expect(pageText()).toContain('Kept for import, but not saved')
    await escape()
    expect(pageText()).toContain('Discard your changes?')
    w.unmount()
  })

  it("a late result does not close another line's dialog or show its refusal there", async () => {
    const m = await h.month()
    const w = await withDialog()
    let release: () => void = () => {}
    const slow = new Promise<void>((resolve) => (release = resolve))
    const keep = vi.spyOn(h.store, 'keep').mockImplementationOnce(async () => {
      await slow
      throw new Error('too late')
    })
    await openRef(w, m.refs.lidl)
    const bread = input('transaction-note')
    bread.value = 'bread'
    bread.dispatchEvent(new Event('input', { bubbles: true }))
    await settle()
    await click('Keep for import')
    expect(keep).toHaveBeenCalledTimes(1)
    // The dialog is closed by hand, and another line opened, while the first Keep is still out.
    const dialog = w.findComponent(TransactionDialog)
    dialog.vm.$emit('close')
    await settle()
    await openRef(w, m.refs.yerevan)
    expect(dialog.props('target')).toMatchObject({ line: { ref: m.refs.yerevan } })
    release()
    await settle()
    // The late refusal belongs to the first line: this dialog neither closed nor shows it.
    expect(dialog.props('target')).toMatchObject({ line: { ref: m.refs.yerevan } })
    expect(dialog.props('refusal')).toBeNull()
    expect(pageText()).not.toContain('too late')
    w.unmount()
  })

  it('a late Save now closes nothing of another line but still offers its Undo', async () => {
    const m = await h.month()
    const w = await withDialog()
    const real = h.store.saveNow.bind(h.store)
    let release: () => void = () => {}
    const slow = new Promise<void>((resolve) => (release = resolve))
    vi.spyOn(h.store, 'saveNow').mockImplementationOnce(async (...args) => {
      await slow
      return real(...args)
    })
    await openRef(w, m.refs.lidl)
    await click('Save now')
    const dialog = w.findComponent(TransactionDialog)
    dialog.vm.$emit('close')
    await settle()
    await openRef(w, m.refs.yerevan)
    release()
    await vi.waitFor(() => expect(pageText()).toContain('Imported Lidl'))
    expect(dialog.props('target')).toMatchObject({ line: { ref: m.refs.yerevan } })
    expect(dialogOpen()).toBe(true)
    w.unmount()
  })

  it('STAGE-08.19 a kept income line with no category stays, and no category is made for it', async () => {
    await h.month()
    const file = await h.drop(
      csv(cardPayment('Shop refund', '2026-11-12 10:00:00', '25.00')),
      'refund.csv',
    )
    // A CSV alone whose opening continues no account is asked (STMT-03.22): its Current is answered.
    await h.store.answerPart(file.id, CURRENT_PART, { account_id: h.ids.revolut })
    await settle()
    const refund = h.store.staged.find((l) => l.line.text === 'Shop refund')!.ref
    const w = await withDialog()
    await openRef(w, refund)
    const bread = input('transaction-note')
    bread.value = 'bread'
    bread.dispatchEvent(new Event('input', { bubbles: true }))
    await settle()
    await click('Keep for import')
    // Kept with a part with no category, and no tag made with it.
    const edit = h.store.staged.find((l) => l.ref === refund)!.choice!.edit!
    expect(edit.newTags).toEqual([])
    expect(edit.input.categories.map((c) => c.category_id)).toEqual([null])
    await h.store.importAllAsIs()
    expect(h.lineOf(refund)).toMatchObject({ group: 'waits', missing: ['category'] })
    expect(useTagsStore().tags.filter((t) => t.name === 'To sort')).toEqual([])
    w.unmount()
  })

  it('MATCH-14.13 a merchant made by Create merchant on one line is followed by the other line of its text, and made once', async () => {
    await h.month()
    const more = await h.drop(
      csv(
        cardPayment('nahkauf', '2026-11-12 10:00:00', '-3.00'),
        cardPayment('nahkauf', '2026-11-13 10:00:00', '-4.00'),
      ),
      'more.csv',
    )
    // A CSV alone whose opening continues no account is asked (STMT-03.22): its Current is answered.
    await h.store.answerPart(more.id, CURRENT_PART, { account_id: h.ids.revolut })
    await settle()
    const refs = h.store.staged
      .filter((l) => l.line.text === 'nahkauf' && l.line.started?.startsWith('2026-11-1'))
      .map((l) => l.ref)
    expect(refs).toHaveLength(2)
    const w = await withDialog()
    for (const [i, ref] of refs.entries()) {
      await openRef(w, ref)
      // The second line follows the first one's merchant (MATCH-14.13): nothing to create again.
      const offer = document.querySelector<HTMLInputElement>('[data-create-merchant] input')
      expect(offer === null).toBe(i > 0)
      offer?.click()
      await vi.waitFor(() => expect(input('transaction-merchant').value).toBe('nahkauf'))
      await pickCategory('gro')
      await click('Keep for import')
      expect(dialogOpen()).toBe(false)
    }
    await h.store.setTicked(refs, true)
    await h.store.importSelected()
    const made = useTagsStore().tags.filter((t) => t.kind === 'merchant' && t.name === 'nahkauf')
    expect(made).toHaveLength(1)
    expect(h.store.error).toBeNull()
    w.unmount()
  })

  it("the no-rate transfer's typed amount reaches store.keep", async () => {
    const m = await h.month()
    const ref = m.refs.nahkauf
    const w = await withDialog()
    const keep = vi.spyOn(h.store, 'keep')
    vi.mocked(dialogLineOf).mockImplementationOnce(() => {
      // A transfer between currencies the review has no rate for: the far side opens at 0.
      const l = dialogLine(ref)
      const far = { ...l.input.amount__from, value: 0, currency: 'AMD' }
      return {
        ...l,
        input: {
          ...l.input,
          account_id__to: h.ids.idbank,
          amount__to: far,
          categories: [{ ...l.input.categories[0]!, amount__to: far }],
        },
      }
    })
    w.findComponent(ReviewList).vm.$emit('open', ref)
    await vi.waitFor(() => expect(dialogOpen()).toBe(true))
    await settle()
    await click('Keep for import')
    expect(keep).not.toHaveBeenCalled()
    const second = input('transaction-second-amount')
    second.value = '21000'
    second.dispatchEvent(new Event('input', { bubbles: true }))
    await settle()
    input('transaction-note').focus()
    await settle()
    await click('Keep for import')
    expect(keep).toHaveBeenCalledTimes(1)
    expect(keep.mock.calls[0]![1].input.amount__to).toMatchObject({ currency: 'AMD', value: 21000 })
    w.unmount()
  })

  /** Types `text` into the category picker and picks its first match, as a user does. */
  async function pickCategory(text: string) {
    const category = input('transaction-category')
    category.focus()
    await settle()
    category.value = text
    category.dispatchEvent(new Event('input', { bubbles: true }))
    await settle()
    ;(document.activeElement ?? document.body).dispatchEvent(
      new KeyboardEvent('keydown', {
        key: 'Enter',
        code: 'Enter',
        bubbles: true,
        cancelable: true,
      }),
    )
    await settle()
  }

  it('a fee line with no known category stays waiting after a note-only Keep', async () => {
    await h.month()
    const fee = await h.drop(
      csv(cardPayment('Obscura Bar', '2026-11-15 20:00:00', '-10.00', { Fee: '0.20' })),
      'fee.csv',
    )
    // A CSV alone whose opening continues no account is asked (STMT-03.22): its Current is answered.
    await h.store.answerPart(fee.id, CURRENT_PART, { account_id: h.ids.revolut })
    await settle()
    const ref = h.store.staged.find((l) => l.line.text === 'Obscura Bar')!.ref
    expect(h.lineOf(ref).missing).toEqual(['category'])
    const w = await withDialog()
    await openRef(w, ref)
    const note = input('transaction-note')
    note.value = 'bread'
    note.dispatchEvent(new Event('input', { bubbles: true }))
    await settle()
    await click('Keep for import')
    expect(dialogOpen()).toBe(false)
    expect(h.store.staged.find((l) => l.ref === ref)!.choice!.edit).toBeDefined()
    // Kept with no category: still waiting for one.
    expect(h.lineOf(ref).group).toBe('waits')
    expect(h.lineOf(ref).missing).toEqual(['category'])
    // Kept, so ticked: still, Import all as is does not take it (STAGE-08.19).
    expect(h.lineOf(ref).ticked).toBe(true)
    expect(h.store.allAsIsCounts.waitingTicked).toBe(0)
    w.unmount()
  })

  it('MATCH-14.12 a category picked in the dialog is followed by the other lines of its text, none of them written', async () => {
    await h.month()
    const more = await h.drop(
      csv(
        cardPayment('nahkauf', '2026-11-12 10:00:00', '-3.00'),
        cardPayment('nahkauf', '2026-11-13 10:00:00', '-4.00'),
      ),
      'more.csv',
    )
    // A CSV alone whose opening continues no account is asked (STMT-03.22): its Current is answered.
    await h.store.answerPart(more.id, CURRENT_PART, { account_id: h.ids.revolut })
    await settle()
    const refs = h.store.staged.filter((l) => l.line.text === 'nahkauf').map((l) => l.ref)
    expect(refs).toHaveLength(3)
    const w = await withDialog()
    await openRef(w, refs[0]!)
    await pickCategory('gro')
    await click('Keep for import')
    expect(h.store.staged.find((l) => l.ref === refs[0])!.choice?.edit).toBeDefined()
    for (const ref of refs.slice(1)) {
      expect(h.store.staged.find((l) => l.ref === ref)!.choice, ref).toBeNull()
      const l = h.lineOf(ref)
      expect(l.guess?.category, ref).toMatchObject({
        value: h.ids.groceries,
        source: { kind: 'staged_choice' },
      })
      expect(l.missing, ref).toEqual([])
    }
    w.unmount()
  })

  it('STAGE-04.13 an untouched Save now on an "Adds to your row" line adds to the row and keeps no edit', async () => {
    const m = await h.month()
    expect(h.lineOf(m.refs.rewe).proposal?.action).toBe('add')
    const w = await withDialog()
    await openRef(w, m.refs.rewe)
    await click('Save now')
    expect(dialogOpen()).toBe(false)
    expect(pageText()).not.toContain('pick one of its choices')
    expect(h.store.staged.some((l) => l.ref === m.refs.rewe)).toBe(false)
    // The line joined Pavel's typed row: no new transaction, the row carries the bank's data.
    const rows = await live()
    expect(rows.filter((t) => t.id === m.rows.rewe.id)).toHaveLength(1)
    w.unmount()
  })
})

describe('ImportView with a MoneyLover export', () => {
  const HEADER = 'ID,Note,Amount,Category,Account,Currency,Date,Event,Exclude Report'
  const mlRow = (id: number, note: string, account: string, date: string) =>
    `${id},${note},-2.40,Household,${account},EUR,${date},,false`

  it('MLOVER-07.1 the unfinished-import banner counts no folded line', async () => {
    h.tick()
    const stamp = new Date().toISOString()
    await held.db!.transaction((tx) =>
      held.importRules!.saveIn(
        tx,
        [
          moneyLoverPartRule(
            'moneylover-csv|Wallet|EUR|',
            { account_id: h.ids.cash, mode: 'add' },
            [],
          ),
          moneyLoverPartRule(
            'moneylover-csv|Main card|EUR|',
            { account_id: h.ids.revolut, mode: 'augment' },
            [],
          ),
          {
            source: 'moneylover-csv',
            account_id: null,
            pattern: { type: 'ml_category', name: 'Household' },
            outcome: { category_id: h.ids.household },
          },
        ],
        stamp,
      ),
    )
    // Bus waits in the review; Bakery is Main card's, which has no bank statement yet: it waits folded.
    await h.drop(
      [
        HEADER,
        mlRow(1, 'Bus', 'Wallet', '04/11/2026'),
        mlRow(2, 'Bakery', 'Main card', '03/11/2026'),
      ].join('\n') + '\n',
      'moneylover.csv',
    )
    expect(h.store.moneyloverStaged).toHaveLength(2)
    expect(h.store.foldedRefs.size).toBe(1)
    const w = await h.mount(ImportView, { stubs: STUBS })
    const banner = w.findComponent(ImportResume)
    expect(banner.exists()).toBe(true)
    expect(banner.text()).toContain('1 line')
    expect(banner.text()).not.toContain('2 lines')
  })
})
