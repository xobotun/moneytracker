<script setup lang="ts">
/**
 * "Files on this device" (import design §12.1): every kept file with its format, period, size and
 * state, Download and Remove; folded with its count unless `open` (the page opens it on the start
 * screen). Reads from the store: `deviceFiles`, `downloadFile`, `removeFile`.
 *
 * A shell (page Task P1): its props and emits are final, its body is P2's to fill.
 */
defineProps<{ open: boolean }>()
</script>

<template>
  <div />
</template>
