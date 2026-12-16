<script setup lang="ts">
import { ref, useTemplateRef } from 'vue'
import Button from 'primevue/button'
import { alreadyNote, type SameAs } from '@/import/alreadyNote'

/**
 * The drop zone (import design §12; board 1): takes one file or many by drag and drop, and on a
 * click opens the file dialog with several files selectable. `compact`: the one-line zone beside
 * the account question ("Drop more files here, or click to add"). `dropped` hands the files to the
 * page, which stages them (`addFiles`); `already`: the files of the last drop the page found
 * already in this review, which the zone names under itself ("<name> is already in this review").
 * The border turns green with the pointer over the zone or a drag above it.
 */
defineProps<{
  compact?: boolean
  already?: readonly string[]
  /** The staged file each of `already` has the same bytes as (`useImportStore().sameAs`). */
  stagedAs?: Readonly<Record<string, SameAs>>
}>()
const emit = defineEmits<{ dropped: [files: File[]] }>()

const picker = useTemplateRef<HTMLInputElement>('picker')
const dragging = ref(false)
// dragenter and dragleave fire for every child the pointer crosses: count them.
let depth = 0

function open(): void {
  picker.value?.click()
}

function enter(): void {
  depth++
  dragging.value = true
}
function leave(): void {
  depth = Math.max(0, depth - 1)
  if (depth === 0) dragging.value = false
}
function drop(event: DragEvent): void {
  depth = 0
  dragging.value = false
  const files = Array.from(event.dataTransfer?.files ?? [])
  if (files.length > 0) emit('dropped', files)
}
function picked(): void {
  const input = picker.value
  if (!input) return
  const files = Array.from(input.files ?? [])
  input.value = ''
  if (files.length > 0) emit('dropped', files)
}
</script>

<template>
  <div class="flex flex-col gap-2">
    <input
      ref="picker"
      type="file"
      multiple
      accept=".csv,.pdf,text/csv,application/pdf"
      class="sr-only"
      tabindex="-1"
      aria-hidden="true"
      data-testid="import-picker"
      @click.stop
      @change="picked"
    />
    <div
      data-testid="drop-zone"
      class="flex cursor-pointer items-center justify-center rounded-xl border-2 border-dashed text-center transition-colors hover:border-emerald-500"
      :class="[
        dragging ? 'border-emerald-500 bg-emerald-500/10' : 'border-gray-300 dark:border-gray-600',
        compact ? 'flex-row gap-3 px-4 py-3' : 'min-h-52 flex-col gap-2 px-4 py-8',
      ]"
      :data-dragging="dragging ? 'true' : 'false'"
      @click="open"
      @dragenter.prevent="enter"
      @dragover.prevent
      @dragleave.prevent="leave"
      @drop.prevent="drop"
    >
      <template v-if="compact">
        <i class="pi pi-plus text-gray-500 dark:text-gray-400" aria-hidden="true" />
        <span class="text-sm">Drop more files here, or click to add</span>
        <Button
          label="Choose files"
          size="small"
          outlined
          severity="secondary"
          @click.stop="open"
        />
      </template>
      <template v-else>
        <i
          class="pi pi-cloud-upload text-emerald-500"
          style="font-size: 2.5rem"
          aria-hidden="true"
        />
        <span class="text-lg font-semibold">Drop statements here</span>
        <span class="text-gray-500 dark:text-gray-400 text-sm"
          >or click to choose files: one file or many at once</span
        >
        <span class="text-gray-500 dark:text-gray-400 text-xs"
          >Reads now: Revolut CSV, PDF and savings statements.</span
        >
        <Button label="Choose files" icon="pi pi-folder-open" class="mt-2" @click.stop="open" />
      </template>
    </div>
    <p
      v-for="name in already ?? []"
      :key="name"
      class="text-gray-500 dark:text-gray-400 text-sm"
      role="status"
    >
      {{ alreadyNote(name, stagedAs?.[name]) }}
    </p>
  </div>
</template>
