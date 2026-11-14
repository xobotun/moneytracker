<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import Button from 'primevue/button'
import Dialog from 'primevue/dialog'
import InputText from 'primevue/inputtext'
import Select from 'primevue/select'
import type { ShortId } from '@/db/shortId'
import type { UUID } from '@/db/uuid'
import type { BudgetMove } from '@/budgets/types'
import { useBudgetsStore } from '@/stores/budgets'
import { useToday } from '@/composables/useToday'
import BudgetSelect from './BudgetSelect.vue'
import {
  draftFromMove,
  moveCurrency,
  moveInput,
  newMoveDraft,
  periodsAround,
  validateMove,
  type MoveDraft,
  type MoveSide,
} from './moveForm'
import { periodLabel } from './periodLabel'

/**
 * Moving money between budgets and periods (design §9): edits `move`, or
 * makes a new one starting from `budgetId`'s period holding `day` (Outside
 * when null). A side not chosen yet is `undefined` in BudgetSelect's model
 * (its placeholder, never Outside); a new move's To side starts so, and
 * saving needs both sides chosen. Removing an existing move emits `removed`
 * (the page offers Undo).
 */
const props = defineProps<{ move: BudgetMove | null; budgetId: ShortId | null; day: string }>()
const visible = defineModel<boolean>('visible', { required: true })
const emit = defineEmits<{ saved: []; removed: [id: UUID] }>()

const store = useBudgetsStore()
const { today } = useToday()

const draft = ref<MoveDraft>(newMoveDraft(null, props.day))
const attempted = ref(false)
const failure = ref('')
const busy = ref(false)

watch(
  visible,
  (open) => {
    if (!open) return
    draft.value =
      props.move === null ? newMoveDraft(props.budgetId, props.day) : draftFromMove(props.move)
    attempted.value = false
    failure.value = ''
  },
  { immediate: true },
)

/** A budget's currency: its latest settings that count (an archived one keeps the version before). */
function currencyOf(id: ShortId): string | null {
  const versions = store.versionsOf(id)
  for (let i = versions.length - 1; i >= 0; i--) {
    const settings = versions[i]!.settings
    if (settings !== null) return settings.currency
  }
  return null
}

const currency = computed(() => moveCurrency(draft.value, currencyOf))

/** The periods each side offers (none for Outside or a side not chosen). */
function rangesOf(side: MoveSide) {
  const id = side.budget_id
  if (typeof id !== 'string') return []
  return periodsAround((from, to) => store.periodsOf(id, from, to), side.day ?? props.day)
}
const fromRanges = computed(() => rangesOf(draft.value.from))
const toRanges = computed(() => rangesOf(draft.value.to))

const optionsOf = (ranges: ReturnType<typeof rangesOf>) =>
  ranges.map((p) => ({ label: periodLabel(p, today.value), day: p.start }))

/** The period a side's day lies in: the day of a range's start, for the picker and the comparison. */
function startOf(side: MoveSide, ranges: ReturnType<typeof rangesOf>): string | null {
  const day = side.day
  if (day === null) return null
  const holding = ranges.find((p) => p.start <= day && (p.end === null || day <= p.end))
  return holding?.start ?? null
}

/** Each side's day moved to the start of its period, so the same period reads as the same day (for validating only: what is saved keeps the day as it was). */
const normalised = computed<MoveDraft>(() => {
  const d = draft.value
  const snap = (side: MoveSide, ranges: ReturnType<typeof rangesOf>): MoveSide => ({
    ...side,
    day: startOf(side, ranges) ?? side.day,
  })
  return { ...d, from: snap(d.from, fromRanges.value), to: snap(d.to, toRanges.value) }
})

const errors = computed(() => {
  const found = validateMove(normalised.value, currencyOf)
  for (const [key, side, ranges] of [
    ['from', draft.value.from, fromRanges.value],
    ['to', draft.value.to, toRanges.value],
  ] as const) {
    if (
      found[key] === undefined &&
      typeof side.budget_id === 'string' &&
      startOf(side, ranges) === null
    ) {
      found[key] = 'This budget has no period on that day.'
    }
  }
  return found
})

function pick(which: 'from' | 'to', id: ShortId | null | undefined) {
  const side = draft.value[which]
  side.budget_id = id
  // The new budget's period holding the same day as before, or the shown day.
  side.day = typeof id === 'string' ? (side.day ?? draft.value.from.day ?? props.day) : null
}

function pickPeriod(which: 'from' | 'to', day: string) {
  draft.value[which].day = day
}

function swap() {
  const { from, to } = draft.value
  draft.value.from = to
  draft.value.to = from
}

async function save() {
  attempted.value = true
  failure.value = ''
  const cur = currency.value
  if (Object.keys(errors.value).length > 0 || cur === null) return
  busy.value = true
  try {
    const m = props.move
    if (m === null) {
      await store.createMoves([moveInput(draft.value, cur, today.value, null)])
    } else {
      await store.updateMove(m.id, moveInput(draft.value, cur, m.made_on, m.spread_of))
    }
    emit('saved')
    visible.value = false
  } catch (e) {
    failure.value = e instanceof Error ? e.message : String(e)
  } finally {
    busy.value = false
  }
}

async function remove() {
  const m = props.move
  if (m === null) return
  busy.value = true
  failure.value = ''
  try {
    await store.removeMoves([m.id])
    emit('removed', m.id)
    visible.value = false
  } catch (e) {
    failure.value = e instanceof Error ? e.message : String(e)
  } finally {
    busy.value = false
  }
}

const sides = [
  { which: 'from', title: 'From' },
  { which: 'to', title: 'To' },
] as const
</script>

<template>
  <Dialog
    v-model:visible="visible"
    modal
    :header="move ? 'Edit move' : 'Move money'"
    :draggable="false"
    class="w-[32rem] max-w-[calc(100vw-2rem)]"
  >
    <form class="flex flex-col gap-4" novalidate @submit.prevent="save">
      <div class="flex flex-col gap-1">
        <label for="move-amount">Amount</label>
        <div class="flex items-center gap-2">
          <InputText
            id="move-amount"
            v-model="draft.amount"
            inputmode="decimal"
            autocomplete="off"
            autofocus
            class="w-40"
            :invalid="attempted && errors.amount !== undefined"
            :aria-describedby="attempted && errors.amount ? 'move-amount-error' : undefined"
          />
          <span class="text-gray-500 dark:text-gray-400">{{ currency ?? '' }}</span>
        </div>
        <small v-if="attempted && errors.amount" id="move-amount-error" class="text-red-600">
          {{ errors.amount }}
        </small>
      </div>

      <template v-for="(s, i) in sides" :key="s.which">
        <div class="flex flex-col gap-1">
          <label :for="`move-${s.which}`">{{ s.title }}</label>
          <div class="flex flex-col gap-2 md:flex-row">
            <div class="min-w-0 md:flex-3">
              <BudgetSelect
                :model-value="draft[s.which].budget_id"
                :input-id="`move-${s.which}`"
                outside
                @update:model-value="pick(s.which, $event)"
              />
            </div>
            <div v-if="typeof draft[s.which].budget_id === 'string'" class="min-w-0 md:flex-2">
              <Select
                :model-value="startOf(draft[s.which], s.which === 'from' ? fromRanges : toRanges)"
                :input-id="`move-${s.which}-period`"
                :aria-label="`${s.title} period`"
                :options="optionsOf(s.which === 'from' ? fromRanges : toRanges)"
                option-label="label"
                option-value="day"
                placeholder="Choose a period"
                fluid
                @update:model-value="pickPeriod(s.which, $event)"
              />
            </div>
          </div>
          <small v-if="attempted && errors[s.which]" class="text-red-600">
            {{ errors[s.which] }}
          </small>
        </div>
        <div v-if="i === 0" class="flex justify-center">
          <Button
            type="button"
            label="Swap"
            icon="pi pi-arrow-right-arrow-left"
            severity="secondary"
            text
            size="small"
            aria-label="Swap From and To"
            @click="swap"
          />
        </div>
      </template>

      <div class="flex flex-col gap-1">
        <label for="move-note">Note</label>
        <InputText id="move-note" v-model="draft.note" autocomplete="off" fluid />
      </div>

      <p v-if="failure" role="alert" class="text-sm text-red-600">{{ failure }}</p>

      <div class="flex items-center justify-between gap-2">
        <Button
          v-if="move"
          type="button"
          label="Remove"
          icon="pi pi-trash"
          severity="danger"
          text
          :disabled="busy"
          @click="remove"
        />
        <span v-else />
        <div class="flex gap-2">
          <Button type="button" label="Cancel" severity="secondary" text @click="visible = false" />
          <Button type="submit" label="Save" :disabled="busy" />
        </div>
      </div>
    </form>
  </Dialog>
</template>
