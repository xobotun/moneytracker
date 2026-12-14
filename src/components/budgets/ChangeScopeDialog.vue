<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import Button from 'primevue/button'
import Dialog from 'primevue/dialog'
import Message from 'primevue/message'
import RadioButton from 'primevue/radiobutton'
import type { BudgetImpact } from '@/budgets/tagHistory'
import type { PeriodRange } from '@/budgets/types'
import type { ChangeScope } from '@/budgets/versions'
import { useToday } from '@/composables/useToday'
import { formatShortDate } from '@/format/date'
import { addDays } from '@/money/dates'
import NoteParts from './NoteParts.vue'
import PastChangesList from './PastChangesList.vue'
import RewriteHistoryField, { rewriteTyped } from './RewriteHistoryField.vue'
import type { NotePart } from './budgetForm'
import { periodLabel } from './periodLabel'

/**
 * Which periods a change applies to (design §7), counted from `period`, the
 * period on screen: from it on (preselected; from today in a period with no
 * end), from the next one on, it only, or all history. All history first asks for "rewrite history", typed
 * exactly, in a second dialog. `what` completes the header "Change …"
 * ("Food's settings", "the page order", "Calendar month"). `notes` gives the
 * notes shown under the choices for the scope chosen ("A change on 1 Dec
 * still sets 900.00 €.", data design §2), each as its parts: an amount in
 * one shows through MoneyText, so Hide amounts hides it. `scopes` limits the
 * choices offered (all four by default): a budget's start moved earlier asks
 * only "from this period on" or "all history" about its group.
 *
 * `changes` names what changed, each change as its parts (an amount shows
 * through MoneyText): they make the title, joined by "; " ("Limit 150.00 € →
 * 250.00 €"); without them the title is "Change `what`". One line after the
 * choices says what the one picked does, naming `subject`, what the periods
 * left out keep ("the old limit", "the old order"; "the old settings" by default).
 *
 * `impactOf` works out the closed periods of any budget a choice would change
 * (the store's `pastChangeOf`, BUDGET-05.9): a choice that changes some lists
 * them under the choices (PastChangesList) and, like all history, needs
 * "rewrite history" typed in the second dialog, which lists them too. One
 * whose save would be refused lists nothing (the save then says why).
 */
const props = defineProps<{
  period: PeriodRange
  what: string
  notes?: (scope: ChangeScope) => NotePart[][]
  scopes?: readonly ChangeScope[]
  changes?: NotePart[][]
  subject?: string
  impactOf?: (scope: ChangeScope) => BudgetImpact[]
}>()
const visible = defineModel<boolean>('visible', { required: true })
const emit = defineEmits<{ confirm: [scope: ChangeScope] }>()

const NO_NEXT = 'This period has no end, so there is no next period.'

const { today } = useToday()
const scope = ref<ChangeScope>('from_this')
/** The second dialog, asking for "rewrite history", is open. */
const rewriting = ref(false)
const typed = ref('')

watch(visible, (open) => {
  if (!open) return
  scope.value = 'from_this'
  rewriting.value = false
  typed.value = ''
})

const day = (d: string) => formatShortDate(d, today.value)
const nextStart = computed(() => (props.period.end === null ? null : addDays(props.period.end, 1)))

/**
 * A period with no end holding today is all a budget with no period has: a change counts
 * from today there (the store's `fromChangeDay`, final review L4).
 */
const fromToday = computed(() => props.period.end === null && props.period.start < today.value)

interface Choice {
  value: ChangeScope
  label: string
  disabled: string | null
}

const choices = computed(() => {
  const all: Choice[] = [
    {
      value: 'from_this',
      label: fromToday.value
        ? `From today on (from ${day(today.value)})`
        : `From this period on (from ${day(props.period.start)})`,
      disabled: null,
    },
    {
      value: 'from_next',
      label:
        nextStart.value === null
          ? 'From the next period on'
          : `From the next period on (from ${day(nextStart.value)})`,
      disabled: nextStart.value === null ? NO_NEXT : null,
    },
    {
      value: 'this_only',
      label: `This period only (${periodLabel(props.period, today.value)})`,
      disabled: nextStart.value === null ? NO_NEXT : null,
    },
    { value: 'all_history', label: 'All history', disabled: null },
  ]
  return all.filter((c) => props.scopes?.includes(c.value) ?? true)
})

const consequence = computed(() => {
  const subject = props.subject ?? 'the old settings'
  const said: Record<ChangeScope, string> = {
    from_this: fromToday.value
      ? `Days before today keep ${subject}.`
      : `Past periods keep ${subject}.`,
    from_next: `This period finishes under ${subject}.`,
    this_only: `The next period goes back to ${subject}.`,
    all_history: 'Every period, past ones included, takes the change.',
  }
  return said[scope.value]
})

const shownNotes = computed(() => props.notes?.(scope.value) ?? [])

/** The closed periods the choice picked would change; none where its save is refused. */
const impact = computed<BudgetImpact[]>(() => {
  if (!visible.value || props.impactOf === undefined) return []
  try {
    return props.impactOf(scope.value)
  } catch {
    return []
  }
})

function finish(chosen: ChangeScope) {
  emit('confirm', chosen)
  rewriting.value = false
  visible.value = false
}

function apply() {
  if (scope.value === 'all_history' || impact.value.length > 0) {
    typed.value = ''
    rewriting.value = true
  } else {
    finish(scope.value)
  }
}

function rewrite() {
  if (rewriteTyped(typed.value)) finish(scope.value)
}

// One dialog at a time: the choices hide while the second one asks. Closing
// the second (Escape, Back) goes back to the choices; closing the first
// closes it all.
const choosing = computed({
  get: () => visible.value && !rewriting.value,
  set: (open: boolean) => {
    if (!open) visible.value = false
  },
})
const asking = computed({
  get: () => visible.value && rewriting.value,
  set: (open: boolean) => {
    if (!open) rewriting.value = false
  },
})
</script>

<template>
  <Dialog
    v-model:visible="choosing"
    modal
    :header="`Change ${what}`"
    :draggable="false"
    :pt="changes?.length ? { root: { 'aria-labelledby': 'change-scope-title' } } : undefined"
    class="w-[30rem] max-w-[calc(100vw-2rem)]"
  >
    <template v-if="changes?.length" #header>
      <span id="change-scope-title" class="p-dialog-title">
        <template v-for="(change, c) in changes" :key="c">
          <template v-if="c > 0">; </template>
          <NoteParts :parts="change" />
        </template>
      </span>
    </template>
    <form class="flex flex-col gap-4" novalidate @submit.prevent="apply">
      <fieldset class="flex flex-col gap-3">
        <legend class="mb-2 text-sm">Apply the change to:</legend>
        <div v-for="c in choices" :key="c.value" class="flex items-start gap-2">
          <RadioButton
            v-model="scope"
            :input-id="`change-scope-${c.value}`"
            name="change-scope"
            :value="c.value"
            :disabled="c.disabled !== null"
            :aria-describedby="c.disabled ? `change-scope-${c.value}-why` : undefined"
          />
          <div class="flex flex-col">
            <label
              :for="`change-scope-${c.value}`"
              :class="c.disabled ? 'text-gray-400 dark:text-gray-500' : undefined"
            >
              {{ c.label }}
            </label>
            <small
              v-if="c.disabled"
              :id="`change-scope-${c.value}-why`"
              class="text-gray-500 dark:text-gray-400"
            >
              {{ c.disabled }}
            </small>
          </div>
        </div>
      </fieldset>
      <p class="text-sm text-gray-500 dark:text-gray-400" data-consequence>{{ consequence }}</p>
      <Message v-if="shownNotes.length > 0" severity="info" :closable="false" data-scope-notes>
        <p v-for="(note, n) in shownNotes" :key="n">
          <NoteParts :parts="note" />
        </p>
      </Message>
      <div v-if="impact.length > 0" class="flex flex-col gap-1" data-past-changes>
        <p class="text-sm">This changes what these budgets counted in periods that have ended:</p>
        <PastChangesList :impacts="impact" />
      </div>
      <div class="flex justify-end gap-2">
        <Button type="button" label="Cancel" severity="secondary" text @click="visible = false" />
        <Button type="submit" label="Apply" />
      </div>
    </form>
  </Dialog>

  <Dialog
    v-model:visible="asking"
    modal
    header="Rewrite history"
    :draggable="false"
    class="w-[30rem] max-w-[calc(100vw-2rem)]"
  >
    <form class="flex flex-col gap-4" novalidate @submit.prevent="rewrite">
      <p v-if="scope === 'all_history'">
        Every period, past ones included, will use the change, and their verdicts may change with
        it.
      </p>
      <p v-else>
        Periods that have ended change with it: what these budgets counted, and their verdicts.
      </p>
      <RewriteHistoryField
        v-model:typed="typed"
        input-id="rewrite-history"
        label="Type rewrite history to go on."
        why="Why you type it: this choice reaches back into periods that have already ended, including those of budgets below this one in its group, and recounts them. Their old results would change, so the app asks you to confirm instead of doing it quietly."
        :impacts="impact"
        :intro="null"
        autofocus
      />
      <div class="flex justify-end gap-2">
        <Button type="button" label="Back" severity="secondary" text @click="rewriting = false" />
        <Button
          type="submit"
          label="Rewrite history"
          severity="danger"
          :disabled="!rewriteTyped(typed)"
        />
      </div>
    </form>
  </Dialog>
</template>
