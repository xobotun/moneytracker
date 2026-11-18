<script setup lang="ts">
import Button from 'primevue/button'

/**
 * A switch between two named states, shown as the word of the state it is in ("when" / "not",
 * "any of" / "not any of"); a click flips it. One widget for every such switch. An outline and a
 * small up-down icon mark it as something to press, not a label; PrimeVue's outlined Button brings
 * the hover tint and focus ring.
 */
const model = defineModel<boolean>({ required: true })
defineProps<{ offLabel: string; onLabel: string; ariaLabel: string }>()
</script>

<template>
  <Button
    type="button"
    severity="secondary"
    outlined
    size="small"
    icon="pi pi-sort-alt"
    icon-pos="right"
    :pt="{ icon: { 'aria-hidden': 'true', class: 'text-xs' } }"
    role="switch"
    :aria-checked="model"
    :aria-label="ariaLabel"
    :label="model ? onLabel : offLabel"
    @click="model = !model"
  />
</template>
