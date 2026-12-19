import type { Database, SqlExecutor } from '../Database'
import type { SyncedSettingKey } from '../SyncedSettingKey'
import { nameBasedId } from '../uuid'
import { EPOCH_UTC } from '../epoch'

type Row = { value: string; updated_at_utc: string }

/**
 * Settings every device shares (`synced_settings`, migration 011). One row per
 * key, its id derived from the key, so two devices write the same row and sync
 * merges their picks, the later `updated_at_utc` winning. There is no clear: a
 * set row is only changed, never removed, so the merge's "a delete wins" rule
 * never meets this table. A seed (`seed`) is stamped with the epoch, so any
 * pick wins over it whatever the clocks.
 */
export class SyncedSettingsRepository {
  constructor(private db: Database) {}

  /** The stored value, or null when there is no row. `seeded`: the row is a seed (stamped with the epoch). */
  async get<T>(key: SyncedSettingKey<T>): Promise<{ value: T; seeded: boolean } | null> {
    const rows = await this.db.exec<Row>(
      'SELECT value, updated_at_utc FROM synced_settings WHERE id = ? AND deleted_at_utc IS NULL',
      [settingId(key)],
    )
    const row = rows[0]
    if (!row) return null
    return { value: JSON.parse(row.value) as T, seeded: row.updated_at_utc === EPOCH_UTC }
  }

  /**
   * Stores `value` as a pick, with real stamps. A value equal to the stored one
   * writes nothing (so it cannot win a merge it should not), unless the stored
   * row is a seed: picking the seeded value makes it a pick.
   */
  async set<T>(key: SyncedSettingKey<T>, value: T): Promise<void> {
    const id = settingId(key)
    const text = JSON.stringify(value)
    await this.db.transaction(async (tx) => {
      const rows = await tx.exec<Row & { deleted_at_utc: string | null }>(
        'SELECT value, updated_at_utc, deleted_at_utc FROM synced_settings WHERE id = ?',
        [id],
      )
      const row = rows[0]
      const now = new Date().toISOString()
      if (!row) {
        await tx.run(
          `INSERT INTO synced_settings (id, key, value, created_at_utc, updated_at_utc)
           VALUES (?, ?, ?, ?, ?)`,
          [id, key.key, text, now, now],
        )
        return
      }
      if (row.deleted_at_utc === null && row.updated_at_utc !== EPOCH_UTC && row.value === text) {
        return
      }
      await tx.run(
        `UPDATE synced_settings
         SET value = ?, created_at_utc = CASE WHEN created_at_utc = ? THEN ? ELSE created_at_utc END,
             updated_at_utc = ?, deleted_at_utc = NULL
         WHERE id = ?`,
        [text, EPOCH_UTC, now, now, id],
      )
    })
  }

  /**
   * Writes `value` as a seed (stamped with the epoch) only when no row exists; true when it wrote.
   * Silent (`Database.transaction`): only the sync seeds, right before it uploads, so a seed is not
   * a local change that starts another sync (SYNC-13.9).
   */
  async seed<T>(key: SyncedSettingKey<T>, value: T): Promise<boolean> {
    const id = settingId(key)
    const write = async (tx: SqlExecutor): Promise<boolean> => {
      const rows = await tx.exec('SELECT id FROM synced_settings WHERE id = ?', [id])
      if (rows.length > 0) return false
      await tx.run(
        `INSERT INTO synced_settings (id, key, value, created_at_utc, updated_at_utc)
         VALUES (?, ?, ?, ?, ?)`,
        [id, key.key, JSON.stringify(value), EPOCH_UTC, EPOCH_UTC],
      )
      return true
    }
    return this.db.transaction(write, { silent: true })
  }
}

function settingId(key: SyncedSettingKey<unknown>): string {
  return nameBasedId('synced_settings', key.key)
}
