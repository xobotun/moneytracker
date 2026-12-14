<script setup lang="ts">
import { computed } from 'vue'
import { formatDay, formatTimeOfDay } from '@/format/date'

// Built on: MTKR-308. The defines are set in vite.config.ts at build time; no
// network call, so the line works offline.
const commit = __APP_COMMIT__
const known = commit !== 'unknown'
const short = known ? commit.slice(0, 7) : commit
const commitUrl = `https://github.com/xobotun/moneytracker/commit/${commit}`
const dev = import.meta.env.DEV
const dirty = __APP_COMMIT_DIRTY__
const builtAtUtc = __APP_BUILT_AT__

/** The build moment in the device's zone, by the date and time preferences. */
const builtText = computed(() => {
  const at = new Date(builtAtUtc)
  if (Number.isNaN(at.getTime())) return null
  const pad = (n: number) => String(n).padStart(2, '0')
  const day = `${at.getFullYear()}-${pad(at.getMonth() + 1)}-${pad(at.getDate())}`
  return `${formatDay(day)}, ${formatTimeOfDay(`${day}T${pad(at.getHours())}:${pad(at.getMinutes())}`)}`
})
</script>

<template>
  <p class="text-sm text-gray-500 dark:text-gray-400">
    Version
    <a
      v-if="known"
      :href="commitUrl"
      target="_blank"
      rel="noopener noreferrer"
      class="underline hover:text-gray-700 dark:hover:text-gray-200"
      >{{ short }}</a
    >
    <template v-else>{{ short }}</template>
    <span v-if="builtText" :title="`Built at ${builtAtUtc} (UTC)`"> · built {{ builtText }}</span>
    <template v-if="dev"> · dev</template>
    <template v-if="dirty"> · + changes</template>
  </p>
</template>
