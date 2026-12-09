<script setup lang="ts">
import { computed, ref } from 'vue'
import Button from 'primevue/button'
import Dialog from 'primevue/dialog'
import Message from 'primevue/message'
import { ignoredRefsOf } from './resume'
import { useImportStore, type StagedFileView } from '@/stores/importReview'

/**
 * Discard's question (import design §9.5, §12.1), shared by the review's header and the phone's
 * ⋯ menu: nothing is recorded, a later import offers the lines again, and the files no Import has
 * read leave this device too (said only while such a file is in the review; imported files stay).
 * Discard empties the review (`discard`), then emits `discarded`.
 */
const props = defineProps<{ files: readonly StagedFileView[] }>()
const visible = defineModel<boolean>('visible', { default: false })
const emit = defineEmits<{ discarded: [] }>()

const store = useImportStore()
const busy = ref(false)
const failure = ref<string | null>(null)

/** A file in the review that no Import has read: Discard takes it off the device. */
const leaving = computed(() =>
  props.files.some(
    (f) => (store.deviceFiles.find((d) => d.id === f.id)?.imported_at ?? null) === null,
  ),
)

/** Some staged line is already recorded as ignored: Discard keeps that record. */
const hasIgnored = computed(() => ignoredRefsOf(store.review?.lines ?? []).size > 0)

async function discard(): Promise<void> {
  busy.value = true
  failure.value = null
  try {
    await store.discard()
    visible.value = false
    emit('discarded')
  } catch (e) {
    failure.value = `Could not discard the review (${e instanceof Error ? e.message : String(e)}).`
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <Dialog
    v-model:visible="visible"
    modal
    header="Discard the review"
    class="w-[30rem] max-w-[92vw]"
  >
    <p v-if="hasIgnored">
      Discard this review? Your ignores stay recorded; a later import offers the other lines
      again.<template v-if="leaving">
        The files not imported leave this device too; download any you have no other copy of
        first.</template
      >
    </p>
    <p v-else>
      Discard this review? Nothing is recorded, and a later import offers these lines
      again.<template v-if="leaving">
        The files not imported leave this device too; download any you have no other copy of
        first.</template
      >
    </p>
    <Message v-if="failure" severity="error" class="mt-3">{{ failure }}</Message>
    <template #footer>
      <Button label="Cancel" text severity="secondary" @click="visible = false" />
      <Button
        label="Discard"
        icon="pi pi-times"
        severity="danger"
        :loading="busy"
        @click="discard"
      />
    </template>
  </Dialog>
</template>
