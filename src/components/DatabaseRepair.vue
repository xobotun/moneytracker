<script setup lang="ts">
// Database repair (MTKR-388, APP-13): save each database file as IndexedDB holds it, and load the
// data again from the remote into a fresh database, or, with no sync provider to load from, start
// with an empty one. In Settings, and on the repair screen that a
// failed start, the address `?repair` or a damaged-database error opens. Neither action opens the
// database through SQLite, so both work when it cannot be opened.
import { onMounted, reactive, ref } from 'vue'
import Button from 'primevue/button'
import ConfirmActionDialog from '@/components/ConfirmActionDialog.vue'
import { exportRepairFile, optionalRepairFiles, type RepairFile } from '@/recovery/exportFiles'
import { requestLoadAgain, requestStartEmpty } from '@/recovery/requestLoadAgain'
import { restartApp } from '@/recovery/startMode'

const props = defineProps<{
  /** The active sync provider has every field a sync needs (`isProviderComplete`). */
  providerComplete: boolean
  /** This device has synced with its remote at least once (a last-known remote state is stored). */
  everSynced: boolean
}>()

const files = reactive<{ importFile: boolean; keptAtUtc: string | null }>({
  importFile: false,
  keptAtUtc: null,
})
const exporting = ref<RepairFile | null>(null)
const exportError = ref('')
const confirming = ref(false)
/** The question of Start with an empty database (APP-13.8) is open. */
const confirmingEmpty = ref(false)
const starting = ref(false)
const loadError = ref('')

onMounted(async () => {
  Object.assign(files, await optionalRepairFiles())
})

function messageOf(e: unknown): string {
  return e instanceof Error ? e.message : String(e)
}

async function exportFile(which: RepairFile): Promise<void> {
  exporting.value = which
  exportError.value = ''
  try {
    await exportRepairFile(which)
  } catch (e) {
    exportError.value = `Could not export the file: ${messageOf(e)}`
  } finally {
    exporting.value = null
  }
}

function keptAt(iso: string): string {
  return new Date(iso).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })
}

/** Asks for the replacement (`request`), then restarts the app, which makes it before its database opens. */
function replaceDatabase(request: () => void): void {
  starting.value = true
  loadError.value = ''
  try {
    request()
  } catch (e) {
    starting.value = false
    confirming.value = false
    confirmingEmpty.value = false
    loadError.value = `Could not start: this browser does not let the app store settings (${messageOf(e)}). Nothing was changed.`
    return
  }
  // The app starts again: before its database opens, the damaged file is kept and replaced.
  restartApp()
}

function loadAgain(): void {
  replaceDatabase(requestLoadAgain)
}

function startEmpty(): void {
  replaceDatabase(requestStartEmpty)
}
</script>

<template>
  <div class="flex flex-col gap-4">
    <p class="text-sm text-gray-500 dark:text-gray-400">
      For when a page says the database is damaged ("database disk image is malformed") or the app
      cannot start. Save the database file first, then load your data again from the remote.
    </p>

    <div class="flex flex-col gap-2">
      <div class="flex flex-col md:flex-row md:items-center md:justify-between gap-1">
        <span>Database file</span>
        <Button
          label="Export the database file"
          icon="pi pi-download"
          severity="secondary"
          :loading="exporting === 'database'"
          @click="exportFile('database')"
        />
      </div>
      <div
        v-if="files.importFile"
        class="flex flex-col md:flex-row md:items-center md:justify-between gap-1"
      >
        <span>The import's database file</span>
        <Button
          label="Export the import's database file"
          icon="pi pi-download"
          severity="secondary"
          :loading="exporting === 'import'"
          @click="exportFile('import')"
        />
      </div>
      <div
        v-if="files.keptAtUtc"
        class="flex flex-col md:flex-row md:items-center md:justify-between gap-1"
      >
        <span>Damaged database kept on {{ keptAt(files.keptAtUtc) }}</span>
        <Button
          label="Export the kept copy"
          icon="pi pi-download"
          severity="secondary"
          :loading="exporting === 'kept'"
          @click="exportFile('kept')"
        />
      </div>
      <p v-if="exportError" class="text-sm text-red-600" role="alert">{{ exportError }}</p>
      <p class="text-sm text-gray-500 dark:text-gray-400">
        Each file is read straight from the browser's storage, as it is, so it can be saved even
        when the app cannot open it. For an everyday backup, Export database in Settings makes a
        clean copy. Keep it private: it holds every account and transaction.
      </p>
    </div>

    <div class="flex flex-col gap-2">
      <div class="flex flex-col md:flex-row md:items-center md:justify-between gap-1">
        <span>Load again from the remote</span>
        <Button
          v-if="props.providerComplete"
          label="Load again from the remote"
          icon="pi pi-cloud-download"
          severity="secondary"
          @click="confirming = true"
        />
      </div>
      <p v-if="!props.providerComplete" class="text-sm text-gray-500 dark:text-gray-400">
        Not available: no sync provider is set up on this device.
      </p>
      <template v-if="!props.providerComplete">
        <div class="flex flex-col md:flex-row md:items-center md:justify-between gap-1">
          <span>Start with an empty database</span>
          <Button
            label="Start with an empty database"
            icon="pi pi-trash"
            severity="secondary"
            @click="confirmingEmpty = true"
          />
        </div>
        <p class="text-sm text-gray-500 dark:text-gray-400">
          With nothing to load from, the app can start again with no data. The damaged database is
          kept on this device as one copy, which a later repair replaces.
        </p>
      </template>
      <p v-else class="text-sm text-gray-500 dark:text-gray-400">
        Replaces the database on this device with a fresh copy of your data from the remote. The
        damaged database is kept on this device as one copy, which a later repair replaces.
      </p>
      <p v-if="loadError" class="text-sm text-red-600" role="alert">{{ loadError }}</p>
    </div>

    <ConfirmActionDialog
      v-model:visible="confirming"
      header="Load your data again from the remote?"
      confirm-label="Load again"
      confirm-icon="pi pi-cloud-download"
      :loading="starting"
      @confirm="loadAgain"
    >
      <div class="flex flex-col gap-3">
        <p v-if="props.everSynced">Changes made on this device that never synced will be lost.</p>
        <p v-else>This device has never synced: everything entered on it will be lost.</p>
        <p>
          The settings kept only on this device (such as the base currency, the theme and the date
          formats) go back to their defaults<template v-if="files.keptAtUtc">, and the damaged
            copy kept by an earlier repair is replaced</template>.
        </p>
        <p>Export the database file first if you may need them.</p>
        <div>
          <Button
            label="Export the database file"
            icon="pi pi-download"
            severity="secondary"
            :loading="exporting === 'database'"
            @click="exportFile('database')"
          />
        </div>
        <p v-if="exportError" class="text-sm text-red-600" role="alert">{{ exportError }}</p>
        <p class="text-sm text-gray-500 dark:text-gray-400">
          Close the app in other tabs first. The app then restarts and loads your data, which can
          take a few minutes.
        </p>
      </div>
    </ConfirmActionDialog>

    <ConfirmActionDialog
      v-model:visible="confirmingEmpty"
      header="Start with an empty database?"
      confirm-label="Start empty"
      :loading="starting"
      @confirm="startEmpty"
    >
      <div class="flex flex-col gap-3">
        <p>
          Everything on this device will be gone: every account, transaction, tag and budget. With
          no sync provider set up, nothing can be loaded back.
        </p>
        <p>Export the database file first if you may need it.</p>
        <div>
          <Button
            label="Export the database file"
            icon="pi pi-download"
            severity="secondary"
            :loading="exporting === 'database'"
            @click="exportFile('database')"
          />
        </div>
        <p v-if="exportError" class="text-sm text-red-600" role="alert">{{ exportError }}</p>
        <p class="text-sm text-gray-500 dark:text-gray-400">
          Close the app in other tabs first. The damaged database is kept on this device as one
          copy<template v-if="files.keptAtUtc">, in place of the copy kept earlier</template>.
        </p>
      </div>
    </ConfirmActionDialog>
  </div>
</template>
