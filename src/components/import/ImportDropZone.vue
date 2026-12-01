<script setup lang="ts">
/**
 * The drop zone (import design §12; board 1): takes one file or many by drag and drop, and on a
 * click opens the file dialog with several files selectable. `compact`: the one-line zone beside
 * the account question ("Drop more files here, or click to add"). `dropped` hands the files to the
 * page, which stages them (`addFiles`); `already`: the files of the last drop the page found
 * already in this review, which the zone names under itself ("<name> is already in this review").
 *
 * A shell (page Task P1): its props and emits are final, its body is P2's to fill.
 */
defineProps<{ compact?: boolean; already?: readonly string[] }>()
defineEmits<{ dropped: [files: File[]] }>()
</script>

<template>
  <div />
</template>
