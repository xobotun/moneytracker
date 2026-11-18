<script setup lang="ts">
/**
 * The first reason a Save was refused, said once more at the start of the dialog's footer row,
 * beside its buttons: the field with the reason may be scrolled out of view (a phone).
 */
defineProps<{ text: string | null }>()
</script>

<template>
  <p
    v-if="text"
    data-refusal
    role="alert"
    class="min-w-0 flex-1 basis-40 text-sm text-red-600 dark:text-red-400"
  >
    {{ text }}
  </p>
</template>
