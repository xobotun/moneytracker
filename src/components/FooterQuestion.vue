<script setup lang="ts">
import { onMounted, ref, useId } from 'vue'
import Button from 'primevue/button'

/**
 * A question that stands in for a dialog's footer, in place ("Discard your changes?", "Delete this
 * transaction?"; UX19). The keep Button takes the focus, so an Enter pressed out of habit keeps.
 */
defineProps<{
  question: string
  keepLabel: string
  confirmLabel: string
  confirmSeverity?: 'danger'
}>()
const emit = defineEmits<{ keep: []; confirm: [] }>()

const id = useId()
const keep = ref<{ $el: HTMLElement } | null>(null)
onMounted(() => keep.value?.$el.focus())
</script>

<template>
  <div role="group" :aria-labelledby="id" class="flex w-full flex-wrap items-center gap-2">
    <p :id="id" class="mr-auto font-medium">{{ question }}</p>
    <Button
      ref="keep"
      type="button"
      :label="keepLabel"
      severity="secondary"
      outlined
      @click="emit('keep')"
    />
    <Button
      type="button"
      :label="confirmLabel"
      :severity="confirmSeverity"
      @click="emit('confirm')"
    />
  </div>
</template>
