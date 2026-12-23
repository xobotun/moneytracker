<script setup lang="ts">
// Settings → Share app → "Scan QR code" (MTKR-355, SYNC-14.3): reads another phone's setup code
// from the camera or from a picture, and hands the GitHub settings to the caller, which saves
// them as if typed by hand. The camera is stopped on success, on Close, when the dialog closes
// and when the page is left. What a code holds may be a token: it is kept only until it is
// applied or refused, never logged and never put into a message.
import { nextTick, onBeforeUnmount, ref, watch } from 'vue'
import Button from 'primevue/button'
import Dialog from 'primevue/dialog'
import ConfirmActionDialog from '@/components/ConfirmActionDialog.vue'
import { decodeSharedSetup, type SharedSetup } from '@/sync/shareApp'
import type { GitHubConfig } from '@/sync/localState'
import type { CameraScan } from '@/sync/qrScan'

const visible = defineModel<boolean>('visible', { required: true })
const props = defineProps<{ github: GitHubConfig }>()
const emit = defineEmits<{ apply: [setup: SharedSetup] }>()

const FOREIGN = 'This is not a Moneytracker setup code. Nothing was changed.'
const NEWER =
  'This code was made by another version of the app. Update the app on both phones, then try again. Nothing was changed.'
const INCOMPLETE = 'This setup code is incomplete or damaged. Nothing was changed.'
const NO_CAMERA = 'The camera cannot be used here. Choose a picture of the code instead.'
const NO_CODE = 'No QR code was found in that picture.'

const video = ref<HTMLVideoElement | null>(null)
const message = ref<string | null>(null)
const overwrite = ref(false)
const picking = ref<HTMLInputElement | null>(null)
let pending: SharedSetup | null = null
let camera: CameraScan | null = null

function stopCamera(): void {
  camera?.stop()
  camera = null
}

async function startCamera(el: HTMLVideoElement): Promise<void> {
  stopCamera()
  try {
    const { startCameraScan } = await import('@/sync/qrScan')
    // The dialog may have closed while the module loaded.
    if (video.value !== el) return
    const scan = startCameraScan(el, handleText)
    camera = scan
    await scan.started
  } catch {
    // No detail kept: the browser's words could hold anything.
    message.value = NO_CAMERA
  }
}

// The video element exists while the dialog is open: the camera runs exactly then.
watch(video, (el) => {
  if (el) void startCamera(el)
  else stopCamera()
})

watch(visible, (open) => {
  if (open) message.value = null
  else stopCamera()
})

function handleText(text: string): void {
  const decoded = decodeSharedSetup(text)
  if (!decoded.ok) {
    message.value =
      decoded.reason === 'foreign' ? FOREIGN : decoded.reason === 'version' ? NEWER : INCOMPLETE
    return
  }
  stopCamera()
  message.value = null
  if (props.github.repo.trim() || props.github.token.trim()) {
    // Settings are already stored here: replace them only when the user says so.
    pending = decoded.setup
    visible.value = false
    overwrite.value = true
    return
  }
  apply(decoded.setup)
}

function apply(setup: SharedSetup): void {
  pending = null
  overwrite.value = false
  visible.value = false
  emit('apply', setup)
}

function confirmOverwrite(): void {
  if (pending) apply(pending)
}

function close(): void {
  stopCamera()
  visible.value = false
}

watch(overwrite, (open) => {
  if (!open) pending = null
})

async function onPicture(e: Event): Promise<void> {
  const input = e.target as HTMLInputElement
  const file = input.files?.[0]
  input.value = ''
  if (!file) return
  message.value = null
  try {
    const { readCodeFromPicture } = await import('@/sync/qrScan')
    const text = await readCodeFromPicture(file)
    if (text === null) message.value = NO_CODE
    else handleText(text)
  } catch {
    message.value = NO_CODE
  }
}

async function choosePicture(): Promise<void> {
  await nextTick()
  picking.value?.click()
}

onBeforeUnmount(() => {
  stopCamera()
  pending = null
})
</script>

<template>
  <Dialog
    v-model:visible="visible"
    modal
    header="Scan a setup code"
    class="w-[28rem] max-w-[92vw]"
  >
    <div class="flex flex-col gap-3">
      <p class="text-sm text-gray-500 dark:text-gray-400">
        Hold the camera to the code that "Share QR code" shows on the other phone, or choose a
        picture of it.
      </p>
      <video
        ref="video"
        class="w-full rounded bg-black"
        playsinline
        muted
        aria-label="Camera"
      />
      <p v-if="message" class="text-sm text-red-600" role="alert">{{ message }}</p>
      <input
        ref="picking"
        type="file"
        accept="image/*"
        class="hidden"
        aria-label="Picture of a setup code"
        @change="onPicture"
      />
    </div>
    <template #footer>
      <Button
        label="Choose a picture"
        icon="pi pi-image"
        text
        severity="secondary"
        @click="choosePicture"
      />
      <Button label="Close" text severity="secondary" @click="close" />
    </template>
  </Dialog>

  <ConfirmActionDialog
    v-model:visible="overwrite"
    header="Replace the GitHub settings?"
    confirm-label="Replace them"
    confirm-icon="pi pi-check"
    @confirm="confirmOverwrite"
  >
    <p>
      This phone already has GitHub settings. The scanned code holds another repository, branch
      and token, and replacing them makes this phone sync with that repository from now on.
    </p>
  </ConfirmActionDialog>
</template>
