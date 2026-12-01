<script setup lang="ts">
import type { Review } from '@/import/types'

/**
 * The review's groups and rows (boards 3, 6, import design §9): every `review.lines` entry, its
 * reason (`pending_completed` among them), choices (`completed_by` with `ref` or `line_id`) and
 * proposal (`replace` under Seen before). `open(ref)`: a row clicked, which the page opens in the
 * transaction dialog. Reads from the store: `setTicked`, `decide`, `combine`, `uncombine`, and the
 * lines to mark: `changedSince` ("changed since you looked"), `refused` and `takenTwice` (after
 * Save now, Ignore selected or a refused Import).
 *
 * A shell (page Task P1): its props and emits are final, its body is P4's to fill.
 */
defineProps<{ review: Review }>()
defineEmits<{ open: [ref: string] }>()
</script>

<template>
  <div />
</template>
