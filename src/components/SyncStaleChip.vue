<script setup lang="ts">
import { computed } from 'vue'
import Button from 'primevue/button'
import { getSyncBackend } from '@/db/init'
import { useNow } from '@/composables/useNow'
import { timeAgo } from '@/format/ago'
import { formatMoment } from '@/format/date'
import {
  autoSyncBusy,
  databaseDamaged,
  isSyncStale,
  lastSyncedAt,
  syncing,
} from '@/sync/syncStatus'
import { openDatabaseRepair } from '@/recovery/startMode'

// The navigation's warning that this device has not synced for a while
// (SYNC-13.12): shown while a provider is set and the last successful sync is
// more than `SYNC_STALE_AFTER_MS` old, or there is none; hidden while a sync
// runs or the automatic one is about to. It opens Settings, where Sync now is.
// While the last sync stopped at a damaged database (APP-13.2), it says so at
// once and opens Database repair instead.

const { label = 'wide' } = defineProps<{
  /** Its label "Not synced": on wide screens only (`md:`, the menubar), always, or never (a collapsed sidebar). */
  label?: 'wide' | 'always' | 'never'
}>()

const now = useNow()

const damaged = computed(
  () => getSyncBackend() !== null && !syncing.value && databaseDamaged.value,
)

const shown = computed(
  () =>
    getSyncBackend() !== null &&
    !syncing.value &&
    !autoSyncBusy.value &&
    isSyncStale(lastSyncedAt.value, now.value),
)

const DAMAGED_HINT =
  'The database on this device is damaged, so nothing is uploaded. Open Database repair.'

/** When it last synced, then what to do: the tooltip, and the name a screen reader reads. */
const hint = computed(() => {
  const at = lastSyncedAt.value
  const when =
    at === null
      ? 'This device has never synced.'
      : `Last synced ${timeAgo(new Date(at), now.value)} (${formatMoment(new Date(at))}).`
  return `${when} Open Settings to sync.`
})
</script>

<template>
  <Button
    v-if="damaged"
    icon="pi pi-exclamation-triangle"
    :label="label === 'never' ? undefined : 'Database damaged'"
    :title="DAMAGED_HINT"
    :aria-label="`Database damaged. ${DAMAGED_HINT}`"
    severity="danger"
    size="small"
    outlined
    rounded
    :pt="label === 'wide' ? { label: { class: 'hidden md:inline' } } : undefined"
    data-testid="sync-damaged-chip"
    @click="openDatabaseRepair()"
  />
  <Button
    v-else-if="shown"
    as="router-link"
    to="/settings"
    icon="pi pi-exclamation-triangle"
    :label="label === 'never' ? undefined : 'Not synced'"
    :title="hint"
    :aria-label="`Not synced. ${hint}`"
    severity="warn"
    size="small"
    outlined
    rounded
    :pt="label === 'wide' ? { label: { class: 'hidden md:inline' } } : undefined"
    data-testid="sync-stale-chip"
  />
</template>
