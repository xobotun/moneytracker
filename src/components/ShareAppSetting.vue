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
import type { SharedSetup } from '@/sync/shareApp'
import { makeSetupCode } from '@/sync/shareQr'
import { parseGitHubRepo } from '@/sync/githubTokenUrl'
import {
  githubBranch,
  loadProviderConfig,
  type GitHubConfig,
  type SyncProviderKind,
} from '@/sync/localState'

/** How long the code stays on screen (SYNC-14.1). */
const SHARE_SECONDS = 60

/**
 * `active` and `github` are the form's values (they say when to look again); what is shared is what
 * is stored, the settings the app syncs with. `saveError` is a refused save of a scanned setup.
 */
const props = defineProps<{
  active: SyncProviderKind
  github: GitHubConfig
  saveError?: string | null
}>()
/** A scanned setup, to be saved like settings typed by hand (the caller saves it). */
const emit = defineEmits<{ scanned: [setup: SharedSetup] }>()
const scanning = ref(false)

/** Bumped when Share is pressed, so the stored settings are read again then. */
const lookAgain = ref(0)

/** Why Share cannot be used: the stored settings are not a GitHub setup that a scan would take. */
const reason = computed(() => {
  // Read so that a change in the form, and a press, make the stored settings be read again.
  void [props.active, props.github.repo, props.github.branch, props.github.token, lookAgain.value]
  const stored = loadProviderConfig()
  if (stored.active !== 'github') return 'Sharing works with GitHub sync. Choose GitHub above first.'
  if (!stored.github.token.trim() || !stored.github.repo.trim()) {
    return 'Fill in the GitHub repository and token above first.'
  }
  if (parseGitHubRepo(stored.github.repo) === null) {
    return 'The GitHub repository above is not written as owner/name. Correct it first.'
  }
  return null
})

/** True when the form holds a change that is not saved: the code holds the saved settings. */
const unsaved = ref(false)

function ask(): void {
  lookAgain.value++
  if (reason.value !== null) return
  const stored = loadProviderConfig()
  unsaved.value =
    props.active !== stored.active ||
    props.github.repo.trim() !== stored.github.repo.trim() ||
    githubBranch(props.github.branch) !== stored.github.branch ||
    props.github.token !== stored.github.token
  warning.value = true
}

const warning = ref(false)
const shown = ref(false)
const failed = ref(false)
const canvas = ref<HTMLCanvasElement | null>(null)
let timer: ReturnType<typeof setTimeout> | null = null
/** When the code must be gone: the clock's time, since a timer stands still while a phone sleeps. */
let deadline = 0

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
  document.removeEventListener('visibilitychange', onVisibility)
  clearPicture()
  shown.value = false
}

/** Hidden at once when the page goes out of view, and never shown again past its deadline. */
function onVisibility(): void {
  if (document.hidden || Date.now() >= deadline) hide()
}

function tick(): void {
  timer = null
  const left = deadline - Date.now()
  if (left <= 0) hide()
  else timer = setTimeout(tick, left)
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
    // The stored settings, read as late as possible: nothing keeps the payload afterwards.
    const code = await makeSetupCode(loadProviderConfig().github)
    if (!shown.value || !canvas.value) return
    code.toCanvas(canvas.value, { pad: 2 })
  } catch {
    // No detail: the error of the encoder could hold the text it was given.
    failed.value = true
    return
  }
  if (document.hidden) {
    hide()
    return
  }
  deadline = Date.now() + SHARE_SECONDS * 1000
  document.addEventListener('visibilitychange', onVisibility)
  timer = setTimeout(tick, SHARE_SECONDS * 1000)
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
        @click="ask"
      />
      <Button
        label="Scan QR code"
        icon="pi pi-camera"
        severity="secondary"
        @click="scanning = true"
      />
    </div>
    <p v-if="reason" class="text-sm text-gray-500 dark:text-gray-400">{{ reason }}</p>
    <p v-if="saveError" class="text-sm text-red-600" role="alert">{{ saveError }}</p>

    <ScanSetupDialog
      v-model:visible="scanning"
      :github="github"
      :active="active"
      @apply="emit('scanned', $event)" />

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
        It hides itself after {{ SHARE_SECONDS }} seconds, or at once when you leave this page.
      </p>
      <p v-if="unsaved" class="mt-2">
        The settings above have changes that are not saved yet. The code holds the saved ones.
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
