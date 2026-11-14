<script setup lang="ts">
import Dialog from 'primevue/dialog'
import type { ShortId } from '@/db/shortId'
import type { UUID } from '@/db/uuid'
import type { BudgetMove } from '@/budgets/types'

/**
 * Moving money between budgets and periods (design §9): edits `move`, or
 * makes a new one starting from `budgetId`'s period holding `day` (Outside
 * when null). A side not chosen yet is `undefined` in BudgetSelect's model
 * (its placeholder, never Outside); a new move's To side starts so, and
 * saving needs both sides chosen. A shell: the pages plan's task P6 fills it.
 */
defineProps<{ move: BudgetMove | null; budgetId: ShortId | null; day: string }>()
const visible = defineModel<boolean>('visible', { required: true })
defineEmits<{ saved: []; removed: [id: UUID] }>()
</script>

<template>
  <Dialog
    v-model:visible="visible"
    modal
    :header="move ? 'Edit move' : 'Move money'"
    :draggable="false"
    class="w-[32rem] max-w-[calc(100vw-2rem)]"
  />
</template>
