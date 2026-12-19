<script setup lang="ts">
import { computed, ref } from 'vue'
import Button from 'primevue/button'
import MoneyText from '@/components/MoneyText.vue'
import { MUTED } from '@/components/transactions/rowShared'
import type { MoneyLoverCompare, MoneyLoverOffer } from '@/import/moneylover/types'
import { formatDay } from '@/format/date'
import { pathLabel, tagPath } from '@/tags/tree'
import { useImportStore } from '@/stores/importReview'
import { useTagsStore } from '@/stores/tags'

/**
 * Both apps side by side under a MoneyLover line (MLOVER-06.7), one block per row of the app the
 * line sits beside: "In the app" and "In MoneyLover" each hold the category name, the note, the
 * amount and the day, also where they agree, so Pavel never decides blindly. A split lists every
 * category of the app's row against every row of MoneyLover's. The two columns stack on a phone
 * (`md:`). Where the lines offer a choice (`offers`: "Use MoneyLover's", "Keep both", "Use
 * MoneyLover's category"), each is one `Button` that calls the store's `decideMoneyLover`.
 */
const props = defineProps<{
  entries: readonly MoneyLoverCompare[]
  offers: readonly MoneyLoverOffer[]
}>()

const store = useImportStore()
const tags = useTagsStore()

/** The app's categories as tag paths ("Food › Groceries"); an id the app no longer knows is left out. */
function categoriesOf(ids: readonly string[]): string[] {
  const out: string[] = []
  for (const id of ids) {
    const tag = tags.byId.get(id as never)
    if (tag !== undefined) out.push(pathLabel(tagPath(tag, tags.byId)))
  }
  return out
}

const blocks = computed(() =>
  props.entries.map((e) => ({
    id: e.transaction_id,
    app: {
      categories: categoriesOf(e.app.categories),
      note: e.app.note === null || e.app.note.trim() === '' ? null : e.app.note,
      amount: e.app.amount,
      day: formatDay(e.app.when.local.slice(0, 10)),
    },
    rows: e.moneylover.map((m, i) => ({
      key: `${m.ref ?? 'none'}-${i}`,
      category: m.category.trim() === '' ? null : m.category,
      note: m.note.trim() === '' ? null : m.note,
      amount: m.amount,
      day: formatDay(m.date),
    })),
  })),
)

/** The line an offer is for, named by its note (the first row of MoneyLover's side). */
function targetOf(o: MoneyLoverOffer): string {
  for (const e of props.entries)
    for (const m of e.moneylover)
      if (m.ref !== null && o.refs.includes(m.ref) && m.note.trim() !== '') return m.note.trim()
  const first = props.entries[0]?.moneylover[0]
  return first?.note.trim() || first?.category || 'this line'
}

const failure = ref<string | null>(null)
const busy = ref(false)
async function choose(offer: MoneyLoverOffer): Promise<void> {
  failure.value = null
  busy.value = true
  try {
    // `decideMoneyLover` is the store's (moneylover plan, Task 20).
    await (
      store as unknown as { decideMoneyLover(o: MoneyLoverOffer): Promise<void> }
    ).decideMoneyLover(offer)
  } catch (e) {
    failure.value = `Could not take the choice (${e instanceof Error ? e.message : String(e)}).`
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <div class="flex flex-col gap-2 py-1 text-sm" data-ml-compare>
    <div
      v-for="b in blocks"
      :key="b.id"
      class="grid grid-cols-1 gap-x-4 gap-y-2 rounded-md border border-gray-200 p-2 md:grid-cols-2 dark:border-gray-700"
      data-ml-compare-entry
    >
      <section class="flex min-w-0 flex-col gap-0.5" data-ml-app>
        <h4 class="text-xs font-semibold uppercase tracking-wide" :class="MUTED">In the app</h4>
        <p data-category>
          <template v-if="b.app.categories.length > 0">
            <span v-for="c in b.app.categories" :key="c" class="block">{{ c }}</span>
          </template>
          <span v-else :class="MUTED">no category</span>
        </p>
        <p data-note>
          <template v-if="b.app.note !== null">{{ b.app.note }}</template>
          <span v-else :class="MUTED">no note</span>
        </p>
        <p :class="MUTED" data-amount-when>
          <MoneyText :amount="b.app.amount" /> · {{ b.app.day }}
        </p>
      </section>
      <section class="flex min-w-0 flex-col gap-1" data-ml-moneylover>
        <h4 class="text-xs font-semibold uppercase tracking-wide" :class="MUTED">In MoneyLover</h4>
        <div v-for="r in b.rows" :key="r.key" class="flex flex-col gap-0.5" data-ml-row>
          <p data-category>
            <template v-if="r.category !== null">{{ r.category }}</template>
            <span v-else :class="MUTED">no category</span>
          </p>
          <p data-note>
            <template v-if="r.note !== null">{{ r.note }}</template>
            <span v-else :class="MUTED">no note</span>
          </p>
          <p :class="MUTED" data-amount-when><MoneyText :amount="r.amount" /> · {{ r.day }}</p>
        </div>
      </section>
    </div>
    <div v-if="offers.length > 0" class="flex flex-wrap items-center gap-2" data-ml-offers>
      <Button
        v-for="o in offers"
        :key="o.label"
        :label="o.label"
        size="small"
        :outlined="!o.chosen"
        :severity="o.chosen ? undefined : 'secondary'"
        :aria-label="`${o.label} for ${targetOf(o)}`"
        :aria-pressed="o.chosen"
        :disabled="busy"
        @click="choose(o)"
      />
    </div>
    <p v-if="failure" class="text-red-600 dark:text-red-400" role="alert">{{ failure }}</p>
  </div>
</template>
