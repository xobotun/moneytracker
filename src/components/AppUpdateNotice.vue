<script setup lang="ts">
import { computed, onUnmounted, ref } from 'vue'
import { useRegisterSW } from 'virtual:pwa-register/vue'
import Button from 'primevue/button'
import Message from 'primevue/message'
import { hasUnsavedWork } from '@/components/useDiscardGuard'
import { startUpdateChecks } from '@/pwa/updateChecks'

/**
 * "A new version is ready · Reload · Later" (APP-05.3 to APP-05.6, MTKR-283). The service worker
 * (registerType 'prompt') waits until the app says so; Reload tells it to take over and reloads the
 * page. Never by itself, and not while a form holds unsaved changes: the notice says to save or
 * close it first. Later hides the notice for this page load only. The page looks for a version when
 * it is shown again and hourly; the dev server has no service worker, so nothing shows there.
 */
const stopChecks: Array<() => void> = []
const { needRefresh, updateServiceWorker } = useRegisterSW({
  onRegisteredSW(_url, registration) {
    if (registration) stopChecks.push(startUpdateChecks(registration))
  },
})
onUnmounted(() => stopChecks.forEach((stop) => stop()))

const later = ref(false)
const waitForForm = ref(false)
const shown = computed(() => needRefresh.value && !later.value)

async function reload(): Promise<void> {
  if (hasUnsavedWork()) {
    waitForForm.value = true
    return
  }
  waitForForm.value = false
  await updateServiceWorker(true)
}
</script>

<template>
  <div v-if="shown" class="pointer-events-none flex justify-center px-4 pb-2">
    <Message
      severity="contrast"
      :closable="false"
      :pt="{
        root: {
          role: 'status',
          'aria-live': 'polite',
          class: 'pointer-events-auto w-full max-w-md shadow-lg',
        },
        content: { class: 'py-1! pr-2!' },
      }"
    >
      <div class="flex flex-wrap items-center gap-x-2">
        <span data-update-text>{{
          waitForForm ? 'Save or close the open form first.' : 'A new version is ready'
        }}</span>
        <Button type="button" text size="small" class="shrink-0" @click="reload">
          <span class="p-button-label">Reload</span>
        </Button>
        <Button type="button" text size="small" class="shrink-0" @click="later = true">
          <span class="p-button-label">Later</span>
        </Button>
      </div>
    </Message>
  </div>
</template>
