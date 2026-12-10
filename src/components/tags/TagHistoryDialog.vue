<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import Dialog from 'primevue/dialog'
import InputText from 'primevue/inputtext'
import Button from 'primevue/button'
import TotalText from '@/components/budgets/TotalText.vue'
import { periodLabel } from '@/components/budgets/periodLabel'
import type { BudgetImpact, IncomeEdit, TagEdit } from '@/budgets/tagHistory'
import type { ShortId } from '@/db/shortId'
import { useToday } from '@/composables/useToday'
import { useBudgetsStore } from '@/stores/budgets'
import { useTagsStore } from '@/stores/tags'
import { inheritedIncome } from '@/tags/income'
import { KIND_PLURALS } from './tagForm'

/**
 * Asks before a Tags-page edit that changes budgets' past (design §7.2): it
 * lists, per budget, the newest closed period the edit changes, before → after,
 * and how many earlier ones change too. "Keep history" (`keep`) archives the
 * old tag instead; "Rewrite history" (`rewrite`) does the edit as asked, once
 * "rewrite history" is typed. Either closes the dialog; the caller does the work.
 *
 * `income` is an income-flag change saved together with a move (`edit`). An
 * income-flag change keeps no history (GAUGE-02.7), so for one alone, or with
 * `canKeep` off (a move saved with a flag change, where the move changes no
 * past or the flag changes some where the tag is), the dialog offers no
 * "Keep history": only "Rewrite history", typed as always, or Cancel. With
 * `twoSaves` it says how to keep the move's history: save the two apart.
 */
const props = withDefaults(
  defineProps<{
    edit: TagEdit
    impacts: BudgetImpact[]
    income?: IncomeEdit | null
    canKeep?: boolean
    twoSaves?: boolean
  }>(),
  { income: null, canKeep: true, twoSaves: false },
)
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

/**
 * An income-flag change in words, after "Marking" or "Letting": `who` is the
 * tag as named, `parentId` the parent it will have, whose flag a null inherits.
 */
function incomeWords(e: IncomeEdit, who: string, parentId: ShortId | null): string {
  if (e.is_income !== null) {
    return `marking ${who} as ${e.is_income ? 'an' : 'not an'} income category`
  }
  const from = inheritedIncome(parentId, tags.byId).from
  return from === null
    ? `letting ${who} inherit its income flag (not an income category)`
    : `letting ${who} inherit its income flag from ${quoted(from.id)}`
}

/** The edit as asked, as the opening sentence names it. */
const what = computed(() => {
  const e = props.edit
  if (e.kind === 'move') {
    const move =
      e.parent_id === null
        ? `Moving ${quoted(e.id)} to the top level`
        : `Moving ${quoted(e.id)} under ${quoted(e.parent_id)}`
    return props.income === null
      ? move
      : `${move} and ${incomeWords(props.income, 'it', e.parent_id)}`
  }
  if (e.kind === 'merge') return `Merging ${quoted(e.source_id)} into ${quoted(e.target_id)}`
  if (e.kind === 'income') {
    const words = incomeWords(e, quoted(e.id), tags.byId.get(e.id)?.parent_id ?? null)
    return words.charAt(0).toUpperCase() + words.slice(1)
  }
  return `Deleting ${quoted(e.id)}`
})

/** Whether "Keep history" is offered: never for an income-flag change alone. */
const keepable = computed(() => props.canKeep && props.edit.kind !== 'income')

/** What "Keep history" does instead. */
const keepText = computed(() => {
  const e = props.edit
  if (e.kind === 'move') {
    const where = e.parent_id === null ? 'at the top level' : `under ${quoted(e.parent_id)}`
    const text = `${quoted(e.id)} is archived where it is, with what it counted so far, and a copy of it ${where} takes what comes next. Budgets that count ${quoted(e.id)} count the copy too from their current period.`
    // The keep path saves the other changes on the tag where it is, and Keep
    // history is offered with a flag change only when that changes no closed
    // period there (TagEditDialog).
    return props.income === null
      ? text
      : `${text} The archived ${quoted(e.id)} takes the new income flag too, which changes no period that has ended.`
  }
  if (e.kind === 'merge') {
    return `${quoted(e.source_id)} is archived instead of merged, with what it counted so far; new transactions go to ${quoted(e.target_id)}. Budgets that count ${quoted(e.source_id)} count ${quoted(e.target_id)} too from their current period.`
  }
  if (e.kind === 'income') return ''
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
  if (!keepable.value) return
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
      <p v-if="keepable" class="text-sm">
        <span class="font-medium">Keep history:</span> {{ keepText }}
      </p>
      <p v-else-if="twoSaves" class="text-sm">
        The new income flag would change the past where the tag is now, so history cannot be kept.
        To keep the history of the move, change the parent and the income flag in two saves.
      </p>
      <p v-else class="text-sm">
        The old counts are not kept. To undo this, change the income flag back.
      </p>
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
        <Button v-if="keepable" type="button" label="Keep history" @click="keep" />
      </div>
    </form>
  </Dialog>
</template>
