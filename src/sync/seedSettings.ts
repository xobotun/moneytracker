import type { Database } from '../db/Database'
import { HOME_ZONE, deviceZone } from '../db/SyncedSettingKey'
import { SyncedSettingsRepository } from '../db/repositories/SyncedSettingsRepository'

/**
 * Before a sync uploads to a remote that holds no home zone, writes this
 * device's zone as the home zone (design §8.1), stamped with the epoch so any
 * pick wins over it. It writes only when the local database holds no
 * home-zone row, and nothing when the device cannot tell its zone. True when
 * it wrote.
 */
export async function seedHomeZone(db: Database): Promise<boolean> {
  const zone = deviceZone()
  if (zone === null) return false
  return new SyncedSettingsRepository(db).seed(HOME_ZONE, zone)
}
