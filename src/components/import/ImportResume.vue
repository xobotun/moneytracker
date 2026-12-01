<script setup lang="ts">
/**
 * The unfinished import (board 1, phone): "An import is not finished" / "<waiting> lines from
 * <period> still wait for you." / "Continue the review". `waiting`: the statement lines still
 * staged; `period`: their first to their last day ("1 Nov – 11 Nov"), null when none has a day
 * (both worked out by the page, `resumeOf` in ./resume.ts).
 *
 * A shell (page Task P1): its props and emits are final, its body is P2's to fill.
 */
defineProps<{ waiting: number; period: string | null }>()
defineEmits<{ continue: [] }>()
</script>

<template>
  <div />
</template>
