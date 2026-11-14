<script setup lang="ts">
import Dialog from 'primevue/dialog'
import type { ShortId } from '@/db/shortId'
import type { Budget } from '@/budgets/types'

/**
 * The budget form (design §10.3): edits `budget`, or makes a new one when it
 * is null. A shell: the pages plan's task P4 fills it.
 */
defineProps<{ budget: Budget | null }>()
const visible = defineModel<boolean>('visible', { required: true })
defineEmits<{ saved: [id: ShortId] }>()
</script>

<template>
  <Dialog
    v-model:visible="visible"
    modal
    :header="budget ? 'Edit budget' : 'New budget'"
    :draggable="false"
    class="w-[36rem] max-w-[calc(100vw-2rem)]"
  />
</template>
