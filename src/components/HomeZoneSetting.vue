<script setup lang="ts">
import { computed, ref } from 'vue'
import ZonePicker from '@/components/ZonePicker.vue'
import { useTimeSettingsStore } from '@/stores/timeSettings'

/**
 * Settings' home time zone (TZ-16.4, stories-build design §8.1): the zone statements are read in
 * when nothing else tells, one setting for every device (synced). Every pick is stored, "This
 * device's zone" by its name like any other; nothing clears it (Pavel, 2026-12-10: "Make it
 * unclearable?"). Before anyone picks, the control shows this device's zone, faint, and a zone
 * the first device to sync wrote (`seeded`) is faint too, each saying so on hover.
 */
const store = useTimeSettingsStore()
const error = ref<string | null>(null)

const derived = computed(() => store.homeZone === null || store.seeded)
const source = computed(() =>
  store.homeZone === null
    ? "This device's zone: no home zone is set yet"
    : 'Taken from the first device that synced',
)

async function pick(zone: string): Promise<void> {
  error.value = null
  try {
    await store.setHomeZone(zone)
  } catch (e) {
    error.value = `Could not save the home time zone. ${(e as Error).message}`
  }
}
</script>

<template>
  <div class="flex flex-col gap-1">
    <div class="flex flex-col gap-1 md:flex-row md:items-center md:justify-between">
      <label for="home-zone">Home time zone</label>
      <ZonePicker
        :model-value="store.effectiveHomeZone"
        label="Home time zone"
        input-id="home-zone"
        :derived="derived"
        :source="source"
        :describedby="error ? 'home-zone-error' : 'home-zone-hint'"
        @update:model-value="pick"
      />
    </div>
    <small v-if="error" id="home-zone-error" class="text-red-600 md:text-right">{{ error }}</small>
    <small v-else id="home-zone-hint" class="text-gray-500 md:text-right dark:text-gray-400">
      Statements are read in this zone when nothing else tells. The same on all your devices.
    </small>
  </div>
</template>
