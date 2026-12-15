<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import Button from 'primevue/button'
import Dialog from 'primevue/dialog'
import InputText from 'primevue/inputtext'
import Message from 'primevue/message'
import { moneyAmount } from '@/db/MoneyAmount'
import FooterQuestion from '@/components/FooterQuestion.vue'
import FormRefusal from '@/components/FormRefusal.vue'
import { useDiscardGuard } from '@/components/useDiscardGuard'
import { STICKY_FOOTER, revealRefusal } from '@/components/refusedSave'
import type { ShortId } from '@/db/shortId'
import type { CountedRow } from '@/budgets/engine'
import { formatMoney, usualDecimals } from '@/format/currency'
import { useBudgetsStore } from '@/stores/budgets'
import { useLayoutStore } from '@/stores/layout'
import { parseAmountInput } from '@/transactions/entryInput'
import { DERIVED_CLASS } from '@/components/derived'
import MoneyText from '@/components/MoneyText.vue'
import TransactionItem from '@/components/transactions/TransactionItem.vue'
import { useRowSupport } from '@/components/transactions/rowShared'
import { periodLabel } from './periodLabel'
import { sharePeriods, spreadError, spreadPrefill, spreadPurchase, spreadRemainder } from './spreadForm'

/**
 * "Spread over periods…" (design §9): spreads the purchase `row` counts in
 * budget `budgetId` over this period and later ones, one share per period
 * (the first is this period's own). Saving writes a move from each later
 * period into this one (`store.spread`). For a purchase that already has a spread
 * here it opens as "Redo the spread", prefilled for the current amount, and
 * Save replaces the old moves with the new ones; Cancel changes nothing.
 */
const props = defineProps<{ budgetId: ShortId; row: CountedRow }>()
const visible = defineModel<boolean>('visible', { required: true })
const emit = defineEmits<{ saved: [] }>()

const store = useBudgetsStore()
const layout = useLayoutStore()

const view = computed(() => store.view(props.budgetId))
const settings = computed(() => view.value?.shown?.settings ?? null)
const currency = computed(() => settings.value?.currency ?? '')
const decimals = computed(() => usualDecimals(currency.value))
const purchase = computed(() => spreadPurchase(props.row))
const transaction = computed(
  () => store.transactions.find((t) => t.id === props.row.transaction_id) ?? null,
)
/** The purchase's live spread in this budget: when there is one, saving redoes it (PILE-08.9). */
const earlier = computed(() => store.spreadMovesOf(props.budgetId, props.row.transaction_id))
const redo = computed(() => earlier.value.length > 0)
/**
 * What the earlier spread moved into the period shown, less what it moved out of it, in the
 * budget's currency: the room it made here is not the budget's own. After the purchase's day
 * moved, only the moves that touch this period count (PILE-08.11): one into it adds room, one
 * out of it took room away, and a move between two other periods changes nothing here.
 */
const alreadyBorrowed = computed(() => {
  const period = view.value?.shown?.period
  if (!period) return 0
  const inside = (day: string | null) =>
    day !== null && day >= period.start && (period.end === null || day <= period.end)
  return earlier.value.reduce((sum, m) => {
    const amount = m.amount.value / 10 ** m.amount.scale
    if (inside(m.to_date)) return sum + amount
    if (inside(m.from_date)) return sum - amount
    return sum
  }, 0)
})

const { today, now, deviceZone, tableFor } = useRowSupport(() =>
  transaction.value ? [transaction.value] : [],
)

/** What blocks spreading, as the only thing the dialog then shows. */
const blocked = computed(() => {
  if (purchase.value === null) {
    return `No ${props.row.amount.currency} → ${currency.value} rate yet: the purchase cannot be spread.`
  }
  if (settings.value === null || settings.value.limit === null) {
    return 'Spread needs a limit to fill the periods.'
  }
  return null
})

const texts = ref<string[]>([])
/** Per share: typed by the user (true) or still the offered value (false, shown fainter). */
const typed = ref<boolean[]>([])
/** What each share is while not typed: the offer, 0 for an added period. */
const offered = ref<string[]>([])
const attempted = ref(false)
const failure = ref('')
const busy = ref(false)
/** How many shares the form opened with: another period added is a change too. */
let openedCount = 0

const discardGuard = useDiscardGuard({
  hasChanges: () => typed.value.some(Boolean) || texts.value.length !== openedCount,
  close: () => (visible.value = false),
})
const { asking: askingDiscard } = discardGuard

const shareText = (n: number) => n.toFixed(decimals.value)

watch(
  visible,
  (open) => {
    if (!open) return
    const v = view.value
    offered.value = v && blocked.value === null ? spreadPrefill(v, props.row, alreadyBorrowed.value).map(shareText) : []
    texts.value = [...offered.value]
    typed.value = offered.value.map(() => false)
    attempted.value = false
    failure.value = ''
    openedCount = texts.value.length
    discardGuard.keepEditing()
  },
  { immediate: true },
)

/** The periods of the shares: the purchase's own, then each next one (undefined where the budget has none). */
const periods = computed(() =>
  sharePeriods(
    (from, to) => store.periodsOf(props.budgetId, from, to),
    props.row.counting_date,
    texts.value.length,
  ),
)
/** Another period can be added while the last has a successor. */
const canAdd = computed(() => {
  const last = periods.value[periods.value.length - 1]
  return last?.end != null
})

function add() {
  offered.value[texts.value.length] = shareText(0)
  texts.value.push(shareText(0))
  typed.value.push(false)
}
function removeLast() {
  if (texts.value.length > 2) {
    texts.value.pop()
    typed.value.pop()
    offered.value.length = Math.min(offered.value.length, texts.value.length)
  }
}

/** The purchase in the budget's currency, to spread over the shares: converted when it is in another. */
const purchaseShown = computed(() =>
  purchase.value === null
    ? null
    : moneyAmount(
        Math.round(purchase.value * 10 ** decimals.value),
        decimals.value,
        currency.value,
      ),
)
const otherCurrency = computed(() => props.row.amount.currency !== currency.value)

const isLast = (i: number) => i === texts.value.length - 1
const purchaseText = computed(() =>
  purchase.value === null
    ? ''
    : formatMoney(
        moneyAmount(Math.round(purchase.value * 10 ** decimals.value), decimals.value, currency.value),
      ),
)

/** The purchase in a hint: its amount, or its name while amounts are hidden (a `title` is no place for a hidden amount). */
const purchaseHint = computed(() => (layout.hideAmounts ? 'the purchase' : purchaseText.value))

const sourceOf = (i: number) =>
  isLast(i)
    ? `The rest of ${purchaseHint.value}`
    : i === 0
      ? "This period's room, from the limit"
      : texts.value[i] !== offered.value[i]
        ? // A share that was last, kept when a period was added after it.
          `The rest of ${purchaseHint.value}, kept when a period was added`
        : 'The rest, spread evenly over the next periods'

/** The last share, until typed over, is the purchase less the other shares (while they are all amounts). */
function followOthers() {
  const last = texts.value.length - 1
  if (last < 0 || typed.value[last] || purchase.value === null) return
  const others: number[] = []
  for (const t of texts.value.slice(0, last)) {
    const p = parseAmountInput(t, currency.value)
    if (!('amount' in p)) return
    others.push(p.amount.value / 10 ** p.amount.scale)
  }
  const rest = shareText(spreadRemainder(others, purchase.value, decimals.value))
  if (texts.value[last] !== rest) texts.value[last] = rest
}
watch([texts, typed], followOthers, { deep: true })

function reset(i: number) {
  texts.value[i] = offered.value[i] ?? shareText(0)
  typed.value[i] = false
  followOthers()
}

/** An erased share goes back to the offered value too. */
function committed(i: number) {
  if (texts.value[i]!.trim() === '') reset(i)
}

const parsed = computed(() =>
  texts.value.map((t) => {
    const p = parseAmountInput(t, currency.value)
    if ('amount' in p) return { amount: p.amount.value / 10 ** p.amount.scale }
    return { error: 'empty' in p ? 'Type an amount.' : `${p.error}.` }
  }),
)

const message = computed(() => {
  const last = texts.value.length - 1
  // A last share that follows the others always makes the sum; it can only go below 0.
  if (!typed.value[last] && texts.value[last]?.trim().startsWith('-')) {
    return `The other shares add up to more than ${layout.hideAmounts ? '•••' : purchaseText.value}.`
  }
  const amounts: number[] = []
  for (const p of parsed.value) {
    if ('error' in p) return p.error
    amounts.push(p.amount)
  }
  if (purchase.value === null || !typed.value[last]) return null
  // Only a typed last share can break the sum.
  return spreadError(amounts, purchase.value, decimals.value, currency.value, layout.hideAmounts)
})

/**
 * What shows beside the shares: a message about the sum (the shares add up wrongly, or the other
 * shares already exceed the purchase) at once, since it only exists when no share is mistyped; a
 * mistyped share's message only after a Save was refused.
 */
const shownMessage = computed(() =>
  message.value !== null && (attempted.value || parsed.value.every((p) => 'amount' in p))
    ? message.value
    : null,
)

/** The share a refusal is about: the first that is no amount, else (shares that do not add up) the last. */
const refusedShare = computed(() => {
  if (message.value === null) return null
  const bad = parsed.value.findIndex((p) => 'error' in p)
  return bad >= 0 ? bad : texts.value.length - 1
})
const refusal = computed(() =>
  attempted.value && message.value !== null && refusedShare.value !== null
    ? { reason: message.value, inputId: `spread-${refusedShare.value}` }
    : null,
)

async function save() {
  attempted.value = true
  failure.value = ''
  const t = transaction.value
  if (refusal.value) {
    await revealRefusal(refusal.value.inputId)
    return
  }
  if (t === null) {
    failure.value = 'This purchase is no longer there.'
    return
  }
  busy.value = true
  try {
    await store.spread(
      props.budgetId,
      t,
      parsed.value.map((p) => p.amount ?? 0),
      redo.value,
    )
    emit('saved')
    visible.value = false
  } catch (e) {
    failure.value = e instanceof Error ? e.message : String(e)
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <Dialog
    :visible="visible"
    modal
    :header="redo ? 'Redo the spread' : 'Spread over periods'"
    :draggable="false"
    class="w-[46rem] max-w-[calc(100vw-2rem)]"
    @update:visible="(open: boolean) => (open ? (visible = true) : discardGuard.requestClose())"
  >
    <Message v-if="blocked" severity="warn" :closable="false">{{ blocked }}</Message>
    <form v-else class="flex flex-col gap-4" novalidate @submit.prevent="save">
      <ul v-if="transaction" data-purchase>
        <TransactionItem
          :transaction="transaction"
          :interactive="false"
          :today="today"
          :now="now"
          :device-zone="deviceZone"
          :table-for="tableFor"
        />
      </ul>
      <p v-if="purchaseShown && otherCurrency" class="text-sm tabular-nums" data-to-spread>
        To spread:
        <MoneyText :amount="purchaseShown" prefix="≈" />
      </p>
      <!-- A phone puts the period above its field; from md up, beside it. -->
      <div
        v-for="(_, i) in texts"
        :key="i"
        class="group flex flex-wrap items-center gap-x-3 gap-y-1 md:flex-nowrap"
      >
        <label :for="`spread-${i}`" class="w-full md:w-auto md:flex-1">
          {{ periods[i] ? periodLabel(periods[i]!, today) : 'No period' }}
          <small v-if="i === 0" class="whitespace-nowrap text-gray-500 dark:text-gray-400"
            >(this period)</small
          >
        </label>
        <InputText
          :id="`spread-${i}`"
          v-model="texts[i]"
          inputmode="decimal"
          autocomplete="off"
          class="w-32 text-right"
          :class="typed[i] ? undefined : DERIVED_CLASS"
          :title="typed[i] ? undefined : sourceOf(i)"
          @input="typed[i] = true"
          @change="committed(i)"
          :invalid="shownMessage !== null"
          :aria-invalid="shownMessage !== null ? 'true' : undefined"
        />
        <span class="w-10 text-gray-500 dark:text-gray-400">{{ currency }}</span>
        <span class="w-8 shrink-0 md:w-20">
          <Button
            v-if="typed[i]"
            type="button"
            label="Reset"
            icon="pi pi-undo"
            severity="secondary"
            text
            size="small"
            :pt="{ label: { class: 'hidden md:inline' } }"
            :aria-label="`Reset share ${i + 1} to the offered value`"
            :title="
              layout.hideAmounts
                ? 'Back to the offered value'
                : `Back to the offered value: ${offered[i] ?? shareText(0)}`
            "
            class="md:opacity-0 md:transition-opacity md:group-hover:opacity-100 md:group-focus-within:opacity-100 md:focus:opacity-100"
            @click="reset(i)"
          />
        </span>
      </div>
      <Message v-if="shownMessage" severity="error" :closable="false" data-sum-message>{{
        shownMessage
      }}</Message>
      <div class="flex flex-wrap gap-2">
        <Button
          type="button"
          label="Add a period"
          icon="pi pi-plus"
          severity="secondary"
          text
          size="small"
          :disabled="!canAdd"
          @click="add"
        />
        <Button
          type="button"
          label="Remove the last period"
          icon="pi pi-minus"
          severity="secondary"
          text
          size="small"
          :disabled="texts.length <= 2"
          @click="removeLast"
        />
      </div>
      <Message v-if="failure" severity="error" :closable="false">{{ failure }}</Message>
      <div data-form-footer :class="STICKY_FOOTER">
        <FooterQuestion
          v-if="askingDiscard"
          question="Discard your changes?"
          keep-label="Keep editing"
          confirm-label="Discard"
          @keep="discardGuard.keepEditing"
          @confirm="discardGuard.discard"
        />
        <div v-else class="flex flex-wrap items-center justify-end gap-2">
          <FormRefusal :text="refusal?.reason ?? null" />
          <Button
            type="button"
            label="Cancel"
            severity="secondary"
            text
            @click="discardGuard.requestClose"
          />
          <Button type="submit" label="Save" :disabled="busy" />
        </div>
      </div>
    </form>
  </Dialog>
</template>
