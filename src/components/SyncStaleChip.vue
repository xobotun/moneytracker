<script setup lang="ts">
import { computed } from 'vue'
import Button from 'primevue/button'
import { getSyncBackend } from '@/db/init'
import { useNow } from '@/composables/useNow'
import { timeAgo } from '@/format/ago'
import { formatMoment } from '@/format/date'
import { autoSyncBusy, isSyncStale, lastSyncedAt, syncing } from '@/sync/syncStatus'

// The navigation's warning that this device has not synced for a while
// (SYNC-13.12): shown while a provider is set and the last successful sync is
// more than `SYNC_STALE_AFTER_MS` old, or there is none; hidden while a sync
// runs or the automatic one is about to. It opens Settings, where Sync now is.

const { label = 'wide' } = defineProps<{
  /** Its label "Not synced": on wide screens only (`md:`, the menubar), always, or never (a collapsed sidebar). */
  label?: 'wide' | 'always' | 'never'
}>()

const now = useNow()

const shown = computed(
  () =>
    getSyncBackend() !== null &&
    !syncing.value &&
    !autoSyncBusy.value &&
    isSyncStale(lastSyncedAt.value, now.value),
)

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
    v-if="shown"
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
