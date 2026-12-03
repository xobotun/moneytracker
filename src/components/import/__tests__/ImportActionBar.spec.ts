import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { defineComponent, h as vh } from 'vue'
import { pageText, settle } from '@/components/tags/__tests__/dom'
import type { UUID } from '@/db/uuid'
import { csv, row } from '@/import/__tests__/csvFixtures'
import { RowTakenTwiceError } from '@/import/commitPlan'
import { useImportStore } from '@/stores/importReview'
import ImportView from '@/views/ImportView.vue'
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
      'Import 4 lines as they are? 4 lines that wait, 2 of them missing a category or an account, stay here unless ticked.',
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
    // The line leaves the review, recorded as ignored; an Undo follows.
    expect(rowOf(m.refs.lidl)).toBeNull()
    expect(h.store.undoStamp).not.toBe(before)
    // Another export with the same line: it shows under Seen before, as ignored earlier.
    const later = await h.drop(
      csv(
        cardPayment('Lidl', '2026-11-03 18:41:07', '-12.34', { Balance: '926.47' }),
        cardPayment('Edeka', '2026-11-20 10:00:00', '-3.10', { Balance: '923.37' }),
      ),
      'later.csv',
    )
    h.tick()
    await h.store.answerPart(later.id, CURRENT_PART, { account_id: h.ids.revolut })
    const seen = document.querySelector<HTMLElement>('[data-review-group="seen"]')!
    await click(buttonNamed('Unfold', seen))
    const again = rowOf(`${later.id}:0`)!
    expect(seen.contains(again)).toBe(true)
    expect(again.textContent).toContain('Ignored earlier')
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

  it('an Ignore that takes the last lines still offers Undo, and Undo brings the line back', async () => {
    const file = await h.drop(csv(cardPayment('Lidl', '2026-11-03 18:41:07', '-12.34')), 'one.csv')
    h.tick()
    await h.store.answerPart(file.id, CURRENT_PART, { account_id: h.ids.revolut })
    h.tick()
    await h.store.setTicked([`${file.id}:0`], true)
    const w = await pageOnReview()
    await click(buttonNamed('Ignore selected', bar()))
    // The review is empty: the page is back on its start screen, the bar gone, the toast not.
    expect(h.store.phase).toBe('empty')
    expect(w.find('[data-action-bar]').exists()).toBe(false)
    expect(corner()!.textContent).toContain('Ignored 1 line')
    await click(buttonNamed('Undo', corner()!))
    expect(h.store.review!.lines.map((l) => l.ref)).toContain(`${file.id}:0`)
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
      applyToOthers: false,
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

  it('Import is blocked while a needed question is unanswered, naming it', async () => {
    // The fee category is not answered, and a ticked line has a fee.
    const rule = h.store.rules.find((r) => r.pattern.type === 'fee')!
    h.tick()
    await h.store.removeRule(rule.id)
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
    expect(importAll().disabled).toBe(true)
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
