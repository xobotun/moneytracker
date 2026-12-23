import type { ProviderConfig } from './localState'
import { githubBranch } from './localState'

// A sync at once after the device connects to a remote (SYNC-14.4, MTKR-387): the save of the
// provider settings that points the active provider at another remote, or gives it other
// credentials, starts one sync, so a phone that was just connected (QR scan or typed) does not wait
// for the automatic sync's next trigger. Pure scheduling, like `autoSyncScheduler.ts`: what a
// sync is comes in as `run`.

/** Settings saves each field on blur: a sync waits this long after the last qualifying save (SYNC-14.5). */
export const SYNC_AFTER_CONNECT_MS = 2000

/**
 * What decides which remote the active provider reaches and with which credentials: the active
 * provider and its own fields, nothing else (a device name, another provider's fields and the
 * Supabase bucket's neighbours never matter). Two configs with the same text reach the same remote
 * the same way.
 */
export function remoteFingerprint(config: ProviderConfig): string {
  switch (config.active) {
    case 'github': {
      const { repo, branch, token } = config.github
      return JSON.stringify(['github', repo.trim(), githubBranch(branch), token])
    }
    case 'supabase': {
      const { url, anonKey, bucket } = config.supabase
      return JSON.stringify(['supabase', url, anonKey, bucket])
    }
    case 's3': {
      const { endpoint, region, accessKeyId, secretKey, bucket, objectKey } = config.s3
      return JSON.stringify(['s3', endpoint, region, accessKeyId, secretKey, bucket, objectKey])
    }
    default:
      return JSON.stringify(['none'])
  }
}

/**
 * True when the active provider has every field a sync needs: GitHub a repository and a token (the
 * branch falls back to main), Supabase an address, a key and a bucket, S3 an endpoint, both keys, a
 * bucket and an object key (its region is optional). `buildBackend` makes a backend for an empty form too, so a backend existing says nothing.
 */
export function isProviderComplete(config: ProviderConfig): boolean {
  const filled = (...values: string[]) => values.every((v) => v.trim() !== '')
  switch (config.active) {
    case 'github':
      return filled(config.github.repo, config.github.token)
    case 'supabase':
      return filled(config.supabase.url, config.supabase.anonKey, config.supabase.bucket)
    case 's3':
      return filled(
        config.s3.endpoint,
        config.s3.accessKeyId,
        config.s3.secretKey,
        config.s3.bucket,
        config.s3.objectKey,
      )
    default:
      return false
  }
}

let timer: ReturnType<typeof setTimeout> | undefined

/**
 * Asks for the sync after a connection. `atOnce` (a confirmed QR scan) runs `run` now; otherwise
 * it runs `SYNC_AFTER_CONNECT_MS` after the last request, each newer request starting the wait
 * again. The timer lives here, not in the Settings page, so leaving Settings during the wait
 * still syncs. Never rejects.
 */
export function requestSyncAfterConnect(run: () => Promise<void>, atOnce: boolean): void {
  clearTimeout(timer)
  const start = () => {
    timer = undefined
    run().catch((e: unknown) => console.warn('The sync after connecting failed.', e))
  }
  if (atOnce) start()
  else timer = setTimeout(start, SYNC_AFTER_CONNECT_MS)
}

/** Drops a waiting request (tests). */
export function cancelSyncAfterConnect(): void {
  clearTimeout(timer)
  timer = undefined
}
