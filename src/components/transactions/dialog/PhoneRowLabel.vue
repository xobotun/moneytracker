<script setup lang="ts">
/**
 * A phone row's label (DialogFieldsPhone.vue): the field's icon, with the name for screen readers.
 */
defineProps<{
  /** The id of the input the label belongs to. */
  for: string
  /** The icon's classes (`pi pi-clock`, or a tag kind's `kindIcon`). */
  icon: string | null
  /** The name, read out. */
  name: string
}>()
</script>

<template>
  <label :for="$props.for" class="flex justify-center pt-2.5 text-gray-500 dark:text-gray-400"
    ><span :class="icon" aria-hidden="true" /><span class="sr-only">{{ name }}</span></label
  >
</template>
