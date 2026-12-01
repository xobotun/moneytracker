<script setup lang="ts">
import type { StagedFileView } from '@/stores/importReview'

/**
 * The files in review (board 2): each one's format, what it brought, its zone (`zone_note`), its
 * read error (`error`, on screen only), the pocket statements it lacks (`missing_pockets`, with Add
 * files: `addFiles`, on which the page opens its file picker and stages what is chosen), Download and
 * Remove. Reads from the store: `downloadFile`, `removeFile`, `setZone`.
 *
 * A shell (page Task P1): its props and emits are final, its body is P2's to fill.
 */
defineProps<{ files: readonly StagedFileView[] }>()
defineEmits<{ addFiles: [] }>()
</script>

<template>
  <div />
</template>
