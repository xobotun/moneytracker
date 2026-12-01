<script setup lang="ts">
import type { ReviewLine } from '@/import/types'

/**
 * A waiting line decided in place (board 4, import design §9.2): why it waits, the statement's line,
 * the candidates and one Button per choice in `line.choices` (`completed_by` and Ignore for a
 * `pending_completed` line). Reads from the store: `staged`, `decide`, `setLineAccount`,
 * `pickableFor`. `close`: Escape or Close.
 *
 * A shell (page Task P1): its props and emits are final, its body is P5's to fill.
 */
defineProps<{ line: ReviewLine }>()
defineEmits<{ close: [] }>()
</script>

<template>
  <div />
</template>
