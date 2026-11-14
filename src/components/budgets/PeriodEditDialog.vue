<script setup lang="ts">
import Dialog from 'primevue/dialog'
import type { BudgetPeriod } from '@/budgets/types'

/**
 * The named period dialog (design §6, §10.3): edits `period`, or makes a new
 * one when it is null. A shell: the pages plan's task P5 fills it.
 */
defineProps<{ period: BudgetPeriod | null }>()
const visible = defineModel<boolean>('visible', { required: true })
defineEmits<{ saved: [period: BudgetPeriod] }>()
</script>

<template>
  <Dialog
    v-model:visible="visible"
    modal
    :header="period ? 'Edit period' : 'New period'"
    :draggable="false"
    class="w-[32rem] max-w-[calc(100vw-2rem)]"
  />
</template>
