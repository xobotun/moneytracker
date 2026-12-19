import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { defineComponent, h as vh } from 'vue'
import { pageText, settle } from '@/components/tags/__tests__/dom'
import type { UUID } from '@/db/uuid'
import { csv, row } from '@/import/__tests__/csvFixtures'
import { RowTakenTwiceError } from '@/import/commitPlan'
import { DecisionRefusedError } from '@/stores/importReview'
import { useImportStore } from '@/stores/importReview'
import ImportView from '@/views/ImportView.vue'
import TagPicker from '@/components/transactions/dialog/TagPicker.vue'
import AccountPicker from '@/components/transactions/dialog/AccountPicker.vue'
import BulkEditDialog from '../BulkEditDialog.vue'
import ImportActionBar from '../ImportActionBar.vue'
import ReviewHeader from '../ReviewHeader.vue'
import ReviewList from '../ReviewList.vue'
import {
  cardPayment,
  CURRENT_PART,
  setupImportHarness,
  teardownImportHarness,
  type ImportHarness,
  type ImportHarnessMonth,
} from './harness'

vi.mock('@/db/init', async () => (await import('@/components/budgets/__tests__/dbInitMock')).dbInit)
// The page reads the shared-files inbox on entry: empty here.
vi.mock('@/pwa/shareInbox', () => ({
  readSharedInbox: async () => ({ files: [], clear: async () => {} }),
}))
const phone = await vi.hoisted(async () => (await import('vue')).ref(false))
vi.mock('@/composables/useIsPhone', () => ({ useIsPhone: () => phone }))

let h: ImportHarness
beforeEach(async () => {
  phone.value = false
  h = await setupImportHarness()
})
afterEach(() => teardownImportHarness(h))

/** The header, the list and the bar, as the page shows the review. */
const Page = defineComponent({
  setup() {
    const store = useImportStore()
    return () =>
      store.review === null
        ? null
        : vh('div', [
            vh(ReviewHeader, { review: store.review, files: store.files }),
            vh(ReviewList, { review: store.review }),
            vh(ImportActionBar, { review: store.review }),
          ])
  },
})

const bar = () => document.querySelector<HTMLElement>('[data-action-bar]')!
const rowOf = (ref: string) =>
  document.querySelector<HTMLElement>(`[data-review-line][data-ref="${ref}"]`)
/** The button named `text` (its text or aria-label) in `root`, the topmost dialog, or the page. */
function buttonNamed(text: string, root?: Element): HTMLButtonElement {
  const dialogs = document.querySelectorAll('[role=dialog]')
  const scope = root ?? dialogs[dialogs.length - 1] ?? document
  const found = [...scope.querySelectorAll('button')].find(
    (b) => b.textContent?.trim() === text || b.getAttribute('aria-label') === text,
  )
  if (!found) throw new Error(`no button "${text}"`)
  return found
}
async function click(el: HTMLElement): Promise<void> {
  h.tick()
  el.click()
  await settle()
}
const dialogText = () => {
  const dialogs = document.querySelectorAll('[role=dialog]')
  return (dialogs[dialogs.length - 1]?.textContent ?? '').replace(/\s+/g, ' ')
}

/** The month with only `refs` ticked. */
async function monthWith(pick: (m: ImportHarnessMonth) => string[]): Promise<ImportHarnessMonth> {
  const m = await h.month()
  h.tick()
  await h.store.setTicked(
    h.store.review!.lines.flatMap((l) => l.refs),
    false,
  )
  h.tick()
  await h.store.setTicked(pick(m), true)
  return m
}

/** Three taxi rides of idbank AMD on one evening, staged beside the month. */
async function taxis(): Promise<string[]> {
  const ride = (at: string, amount: string) =>
    row({
      Description: 'Yandex Taxi',
      Currency: 'AMD',
      'Started Date': at,
      'Completed Date': at,
      Amount: amount,
    })
  const file = await h.drop(
    csv(
      ride('2026-11-12 20:00:00', '-2000.00'),
      ride('2026-11-12 20:00:05', '-1500.00'),
      ride('2026-11-12 20:00:09', '-2000.00'),
    ),
    'amd.csv',
  )
  h.tick()
  await h.store.answerPart(file.id, 'revolut-csv|Current|AMD|', { account_id: h.ids.idbank })
  return [0, 1, 2].map((i) => `${file.id}:${i}`)
}

describe('ImportActionBar', () => {
  it('Import all as is asks with the counts first', async () => {
    await h.month()
    await h.mount(Page)
    expect(bar().textContent!.replace(/\s+/g, ' ')).toContain(
      '“Import all as is” takes the 4 lines that are complete and don’t wait; the 4 that wait stay here unless ticked',
    )
    const importAll = vi.spyOn(h.store, 'importAllAsIs')
    await click(buttonNamed('Import all as is', bar()))
    // nahkauf lacks a category, RevPayment an account: the question says what is missing.
    expect(dialogText()).toContain(
      'Import 4 lines as they are? 4 lines that wait stay here unless ticked; 2 of them lack a category or an account and stay until it is given.',
    )
    await click(buttonNamed('Cancel'))
    expect(importAll).not.toHaveBeenCalled()
    await click(buttonNamed('Import all as is', bar()))
    await click(buttonNamed('Import 4 lines'))
    expect(importAll).toHaveBeenCalledOnce()
    // Lidl and Yerevan City, the pocket move, and Rewe added to Pavel's row.
    expect(h.store.result).toMatchObject({ created: 2, pairs: 1, added: 1 })
  })

  it('a failed Import all as is closes its question and says why in the bar, as a refusal', async () => {
    await h.month()
    await h.mount(Page)
    vi.spyOn(h.store, 'importAllAsIs').mockRejectedValue(new Error('the disk is full'))
    await click(buttonNamed('Import all as is', bar()))
    expect(dialogText()).toContain('Import 4 lines as they are?')
    await click(buttonNamed('Import 4 lines'))
    // The one refusal pattern (FormRefusal), in the bar: not hidden behind the question's mask.
    const failure = bar().querySelector('[data-refusal][data-failure]')!
    expect(failure.textContent).toContain('the disk is full')
    expect(failure.getAttribute('role')).toBe('alert')
    await vi.waitFor(() => expect(document.querySelector('[role=dialog]')).toBeNull())
  })

  it('Import all as is is disabled when there is nothing for it to take', async () => {
    const file = await h.drop(csv(cardPayment('Lidl', '2026-11-03 18:41:07', '-12.34')), 'one.csv')
    h.tick()
    await h.store.answerPart(file.id, CURRENT_PART, { account_id: h.ids.revolut })
    await h.mount(Page)
    expect(h.store.allAsIsCounts.total).toBe(0)
    expect(buttonNamed('Import all as is', bar()).disabled).toBe(true)
    phone.value = true
    await settle()
    await click(buttonNamed('More actions', bar()))
    const item = [...document.querySelectorAll('[role=menuitem]')].find((e) =>
      e.textContent!.includes('Import all as is'),
    )!
    expect(item.getAttribute('data-p-disabled')).toBe('true')
  })

  it('Import selected imports the ticked lines and shows the result', async () => {
    const m = await monthWith((m) => [m.refs.lidl])
    const w = await h.mount(ImportView, { stubs: { TransactionDialog: true } })
    // The page opens on the start screen while a review is in progress.
    await click(buttonNamed('Continue the review'))
    expect(bar().textContent).toContain('1 selected')
    expect(bar().textContent).toContain('1 new')
    await click(buttonNamed('Import selected', bar()))
    expect(h.store.result).toMatchObject({ created: 1, lines: 1 })
    expect(w.find('[data-import-result]').exists()).toBe(true)
    expect(pageText()).toContain('1 new transaction')
    expect(h.store.staged.map((l) => l.ref)).not.toContain(m.refs.lidl)
  })

  it('Ignore selected moves the lines to Seen before as Ignored earlier', async () => {
    const m = await monthWith((m) => [m.refs.lidl])
    await h.mount(Page)
    const before = h.store.undoStamp
    await click(buttonNamed('Ignore selected', bar()))
    expect(h.store.undoStamp).not.toBe(before)
    // The line stays in the review, unticked, under Seen before as ignored earlier.
    expect(h.lineOf(m.refs.lidl).ticked).toBe(false)
    const seen = document.querySelector<HTMLElement>('[data-review-group="seen"]')!
    await click(buttonNamed('Unfold', seen))
    const ignored = rowOf(m.refs.lidl)!
    expect(seen.contains(ignored)).toBe(true)
    expect(ignored.textContent).toContain('Ignored earlier')
    // Another export with the same line merges into it: Seen before still holds one Lidl.
    const later = await h.drop(
      csv(
        cardPayment('Lidl', '2026-11-03 18:41:07', '-12.34', { Balance: '926.47' }),
        cardPayment('Edeka', '2026-11-20 10:00:00', '-3.10', { Balance: '923.37' }),
      ),
      'later.csv',
    )
    h.tick()
    await h.store.answerPart(later.id, CURRENT_PART, { account_id: h.ids.revolut })
    expect(seen.querySelectorAll('[data-review-line]')).toHaveLength(1)
    expect(rowOf(m.refs.lidl)!.textContent).toContain('Ignored earlier')
    expect(rowOf(`${later.id}:1`)).not.toBeNull()
  })

  it('Ignore selected twice on the same lines offers no new Undo', async () => {
    const m = await monthWith((m) => [m.refs.lidl])
    await pageOnReview()
    await click(buttonNamed('Ignore selected', bar()))
    const first = h.store.undoStamp
    expect(corner()!.textContent).toContain('Ignored 1 line')
    // Tick the ignored line again: it was ignored already, so nothing new is recorded.
    const seen = document.querySelector<HTMLElement>('[data-review-group="seen"]')!
    await click(buttonNamed('Unfold', seen))
    h.tick()
    await h.store.setTicked([m.refs.lidl], true)
    await settle()
    // The first toast is still the Undo of the first Ignore; a second Ignore adds none of its own.
    await click(buttonNamed('Ignore selected', bar()))
    expect(h.store.undoStamp).toBe(first)
    expect(document.querySelectorAll('[data-undo-corner]')).toHaveLength(1)
    expect(h.lineOf(m.refs.lidl).ticked).toBe(false)
  })

  // The Undo toast has one corner, the page's (ImportView), above the bar.
  const corner = () => document.querySelector<HTMLElement>('[data-undo-corner]')
  const pageOnReview = async () => {
    const w = await h.mount(ImportView, { stubs: { TransactionDialog: true } })
    await click(buttonNamed('Continue the review'))
    return w
  }

  it('Ignore selected offers Undo while it is the last import, and Undo brings the lines back', async () => {
    const m = await monthWith((m) => [m.refs.lidl, m.refs.yerevan])
    await pageOnReview()
    await click(buttonNamed('Ignore selected', bar()))
    const stamp = h.store.undoStamp!
    const undo = vi.spyOn(h.store, 'undoLast')
    expect(document.querySelectorAll('[data-undo-corner]')).toHaveLength(1)
    expect(corner()!.textContent).toContain('Ignored 2 lines')
    await click(buttonNamed('Undo', corner()!))
    expect(undo).toHaveBeenCalledWith(stamp)
    expect(rowOf(m.refs.lidl)).not.toBeNull()
    expect(corner()).toBeNull()
  })

  it('an Ignore that takes the only line keeps the review and still offers Undo', async () => {
    const file = await h.drop(csv(cardPayment('Lidl', '2026-11-03 18:41:07', '-12.34')), 'one.csv')
    h.tick()
    await h.store.answerPart(file.id, CURRENT_PART, { account_id: h.ids.revolut })
    h.tick()
    await h.store.setTicked([`${file.id}:0`], true)
    const w = await pageOnReview()
    await click(buttonNamed('Ignore selected', bar()))
    // The line is under Seen before, so the review is still there, with its bar and the toast.
    expect(h.store.phase).toBe('review')
    expect(w.find('[data-action-bar]').exists()).toBe(true)
    expect(corner()!.textContent).toContain('Ignored 1 line')
    await click(buttonNamed('Undo', corner()!))
    expect(h.lineOf(`${file.id}:0`).group).not.toBe('seen')
    expect(corner()).toBeNull()
  })

  it('the toast corner sits above the bar by the bar’s height', async () => {
    const real = globalThis.ResizeObserver
    globalThis.ResizeObserver = class {
      constructor(private cb: () => void) {}
      observe() {
        this.cb()
      }
      disconnect() {}
      unobserve() {}
    } as unknown as typeof ResizeObserver
    const height = vi
      .spyOn(HTMLElement.prototype, 'offsetHeight', 'get')
      .mockImplementation(function (this: HTMLElement) {
        return this.hasAttribute('data-action-bar') ? 96 : 0
      })
    try {
      await monthWith((m) => [m.refs.lidl, m.refs.yerevan])
      await pageOnReview()
      await click(buttonNamed('Ignore selected', bar()))
      expect(corner()!.style.bottom).toContain('96px')
    } finally {
      height.mockRestore()
      globalThis.ResizeObserver = real
    }
  })

  it('Ignore selected’s Undo goes once another import is the last one', async () => {
    const m = await monthWith((m) => [m.refs.lidl])
    await pageOnReview()
    await click(buttonNamed('Ignore selected', bar()))
    expect(corner()).not.toBeNull()
    h.tick()
    await h.store.setTicked([m.refs.yerevan], true)
    h.tick()
    await h.store.saveNow(m.refs.yerevan, h.editOf(h.lineOf(m.refs.yerevan), h.ids.groceries), {
      always: false,
    })
    await settle()
    expect(corner()).toBeNull()
  })

  it('Combine into one makes three taxi lines one row, and Split up undoes it', async () => {
    await h.month()
    const rides = await taxis()
    h.tick()
    await h.store.setTicked(
      h.store.review!.lines.flatMap((l) => l.refs),
      false,
    )
    h.tick()
    await h.store.setTicked(rides, true)
    await h.mount(Page)
    await click(buttonNamed('Combine into one', bar()))
    const line = h.lineOf(rides[0]!)
    expect(line.refs).toEqual(rides)
    expect(line.preview?.amount__from).toEqual({ value: 550000, scale: 2, currency: 'AMD' })
    const combined = rowOf(line.ref)!
    expect(combined.textContent).toContain('3 lines combined')
    expect(rowOf(rides[1]!)).toBeNull()
    await click(buttonNamed('Split up', combined))
    expect(h.lineOf(rides[1]!).refs).toEqual([rides[1]])
    expect(rowOf(rides[1]!)).not.toBeNull()
  })

  it('Combine into one and Pick one of my rows wait for lines of one account', async () => {
    const m = await h.month()
    const rides = await taxis()
    h.tick()
    await h.store.setTicked(
      h.store.review!.lines.flatMap((l) => l.refs),
      false,
    )
    h.tick()
    await h.store.setTicked([rides[0]!, m.refs.lidl], true)
    await h.mount(Page)
    for (const name of ['Combine into one', 'Pick one of my rows…']) {
      const b = buttonNamed(name, bar())
      expect(b.disabled).toBe(true)
      expect(b.closest('[title]')!.getAttribute('title')).toBe('Select lines of one account')
    }
  })

  it('Pick one of my rows for a selection adds them all to the row picked', async () => {
    const m = await monthWith((m) => [m.refs.nahkauf, m.refs.lidlFar])
    const RowPicker = defineComponent({
      props: { refs: { type: Array, required: true } },
      emits: ['picked', 'close'],
      setup(props, { emit }) {
        return () =>
          vh(
            'button',
            {
              'data-stub-pick': (props.refs as string[]).join(' '),
              onClick: () => emit('picked', m.rows.lidl.id),
            },
            'Use this row',
          )
      },
    })
    await h.mount(Page, { stubs: { RowPicker } })
    await click(buttonNamed('Pick one of my rows…', bar()))
    const stub = document.querySelector<HTMLElement>('[data-stub-pick]')!
    expect(stub.dataset.stubPick).toBe(`${m.refs.nahkauf} ${m.refs.lidlFar}`)
    await click(stub)
    const line = h.lineOf(m.refs.nahkauf)
    expect(line.refs).toEqual([m.refs.nahkauf, m.refs.lidlFar])
    expect(line.proposal).toMatchObject({ action: 'add', transaction_id: m.rows.lidl.id })
    expect(document.querySelector('[data-stub-pick]')).toBeNull()
  })

  /** The staged choices, as the store keeps them: what a refused pick must leave alone. */
  const choicesNow = () => JSON.stringify(h.store.staged.map((l) => [l.ref, l.choice]))
  const PickerStub = (m: ImportHarnessMonth) =>
    defineComponent({
      props: { refs: { type: Array, required: true } },
      emits: ['picked', 'close'],
      setup(_, { emit }) {
        return () =>
          vh(
            'button',
            { 'data-stub-pick': '', onClick: () => emit('picked', m.rows.lidl.id) },
            'Use this row',
          )
      },
    })

  it('a pick the review refuses leaves the lines as they were, not combined, and says why', async () => {
    const m = await monthWith((m) => [m.refs.nahkauf, m.refs.lidlFar])
    await h.mount(Page, { stubs: { RowPicker: PickerStub(m) } })
    const before = choicesNow()
    vi.spyOn(h.store, 'decide').mockRejectedValue(
      new DecisionRefusedError(m.refs.nahkauf, 'The row you chose is taken by another line.'),
    )
    await click(buttonNamed('Pick one of my rows…', bar()))
    await click(document.querySelector<HTMLElement>('[data-stub-pick]')!)
    expect(choicesNow()).toBe(before)
    expect(h.lineOf(m.refs.nahkauf).refs).toEqual([m.refs.nahkauf])
    const failure = bar().querySelector('[data-refusal][data-failure]')!
    expect(failure.textContent).toContain('The row you chose is taken by another line.')
  })

  it('a pick another line holds names that line, and leaves the lines as they were', async () => {
    const m = await monthWith((m) => [m.refs.nahkauf, m.refs.lidlFar])
    await h.mount(Page, { stubs: { RowPicker: PickerStub(m) } })
    const before = choicesNow()
    vi.spyOn(h.store, 'decide').mockRejectedValue(
      new RowTakenTwiceError(m.rows.lidl.id as UUID, [m.refs.rewe]),
    )
    await click(buttonNamed('Pick one of my rows…', bar()))
    await click(document.querySelector<HTMLElement>('[data-stub-pick]')!)
    expect(choicesNow()).toBe(before)
    expect(bar().querySelector('[data-refusal][data-failure]')!.textContent).toBe(
      'Your row is taken by the line "REWE.de" of 1 Nov: decide that line otherwise first.',
    )
  })

  it('the real picker refuses a row another line holds before the bar combines anything', async () => {
    const m = await monthWith((m) => [m.refs.nahkauf, m.refs.lidlFar])
    await h.mount(Page)
    const before = choicesNow()
    await click(buttonNamed('Pick one of my rows…', bar()))
    const picker = document.querySelector('[role=dialog]')!
    // The picker is the one dialog: no dialog of the bar's around it.
    expect(document.querySelectorAll('[role=dialog]')).toHaveLength(1)
    const row = picker.querySelector(`[data-pick-row="${m.rows.rewe.id}"]`)!
    await click(row.querySelector<HTMLElement>('[data-row-button]')!)
    expect(picker.querySelector('[data-refusal]')!.textContent).toContain('REWE.de')
    const use = [...picker.querySelectorAll('button')].find(
      (b) => b.textContent?.trim() === 'Use this row',
    )!
    expect(use.disabled).toBe(true)
    use.click()
    await settle()
    expect(choicesNow()).toBe(before)
    expect(h.lineOf(m.refs.nahkauf).refs).toEqual([m.refs.nahkauf])
    expect(bar().querySelector('[data-failure]')).toBeNull()
  })

  it('Discard asks, then empties the review', async () => {
    await h.month()
    const w = await h.mount(Page)
    const header = document.querySelector<HTMLElement>('[data-review-header]')!
    await click(buttonNamed('Discard', header))
    expect(dialogText()).toContain(
      'Discard this review? Nothing is recorded, and a later import offers these lines again. The files not imported leave this device too; download any you have no other copy of first.',
    )
    await click(buttonNamed('Discard'))
    expect(h.store.files).toEqual([])
    expect(h.store.review!.lines).toEqual([])
    expect(w.findComponent(ReviewHeader).emitted('discarded')).toHaveLength(1)
  })

  it('the secondary actions are outlined Buttons', async () => {
    await monthWith((m) => [m.refs.lidl, m.refs.yerevan])
    await h.mount(Page)
    const header = document.querySelector<HTMLElement>('[data-review-header]')!
    const outlined = (b: HTMLButtonElement) => b.classList.contains('p-button-outlined')
    for (const name of [
      'Ignore selected',
      'Import all as is',
      'Combine into one',
      'Pick one of my rows…',
    ])
      expect(outlined(buttonNamed(name, bar()))).toBe(true)
    expect(outlined(buttonNamed('Discard', header))).toBe(true)
    expect(outlined(buttonNamed('Import selected', bar()))).toBe(false)
  })

  it('STAGE-08.17 Import is blocked while a needed question is unanswered, naming it', async () => {
    // The fee category is not answered, and a ticked line has a fee.
    const rule = h.store.rules.find((r) => r.pattern.type === 'fee')!
    h.tick()
    await h.store.removeRule(rule.id)
    // The Bakery line's category: an expense with none would wait for it (STAGE-08.19).
    h.tick()
    await h.store.saveRule({
      source: null,
      account_id: null,
      pattern: { type: 'text', text: 'Bakery', prefix: false, kind: null, sign: null },
      outcome: { category_id: h.ids.groceries },
    })
    const file = await h.drop(
      csv(
        cardPayment('Corner Shop', '2026-11-07 18:30:20', '-14.78', { Fee: '0.15' }),
        cardPayment('Bakery', '2026-11-08 08:00:00', '-3.20'),
      ),
    )
    h.tick()
    await h.store.answerPart(file.id, CURRENT_PART, { account_id: h.ids.revolut })
    expect(h.store.prompts).toEqual([{ kind: 'fee' }])
    await h.mount(Page)
    const importSelected = () => buttonNamed('Import selected', bar())
    const importAll = () => buttonNamed('Import all as is', bar())
    // A ticked line that needs no answer: Import goes ahead.
    h.tick()
    await h.store.setTicked([`${file.id}:1`], true)
    await settle()
    expect(importSelected().disabled).toBe(false)
    expect(bar().querySelector('[data-blocked]')).toBeNull()
    h.tick()
    await h.store.setTicked([`${file.id}:0`], true)
    await settle()
    expect(importSelected().disabled).toBe(true)
    // Import all as is no longer takes the fee line (STAGE-08.17): it goes on with the Bakery line.
    expect(importAll().disabled).toBe(false)
    expect(bar().textContent).toContain('Answer the fee question first')
    expect(importSelected().closest('[title]')!.getAttribute('title')).toBe(
      'Answer the fee question first',
    )
  })

  it('a refused Import names the lines given one row twice', async () => {
    const m = await h.month()
    vi.spyOn(h.store, 'importSelected').mockImplementation(async () => {
      h.store.takenTwice = {
        transaction_id: m.rows.lidl.id as UUID,
        refs: [m.refs.lidlFar, m.refs.nahkauf],
      }
      throw new RowTakenTwiceError(m.rows.lidl.id, [m.refs.lidlFar, m.refs.nahkauf])
    })
    await h.mount(Page)
    await click(buttonNamed('Import selected', bar()))
    const text = bar().textContent!.replace(/\s+/g, ' ')
    expect(text).toContain('Two lines are given the same row of yours: Lidl and nahkauf.')
    expect(text).not.toContain(m.refs.lidlFar)
    expect(text).not.toContain(m.rows.lidl.id)
  })

  it('shows a failed Import’s error in the bar', async () => {
    const m = await h.month()
    // Left from an Import refused before: a later failure is not worded as that one.
    h.store.takenTwice = { transaction_id: m.rows.lidl.id, refs: [m.refs.lidlFar, m.refs.nahkauf] }
    vi.spyOn(h.store, 'importSelected').mockImplementation(async () => {
      h.store.error = 'Nothing was imported: the disk is full'
      throw new Error('the disk is full')
    })
    await h.mount(Page)
    await click(buttonNamed('Import selected', bar()))
    expect(bar().textContent).toContain('Nothing was imported: the disk is full')
    expect(bar().textContent).not.toContain('given the same row')
  })

  it('the phone’s bar holds the count, ⋯ and Import <n>', async () => {
    phone.value = true
    await monthWith((m) => [m.refs.lidl, m.refs.yerevan])
    await h.mount(Page)
    expect(bar().textContent).toContain('2 selected')
    expect(() => buttonNamed('Import selected', bar())).toThrow()
    const importN = buttonNamed('Import 2', bar())
    expect(importN.classList.contains('p-button-outlined')).toBe(false)
    await click(buttonNamed('More actions', bar()))
    const items = [...document.querySelectorAll('.p-menu [role=menuitem]')].map((e) =>
      e.textContent!.trim(),
    )
    expect(items).toEqual(
      expect.arrayContaining(['Import all as is', 'Ignore selected', 'Discard']),
    )
  })
})

describe('ImportActionBar: ticked lines that lack a category (MTKR-291)', () => {
  it('STAGE-08.20 STAGE-08.19 Import selected waits, saying what they lack, while every ticked line lacks something', async () => {
    const m = await h.month()
    h.tick()
    await h.store.setTicked(
      h.store.review!.lines.map((l) => l.ref),
      false,
    )
    h.tick()
    await h.store.setTicked([m.refs.nahkauf], true)
    await h.mount(Page)
    const importSelected = () => buttonNamed('Import selected', bar())
    expect(bar().querySelector('[data-selected-count]')!.textContent).toBe('1 selected')
    expect(importSelected().disabled).toBe(true)
    expect(importSelected().closest('[title]')!.getAttribute('title')).toBe(
      'The ticked line still lacks a category',
    )
    expect(bar().querySelector('[data-blocked]')!.textContent).toContain(
      'The ticked line still lacks a category',
    )
    // With a line that lacks nothing ticked too, Import goes ahead: that line goes in.
    h.tick()
    await h.store.setTicked([m.refs.lidl], true)
    await settle()
    expect(importSelected().disabled).toBe(false)
    expect(bar().querySelector('[data-blocked]')).toBeNull()
  })

  it('STAGE-08.20 the phone’s Import <n> waits the same way, its title saying what the ticked line lacks', async () => {
    phone.value = true
    await monthWith((m) => [m.refs.nahkauf])
    await h.mount(Page)
    const importN = buttonNamed('Import 1', bar())
    expect(importN.disabled).toBe(true)
    expect(importN.closest('[title]')!.getAttribute('title')).toBe(
      'The ticked line still lacks a category',
    )
  })
})

describe('ImportActionBar: the bulk edit (MTKR-350)', () => {
  it('STAGE-02.7 Edit selected opens the four fields as Unchanged, with no amount or time, and Apply waits for one', async () => {
    await monthWith((m) => [m.refs.lidl, m.refs.nahkauf])
    const wrapper = await h.mount(Page)
    await click(buttonNamed('Edit selected…', bar()))
    const text = dialogText()
    for (const name of ['Account from', 'Account to', 'Merchant', 'Category']) expect(text).toContain(name)
    expect(text).toContain('Unchanged')
    expect(text).not.toMatch(/Amount|Time|When/)
    expect(buttonNamed('Apply').disabled).toBe(true)
    // Cancel changes nothing.
    await click(buttonNamed('Cancel'))
    expect(wrapper.findComponent(BulkEditDialog).exists()).toBe(false)
  })

  it('STAGE-02.7 a field given goes back to Unchanged by its own button, in each picker', async () => {
    await monthWith((m) => [m.refs.lidl])
    const wrapper = await h.mount(Page)
    await click(buttonNamed('Edit selected…', bar()))
    const dialog = wrapper.findComponent(BulkEditDialog)
    const pickers = dialog.findAllComponents(TagPicker)
    const clear = (name: string) => buttonNamed(`Back to Unchanged for ${name}`)
    expect(clear('Category').classList.contains('invisible')).toBe(true)
    for (const [i, name, id] of [
      [0, 'Merchant', h.ids.rewe],
      [1, 'Category', h.ids.household],
    ] as const) {
      pickers[i]!.vm.$emit('update:modelValue', id)
      await settle()
      expect(buttonNamed('Apply').disabled).toBe(false)
      await click(clear(name))
      expect(buttonNamed('Apply').disabled).toBe(true)
      expect(clear(name).classList.contains('invisible')).toBe(true)
    }
    const accounts = dialog.findAllComponents(AccountPicker)
    for (const [i, name] of [[0, 'Account from'], [1, 'Account to']] as const) {
      accounts[i]!.vm.$emit('update:modelValue', h.ids.holiday)
      await settle()
      expect(buttonNamed('Apply').disabled).toBe(false)
      await click(clear(name))
      expect(buttonNamed('Apply').disabled).toBe(true)
    }
  })

  it('STAGE-02.7 the phone’s ⋯ menu lists Edit selected', async () => {
    phone.value = true
    await monthWith((m) => [m.refs.lidl])
    await h.mount(Page)
    await click(buttonNamed('More actions', bar()))
    const items = [...document.querySelectorAll('.p-menu [role=menuitem]')].map((e) =>
      e.textContent!.trim(),
    )
    expect(items).toContain('Edit selected…')
  })

  it('STAGE-02.8 STAGE-02.10 Apply changes the lines that take it and the bar counts the one left as it was', async () => {
    const m = await monthWith((x) => [x.refs.lidl, x.refs.nahkauf, x.refs.pocketOut])
    const wrapper = await h.mount(Page)
    await click(buttonNamed('Edit selected…', bar()))
    const dialog = wrapper.findComponent(BulkEditDialog)
    const category = dialog.findAllComponents(TagPicker).find((p) => p.props('kind') === 'category')!
    category.vm.$emit('update:modelValue', h.ids.household)
    await settle()
    await click(buttonNamed('Apply'))
    expect(wrapper.findComponent(BulkEditDialog).exists()).toBe(false)
    const note = bar().querySelector('[data-bulk-note]')!.textContent!
    expect(note).toContain('Changed 2 lines.')
    expect(note).toContain('1 line left as it was')
    expect(note).toContain('not a new transaction of its own')
    await h.store.settled()
    for (const ref of [m.refs.lidl, m.refs.nahkauf]) {
      const input = (h.lineOf(ref).proposal as { input: { categories: { category_id: string }[] } }).input
      expect(input.categories.map((c) => c.category_id)).toEqual([h.ids.household])
    }
  })
})
