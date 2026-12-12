<script setup lang="ts">
import Checkbox from 'primevue/checkbox'
import { DERIVED_CLASS } from '@/components/derived'
import type { ResolvedDraft } from '@/transactions/draft'
import { INPUT_IDS } from './inputIds'

/**
 * An income's refund switch (budgets design §4.2): income in an income category is earnings,
 * elsewhere a refund; ticked or unticked here it marks this one income the other way, whatever
 * its category. Until it is typed it shows what the category says, in the fainter look of a
 * derived value, with the reason beside it (and on hover). One widget for both layouts; the dialog
 * shows it on incomes only.
 */
defineProps<{ refund: ResolvedDraft['refund'] }>()
const emit = defineEmits<{ toggle: [on: boolean] }>()
</script>

<template>
  <div class="mt-3 flex flex-col gap-0.5" data-refund-switch>
    <div class="flex items-center gap-2">
      <Checkbox
        :input-id="INPUT_IDS.refund"
        binary
        :model-value="refund.value"
        :title="refund.source ?? undefined"
        @update:model-value="(on: boolean) => emit('toggle', on)"
      />
      <label
        :for="INPUT_IDS.refund"
        :class="['text-sm', { [DERIVED_CLASS]: !refund.typed }]"
        :title="refund.source ?? undefined"
        >Refund</label
      >
    </div>
    <small class="text-sm text-gray-500 dark:text-gray-400" data-refund-note>{{
      refund.byCategory === null && !refund.typed
        ? 'Not picked: each part counts by its own category.'
        : refund.value
          ? 'Money back for a purchase: it takes from spending budgets, and is not income.'
          : 'Earnings: income budgets count it, spending budgets leave it out.'
    }}</small>
    <small v-if="refund.source" class="text-sm text-gray-500 dark:text-gray-400" data-refund-source
      >{{ refund.source[0]!.toUpperCase() }}{{ refund.source.slice(1) }}.</small
    >
  </div>
</template>
