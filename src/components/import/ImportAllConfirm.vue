<script setup lang="ts">
import { computed } from 'vue'
import Button from 'primevue/button'
import Dialog from 'primevue/dialog'
import type { ReviewLine } from '@/import/types'
import type { AllAsIsCounts } from '@/stores/importReview'
import { confirmText } from './selection'

/**
 * "Import all as is" asks first (import design §9.5, board 3, STAGE-08.3): "Import <total> lines
 * as they are? <waitingLeft> lines that wait stay here unless ticked; <incompleteLeft> of them lack
 * <what they lack> and stay until it is given." `left`: the waiting lines it leaves, which say what
 * is missing. `confirm`: go.
 */
const props = defineProps<{ counts: AllAsIsCounts; left: readonly ReviewLine[]; busy?: boolean }>()
const visible = defineModel<boolean>('visible', { default: false })
const emit = defineEmits<{ confirm: [] }>()

const text = computed(() => confirmText(props.counts, props.left))
const go = computed(
  () => `Import ${props.counts.total} ${props.counts.total === 1 ? 'line' : 'lines'}`,
)
</script>

<template>
  <Dialog v-model:visible="visible" modal header="Import all as is" class="w-[30rem] max-w-[92vw]">
    <p data-import-all-question>{{ text }}</p>
    <template #footer>
      <Button label="Cancel" text severity="secondary" @click="visible = false" />
      <Button :label="go" icon="pi pi-check" :loading="busy" @click="emit('confirm')" />
    </template>
  </Dialog>
</template>
