<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import Button from 'primevue/button'
import Dialog from 'primevue/dialog'
import InputText from 'primevue/inputtext'
import Message from 'primevue/message'
import MoneyText from '@/components/MoneyText.vue'
import {
  MUTED,
  ROW_BUTTON_CLASS,
  ROW_CONTENT_CLASS,
  opensRow,
  useRowContext,
} from '@/components/transactions/rowShared'
import type { ShortId } from '@/db/shortId'
import type { Transaction } from '@/db/types'
import { countingDate } from '@/aggregation/amounts'
import { formatShortDate } from '@/format/date'
import { useBudgetsStore } from '@/stores/budgets'
import { isIncomeCategory } from '@/tags/income'
import { liveTag, rowText, transactionKind } from '@/transactions/rowModel'
import { countInCandidates } from './budgetPage'

/**
 * "Count a transaction in…" (design §10.2, §4.7): the transactions of the
 * period shown that the budget does not count, newest first, to search and
 * pick one from. The picked one counts in the budget whatever its rule
 * (`force … 'in'`), and the dialog closes. The store's refusal shows here.
 */
const props = defineProps<{ budgetId: ShortId }>()
const visible = defineModel<boolean>('visible', { required: true })

const store = useBudgetsStore()
const ctx = useRowContext(() => null)
const query = ref('')
const error = ref<string | null>(null)
const saving = ref(false)

const view = computed(() => store.view(props.budgetId))
const budgetName = computed(() => view.value?.budget.name ?? 'the budget')

interface Candidate {
  t: Transaction
  title: string
  day: string
  /** What the search looks in: the title, the description, the categories, the account. */
  words: string
}

const candidates = computed<Candidate[]>(() => {
  const v = view.value
  if (!visible.value || v === undefined || v.shown === null) return []
  const date = v.shown.settings.options.date
  const byId = ctx.value.tagsById
  const counting = {
    today: store.today,
    isIncomeCategory: (id: ShortId) => isIncomeCategory(id, byId),
  }
  return countInCandidates(store.transactions, v, date, counting).map((t) => {
    const text = rowText(t, ctx.value)
    const categories = t.categories.map((p) => liveTag(p.category_id, ctx.value.tagsById)?.name)
    return {
      t,
      title: text.title,
      day: countingDate(t, date),
      words: [text.title, text.description, text.account, ...categories]
        .filter((w): w is string => typeof w === 'string')
        .join(' ')
        .toLowerCase(),
    }
  })
})

const shown = computed(() => {
  const words = query.value.trim().toLowerCase().split(/\s+/).filter(Boolean)
  return candidates.value.filter((c) => words.every((w) => c.words.includes(w)))
})

/** The amount on the side the row shows: what was paid, or what came in for an income. */
function amountOf(t: Transaction) {
  return transactionKind(t) === 'income' ? t.amount__to : t.amount__from
}

watch(visible, (open) => {
  if (!open) return
  query.value = ''
  error.value = null
})

/** A click on a row picks it, but not one on its amount's reveal button (Hide amounts). */
function onClick(event: MouseEvent, c: Candidate) {
  if (!saving.value && opensRow(event)) void pick(c)
}

async function pick(c: Candidate) {
  saving.value = true
  error.value = null
  try {
    await store.force(props.budgetId, c.t.id, 'in')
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
    class="w-[32rem] max-w-[calc(100vw-2rem)]"
  >
    <div class="flex flex-col gap-3">
      <p class="text-sm">
        Transactions of this period that {{ budgetName }} does not count. The one you pick counts in
        it whatever its rule.
      </p>
      <InputText
        id="count-in-search"
        v-model="query"
        type="search"
        placeholder="Search"
        aria-label="Search the transactions"
        fluid
      />
      <Message v-if="error" severity="error" :closable="false">{{ error }}</Message>
      <ul v-if="shown.length > 0" class="flex max-h-[50vh] flex-col overflow-y-auto">
        <li
          v-for="c in shown"
          :key="c.t.id"
          class="group relative cursor-pointer"
          :data-candidate="c.t.id"
          @click="onClick($event, c)"
        >
          <Button
            type="button"
            text
            severity="secondary"
            :class="ROW_BUTTON_CLASS"
            :disabled="saving"
            :aria-label="`Count ${c.title}, ${formatShortDate(c.day, store.today)} in ${budgetName}`"
            data-row-button
          />
          <div class="flex items-center gap-3 px-3 py-2" :class="ROW_CONTENT_CLASS">
            <div class="min-w-0 flex-1">
              <p class="truncate font-medium">{{ c.title }}</p>
              <p class="text-sm" :class="MUTED">{{ formatShortDate(c.day, store.today) }}</p>
            </div>
            <MoneyText :amount="amountOf(c.t)" class="shrink-0 tabular-nums" />
          </div>
        </li>
      </ul>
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
