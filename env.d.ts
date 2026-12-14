/// <reference types="vite/client" />
/// <reference types="vite-plugin-pwa/vue" />

/** The commit the build was made from (vite.config.ts `define`): the full hash, or "unknown". */
declare const __APP_COMMIT__: string
/** True when a local build's working tree had uncommitted changes. */
declare const __APP_COMMIT_DIRTY__: boolean
/** The build moment, an ISO 8601 UTC instant. */
declare const __APP_BUILT_AT__: string
