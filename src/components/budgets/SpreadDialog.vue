<script setup lang="ts">
import Dialog from 'primevue/dialog'
import type { ShortId } from '@/db/shortId'
import type { CountedRow } from '@/budgets/engine'

/**
 * "Spread over periods…" (design §9): spreads the purchase `row` counts in
 * budget `budgetId` over this period and later ones. A shell: the pages
 * plan's task P6 fills it.
 */
defineProps<{ budgetId: ShortId; row: CountedRow }>()
const visible = defineModel<boolean>('visible', { required: true })
defineEmits<{ saved: [] }>()
</script>

<template>
  <Dialog
    v-model:visible="visible"
    modal
    header="Spread over periods"
    :draggable="false"
    class="w-[32rem] max-w-[calc(100vw-2rem)]"
  />
</template>
