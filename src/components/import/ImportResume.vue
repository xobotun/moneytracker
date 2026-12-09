<script setup lang="ts">
import Button from 'primevue/button'
import Message from 'primevue/message'

/**
 * The unfinished import (board 1, phone): "An import is not finished" / "<waiting> lines from
 * <period> still wait for you." / "Continue the review". `waiting`: the statement lines still
 * staged; `period`: their first to their last day ("1 Nov – 11 Nov"), null when none has a day
 * (both worked out by the page, `resumeOf` in ./resume.ts).
 */
defineProps<{ waiting: number; period: string | null }>()
defineEmits<{ continue: [] }>()
</script>

<template>
  <Message severity="warn" :closable="false">
    <div class="flex flex-col items-start gap-2">
      <div class="font-semibold">An import is not finished</div>
      <div>
        {{ waiting === 1 ? '1 line' : `${waiting} lines`
        }}<template v-if="period"> from {{ period }}</template> still
        {{ waiting === 1 ? 'waits' : 'wait' }} for you.
      </div>
      <Button label="Continue the review" size="small" @click="$emit('continue')" />
    </div>
  </Message>
</template>
