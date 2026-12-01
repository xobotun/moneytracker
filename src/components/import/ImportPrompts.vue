<script setup lang="ts">
import type { PromptKey } from '@/import/types'

/**
 * The first-time questions above the review (import design §11.1): the cash account, the fee, tax
 * and own-moves categories, as `prompts` asks them. Reads from the store: `answers` (what is
 * answered), `answerPrompt`.
 *
 * A shell (page Task P1): its props and emits are final, its body is P3's to fill.
 */
defineProps<{ prompts: readonly PromptKey[] }>()
</script>

<template>
  <div />
</template>
