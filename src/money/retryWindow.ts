/**
 * How long a failed download is remembered before it is tried again: retrying
 * at once would stall every caller for up to a timeout behind a captive portal
 * (where the browser still reports being online), never retrying would keep
 * the rates of a flaky connection stale for the session. The browser's
 * `online` event forgets failures sooner (`forgetFailures`).
 */
export const RETRY_FAILED_FETCH_MS = 5 * 60_000
