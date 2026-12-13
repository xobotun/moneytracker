<script setup lang="ts">
import { onMounted, ref, useId } from 'vue'
import Button from 'primevue/button'

/**
 * A question that stands in for a dialog's footer, in place ("Discard your changes?", "Delete this
 * transaction?"; UX19). The keep Button takes the focus, so an Enter pressed out of habit keeps.
 * The two buttons sit in one group that wraps as a unit: where the question and both buttons do
 * not fit one row (a phone), the group goes under the question (APP-08.8).
 */
withDefaults(
  defineProps<{
    question: string
    keepLabel: string
    confirmLabel: string
    confirmSeverity?: 'danger'
  }>(),
  // Both questions, discard and delete, throw something away: the confirming button is red.
  { confirmSeverity: 'danger' },
)
const emit = defineEmits<{ keep: []; confirm: [] }>()

const id = useId()
const keep = ref<{ $el: HTMLElement } | null>(null)
onMounted(() => keep.value?.$el.focus())
</script>

<template>
  <div role="group" :aria-labelledby="id" class="flex w-full flex-wrap items-center gap-2">
    <p :id="id" class="font-medium">{{ question }}</p>
    <div class="ml-auto flex items-center gap-2">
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
  </div>
</template>
