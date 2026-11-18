<script setup lang="ts">
import Button from 'primevue/button'

/**
 * A switch between two named states, shown as the word of the state it is in ("when" / "not",
 * "any of" / "not any of"); a click flips it. One widget for every such switch.
 */
const model = defineModel<boolean>({ required: true })
defineProps<{ offLabel: string; onLabel: string; ariaLabel: string }>()
</script>

<template>
  <Button
    type="button"
    severity="secondary"
    text
    size="small"
    role="switch"
    :aria-checked="model"
    :aria-label="ariaLabel"
    :label="model ? onLabel : offLabel"
    @click="model = !model"
  />
</template>
