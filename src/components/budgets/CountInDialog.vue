<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import Dialog from 'primevue/dialog'
import InputText from 'primevue/inputtext'
import Message from 'primevue/message'
import TransactionFilterChips from '@/components/transactions/TransactionFilterChips.vue'
import TransactionFilterPanel from '@/components/transactions/TransactionFilterPanel.vue'
import TransactionItem from '@/components/transactions/TransactionItem.vue'
import { MUTED, useRowContext, useRowSupport } from '@/components/transactions/rowShared'
import type { ShortId } from '@/db/shortId'
import type { Transaction } from '@/db/types'
import type { UUID } from '@/db/uuid'
import { countingDate } from '@/aggregation/amounts'
import { dayName, formatDayHeader } from '@/format/date'
import { useBudgetsStore } from '@/stores/budgets'
import { useLayoutStore } from '@/stores/layout'
import { useTagsStore } from '@/stores/tags'
import { isIncomeCategory } from '@/tags/income'
import {
  EMPTY_FILTER,
  focusCategories,
  matchesListFilter,
  toListFilter,
  type ListFilterState,
} from '@/transactions/filter'
import { continuationLooks, rowText } from '@/transactions/rowModel'
import { countInCandidates } from './budgetPage'

/**
 * "Count a transaction in…" (design §10.2, §4.7): the transactions of the
 * period shown that the budget does not count, as the Transactions page draws
 * them (the shared row under day headers), to search and filter and pick one
 * from. The search and the Filter panel are the page's, over a filter held
 * here (not in the URL). The picked row counts in the budget whatever its rule
 * (`force … 'in'`), and the dialog closes. The store's refusal shows here.
 */
const props = defineProps<{ budgetId: ShortId }>()
const visible = defineModel<boolean>('visible', { required: true })

const store = useBudgetsStore()
const tags = useTagsStore()
const layout = useLayoutStore()
const ctx = useRowContext(() => null)
const filterState = ref<ListFilterState>(EMPTY_FILTER)
const error = ref<string | null>(null)
const saving = ref(false)
/** Escape closes a panel that is open, not the dialog under it. */
const panelOpen = ref(false)

const view = computed(() => store.view(props.budgetId))
const budgetName = computed(() => view.value?.budget.name ?? 'the budget')
const date = computed(() => view.value?.shown?.settings.options.date ?? null)

const candidates = computed<Transaction[]>(() => {
  const v = view.value
  if (!visible.value || v === undefined || v.shown === null) return []
  const byId = ctx.value.tagsById
  const counting = {
    today: store.today,
    isIncomeCategory: (id: ShortId) => isIncomeCategory(id, byId),
  }
  return countInCandidates(store.transactions, v, v.shown.settings.options.date, counting)
})

/** What `TransactionsRepository.descriptions()` reads, from the transactions held: the note, and the bank's text (`description__auto.text`) when there is one, joined by a newline. */
const descriptions = computed(() =>
  store.transactions.flatMap((t) => {
    const auto = t.description__auto as { text?: unknown } | null
    const bank = auto !== null && typeof auto.text === 'string' ? auto.text : null
    const text = [t.description__user, bank].filter((v): v is string => v !== null).join('\n')
    return text === '' ? [] : [{ id: t.id as UUID, description: text }]
  }),
)

/** The candidates the filter keeps: the rows the Transactions page lists for the same filter. */
const kept = computed(() => {
  const filter = toListFilter(filterState.value, tags.tags, descriptions.value)
  return candidates.value.filter((t) => matchesListFilter(t, filter))
})
const focus = computed(() => focusCategories(filterState.value, tags.tags))

/** The kept rows (newest first) by counting day, each with how it continues the row above. */
const days = computed(() => {
  const d = date.value
  if (d === null) return []
  const full = layout.transactionRows === 'full'
  const result: {
    day: string
    rows: {
      t: Transaction
      above: Transaction | null
      look: ReturnType<typeof continuationLooks>[number] | null
    }[]
  }[] = []
  for (const t of kept.value) {
    const day = countingDate(t, d)
    let group = result[result.length - 1]
    if (group?.day !== day) {
      group = { day, rows: [] }
      result.push(group)
    }
    group.rows.push({ t, above: group.rows[group.rows.length - 1]?.t ?? null, look: null })
  }
  if (full) {
    for (const g of result) {
      const looks = continuationLooks(
        g.rows.map((r) => r.t),
        ctx.value,
      )
      g.rows.forEach((r, i) => (r.look = looks[i] ?? null))
    }
  }
  return result
})

const { today, now, deviceZone, tableFor } = useRowSupport(() => kept.value)

watch(visible, (open) => {
  if (!open) return
  filterState.value = EMPTY_FILTER
  error.value = null
})

function labelOf(t: Transaction) {
  return `Count ${rowText(t, ctx.value).title} in ${budgetName.value}`
}

/** Escape closes the panel first: the dialog's own listener hears the same key a moment later. */
function onPanel(open: boolean) {
  if (open) panelOpen.value = true
  else setTimeout(() => (panelOpen.value = false), 0)
}

async function pick(id: UUID) {
  if (saving.value) return
  saving.value = true
  error.value = null
  try {
    await store.force(props.budgetId, id, 'in')
    visible.value = false
  } catch (e) {
    error.value = e instanceof Error ? e.message : String(e)
  } finally {
    saving.value = false
  }
}
</script>

<template>
  <Dialog
    v-model:visible="visible"
    modal
    header="Count a transaction in"
    :draggable="false"
    :close-on-escape="!panelOpen"
    class="w-[46rem] max-w-[calc(100vw-2rem)]"
  >
    <div class="flex flex-col gap-3">
      <p class="text-sm">
        Transactions of this period that {{ budgetName }} does not count. The one you pick counts in
        it whatever its rule.
      </p>
      <div class="flex items-center gap-2">
        <InputText
          id="count-in-search"
          :model-value="filterState.q"
          type="search"
          placeholder="Search"
          aria-label="Search the transactions"
          class="min-w-0 flex-1"
          @update:model-value="
            (q: string | undefined) => (filterState = { ...filterState, q: q ?? '' })
          "
        />
        <TransactionFilterPanel
          :state="filterState"
          @change="(next: ListFilterState) => (filterState = next)"
          @panel="onPanel"
        />
      </div>
      <!-- The chips keep the page bar's classes, which do not wrap on a phone: they scroll here. -->
      <div class="overflow-x-auto">
        <TransactionFilterChips
          :state="filterState"
          @change="(next: ListFilterState) => (filterState = next)"
        />
      </div>
      <Message v-if="error" severity="error" :closable="false">{{ error }}</Message>
      <div v-if="days.length > 0" class="max-h-[50vh] overflow-y-auto">
        <section v-for="d in days" :key="d.day" :data-day="d.day">
          <h3
            data-day-header
            class="sticky top-0 z-[5] border-b border-gray-200 bg-(--p-dialog-background) py-1.5 text-sm font-semibold dark:border-gray-700"
          >
            <span v-if="dayName(d.day, today)">{{ dayName(d.day, today) }}</span
            >{{ dayName(d.day, today) ? ' ' : ''
            }}<span :class="dayName(d.day, today) ? ['font-normal', MUTED] : undefined">{{
              formatDayHeader(d.day, today)
            }}</span>
          </h3>
          <ul>
            <TransactionItem
              v-for="r in d.rows"
              :key="r.t.id"
              :transaction="r.t"
              :above="r.above"
              :continues="r.look"
              :focus="focus"
              :today="today"
              :now="now"
              :device-zone="deviceZone"
              :table-for="tableFor"
              :button-label="labelOf(r.t)"
              @open="pick"
            />
          </ul>
        </section>
      </div>
      <p v-else class="text-sm" :class="MUTED">
        {{
          candidates.length === 0
            ? 'Every transaction of this period already counts here.'
            : 'Nothing matches.'
        }}
      </p>
    </div>
  </Dialog>
</template>
