<script setup lang="ts">
// Settings → Share app (MTKR-355, SYNC-14): "Share QR code" shows a code that holds this device's
// GitHub repository, branch and token, so a new phone can connect to the same data. The code is
// plain text, so it is shown only after a warning (ConfirmActionDialog), hidden again after
// `SHARE_SECONDS`, and its picture is cleared whenever it hides. The payload and the token are
// never kept in reactive state, logged or put into an error message. lean-qr is loaded only when
// the code is drawn.
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import Button from 'primevue/button'
import Dialog from 'primevue/dialog'
import ConfirmActionDialog from '@/components/ConfirmActionDialog.vue'
import ScanSetupDialog from '@/components/ScanSetupDialog.vue'
import { encodeSharedSetup, type SharedSetup } from '@/sync/shareApp'
import type { GitHubConfig, SyncProviderKind } from '@/sync/localState'

/** How long the code stays on screen (SYNC-14.1). */
const SHARE_SECONDS = 60

const props = defineProps<{ active: SyncProviderKind; github: GitHubConfig }>()
/** A scanned setup, to be saved like settings typed by hand (the caller saves it). */
const emit = defineEmits<{ scanned: [setup: SharedSetup] }>()
const scanning = ref(false)

const reason = computed(() => {
  if (props.active !== 'github') return 'Sharing works with GitHub sync. Choose GitHub above first.'
  if (!props.github.repo.trim() || !props.github.token.trim()) {
    return 'Fill in the GitHub repository and token above first.'
  }
  return null
})

const warning = ref(false)
const shown = ref(false)
const failed = ref(false)
const canvas = ref<HTMLCanvasElement | null>(null)
let timer: ReturnType<typeof setTimeout> | null = null

function clearPicture(): void {
  const c = canvas.value
  if (c) {
    c.getContext('2d')?.clearRect(0, 0, c.width, c.height)
    c.width = 0
    c.height = 0
  }
}

function hide(): void {
  if (timer !== null) clearTimeout(timer)
  timer = null
  clearPicture()
  shown.value = false
}

function show(): void {
  warning.value = false
  failed.value = false
  shown.value = true
}

/** Draws the code once its dialog is on screen: the canvas exists from then on. */
async function draw(): Promise<void> {
  if (!shown.value || timer !== null) return
  try {
    const { generate } = await import('lean-qr')
    // No `await` between taking the payload and drawing it: nothing keeps it afterwards.
    const code = generate(encodeSharedSetup(props.github))
    if (!shown.value || !canvas.value) return
    code.toCanvas(canvas.value, { pad: 2 })
  } catch {
    // No detail: the error of the encoder could hold the text it was given.
    failed.value = true
    return
  }
  timer = setTimeout(hide, SHARE_SECONDS * 1000)
}

watch(canvas, (c) => {
  if (c) void draw()
})

onBeforeUnmount(hide)
</script>

<template>
  <div class="flex flex-col gap-2">
    <p class="text-sm text-gray-500 dark:text-gray-400">
      Connect another phone to the same data: show a code on one phone and scan it on the other.
    </p>
    <div class="flex flex-col gap-2 md:flex-row md:items-center">
      <Button
        label="Share QR code"
        icon="pi pi-qrcode"
        severity="secondary"
        :disabled="reason !== null"
        @click="warning = true"
      />
      <Button
        label="Scan QR code"
        icon="pi pi-camera"
        severity="secondary"
        @click="scanning = true"
      />
    </div>
    <p v-if="reason" class="text-sm text-gray-500 dark:text-gray-400">{{ reason }}</p>

    <ScanSetupDialog v-model:visible="scanning" :github="github" @apply="emit('scanned', $event)" />

    <ConfirmActionDialog
      v-model:visible="warning"
      header="Show the QR code?"
      confirm-label="Show the code"
      confirm-icon="pi pi-qrcode"
      @confirm="show"
    >
      <p>
        The code holds your GitHub token in plain text. Anyone who sees or photographs it can read
        and change all your data. Show it only when nobody else is looking, and scan it at once.
        It hides itself after {{ SHARE_SECONDS }} seconds.
      </p>
    </ConfirmActionDialog>

    <Dialog
      :visible="shown"
      modal
      header="Scan this code on the other phone"
      class="w-[28rem] max-w-[92vw]"
      @update:visible="(v: boolean) => !v && hide()"
    >
      <div class="flex flex-col items-center gap-3">
        <canvas
          v-show="!failed"
          ref="canvas"
          aria-label="QR code with your sync settings"
          class="w-full max-w-72 bg-white"
          style="image-rendering: pixelated"
        />
        <p v-if="failed" class="text-sm text-red-600" role="alert">The code could not be made.</p>
        <p class="text-sm text-gray-500 dark:text-gray-400">
          It hides itself after {{ SHARE_SECONDS }} seconds.
        </p>
      </div>
      <template #footer>
        <Button label="Hide the code" text severity="secondary" @click="hide" />
      </template>
    </Dialog>
  </div>
</template>
