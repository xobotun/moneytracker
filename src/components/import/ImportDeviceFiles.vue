<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import Button from 'primevue/button'
import { formatBytes } from '@/format/bytes'
import { formatDay } from '@/format/date'
import { todayLocal } from '@/money/dates'
import { useImportStore, type DeviceFileView } from '@/stores/importReview'
import { countOf, formatName, isUnreadable, periodText } from './fileLabels'
import ImportFileActions from './ImportFileActions.vue'
import { foldedRefsOf, ignoredRefsOf } from './resume'

/**
 * "Files on this device" (import design §12.1): every kept file with its format, period, size and
 * state, Download and Remove; folded with its count unless `open` (the page opens it on the start
 * screen). Reads from the store: `deviceFiles`; the actions are `ImportFileActions`.
 */
const props = defineProps<{ open: boolean }>()

const store = useImportStore()
const shown = ref(props.open)
watch(
  () => props.open,
  (open) => (shown.value = open),
)

/** The format as the file list says it, a file no reader could read by its lasting note. */
function kindOf(file: DeviceFileView): string {
  return isUnreadable(file) ? 'Not readable' : formatName(file.format)
}

/** The staged lines recorded as ignored: they wait for nothing. Worked out once per review. */
const ignored = computed(() => ignoredRefsOf(store.review?.lines ?? []))
/** A folded MoneyLover line waits quietly: it is no waiting line either (MLOVER-07.1). */
const folded = computed(() => foldedRefsOf(store.review?.lines ?? []))

/** The file's staged lines that wait: those recorded as ignored (Ignored earlier) wait for nothing. */
function waitingOf(file: DeviceFileView): number {
  const own = [...store.staged, ...store.moneyloverStaged].filter(
    (l) => l.file_id === file.id && (ignored.value.has(l.ref) || folded.value.has(l.ref)),
  ).length
  return Math.max(0, file.waiting - own)
}

function stateOf(file: DeviceFileView): string {
  const parts: string[] = []
  const waiting = waitingOf(file)
  // A file no reader read has no lines: its kind ("Not recognised", "Not readable") is all there is to say.
  if (file.format === 'unknown' && !file.imported_at) return ''
  if (file.imported_at) parts.push(`Imported ${formatDay(todayLocal(file.imported_at))}`)
  if (waiting > 0 && file.imported_at) parts.push(`${countOf(waiting, 'line')} still in review`)
  else if (!file.imported_at) {
    // Nothing waits and the file has lines (all ignored): there is no review left to come back to.
    const quiet = store.moneyloverStaged.filter(
      (l) => l.file_id === file.id && folded.value.has(l.ref),
    ).length
    parts.push(waiting === 0 && file.waiting > quiet ? 'Ignored' : 'In review')
  }
  return parts.join(' · ')
}
</script>

<template>
  <section aria-labelledby="device-files" class="flex flex-col gap-2">
    <h2 id="device-files" class="text-lg font-semibold">
      <Button
        :label="`Files on this device (${store.deviceFiles.length})`"
        :icon="shown ? 'pi pi-chevron-down' : 'pi pi-chevron-right'"
        text
        severity="secondary"
        :aria-expanded="shown"
        aria-controls="device-files-body"
        @click="shown = !shown"
      />
    </h2>
    <div v-show="shown" id="device-files-body" class="flex flex-col gap-2">
      <ul
        v-if="store.deviceFiles.length > 0"
        class="border-gray-200 dark:border-gray-700 divide-gray-200 dark:divide-gray-700 divide-y rounded-xl border px-4"
      >
        <li
          v-for="file in store.deviceFiles"
          :key="file.id"
          class="row-hover flex flex-wrap items-center gap-3 py-3"
          data-testid="device-file"
        >
          <div class="min-w-0 grow">
            <div class="font-semibold [overflow-wrap:anywhere]">{{ file.name }}</div>
            <div class="text-gray-500 dark:text-gray-400 flex flex-wrap gap-x-2 text-sm">
              <span>{{ kindOf(file) }}</span>
              <span v-if="file.period">· {{ periodText(file.period.from, file.period.to) }}</span>
              <span>· {{ formatBytes(file.size) }}</span>
              <span v-if="stateOf(file)">· {{ stateOf(file) }}</span>
            </div>
          </div>
          <ImportFileActions :id="file.id" :name="file.name" />
        </li>
      </ul>
      <p v-else class="text-gray-500 dark:text-gray-400 text-sm">No files on this device yet.</p>
      <p class="text-gray-500 dark:text-gray-400 text-sm">
        These files stay on this device only: they are never synced or uploaded.
      </p>
    </div>
  </section>
</template>
