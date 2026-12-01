<script setup lang="ts">
import type { CommitResult } from '@/import/types'

/**
 * After Import (board 7, import design §9.6, §11.2): what the import did, the balances against the
 * statement (`result.after`, with what did not match), "Review the <n> that wait" (`review`),
 * "Import more files" (`more`), and `open(ref)` for a line still waiting, which the page opens in
 * the transaction dialog. Reads from the store: the lines this Import left staged, `changedSince`
 * ("changed since you looked") and `refused`, both cleared with the result; and Undo (engine Task
 * 20, merged beside this shell): `undoLast(): Promise<void>`, `canUndo: boolean` and
 * `undoBlocked: string | null`, read from `useImportStore()` here, not passed in.
 *
 * A shell (page Task P1): its props and emits are final, its body is P7's to fill.
 */
defineProps<{ result: CommitResult }>()
defineEmits<{ review: []; more: []; open: [ref: string] }>()
</script>

<template>
  <div />
</template>
