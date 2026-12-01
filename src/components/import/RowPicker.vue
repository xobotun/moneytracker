<script setup lang="ts">
import type { UUID } from '@/db/uuid'

/**
 * "Pick one of my rows…" (import design §9.3, §9.8) for one line or a selection of one account:
 * Pavel's rows of the account around the lines' days (`pickableFor(refs)`), what the bank's line
 * changes on the row chosen, and "Use this row" (`picked`).
 *
 * A shell (page Task P1): its props and emits are final, its body is P5's to fill.
 */
defineProps<{ refs: readonly string[] }>()
defineEmits<{ picked: [transactionId: UUID]; close: [] }>()
</script>

<template>
  <div />
</template>
