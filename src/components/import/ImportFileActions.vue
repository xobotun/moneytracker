<script setup lang="ts">
import { ref } from 'vue'
import Button from 'primevue/button'
import Dialog from 'primevue/dialog'
import type { UUID } from '@/db/uuid'
import { useImportStore } from '@/stores/importReview'

/**
 * Download and Remove of a file kept on this device (import design §12.1), shared by the file list
 * and "Files on this device": outlined secondary Buttons, their labels hidden on phones. Download
 * saves the kept bytes under the file's name; Remove asks first, since the kept copy may be the only
 * one, then takes the file (and its lines still in review) off the device. A failure shows beside
 * the buttons (it may quote nothing of the statement).
 */
const props = defineProps<{ id: UUID; name: string }>()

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
    failure.value = `Could not download ${props.name} (${messageOf(e)}).`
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
    failure.value = `Could not remove ${props.name} (${messageOf(e)}).`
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
      :aria-label="`Download ${name}`"
      size="small"
      outlined
      severity="secondary"
      :pt="{ label: { class: 'hidden md:inline' } }"
      @click="download"
    />
    <Button
      icon="pi pi-trash"
      label="Remove"
      :aria-label="`Remove ${name}`"
      size="small"
      outlined
      severity="secondary"
      :pt="{ label: { class: 'hidden md:inline' } }"
      @click="asking = true"
    />
    <p v-if="failure" role="alert" class="w-full text-sm text-red-600 dark:text-red-400">
      {{ failure }}
    </p>
    <Dialog v-model:visible="asking" modal header="Remove file?" class="w-[28rem] max-w-[92vw]">
      <p>
        Remove {{ name }} from this device? The transactions it imported stay. Download it first if
        you have no other copy.
      </p>
      <template #footer>
        <Button label="Cancel" text severity="secondary" @click="asking = false" />
        <Button label="Remove" icon="pi pi-trash" :loading="busy" @click="remove" />
      </template>
    </Dialog>
  </div>
</template>
