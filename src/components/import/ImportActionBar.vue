<script setup lang="ts">
import type { Review } from '@/import/types'

/**
 * The action bar (boards 3, 6): the selection, Import selected, Import all as is (its counts:
 * `allAsIsCounts`), Ignore selected, Combine into one and "Pick one of my rows…". Reads from the
 * store: `prompts` (Import waits for a needed question), `importSelected`, `importAllAsIs`,
 * `ignoreSelected`, `combine`, `decide`, and a refused action's words: `error`, `takenTwice`.
 *
 * A shell (page Task P1): its props and emits are final, its body is P4's to fill.
 */
defineProps<{ review: Review }>()
</script>

<template>
  <div />
</template>
