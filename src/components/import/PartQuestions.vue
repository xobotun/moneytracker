<script setup lang="ts">
import type { StagedFileView } from '@/stores/importReview'

/**
 * The account question (board 2, import design §11.2): each file's parts (`files[].parts`, with
 * `ranked` and `answer_source`) and the account in the app for each. Reads from the store:
 * `answerPart`, `removeFile` (Cancel). `done` after "Review <n> lines", `cancel` after Cancel: the
 * page follows the store's phase, which the answers or the removals move on.
 *
 * A shell (page Task P1): its props and emits are final, its body is P3's to fill.
 */
defineProps<{ files: readonly StagedFileView[] }>()
defineEmits<{ done: []; cancel: [] }>()
</script>

<template>
  <div />
</template>
