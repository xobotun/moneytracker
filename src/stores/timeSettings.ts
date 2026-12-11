import { customRef, ref, type Ref } from 'vue'
import { defineStore } from 'pinia'
import { getSyncedSettingsRepository } from '@/db/init'
import { FALLBACK_ZONE, HOME_ZONE, deviceZone, isUsableZone } from '@/db/SyncedSettingKey'

export const TimeKeys = { homeZone: HOME_ZONE }

/**
 * Time preferences shared by every device (the synced_settings table). The home
 * zone is the zone the user's own time is told in. While no row exists, or its
 * value cannot be used here, each device uses its own zone (a device that cannot
 * tell its zone, UTC) and writes nothing. Once set, it cannot be cleared, only
 * changed to another zone.
 *
 * Write-through: a new value is persisted first, then applied.
 */
export const useTimeSettingsStore = defineStore('timeSettings', () => {
  const homeZone = ref<string | null>(null)
  const seeded = ref(false)

  // Not a `computed`: the device's zone is no reactive source, and a computed over it would keep
  // the zone it read first. This reads it at each use (and still tracks `homeZone`).
  const effectiveHomeZone: Readonly<Ref<string>> = customRef((track) => ({
    get() {
      track()
      return homeZone.value ?? deviceZone() ?? FALLBACK_ZONE
    },
    set() {},
  }))

  /** Reads the stored zone; null when there is no row, or a value this device cannot use (warned, never rewritten). */
  async function hydrate(): Promise<void> {
    const stored = await getSyncedSettingsRepository().get(TimeKeys.homeZone)
    if (stored === null) {
      homeZone.value = null
      seeded.value = false
      return
    }
    if (isUsableZone(stored.value)) {
      homeZone.value = stored.value
      seeded.value = stored.seeded
    } else {
      console.warn(`Ignoring invalid stored setting ${TimeKeys.homeZone.key}:`, stored.value)
      homeZone.value = null
      seeded.value = false
    }
  }

  /**
   * Stores `zone` as a pick, by the name `Intl` gives it back as ("asia/tokyo" is stored as
   * "Asia/Tokyo"); throws, changing nothing, when `Intl` cannot use it.
   */
  async function setHomeZone(zone: string): Promise<void> {
    if (!isUsableZone(zone)) throw new Error(`"${zone}" is not a time zone this device can use.`)
    const canonical = new Intl.DateTimeFormat('en', { timeZone: zone }).resolvedOptions().timeZone
    await getSyncedSettingsRepository().set(TimeKeys.homeZone, canonical)
    homeZone.value = canonical
    seeded.value = false
  }

  return { homeZone, seeded, effectiveHomeZone, hydrate, setHomeZone }
})
