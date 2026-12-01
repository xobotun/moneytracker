<script setup lang="ts">
import type { Review } from '@/import/types'
import type { StagedFileView } from '@/stores/importReview'

/**
 * The review's header (board 3): the files in one line and "Files", under which it renders
 * `ImportFileList` itself (open while the review has no line: "Nothing to review in these files"),
 * Add files (`addFiles`, also the list's own Add files passed on: the page opens its file picker),
 * Discard (`discard`, then `discarded`) and the balances before Import (`review.before`).
 *
 * A shell (page Task P1): its props and emits are final, its body is P4's to fill.
 */
defineProps<{ review: Review; files: readonly StagedFileView[] }>()
defineEmits<{ addFiles: []; discarded: [] }>()
</script>

<template>
  <div />
</template>
