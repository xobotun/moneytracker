<script lang="ts">
/** The words a change of budgets' past is confirmed with, typed exactly (BUDGET-05.9, TAGS-14.2). */
export const REWRITE_HISTORY = 'rewrite history'

/** Whether `typed` is exactly the words: no other case, no space before or after. */
export function rewriteTyped(typed: string): boolean {
  return typed === REWRITE_HISTORY
}
</script>

<script setup lang="ts">
import InputText from 'primevue/inputtext'
import type { BudgetImpact } from '@/budgets/tagHistory'
import PastChangesList from './PastChangesList.vue'

/**
 * The typed confirmation of a change that rewrites budgets' past, one widget
 * wherever it is asked (CLAUDE.md, "Same widgets across the app"): the
 * scope pop-up's second step, the budget form's confirmation, the archive
 * dialog, "Start a new period" and the Tags page's history question. It
 * shows the closed periods the change alters (`impacts`, after `intro`; none
 * listed when empty or when the caller lists them itself), and a field for
 * "rewrite history", labelled by `label` or the default slot. `typed` is
 * the field's text. The confirming button stays the caller's: the danger
 * one, enabled once `rewriteTyped(typed)`.
 */
withDefaults(
  defineProps<{
    inputId: string
    /** Plain words: why this change must be confirmed by typing (BUDGET-05.12). */
    why: string
    label?: string
    impacts?: readonly BudgetImpact[]
    intro?: string | null
    autofocus?: boolean
  }>(),
  {
    label: 'Type rewrite history to save it anyway.',
    impacts: () => [],
    intro: 'This changes what these budgets counted in periods that have ended:',
    autofocus: false,
  },
)
const typed = defineModel<string>('typed', { required: true })
</script>

<template>
  <div class="flex flex-col gap-2" data-rewrite-history>
    <template v-if="impacts.length > 0">
      <p v-if="intro" class="text-sm">{{ intro }}</p>
      <PastChangesList :impacts="impacts" />
    </template>
    <div class="flex flex-col gap-1">
      <label :for="inputId" class="text-sm"
        ><slot>{{ label }}</slot></label
      >
      <InputText
        :id="inputId"
        v-model="typed"
        autocomplete="off"
        :autofocus="autofocus"
        :aria-describedby="`${inputId}-why`"
      />
      <small :id="`${inputId}-why`" data-rewrite-why class="text-gray-500 dark:text-gray-400">{{
        why
      }}</small>
    </div>
  </div>
</template>
