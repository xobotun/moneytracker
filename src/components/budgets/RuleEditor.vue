<script setup lang="ts">
import type { ShortId } from '@/db/shortId'
import type { RuleNode } from '@/aggregation/types'

/**
 * The rule editor (design §10.4): a budget's rule, or a salary search's
 * (`owner` null), as a tree of conditions; labelled by the element whose id
 * is `labelledby`. A shell: the pages plan's task P4 fills it.
 */
const rule = defineModel<RuleNode>({ required: true })
defineProps<{ owner: ShortId | null; labelledby: string }>()
</script>

<template>
  <div role="group" :aria-labelledby="labelledby" :data-rule="rule.type" />
</template>
