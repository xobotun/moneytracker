<script setup lang="ts">
import Button from 'primevue/button'
import Dialog from 'primevue/dialog'

/**
 * A modal that asks before something is taken away ("Remove file?"): the words in the default
 * slot, a text Cancel Button (`cancelLabel`) and the confirming Button with its icon. The caller
 * closes it when the work is done (`loading` shows meanwhile).
 */
const visible = defineModel<boolean>('visible', { required: true })
withDefaults(
  defineProps<{
    header: string
    confirmLabel: string
    cancelLabel?: string
    confirmIcon?: string
    loading?: boolean
  }>(),
  { cancelLabel: 'Cancel', confirmIcon: 'pi pi-trash', loading: false },
)
const emit = defineEmits<{ confirm: [] }>()
</script>

<template>
  <Dialog v-model:visible="visible" modal :header="header" class="w-[28rem] max-w-[92vw]">
    <slot />
    <template #footer>
      <Button :label="cancelLabel" text severity="secondary" @click="visible = false" />
      <Button
        :label="confirmLabel"
        :icon="confirmIcon"
        :loading="loading"
        @click="emit('confirm')"
      />
    </template>
  </Dialog>
</template>
