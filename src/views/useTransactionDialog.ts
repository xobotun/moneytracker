// The transaction dialog's state (docs/plans/2026-11-01-transaction-dialog-design.md): the pure
// draft (src/transactions/draft.ts) over the stores, the day's rates, the position and the journey
// under way, and Save. Nothing here waits for the network before saving: a rate or a position that
// arrives late only fills in what is still derived (§2, §10).
import {
  computed,
  effectScope,
  onScopeDispose,
  ref,
  shallowRef,
  watch,
  type ComputedRef,
  type EffectScope,
  type Ref,
} from 'vue'
import { getTagDetailsRepository } from '@/db/init'
import { momentAt, wallOf, type LocalMoment } from '@/db/LocalMoment'
import type { NewTagInput, TransactionCreateInput } from '@/db/repositories/TransactionsRepository'
import type { FeePart, FeeSlot, KeptEdit } from '@/import/types'
import { inProportion } from '@/import/reviewPatch'
import { moneyAmount, sumMoney, type MoneyAmount } from '@/db/MoneyAmount'
import type { MadeOn } from '@/stores/importReview'
import type { ShortId } from '@/db/shortId'
import type { CategoryPart, Tag, TagKind, Transaction } from '@/db/types'
import type { UUID } from '@/db/uuid'
import { formatMoney } from '@/format/currency'
import { deviceZone } from '@/format/date'
import type { Side } from '@/money/split'
import { useToday } from '@/composables/useToday'
import { useGeolocation, type Fix, type PositionStatus } from '@/composables/useGeolocation'
import { useAccountsStore } from '@/stores/accounts'
import { useBudgetsStore } from '@/stores/budgets'
import { useLayoutStore } from '@/stores/layout'
import { useMoneySettingsStore } from '@/stores/moneySettings'
import { useTagsStore } from '@/stores/tags'
import { useTransactionsStore } from '@/stores/transactions'
import { currentJourney } from '@/tags/journeys'
import { buildTree } from '@/tags/tree'
import {
  DELETED_ELSEWHERE,
  elsewhereOf,
  overwritePatch,
  type Elsewhere,
} from '@/transactions/changedElsewhere'
import {
  ACCOUNT_SIDES,
  createTag as draftCreateTag,
  draftFromInput,
  hasChanges as draftHasChanges,
  newDraft,
  rateDayOf,
  resolveDraft,
  sameDraft,
  setPosition,
  switchKind,
  toCreate,
  toKeptEdit,
  toPatch,
  type DraftContext,
  type DraftPart,
  type ResolvedDraft,
  type TransactionDraft,
} from '@/transactions/draft'
import { rememberDay, rememberedDay } from '@/transactions/lastDay'
import {
  matchPlace,
  NEARBY_COUNT,
  NEARBY_METRES,
  nearbyPlaces,
  type FoundPlace,
  type Nearby,
} from '@/transactions/placeMatch'
import type { TransactionKind } from '@/transactions/rowModel'
import { sameAmount } from '@/transactions/draftAmounts'
import { removePart } from '@/transactions/draftSplit'
import { useDayRates } from './useDayRates'

/** What the dialog shows: a new transaction of a kind, a saved one, or a line of the import's review (page plan, Task P6). */
export type DialogTarget =
  | { mode: 'new'; kind: TransactionKind }
  | { mode: 'edit'; id: UUID }
  | { mode: 'import'; line: ImportDialogLine }

/** A field a hint can sit under. */
export type HintField = 'account' | 'amount' | 'merchant' | 'category' | 'when'

/** What a field says about where its value came from: `guessed` when the app filled it in, `value` being the guess. */
export type ImportHints = Partial<
  Record<HintField, { text: string; guessed: boolean; value: unknown }>
>

/**
 * A line of the import's review as the dialog edits it (page plan, Task P6; built by
 * `dialogLineOf`, src/components/import/dialogLine.ts): the transaction the line would make or the
 * edit kept of it, what each field was guessed from, the bank's raw line, and the offers under
 * the fields.
 */
export interface ImportDialogLine {
  ref: string
  input: TransactionCreateInput
  /** The tags the line's own kept edit makes (by name, with the transaction). */
  newTags: NewTagInput[]
  /**
   * The tags the import has staged for the line (a merchant its text names): the dialog names them
   * and never puts them into the edit it keeps; the commit holds them already.
   */
  stagedTags: { id: ShortId; kind: 'category' | 'merchant'; name: string }[]
  /**
   * The merchants other lines' kept edits make: offered in the merchant picker (MTKR-349). Picking
   * one makes it with this line's edit too, by the same id. Absent: none.
   */
  offeredTags?: { id: ShortId; kind: 'merchant'; name: string }[]
  /**
   * The parts among `input.categories` that wait on a first-time question (the fee's, the
   * interest fee's: MTKR-312, STAGE-08.17), each under its stand-in id: the fee slot it waits for,
   * the words it is named by and its hint, which names the question. The dialog shows each as a
   * part with no category; Keep for import keeps it as waiting (`KeptEdit.waiting`) unless the user
   * gives it a category of his own. Absent: none.
   */
  waiting?: { id: ShortId; slot: FeeSlot; name: string; hint: string }[]
  /**
   * A transfer between currencies whose far side the review has no rate for (`rate` missing): the
   * side Pavel types (`side`), the fee part's id among the parts (`feeId`, null with no fee) and,
   * on money coming in, which pays its fee on that side, the fee's share of what was paid, both in
   * the line's currency (`share`). Once he types that side's total, the parts he has not typed
   * there take what the typed ones leave: the fee part its share and the one other part the rest
   * (MATCH-07.10); a fee part on the side money arrives at keeps 0; a typed amount never changes.
   * Absent: nothing to fill.
   */
  /**
   * The line's fee and interest-fee parts among `input.categories` (in the answers' categories, or
   * waiting under their stand-ins). At Keep one at 0 on both sides is taken into the other parts,
   * as removing it is: dropped, never kept 0 → 0 (MATCH-07.10). Absent: none.
   */
  feeIds?: ShortId[]
  noRate?: {
    side: Side
    feeId: ShortId | null
    share: { fee: MoneyAmount; of: MoneyAmount } | null
  }
  /**
   * The line's fee slots the dialog shows as parts of their own (the import store's `feeSlotsOf`):
   * Keep for import records them (`KeptEdit.fee_slots`). Absent: none.
   */
  feeSlots?: FeeSlot[]
  hints: ImportHints
  /** The line's kept edit holds the "Never learn from this" mark (STAGE-04.18); absent: not marked. */
  exception?: boolean
  raw: string
  /** What the line's source is called above `raw`: "MoneyLover's row" for a MoneyLover line (MLOVER-07.3); absent: "The bank's line". */
  rawTitle?: string
  /** The line offers no "Always give lines reading …" rule: the app never learns a text rule from a MoneyLover note (I2); absent: it does. */
  noRule?: true
  /** The staged PDF and the band of its page the bank's line sits in; null when no line has one. */
  crop?: { fileId: UUID; area: { page: number; top: number; bottom: number } } | null
  /** How many other lines of the text follow this edit once kept (MATCH-14.18); absent: none said. */
  followers?: (edit: KeptEdit) => number
  /**
   * The display names of what an "Always" rule would give for the edit (STAGE-04.9, the import
   * store's `ruleGivenBy`): its merchant and its main category; null for one it has none of.
   * Absent: none said, so no rule is offered.
   */
  ruleNames?: (edit: KeptEdit) => { merchant: string | null; category: string | null }
  /**
   * Where the bank's line came from, one entry per staged line behind it with its file, part, raw
   * text and own PDF crop (null without an area), when more than one file is staged (STAGE-04.17).
   * On a transfer `side` says which side the line is (money out first); null for any other line.
   * Null or absent with a single staged file.
   */
  sources?:
    | {
        file: string
        /** The file's full name, for the hover. */
        title?: string
        part?: string
        side?: 'out' | 'in' | null
        raw: string
        crop?: { fileId: UUID; area: { page: number; top: number; bottom: number } } | null
      }[]
    | null
  textLabel: string
  accountLabel: string
  newMerchant: string | null // "Create merchant "nahkauf"" offered under the merchant field
  /**
   * The grouping the dialog opened on (the import store's `madeOn`, taken by `dialogLineOf`): the
   * page makes every Keep for import and Save now of this opening on it, so a refusal never moves
   * it. Absent: the line as the store holds it when pressed.
   */
  madeOn?: MadeOn
}

export interface TransactionDialog {
  /** Null while closed, while opening, and when the row could not be opened (`loadError`). */
  draft: Ref<TransactionDraft | null>
  resolved: ComputedRef<ResolvedDraft | null>
  /** The saved row an edit draft came from. */
  stored: Ref<Transaction | null>
  /**
   * What a sync did to the row of an open edit since it opened (TXN-12.8, TXN-12.10): `changed` (another
   * device edited it: a Save of what was changed here writes the dialog over it, TXN-12.9), `deleted`
   * (Save and Delete refuse), null while nothing was seen. Read again after every merge and at Save.
   */
  elsewhere: Readonly<Ref<Elsewhere>>
  /** The note about a changed amount of a spread purchase (PILE-08.9); null when there is none to give. */
  spreadNote: ComputedRef<string | null>
  loadError: Ref<string | null>
  /** The moment the dialog opened: a new draft's "now", and a new correction's (ACCT-07.7). */
  openedAt: Readonly<Ref<LocalMoment>>
  saving: Ref<boolean>
  /** Why the last Save (or Delete) was refused; cleared by the next one and by a kind switch. */
  saveError: Ref<string | null>
  /** This opening's position; `request` asks for it again (the Place field of an income). */
  position: {
    /** 'fixed' once the places around the fix are looked up too; 'locating' until then. */
    status: Readonly<Ref<PositionStatus>>
    fix: Readonly<Ref<Fix | null>>
    /** The places near the fix to offer: all but the one the place field shows (`nearbyPlaces`). */
    nearby: Readonly<Ref<Nearby[]>>
    /** Looking for the places around the fix failed: none are offered, none can be said absent. */
    lookupFailed: Readonly<Ref<boolean>>
    request(): void
  }
  /**
   * The journey under way to offer joining (design §6.8, UX12); null when there is none to offer.
   * Not marked offered here: the page calls `noteOfferShown` once the line shows.
   */
  journeyOffer: ComputedRef<Tag | null>
  /** The offer line for this journey is on screen: the device notes it offered, so the next new draft offers it no more. */
  noteOfferShown(id: ShortId): void
  /** `edit` gets the draft and the context it resolves in (a kind switch needs the accounts' currencies). */
  change(edit: (d: TransactionDraft, ctx: DraftContext) => TransactionDraft): void
  /** A tag typed by name; created on Save with the transaction, never before (§7). */
  createTag(kind: TagKind, name: string): ShortId
  hasChanges: ComputedRef<boolean>
  /** Writes the draft and resolves its id; rejects, writing nothing, while it is blocked. */
  save(): Promise<UUID>
  /** Deletes the saved row (an edit draft) and resolves its id; the store's `restore` undoes it. */
  remove(): Promise<UUID>
  /**
   * An imported line's draft as the edit to keep (the arguments of the import store's `keep` and
   * `saveNow`); writes nothing, and rejects while the draft is blocked.
   */
  keep(): Promise<KeptEdit>
  /** `as` (default: the draft as it stands) is what the import holds for the line now: closing loses nothing it holds. */
  /** Puts a tag into the draft by name, to be created with the transaction; `staged`: the import makes it, the edit never does. */
  adoptTag(tag: { id: ShortId; kind: TagKind; name: string }, staged: boolean): void
  markKept(as?: TransactionDraft): void
}

/** The fields of an edit that no budget counts by (PILE-08.11): changing only these never makes a spread stale. */
const NOT_COUNTED_FIELDS: ReadonlySet<string> = new Set([
  'description__user',
  'description__auto',
  'transaction_at_source',
])

const GONE = 'This transaction is not there any more.'

function sameTarget(a: DialogTarget | null, b: DialogTarget | null): boolean {
  if (a === null || b === null) return a === b
  if (a.mode === 'new') return b.mode === 'new' && a.kind === b.kind
  if (a.mode === 'import') return b.mode === 'import' && a.line === b.line
  return b.mode === 'edit' && a.id === b.id
}

function messageOf(e: unknown): string {
  return e instanceof Error ? e.message : String(e)
}

/** `run`, called again while it is still running, answers with the run under way. */
function once<T>(run: () => Promise<T>): () => Promise<T> {
  let inFlight: Promise<T> | null = null
  return () =>
    (inFlight ??= run().finally(() => {
      inFlight = null
    }))
}

/** Each run given starts once the one before it has settled, failed or not: none overlap. */
function inTurn(): <T>(run: () => Promise<T>) => Promise<T> {
  let last: Promise<unknown> = Promise.resolve()
  return (run) => {
    const next = last.then(run)
    last = next.catch(() => {})
    return next
  }
}

/**
 * The dialog for `target` (null: closed). A target that differs from the last only in its kind
 * (new → new: the kind switch rewrites `?new=`) switches the draft's kind, keeping what was typed
 * (§6.1); any other target opens afresh, once the accounts and tags are loaded, so nothing derived
 * arrives after the user started typing. `listAccountId`: the list's one account, offered first;
 * `listTags`: the list's one merchant and one category, offered in a new transaction.
 * `correcting`: the dialog shows a new balance correction (MTKR-313) over the draft, which waits
 * for a switch back: meanwhile it asks for no position, offers no journey and needs no rate.
 */
export function useTransactionDialog(
  target: Readonly<Ref<DialogTarget | null>>,
  listAccountId: Readonly<Ref<ShortId | null>>,
  listTags: Readonly<Ref<{ merchant: ShortId | null; category: ShortId | null }>> = ref({
    merchant: null,
    category: null,
  }),
  correcting: Readonly<Ref<boolean>> = ref(false),
): TransactionDialog {
  const transactions = useTransactionsStore()
  const accounts = useAccountsStore()
  const tags = useTagsStore()
  const layout = useLayoutStore()
  const money = useMoneySettingsStore()
  const budgets = useBudgetsStore()
  const { today } = useToday()

  // Drafts are immutable: shallow refs, replaced on every change.
  const draft = shallowRef<TransactionDraft | null>(null)
  const stored = shallowRef<Transaction | null>(null)
  /** The budgets the stored purchase is spread in, read when an edit opens (PILE-08.9). */
  const spreadBudgets = shallowRef<readonly { id: ShortId; name: string }[]>([])
  /** An imported line's draft as it opened (or as the import last held it): what discarding compares with. */
  const opened = shallowRef<TransactionDraft | null>(null)
  const loadError = ref<string | null>(null)
  const saving = ref(false)
  const saveError = ref<string | null>(null)
  const elsewhere = ref<Elsewhere>(null)

  /** The budgets the purchase is spread in; a failed read gives none (the note is only a hint). */
  async function spreadBudgetsOf(id: UUID): Promise<{ id: ShortId; name: string }[]> {
    try {
      return await transactions.spreadBudgetsOf(id)
    } catch (e) {
      console.warn('Could not read the budgets this purchase is spread in.', e)
      return []
    }
  }

  // --- one opening ---------------------------------------------------------------------------

  /** Bumped by every opening and closing: an overtaken opening or place lookup drops its result. */
  let opening = 0
  /** The moment the dialog opened: a new draft's "now". */
  const openedAt = shallowRef<LocalMoment>(momentAt(new Date(), deviceZone()))
  /** The journeys offered on this device as the draft opened (`journeyOffer`). */
  const offeredAtOpen = shallowRef<ReadonlySet<ShortId>>(new Set())
  /** The day remembered as this draft opened (MTKR-375): read once, so it holds while the dialog is open. */
  const rememberedAtOpen = shallowRef<string | null>(null)
  /** The places around this opening's fix, as `nearestLocations` gave them. */
  const found = shallowRef<readonly FoundPlace[]>([])
  /** The fix whose places were looked up (into `found`), and whether looking failed. */
  const lookedUp = shallowRef<{ fix: Fix; failed: boolean } | null>(null)
  const matchedPlace = computed(() => matchPlace(found.value))

  // Each opening has its own position and day rates, made in its own scope and stopped with it:
  // - a fix from an earlier opening is not this one's, and an answer that comes after its
  //   opening closed is dropped;
  // - the rates are read afresh, so a rate stored since the last opening (online again, the
  //   list's rates or a sync) shows, and a pair asked for then is asked for again.
  let openingScope: EffectScope | null = null
  const geo = shallowRef<ReturnType<typeof useGeolocation> | null>(null)
  const rates = shallowRef<ReturnType<typeof useDayRates> | null>(null)

  function endOpening(): void {
    openingScope?.stop()
    openingScope = null
    geo.value = null
    rates.value = null
    found.value = []
    lookedUp.value = null
  }

  function startOpening(): void {
    endOpening()
    openingScope = effectScope(true)
    openingScope.run(() => {
      geo.value = useGeolocation()
      rates.value = useDayRates()
    })
  }
  onScopeDispose(endOpening)

  const position: TransactionDialog['position'] = {
    // A fix is only half the answer: until the places around it are looked up, nothing is known
    // about them, so the dialog must not say "No saved place here" yet.
    status: computed(() => {
      const status = geo.value?.status.value ?? 'idle'
      return status === 'fixed' && lookedUp.value?.fix !== geo.value?.fix.value
        ? 'locating'
        : status
    }),
    fix: computed(() => geo.value?.fix.value ?? null),
    nearby: computed(() => nearbyPlaces(found.value, resolved.value?.place.value ?? null)),
    lookupFailed: computed(() => lookedUp.value?.failed ?? false),
    request: () => geo.value?.request(),
  }

  /**
   * A new expense asks for the position at once (on every device). An income asks only when its
   * Place field gets the focus (TXN-08.11), a transfer only when its "More fields" open
   * (TXN-08.13: the dialog asks, `position.request`). Only an expense is filled in.
   */
  function askForPositionIfNotIncome(): void {
    const d = draft.value
    if (correcting.value) return
    if (d?.mode === 'new' && d.kind === 'expense' && position.status.value === 'idle') {
      position.request()
    }
  }
  // Back from a correction to an expense: the position is asked for then.
  watch(correcting, (now) => {
    if (!now) askForPositionIfNotIncome()
  })

  /**
   * A fix: a new draft stores it (§6.7; an edit keeps the saved one), and the places around it
   * are looked up — the one whose circle holds it fills in (a new expense), the others are offered.
   */
  async function placeAt(fix: Fix): Promise<void> {
    const at = opening
    if (draft.value?.mode === 'new') change((d) => setPosition(d, { lat: fix.lat, lon: fix.lon }))
    try {
      const places = await getTagDetailsRepository().nearestLocations(
        fix.lat,
        fix.lon,
        NEARBY_METRES,
        NEARBY_COUNT + 1, // the one the field shows, and the ones offered
      )
      if (at === opening) {
        found.value = places
        lookedUp.value = { fix, failed: false }
      }
    } catch (e) {
      console.warn('Could not look for the places near the position.', e)
      if (at === opening) lookedUp.value = { fix, failed: true }
    }
  }
  watch(position.fix, (fix) => {
    if (fix !== null) void placeAt(fix)
  })

  async function open(next: DialogTarget | null): Promise<void> {
    const at = ++opening
    draft.value = null
    stored.value = null
    spreadBudgets.value = []
    loadError.value = null
    saveError.value = null
    elsewhere.value = null
    opened.value = null
    if (next === null) {
      endOpening()
      return
    }
    const now = momentAt(new Date(), deviceZone())
    startOpening()
    try {
      // A derived account that came later, in another currency, would drop a typed amount.
      await Promise.all([
        accounts.loaded ? undefined : accounts.load(),
        tags.loaded ? undefined : tags.load(),
      ])
      if (at !== opening) return
      let first: TransactionDraft
      if (next.mode === 'import') {
        // The line's own transaction as an edit draft: every field typed, and the tags it names by
        // name made with it; nothing derives, no position is asked for, no journey offered. A
        // category the line lacks is a part with no category (MTKR-291): the line opens with none,
        // or with the split's "No category" part beside a fee part that waits (STAGE-04.16).
        const base = draftFromInput(next.line.input)
        const waiting = next.line.waiting ?? []
        // A line that is all fee waiting on its question (a Charge) opens with no category, the
        // question named under the field: its stand-in is no answer.
        const allFee = !base.split && waiting.some((w) => w.id === base.category?.value)
        first = {
          ...base,
          category: allFee ? { value: null } : base.category,
          newTags: [
            ...next.line.newTags.map((t) => ({ id: t.id, kind: t.input.kind, name: t.input.name })),
            ...next.line.stagedTags,
            ...(next.line.offeredTags ?? []),
          ],
          // A fee part waiting on its question is a part of its own, named by its stand-in.
          ...(waiting.length > 0
            ? { standIns: waiting.map(({ id, name, hint }) => ({ id, name, hint })) }
            : {}),
        }
      } else if (next.mode === 'edit') {
        const row = await transactions.find(next.id)
        if (at !== opening) return
        if (row === null) {
          loadError.value = GONE
          return
        }
        stored.value = row
        spreadBudgets.value = await spreadBudgetsOf(row.id)
        if (at !== opening) return
        first = draftFromInput(row)
      } else {
        first = newDraft(next.kind, now)
      }
      openedAt.value = now
      rememberedAtOpen.value = next.mode === 'new' ? rememberedDay() : null
      // Read once: marking the journey offered must not hide the offer it shows.
      offeredAtOpen.value = new Set(layout.offeredJourneys)
      typedFar.clear()
      draft.value = first
      opened.value = next.mode === 'import' ? first : null
      askForPositionIfNotIncome()
    } catch (e) {
      if (at === opening) loadError.value = `Could not open the transaction. ${messageOf(e)}`
    }
  }

  // Synchronous, so a close and a reopen in one tick are both seen.
  watch(
    target,
    (next, previous) => {
      const last = previous ?? null
      if (sameTarget(next, last)) return
      const d = draft.value
      if (next?.mode === 'new' && last?.mode === 'new' && d?.mode === 'new') {
        draft.value = switchKind(d, next.kind, context.value)
        saveError.value = null
        askForPositionIfNotIncome()
        return
      }
      void open(next)
    },
    { immediate: true, flush: 'sync' },
  )

  // --- a sync while an edit is open ------------------------------------------------------------

  /**
   * The row `row` as the database holds it now, what that tells noted in `elsewhere` (while `row`
   * is still the one open); throws `DELETED_ELSEWHERE` when it is no longer there.
   */
  async function rowNow(row: Transaction): Promise<Transaction> {
    const now = await transactions.find(row.id)
    if (stored.value === row) elsewhere.value = elsewhereOf(row, now)
    if (now === null) throw new Error(DELETED_ELSEWHERE)
    return now
  }

  // A sync merged rows, in this tab or another (`readAgainAfterSync`): an open edit reads its row
  // again, to say whether another device changed or deleted it (TXN-12.8, TXN-12.10). An answer
  // that comes after its opening closed is dropped; a failed read leaves what was said.
  watch(
    () => transactions.mergeRevision,
    () => {
      const row = stored.value
      if (row === null) return
      const at = opening
      transactions.find(row.id).then(
        (now) => {
          if (at === opening && stored.value === row) elsewhere.value = elsewhereOf(row, now)
        },
        (e) => console.warn('Could not read the open transaction again after the sync.', e),
      )
    },
  )

  // --- the context and the resolved draft ----------------------------------------------------

  const journeyUnderWay = computed(() =>
    currentJourney(buildTree(tags.tags, 'journey'), tags.journeyDatesById, today.value),
  )

  /** The applied rate of `day` (or the newest before it) as this opening's table holds it. */
  function rateOn(day: string, from: string, to: string): { rate: number; date: string } | null {
    const table = rates.value?.tableFor(day)
    if (table === undefined) return null
    const rate = table.convert(1, from, to)
    const source = table.source(from, to)
    return rate === null || source === null ? null : { rate, date: source.date }
  }

  const context = computed<DraftContext>(() => ({
    // Archived accounts too: an edit on one keeps its currency.
    accountsById: accounts.byId,
    tagsById: tags.byId,
    details: tags.detailsById,
    listAccountId: listAccountId.value,
    listMerchantId: listTags.value.merchant,
    listCategoryId: listTags.value.category,
    lastAccounts: layout.lastAccounts,
    openedAt: openedAt.value,
    rememberedDay: rememberedAtOpen.value,
    today: today.value,
    baseCurrency: money.baseCurrency,
    matchedPlace: matchedPlace.value,
    journey: layout.onJourney ? (journeyUnderWay.value?.id ?? null) : null,
    rate: rateOn,
  }))

  /** The line of the import's review the dialog was opened on; null for a transaction. */
  const importLine = computed(() => (target.value?.mode === 'import' ? target.value.line : null))

  const resolved = computed(() => {
    if (draft.value === null) return null
    const r = resolveDraft(draft.value, context.value)
    return importLine.value === null ? r : withGuesses(r, importLine.value)
  })

  // Two currencies in a new draft: the day's rate for the pair, resolved in the background. The
  // stored table shows at once; what the service writes later fills in what is still derived.
  const neededRate = computed(() => {
    const r = resolved.value
    if (draft.value?.mode !== 'new' || r === null || !r.twoCurrencies || correcting.value) return null
    return [rateDayOf(r.when.value.day, today.value), r.currency.from, r.currency.to].join('|')
  })
  // Watching the rates too: a new opening asks again even for the same day and pair.
  watch(
    [rates, neededRate],
    ([dayRates, key]) => {
      if (dayRates === null || key === null) return
      const [day, from, to] = key.split('|') as [string, string, string]
      dayRates.need(day, [[from, to]])
    },
    { immediate: true },
  )

  const journeyOffer = computed(() => {
    const d = draft.value
    const journey = journeyUnderWay.value
    // A transfer takes no journey, so Join would fill nothing (Plan's call); nor does a correction.
    if (d === null || d.mode !== 'new' || d.kind === 'transfer' || journey === null) return null
    if (correcting.value) return null
    if (layout.onJourney || offeredAtOpen.value.has(journey.id)) return null
    return journey
  })

  // --- this device's memory ------------------------------------------------------------------

  /**
   * The dialog's writes to this device's memory (the journeys offered, the accounts used), one at
   * a time: an optimistic write puts back the value it replaced when it fails, so two at once
   * could revert one over the other, and each builds on what the one before left.
   */
  const memory = inTurn()

  // The device remembers each journey it offered, once the offer line is actually shown (§6.8:
  // once per device; the page calls this, since "Discard your changes?" can take the line's
  // place). This draft keeps offering it (`offeredAtOpen`); the next one does not.
  function noteOfferShown(id: ShortId): void {
    memory(() => layout.markJourneyOffered(id)).catch((e) =>
      console.warn('Could not note on this device that the journey was offered.', e),
    )
  }

  const hasChanges = computed(() => {
    if (draft.value === null || resolved.value === null) return false
    // An imported line's draft has every field typed: it changed when it differs from the one it opened as.
    if (importLine.value !== null) {
      return opened.value === null ? false : !sameDraft(draft.value, opened.value)
    }
    return draftHasChanges(draft.value, resolved.value, stored.value)
  })

  /**
   * The spread budgets whose moves no longer fit an edit, and why (PILE-08.9, PILE-08.11).
   * Budgets read: each budget by what it counts of the row before and after (`staleSpreads`).
   * Not read: only an amount change is known, and it names every spread budget.
   */
  const staleSpreadBudgets = computed((): { id: ShortId; name: string; why: 'redo' | 'remove' }[] => {
    const row = stored.value
    const r = resolved.value
    const d = draft.value
    if (row === null || r === null || d === null || d.mode !== 'edit') return []
    const spread = spreadBudgets.value
    if (spread.length === 0) return []
    if (!budgets.loaded) {
      const same =
        sameAmount(r.amount.from.value, row.amount__from) &&
        sameAmount(r.amount.to.value, row.amount__to)
      return same ? [] : spread.map((b) => ({ ...b, why: 'redo' as const }))
    }
    let after: Transaction
    try {
      const { patch } = toPatch(d, r, row)
      // A note, or what an import wrote as one, changes nothing a budget counts.
      if (Object.keys(patch).every((k) => NOT_COUNTED_FIELDS.has(k))) return []
      after = { ...row, ...patch } as Transaction
    } catch {
      return [] // an incomplete draft: nothing to compare yet
    }
    const names = new Map(spread.map((b) => [b.id, b.name]))
    return budgets
      .staleSpreads(
        spread.map((b) => b.id),
        row,
        after,
      )
      .map(({ id, why }) => ({ id, name: names.get(id)!, why }))
  })

  /**
   * The note under an edit that makes the spread of a spread purchase stale (PILE-08.9,
   * PILE-08.11): the moves keep their old amounts, periods and budget. For a budget that still
   * counts the purchase it points to "Redo the spread" on its row; for one that no longer does
   * there is no such row, so it says what its moves still borrow and where to remove them.
   */
  const spreadNote = computed(() => {
    const stale = staleSpreadBudgets.value
    if (stale.length === 0) return null
    const redo = stale.filter((b) => b.why === 'redo').map((b) => b.name)
    const dropped = stale.filter((b) => b.why === 'remove')
    const parts: string[] = []
    if (redo.length > 0) {
      const names = redo.join(' and ')
      parts.push(
        `This purchase is spread over later periods of ${names}. After this change the spread no longer fits: use Redo the spread on its row on ${redo.length === 1 ? `${names}'s page` : 'each of their pages'}.`,
      )
    }
    if (dropped.length > 0) {
      const named = dropped.map((b) => `${b.name} (${borrowedBy(b.id)})`).join(' and ')
      const where = dropped.length === 1 ? `${dropped[0]!.name}'s page` : 'their pages'
      parts.push(
        `After this change the purchase can no longer be spread in ${named}, so the spread's moves there still borrow from later periods: remove them on ${where}, in the list of moves.`,
      )
    }
    return parts.join(' ')
  })

  /** What the purchase's live spread in budget `id` borrows, written out: one sum per currency, never throwing. */
  function borrowedBy(id: ShortId): string {
    const row = stored.value
    if (row === null) return ''
    const moves = budgets.spreadMovesOf(id, row.id)
    if (moves.length === 0) return 'nothing'
    const byCurrency = new Map<string, MoneyAmount[]>()
    for (const m of moves) {
      byCurrency.set(m.amount.currency, [...(byCurrency.get(m.amount.currency) ?? []), m.amount])
    }
    return [...byCurrency]
      .map(([currency, amounts]) => formatMoney(sumMoney(amounts, currency)))
      .join(' and ')
  }

  // --- editing -------------------------------------------------------------------------------

  /**
   * The parts whose far-side amount (`ImportDialogLine.noRate`) Pavel typed since the dialog
   * opened, by key: `withFarTotal` fills only the others, never a typed amount.
   */
  const typedFar = new Set<string>()

  function change(edit: (d: TransactionDraft, ctx: DraftContext) => TransactionDraft): void {
    if (draft.value === null) return
    const before = draft.value
    const next = edit(before, context.value)
    const far = importLine.value?.noRate
    if (far === undefined) {
      draft.value = next
      return
    }
    for (const p of next.parts) {
      const was = before.parts.find((b) => b.key === p.key)
      if (was === undefined || was.amount[far.side] !== p.amount[far.side]) typedFar.add(p.key)
    }
    draft.value = withFarTotal(next, far, typedFar)
  }

  function createTag(kind: TagKind, name: string): ShortId {
    if (draft.value === null) throw new Error('No transaction is open.')
    const made = draftCreateTag(draft.value, kind, name)
    draft.value = made.draft
    return made.id
  }

  // --- saving --------------------------------------------------------------------------------

  /** Writes the row as resolved now; `wrote` false for an edit with nothing changed. */
  async function writeRow(
    d: TransactionDraft,
    r: ResolvedDraft,
  ): Promise<{ id: UUID; wrote: boolean }> {
    try {
      if (d.mode === 'new') {
        const { input, newTags } = toCreate(d, r)
        return { id: (await transactions.create(input, newTags)).id, wrote: true }
      }
      const row = stored.value!
      const { patch, newTags } = toPatch(d, r, row)
      // Nothing changed here: nothing is written, nor over a change made elsewhere (TXN-12.9).
      if (Object.keys(patch).length === 0) return { id: row.id, wrote: false }
      // Read again: a row another device changed meanwhile gets the whole dialog written over it,
      // the last edit winning (TXN-12.9); one it deleted is refused (TXN-12.10).
      const now = await rowNow(row)
      let written = patch
      if (elsewhereOf(row, now) === 'changed') {
        // The tags as they are now: a merge made elsewhere (or in another tab) may have taken one
        // the row held, which is not written back where nothing here changed it.
        await tags.load()
        const isLive = (id: ShortId) => tags.byId.get(id)?.deleted_at_utc === null
        written = overwritePatch(row, patch, now, isLive)
      }
      if (Object.keys(written).length === 0) return { id: row.id, wrote: false }
      await transactions.update(row.id, written, newTags)
      return { id: row.id, wrote: true }
    } catch (e) {
      saveError.value = `Could not save. ${messageOf(e)}`
      // A name taken meanwhile: once the tags are read again, the pickers offer that tag.
      await tags.load().catch((reload) => console.warn('Could not read the tags again.', reload))
      throw e
    }
  }

  /**
   * The accounts the row uses, for the next new one (§6.3). The row is saved by now: a failure
   * here is a per-device preference lost, not a failed Save.
   */
  async function rememberAccounts(kind: TransactionKind, r: ResolvedDraft): Promise<void> {
    const sides: Partial<Record<Side, ShortId>> = {}
    for (const side of ACCOUNT_SIDES[kind]) {
      const id = r.account[side].value
      if (id !== null) sides[side] = id
    }
    try {
      await memory(() => layout.rememberAccounts(sides))
    } catch (e) {
      console.warn('Could not remember the accounts used.', e)
    }
  }

  /**
   * The day of a new row saved with a picked day, for the next new one (MTKR-375, TXN-10.16). A day
   * that is the day of opening is today's: nothing to remember. A row saved on the remembered day
   * untouched keeps it, and its hour starts again.
   */
  function rememberTheDay(d: TransactionDraft, r: ResolvedDraft): void {
    if (d.when === null && !r.whenRemembered) return
    const day = r.when.value.day
    rememberDay(day === wallOf(openedAt.value).day ? null : day)
  }

  async function write(): Promise<UUID> {
    const d = draft.value
    const r = resolved.value
    if (d === null || r === null) throw new Error('No transaction is open.')
    if (importLine.value !== null)
      throw new Error('An imported line is kept for the import, not saved.')
    if (r.blocked !== null) throw new Error(r.blocked.reason)
    saving.value = true
    saveError.value = null
    try {
      const { id, wrote } = await writeRow(d, r)
      if (wrote) await rememberAccounts(d.kind, r)
      if (wrote && d.mode === 'new') rememberTheDay(d, r)
      return id
    } finally {
      saving.value = false
    }
  }

  async function deleteRow(): Promise<UUID> {
    const row = stored.value
    if (importLine.value !== null || draft.value?.mode !== 'edit' || row === null) {
      throw new Error('Only a saved transaction can be deleted.')
    }
    saveError.value = null
    try {
      // A row another device deleted is not deleted again: its tombstone stays as merged (TXN-12.10).
      await rowNow(row)
      await transactions.remove(row.id)
    } catch (e) {
      saveError.value = `Could not delete. ${messageOf(e)}`
      throw e
    }
    return row.id
  }

  async function keep(): Promise<KeptEdit> {
    const line = importLine.value
    let d = draft.value
    let r = resolved.value
    if (line === null || d === null || r === null) throw new Error('No imported line is open.')
    if (r.blocked !== null) throw new Error(r.blocked.reason)
    // A fee part at 0 on both sides is taken into the other parts, as removing it is (STAGE-08.17,
    // MATCH-07.10): it is dropped, never kept 0 → 0.
    const zero = (m: MoneyAmount | null) => m === null || m.value === 0
    const fees = new Set<string>(line.feeIds ?? [])
    const empty = d.split
      ? d.parts.filter(
          (p) =>
            p.categoryId !== null &&
            fees.has(p.categoryId) &&
            zero(p.amount.from) &&
            zero(p.amount.to),
        )
      : []
    if (empty.length > 0 && empty.length < d.parts.length) {
      for (const p of empty) d = removePart(d, p.key)
      r = withGuesses(resolveDraft(d, context.value), line)
      if (r.blocked !== null) throw new Error(r.blocked.reason)
    }
    /** What the edit makes by name: never a tag the import staged (the commit holds those). */
    const own = (made: KeptEdit): KeptEdit => ({
      ...made,
      newTags: made.newTags.filter(
        (t) => !namedOnly.has(t.id) && !line.stagedTags.some((s) => s.id === t.id),
      ),
    })
    return own(waits(keptOf(d, r, line.input), line))
  }

  /**
   * The draft as the edit kept for the line (`toKeptEdit`), the draft's own parts. An expense or
   * an income with no category, or with a split part that has none, keeps that part with no
   * category (MTKR-291): the review keeps the line waiting for one (STAGE-08.19), and nothing
   * makes one for it. Such a draft cannot be saved, so `toKeptEdit` reads it with those parts
   * under `KEPT_NONE`, which is then taken back to no category, a new merchant's default too.
   */
  function keptOf(
    d: TransactionDraft,
    r: ResolvedDraft,
    input: TransactionCreateInput,
  ): { input: TransactionCreateInput; newTags: NewTagInput[] } {
    if (d.kind === 'transfer') return toKeptEdit(d, r, input)
    const split = r.split
    const lacks =
      split === null
        ? r.category.value === null
        : split.parts.length === 0 || split.parts.some((p) => p.categoryId === null)
    if (!lacks) return toKeptEdit(d, r, input)
    const filled: TransactionDraft =
      split === null || d.parts.length === 0
        ? { ...d, split: false, parts: [], category: { value: KEPT_NONE } }
        : {
            ...d,
            parts: d.parts.map((p) =>
              p.categoryId === null ? { ...p, categoryId: KEPT_NONE } : p,
            ),
          }
    const made = toKeptEdit(filled, resolveDraft(filled, context.value), input)
    const none = (id: ShortId | null): ShortId | null => (id === KEPT_NONE ? null : id)
    return {
      input: {
        ...made.input,
        categories: made.input.categories.map((c) => ({ ...c, category_id: none(c.category_id) })),
      },
      newTags: made.newTags.map((t) =>
        t.input.details?.default_category_id === KEPT_NONE
          ? {
              ...t,
              input: { ...t.input, details: { ...t.input.details, default_category_id: null } },
            }
          : t,
      ),
    }
  }

  /**
   * The edit with each part held under a waiting stand-in kept as waiting on its question, not as
   * a category, and the fee slots the dialog showed (MTKR-312, STAGE-08.17).
   */
  function waits(made: KeptEdit, line: ImportDialogLine): KeptEdit {
    const slotOf = new Map<string, FeeSlot>((line.waiting ?? []).map((w) => [w.id, w.slot]))
    const waiting: FeePart[] = []
    // A part with no category (a transfer's, MTKR-291) is under no stand-in.
    const slotOfPart = (c: CategoryPart) =>
      c.category_id === null ? undefined : slotOf.get(c.category_id)
    for (const c of made.input.categories) {
      const slot = slotOfPart(c)
      if (slot !== undefined) waiting.push({ slot, from: c.amount__from, to: c.amount__to })
    }
    const categories = made.input.categories.filter((c) => slotOfPart(c) === undefined)
    // A stand-in is no category: never a new merchant's default either.
    const newTags = made.newTags.map((t) =>
      t.input.details && slotOf.has(t.input.details.default_category_id ?? '')
        ? {
            ...t,
            input: { ...t.input, details: { ...t.input.details, default_category_id: null } },
          }
        : t,
    )
    return {
      ...made,
      newTags,
      input: { ...made.input, categories },
      ...(waiting.length > 0 ? { waiting } : {}),
      fee_slots: [...(line.feeSlots ?? [])],
    }
  }

  /** Tags the import staged, adopted into the draft by name only (a merchant another line's tick made). */
  const namedOnly = new Set<ShortId>()
  function adoptTag(tag: { id: ShortId; kind: TagKind; name: string }, staged: boolean): void {
    if (staged) namedOnly.add(tag.id)
    change((d) =>
      d.newTags.some((t) => t.id === tag.id) ? d : { ...d, newTags: [...d.newTags, tag] },
    )
  }

  function markKept(as?: TransactionDraft): void {
    if (importLine.value !== null) opened.value = as ?? draft.value
  }

  // Save and Delete are never disabled (Task 9's ruling): a second press while one runs gets
  // the first press's answer, so it writes once.
  const save = once(write)
  const remove = once(deleteRow)

  return {
    draft,
    resolved,
    stored,
    elsewhere,
    loadError,
    openedAt,
    saving,
    saveError,
    position,
    journeyOffer,
    noteOfferShown,
    change,
    createTag,
    hasChanges,
    spreadNote,
    save,
    remove,
    keep,
    adoptTag,
    markKept,
  }
}

/**
 * What `keptOf` holds a part with no category under while `toKeptEdit` reads an expense's or an
 * income's draft, which cannot be saved with none: never a tag's id (a short id has letters and
 * digits only) nor a part's key, and never kept.
 */
const KEPT_NONE = 'none-kept' as ShortId

/**
 * An imported line's split once its far total is typed (the review had no rate,
 * `ImportDialogLine.noRate`): the parts Pavel has not typed there (`typed`, by key) take what the
 * typed ones leave of the total. The fee part and the one other part, both not typed, share it as
 * the fee's share says, so the fee keeps its paying side (MATCH-07.10), the fee part keeping 0 on
 * the side money arrives at; one part not typed takes it all, unless it is that fee part. A typed
 * amount, a typed 0 included, never changes. Else `d` as it is, a gap to show: more than one other
 * part, typed parts over the total, or only the fee part left where money arrives.
 */
function withFarTotal(
  d: TransactionDraft,
  far: NonNullable<ImportDialogLine['noRate']>,
  typed: ReadonlySet<string>,
): TransactionDraft {
  const total = d.amount[far.side]
  if (!d.split || total === null || total.value === 0) return d
  const open = d.parts.filter((p) => !typed.has(p.key))
  if (open.length === 0) return d
  const held = d.parts
    .filter((p) => typed.has(p.key))
    .flatMap((p) => (p.amount[far.side] === null ? [] : [p.amount[far.side]!]))
  if (held.some((m) => m.currency !== total.currency)) return d
  const negated = held.map((m) => moneyAmount(-m.value, m.scale, m.currency))
  const left = sumMoney([total, ...negated], total.currency)
  if (left.value < 0) return d
  const fee = far.feeId === null ? undefined : open.find((p) => p.categoryId === far.feeId)
  const rest = open.filter((p) => p !== fee)
  if (rest.length > 1) return d
  const filled = new Map<DraftPart, MoneyAmount>()
  const { share } = far
  if (rest.length === 0) {
    // Money going out: the fee part keeps 0 where money arrives; what is left is a gap to show.
    if (share === null) return d
    filled.set(fee!, left)
  } else if (fee === undefined || share === null) {
    if (fee !== undefined) filled.set(fee, moneyAmount(0, left.scale, left.currency))
    filled.set(rest[0]!, left)
  } else {
    const paidLessFee = sumMoney(
      [share.of, moneyAmount(-share.fee.value, share.fee.scale, share.fee.currency)],
      share.of.currency,
    )
    const [feePart, moved] = inProportion([share.fee, paidLessFee], left)
    filled.set(fee, feePart!)
    filled.set(rest[0]!, moved!)
  }
  return {
    ...d,
    parts: d.parts.map((p) =>
      filled.has(p) ? { ...p, amount: { ...p.amount, [far.side]: filled.get(p)! } } : p,
    ),
  }
}

/** The far side of a transfer between currencies the line left at 0 for Pavel to type (`rate` missing). */
const NO_FAR_AMOUNT = (currency: string) => `Type the amount in ${currency} that arrived`

/**
 * An imported line's resolved draft with what the app guessed drawn as derived: a merchant, a
 * category or an account that still equals its hint's guessed value shows faint, the hint's text
 * as its source (it is typed the moment it differs). A transfer between currencies whose far
 * side is still 0 is blocked until it is typed.
 */
function withGuesses(r: ResolvedDraft, line: ImportDialogLine): ResolvedDraft {
  const out: ResolvedDraft = { ...r }
  for (const field of ['merchant', 'category'] as const) {
    const hint = line.hints[field]
    if (hint?.guessed && r[field].value === hint.value) {
      out[field] = { ...r[field], typed: false, source: hint.text }
    }
  }
  const account = line.hints.account
  if (account?.guessed) {
    const shown = { ...r.account }
    for (const side of ['from', 'to'] as const) {
      if (r.account[side].value === account.value) {
        shown[side] = { ...r.account[side], typed: false, source: account.text }
      }
    }
    out.account = shown
  }
  // A category is the line's to wait for: the review keeps an expense or an income without one
  // waiting (STAGE-08.19), a split part with none too. Parts that do not add up still block.
  if (out.blocked?.field === 'category') {
    const gap = r.split?.notes.find((n) => n.kind === 'gap')
    out.blocked =
      r.split && gap?.kind === 'gap'
        ? {
            field: 'parts',
            side: gap.side,
            reason: `Parts must add up to ${formatMoney(r.split.total[gap.side])}`,
          }
        : null
  }
  if (out.blocked === null && r.twoCurrencies && r.priceSide === null) {
    const side = (['to', 'from'] as const).find((s) => r.amount[s].value?.value === 0)
    if (side !== undefined) {
      out.blocked = { field: 'amount', side, reason: NO_FAR_AMOUNT(r.currency[side]) }
    }
  }
  return out
}
