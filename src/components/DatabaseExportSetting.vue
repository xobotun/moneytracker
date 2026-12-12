<script setup lang="ts">
// Settings → This device: downloads the app's database as a .sqlite file.
// Only the app's database, never the import's staging database. The export
// (`VACUUM INTO` a memory file) holds the database lock by itself; building
// the Blob and the download happen after it, outside any lock.
import { ref } from 'vue'
import Button from 'primevue/button'
import { getDatabase } from '@/db/init'
import { todayLocal } from '@/money/dates'
import { exportDatabaseToBlob } from '@/sync/sqliteBlobCodec'

const exporting = ref(false)
const error = ref('')

async function exportDatabase(): Promise<void> {
  exporting.value = true
  error.value = ''
  try {
    const bytes = await exportDatabaseToBlob(getDatabase())
    const blob = new Blob([bytes as BlobPart], { type: 'application/vnd.sqlite3' })
    const url = URL.createObjectURL(blob)
    try {
      const link = document.createElement('a')
      link.href = url
      link.download = `moneytracker-${todayLocal()}.sqlite`
      document.body.appendChild(link)
      link.click()
      link.remove()
    } finally {
      // Revoked later: some browsers start reading the blob after the click.
      setTimeout(() => URL.revokeObjectURL(url), 10_000)
    }
  } catch (e) {
    error.value = `Could not export the database: ${e instanceof Error ? e.message : String(e)}`
  } finally {
    exporting.value = false
  }
}
</script>

<template>
  <div class="flex flex-col gap-2">
    <div class="flex flex-col md:flex-row md:items-center md:justify-between gap-1">
      <span>Export database</span>
      <Button
        label="Download .sqlite file"
        icon="pi pi-download"
        severity="secondary"
        :loading="exporting"
        @click="exportDatabase"
      />
    </div>
    <p v-if="error" class="text-sm text-red-600" role="alert">{{ error }}</p>
    <p class="text-sm text-gray-500 dark:text-gray-400">
      A copy of all your data on this device as one SQLite file, named with today's date. Keep it
      private: it holds every account and transaction.
    </p>
  </div>
</template>
