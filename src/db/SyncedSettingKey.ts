/**
 * A typed key of the synced settings (the `synced_settings` table, migration
 * 011): settings every device shares, unlike the device-local `settings`
 * table (`SettingsKey`). Carries the string key and the value type together.
 */
export interface SyncedSettingKey<T> {
  key: string
  /** Phantom field for type branding: never set at runtime. */
  readonly _t?: T
}

export function syncedSettingKey<T>(key: string): SyncedSettingKey<T> {
  return { key } as SyncedSettingKey<T>
}

/** The zone the user's own time is told in (design §8.1): an IANA zone name. */
export const HOME_ZONE = syncedSettingKey<string>('time.homeZone')

/** What a device uses when it cannot tell its own zone. */
export const FALLBACK_ZONE = 'Etc/UTC'

/** True when `zone` is a non-empty string that `Intl` can use on this device. */
export function isUsableZone(zone: unknown): zone is string {
  if (typeof zone !== 'string' || zone === '') return false
  try {
    new Intl.DateTimeFormat('en', { timeZone: zone })
    return true
  } catch {
    return false
  }
}

/** The zone this device is set to; null when the browser says none, or one `Intl` cannot use. */
export function deviceZone(): string | null {
  try {
    const zone = Intl.DateTimeFormat().resolvedOptions().timeZone
    return isUsableZone(zone) ? zone : null
  } catch {
    return null
  }
}
