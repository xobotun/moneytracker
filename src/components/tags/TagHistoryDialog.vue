<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import Dialog from 'primevue/dialog'
import InputText from 'primevue/inputtext'
import Button from 'primevue/button'
import TotalText from '@/components/budgets/TotalText.vue'
import { periodLabel } from '@/components/budgets/periodLabel'
import type { BudgetImpact, TagEdit } from '@/budgets/tagHistory'
import type { ShortId } from '@/db/shortId'
import { useToday } from '@/composables/useToday'
import { useBudgetsStore } from '@/stores/budgets'
import { useTagsStore } from '@/stores/tags'
import { KIND_PLURALS } from './tagForm'

/**
 * Asks before a Tags-page edit that changes budgets' past (design §7.2): it
 * lists, per budget, the newest closed period the edit changes, before → after,
 * and how many earlier ones change too. "Keep history" (`keep`) archives the
 * old tag instead; "Rewrite history" (`rewrite`) does the edit as asked, once
 * "rewrite history" is typed. Either closes the dialog; the caller does the work.
 */
const props = defineProps<{ edit: TagEdit; impacts: BudgetImpact[] }>()
const visible = defineModel<boolean>('visible', { required: true })
const emit = defineEmits<{ keep: []; rewrite: [] }>()

const CONFIRM = 'rewrite history'

const budgets = useBudgetsStore()
const tags = useTagsStore()
const { today } = useToday()
const typed = ref('')

watch(
  visible,
  (open) => {
    if (open) typed.value = ''
  },
  { immediate: true },
)

const name = (id: ShortId | null) => (id === null ? '' : (tags.byId.get(id)?.name ?? ''))
const quoted = (id: ShortId | null) => `“${name(id)}”`

/** The edit as asked, as the opening sentence names it. */
const what = computed(() => {
  const e = props.edit
  if (e.kind === 'move') {
    return e.parent_id === null
      ? `Moving ${quoted(e.id)} to the top level`
      : `Moving ${quoted(e.id)} under ${quoted(e.parent_id)}`
  }
  if (e.kind === 'merge') return `Merging ${quoted(e.source_id)} into ${quoted(e.target_id)}`
  return `Deleting ${quoted(e.id)}`
})

/** What "Keep history" does instead. */
const keepText = computed(() => {
  const e = props.edit
  if (e.kind === 'move') {
    const where = e.parent_id === null ? 'at the top level' : `under ${quoted(e.parent_id)}`
    return `${quoted(e.id)} is archived where it is, with what it counted so far, and a copy of it ${where} takes what comes next. Budgets that count ${quoted(e.id)} count the copy too from their current period.`
  }
  if (e.kind === 'merge') {
    return `${quoted(e.source_id)} is archived instead of merged, with what it counted so far; new transactions go to ${quoted(e.target_id)}. Budgets that count ${quoted(e.source_id)} count ${quoted(e.target_id)} too from their current period.`
  }
  const kind = tags.byId.get(e.id)?.kind
  const children = kind ? `sub-${KIND_PLURALS[kind]}` : 'sub-tags'
  return `${quoted(e.id)} is archived instead of deleted, and its ${children} stay under it.`
})

const rows = computed(() =>
  props.impacts.flatMap((impact) => {
    const [newest, ...earlier] = impact.periods
    if (newest === undefined) return []
    return [
      {
        id: impact.budget_id,
        name: budgets.budgets.find((b) => b.id === impact.budget_id)?.name ?? '',
        change: newest,
        earlier: earlier.length,
      },
    ]
  }),
)

const confirmed = computed(() => typed.value === CONFIRM)

function keep() {
  visible.value = false
  emit('keep')
}

function rewrite() {
  if (!confirmed.value) return
  visible.value = false
  emit('rewrite')
}
</script>

<template>
  <Dialog
    v-model:visible="visible"
    modal
    header="This changes budgets' past"
    :draggable="false"
    class="w-[34rem] max-w-[calc(100vw-2rem)]"
  >
    <form class="flex flex-col gap-4" novalidate @submit.prevent="rewrite">
      <p>{{ what }} changes what these budgets counted in periods that have ended:</p>
      <ul class="flex flex-col gap-1 text-sm" aria-label="Budgets whose past changes">
        <li v-for="row in rows" :key="row.id" data-budget>
          <span class="font-medium">{{ row.name }}</span
          >: {{ periodLabel(row.change.period, today) }}:
          <TotalText :total="row.change.before" :currency="row.change.currency" />
          →
          <TotalText :total="row.change.after" :currency="row.change.currency" />
          <template v-if="row.earlier > 0"
            >, and {{ row.earlier }} earlier period{{ row.earlier === 1 ? '' : 's' }}</template
          >
        </li>
      </ul>
      <p class="text-sm"><span class="font-medium">Keep history:</span> {{ keepText }}</p>
      <div class="flex flex-col gap-1">
        <label for="tag-history-confirm" class="text-sm">
          <span class="font-medium">Rewrite history:</span> the edit as asked, and the periods above
          change. Type “{{ CONFIRM }}” to do it.
        </label>
        <InputText id="tag-history-confirm" v-model="typed" autocomplete="off" />
      </div>
      <div class="flex flex-wrap justify-end gap-2">
        <Button type="button" label="Cancel" severity="secondary" text @click="visible = false" />
        <Button
          type="submit"
          label="Rewrite history"
          severity="danger"
          outlined
          :disabled="!confirmed"
        />
        <Button type="button" label="Keep history" @click="keep" />
      </div>
    </form>
  </Dialog>
</template>
