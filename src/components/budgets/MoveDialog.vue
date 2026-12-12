<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import Button from 'primevue/button'
import Dialog from 'primevue/dialog'
import InputText from 'primevue/inputtext'
import Message from 'primevue/message'
import Select from 'primevue/select'
import FooterQuestion from '@/components/FooterQuestion.vue'
import FormRefusal from '@/components/FormRefusal.vue'
import { useDiscardGuard } from '@/components/useDiscardGuard'
import { STICKY_FOOTER, firstRefused, revealRefusal } from '@/components/refusedSave'
import type { ShortId } from '@/db/shortId'
import type { UUID } from '@/db/uuid'
import MoneyText from '@/components/MoneyText.vue'
import { periodVerdict, wordsReading } from '@/budgets/gauge'
import { moveDayIn } from '@/budgets/piles'
import type { BudgetMove } from '@/budgets/types'
import { useBudgetsStore } from '@/stores/budgets'
import { useLayoutStore } from '@/stores/layout'
import { useToday } from '@/composables/useToday'
import BudgetSelect from './BudgetSelect.vue'
import type { NotePart } from './budgetForm'
import { gaugeInputOf } from './gaugeModel'
import NoteParts from './NoteParts.vue'
import { verdictParts } from './verdictText'
import {
  draftFromMove,
  givingHolds,
  moveCurrency,
  moveInput,
  moveWarning,
  newMoveDraft,
  periodHolding,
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
const layout = useLayoutStore()
const { today } = useToday()

const draft = ref<MoveDraft>(newMoveDraft(null, props.day))
const attempted = ref(false)
const failure = ref('')
const busy = ref(false)
/** The draft the form opened with (JSON): the form has changes when it differs. */
let opened = ''

const discardGuard = useDiscardGuard({
  hasChanges: () => JSON.stringify(draft.value) !== opened,
  close: () => (visible.value = false),
})
const { asking: askingDiscard } = discardGuard

watch(
  visible,
  (open) => {
    if (!open) return
    draft.value =
      props.move === null
        ? newMoveDraft(props.budgetId, props.day, isOverspent(props.budgetId))
        : draftFromMove(props.move)
    attempted.value = false
    failure.value = ''
    opened = JSON.stringify(draft.value)
    discardGuard.keepEditing()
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

/** Whether the budget's shown period is over its limit (the verdict "overspent"). */
function isOverspent(id: ShortId | null): boolean {
  const shown = id === null ? null : (store.view(id)?.shown ?? null)
  if (shown === null) return false
  const { kind } = periodVerdict(gaugeInputOf(shown), shown.spent.value, wordsReading(shown.settings))
  return kind === 'overspent'
}

/** How a budget stands in its shown period, in the lists' words; null when it does not count then. */
function describe(id: ShortId): NotePart[] | null {
  const shown = store.view(id)?.shown
  return shown ? verdictParts(shown, today.value, layout.budgetThresholds, 'side').parts : null
}

/**
 * How a side's budget stands in its period, when that period is the budget's shown one or one
 * of its history (the periods the store worked out); null for any other, and for Outside.
 */
function stateOf(side: MoveSide): { name: string; parts: NotePart[]; toneClass: string } | null {
  const id = side.budget_id
  const day = side.day
  if (typeof id !== 'string' || day === null) return null
  const view = store.view(id)
  if (view === undefined) return null
  const period = periodHolding(view, day)
  if (period === undefined) return null
  const { parts, toneClass } = verdictParts(period, today.value, layout.budgetThresholds, 'side')
  return { name: view.budget.name, parts, toneClass }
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

/** The day the move is made: today for a new one, its own day for one being edited. */
const madeOn = computed(() => props.move?.made_on ?? today.value)

/** Each period as an option, named by the day the move names it by (`moveDayIn`). */
const optionsOf = (ranges: ReturnType<typeof rangesOf>) =>
  ranges.map((p) => ({ label: periodLabel(p, today.value), day: moveDayIn(p, madeOn.value) }))

/** The range a side's day lies in, if any. */
function holdingOf(side: MoveSide, ranges: ReturnType<typeof rangesOf>) {
  const day = side.day
  if (day === null) return undefined
  return ranges.find((p) => p.start <= day && (p.end === null || day <= p.end))
}

/** The period a side's day lies in, as the day its option carries: for the picker and the comparison. */
function startOf(side: MoveSide, ranges: ReturnType<typeof rangesOf>): string | null {
  const holding = holdingOf(side, ranges)
  return holding === undefined ? null : moveDayIn(holding, madeOn.value)
}

/** Each side's day moved to its period's option day, so the same period reads as the same day (for validating only). */
const normalised = computed<MoveDraft>(() => {
  const d = draft.value
  const snap = (side: MoveSide, ranges: ReturnType<typeof rangesOf>): MoveSide => ({
    ...side,
    day: startOf(side, ranges) ?? side.day,
  })
  return { ...d, from: snap(d.from, fromRanges.value), to: snap(d.to, toRanges.value) }
})

/**
 * The draft as saved: each side's period named by the day `moveDayIn` gives, whatever day
 * the dialog opened on: a period with an end by its middle day, which stays in it when a
 * payday month's estimated start moves; an open-ended one by the day the move is made,
 * since such a period holds money from the day it lands. An edited move's side in a period
 * with an end keeps the day it was saved with until another period is picked for it.
 */
const saved = computed<MoveDraft>(() => {
  const d = draft.value
  const fix = (
    side: MoveSide,
    ranges: ReturnType<typeof rangesOf>,
    stored: string | null | undefined,
  ): MoveSide => {
    const holding = holdingOf(side, ranges)
    if (holding === undefined) return side
    if (holding.end !== null && side.day !== null && side.day === stored) return side
    return { ...side, day: moveDayIn(holding, madeOn.value) }
  }
  return {
    ...d,
    from: fix(d.from, fromRanges.value, props.move?.from_date),
    to: fix(d.to, toRanges.value, props.move?.to_date),
  }
})

/** What the giving period has available, when the typed amount is above it; only a note. */
const warning = computed(() =>
  moveWarning(
    normalised.value,
    givingHolds(
      normalised.value.from,
      typeof draft.value.from.budget_id === 'string'
        ? store.view(draft.value.from.budget_id)
        : undefined,
      props.move,
    ),
  ),
)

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

/** The refused fields as the form reads, top to bottom. */
const refusal = computed(() =>
  attempted.value
    ? firstRefused(errors.value, [
        ['amount', 'move-amount'],
        ['from', 'move-from'],
        ['to', 'move-to'],
      ])
    : null,
)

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
  if (Object.keys(errors.value).length > 0 || cur === null) {
    if (refusal.value) await revealRefusal(refusal.value.inputId)
    return
  }
  busy.value = true
  try {
    const m = props.move
    if (m === null) {
      await store.createMoves([moveInput(saved.value, cur, madeOn.value, null)])
    } else {
      await store.updateMove(m.id, moveInput(saved.value, cur, madeOn.value, m.spread_of))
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
    :visible="visible"
    modal
    :header="move ? 'Edit move' : 'Move money'"
    :draggable="false"
    class="w-[32rem] max-w-[calc(100vw-2rem)]"
    @update:visible="(open: boolean) => (open ? (visible = true) : discardGuard.requestClose())"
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
            :aria-invalid="attempted && errors.amount !== undefined ? 'true' : undefined"
            :aria-describedby="
              [attempted && errors.amount ? 'move-amount-error' : null, warning ? 'move-amount-warning' : null]
                .filter((v) => v !== null)
                .join(' ') || undefined
            "
          />
          <span class="text-gray-500 dark:text-gray-400">{{ currency ?? '' }}</span>
        </div>
        <small
          v-if="attempted && errors.amount"
          id="move-amount-error"
          class="text-red-600 dark:text-red-400"
        >
          {{ errors.amount }}
        </small>
        <small v-if="warning" id="move-amount-warning" data-move-warning class="text-amber-700 dark:text-amber-400">
          More than this period has available:
          <MoneyText :amount="{ value: warning.amount, currency: warning.currency }" />. You can
          still save.
        </small>
      </div>

      <template v-for="(s, i) in sides" :key="s.which">
        <div class="flex flex-col gap-1" :data-side="s.which">
          <label :id="`move-${s.which}-label`" :for="`move-${s.which}`">{{ s.title }}</label>
          <div class="flex flex-col gap-2 md:flex-row">
            <div class="min-w-0 md:flex-3">
              <BudgetSelect
                :model-value="draft[s.which].budget_id"
                :input-id="`move-${s.which}`"
                :labelledby="`move-${s.which}-label`"
                :invalid="attempted && errors[s.which] !== undefined"
                outside
                :describe="describe"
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
          <small
            v-if="stateOf(draft[s.which])"
            data-side-state
            :class="stateOf(draft[s.which])!.toneClass"
          >
            {{ stateOf(draft[s.which])!.name }}:
            <NoteParts :parts="stateOf(draft[s.which])!.parts" />
          </small>
          <small v-if="attempted && errors[s.which]" class="text-red-600 dark:text-red-400">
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
        <div v-else class="flex flex-wrap items-center justify-between gap-2">
          <FormRefusal :text="refusal?.reason ?? null" />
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
          <span v-else-if="!refusal" />
          <div class="ml-auto flex gap-2">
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
      </div>
    </form>
  </Dialog>
</template>
