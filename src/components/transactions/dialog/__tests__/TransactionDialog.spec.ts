import { describe, it, expect, beforeAll, beforeEach, afterEach, vi } from 'vitest'
import { defineComponent, h, nextTick, ref } from 'vue'
import { mount, type VueWrapper } from '@vue/test-utils'
import { createPinia, setActivePinia, type Pinia } from 'pinia'
import PrimeVue from 'primevue/config'
import Aura from '@primevue/themes/aura'
import {
  button,
  choose,
  input,
  pageText,
  settle,
  stubBrowser,
} from '@/components/tags/__tests__/dom'
import type { Database } from '@/db/Database'
import {
  localMoment,
  momentFromWall,
  momentFromWallSeconds,
  wallOf,
  type LocalMoment,
} from '@/db/LocalMoment'
import { moneyAmount, zeroMoney } from '@/db/MoneyAmount'
import { AccountsRepository } from '@/db/repositories/AccountsRepository'
import { AccountGroupingsRepository } from '@/db/repositories/AccountGroupingsRepository'
import { AppliedRatesRepository } from '@/db/repositories/AppliedRatesRepository'
import { SettingsRepository } from '@/db/repositories/SettingsRepository'
import { TagDetailsRepository, noDetails } from '@/db/repositories/TagDetailsRepository'
import { TagsRepository } from '@/db/repositories/TagsRepository'
import {
  TransactionsRepository,
  type TransactionCreateInput,
} from '@/db/repositories/TransactionsRepository'
import type { ShortId } from '@/db/shortId'
import type { TagDetailValues, TagKind } from '@/db/types'
import { newId, type UUID } from '@/db/uuid'
import { deviceZone, formatDayHeader, setDateTimeDisplay } from '@/format/date'
import { primeIcon } from '@/icons/sets'
import { useLayoutStore } from '@/stores/layout'
import { useTagsStore } from '@/stores/tags'
import { LayoutKeys } from '@/stores/layout-types'
import { todayLocal } from '@/money/dates'
import { DERIVED_CLASS } from '@/components/derived'
import { newMigratedDb } from '@/sync/__tests__/helpers'
import { otherZone } from '@/test-utils/zones'
import { timeInputText } from '@/transactions/entryInput'
// The kind the dialog reports: a transaction's, or Correction (MTKR-313).
import type { DialogKind as TransactionKind, UrlDialogTarget } from '@/transactions/dialogUrl'
import type { KeptEdit } from '@/import/types'
import type { KeepAlso } from '@/stores/importReview'
import type { ImportDialogLine, DialogTarget } from '@/views/useTransactionDialog'
import { installSelectEscape } from '@/composables/selectEscape'
import { hasUnsavedWork } from '@/components/useDiscardGuard'
import TransactionDialog from '../TransactionDialog.vue'

// Real stores and repositories over an in-memory database; the rate service
// never answers (one currency needs no rate). jsdom has no geolocation, so a
// new expense's position is "unavailable" at once.
let transactionsRepo: TransactionsRepository
let accountsRepo: AccountsRepository
let groupingsRepo: AccountGroupingsRepository
let tagsRepo: TagsRepository
let detailsRepo: TagDetailsRepository
let settingsRepo: SettingsRepository
let appliedRepo: AppliedRatesRepository
const rateService = { ensure: vi.fn(() => new Promise<number>(() => {})) }
vi.mock('@/db/init', () => ({
  getTransactionsRepository: () => transactionsRepo,
  getAccountsRepository: () => accountsRepo,
  getAccountGroupingsRepository: () => groupingsRepo,
  getTagsRepository: () => tagsRepo,
  getTagDetailsRepository: () => detailsRepo,
  getSettingsRepository: () => settingsRepo,
  getAppliedRatesRepository: () => appliedRepo,
  getRateService: () => rateService,
}))

const eur = (cents: number) => moneyAmount(cents, 2, 'EUR')

const FILE_ID = '0192f3c0-0000-7000-8000-0000000000aa' as UUID
vi.mock('@/components/import/PdfCrop.vue', async () => {
  const { defineComponent: define, h: render } = await import('vue')
  return {
    default: define({
      props: ['fileId', 'area', 'alt'],
      setup: (props: { fileId: string; alt: string }) => () =>
        render('div', {
          'data-pdf-crop-stub': '',
          'data-file': props.fileId,
          'data-alt': props.alt,
        }),
    }),
  }
})

// Ticking "Create merchant" awaits a lazy `import('@/stores/importReview')`; its first load on a
// busy machine outlasted the 1 s `vi.waitFor` that follows the click. Load it before any test.
beforeAll(async () => {
  await import('@/stores/importReview')
}, 60_000)

describe('TransactionDialog on the PC', () => {
  let db: Database
  let pinia: Pinia
  let wrapper: VueWrapper | null = null
  const target = ref<DialogTarget | UrlDialogTarget | null>(null)
  const dialog = ref<{ hasChanges: boolean; askDiscard(): void } | null>(null)
  const refusal = ref<string | null>(null)
  const events = {
    close: 0,
    deleted: [] as UUID[],
    kind: [] as TransactionKind[],
    kept: [] as [string, KeptEdit, KeepAlso][],
    savedNow: [] as [string, KeptEdit | null, KeepAlso][],
  }
  let revolut: ShortId
  let cash: ShortId
  let groceries: ShortId

  const tag = async (kind: TagKind, name: string, details?: Partial<TagDetailValues>) =>
    (await tagsRepo.create({ kind, name, details: details && { ...noDetails(), ...details } })).id
  const account = async (name: string, currency: string) =>
    (
      await accountsRepo.create({
        name,
        balance: zeroMoney(currency),
        tags: [],
        colour: '#000000',
        icon: primeIcon('wallet'),
        grouping_id: null,
      })
    ).id
  const rows = () => transactionsRepo.list()

  beforeEach(async () => {
    pinia = createPinia()
    setActivePinia(pinia)
    stubBrowser()
    setDateTimeDisplay({ time: '24h', date: 'system' })
    db = await newMigratedDb()
    transactionsRepo = new TransactionsRepository(db)
    accountsRepo = new AccountsRepository(db)
    groupingsRepo = new AccountGroupingsRepository(db)
    tagsRepo = new TagsRepository(db)
    detailsRepo = new TagDetailsRepository(db)
    settingsRepo = new SettingsRepository(db)
    appliedRepo = new AppliedRatesRepository(db)

    revolut = await account('Revolut', 'EUR')
    cash = await account('Cash', 'EUR')
    groceries = await tag('category', 'Groceries')
    await tag('category', 'Drugstore')
    await tag('merchant', 'Rewe', { default_category_id: groceries })
    // The last account used on this device: a new expense fills it in.
    useLayoutStore().lastAccounts = { from: revolut, to: null }

    target.value = null
    events.close = 0
    events.deleted = []
    events.kind = []
    events.kept = []
    events.savedNow = []
    refusal.value = null
    const Host = defineComponent({
      setup: () => () =>
        h(TransactionDialog, {
          ref: dialog,
          target: target.value,
          listAccountId: null,
          refusal: refusal.value,
          // As the page does: the reason is cleared as each try starts.
          onKept: (r: string, e: KeptEdit, a: KeepAlso) => {
            refusal.value = null
            events.kept.push([r, e, a])
          },
          onSavedNow: (r: string, e: KeptEdit | null, a: KeepAlso) => {
            refusal.value = null
            events.savedNow.push([r, e, a])
          },
          onClose: () => events.close++,
          onDeleted: (id: UUID) => events.deleted.push(id),
          // As the page does (Task 10): the kind goes into the target.
          onKind: (kind: TransactionKind) => {
            events.kind.push(kind)
            target.value = { mode: 'new', kind }
          },
        }),
    })
    wrapper = mount(Host, {
      attachTo: document.body,
      global: { plugins: [pinia, [PrimeVue, { theme: { preset: Aura } }]] },
    })
  })

  afterEach(async () => {
    wrapper?.unmount()
    wrapper = null
    document.body.innerHTML = ''
    vi.unstubAllGlobals()
    setDateTimeDisplay({ time: 'system', date: 'system' })
    await db.close()
  })

  async function open(next: DialogTarget | UrlDialogTarget) {
    target.value = next
    await vi.waitFor(() => expect(input('transaction-amount')).not.toBeNull())
    await settle()
  }
  const openNew = (kind: TransactionKind = 'expense') => open({ mode: 'new', kind })

  /** Moves the focus as Tab would: the field left behind gets its blur. */
  async function focus(id: string) {
    input(id).focus()
    await settle()
  }
  /** Types into the focused-or-not field, as keystrokes do: an input event, no blur. */
  async function typeInto(id: string, text: string) {
    const field = input(id)
    field.value = text
    field.dispatchEvent(new Event('input', { bubbles: true }))
    await settle()
  }
  /** Presses a key in the focused element. */
  async function press(key: string, modifiers: { ctrlKey?: boolean; metaKey?: boolean } = {}) {
    const at = document.activeElement ?? document.body
    at.dispatchEvent(
      new KeyboardEvent('keydown', {
        key,
        code: key,
        bubbles: true,
        cancelable: true,
        ...modifiers,
      }),
    )
    await settle()
  }
  /** Picks `option` in the picker `id` by typing `query` and Enter. */
  async function pick(id: string, query: string) {
    await focus(id)
    await typeInto(id, query)
    await press('Enter')
  }
  /** The amount typed and left, the category picked: everything a new expense needs. */
  async function fillExpense(amount = '12,50') {
    await focus('transaction-amount')
    await typeInto('transaction-amount', amount)
    await pick('transaction-category', 'gro')
  }
  const reasonLine = () => document.getElementById('transaction-save-reason')
  /** The reason said under the field `id`; null when none is. */
  const reasonUnder = (id: string) =>
    document.getElementById(`${id}-error`)?.textContent?.trim() ?? null
  const dialogEl = () => document.querySelector<HTMLElement>('[role=dialog]')!
  const activeId = () => document.activeElement?.id

  // --- An imported line (page Task P6) -----------------------------------------------------------

  /** The line of the import's review a made-up statement would give: Revolut, a Groceries expense. */
  function importLine(over: Partial<ImportDialogLine> = {}): ImportDialogLine {
    const amount = eur(1199)
    return {
      ref: 'file:3',
      input: {
        account_id__from: revolut,
        account_id__to: null,
        amount__from: amount,
        amount__to: amount,
        transaction_at: localMoment('2026-11-05T12:00:07.000+01:00', 'Europe/Berlin'),
        transaction_at_source: 'bank',
        date_override: null,
        tags: [],
        categories: [{ category_id: groceries, amount__from: amount, amount__to: amount }],
        location_lat: null,
        location_lon: null,
        location_id: null,
      },
      newTags: [],
      stagedTags: [],
      hints: {},
      raw: 'CARD_PAYMENT · Current · nahkauf',
      textLabel: 'nahkauf',
      accountLabel: 'Revolut',
      newMerchant: null,
      ...over,
    }
  }
  const openImport = (line: ImportDialogLine = importLine()) => open({ mode: 'import', line })
  const click = async (label: string) => {
    button(label).click()
    await settle()
  }
  /** The page refused what was sent: the dialog stays and may send again. */
  const refused = async () => {
    refusal.value = `Could not keep the edit (${events.kept.length + events.savedNow.length}).`
    await settle()
  }

  it('an imported line opens titled Edit imported line with Keep for import and Save now', async () => {
    await openImport()
    expect(title().textContent?.trim()).toBe('Edit imported line')
    expect(title().classList).not.toContain('sr-only')
    // The account and the moment under the title, the bank's line under the fields.
    expect(title().nextElementSibling?.textContent?.trim()).toBe(
      `Revolut · ${formatDayHeader('2026-11-05', todayLocal())}, ${timeInputText('12:00')}`,
    )
    expect(dialogEl().querySelector('[data-raw-line]')?.textContent?.trim()).toBe(
      'CARD_PAYMENT · Current · nahkauf',
    )
    const footer = dialogEl().querySelector('.p-dialog-footer')!
    const labels = [...footer.querySelectorAll('button')].map((b) => b.textContent?.trim())
    expect(labels).toEqual(['Cancel', 'Keep for import', 'Save now'])
    expect(footer.textContent).toContain(
      '“Keep for import” waits for Import on the page; “Save now” imports this line at once',
    )
    expect(input('transaction-amount').value).toBe('11.99')
    expect(dialog.value!.hasChanges).toBe(false)
  })

  it('MLOVER-07.3 a MoneyLover line\'s dialog titles its line "MoneyLover\'s row" and offers no Always rule', async () => {
    await openImport(importLine({ rawTitle: "MoneyLover's row", noRule: true, raw: 'Note: Bus' }))
    expect(dialogEl().querySelector('[data-raw-title]')?.textContent?.trim()).toBe(
      "MoneyLover's row",
    )
    expect(dialogEl().querySelector('#import-always')).toBeNull()
    expect(dialogEl().querySelector('[data-always-box]')).toBeNull()
  })

  it('a bank line\'s dialog titles it "The bank\'s line" and offers the Always rule', async () => {
    await openImport()
    expect(dialogEl().querySelector('[data-raw-title]')?.textContent?.trim()).toBe(
      "The bank's line",
    )
    expect(dialogEl().querySelector('#import-always')).not.toBeNull()
  })

  it("shows the PDF crop under the bank's line, and none while Hide amounts is on", async () => {
    const crop = { fileId: FILE_ID, area: { page: 1, top: 700, bottom: 680 } }
    await openImport(importLine({ crop }))
    expect(dialogEl().querySelector('[data-pdf-crop-stub]')?.getAttribute('data-file')).toBe(
      FILE_ID,
    )
    expect(dialogEl().querySelector('[data-pdf-crop-stub]')?.getAttribute('data-alt')).toBe(
      'CARD_PAYMENT · Current · nahkauf',
    )
    await useLayoutStore().setHideAmounts(true)
    await settle()
    expect(dialogEl().querySelector('[data-pdf-crop-stub]')).toBeNull()
  })

  it('shows no crop for a line without a PDF', async () => {
    await openImport(importLine({ crop: null }))
    expect(dialogEl().querySelector('[data-pdf-crop-stub]')).toBeNull()
  })

  it('Keep for import writes no transaction and gives the edit back', async () => {
    const line = importLine()
    await openImport(line)
    await typeInto('transaction-note', 'bread') // an untouched line keeps nothing
    await click('Keep for import')
    expect(events.kept).toHaveLength(1)
    const [ref, edit, also] = events.kept[0]!
    expect(ref).toBe('file:3')
    // Nothing changed: the edit is the line's own transaction, its seconds and source included.
    expect(edit.input).toMatchObject(line.input)
    expect(edit.newTags).toEqual([])
    expect(also).toEqual({ always: false })
    expect(events.savedNow).toEqual([])
    await expect(rows()).resolves.toEqual([])
    // The page closes it; the dialog does not close itself on a Keep the page may refuse.
    expect(events.close).toBe(0)
  })

  it('Enter keeps the line, writing nothing', async () => {
    await openImport()
    await typeInto('transaction-note', 'bread') // an untouched line keeps nothing
    await focus('transaction-amount')
    await press('Enter')
    expect(events.kept).toHaveLength(1)
    expect(events.savedNow).toEqual([])
    await expect(rows()).resolves.toEqual([])
  })

  it('Save now gives the edit back for the page to import at once', async () => {
    await openImport()
    await typeInto('transaction-note', 'bread')
    await click('Save now')
    expect(events.kept).toEqual([])
    expect(events.savedNow).toHaveLength(1)
    expect(events.savedNow[0]![1]!.input.description__user).toBe('bread')
    await expect(rows()).resolves.toEqual([])
  })

  it('a typed time is stamped typed, a time left alone keeps the bank', async () => {
    await openImport()
    await focus('transaction-time')
    await typeInto('transaction-time', '13:40')
    await focus('transaction-note')
    await click('Keep for import')
    const { input: kept } = events.kept[0]![1]
    expect(wallOf(kept.transaction_at).time.slice(0, 5)).toBe('13:40')
    expect(kept.transaction_at_source).toBe('typed')
  })

  it('MATCH-14.18 says, faint, how many other lines of the text will follow the edit, only when some will', async () => {
    const asked: KeptEdit[] = []
    let n = 2
    await openImport(
      importLine({
        followers: (edit) => {
          asked.push(edit)
          return n
        },
      }),
    )
    const said = () => document.querySelector('[data-import-followers]')
    await vi.waitFor(() =>
      expect(said()?.textContent).toBe('2 other lines of this text will follow'),
    )
    expect(said()!.className).toContain('text-gray-500')
    // Counted from the edit the draft makes as it stands.
    expect(asked[asked.length - 1]!.input.categories[0]!.category_id).toBe(
      importLine().input.categories[0]!.category_id,
    )
    n = 1
    await typeInto('transaction-note', 'bread')
    await vi.waitFor(() =>
      expect(said()?.textContent).toBe('1 other line of this text will follow'),
    )
    n = 0
    await typeInto('transaction-note', 'bread rolls')
    await vi.waitFor(() => expect(said()).toBeNull())
  })

  it('STAGE-04.17 the Always box names the merchant and the category it saves, and follows the category', async () => {
    let names: { merchant: string | null; category: string | null } = {
      merchant: 'Nahkauf',
      category: 'Groceries',
    }
    await openImport(importLine({ ruleNames: () => names }))
    const label = () => document.querySelector('label[for="import-always"]')?.textContent
    await vi.waitFor(() =>
      expect(label()).toBe(
        'Always give lines reading “nahkauf” the merchant Nahkauf and the category Groceries (a rule for every account, ahead of the guesses)',
      ),
    )
    names = { merchant: 'Nahkauf', category: 'Bakery' }
    await typeInto('transaction-note', 'bread')
    await vi.waitFor(() =>
      expect(label()).toContain('the merchant Nahkauf and the category Bakery'),
    )
    names = { merchant: null, category: 'Bakery' }
    await typeInto('transaction-note', 'bread rolls')
    await vi.waitFor(() =>
      expect(label()).toBe(
        'Always give lines reading “nahkauf” the category Bakery (a rule for every account, ahead of the guesses)',
      ),
    )
    names = { merchant: 'Nahkauf', category: null }
    await typeInto('transaction-note', 'bread rolls 2')
    await vi.waitFor(() => expect(label()).toContain('the merchant Nahkauf (a rule'))
  })

  it('STAGE-04.17 disables the Always box with the reason when the edit gives neither', async () => {
    await openImport(importLine({ ruleNames: () => ({ merchant: null, category: null }) }))
    const box = document.querySelector<HTMLInputElement>('#import-always')!
    await vi.waitFor(() => expect(box.disabled).toBe(true))
    const why = document.querySelector('[data-always-why]')!
    expect(why.textContent?.trim()).toBe('Pick a merchant or a category to make a rule')
    expect(box.getAttribute('aria-describedby')).toBe(why.id)
  })

  it('STAGE-04.17 puts a divider headed "From the import" before the import-only part', async () => {
    await openImport()
    const extras = document.querySelector('[data-import-extras]')!
    expect(extras.className).toContain('border-t')
    expect(extras.querySelector('[data-import-divider]')?.textContent?.trim()).toBe(
      'From the import',
    )
    // After the form's own fields.
    const form = document.querySelector('form')!
    expect(form.compareDocumentPosition(extras) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  })

  it('STAGE-04.17 groups the bank line of a transfer by side: five texts and three crops over three files', async () => {
    const crop = (n: number) => ({
      fileId: `pdf-${n}` as never,
      area: { page: n, top: 700, bottom: 680 },
    })
    const src = (file: string, part: string, side: 'out' | 'in', raw: string, c?: number) => ({
      file,
      title: file,
      part,
      side,
      raw,
      crop: c === undefined ? null : crop(c),
    })
    await openImport(
      importLine({
        input: {
          ...importLine().input,
          account_id__from: 'a1' as never,
          account_id__to: 'a2' as never,
        },
        sources: [
          src('main.csv (CSV)', 'Deposit "Rainy day"', 'out', 'csv out'),
          src('main.pdf (PDF)', 'Deposit "Rainy day"', 'out', 'pdf out', 1),
          src('pocket.pdf (savings statement)', 'Deposit "Rainy day"', 'out', 'savings out', 2),
          src('main.csv (CSV)', 'Current', 'in', 'csv in'),
          src('main.pdf (PDF)', 'Current', 'in', 'pdf in', 3),
        ],
      }),
    )
    const groups = [...document.querySelectorAll('[data-source-group]')]
    expect(groups.map((g) => g.querySelector('[data-source-heading]')?.textContent)).toEqual([
      'Money out · Deposit "Rainy day"',
      'Money in · Current',
    ])
    expect(document.querySelectorAll('[data-raw-line]')).toHaveLength(5)
    expect(groups[0]!.querySelectorAll('[data-pdf-crop-stub]')).toHaveLength(2)
    expect(groups[1]!.querySelectorAll('[data-pdf-crop-stub]')).toHaveLength(1)
    // Each crop sits inside the block of its own source.
    const sources = [...document.querySelectorAll('[data-raw-source]')]
    expect(sources.map((s) => s.querySelector('[data-pdf-crop-stub]') !== null)).toEqual([
      false,
      true,
      true,
      false,
      true,
    ])
    expect(sources[2]!.textContent).toContain('pocket.pdf (savings statement)')
  })

  it('STAGE-04.17 a line that is not a transfer keeps one list, with a crop per PDF source, none while Hide amounts is on', async () => {
    await openImport(
      importLine({
        sources: [
          { file: 'a.csv (CSV)', raw: 'csv text', side: null, crop: null },
          {
            file: 'a.pdf (PDF)',
            raw: 'pdf text',
            side: null,
            crop: { fileId: FILE_ID, area: { page: 1, top: 700, bottom: 680 } },
          },
        ],
      }),
    )
    expect(document.querySelectorAll('[data-source-heading]')).toHaveLength(0)
    expect(document.querySelectorAll('[data-raw-source]')).toHaveLength(2)
    expect(document.querySelectorAll('[data-pdf-crop-stub]')).toHaveLength(1)
  })

  it('STAGE-04.17 names the file of each source of the bank line when several files are staged', async () => {
    await openImport(
      importLine({
        sources: [
          { file: 'june-card.csv (CSV)', raw: 'CARD_PAYMENT · nahkauf' },
          { file: 'june-card.pdf (PDF)', raw: '5 Nov nahkauf 11.99' },
        ],
      }),
    )
    const sources = [...document.querySelectorAll('[data-raw-source]')].map((s) => s.textContent)
    expect(sources).toHaveLength(2)
    expect(sources[0]).toContain('june-card.csv (CSV)')
    expect(sources[0]).toContain('CARD_PAYMENT · nahkauf')
    expect(sources[1]).toContain('june-card.pdf (PDF)')
    expect(sources[1]).toContain('5 Nov nahkauf 11.99')
  })

  it('STAGE-04.17 names no file under the bank line with one staged file', async () => {
    await openImport(importLine({ sources: null }))
    expect(document.querySelectorAll('[data-raw-source]')).toHaveLength(0)
    expect(document.querySelector('[data-raw-line]')?.textContent).toContain('nahkauf')
    expect(pageText()).not.toContain('.csv')
  })

  it('Always is unticked, and no box offers to copy the edit to other lines', async () => {
    await openImport(importLine({ ruleNames: () => ({ merchant: null, category: 'Groceries' }) }))
    await typeInto('transaction-note', 'bread') // an untouched line keeps nothing
    expect(pageText()).not.toContain('Apply to the')
    expect(pageText()).toContain(
      'Always give lines reading “nahkauf” the category Groceries (a rule for every account, ahead of the guesses)',
    )
    const box = (id: string) => document.querySelector<HTMLInputElement>(`#${id}`)!
    expect(box('import-always').checked).toBe(false)
    await click('Keep for import')
    expect(events.kept[0]![2]).toEqual({ always: false })
    await refused()
    box('import-always').click()
    await settle()
    await click('Save now')
    expect(events.savedNow[0]![2]).toEqual({ always: true })
  })

  /** A phone-wide window: the dialog reads it as it is set up, so it is mounted again. */
  const onPhone = () => {
    wrapper?.unmount()
    document.body.innerHTML = ''
    vi.stubGlobal(
      'matchMedia',
      (query: string) =>
        ({
          matches: query === '(max-width: 767.98px)',
          media: query,
          addEventListener: () => {},
          removeEventListener: () => {},
        }) as unknown as MediaQueryList,
    )
    target.value = null
    wrapper = mount(
      defineComponent({
        setup: () => () =>
          h(TransactionDialog, {
            target: target.value,
            listAccountId: null,
            refusal: refusal.value,
            onClose: () => events.close++,
            onKept: (r: string, e: KeptEdit, a: KeepAlso) => {
              refusal.value = null
              events.kept.push([r, e, a])
            },
          }),
      }),
      {
        attachTo: document.body,
        global: { plugins: [pinia, [PrimeVue, { theme: { preset: Aura } }]] },
      },
    )
  }

  it.each(['PC', 'phone'])(
    'STAGE-04.18 on the %s the exception box is unticked, excludes Always, and keeps the edit with the mark',
    async (size) => {
      if (size === 'phone') onPhone()
      await openImport(importLine({ ruleNames: () => ({ merchant: null, category: 'Groceries' }) }))
      const box = (id: string) => document.querySelector<HTMLInputElement>(`#${id}`)!
      expect(document.querySelector('label[for="import-exception"]')?.textContent).toBe(
        'Never learn from this: it is an exception (it stays out of future guesses)',
      )
      expect(box('import-exception').checked).toBe(false)
      await vi.waitFor(() => expect(box('import-always').disabled).toBe(false))
      box('import-always').click()
      await settle()
      expect(box('import-always').checked).toBe(true)
      box('import-exception').click()
      await settle()
      expect(box('import-exception').checked).toBe(true)
      expect(box('import-always').checked).toBe(false)
      box('import-always').click()
      await settle()
      expect(box('import-always').checked).toBe(true)
      expect(box('import-exception').checked).toBe(false)
      box('import-exception').click()
      await settle()
      // Ticked alone, on an untouched line, it still keeps an edit, marked.
      await click('Keep for import')
      expect(events.kept[0]![1].exception).toBe(true)
      expect(events.kept[0]![2]).toEqual({ always: false })
    },
  )

  it.each(['PC', 'phone'])(
    'STAGE-04.18 on the %s it opens on the mark the line holds, and can clear it',
    async (size) => {
      if (size === 'phone') onPhone()
      await openImport(importLine({ exception: true }))
      const box = () => document.querySelector<HTMLInputElement>('#import-exception')!
      expect(box().checked).toBe(true)
      box().click()
      await settle()
      await click('Keep for import')
      expect(events.kept[0]![1].exception).toBe(false)
    },
  )

  it('offers to create the new merchant, unticked', async () => {
    await openImport(importLine({ newMerchant: 'nahkauf' }))
    const box = () => document.querySelector<HTMLInputElement>('[data-create-merchant] input')!
    expect(pageText()).toContain('Create merchant “nahkauf”')
    expect(box().checked).toBe(false)
    expect(input('transaction-merchant').value).toBe('')
    box().click()
    await vi.waitFor(() => expect(input('transaction-merchant').value).toBe('nahkauf'))
    await settle()
    expect(box().checked).toBe(true)
    await click('Keep for import')
    const { input: kept, newTags } = events.kept[0]![1]
    expect(newTags).toHaveLength(1)
    expect(newTags[0]).toMatchObject({ input: { kind: 'merchant', name: 'nahkauf' } })
    expect(kept.merchant_id).toBe(newTags[0]!.id)
    await refused()
    // Unticked again: the merchant is gone and so is the tag it would have made.
    box().click()
    await settle()
    expect(input('transaction-merchant').value).toBe('')
    await click('Save now')
    expect(events.savedNow[0]![1]!.input.merchant_id).toBeNull()
    expect(events.savedNow[0]![1]!.newTags).toEqual([])
  })

  it('offers no new merchant when the line names none', async () => {
    await openImport()
    expect(document.querySelector('[data-create-merchant]')).toBeNull()
  })

  it('a guess is faint until changed, its source named under the field', async () => {
    const rewe = (await tagsRepo.list()).find((t) => t.name === 'Rewe')!
    const drugstore = (await tagsRepo.list()).find((t) => t.name === 'Drugstore')!
    const line = importLine({
      hints: {
        merchant: { text: 'merchant name REWE', guessed: true, value: rewe.id },
        category: { text: 'from 12 earlier REWE.de lines', guessed: true, value: groceries },
      },
    })
    line.input.merchant_id = rewe.id
    await openImport(line)
    const faint = (id: string) => input(id).closest(`.${DERIVED_CLASS}`) !== null
    expect(faint('transaction-category')).toBe(true)
    expect(faint('transaction-merchant')).toBe(true)
    expect(document.querySelector('[data-hint=category]')?.textContent).toBe(
      'from 12 earlier REWE.de lines',
    )
    expect(document.querySelector('[data-hint=merchant]')?.textContent).toBe('merchant name REWE')
    // What Pavel picks is plain text.
    await pick('transaction-category', 'drug')
    expect(faint('transaction-category')).toBe(false)
    expect(input('transaction-category').value).toBe('Drugstore')
    expect(faint('transaction-merchant')).toBe(true)
    await click('Keep for import')
    expect(events.kept[0]![1].input.categories[0]!.category_id).toBe(drugstore.id)
  })

  it('STAGE-07.8 says under the amount which question above the review the line waits for', async () => {
    const waits =
      'Waits for the question above the review: “Which category does the fee on interest (tax withheld) go to?” One answer there frees every line that waits for it.'
    await openImport(
      importLine({ hints: { amount: { text: waits, guessed: false, value: null } } }),
    )
    expect(document.querySelector('[data-hint=amount]')?.textContent).toBe(waits)
  })

  it('a field with nothing found shows no guess', async () => {
    // A line with nothing to go by has no category yet.
    const line = importLine({
      hints: {
        category: {
          text: 'Nothing found to go by: pick a category',
          guessed: false,
          value: null,
        },
      },
    })
    line.input.categories = []
    await openImport(line)
    expect(dialogEl().querySelectorAll(`.${DERIVED_CLASS}`)).toHaveLength(0)
    expect(document.querySelector('[data-hint=category]')?.textContent).toBe(
      'Nothing found to go by: pick a category',
    )
    // Once a category is picked there is nothing left to pick: the hint goes.
    await pick('transaction-category', 'drug')
    expect(input('transaction-category').value).toBe('Drugstore')
    expect(document.querySelector('[data-hint=category]')).toBeNull()
  })

  it('asks for no position on an imported line', async () => {
    const asked = vi.fn()
    Object.defineProperty(navigator, 'geolocation', {
      configurable: true,
      value: { getCurrentPosition: asked },
    })
    try {
      await openImport()
      await settle()
      expect(asked).not.toHaveBeenCalled()
      expect(rateService.ensure).not.toHaveBeenCalled()
    } finally {
      delete (navigator as { geolocation?: unknown }).geolocation
    }
  })

  it('an imported line has no Delete and offers no journey', async () => {
    await openImport()
    expect(document.querySelector('#transaction-delete')).toBeNull()
    expect(pageText()).not.toContain('journey under way')
  })

  it('discarding an edited imported line keeps the staged line', async () => {
    await openImport()
    await typeInto('transaction-note', 'bread')
    expect(dialog.value!.hasChanges).toBe(true)
    await press('Escape')
    expect(footerQuestion()?.textContent).toContain('Discard your changes?')
    expect(events.close).toBe(0)
    await click('Discard')
    expect(events.close).toBe(1)
    // Nothing was kept or written: the line stays as the review has it.
    expect(events.kept).toEqual([])
    expect(events.savedNow).toEqual([])
    await expect(rows()).resolves.toEqual([])
  })

  it('an imported line left as it opened closes without asking', async () => {
    await openImport()
    await press('Escape')
    expect(footerQuestion()).toBeNull()
    expect(events.close).toBe(1)
  })

  it('a change taken back is no change', async () => {
    await openImport()
    await typeInto('transaction-note', 'bread')
    await typeInto('transaction-note', '')
    expect(dialog.value!.hasChanges).toBe(false)
  })

  it('says the page refusal beside the buttons', async () => {
    await openImport()
    refusal.value = 'Could not keep the edit (the disk is full).'
    await settle()
    expect(dialogEl().querySelector('.p-dialog-footer [data-refusal]')?.textContent?.trim()).toBe(
      'Could not keep the edit (the disk is full).',
    )
  })

  it('a transfer between currencies with no rate opens with its far side to type', async () => {
    const tbc = await account('TBC Travel', 'GEL')
    const line = importLine()
    line.input = {
      ...line.input,
      account_id__to: tbc,
      amount__to: moneyAmount(0, 2, 'GEL'),
      categories: [
        { category_id: groceries, amount__from: eur(1199), amount__to: moneyAmount(0, 2, 'GEL') },
      ],
    }
    await openImport(line)
    expect(input('transaction-second-amount').value).toBe('0.00')
    // Left at 0, it refuses and names what to type.
    await click('Keep for import')
    expect(events.kept).toEqual([])
    expect(pageText()).toContain('Type the amount in GEL that arrived')
    await focus('transaction-second-amount')
    await typeInto('transaction-second-amount', '35,10')
    await focus('transaction-note')
    await click('Keep for import')
    const kept = events.kept[0]![1].input
    expect(kept.amount__to).toEqual(moneyAmount(3510, 2, 'GEL'))
    expect(kept.categories[0]!.amount__to).toEqual(moneyAmount(3510, 2, 'GEL'))
  })

  it('an untouched Keep closes the dialog and emits nothing; Always asks for a rule even then', async () => {
    await openImport()
    await click('Keep for import')
    expect(events.kept).toEqual([])
    expect(events.close).toBe(1)
    await openImport(importLine({ ruleNames: () => ({ merchant: null, category: 'Groceries' }) }))
    await vi.waitFor(() =>
      expect(document.querySelector<HTMLInputElement>('#import-always')!.disabled).toBe(false),
    )
    document.querySelector<HTMLInputElement>('#import-always')!.click()
    await settle()
    await click('Keep for import')
    expect(events.kept).toHaveLength(1)
    expect(events.kept[0]![2]).toEqual({ always: true })
  })

  it('STAGE-08.19 an expense line with no category opens with none; a note keeps it with a part that has none', async () => {
    const line = importLine()
    line.input.categories = [{ category_id: null, amount__from: eur(1199), amount__to: eur(1199) }]
    await openImport(line)
    expect(input('transaction-category').value).toBe('')
    await typeInto('transaction-note', 'bread')
    await click('Keep for import')
    const edit = events.kept[0]![1]
    expect(edit.input.categories).toEqual([
      { category_id: null, amount__from: eur(1199), amount__to: eur(1199) },
    ])
    expect(edit.input.description__user).toBe('bread')
    expect(edit.newTags).toEqual([])
    // An explicit pick is an answer.
    await refused()
    await pick('transaction-category', 'gro')
    await click('Keep for import')
    expect(events.kept[1]![1].input.categories.map((c) => c.category_id)).toEqual([groceries])
  })

  it('STAGE-04.16 a split\'s "No category" part on an expense line is no stand-in: drawn in normal text, and kept with no category', async () => {
    const line = importLine()
    line.input.categories = [
      { category_id: groceries, amount__from: eur(1000), amount__to: eur(1000) },
      { category_id: null, amount__from: eur(199), amount__to: eur(199) },
    ]
    await openImport(line)
    const none = [...dialogEl().querySelectorAll<HTMLElement>('[title="No category"]')]
    expect(none.length).toBeGreaterThan(0)
    expect(none.every((e) => !e.classList.contains(DERIVED_CLASS))).toBe(true)
    // Kept as it is: the line waits for its category in the review.
    await typeInto('transaction-note', 'bread')
    await click('Keep for import')
    const kept = events.kept[0]![1]
    expect(kept.input.categories.map((c) => c.category_id)).toEqual([groceries, null])
    expect(kept.newTags).toEqual([])
  })

  it('STAGE-04.16 a fee part waiting on its question is a part of its own, drawn as no answer with its question, and kept waiting', async () => {
    const waits = 'fee-waits' as ShortId
    const hint = 'Waits for the question above the review: “Which category do fees go to?”'
    const line = importLine({
      waiting: [{ id: waits, slot: 'fee', name: 'Fee, no category yet', hint }],
      feeSlots: ['fee'],
    })
    line.input.categories = [
      { category_id: groceries, amount__from: eur(1149), amount__to: eur(1149) },
      { category_id: waits, amount__from: eur(50), amount__to: eur(50) },
    ]
    await openImport(line)
    const part = dialogEl().querySelector<HTMLElement>('[data-part-waits]')
    // Its name is the placeholder of its own category picker (TXN-06.21).
    expect(part?.querySelector('input')?.placeholder).toBe('Fee, no category yet')
    expect(part?.title).toBe(`Fee, no category yet. ${hint}`)
    expect(part?.classList).toContain(DERIVED_CLASS)
    // It is no tag: the category pickers never offer it.
    expect(useTagsStore().tags.some((t) => t.id === waits)).toBe(false)
    await typeInto('transaction-note', 'bread')
    await click('Keep for import')
    const kept = events.kept[0]![1]
    expect(kept.input.categories.map((c) => c.category_id)).toEqual([groceries])
    expect(kept.waiting).toEqual([{ slot: 'fee', from: eur(50), to: eur(50) }])
    expect(kept.fee_slots).toEqual(['fee'])
    expect(kept.newTags).toEqual([])
  })

  it('a split line draws the part whose category was guessed as derived, with its hint', async () => {
    const drug = (await tagsRepo.list()).find((t) => t.name === 'Drugstore')!.id
    const line = importLine({
      hints: {
        category: { text: 'from 1 earlier “Yerevan City” line', guessed: true, value: groceries },
      },
    })
    line.input.categories = [
      { category_id: groceries, amount__from: eur(1000), amount__to: eur(1000) },
      { category_id: drug, amount__from: eur(199), amount__to: eur(199) },
    ]
    await openImport(line)
    const names = [...dialogEl().querySelectorAll<HTMLElement>('[title]')].filter((e) =>
      e.title.startsWith('Groceries, from 1 earlier'),
    )
    expect(names).toHaveLength(1)
    expect(names[0]!.classList).toContain(DERIVED_CLASS)
    expect(document.querySelector('[data-hint=category]')?.textContent).toBe(
      'from 1 earlier “Yerevan City” line',
    )
  })

  it('the page clears the refusal at every try: the dialog stays busy and does not send twice', async () => {
    await openImport()
    await typeInto('transaction-note', 'bread')
    const busy = () => button('Save now').getAttribute('aria-busy')
    await click('Save now')
    expect(events.savedNow).toHaveLength(1)
    // The page cleared the reason as the try began (the host does): that is no answer.
    await settle()
    expect(busy()).toBe('true')
    await click('Save now')
    expect(events.savedNow).toHaveLength(1)
    // Escape while it is out neither asks nor closes.
    await press('Escape')
    expect(footerQuestion()).toBeNull()
    expect(events.close).toBe(0)
    // A reason is the answer: the dialog may send again.
    refusal.value = 'Kept for import, but not saved: nope.'
    await settle()
    expect(busy()).toBe('false')
    await click('Save now')
    expect(events.savedNow).toHaveLength(2)
    // The second try cleared the standing reason, as the page does: still busy, still one send.
    expect(busy()).toBe('true')
    await click('Save now')
    expect(events.savedNow).toHaveLength(2)
  })

  it("the moment under the title is the bank's, not the time typed", async () => {
    await openImport()
    const at = () => document.querySelector('[data-imported-at]')!.textContent!.trim()
    const before = at()
    await focus('transaction-time')
    await typeInto('transaction-time', '13:40')
    expect(at()).toBe(before)
  })

  it('TZ-13.2 an imported line with a date only opens ticked, its day alone under the title', async () => {
    const line = importLine()
    line.input.transaction_at = localMoment('2026-11-05T12:00:00.000+01:00', 'Europe/Berlin')
    line.input.transaction_at_source = 'date'
    await openImport(line)
    expect(input('transaction-date-only').checked).toBe(true)
    expect(input('transaction-time')).toBeNull()
    expect(document.querySelector('[data-imported-at]')!.textContent!.trim()).toBe(
      `Revolut · ${formatDayHeader('2026-11-05', todayLocal())}`,
    )
    // A note kept with it: the line keeps its date only.
    await typeInto('transaction-note', 'bread')
    await click('Keep for import')
    expect(events.kept[0]![1].input.transaction_at_source).toBe('date')
    expect(events.kept[0]![1].input.transaction_at).toEqual(line.input.transaction_at)
  })

  it('a merchant made with a line that has no category has no default category', async () => {
    const line = importLine({ newMerchant: 'nahkauf' })
    line.input.categories = []
    await openImport(line)
    document.querySelector<HTMLInputElement>('[data-create-merchant] input')!.click()
    await vi.waitFor(() => expect(input('transaction-merchant').value).toBe('nahkauf'))
    await typeInto('transaction-note', 'bread')
    await click('Keep for import')
    const [tag] = events.kept[0]![1].newTags
    expect(tag!.input.details?.default_category_id ?? null).toBeNull()
  })

  it('Cancel on an imported line closes it', async () => {
    await openImport()
    await click('Cancel')
    expect(events.close).toBe(1)
  })

  it('adds an expense with the keyboard alone', async () => {
    await openNew()
    expect(activeId()).toBe('transaction-amount')
    await typeInto('transaction-amount', '12,50')
    await pick('transaction-category', 'gro')
    expect(input('transaction-category').value).toBe('Groceries')
    expect(await rows()).toEqual([])

    await press('Enter')

    expect(await rows()).toHaveLength(1)
    const [row] = await rows()
    expect(row!.account_id__from).toBe(revolut)
    expect(row!.amount__from).toEqual(eur(1250))
    expect(row!.amount__to).toEqual(eur(1250))
    expect(row!.categories.map((p) => p.category_id)).toEqual([groceries])
    expect(events.close).toBe(1)
  })

  it('No exact time: saved at noon as a date only, it reopens ticked with no time; unticked it is typed', async () => {
    await openNew()
    await fillExpense()
    input('transaction-date-only').click()
    await settle()
    expect(input('transaction-time')).toBeNull()
    await press('Enter')

    const [row] = await rows()
    expect(row!.transaction_at_source).toBe('date')
    expect(wallOf(row!.transaction_at).time).toBe('12:00')

    target.value = null
    await settle()
    await open({ mode: 'edit', id: row!.id })
    expect(input('transaction-date-only').checked).toBe(true)
    expect(input('transaction-time')).toBeNull()
    expect(dialog.value!.hasChanges).toBe(false)
    // Under the title, the day it was saved for and no made-up time.
    const subtitle = document.getElementById('transaction-dialog-title')!.nextElementSibling
    expect(subtitle?.textContent?.trim()).toBe(
      formatDayHeader(wallOf(row!.transaction_at).day, todayLocal()),
    )

    input('transaction-date-only').click()
    await settle()
    expect(input('transaction-time').value).toBe(timeInputText('12:00'))
    expect(dialog.value!.hasChanges).toBe(true)
    await focus('transaction-amount')
    await press('Enter')
    const [again] = await rows()
    expect(again!.transaction_at_source).toBe('typed')
    expect(again!.transaction_at).toEqual(row!.transaction_at)
  })

  it('Enter in an open picker picks, not saves', async () => {
    await openNew()
    await fillExpense()
    await focus('transaction-merchant')
    await typeInto('transaction-merchant', 'rew')

    await press('Enter')

    expect(input('transaction-merchant').value).toBe('Rewe')
    expect(await rows()).toEqual([])
    await press('Enter')
    expect(await rows()).toHaveLength(1)
  })

  it('Enter in a list that only browses shuts it, picking nothing; the next Enter saves', async () => {
    await openNew()
    await fillExpense()
    // Tabbed into, the empty Merchant lists its options with none highlighted.
    await focus('transaction-merchant')
    expect(input('transaction-merchant').getAttribute('aria-expanded')).toBe('true')

    await press('Enter')
    expect(input('transaction-merchant').getAttribute('aria-expanded')).not.toBe('true')
    expect(await rows()).toEqual([])

    await press('Enter')
    expect(await rows()).toHaveLength(1)
    expect((await rows())[0]!.merchant_id).toBeNull()
  })

  describe('Enter confirms a field before it saves (Pavel, 2026-11-02)', () => {
    it('a typed amount: Enter confirms it, nothing saved; Enter again saves', async () => {
      await openNew()
      await pick('transaction-category', 'gro')
      await focus('transaction-amount')
      await typeInto('transaction-amount', '12,50')

      await press('Enter')
      expect(await rows()).toEqual([])
      expect(activeId()).toBe('transaction-amount')
      expect(input('transaction-amount').value).toBe('12,50')

      await press('Enter')
      expect(await rows()).toHaveLength(1)
      expect((await rows())[0]!.amount__to).toEqual(eur(1250))
    })

    it('an open category list: Enter picks the highlighted option, no save; Enter again saves', async () => {
      await openNew()
      await focus('transaction-amount')
      await typeInto('transaction-amount', '12,50')
      await press('Enter')
      await focus('transaction-category')
      await typeInto('transaction-category', 'gro')
      expect(input('transaction-category').getAttribute('aria-expanded')).toBe('true')

      await press('Enter')
      expect(input('transaction-category').value).toBe('Groceries')
      expect(await rows()).toEqual([])

      await press('Enter')
      expect(await rows()).toHaveLength(1)
    })

    it('a typed date: Enter commits it, no save', async () => {
      await openNew()
      await fillExpense()
      await focus('transaction-date')
      await typeInto('transaction-date', '2026-10-15')

      await press('Enter')
      expect(await rows()).toEqual([])
      expect(input('transaction-date').value).toBe('2026-10-15')

      await press('Enter')
      expect(wallOf((await rows())[0]!.transaction_at).day).toBe('2026-10-15')
    })

    /** Presses `key` in the focused element and says whether the browser may still act on it (a newline). */
    async function pressKept(key: string, modifiers: KeyboardEventInit = {}): Promise<boolean> {
      const at = document.activeElement ?? document.body
      const event = new KeyboardEvent('keydown', {
        key,
        code: key,
        bubbles: true,
        cancelable: true,
        ...modifiers,
      })
      at.dispatchEvent(event)
      await settle()
      return !event.defaultPrevented
    }

    it.each([
      ['Enter', {}],
      ['Shift+Enter', { shiftKey: true }],
      ['Ctrl+Enter', { ctrlKey: true }],
      ['Cmd+Enter', { metaKey: true }],
    ])('TXN-11.15 %s in the note is left to the browser as a newline and saves nothing', async (_name, modifiers) => {
      await openNew()
      await fillExpense()
      await focus('transaction-note')
      await typeInto('transaction-note', 'Lunch')

      expect(await pressKept('Enter', modifiers)).toBe(true)
      expect(await rows()).toEqual([])
      expect(activeId()).toBe('transaction-note')
    })

    it('TXN-11.15 a note is a growing text area, and a note with newlines is saved as typed', async () => {
      await openNew()
      await fillExpense()
      expect(input('transaction-note').tagName).toBe('TEXTAREA')
      await focus('transaction-note')
      await typeInto('transaction-note', 'Lunch\nwith Anna\n')

      await click('Save')
      expect((await rows())[0]!.description__user).toBe('Lunch\nwith Anna\n')
    })

    it('TXN-11.15 Enter in another field still saves after the note was typed in', async () => {
      await openNew()
      await fillExpense()
      await focus('transaction-note')
      await typeInto('transaction-note', 'Lunch')
      await focus('transaction-amount')

      await press('Enter')
      expect(await rows()).toHaveLength(1)
    })

    it('TXN-11.16 a saved note with newlines opens again in the dialog as it was', async () => {
      await openNew()
      await fillExpense()
      await typeInto('transaction-note', 'a\n\nb')
      await click('Save')
      const saved = (await rows())[0]!
      expect(saved.description__user).toBe('a\n\nb')
      target.value = null
      await settle()
      await open({ mode: 'edit', id: saved.id })
      expect(input('transaction-note').value).toBe('a\n\nb')
    })

    /** The option `label` of the open list, clicked (a pick with the pointer). */
    async function clickOption(label: string) {
      const option = [
        ...document.querySelectorAll<HTMLElement>('.p-autocomplete-overlay [role=option]'),
      ].find((o) => o.textContent?.trim().startsWith(label))!
      option.click()
      await settle()
    }

    it('a picker picked with a click is confirmed: the next Enter saves', async () => {
      await openNew()
      await fillExpense()
      await focus('transaction-merchant')
      await typeInto('transaction-merchant', 're')
      await clickOption('Rewe')
      expect(input('transaction-merchant').value).toBe('Rewe')

      await press('Enter')
      expect(await rows()).toHaveLength(1)
    })

    it('text typed over a derived amount, taken back by Escape: Enter saves', async () => {
      const kaspi = await account('Kaspi', 'KZT')
      useLayoutStore().lastAccounts = { from: kaspi, to: kaspi }
      await appliedRepo.setManual(todayLocal(), 'GEL', 'KZT', 200)
      await openNew()
      await fillExpense('18')
      await focus('transaction-currency')
      await typeInto('transaction-currency', 'GEL')
      await focus('transaction-note')
      await focus('transaction-second-amount')
      await typeInto('transaction-second-amount', '5')
      await press('Escape')
      expect(input('transaction-second-amount').value).toBe('')

      await press('Enter')
      expect(await rows()).toHaveLength(1)
      expect((await rows())[0]!.amount__from).toEqual(moneyAmount(360000, 2, 'KZT'))
    })

    it('an amount typed, then back to what it held: Enter saves', async () => {
      await openNew()
      await fillExpense('12,50')
      await focus('transaction-amount')
      await typeInto('transaction-amount', '12,505')
      await typeInto('transaction-amount', '12,50')

      await press('Enter')
      expect(await rows()).toHaveLength(1)
    })

    it('a day picked in the calendar: the focus is back in the date, and Enter saves', async () => {
      await openNew()
      await fillExpense()
      button('Pick a date').click()
      await settle()
      document.querySelector<HTMLElement>('.p-popover [aria-selected=true]')!.click()
      await settle()
      expect(activeId()).toBe('transaction-date')

      await press('Enter')
      expect(await rows()).toHaveLength(1)
    })

    it('a typed currency: Enter confirms it, no save; Enter again tries to save', async () => {
      await openNew()
      await fillExpense()
      await focus('transaction-currency')
      await typeInto('transaction-currency', 'GEL')

      await press('Enter')
      expect(input('transaction-currency').value).toBe('GEL')
      expect(reasonLine()).toBeNull()
      expect(await rows()).toEqual([])

      // Two currencies and no rate: the save is refused for the account's amount.
      await press('Enter')
      expect(reasonLine()?.textContent?.trim()).toBe('Type the amount in EUR to save')
    })

    it('TXN-11.14 Enter in the currency field picks the first match of its list; the next Enter saves', async () => {
      await openNew()
      await fillExpense()
      await focus('transaction-currency')
      await typeInto('transaction-currency', 'ge')
      // The list opens after the AutoComplete's typing delay, with its first match highlighted.
      await vi.waitFor(() =>
        expect(
          document.querySelector('.p-autocomplete-option-selected, [data-p-focused=true]'),
        ).not.toBeNull(),
      )

      await press('Enter')
      expect(input('transaction-currency').value).toBe('GEL')
      expect(await rows()).toEqual([])

      // Two currencies and no rate: the save is refused for the account's amount.
      await press('Enter')
      expect(reasonLine()?.textContent?.trim()).toBe('Type the amount in EUR to save')
    })

    it('TXN-11.12 a space in the account picker continues its type-ahead instead of picking', async () => {
      await account('Demo EUR', 'EUR')
      await account('Demo USD', 'USD')
      await openNew()
      await focus('transaction-account')
      const key = async (k: string) => {
        document.activeElement!.dispatchEvent(
          new KeyboardEvent('keydown', {
            key: k,
            code: k === ' ' ? 'Space' : `Key${k.toUpperCase()}`,
            bubbles: true,
            cancelable: true,
          }),
        )
        await settle()
      }
      for (const k of 'Demo US') await key(k)
      // Still open on the match, nothing picked yet: the account is still the last used one.
      expect(input('transaction-account').getAttribute('aria-expanded')).toBe('true')
      const picked = () => input('transaction-account').closest('.p-select')!.textContent?.trim()
      expect(picked()).toBe('Revolut · last used')
      await key('D')
      await press('Enter')
      expect(picked()).toBe('Demo USD')
    })

    /** Types into the currency field and waits for its list to open. */
    async function typeCurrencyAndWaitForList(text: string) {
      await openNew()
      await fillExpense()
      await focus('transaction-currency')
      // The focus lists every code; the typed text narrows that list.
      await vi.waitFor(() =>
        expect(document.querySelector('.p-autocomplete-option')).not.toBeNull(),
      )
      const all = document.querySelectorAll('.p-autocomplete-option').length
      await typeInto('transaction-currency', text)
      await vi.waitFor(() =>
        expect(document.querySelectorAll('.p-autocomplete-option').length).toBeLessThan(all),
      )
    }

    it('TXN-11.14 Enter in the currency field keeps typed text whose first match is by name only (ETH is not ANG)', async () => {
      await typeCurrencyAndWaitForList('ETH')
      await press('Enter')
      expect(input('transaction-currency').value).toBe('ETH')
      expect(reasonLine()).toBeNull()
      expect(await rows()).toEqual([])
    })

    it('TXN-11.14 Tab in the currency field never picks a listed option (SOL is not PEN)', async () => {
      await typeCurrencyAndWaitForList('SOL')
      await press('Tab')
      await settle()
      expect(input('transaction-currency').value).toBe('SOL')
    })

    it('TXN-11.14 Enter in the currency field picks the first option when it is a code starting with the typed text (EU is EUR)', async () => {
      await typeCurrencyAndWaitForList('EU')
      await press('Enter')
      expect(input('transaction-currency').value).toBe('EUR')
    })

    it('a typed time: Enter commits it, no save; Enter again saves', async () => {
      await openNew()
      await fillExpense()
      await focus('transaction-time')
      await typeInto('transaction-time', '9:12')

      await press('Enter')
      expect(await rows()).toEqual([])
      expect(input('transaction-time').value).toBe(timeInputText('09:12'))

      await press('Enter')
      expect(wallOf((await rows())[0]!.transaction_at).time).toBe('09:12')
    })

    it('#tags: Enter on a typed name makes the tag, no save; Enter again saves', async () => {
      await openNew()
      await fillExpense()
      await focus('transaction-tags')
      await typeInto('transaction-tags', 'lunch')

      await press('Enter')
      expect(pageText()).toContain('lunch')
      expect(await rows()).toEqual([])

      await press('Enter')
      expect((await rows())[0]!.tags).toHaveLength(1)
    })

    it('Ctrl+Enter saves at once, text still being typed included', async () => {
      await openNew()
      await fillExpense('12,50')
      await focus('transaction-amount')
      await typeInto('transaction-amount', '15')

      await press('Enter', { ctrlKey: true })
      expect(await rows()).toHaveLength(1)
      expect((await rows())[0]!.amount__to).toEqual(moneyAmount(15, 0, 'EUR'))
    })
  })

  it('Ctrl+Enter saves from a field other than the Note', async () => {
    await openNew()
    await fillExpense()
    await typeInto('transaction-note', 'Lunch')
    await focus('transaction-amount')

    await press('Enter', { ctrlKey: true })

    expect(await rows()).toHaveLength(1)
    expect((await rows())[0]!.description__user).toBe('Lunch')
  })

  it('nothing says Save is blocked before it is pressed', async () => {
    await openNew()
    expect(button('Save').disabled).toBe(false)
    expect(reasonLine()).toBeNull()
    expect(dialogEl().querySelector('[aria-invalid=true]')).toBeNull()
    expect(dialogEl().querySelector('.p-invalid')).toBeNull()
  })

  it('pressing Save with no category writes nothing and says so above Save and at the field', async () => {
    await openNew()
    await focus('transaction-amount')
    await typeInto('transaction-amount', '12,50')

    button('Save').click()
    await settle()

    expect(await rows()).toEqual([])
    expect(reasonLine()?.textContent?.trim()).toBe('Pick a category to save')
    expect(activeId()).toBe('transaction-category')
    expect(input('transaction-category').getAttribute('aria-invalid')).toBe('true')
    expect(reasonUnder('transaction-category')).toBe('Pick a category to save')
    expect(input('transaction-category').getAttribute('aria-describedby')).toBe(
      'transaction-category-error',
    )
  })

  it('Enter and Ctrl+Enter refuse like Save', async () => {
    await openNew()
    await focus('transaction-amount')
    await typeInto('transaction-amount', '12,50')

    // The first Enter confirms the amount; the second saves, refused.
    await press('Enter')
    expect(reasonLine()).toBeNull()
    await press('Enter')
    expect(reasonLine()?.textContent?.trim()).toBe('Pick a category to save')
    expect(activeId()).toBe('transaction-category')

    await focus('transaction-amount')
    await press('Enter', { ctrlKey: true })
    expect(activeId()).toBe('transaction-category')
    expect(await rows()).toEqual([])
  })

  it('Enter on an unparsed amount refuses and says why', async () => {
    await openNew()
    await fillExpense('12,50')
    await focus('transaction-amount')
    await typeInto('transaction-amount', '12a')

    // The first Enter confirms: the reason shows under the field, the focus stays.
    await press('Enter')
    expect(document.getElementById('transaction-amount-error')?.textContent?.trim()).toBe(
      'Not an amount',
    )
    expect(reasonLine()).toBeNull()
    expect(activeId()).toBe('transaction-amount')

    // The second tries to save, and is refused: never the last good value.
    await press('Enter')
    expect(reasonLine()?.textContent?.trim()).toBe('Not an amount')
    expect(activeId()).toBe('transaction-amount')
    expect(input('transaction-amount').value).toBe('12a')
    expect(await rows()).toEqual([])
    expect(dialog.value!.hasChanges).toBe(true)
  })

  it('a currency that is not a code refuses Save, until the field is gone', async () => {
    await openNew()
    await fillExpense()
    await focus('transaction-currency')
    await typeInto('transaction-currency', '')
    await focus('transaction-note')

    button('Save').click()
    await settle()

    const reason = 'Enter a currency code, e.g. EUR or BTC.'
    expect(reasonLine()?.textContent?.trim()).toBe(reason)
    expect(document.getElementById('transaction-currency-error')?.textContent?.trim()).toBe(reason)
    expect(activeId()).toBe('transaction-currency')
    expect(await rows()).toEqual([])

    // A transfer has no currency field: its reason goes with it.
    button('Transfer').click()
    await settle()
    expect(reasonLine()?.textContent?.trim()).toBe('Pick the account to transfer to')
    // Back to an expense, the field shows the currency again, and Save writes.
    button('Expense').click()
    await settle()
    expect(input('transaction-currency').value).toBe('EUR')
    button('Save').click()
    await settle()
    expect(await rows()).toHaveLength(1)
  })

  it('a missing To account gets the focus', async () => {
    await openNew('transfer')
    expect(pageText()).toContain('From')
    // A transfer's category waits under "More fields" (MTKR-314): the amount is all it needs.
    await focus('transaction-amount')
    await typeInto('transaction-amount', '12,50')

    button('Save').click()
    await settle()

    expect(activeId()).toBe('transaction-account-to')
    expect(reasonLine()?.textContent?.trim()).toBe('Pick the account to transfer to')
    expect(reasonUnder('transaction-account-to')).toBe('Pick the account to transfer to')
    expect(input('transaction-account-to').getAttribute('aria-describedby')).toBe(
      'transaction-account-to-error',
    )
    expect(reasonUnder('transaction-account-from')).toBeNull()
    expect(await rows()).toEqual([])
  })

  it('TXN-03.18 a new transfer with the category left empty saves with no category', async () => {
    await openNew('transfer')
    await choose('transaction-account-from', 'Revolut')
    await choose('transaction-account-to', 'Cash')
    await focus('transaction-amount')
    await typeInto('transaction-amount', '200')
    await focus('transaction-note')
    // The empty category waits under "More fields" (MTKR-314), never marked missing.
    expect(input('transaction-category')).toBeNull()
    button('More fields: merchant, category and place').click()
    await settle()
    expect(input('transaction-category').value).toBe('')

    button('Save').click()
    await settle()

    expect(reasonLine()).toBeNull()
    const [saved] = await rows()
    expect(saved!.categories).toEqual([
      { category_id: null, amount__from: saved!.amount__from, amount__to: saved!.amount__to },
    ])
  })

  it('TXN-06.16 on a transfer\'s split, "No category" clears a part\'s category and Save writes it so', async () => {
    const fees = await tag('category', 'Bank fees')
    const savings = await tag('category', 'Savings')
    const saved = await transactionsRepo.create({
      account_id__from: revolut,
      account_id__to: cash,
      amount__from: eur(20000),
      amount__to: eur(20000),
      transaction_at: localMoment('2026-10-30T09:12:00.000+01:00', 'Europe/Berlin'),
      date_override: null,
      tags: [],
      categories: [
        { category_id: savings, amount__from: eur(15000), amount__to: eur(15000) },
        { category_id: fees, amount__from: eur(5000), amount__to: eur(5000) },
      ],
      location_lat: null,
      location_lon: null,
      location_id: null,
    })
    await open({ mode: 'edit', id: saved.id })
    // Each part of a transfer's split with a category offers it.
    expect(dialogEl().querySelector('[aria-label="No category for Savings"]')).not.toBeNull()

    dialogEl().querySelector<HTMLButtonElement>('[aria-label="No category for Savings"]')!.click()
    await settle()
    expect(pageText()).toContain('No category')
    // On a transfer it is the chosen value, not a derived one: its name, the placeholder of its
    // own category picker (TXN-06.21), reads in the text's colour, not the theme's muted
    // placeholder one, and is not drawn faint.
    const name = dialogEl().querySelector<HTMLInputElement>(
      'input[aria-label^="Pick a category for part"]',
    )!
    expect(name.placeholder).toBe('No category')
    expect(name.classList).toContain('placeholder:text-(--p-inputtext-color)!')
    expect(name.closest(`.${DERIVED_CLASS}`)).toBeNull()
    expect(dialogEl().querySelector('[aria-label="No category for Bank fees"]')).not.toBeNull()

    button('Save').click()
    await settle()
    expect((await transactionsRepo.findById(saved.id))!.categories).toEqual([
      { category_id: null, amount__from: eur(15000), amount__to: eur(15000) },
      { category_id: fees, amount__from: eur(5000), amount__to: eur(5000) },
    ])
  })

  it('TXN-06.21 TXN-06.16 a transfer\'s "No category" part takes a category from its own picker, its amounts kept, and Save writes it', async () => {
    const fees = await tag('category', 'Bank fees')
    const savings = await tag('category', 'Savings')
    const saved = await transactionsRepo.create({
      account_id__from: revolut,
      account_id__to: cash,
      amount__from: eur(20200),
      amount__to: eur(20000),
      transaction_at: localMoment('2026-10-30T09:12:00.000+01:00', 'Europe/Berlin'),
      date_override: null,
      tags: [],
      categories: [
        { category_id: null, amount__from: eur(20000), amount__to: eur(20000) },
        { category_id: fees, amount__from: eur(200), amount__to: eur(0) },
      ],
      location_lat: null,
      location_lon: null,
      location_id: null,
    })
    await open({ mode: 'edit', id: saved.id })
    // Every part has a picker; the part with no category shows its name as the placeholder (TXN-06.21).
    expect(
      dialogEl().querySelector<HTMLInputElement>('#transaction-part-no-category-category')
        ?.placeholder,
    ).toBe('No category')

    await pick('transaction-part-no-category-category', 'sav')

    expect(dialogEl().querySelector('#transaction-part-no-category-category')).toBeNull()
    expect(activeId()).toBe(`transaction-part-${savings}-remove`)
    button('Save').click()
    await settle()
    expect((await transactionsRepo.findById(saved.id))!.categories).toEqual([
      { category_id: savings, amount__from: eur(20000), amount__to: eur(20000) },
      { category_id: fees, amount__from: eur(200), amount__to: eur(0) },
    ])
  })

  it('the reason line follows what is still missing and goes once nothing is', async () => {
    await openNew()
    button('Save').click()
    await settle()
    expect(reasonLine()?.textContent?.trim()).toBe('Type the amount to save')
    expect(activeId()).toBe('transaction-amount')
    // Said under the field too, and tied to it.
    expect(reasonUnder('transaction-amount')).toBe('Type the amount to save')
    expect(input('transaction-amount').getAttribute('aria-describedby')).toBe(
      'transaction-amount-error',
    )

    await typeInto('transaction-amount', '12,50')
    await focus('transaction-category')
    expect(reasonLine()?.textContent?.trim()).toBe('Pick a category to save')
    expect(reasonUnder('transaction-amount')).toBeNull()

    await typeInto('transaction-category', 'gro')
    await press('Enter')
    expect(reasonLine()).toBeNull()
    expect(dialogEl().querySelector('[aria-invalid=true]')).toBeNull()
  })

  it('a refused write says why above Save', async () => {
    await openNew()
    await fillExpense()
    await pick('transaction-merchant', 'Lolita')
    expect(input('transaction-merchant').value).toBe('Lolita')
    // Meanwhile another tab makes a merchant of that name.
    await tag('merchant', 'Lolita')

    button('Save').focus()
    button('Save').click()
    // While it saves, Save is not disabled (the focus stays on it): a spinner says it is busy.
    await nextTick()
    expect(button('Save').disabled).toBe(false)
    expect(button('Save').querySelector('.pi-spinner')).not.toBeNull()
    await settle()

    const alert = () => dialogEl().querySelector('[role=alert]')
    expect(alert()?.textContent).toMatch(/Could not save\. /)
    expect(document.activeElement).toBe(button('Save'))
    expect(button('Save').querySelector('.pi-spinner')).toBeNull()
    expect(events.close).toBe(0)
    expect(input('transaction-amount')).not.toBeNull()
    expect(await rows()).toEqual([])

    // A press refused for another reason takes the old one away: one reason at a time.
    await focus('transaction-amount')
    await typeInto('transaction-amount', '')
    button('Save').click()
    await settle()
    expect(reasonLine()?.textContent?.trim()).toBe('Type the amount to save')
    expect(alert()).toBeNull()

    // So does a kind switch: the reason was about the expense.
    await focus('transaction-amount')
    await typeInto('transaction-amount', '12,50')
    button('Save').click()
    await settle()
    expect(alert()?.textContent).toMatch(/Could not save\. /)
    button('Income').click()
    await settle()
    expect(alert()).toBeNull()
  })

  it("TXN-11.13 switching the kind of a saved transaction takes the refused write's reason away", async () => {
    const saved = await savedRow(
      localMoment('2026-10-30T09:12:00.000+01:00', 'Europe/Berlin'),
      null,
    )
    // The page keeps a saved row's address when its kind switches (the kind is only news), so
    // the target stays: this host does not rewrite it, as the suite's own host does for a new one.
    wrapper?.unmount()
    document.body.innerHTML = ''
    wrapper = mount(
      defineComponent({
        setup: () => () =>
          h(TransactionDialog, {
            target: target.value,
            listAccountId: null,
            refusal: null,
            onKind: (kind: TransactionKind) => events.kind.push(kind),
          }),
      }),
      {
        attachTo: document.body,
        global: { plugins: [pinia, [PrimeVue, { theme: { preset: Aura } }]] },
      },
    )
    await open({ mode: 'edit', id: saved.id })
    vi.spyOn(transactionsRepo, 'update').mockRejectedValueOnce(new Error('disk full'))
    await focus('transaction-amount')
    await typeInto('transaction-amount', '13,00')
    button('Save').click()
    await settle()
    const alert = () => dialogEl().querySelector('[role=alert]')
    expect(alert()?.textContent).toContain('Could not save. disk full')

    button('Income').click()
    await settle()
    expect(events.kind).toEqual(['income'])
    expect(alert()).toBeNull()
    // Still the same saved row, with what was typed.
    expect(input('transaction-amount').value).toBe('13,00')
    expect(dialogEl().textContent).toContain('Edit income')
  })

  it('APP-05.7 APP-05.8 a new transaction with typed text is unsaved work for the new version, until it is discarded', async () => {
    await openNew()
    expect(hasUnsavedWork()).toBe(false)
    await typeInto('transaction-amount', '12,50')
    expect(hasUnsavedWork()).toBe(true)

    await press('Escape')
    await click('Discard')
    expect(hasUnsavedWork()).toBe(false)
  })

  it('Escape with typed input asks before closing', async () => {
    await openNew()
    await typeInto('transaction-amount', '12,50')

    await press('Escape')

    expect(events.close).toBe(0)
    expect(pageText()).toContain('Discard your changes?')
    expect(document.activeElement?.textContent?.trim()).toBe('Keep editing')
    // The question stands in for the footer.
    expect(() => button('Save')).toThrow()

    // Escape again keeps editing; a third asks again.
    await press('Escape')
    expect(pageText()).not.toContain('Discard your changes?')
    expect(events.close).toBe(0)
    await press('Escape')
    expect(pageText()).toContain('Discard your changes?')

    button('Discard').click()
    await settle()
    expect(events.close).toBe(1)
  })

  it('APP-08.5 TXN-10.12 Escape on the closed zone picker asks before closing, once; with its list open it closes the list first', async () => {
    const stopEscape = installSelectEscape()
    try {
      await openNew()
      // A zone picked is something typed (the zones-used-most read is answered by the database).
      await choose('transaction-date-zone', 'Tokyo (UTC+9)')
      const zone = input('transaction-date-zone')
      zone.focus()
      await settle()

      // The list open: Escape closes it, and the dialog stays as it is.
      ;(zone.closest('.p-select') as HTMLElement).click()
      await settle()
      expect(zone.getAttribute('aria-expanded')).toBe('true')
      await press('Escape')
      expect(zone.getAttribute('aria-expanded')).toBe('false')
      expect(pageText()).not.toContain('Discard your changes?')

      // Closed: Escape asks, as it does from any other field, and the question stays.
      zone.focus()
      await press('Escape')
      expect(events.close).toBe(0)
      expect(pageText()).toContain('Discard your changes?')
    } finally {
      stopEscape()
    }
  })

  it('APP-08.5 TXN-10.12 Escape on a closed zone picker asks once, and a second Escape answers it: keep editing', async () => {
    const stopEscape = installSelectEscape()
    try {
      await openNew()
      await choose('transaction-date-zone', 'Tokyo (UTC+9)')
      const zone = input('transaction-date-zone')
      zone.focus()
      await settle()
      expect(zone.getAttribute('aria-expanded')).toBe('false')

      await press('Escape')
      // Asked, and once: the keystroke that asked did not also answer.
      expect(pageText().split('Discard your changes?')).toHaveLength(2)
      expect(document.activeElement?.textContent?.trim()).toBe('Keep editing')
      expect(events.close).toBe(0)

      // The second Escape is the answer "Keep editing": the dialog stays, with the zone picked.
      await press('Escape')
      expect(pageText()).not.toContain('Discard your changes?')
      expect(events.close).toBe(0)
      expect(pageText()).toContain('Tokyo time (UTC+9)')

      // A third asks again, and Discard closes.
      await press('Escape')
      expect(pageText()).toContain('Discard your changes?')
      button('Discard').click()
      await settle()
      expect(events.close).toBe(1)
    } finally {
      stopEscape()
    }
  })

  it('Keep editing after a click outside goes back to the amount', async () => {
    await openNew()
    await focus('transaction-note')
    await typeInto('transaction-note', 'Lunch')
    // A click on the dimmed list leaves the focus nowhere.
    ;(document.activeElement as HTMLElement).blur()
    const mask = document.querySelector('.p-dialog-mask')!
    mask.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }))
    mask.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }))
    await settle()
    expect(pageText()).toContain('Discard your changes?')

    button('Keep editing').click()
    await settle()

    expect(activeId()).toBe('transaction-amount')
    expect(input('transaction-note').value).toBe('Lunch')
  })

  /** The dialog's Buttons whose name or label starts with "Reset". */
  const resetButtons = () =>
    [...dialogEl().querySelectorAll('button')].filter((b) =>
      (b.getAttribute('aria-label') ?? b.textContent?.trim() ?? '').startsWith('Reset'),
    )

  it('no reset Buttons, whatever is typed over a derived value (Pavel, 2026-11-03)', async () => {
    await tag('journey', 'Lisbon')
    await openNew('transfer')
    // From is filled in (last used); picking another makes it typed, and nothing offers it back.
    await choose('transaction-account-from', 'Cash')
    expect(resetButtons()).toEqual([])

    button('Expense').click()
    await settle()
    // Typed over every derived value an expense has: the account, the merchant, the category,
    // the date and time, the journey, the currency and the amount.
    await choose('transaction-account', 'Revolut')
    await pick('transaction-merchant', 'rew')
    await pick('transaction-category', 'drug')
    await focus('transaction-time')
    await typeInto('transaction-time', '0905')
    await focus('transaction-journey')
    await typeInto('transaction-journey', 'lis')
    await press('Enter')
    await focus('transaction-currency')
    await typeInto('transaction-currency', 'GEL')
    await focus('transaction-amount')
    await typeInto('transaction-amount', '12')
    await focus('transaction-note')

    expect(input('transaction-time').value).toBe('09:05')
    expect(input('transaction-category').value).toBe('Drugstore')
    expect(resetButtons()).toEqual([])
  })

  /** The price currency's source while it is derived, else null. */
  const currencySource = () =>
    input('transaction-currency').closest('[title]')?.getAttribute('title') ?? null

  it('a price typed, then a KZT account: the price stays in the EUR it was typed in', async () => {
    await account('Kaspi', 'KZT')
    await openNew()
    await focus('transaction-amount')
    await typeInto('transaction-amount', '123')
    await focus('transaction-note')

    await choose('transaction-account', 'Kaspi')

    // Typing the price pinned the EUR it showed: 123 EUR, paid from a KZT card.
    expect(input('transaction-currency').value).toBe('EUR')
    expect(currencySource()).toBeNull()
    expect(input('transaction-amount').value).toBe('123')
    expect(input('transaction-second-amount').getAttribute('aria-label')).toBe('Amount in KZT')
  })

  it('an empty price, then a KZT account: the price follows the account', async () => {
    await account('Kaspi', 'KZT')
    await openNew()

    await choose('transaction-account', 'Kaspi')

    expect(input('transaction-currency').value).toBe('KZT')
    expect(currencySource()).toBe("the account's currency")
    expect(input('transaction-second-amount')).toBeNull()
  })
  it('Backspace nudges the derived account amount; Escape takes it back, the dialog stays', async () => {
    // A KZT card paying 18 lari at a stored rate: the KZT amount is derived, 3,600.00 ₸.
    const kaspi = await account('Kaspi', 'KZT')
    useLayoutStore().lastAccounts = { from: kaspi, to: kaspi }
    await appliedRepo.setManual(todayLocal(), 'GEL', 'KZT', 200)
    await openNew()
    await fillExpense('18')
    await focus('transaction-currency')
    await typeInto('transaction-currency', 'GEL')
    await focus('transaction-note')
    await focus('transaction-second-amount')
    expect(input('transaction-second-amount').value).toBe('')

    await press('Backspace')
    expect(input('transaction-second-amount').value).toBe('3600.0')

    // The first Escape is the field's: the derived amount is back, and nothing asks.
    await press('Escape')
    expect(input('transaction-second-amount').value).toBe('')
    expect(pageText()).not.toContain('Discard your changes?')
    expect(events.close).toBe(0)

    // Committed on leaving, it is typed: 3600.0 ₸, so its rate shows with "Use the rate".
    await press('Backspace')
    await focus('transaction-note')
    expect(input('transaction-second-amount').value).toBe('3600.0')
    expect(
      input('transaction-second-amount').parentElement!.querySelector('[data-guide=derived]')!
        .textContent,
    ).toBe('')
    expect(pageText()).toContain('Use the rate')
  })

  it('Backspace, then Enter confirms the nudged amount, and Enter again saves it typed', async () => {
    const kaspi = await account('Kaspi', 'KZT')
    useLayoutStore().lastAccounts = { from: kaspi, to: kaspi }
    await appliedRepo.setManual(todayLocal(), 'GEL', 'KZT', 200)
    await openNew()
    await fillExpense('18')
    await focus('transaction-currency')
    await typeInto('transaction-currency', 'GEL')
    await focus('transaction-note')
    await focus('transaction-second-amount')

    await press('Backspace')
    await press('Enter')
    expect(await rows()).toEqual([])
    expect(input('transaction-second-amount').value).toBe('3600.0')

    await press('Enter')
    expect((await rows())[0]!.amount__from).toEqual(moneyAmount(36000, 1, 'KZT'))
  })

  it('after a pin, picking the offered currency, the one it shows, follows it again', async () => {
    await openNew()
    await focus('transaction-amount')
    await typeInto('transaction-amount', '123')
    await focus('transaction-note')
    // Typing the price pinned the account's EUR: the field shows EUR, typed.
    expect(input('transaction-currency').value).toBe('EUR')
    expect(currencySource()).toBeNull()

    // The focus lists the codes.
    await focus('transaction-currency')
    await settle()
    const first = document.querySelector<HTMLElement>('.p-autocomplete-overlay [role=option]')!
    expect(first.textContent).toMatch(/^EUR/)
    first.click()
    await settle()

    expect(input('transaction-currency').value).toBe('EUR')
    expect(currencySource()).toBe("the account's currency")
  })

  it('the currency the price follows comes first in its list, and picking it follows again', async () => {
    // A KZT card, where most accounts hold EUR: KZT is not the most used.
    useLayoutStore().lastAccounts = { from: await account('Kaspi', 'KZT'), to: null }
    await openNew()
    const currency = () => input('transaction-currency')
    const derived = () => currency().closest('[title]')?.getAttribute('title') ?? null
    expect(currency().value).toBe('KZT')
    expect(derived()).toBe("the account's currency")

    await pick('transaction-currency', 'GEL')
    await focus('transaction-note')
    expect(currency().value).toBe('GEL')
    expect(derived()).toBeNull()

    // Listed again from nothing typed: the account's KZT first, before the codes most in use.
    await focus('transaction-currency')
    await typeInto('transaction-currency', '')
    ;(currency().closest('.p-autocomplete')!.querySelector('button') as HTMLButtonElement).click()
    await settle()
    const options = [
      ...document.querySelectorAll<HTMLElement>('.p-autocomplete-overlay [role=option]'),
    ]
    expect(options[0]!.textContent).toMatch(/^KZT/)
    expect(options[1]!.textContent).toMatch(/^EUR/)

    options[0]!.click()
    await settle()
    expect(currency().value).toBe('KZT')
    expect(derived()).toBe("the account's currency")
  })

  it('Keep editing keeps it', async () => {
    await openNew()
    await typeInto('transaction-amount', '12,50')
    await press('Escape')

    button('Keep editing').click()
    await settle()

    expect(events.close).toBe(0)
    expect(pageText()).not.toContain('Discard your changes?')
    expect(input('transaction-amount').value).toBe('12,50')
    expect(activeId()).toBe('transaction-amount')
    expect(button('Save')).toBeTruthy()
  })

  it('Escape with only pre-filled values closes', async () => {
    await openNew()
    // The account is filled in (last used) and the time is now: nothing typed.
    expect(dialogEl().textContent).toContain('Revolut')

    await press('Escape')

    expect(events.close).toBe(1)
    expect(pageText()).not.toContain('Discard your changes?')
  })

  it('Escape in an open picker closes the picker only', async () => {
    await openNew()
    await focus('transaction-category')
    expect(input('transaction-category').getAttribute('aria-expanded')).toBe('true')

    await press('Escape')

    expect(input('transaction-category').getAttribute('aria-expanded')).toBe('false')
    expect(events.close).toBe(0)
    expect(pageText()).not.toContain('Discard your changes?')
    // With the list shut, Escape is the dialog's again.
    await press('Escape')
    expect(events.close).toBe(1)
  })

  it('a click on ✕ or Cancel asks too', async () => {
    await openNew()
    await focus('transaction-note')
    await typeInto('transaction-note', 'Lunch')

    // ✕ reads "Close" and names what it closes.
    button('Close the dialog').click()
    await settle()
    expect(pageText()).toContain('Discard your changes?')
    button('Keep editing').click()
    await settle()

    button('Cancel').click()
    await settle()
    expect(pageText()).toContain('Discard your changes?')
    expect(events.close).toBe(0)
  })

  it('hasChanges is false once saved or discarded', async () => {
    await openNew()
    await typeInto('transaction-amount', '12,50')
    expect(dialog.value!.hasChanges).toBe(true)
    dialog.value!.askDiscard()
    await settle()
    button('Discard').click()
    await settle()
    expect(events.close).toBe(1)
    expect(dialog.value!.hasChanges).toBe(false)

    target.value = null
    await settle()
    await openNew()
    expect(dialog.value!.hasChanges).toBe(false)
    await fillExpense()
    expect(dialog.value!.hasChanges).toBe(true)
    button('Save').click()
    await settle()
    expect(await rows()).toHaveLength(1)
    expect(dialog.value!.hasChanges).toBe(false)
  })

  it('TXN-14.10 hangs from a fixed top from md up, so its fields stay put as it grows or shrinks', async () => {
    await openNew()
    // The mask aligns it to the top (over PrimeVue's inline centring), 2vh down, at most 96vh
    // tall so the till case and a refused Save fit at 1280 × 800 (MTKR-204); below md the
    // phone's full-screen classes rule, as before. The PC grid's rows are 0.5rem apart.
    expect(document.querySelector('form > div.grid')!.className).toContain('gap-y-2')
    const mask = dialogEl().closest('.p-dialog-mask')!
    expect(mask.className.split(' ')).toContain('md:items-start!')
    expect(dialogEl().className.split(' ')).toEqual(
      expect.arrayContaining([
        'md:mt-[2vh]!',
        'md:max-h-[96vh]!',
        'max-md:m-0!',
        'max-md:top-[var(--vv-top,0px)]!',
      ]),
    )
  })

  it('TXN-14.16 from the amount, Tab reaches the currency and then the account: no dropdown Button between', async () => {
    await openNew()
    const stops = [
      ...dialogEl().querySelectorAll<HTMLElement>('input, button, [role=combobox], textarea'),
    ].filter((el) => el.tabIndex >= 0 && !el.hasAttribute('disabled'))
    const ids = stops.map((el) => el.id || el.getAttribute('aria-label'))
    const amount = ids.indexOf('transaction-amount')
    expect(ids.slice(amount, amount + 4)).toEqual([
      'transaction-amount',
      'transaction-currency',
      'transaction-account',
      'transaction-merchant',
    ])
  })

  it('tab order follows the form', async () => {
    const order = () =>
      [...dialogEl().querySelectorAll<HTMLElement>('input, [role=combobox], textarea')]
        .filter((el) => el.id !== '' && el.tabIndex >= 0)
        .map((el) => el.id)
        .filter((id, i, all) => all.indexOf(id) === i)
    await openNew()
    expect(order()).toEqual([
      'transaction-amount',
      'transaction-currency',
      'transaction-account',
      'transaction-merchant',
      'transaction-category',
      'transaction-date',
      'transaction-time',
      // "No exact time", beside the time, then the zone.
      'transaction-date-only',
      'transaction-date-zone',
      'transaction-place',
      'transaction-journey',
      'transaction-tags',
      'transaction-note',
    ])

    // A transfer: no currency (each amount is its account's), From then To; no journey; its
    // merchant, category and place under "More fields" (MTKR-314), which opens them under To.
    button('Transfer').click()
    await settle()
    expect(events.kind).toEqual(['transfer'])
    expect(order()).toEqual([
      'transaction-amount',
      'transaction-account-from',
      'transaction-account-to',
      'transaction-date',
      'transaction-time',
      // "No exact time", beside the time, then the zone.
      'transaction-date-only',
      'transaction-date-zone',
      'transaction-tags',
      'transaction-note',
    ])
    button('More fields: merchant, category and place').click()
    await settle()
    expect(order()).toEqual([
      'transaction-amount',
      'transaction-account-from',
      'transaction-account-to',
      'transaction-merchant',
      'transaction-category',
      'transaction-place',
      'transaction-date',
      'transaction-time',
      'transaction-date-only',
      'transaction-date-zone',
      'transaction-tags',
      'transaction-note',
    ])
  })

  describe('a transfer\'s "More fields" (MTKR-314)', () => {
    const MORE = 'More fields: merchant, category and place'
    const shownIds = () =>
      ['transaction-merchant', 'transaction-category', 'transaction-place'].filter(
        (id) => input(id) !== null,
      )

    it('TXN-03.23 TXN-03.22 a new transfer keeps Merchant, Category and Place under "More fields" after To; pressed, they show there, and stay', async () => {
      await openNew('transfer')
      expect(shownIds()).toEqual([])
      // No "+ Merchant" on a transfer: "More fields" holds it.
      expect(() => button('Add a merchant')).toThrow()
      const more = button(MORE)
      expect(more.textContent?.trim()).toBe('More fields')
      const at = (el: Element) => [...dialogEl().querySelectorAll('*')].indexOf(el)
      expect(at(input('transaction-account-to'))).toBeLessThan(at(more))
      expect(at(more)).toBeLessThan(at(input('transaction-date')))

      more.click()
      await settle()
      expect(shownIds()).toEqual([
        'transaction-merchant',
        'transaction-category',
        'transaction-place',
      ])
      expect(() => button(MORE)).toThrow()
      expect(activeId()).toBe('transaction-merchant')

      // A category picked and cleared again: the fields stay where the user is.
      await pick('transaction-category', 'gro')
      expect(input('transaction-category').value).toBe('Groceries')
      await focus('transaction-category')
      await typeInto('transaction-category', '')
      await focus('transaction-note')
      expect(shownIds()).toEqual([
        'transaction-merchant',
        'transaction-category',
        'transaction-place',
      ])

      // An income and an expense show theirs as before: an income's Merchant behind "+ Merchant".
      button('Income').click()
      await settle()
      expect(shownIds()).toEqual(['transaction-category', 'transaction-place'])
      expect(button('Add a merchant')).toBeTruthy()
      expect(() => button(MORE)).toThrow()
    })

    it('TXN-03.23 a transfer holding a category, or a merchant, shows them at once: switched from an expense, or saved', async () => {
      await openNew()
      await pick('transaction-category', 'gro')
      button('Transfer').click()
      await settle()
      expect(shownIds()).toEqual([
        'transaction-merchant',
        'transaction-category',
        'transaction-place',
      ])
      expect(input('transaction-category').value).toBe('Groceries')
      expect(() => button(MORE)).toThrow()

      // A saved transfer with a merchant opens with them in view.
      const rewe = [...useTagsStore().tags].find((t) => t.name === 'Rewe')!.id
      const saved = await transactionsRepo.create({
        account_id__from: revolut,
        account_id__to: cash,
        amount__from: eur(5000),
        amount__to: eur(5000),
        transaction_at: localMoment('2026-11-05T12:00:00.000+01:00', 'Europe/Berlin'),
        date_override: null,
        tags: [],
        categories: [{ category_id: null, amount__from: eur(5000), amount__to: eur(5000) }],
        location_lat: null,
        location_lon: null,
        location_id: null,
        merchant_id: rewe,
      })
      target.value = null
      await settle()
      await open({ mode: 'edit', id: saved.id })
      expect(shownIds()).toEqual([
        'transaction-merchant',
        'transaction-category',
        'transaction-place',
      ])
      expect(input('transaction-merchant').value).toBe('Rewe')
    })
  })

  describe('the refund switch', () => {
    const refundBox = () => input('transaction-refund')

    /** A new income of 30,00 into Revolut in `category` (typed by its start). */
    async function fillIncome(category: string) {
      await openNew('income')
      await choose('transaction-account', 'Revolut')
      await focus('transaction-amount')
      await typeInto('transaction-amount', '30,00')
      await pick('transaction-category', category)
    }

    it('TXN-03.24 shows on an income once a merchant is in the form, and follows the category until it is ticked', async () => {
      await tagsRepo.create({ kind: 'category', name: 'Salary', is_income: true })
      await useTagsStore().load()
      await openNew()
      expect(refundBox()).toBeNull()

      button('Income').click()
      await settle()
      // Only once "+ Merchant" put the merchant into the form (MTKR-314).
      expect(refundBox()).toBeNull()
      button('Add a merchant').click()
      await settle()
      expect(refundBox()).not.toBeNull()
      await pick('transaction-category', 'sal')
      expect(refundBox().checked).toBe(false)
      expect(dialogEl().textContent).toContain('Salary is an income category')

      await pick('transaction-category', 'gro')
      expect(refundBox().checked).toBe(true)
      expect(dialogEl().textContent).toContain('Groceries is not an income category')

      button('Expense').click()
      await settle()
      expect(refundBox()).toBeNull()
    })

    it('TXN-03.24 an income with a merchant, or with its switch stored, shows the switch when it opens', async () => {
      const rewe = (await tagsRepo.list('merchant')).find((t) => t.name === 'Rewe')!.id
      const income = (over: Partial<TransactionCreateInput>) =>
        transactionsRepo.create({
          account_id__from: null,
          account_id__to: revolut,
          amount__from: eur(3000),
          amount__to: eur(3000),
          transaction_at: localMoment('2026-11-05T12:00:00.000+01:00', 'Europe/Berlin'),
          date_override: null,
          tags: [],
          categories: [{ category_id: groceries, amount__from: eur(3000), amount__to: eur(3000) }],
          location_lat: null,
          location_lon: null,
          location_id: null,
          ...over,
        })
      const withMerchant = await income({ merchant_id: rewe })
      const stored = await income({ is_refund: false })
      const plain = await income({})

      await open({ mode: 'edit', id: withMerchant.id })
      expect(refundBox()).not.toBeNull()
      target.value = null
      await settle()
      await open({ mode: 'edit', id: stored.id })
      expect(refundBox()).not.toBeNull()
      expect(refundBox().checked).toBe(false)
      target.value = null
      await settle()
      await open({ mode: 'edit', id: plain.id })
      expect(refundBox()).toBeNull()
    })

    it('TXN-03.24 unticking a stored switch that now matches its category leaves the checkbox shown', async () => {
      await tagsRepo.create({ kind: 'category', name: 'Salary', is_income: true })
      await useTagsStore().load()
      await fillIncome('sal')
      button('Add a merchant').click()
      await settle()
      refundBox().click()
      await settle()
      await focus('transaction-amount')
      await press('Enter')
      const marked = (await rows())[0]!
      expect(marked.is_refund).toBe(true)

      target.value = null
      await settle()
      await open({ mode: 'edit', id: marked.id })
      expect(refundBox().checked).toBe(true)
      refundBox().click()
      await settle()
      // The pick equals Salary's answer, so the draft stores null again: the box stays for the opening.
      expect(refundBox()).not.toBeNull()
      expect(refundBox().checked).toBe(false)
    })

    it('TXN-03.12 saves nothing for an income left to its category, and a ticked switch against it', async () => {
      await tagsRepo.create({ kind: 'category', name: 'Salary', is_income: true })
      await useTagsStore().load()
      await fillIncome('sal')
      await press('Enter')
      const [plain] = await rows()
      expect(plain!.is_refund).toBeNull()

      target.value = null
      await settle()
      await fillIncome('sal')
      // The switch shows once a merchant is in the form (MTKR-314, TXN-03.24).
      button('Add a merchant').click()
      await settle()
      refundBox().click()
      await settle()
      expect(refundBox().checked).toBe(true)
      await focus('transaction-amount')
      await press('Enter')
      const marked = (await rows()).find((r) => r.id !== plain!.id)!
      expect(marked.is_refund).toBe(true)

      // Reopened: ticked, nothing changed; unticked, the saved row follows its category again.
      target.value = null
      await settle()
      await open({ mode: 'edit', id: marked.id })
      expect(refundBox().checked).toBe(true)
      expect(dialog.value!.hasChanges).toBe(false)
      refundBox().click()
      await settle()
      expect(dialog.value!.hasChanges).toBe(true)
      await focus('transaction-amount')
      await press('Enter')
      expect((await transactionsRepo.findById(marked.id))!.is_refund).toBeNull()
    })
  })

  it('Merchant on an income hides behind a Button', async () => {
    await openNew('income')
    expect(input('transaction-merchant')).toBeNull()
    const merchant = button('Merchant')
    expect(merchant.getAttribute('aria-label')).toBe('Add a merchant')
    // At the end of the form, after the note.
    expect(
      input('transaction-note').compareDocumentPosition(merchant) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy()

    merchant.click()
    await settle()

    expect(activeId()).toBe('transaction-merchant')
    expect(() => button('Merchant')).toThrow()
  })

  it('a refused save opens and focuses the second amount', async () => {
    // A KZT card paying GEL, with no rate known: the account amount must be typed.
    useLayoutStore().lastAccounts = { from: await account('Kaspi', 'KZT'), to: null }
    await openNew()
    await fillExpense('18')
    await focus('transaction-currency')
    await typeInto('transaction-currency', 'GEL')
    await focus('transaction-note')
    expect(input('transaction-second-amount').value).toBe('')

    button('Save').click()
    await settle()

    const reason = 'Type the amount in KZT to save'
    expect(reasonLine()?.textContent?.trim()).toBe(reason)
    expect(activeId()).toBe('transaction-second-amount')
    expect(reasonUnder('transaction-second-amount')).toBe(reason)
    expect(input('transaction-second-amount').getAttribute('aria-invalid')).toBe('true')
    expect(await rows()).toEqual([])

    await typeInto('transaction-second-amount', '3650')
    await press('Enter')
    expect(await rows()).toEqual([])
    await press('Enter')
    expect(await rows()).toHaveLength(1)
    const [row] = await rows()
    // Kept as typed.
    expect(row!.amount__from).toEqual(moneyAmount(3650, 0, 'KZT'))
    expect(row!.amount__to).toEqual(moneyAmount(18, 0, 'GEL'))
  })

  it.each([
    ['not committed yet', false],
    ['committed', true],
  ])(
    'unparsed text in the account amount (%s) moves with it to another row on a kind switch',
    async (_, committed) => {
      // A KZT card paying 18 lari at a stored rate: the KZT amount is derived.
      const kaspi = await account('Kaspi', 'KZT')
      useLayoutStore().lastAccounts = { from: kaspi, to: kaspi }
      await appliedRepo.setManual(todayLocal(), 'GEL', 'KZT', 200)
      await openNew()
      await fillExpense('18')
      await focus('transaction-currency')
      await typeInto('transaction-currency', 'GEL')
      await focus('transaction-note')
      await focus('transaction-second-amount')
      // Derived: the empty field shows it faint, like a placeholder.
      expect(input('transaction-second-amount').value).toBe('')
      expect(
        input('transaction-second-amount').parentElement!.querySelector('[data-guide=derived]')
          ?.textContent,
      ).toContain('3600')
      await typeInto('transaction-second-amount', '12a')
      if (committed) await focus('transaction-note')

      // An income: the account amount stands in the To account's row now.
      button('Income').click()
      await settle()

      expect(input('transaction-second-amount').value).toBe('12a')
      expect(reasonUnder('transaction-second-amount')).toBe('Not an amount')
      button('Save').click()
      await settle()
      expect(reasonLine()?.textContent?.trim()).toBe('Not an amount')
      expect(activeId()).toBe('transaction-second-amount')
      expect(await rows()).toEqual([])
    },
  )

  it('a fee in one currency shows both amounts, so it reopens as saved', async () => {
    const saved = await transactionsRepo.create({
      account_id__from: revolut,
      account_id__to: cash,
      amount__from: eur(10000),
      amount__to: eur(9950),
      transaction_at: localMoment('2026-10-30T09:12:00.000+01:00', 'Europe/Berlin'),
      date_override: null,
      tags: [],
      categories: [{ category_id: groceries, amount__from: eur(10000), amount__to: eur(9950) }],
      location_lat: null,
      location_lon: null,
      location_id: null,
    })
    await open({ mode: 'edit', id: saved.id })
    expect(input('transaction-amount').value).toBe('100.00')
    expect(input('transaction-second-amount').value).toBe('99.50')
    expect(dialog.value!.hasChanges).toBe(false)

    button('Save').click()
    await settle()

    expect(events.close).toBe(1)
    const row = (await transactionsRepo.findById(saved.id))!
    expect(row.updated_at_utc).toEqual(saved.updated_at_utc)
  })

  // --- A spread purchase (PILE-08.9) ------------------------------------------------------------

  const spreadNote = () => document.querySelector('[data-spread-note]')

  /** An expense of 100.00 spread in a budget "Furniture", the move written straight into the table. */
  async function spreadPurchase() {
    const saved = await transactionsRepo.create({
      account_id__from: revolut,
      account_id__to: null,
      amount__from: eur(10000),
      amount__to: eur(10000),
      transaction_at: localMoment('2026-10-30T09:12:00.000+01:00', 'Europe/Berlin'),
      date_override: null,
      tags: [],
      categories: [{ category_id: groceries, amount__from: eur(10000), amount__to: eur(10000) }],
      location_lat: null,
      location_lon: null,
      location_id: null,
    })
    const now = new Date().toISOString()
    await db.run(
      'INSERT INTO budgets (id, name, created_at_utc, updated_at_utc) VALUES (?, ?, ?, ?)',
      ['bgt000000001', 'Furniture', now, now],
    )
    await db.run(
      `INSERT INTO budget_moves (id, made_on, budget_id__from, period_date__from, budget_id__to,
         period_date__to, amount_value, amount_scale, amount_currency, spread_of,
         created_at_utc, updated_at_utc)
       VALUES (?, '2026-10-30', 'bgt000000001', '2026-11-16', 'bgt000000001', '2026-10-30',
         5000, 2, 'EUR', ?, ?, ?)`,
      [newId(), saved.id, now, now],
    )
    await open({ mode: 'edit', id: saved.id })
    return saved
  }

  it('PILE-08.9 changing the amount of a spread purchase notes that the spread no longer fits, and Save stays enabled', async () => {
    await spreadPurchase()
    expect(spreadNote()).toBeNull()
    // The amount is committed when the field is left, as for every other rule of the dialog.
    await typeInto('transaction-amount', '120')
    await focus('transaction-note')
    expect(spreadNote()?.textContent?.trim()).toBe(
      "This purchase is spread over later periods of Furniture. After this change the spread no longer fits: use Redo the spread on its row on Furniture's page.",
    )
    expect(button('Save').disabled).toBe(false)
    // Typing the saved amount back takes the note away.
    await focus('transaction-amount')
    await typeInto('transaction-amount', '100.00')
    await focus('transaction-note')
    expect(spreadNote()).toBeNull()
  })

  it('PILE-08.9 with the budgets not read, a change of note or category of a spread purchase gives no note', async () => {
    await spreadPurchase()
    await typeInto('transaction-note', 'a sofa')
    expect(spreadNote()).toBeNull()
    await pick('transaction-category', 'Drugstore')
    expect(spreadNote()).toBeNull()
  })

  it('PILE-08.9 changing the amount of a purchase that was never spread gives no note', async () => {
    const saved = await transactionsRepo.create({
      account_id__from: revolut,
      account_id__to: null,
      amount__from: eur(10000),
      amount__to: eur(10000),
      transaction_at: localMoment('2026-10-30T09:12:00.000+01:00', 'Europe/Berlin'),
      date_override: null,
      tags: [],
      categories: [{ category_id: groceries, amount__from: eur(10000), amount__to: eur(10000) }],
      location_lat: null,
      location_lon: null,
      location_id: null,
    })
    await open({ mode: 'edit', id: saved.id })
    await typeInto('transaction-amount', '120')
    await focus('transaction-note')
    expect(spreadNote()).toBeNull()
  })

  it('PILE-08.11 while the budgets are not read, a changed day of a spread purchase gives no note (only the amount is known)', async () => {
    await spreadPurchase()
    await focus('transaction-date')
    await typeInto('transaction-date', '2026-12-03')
    await focus('transaction-note')
    expect(spreadNote()).toBeNull()
  })

  // --- When (§6.6) ------------------------------------------------------------------------------

  const NOT_A_DATE = 'Not a date: type it as 2026-10-24'

  it('Enter on a bad date refuses Save and stays there', async () => {
    await openNew()
    await fillExpense()
    await focus('transaction-date')
    await typeInto('transaction-date', '2026-02-30')

    // Confirmed, it says why; the next Enter is refused like Save.
    await press('Enter')
    expect(reasonUnder('transaction-date')).toBe(NOT_A_DATE)
    expect(reasonLine()).toBeNull()
    await press('Enter')

    expect(await rows()).toEqual([])
    expect(reasonLine()?.textContent?.trim()).toBe(NOT_A_DATE)
    expect(reasonUnder('transaction-date')).toBe(NOT_A_DATE)
    expect(activeId()).toBe('transaction-date')
    expect(input('transaction-date').value).toBe('2026-02-30')
    expect(dialog.value!.hasChanges).toBe(true)

    // An ISO date typed by keyboard, confirmed, and Enter saves on that day.
    await typeInto('transaction-date', '2026-10-15')
    await press('Enter')
    expect(await rows()).toEqual([])
    await press('Enter')
    expect(await rows()).toHaveLength(1)
    expect(wallOf((await rows())[0]!.transaction_at).day).toBe('2026-10-15')
  })

  it("TZ-01.1 TZ-06.1 accounted for stores the day at the transaction's time", async () => {
    await openNew()
    await fillExpense()
    await focus('transaction-date')
    await typeInto('transaction-date', '2026-10-28')
    await focus('transaction-time')
    await typeInto('transaction-time', '9:12')
    await focus('transaction-note')

    button('Accounted for another day').click()
    await settle()
    expect(activeId()).toBe('transaction-override')
    await typeInto('transaction-override', '2026-11-01')
    await press('Enter')
    await press('Enter')

    expect(await rows()).toHaveLength(1)
    const [row] = await rows()
    expect(row!.transaction_at).toEqual(momentFromWall('2026-10-28', '09:12', deviceZone()))
    expect(row!.date_override).toEqual(momentFromWall('2026-11-01', '09:12', deviceZone()))
  })

  it('Remove takes the day away, a bad one with it', async () => {
    await openNew()
    await fillExpense()
    button('Accounted for another day').click()
    await settle()
    await typeInto('transaction-override', '2026-13-01')

    button('Save').click()
    await settle()
    expect(reasonLine()?.textContent?.trim()).toBe(NOT_A_DATE)
    expect(activeId()).toBe('transaction-override')

    button('Not accounted for another day').click()
    await settle()
    expect(input('transaction-override')).toBeNull()
    expect(reasonLine()).toBeNull()
    expect(document.activeElement).toBe(button('Accounted for another day'))

    button('Save').click()
    await settle()
    expect(await rows()).toHaveLength(1)
    expect((await rows())[0]!.date_override).toBeNull()
  })

  it('Escape in the calendar closes the calendar only', async () => {
    await openNew()
    button('Pick a date').click()
    await settle()
    // A key on the day shown, inside the calendar (drawn outside the dialog).
    const today = document.querySelector<HTMLElement>('.p-popover [aria-selected=true]')!
    today.dispatchEvent(
      new KeyboardEvent('keydown', {
        key: 'Escape',
        code: 'Escape',
        bubbles: true,
        cancelable: true,
      }),
    )
    await settle()

    expect(document.querySelector('.p-popover')).toBeNull()
    expect(events.close).toBe(0)
    expect(pageText()).not.toContain('Discard your changes?')
  })

  /** A EUR expense saved at `at`, accounted for on `override`. */
  const savedRow = (at: LocalMoment, override: LocalMoment | null) =>
    transactionsRepo.create({
      account_id__from: revolut,
      account_id__to: null,
      amount__from: eur(1250),
      amount__to: eur(1250),
      transaction_at: at,
      date_override: override,
      tags: [],
      categories: [{ category_id: groceries, amount__from: eur(1250), amount__to: eur(1250) }],
      location_lat: null,
      location_lon: null,
      location_id: null,
    })
  /** Saved on 30 Oct at 09:12:41 in Tbilisi, accounted for on 1 Nov (at 00:00). */
  const tbilisiRow = () =>
    savedRow(
      localMoment('2026-10-30T09:12:41.500+04:00', 'Asia/Tbilisi'),
      localMoment('2026-11-01T00:00:00.000+04:00', 'Asia/Tbilisi'),
    )

  it('TZ-03.1 TZ-03.3 names the zone of an edited row from elsewhere, which reopens as saved', async () => {
    const { zone, words } = otherZone(new Date('2026-10-30T05:00:00Z'))
    const saved = await savedRow(
      momentFromWall('2026-10-30', '09:12', zone),
      momentFromWall('2026-11-01', '00:00', zone),
    )
    await open({ mode: 'edit', id: saved.id })

    expect(input('transaction-date').value).toBe('2026-10-30')
    expect(input('transaction-time').value).toBe('09:12')
    // The zone picker names it; the note "kept as saved" is gone (stories-build design §8.2).
    expect(pageText()).toContain(words)
    expect(pageText()).not.toContain('kept as saved')
    expect(input('transaction-override').value).toBe('2026-11-01')
    expect(dialog.value!.hasChanges).toBe(false)

    // An unchanged Save writes nothing.
    button('Save').click()
    await settle()
    expect(events.close).toBe(1)
    expect((await transactionsRepo.findById(saved.id))!.updated_at_utc).toEqual(
      saved.updated_at_utc,
    )
  })

  it('TZ-03.2 another day for an edited row keeps its zone', async () => {
    const saved = await tbilisiRow()
    await open({ mode: 'edit', id: saved.id })

    await focus('transaction-date')
    await typeInto('transaction-date', '2026-10-29')
    await press('Enter')
    expect(events.close).toBe(0)
    await press('Enter')

    expect(events.close).toBe(1)
    const row = (await transactionsRepo.findById(saved.id))!
    expect(row.transaction_at).toEqual(localMoment('2026-10-29T09:12:00.000+04:00', 'Asia/Tbilisi'))
    // The day it is accounted for did not change: left as stored.
    expect(row.date_override).toEqual(saved.date_override)
  })

  it('a day moved across the fall-back takes the offset of its new day', async () => {
    // 24 Oct is summer time in Berlin (+2); 26 Oct, after 25 Oct's fall-back, is not (+1).
    const saved = await savedRow(
      localMoment('2026-10-24T09:12:00.000+02:00', 'Europe/Berlin'),
      null,
    )
    await open({ mode: 'edit', id: saved.id })
    // The zone picker names the row's zone, on any device, with the offset of the time shown.
    expect(pageText()).toContain('Berlin time (UTC+2)')

    await focus('transaction-date')
    await typeInto('transaction-date', '2026-10-26')
    await focus('transaction-note')
    expect(pageText()).toContain('Berlin time (UTC+1)')
    button('Save').click()
    await settle()

    expect(events.close).toBe(1)
    expect((await transactionsRepo.findById(saved.id))!.transaction_at).toEqual(
      localMoment('2026-10-26T09:12:00.000+01:00', 'Europe/Berlin'),
    )
  })

  it('an emptied day it is accounted for keeps its row until Remove, and saves none', async () => {
    const saved = await tbilisiRow()
    await open({ mode: 'edit', id: saved.id })

    await focus('transaction-override')
    await typeInto('transaction-override', '')
    await focus('transaction-note')

    // The row stays where the user is working, emptied.
    expect(input('transaction-override')).not.toBeNull()
    expect(input('transaction-override').value).toBe('')
    expect(() => button('Accounted for another day')).toThrow()
    button('Save').click()
    await settle()
    expect(events.close).toBe(1)
    expect((await transactionsRepo.findById(saved.id))!.date_override).toBeNull()
  })

  it('TZ-01.6 a future date saves (a planned row)', async () => {
    await openNew()
    await fillExpense()
    await focus('transaction-date')
    await typeInto('transaction-date', '2027-03-15')

    await press('Enter')
    await press('Enter')

    expect(await rows()).toHaveLength(1)
    expect(wallOf((await rows())[0]!.transaction_at).day).toBe('2027-03-15')
  })

  // --- Edit mode and delete (§5, §9, UX18–19) -----------------------------------------------

  const title = () => dialogEl().querySelector('h2')!
  /** The question standing in for the footer, by the name it is given; null when none asks. */
  const footerQuestion = () =>
    document.querySelector<HTMLElement>('[role=dialog] .p-dialog-footer [role=group]')

  it('TZ-03.4 edit opens as saved, titled with its date', async () => {
    rateService.ensure.mockClear()
    // jsdom has none: a request for the position would show here.
    const asked = vi.fn()
    Object.defineProperty(navigator, 'geolocation', {
      configurable: true,
      value: { getCurrentPosition: asked },
    })
    try {
      // 200 € from Revolut to a GEL account in Tbilisi: two currencies, another zone.
      const { zone, words } = otherZone(new Date('2026-10-30T05:00:00Z'))
      const tbc = await account('TBC Travel', 'GEL')
      const saved = await transactionsRepo.create({
        account_id__from: revolut,
        account_id__to: tbc,
        amount__from: eur(20000),
        amount__to: moneyAmount(62000, 2, 'GEL'),
        transaction_at: momentFromWallSeconds('2026-10-30', '09:12:41', zone),
        date_override: null,
        tags: [],
        categories: [
          {
            category_id: groceries,
            amount__from: eur(20000),
            amount__to: moneyAmount(62000, 2, 'GEL'),
          },
        ],
        location_lat: null,
        location_lon: null,
        location_id: null,
      })
      await open({ mode: 'edit', id: saved.id })

      // "Edit transfer", the stored date and time under it, the kind switch beside it.
      expect(title().textContent?.trim()).toBe('Edit transfer')
      expect(title().classList).not.toContain('sr-only')
      const savedAt = `${formatDayHeader('2026-10-30', todayLocal())}, ${timeInputText('09:12')}`
      expect(title().nextElementSibling?.textContent?.trim()).toBe(savedAt)
      const header = dialogEl().querySelector('.p-dialog-header')!
      expect(header.contains(button('Transfer'))).toBe(true)
      expect(pageText()).toContain(words)

      // Every value as typed: nothing faint, nothing to reset, no position or rate asked for.
      expect(input('transaction-amount').value).toBe('200.00')
      expect(input('transaction-second-amount').value).toBe('620.00')
      expect(dialogEl().querySelectorAll(`.${DERIVED_CLASS}`)).toHaveLength(0)
      const resets = [...dialogEl().querySelectorAll('button')].filter((b) =>
        /^(Reset|Use the rate)/.test(b.getAttribute('aria-label') ?? b.textContent?.trim() ?? ''),
      )
      expect(resets).toEqual([])
      await settle()
      expect(asked).not.toHaveBeenCalled()
      expect(rateService.ensure).not.toHaveBeenCalled()
      expect(dialog.value!.hasChanges).toBe(false)

      // A new transaction has no Delete; a saved one has it at the footer's left.
      const del = button('Delete this transaction')
      expect(del.textContent?.trim()).toBe('Delete')
      expect(del.closest('.p-dialog-footer')).not.toBeNull()
    } finally {
      delete (navigator as { geolocation?: unknown }).geolocation
    }
  })

  // --- The auto note: what an import read, read-only, in edit mode only ---------------------

  const BANK_LINE = {
    source: 'bank statement',
    text: 'POS 4021 REWE MARKT GMBH BERLIN',
    booked: '2026-10-29',
  }
  /** A saved row with `auto` as what an import read (null: entered by hand). */
  const importedRow = (auto: Record<string, unknown> | null) =>
    transactionsRepo.create({
      account_id__from: revolut,
      account_id__to: null,
      amount__from: eur(1250),
      amount__to: eur(1250),
      transaction_at: localMoment('2026-10-30T09:12:00.000+01:00', 'Europe/Berlin'),
      date_override: null,
      tags: [],
      categories: [{ category_id: groceries, amount__from: eur(1250), amount__to: eur(1250) }],
      location_lat: null,
      location_lon: null,
      location_id: null,
      description__user: 'Weekly shop',
      description__auto: auto,
    })
  const autoNote = () => document.getElementById('transaction-auto-note') as HTMLTextAreaElement

  it('an edited row with an auto note shows it read-only, right after the Note', async () => {
    const saved = await importedRow(BANK_LINE)
    await open({ mode: 'edit', id: saved.id })

    const note = autoNote()
    expect(note.tagName).toBe('TEXTAREA')
    expect(note.readOnly).toBe(true)
    expect(note.value).toBe(
      'POS 4021 REWE MARKT GMBH BERLIN\nStatement: bank statement\nBooked: 2026-10-29',
    )
    // Named by its label, faint as a derived value is, its source in the title.
    expect(document.querySelector('label[for="transaction-auto-note"]')?.textContent?.trim()).toBe(
      'Auto note',
    )
    expect(note.className).toContain(DERIVED_CLASS)
    expect(note.getAttribute('title')).toBe('Read by an import · read-only')
    // Right after the Note.
    const order = [...dialogEl().querySelectorAll('input, textarea')].map((el) => el.id)
    expect(order.indexOf('transaction-auto-note')).toBe(order.indexOf('transaction-note') + 1)
    expect(dialog.value!.hasChanges).toBe(false)
  })

  it('an unchanged Save writes nothing; a changed one keeps the auto note as stored', async () => {
    const saved = await importedRow(BANK_LINE)
    await open({ mode: 'edit', id: saved.id })

    button('Save').click()
    await settle()
    expect(events.close).toBe(1)
    const unchanged = (await transactionsRepo.findById(saved.id))!
    expect(unchanged.updated_at_utc).toEqual(saved.updated_at_utc)
    expect(unchanged.description__auto).toEqual(BANK_LINE)

    target.value = null
    await settle()
    await open({ mode: 'edit', id: saved.id })
    await focus('transaction-note')
    await typeInto('transaction-note', 'Weekly shop, and wine')
    button('Save').click()
    await settle()
    expect(events.close).toBe(2)
    const changed = (await transactionsRepo.findById(saved.id))!
    expect(changed.description__user).toBe('Weekly shop, and wine')
    expect(changed.description__auto).toEqual(BANK_LINE)
  })

  it('a row with no auto note, or an empty one, shows no field', async () => {
    for (const auto of [null, {}, { text: '', ref: null }]) {
      const saved = await importedRow(auto)
      await open({ mode: 'edit', id: saved.id })
      expect(autoNote()).toBeNull()
      expect(pageText()).not.toContain('Auto note')
      target.value = null
      await settle()
    }
  })

  it('a new transaction never shows the auto note', async () => {
    await openNew()
    expect(autoNote()).toBeNull()
    expect(pageText()).not.toContain('Auto note')
  })

  it('a new transaction has no Delete', async () => {
    await openNew()
    expect(() => button('Delete this transaction')).toThrow()
  })

  it('Delete asks in the footer with the focus on Keep, and Enter keeps it', async () => {
    const saved = await tbilisiRow()
    await open({ mode: 'edit', id: saved.id })
    button('Delete this transaction').focus()
    button('Delete this transaction').click()
    await settle()

    // The question replaces the footer in place; Keep has the focus.
    expect(footerQuestion()?.textContent).toContain('Delete this transaction?')
    expect(() => button('Save')).toThrow()
    expect(() => button('Delete this transaction')).toThrow()
    expect(document.activeElement?.textContent?.trim()).toBe('Keep')

    // Enter where the focus is presses Keep (the browser's part: jsdom clicks nothing); neither
    // the keydown nor Ctrl+Enter deletes or saves.
    await press('Enter')
    await press('Enter', { ctrlKey: true })
    expect(events.deleted).toEqual([])
    expect(footerQuestion()).not.toBeNull()
    ;(document.activeElement as HTMLElement).click()
    await settle()

    expect(footerQuestion()).toBeNull()
    expect(events.close).toBe(0)
    expect(await transactionsRepo.findById(saved.id)).not.toBeNull()
    // Back to the Delete Button it was asked from.
    expect(document.activeElement).toBe(button('Delete this transaction'))

    // Escape answers Keep too.
    button('Delete this transaction').click()
    await settle()
    expect(footerQuestion()).not.toBeNull()
    await press('Escape')
    expect(footerQuestion()).toBeNull()
    expect(events.close).toBe(0)
    expect(document.activeElement).toBe(button('Delete this transaction'))
    expect(await transactionsRepo.findById(saved.id)).not.toBeNull()
  })

  it('Delete deletes it and closes, after an edit too, without asking', async () => {
    const saved = await tbilisiRow()
    await open({ mode: 'edit', id: saved.id })
    await focus('transaction-amount')
    await typeInto('transaction-amount', '20')
    expect(dialog.value!.hasChanges).toBe(true)

    button('Delete this transaction').click()
    await settle()
    button('Delete').click()
    await settle()

    expect(events.deleted).toEqual([saved.id])
    expect(events.close).toBe(1)
    expect(pageText()).not.toContain('Discard your changes?')
    expect(dialog.value!.hasChanges).toBe(false)
    // Deleted as it was saved: the amount typed was not written.
    expect(await transactionsRepo.findById(saved.id)).toBeNull()
    expect(
      await db.exec('SELECT amount_value__from FROM transactions WHERE id = ?', [saved.id]),
    ).toEqual([{ amount_value__from: 1250 }])
  })

  it('a Delete that fails says why, with the footer back', async () => {
    const saved = await tbilisiRow()
    await open({ mode: 'edit', id: saved.id })
    vi.spyOn(transactionsRepo, 'softDelete').mockRejectedValueOnce(new Error('disk full'))

    button('Delete this transaction').click()
    await settle()
    button('Delete').click()
    await settle()

    expect(events.deleted).toEqual([])
    expect(events.close).toBe(0)
    expect(footerQuestion()).toBeNull()
    expect(document.querySelector('[role=dialog] [role=alert]')?.textContent).toContain(
      'Could not delete. disk full',
    )
    expect(button('Delete this transaction')).toBeTruthy()
    expect(button('Save')).toBeTruthy()
  })

  it('keeps an archived account, marked', async () => {
    const saved = await savedRow(
      localMoment('2026-10-30T09:12:00.000+01:00', 'Europe/Berlin'),
      null,
    )
    await accountsRepo.archive(revolut)
    await tagsRepo.archive(groceries)
    await open({ mode: 'edit', id: saved.id })

    const account = input('transaction-account').closest('.p-select')!
    expect(account.textContent?.trim()).toBe('Revolut (archived)')
    expect(input('transaction-category').value).toBe('Groceries (archived)')
    expect(dialog.value!.hasChanges).toBe(false)

    // Saved unchanged: both stay.
    button('Save').click()
    await settle()
    expect(events.close).toBe(1)
    const row = (await transactionsRepo.findById(saved.id))!
    expect(row.account_id__from).toBe(revolut)
    expect(row.categories[0]!.category_id).toBe(groceries)
    expect(row.updated_at_utc).toEqual(saved.updated_at_utc)
  })

  // Design §6.8, UX12: one line right above Save, while the switch is off and a journey is under
  // way; each journey offered once per device.
  describe('the journey offer', () => {
    const today = todayLocal()
    const offer = () => document.querySelector<HTMLElement>('[data-journey-offer]')
    /** The offer's question, Buttons and any error, one part after another. */
    const offerText = () => {
      const shown = offer()
      return shown === null
        ? null
        : [...shown.querySelectorAll('p, button, [role=alert]')]
            .map((part) => part.textContent?.trim())
            .join(' ')
    }
    /** The source a derived input names; null while it is typed. */
    const derivedFrom = (id: string) =>
      input(id).closest(`.${DERIVED_CLASS}`) === null
        ? null
        : (input(id).closest('[title]')?.getAttribute('title') ?? null)
    async function reopen(kind: TransactionKind = 'expense') {
      target.value = null
      await settle()
      await openNew(kind)
    }

    it('offers a journey under way once, and keeps it while the dialog is open', async () => {
      const lisbon = await tag('journey', 'Lisbon', { start_date: today })
      await openNew()
      expect(offerText()).toBe('Lisbon is under way. Join it on this device? Not now Join')
      // In the footer, above the reason line and Save; the fields above it never move for it.
      const footer = offer()!.closest('.p-dialog-footer')!
      const save = button('Save')
      expect(footer.contains(save)).toBe(true)
      expect(offer()!.compareDocumentPosition(save) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()

      // Marked offered at once, on this device; still offered while the dialog is open.
      await vi.waitFor(async () =>
        expect(await settingsRepo.get(LayoutKeys.offeredJourneys)).toEqual([lisbon]),
      )
      await focus('transaction-amount')
      await typeInto('transaction-amount', '12,50')
      await focus('transaction-category')
      expect(offer()).not.toBeNull()
      button('Income').click()
      await settle()
      expect(offer()).not.toBeNull()

      // The next new expense: offered already, so none; the switch stays off.
      await reopen()
      expect(offer()).toBeNull()
      expect(useLayoutStore().onJourney).toBe(false)
      expect(input('transaction-journey').value).toBe('')
    })

    it('Not now hides it', async () => {
      const lisbon = await tag('journey', 'Lisbon', { start_date: today })
      await openNew()
      button('Not now').click()
      await settle()
      expect(offer()).toBeNull()
      expect(useLayoutStore().onJourney).toBe(false)
      expect(input('transaction-journey').value).toBe('')
      // Not back with another kind either.
      button('Income').click()
      await settle()
      expect(offer()).toBeNull()

      // Another journey under way meanwhile (a sync) is marked offered as it comes: it shows.
      const porto = (
        await tagsRepo.create({
          kind: 'journey',
          name: 'Porto',
          parent_id: lisbon,
          details: { ...noDetails(), start_date: today },
        })
      ).id
      await useTagsStore().load()
      await settle()
      expect(offerText()).toBe('Porto is under way. Join it on this device? Not now Join')
      expect(await settingsRepo.get(LayoutKeys.offeredJourneys)).toEqual([lisbon, porto])
    })

    it('TXN-09.3 a journey that gets under way while "Discard your changes?" shows is marked offered only once its line shows', async () => {
      await openNew()
      await typeInto('transaction-amount', '12,50')
      await press('Escape')
      expect(pageText()).toContain('Discard your changes?')

      // A sync brings a journey under way: the question stands in for the line, so nothing is marked.
      const lisbon = await tag('journey', 'Lisbon', { start_date: today })
      await useTagsStore().load()
      await settle()
      expect(offer()).toBeNull()
      expect(await settingsRepo.get(LayoutKeys.offeredJourneys)).toBeNull()

      // The question goes away: the offer comes, and is marked as it shows.
      await press('Escape')
      expect(pageText()).not.toContain('Discard your changes?')
      expect(offerText()).toBe('Lisbon is under way. Join it on this device? Not now Join')
      await vi.waitFor(async () =>
        expect(await settingsRepo.get(LayoutKeys.offeredJourneys)).toEqual([lisbon]),
      )
    })

    it('ACCT-07.23 a dialog opened on Correction offers no journey until a transaction kind is chosen', async () => {
      await tag('journey', 'Lisbon', { start_date: today })
      target.value = { mode: 'new', kind: 'correction' }
      await vi.waitFor(() => expect(input('correction-amount')).not.toBeNull())
      await settle()
      expect(offer()).toBeNull()
      expect(await settingsRepo.get(LayoutKeys.offeredJourneys)).toBeNull()

      button('Expense').click()
      await settle()
      expect(offerText()).toBe('Lisbon is under way. Join it on this device? Not now Join')
    })

    it('ACCT-07.23 a dialog opened on Correction asks for no day rate until a transaction kind is chosen', async () => {
      await tag('journey', 'Lisbon', { start_date: today, currency: 'GEL' })
      useLayoutStore().onJourney = true
      rateService.ensure.mockClear()
      target.value = { mode: 'new', kind: 'correction' }
      await vi.waitFor(() => expect(input('correction-amount')).not.toBeNull())
      await settle()
      expect(rateService.ensure).not.toHaveBeenCalled()

      button('Expense').click()
      await settle()
      expect(input('transaction-currency').value).toBe('GEL')
      expect(rateService.ensure).toHaveBeenCalled()
    })

    it('Join fills in the journey; a price already typed keeps the currency it was typed in', async () => {
      const lisbon = await tag('journey', 'Lisbon', { start_date: today, currency: 'GEL' })
      await openNew()
      await focus('transaction-amount')
      await typeInto('transaction-amount', '12,50')
      await focus('transaction-category')
      // Typed under the account's EUR: EUR is typed with it.
      expect(input('transaction-currency').value).toBe('EUR')
      expect(derivedFrom('transaction-currency')).toBeNull()

      button('Join Lisbon on this device').click()
      await settle()

      expect(offer()).toBeNull()
      expect(useLayoutStore().onJourney).toBe(true)
      expect(await settingsRepo.get(LayoutKeys.onJourney)).toBe(true)
      // The journey, derived; the price stays 12.50 EUR, as typed.
      expect(input('transaction-journey').value).toBe('Lisbon')
      expect(derivedFrom('transaction-journey')).toBe('under way')
      expect(input('transaction-currency').value).toBe('EUR')
      expect(derivedFrom('transaction-currency')).toBeNull()
      expect(input('transaction-amount').value).toBe('12,50')
      expect(derivedFrom('transaction-amount')).toBeNull()

      // One currency still: the row saves 12.50 EUR on the journey.
      expect(input('transaction-second-amount')).toBeNull()
      await pick('transaction-category', 'gro')
      button('Save').click()
      await settle()
      const [row] = await rows()
      expect(row).toMatchObject({
        journey_id: lisbon,
        amount__from: eur(1250),
        amount__to: eur(1250),
      })

      // On from now on: the next new expense starts on Lisbon, in its currency.
      await reopen()
      expect(input('transaction-journey').value).toBe('Lisbon')
      expect(input('transaction-currency').value).toBe('GEL')
      expect(offer()).toBeNull()
      expect(await settingsRepo.get(LayoutKeys.offeredJourneys)).toEqual([lisbon])
    })

    it('a Join that could not be kept says so, and the offer stays', async () => {
      await tag('journey', 'Lisbon', { start_date: today })
      await openNew()
      const set = settingsRepo.set.bind(settingsRepo)
      vi.spyOn(settingsRepo, 'set').mockImplementation(async (key, value) => {
        if (key.key === LayoutKeys.onJourney.key) throw new Error('disk full')
        await set(key, value)
      })

      button('Join Lisbon on this device').click()
      await settle()

      expect(useLayoutStore().onJourney).toBe(false)
      expect(offerText()).toContain('Could not join Lisbon on this device. disk full')
      expect(input('transaction-journey').value).toBe('')
    })

    it.each([
      ['Join', 'Join Lisbon on this device'],
      ['Not now', 'Not now'],
    ])('TXN-09.8 %s gives the focus back to the amount on the PC', async (_, label) => {
      await tag('journey', 'Lisbon', { start_date: today })
      await openNew()
      await focus('transaction-category')
      expect(activeId()).toBe('transaction-category')
      button(label).click()
      await settle()
      expect(offer()).toBeNull()
      expect(activeId()).toBe('transaction-amount')
    })

    it.each([
      ['Join', 'Join Lisbon on this device'],
      ['Not now', 'Not now'],
    ])(
      'TXN-09.8 %s leaves the focus alone on the phone, where it would raise the keyboard',
      async (_, label) => {
        await tag('journey', 'Lisbon', { start_date: today })
        // A phone-wide window: the dialog reads it as it is set up, so it is mounted again.
        wrapper?.unmount()
        document.body.innerHTML = ''
        vi.stubGlobal(
          'matchMedia',
          (query: string) =>
            ({
              matches: query === '(max-width: 767.98px)',
              media: query,
              addEventListener: () => {},
              removeEventListener: () => {},
            }) as unknown as MediaQueryList,
        )
        target.value = null
        wrapper = mount(
          defineComponent({
            setup: () => () =>
              h(TransactionDialog, {
                target: target.value,
                listAccountId: null,
                refusal: null,
                onClose: () => events.close++,
              }),
          }),
          {
            attachTo: document.body,
            global: { plugins: [pinia, [PrimeVue, { theme: { preset: Aura } }]] },
          },
        )
        target.value = { mode: 'new', kind: 'expense' }
        await vi.waitFor(() => expect(offer()).not.toBeNull())
        await settle()
        // The focus is elsewhere (on no field): a press of either Button leaves it so.
        ;(document.activeElement as HTMLElement).blur()
        expect(document.activeElement).toBe(document.body)
        button(label).click()
        await settle()
        expect(offer()).toBeNull()
        expect(document.activeElement).toBe(document.body)
      },
    )

    it('not on transfers', async () => {
      await tag('journey', 'Lisbon', { start_date: today })
      await openNew('transfer')
      expect(offer()).toBeNull()
      expect(input('transaction-journey')).toBeNull()
      // Not offered, so not marked: an expense offers it.
      expect(await settingsRepo.get(LayoutKeys.offeredJourneys)).toBeNull()
      button('Expense').click()
      await settle()
      expect(offerText()).toBe('Lisbon is under way. Join it on this device? Not now Join')
    })
  })
})
