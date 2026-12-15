<script setup lang="ts">
import { computed, ref } from 'vue'
import Button from 'primevue/button'
import ConfirmActionDialog from '@/components/ConfirmActionDialog.vue'
import type { UUID } from '@/db/uuid'
import { useImportStore } from '@/stores/importReview'

/**
 * Download and Remove of a file kept on this device (import design §12.1), shared by the file list
 * and "Files on this device": outlined secondary Buttons, their labels hidden on phones. Download
 * saves the kept bytes under the file's name; Remove asks first, since the kept copy may be the only
 * one, then takes the file (and its lines still in review) off the device. A failure shows beside
 * the buttons (it may quote nothing of the statement).
 */
const props = defineProps<{ id: UUID; name: string; label?: string }>()

/** What messages call the file: its short name when the list shows one, else its file name. */
const shown = computed(() => props.label ?? props.name)

const store = useImportStore()
const asking = ref(false)
const failure = ref<string | null>(null)
const busy = ref(false)

const messageOf = (e: unknown) => (e instanceof Error ? e.message : String(e))

async function download(): Promise<void> {
  failure.value = null
  try {
    await store.downloadFile(props.id)
  } catch (e) {
    failure.value = `Could not download ${shown.value} (${messageOf(e)}).`
  }
}

async function remove(): Promise<void> {
  busy.value = true
  failure.value = null
  try {
    await store.removeFile(props.id)
    asking.value = false
  } catch (e) {
    asking.value = false
    failure.value = `Could not remove ${shown.value} (${messageOf(e)}).`
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <div class="flex flex-wrap items-center gap-2">
    <Button
      icon="pi pi-download"
      label="Download"
      :aria-label="`Download ${shown}`"
      size="small"
      outlined
      severity="secondary"
      :pt="{ label: { class: 'hidden md:inline' } }"
      @click="download"
    />
    <Button
      icon="pi pi-trash"
      label="Remove"
      :aria-label="`Remove ${shown}`"
      size="small"
      outlined
      severity="secondary"
      :pt="{ label: { class: 'hidden md:inline' } }"
      @click="asking = true"
    />
    <p v-if="failure" role="alert" class="w-full text-sm text-red-600 dark:text-red-400">
      {{ failure }}
    </p>
    <ConfirmActionDialog
      v-model:visible="asking"
      header="Remove file?"
      confirm-label="Remove"
      :loading="busy"
      @confirm="remove"
    >
      <p>
        Remove {{ shown }} from this device? The transactions it imported stay. Download it first if
        you have no other copy.
      </p>
    </ConfirmActionDialog>
  </div>
</template>
