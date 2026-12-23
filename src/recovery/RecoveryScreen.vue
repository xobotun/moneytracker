<script setup lang="ts">
// The screen the app shows instead of itself (MTKR-388, APP-13), its database closed:
// - `failed`: the start failed; the error, Reload and Database repair;
// - `repair`: Database repair, opened by the address `?repair`;
// - `load-again`: a Load again from the remote under way; its steps run here, then the app opens.
// Mounted as an app of its own (`mountRecoveryScreen`), with PrimeVue and none of the app's stores.
import { onMounted, ref } from 'vue'
import Button from 'primevue/button'
import Message from 'primevue/message'
import DatabaseRepair from '@/components/DatabaseRepair.vue'
import type { LoadAgainStep } from '@/sync/localState'
import { loadLastKnownRemoteState, loadProviderConfig } from '@/sync/localState'
import { isProviderComplete } from '@/sync/syncAfterConnect'
import { endLoadAgain, swapDamagedDatabase, syncIntoFreshDatabase } from '@/recovery/loadAgain'
import { reloadPage, restartApp } from '@/recovery/startMode'

const props = defineProps<{
  mode: 'failed' | 'repair' | 'load-again'
  /** Why the start failed (`failed`). */
  error?: string
  /** Where the Load again stands (`load-again`). */
  step?: LoadAgainStep
}>()

const providerComplete = isProviderComplete(loadProviderConfig())
const everSynced = loadLastKnownRemoteState() !== null

/** The Load again's progress: what runs now, or how it ended. */
type Progress =
  | { state: 'swapping' }
  | { state: 'syncing' }
  | { state: 'done' }
  | { state: 'swap-failed'; message: string }
  | { state: 'sync-failed'; message: string }
  | { state: 'no-provider' }
const progress = ref<Progress | null>(null)
let step: LoadAgainStep = props.step ?? 'swap'

function messageOf(e: unknown): string {
  return e instanceof Error ? e.message : String(e)
}

/** Start with an empty database (APP-13.8): the damaged file is kept and removed, then the app opens fresh. */
async function startEmpty(): Promise<void> {
  progress.value = { state: 'swapping' }
  try {
    await swapDamagedDatabase(undefined, 'end')
  } catch (e) {
    progress.value = { state: 'swap-failed', message: messageOf(e) }
    return
  }
  progress.value = { state: 'done' }
  restartApp()
}

async function runLoadAgain(): Promise<void> {
  if (step === 'empty') return startEmpty()
  if (step === 'swap') {
    progress.value = { state: 'swapping' }
    try {
      await swapDamagedDatabase()
      step = 'sync'
    } catch (e) {
      progress.value = { state: 'swap-failed', message: messageOf(e) }
      return
    }
  }
  progress.value = { state: 'syncing' }
  try {
    const result = await syncIntoFreshDatabase()
    if (result.kind === 'synced') {
      progress.value = { state: 'done' }
      restartApp()
    } else if (result.kind === 'failed') {
      progress.value = { state: 'sync-failed', message: result.error.message }
    } else {
      progress.value = { state: 'no-provider' }
    }
  } catch (e) {
    progress.value = { state: 'sync-failed', message: messageOf(e) }
  }
}

function openApp(): void {
  try {
    endLoadAgain()
  } catch {
    // The browser refuses storage: the app opens on this screen again.
  }
  restartApp()
}

onMounted(() => {
  if (props.mode === 'load-again') void runLoadAgain()
})
</script>

<template>
  <main class="mx-auto flex max-w-xl flex-col gap-4 p-4 md:p-8">
    <template v-if="props.mode === 'load-again'">
      <h1 class="text-xl font-semibold">
        {{ step === 'empty' ? 'Starting with an empty database' : 'Loading your data again' }}
      </h1>
      <p v-if="progress?.state === 'swapping'" role="status">
        Keeping a copy of the damaged database…
      </p>
      <p v-else-if="progress?.state === 'syncing'" role="status">
        Loading your data from the remote… This can take a few minutes. Keep the app open.
      </p>
      <p v-else-if="progress?.state === 'done'" role="status">
        {{
          step === 'empty'
            ? 'The empty database is ready. Opening the app…'
            : 'Your data is loaded. Opening the app…'
        }}
      </p>
      <template v-else-if="progress?.state === 'swap-failed'">
        <Message severity="error" :closable="false">
          Could not replace the damaged database: {{ progress.message }} Nothing was deleted.
        </Message>
        <div class="flex flex-col gap-2 md:flex-row">
          <Button label="Try again" icon="pi pi-refresh" @click="runLoadAgain()" />
          <Button
            label="Open the app"
            text
            severity="secondary"
            icon="pi pi-arrow-right"
            @click="openApp()"
          />
        </div>
      </template>
      <template v-else-if="progress?.state === 'sync-failed'">
        <Message severity="error" :closable="false">
          Could not load your data from the remote: {{ progress.message }}
        </Message>
        <p class="text-sm text-gray-500">
          The database on this device is new and stays empty until a sync works. Try again, or
          open the app: it loads your data at its next sync.
        </p>
        <div class="flex flex-col gap-2 md:flex-row">
          <Button label="Try again" icon="pi pi-refresh" @click="runLoadAgain()" />
          <Button
            label="Open the app without your data"
            text
            severity="secondary"
            icon="pi pi-arrow-right"
            @click="openApp()"
          />
        </div>
      </template>
      <template v-else-if="progress?.state === 'no-provider'">
        <Message severity="warn" :closable="false">
          No sync provider is set up on this device, so there is nothing to load from.
        </Message>
        <div>
          <Button label="Open the app" icon="pi pi-arrow-right" @click="openApp()" />
        </div>
      </template>
    </template>

    <template v-else>
      <template v-if="props.mode === 'failed'">
        <h1 class="text-xl font-semibold">Moneytracker couldn't start</h1>
        <p>
          Your data stays in this browser. Reloading often helps; if it keeps failing, check that
          site storage is allowed for this page (private windows may block it). If the database on
          this device is damaged, Database repair below can save a copy of it and load your data
          again from the remote.
        </p>
        <pre class="whitespace-pre-wrap text-sm opacity-80">{{ props.error }}</pre>
        <div>
          <Button label="Reload" icon="pi pi-refresh" @click="reloadPage()" />
        </div>
      </template>
      <template v-else>
        <h1 class="text-xl font-semibold">Database repair</h1>
        <div>
          <Button
            label="Back to the app"
            icon="pi pi-arrow-left"
            text
            severity="secondary"
            @click="restartApp()"
          />
        </div>
      </template>
      <h2 v-if="props.mode === 'failed'" class="text-lg font-semibold">Database repair</h2>
      <DatabaseRepair :provider-complete="providerComplete" :ever-synced="everSynced" />
    </template>
  </main>
</template>
