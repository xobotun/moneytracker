<script setup lang="ts">
import { computed, nextTick, ref, watchEffect } from 'vue'
import { useRouter } from 'vue-router'
import Button from 'primevue/button'
import Dialog from 'primevue/dialog'
import FormRefusal from '@/components/FormRefusal.vue'
import MoneyText from '@/components/MoneyText.vue'
import type { MoneyAmount } from '@/db/MoneyAmount'
import type { ShortId } from '@/db/shortId'
import { NotAnIncomeError } from '@/db/repositories/TransactionsRepository'
import type { Transaction } from '@/db/types'
import type { UUID } from '@/db/uuid'
import { formatDay } from '@/format/date'
import { UNDO_SUPERSEDED } from '@/import/undo'
import type { MoneyLoverCorrection } from '@/import/moneylover/types'
import type { BalanceCheck, CommitResult, StagedLine } from '@/import/types'
import { useAccountsStore } from '@/stores/accounts'
import { useImportStore } from '@/stores/importReview'
import { useLayoutStore } from '@/stores/layout'
import { useTagsStore } from '@/stores/tags'
import { useTransactionsStore } from '@/stores/transactions'
import { amountCells, happenedOn, rowText } from '@/transactions/rowModel'
import { accountSide } from '@/import/revolutPlan'
import { ignoredRefsOf } from './resume'
import { moneyLoverAddWords, rowChangeWords } from './selection'

/**
 * After Import (board 7, import design §9.6, §11.2): what the import did, the balances against the
 * statement (`result.after`, with what did not match), "Review the <n> that wait" (`review`),
 * "Import more files" (`more`), and `open(ref)` for a line still waiting, which the page opens in
 * the transaction dialog. Reads from the store: the lines this Import left staged (`staged`) and
 * Undo (`undoLast`, `canUndo`, `undoBlocked`, `undoStamp`), read from `useImportStore()` here, not
 * passed in.
 *
 * Undo is offered only while the Import this summary shows is the one the store's Undo takes
 * (`result.stamp === undoStamp`) and nothing changed its rows since; otherwise a sentence says why.
 * A row of Pavel's that no bank line matched opens through `/transactions?edit=<id>`; the result
 * lives in the store, so it is still here when he comes back.
 *
 * The row of a balance whose `probable_opening` is set offers, beside the link that opens the income
 * (the `data-probable-opening` block), "Turn into a correction" (design §11.2): after asking, the
 * transactions store turns the income into a balance correction holding the income's own amount
 * (`convertIncomeToCorrection`, one database transaction), then `recheckBalances` works the
 * balance checks out again. A refusal (the row is no longer a live income: `NotAnIncomeError`) shows
 * beside the Button. Undo is not changed here: a possible starting income is a row no import line
 * made or added to, so the Import's record never names it; Undo stays offered after the
 * conversion and takes back what the Import did, and the correction stays.
 */
const props = defineProps<{ result: CommitResult }>()
const emit = defineEmits<{ review: []; more: []; open: [ref: string] }>()

const store = useImportStore()
const router = useRouter()
const accounts = useAccountsStore()
const tags = useTagsStore()
const transactions = useTransactionsStore()

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`

/**
 * Lines staged now that wait for nothing: recorded as ignored (the result counted every staged
 * line; its count already leaves out MoneyLover lines that wait quietly, MLOVER-07.1).
 */
const waitingNow = computed(() => {
  const lines = store.review?.lines ?? []
  const ignored = ignoredRefsOf(lines)
  const n = store.staged.filter((l) => ignored.has(l.ref)).length
  return Math.max(0, props.result.still_waiting - n)
})

/** The rows of his MoneyLover's lines added to or matched. */
const mlTouched = (r: CommitResult) => (r.ml_added ?? 0) + (r.ml_matched ?? 0)

/** The commit wrote ignores only: its heading says "Ignored", never "Imported". */
const onlyIgnores = computed(() => {
  const r = props.result
  return r.ignored > 0 && r.created + r.pairs + r.added + mlTouched(r) + r.completed === 0
})

/** One line per outcome that happened; "0 ignored" is left out. */
const outcomes = computed(() => {
  const r = props.result
  const lines: [number, string][] = [
    [r.created, plural(r.created, 'new transaction', 'new transactions')],
    [
      r.pairs,
      plural(r.pairs, 'transfer between your own accounts', 'transfers between your own accounts'),
    ],
    [
      r.added,
      // Nothing of his changed only when no add changed his total or his parts (call 5).
      `${plural(r.added, 'row you typed got', 'rows you typed got')} the bank's data; ${
        rowChangeWords({
          of: r.added,
          total: r.added_total,
          parts: r.added_parts,
          time: r.added_time,
          past: true,
        }) ?? 'nothing of yours changed'
      }`,
    ],
    // MoneyLover's lines on his rows: its note or category, never the bank's data.
    ...moneyLoverAddWords({
      added: r.ml_added ?? 0,
      parts: r.ml_added_parts ?? 0,
      matched: r.ml_matched ?? 0,
    }).map((text) => [1, text] as [number, string]),
    [r.completed, plural(r.completed, 'pending row updated', 'pending rows updated')],
    [
      r.deleted ?? 0,
      plural(
        r.deleted ?? 0,
        'row deleted that is no longer in MoneyLover',
        'rows deleted that are no longer in MoneyLover',
      ),
    ],
    [r.ignored, `${r.ignored} ignored`],
    [r.not_again, `${r.not_again} not imported again`],
    [
      waitingNow.value,
      waitingNow.value === 1
        ? '1 still waits for you here; it stays until you decide'
        : `${waitingNow.value} still wait for you here; they stay until you decide`,
    ],
  ]
  return lines.filter(([n]) => n > 0).map(([, text]) => text)
})

// --- The corrections MoneyLover's balance offers (MLOVER-08.1) ---------------------------------------

/** The offers of this Import: the store's copy marks the made ones `done`, the prop's has none. */
const mlOffers = computed<readonly MoneyLoverCorrection[]>(() =>
  store.result?.stamp === props.result.stamp
    ? (store.result.ml_corrections ?? [])
    : (props.result.ml_corrections ?? []),
)
const mlRows = computed(() =>
  mlOffers.value.map((c) => ({
    ...c,
    name: accounts.byId.get(c.account_id)?.name ?? 'the account',
    day: formatDay(c.at.local.slice(0, 10)),
    done: c.done === true,
  })),
)
const correcting = ref<ShortId | null>(null)
const correctionFailure = ref<{ id: ShortId; text: string } | null>(null)

async function correct(id: ShortId): Promise<void> {
  correcting.value = id
  correctionFailure.value = null
  try {
    await store.correctToMoneyLover(id)
  } catch (e) {
    correctionFailure.value = { id, text: e instanceof Error ? e.message : String(e) }
  } finally {
    correcting.value = null
  }
}

/** The transactions the Import wrote or added to: what "Show these" lists. */
const touched = computed(() => {
  const r = props.result
  return r.created + r.pairs + r.added + mlTouched(r) + r.completed
})

function showThese(): void {
  void router.push({ path: '/transactions', query: { imported: props.result.stamp } })
}

// --- Undo -------------------------------------------------------------------------------------

/** The Import this summary shows is the one the store's Undo takes. */
const isLast = computed(() => store.undoStamp === props.result.stamp)
const canUndo = computed(() => isLast.value && store.canUndo)
/** Why there is no Undo: another Import went in after this one, or what the store says of its record. */
const whyNoUndo = computed(() => {
  if (canUndo.value) return null
  if (store.undoStamp === null) return 'This import can no longer be undone: its record is gone.'
  if (!isLast.value) return UNDO_SUPERSEDED
  return store.undoBlocked ?? UNDO_SUPERSEDED
})
const undoing = ref(false)
/**
 * Why the last Undo was refused or failed: the store's words (`error`), else the thrown message.
 * Shown once, in place of the standing reason Undo is gone (the refusal makes `canUndo` false).
 */
const undoError = ref<string | null>(null)

async function undo(): Promise<void> {
  undoError.value = null
  undoing.value = true
  try {
    await store.undoLast(props.result.stamp)
  } catch (e) {
    undoError.value = store.error ?? (e instanceof Error ? e.message : String(e))
  } finally {
    undoing.value = false
  }
}

// --- Balances against the statement ---------------------------------------------------------------

/** `statement` minus `app`, null when they are in two currencies. */
function differenceOf(check: BalanceCheck): MoneyAmount | null {
  const { app, statement } = check
  if (app.currency !== statement.currency) return null
  const scale = Math.max(app.scale, statement.scale)
  const at = (m: MoneyAmount) => m.value * 10 ** (scale - m.scale)
  return { value: at(statement) - at(app), scale, currency: statement.currency }
}

interface WaitingLine {
  ref: string
  text: string
  day: string
  amount: MoneyAmount
}
interface IgnoredLine {
  id: UUID
  text: string
  day: string
  amount: MoneyAmount
}

function dayOfLine(l: StagedLine): string {
  return (l.line.started ?? l.line.completed ?? l.line.date ?? '').slice(0, 10)
}

/** The staged lines by ref, as the store holds them now. */
const stagedByRef = computed(() => new Map(store.staged.map((l) => [l.ref, l])))

// Built on MTKR-285's collapse Button of the Accounts page's groups.
const layout = useLayoutStore()
const isFolded = (row: { waitingKey: string }) =>
  layout.collapsedWaitingLists.includes(row.waitingKey)
const waitingName = (row: { names: string }) =>
  row.names === '' ? 'Lines still waiting' : `Lines still waiting, ${row.names}`
const fold = (row: { waitingKey: string }) =>
  void layout.toggleWaitingList(row.waitingKey).catch(() => {})

/**
 * Folds from the end of a list, then puts the list's header at the top of the
 * view at once (no animation), so the reader keeps their place: the page scrolls
 * inside <main>, which scrollIntoView moves. (`?.`: jsdom has none.)
 */
async function foldFromEnd(event: Event, row: { waitingKey: string }) {
  const header = (event.currentTarget as HTMLElement)
    .closest('[data-waiting]')
    ?.querySelector('[data-waiting-header]')
  fold(row)
  await nextTick()
  header?.scrollIntoView?.({ block: 'start', behavior: 'instant' })
}

const rows = computed(() =>
  props.result.after.map((check) => {
    const diff = differenceOf(check)
    const waiting = check.waiting.flatMap((ref): WaitingLine[] => {
      const l = stagedByRef.value.get(ref)
      return l ? [{ ref, text: l.line.text, day: dayOfLine(l), amount: accountSide(l.line) }] : []
    })
    const ignored: IgnoredLine[] = check.ignored
    return {
      key: `${check.product}|${check.account_ids.join(',')}|${check.first_day}|${check.files.join('+')}`,
      waitingKey: `waiting:${check.account_ids.join(',')}`,
      check,
      names: check.account_ids
        .map((id: ShortId) => accounts.byId.get(id)?.name ?? '')
        .filter(Boolean)
        .join(', '),
      diff,
      matches: diff === null ? false : diff.value === 0,
      waiting,
      ignored,
    }
  }),
)

/**
 * The balances that match with nothing to show under them share one line per day (MTKR-322, as the
 * review's header does): "All 3 accounts match the statement of 14 Nov: A, B, C". A difference, and
 * a match with lines or rows to look at, keeps its own row.
 */
const isPlain = (r: (typeof rows.value)[number]) =>
  r.matches &&
  r.waiting.length === 0 &&
  r.ignored.length === 0 &&
  r.check.unmatched_rows.length === 0 &&
  r.check.probable_opening === null
const detailRows = computed(() => rows.value.filter((r) => !isPlain(r)))
const matchDays = computed(() => {
  const days: { day: string; names: string[] }[] = []
  for (const r of rows.value.filter(isPlain)) {
    const day = days.find((d) => d.day === r.check.last_day)
    const names = r.names === '' ? ['an account'] : r.names.split(', ')
    if (day === undefined) days.push({ day: r.check.last_day, names })
    else for (const n of names) if (!day.names.includes(n)) day.names.push(n)
  }
  return days.map((d) => ({
    day: formatDay(d.day),
    text:
      d.names.length > 2
        ? `All ${d.names.length} accounts match the statement of ${formatDay(d.day)}: ${d.names.join(', ')}`
        : `${d.names.join(' and ')} ${d.names.length > 1 ? 'match' : 'matches'} the statement of ${formatDay(d.day)}`,
  }))
})

// --- Pavel's rows the check names: read when the result shows ---------------------------------------

const found = ref<ReadonlyMap<UUID, Transaction>>(new Map())

const wantedIds = computed(() => [
  ...new Set(
    props.result.after.flatMap((c) =>
      c.probable_opening === null ? c.unmatched_rows : [...c.unmatched_rows, c.probable_opening],
    ),
  ),
])

let reading = 0
watchEffect(() => {
  const ids = wantedIds.value
  const mine = ++reading
  void (async () => {
    if (!accounts.loaded) await accounts.load()
    if (!tags.loaded) await tags.load()
    const read = new Map<UUID, Transaction>()
    for (const id of ids) {
      const t = await transactions.find(id)
      if (t !== null) read.set(id, t)
    }
    if (mine === reading) found.value = read
  })().catch((e: unknown) => console.warn("Could not read the rows the import's check names.", e))
})

function rowOf(id: UUID): { title: string; day: string; amount: MoneyAmount | null } {
  const t = found.value.get(id)
  if (t === undefined) return { title: 'A row of yours', day: '', amount: null }
  const title = rowText(t, {
    tagsById: tags.byId,
    accountsById: accounts.byId,
    viewAccountId: null,
  }).title
  return {
    title: title === '' ? 'A row of yours' : title,
    day: happenedOn(t),
    amount: amountCells(t, '', null)[0]?.amount ?? null,
  }
}

// --- Turn a possible starting income into a balance correction (design §11.2) ---------------------

/** The income being asked about, and which row's refusal is shown. */
const asking = ref<UUID | null>(null)
const converting = ref(false)
const turnRefusal = ref<{ id: UUID; text: string } | null>(null)

const asked = computed(() =>
  asking.value === null ? null : (found.value.get(asking.value) ?? null),
)
const askedAccount = computed(() => {
  const id = asked.value?.account_id__to
  return id ? (accounts.byId.get(id)?.name ?? '') : ''
})

function askToTurn(id: UUID): void {
  turnRefusal.value = null
  asking.value = id
}

async function turnIntoCorrection(): Promise<void> {
  const id = asking.value
  if (id === null) return
  converting.value = true
  turnRefusal.value = null
  try {
    await transactions.convertIncomeToCorrection(id)
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e)
    turnRefusal.value = {
      id,
      text:
        e instanceof NotAnIncomeError
          ? 'This row is no longer an income, so it was not turned into a correction.'
          : `Could not turn the income into a correction (${message}).`,
    }
    asking.value = null
    converting.value = false
    return
  }
  asking.value = null
  try {
    await store.recheckBalances()
  } catch (e) {
    turnRefusal.value = {
      id,
      text: `The income is now a correction, but the balances could not be checked again (${e instanceof Error ? e.message : String(e)}).`,
    }
  } finally {
    converting.value = false
  }
}

function openRow(id: UUID): void {
  void router.push({ path: '/transactions', query: { edit: id } })
}
</script>

<template>
  <div class="flex flex-col gap-4" data-import-result>
    <section class="flex flex-col gap-2" aria-label="What the import did">
      <h2 class="text-lg font-semibold">
        {{ onlyIgnores ? 'Ignored' : 'Imported' }} {{ result.lines }}
        {{ result.lines === 1 ? 'line' : 'lines' }} from {{ result.files }}
        {{ result.files === 1 ? 'file' : 'files' }}
      </h2>
      <ul class="flex flex-col gap-1">
        <li v-for="line in outcomes" :key="line">{{ line }}</li>
      </ul>
    </section>

    <div class="flex flex-wrap gap-2">
      <Button
        v-if="touched > 0"
        :label="`Show these ${touched} in Transactions`"
        @click="showThese"
      />
      <Button
        v-if="waitingNow > 0"
        :label="`Review the ${waitingNow} that wait`"
        outlined
        severity="secondary"
        @click="emit('review')"
      />
      <Button label="Import more files" outlined severity="secondary" @click="emit('more')" />
    </div>

    <section
      v-if="mlRows.length > 0"
      class="flex flex-col gap-2"
      aria-label="MoneyLover's balances"
      data-ml-corrections
    >
      <h3 class="font-semibold">MoneyLover's balances</h3>
      <div v-for="c in mlRows" :key="c.account_id" class="flex flex-col gap-1" data-ml-correction>
        <p v-if="c.done" data-ml-correction-done>
          ✓ {{ c.name }} set to <MoneyText :amount="c.amount" /> at {{ c.day }}, as in MoneyLover
        </p>
        <Button
          v-else
          type="button"
          outlined
          severity="secondary"
          class="self-start !h-auto !whitespace-normal !text-left"
          :loading="correcting === c.account_id"
          @click="correct(c.account_id)"
        >
          <span
            >Set {{ c.name }} to <MoneyText :amount="c.amount" /> at {{ c.day }}, as in
            MoneyLover</span
          >
        </Button>
        <FormRefusal
          :text="correctionFailure?.id === c.account_id ? correctionFailure.text : null"
          own-row
        />
      </div>
    </section>

    <section class="flex flex-col gap-2" aria-label="Undo">
      <div>
        <Button
          v-if="canUndo"
          label="Undo this import"
          icon="pi pi-undo"
          outlined
          severity="secondary"
          :loading="undoing"
          @click="undo"
        />
      </div>
      <p v-if="canUndo" class="text-sm text-gray-600 dark:text-gray-300">
        Undo takes back what this import did to your transactions. Rules and tags it made stay.
      </p>
      <p
        v-else-if="undoError === null"
        data-undo-gone
        class="text-sm text-gray-600 dark:text-gray-300"
      >
        {{ whyNoUndo }}
      </p>
      <FormRefusal :text="undoError" own-row />
    </section>

    <section
      v-if="rows.length > 0"
      class="flex flex-col gap-3"
      aria-label="Balances against the statement"
    >
      <h3 class="font-semibold">Balances against the statement</h3>
      <ul v-if="matchDays.length > 0" class="flex flex-col gap-0.5">
        <li v-for="d in matchDays" :key="d.day" data-matches>✓ {{ d.text }}</li>
      </ul>
      <div
        v-if="detailRows.length > 0"
        class="hidden grid-cols-[1fr_auto_auto] gap-x-6 text-sm text-gray-500 md:grid dark:text-gray-400"
      >
        <span>Account</span>
        <span class="text-right">App</span>
        <span class="text-right">Statement</span>
      </div>
      <div
        v-for="row in detailRows"
        :key="row.key"
        class="flex flex-col gap-2 border-b border-gray-200 pb-3 last:border-b-0 dark:border-gray-700"
        data-balance-row
      >
        <div class="grid grid-cols-[1fr_auto] gap-x-6 gap-y-1 md:grid-cols-[1fr_auto_auto]">
          <span class="col-span-2 font-medium md:col-span-1">{{ row.names }}</span>
          <span class="text-sm md:text-base">
            <span class="text-gray-500 md:hidden dark:text-gray-400">App </span>
            <MoneyText :amount="row.check.app" />
          </span>
          <span class="text-right text-sm md:text-base">
            <span class="text-gray-500 md:hidden dark:text-gray-400">Statement </span>
            <MoneyText :amount="row.check.statement" />
          </span>
        </div>

        <p v-if="row.matches" data-matches>✓ matches</p>
        <p v-else-if="row.diff !== null" data-differs>
          differs by <MoneyText :amount="row.diff" />{{
            row.waiting.length > 0
              ? `: ${plural(row.waiting.length, 'line still waits', 'lines still wait')} for you`
              : ''
          }}
        </p>
        <p v-else data-currencies>in different currencies, not compared</p>

        <div
          v-if="row.check.probable_opening !== null"
          data-probable-opening
          class="flex flex-col gap-1"
        >
          <p>
            This income may be your starting money counted twice, or a row recorded differently:
          </p>
          <div class="flex flex-wrap items-center gap-2">
            <Button
              :label="rowOf(row.check.probable_opening).title"
              text
              severity="secondary"
              icon="pi pi-external-link"
              :aria-label="`Open ${rowOf(row.check.probable_opening).title}`"
              @click="openRow(row.check.probable_opening)"
            />
            <Button
              v-if="found.has(row.check.probable_opening)"
              label="Turn into a correction"
              outlined
              severity="secondary"
              @click="askToTurn(row.check.probable_opening)"
            />
          </div>
          <FormRefusal
            :text="
              turnRefusal !== null && turnRefusal.id === row.check.probable_opening
                ? turnRefusal.text
                : null
            "
            own-row
          />
        </div>

        <div v-if="row.check.unmatched_rows.length > 0" class="flex flex-col gap-1" data-unmatched>
          <h4 class="text-sm font-semibold">Your rows no bank line matched</h4>
          <ul class="flex flex-col gap-1">
            <li v-for="id in row.check.unmatched_rows" :key="id" class="flex items-center gap-2">
              <Button
                :label="rowOf(id).title"
                text
                severity="secondary"
                :aria-label="`Open ${rowOf(id).title}`"
                @click="openRow(id)"
              />
              <span v-if="rowOf(id).day !== ''" class="text-sm text-gray-500 dark:text-gray-400">
                {{ formatDay(rowOf(id).day) }}
              </span>
              <MoneyText v-if="rowOf(id).amount" :amount="rowOf(id).amount!" />
            </li>
          </ul>
        </div>

        <div v-if="row.waiting.length > 0" class="flex flex-col gap-1" data-waiting>
          <div class="flex items-center gap-1" data-waiting-header>
            <Button
              type="button"
              :label="isFolded(row) ? 'Expand' : 'Collapse'"
              :icon="isFolded(row) ? 'pi pi-chevron-right' : 'pi pi-chevron-down'"
              severity="secondary"
              text
              :aria-label="`${isFolded(row) ? 'Expand' : 'Collapse'} ${waitingName(row)}`"
              :aria-expanded="!isFolded(row)"
              :aria-controls="`waiting-${row.key}`"
              :pt="{ label: { class: 'hidden md:inline' } }"
              data-waiting-fold="start"
              @click="fold(row)"
            />
            <h4 class="text-sm font-semibold">
              Lines still waiting
              <span class="font-normal text-gray-500 dark:text-gray-400"
                >({{ row.waiting.length }})</span
              >
            </h4>
          </div>
          <ul v-if="!isFolded(row)" :id="`waiting-${row.key}`" class="flex flex-col gap-1">
            <li v-for="w in row.waiting" :key="w.ref" class="flex items-center gap-2">
              <Button
                :label="w.text"
                text
                severity="secondary"
                :aria-label="`Open ${w.text}`"
                @click="emit('open', w.ref)"
              />
              <span v-if="w.day !== ''" class="text-sm text-gray-500 dark:text-gray-400">{{
                formatDay(w.day)
              }}</span>
              <MoneyText :amount="w.amount" />
            </li>
          </ul>
          <div v-if="!isFolded(row)">
            <Button
              type="button"
              label="Collapse"
              icon="pi pi-chevron-up"
              severity="secondary"
              text
              :aria-label="`Collapse ${waitingName(row)}`"
              aria-expanded="true"
              :aria-controls="`waiting-${row.key}`"
              :pt="{ label: { class: 'hidden md:inline' } }"
              data-waiting-fold="end"
              @click="foldFromEnd($event, row)"
            />
          </div>
        </div>

        <div v-if="row.ignored.length > 0" class="flex flex-col gap-1" data-ignored>
          <h4 class="text-sm font-semibold">Lines you ignored</h4>
          <ul class="flex flex-col gap-1">
            <li v-for="i in row.ignored" :key="i.id" class="flex items-center gap-2">
              <span>{{ i.text }}</span>
              <span v-if="i.day !== ''" class="text-sm text-gray-500 dark:text-gray-400">{{
                formatDay(i.day)
              }}</span>
              <MoneyText :amount="i.amount" />
            </li>
          </ul>
        </div>
      </div>
    </section>

    <Dialog
      :visible="asking !== null"
      modal
      header="Turn into a correction?"
      class="w-[28rem] max-w-[92vw]"
      @update:visible="(v: boolean) => !v && (asking = null)"
    >
      <p v-if="asked">
        Turn the income of <MoneyText :amount="asked.amount__to" /> on
        {{ formatDay(happenedOn(asked)) }} into a balance correction? The income goes, and
        {{ askedAccount }} is set to <MoneyText :amount="asked.amount__to" /> at that moment.
      </p>
      <template #footer>
        <Button label="Cancel" text severity="secondary" @click="asking = null" />
        <Button label="Turn into a correction" :loading="converting" @click="turnIntoCorrection" />
      </template>
    </Dialog>
  </div>
</template>
