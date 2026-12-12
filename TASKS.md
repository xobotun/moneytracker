# Tasks

Single source of truth for what's built and what's still ahead. Synthesized from [REQUIREMENTS.md](REQUIREMENTS.md) and the plans under [docs/plans/](docs/plans/).

When a feature lands, move its bullet from **To Do** to **Done** with a one-line pointer to the plan or commit that delivered it.

**Pending housekeeping (Pavel, 2026-11-10; not done yet, wait for his go):** move **Done** into its own file (say `docs/DONE.md`) so this one stays the live queue. Done is about 49.5 KB of this file's 78 KB, and the whole file is read every time someone asks for the state of TASKS.

---

## Done

### Project scaffolding

- Vue 3 + TypeScript + Vite
- Tailwind CSS v4 (Vite plugin, CSS-first config)
- PrimeVue component library + PrimeIcons (Aura preset default; Material / Lara / Nora available)
- Pinia, Vue Router
- vite-plugin-pwa (installable, service worker, web manifest)
- oxlint + ESLint + Prettier
- Vitest + Vue Test Utils
- Playwright e2e scaffold (the one spec is still the create-vue default and fails; not run in CI — see To Do)
- GitHub Actions: lint + type-check + unit tests on PR
- GitHub Pages deploy on merge to `main` (build emits a `404.html` copy so deep links work)
- Plans: [2026-02-22-tech-stack-design](docs/plans/2026-02-22-tech-stack-design.md), [2026-02-27-project-scaffold](docs/plans/2026-02-27-project-scaffold.md)

### Navigation & layout

- Positionable nav (top / bottom / left / right / auto)
    - Responsive default: left sidebar on desktop (≥768px), top bar on mobile
- Collapsible sidebar
    - Modes: always collapsed, opens on hover, always expanded
    - Pin/unpin toggle button (resets on reload)
    - Chevron direction flips for right-positioned sidebar
- Components: `AppLayout`, `AppMenubar`, `AppSidebar`
- `useLayoutStore` (Pinia) — nav position, collapse mode, nav items, temporary toggle
- Settings page: theme preset switcher, dark mode toggle, nav position, sidebar mode, time format (System / 24-hour / 12-hour) and date format (System / ISO 8601 / Day first / Month first), applied app-wide: day headers, markers, row times, journey dates, sync times, DatePickers (`src/format/date.ts`, a reactive preference the layout store sets)
- One phone width on every page: below `md` (768 px, `MOBILE_BREAKPOINT`), where the nav switches too; no `sm:` classes (`src/__tests__/breakpoints.spec.ts`)
- Phone with the nav at the top: the top bar shows the page's title (from the route) and the page's actions; the page keeps its heading for screen readers only (`pageBar.ts`, `PageTitle`)
- Placeholder routed pages: Home, Page Two, About, Settings
- Plans: [2026-03-08-nav-position-design](docs/plans/2026-03-08-nav-position-design.md), [2026-03-08-nav-position-plan](docs/plans/2026-03-08-nav-position-plan.md)

### Persistence layer

- wa-sqlite (WASM SQLite) running client-side
- IDBBatchAtomicVFS — IndexedDB-backed persistence (the design originally targeted OPFS; IDB-backed VFS replaced it)
- Async WASM build + mutex for Asyncify safety (no concurrent ops on a single connection)
- No COOP/COEP headers needed: IDBBatchAtomicVFS does not require cross-origin isolation (`coi-serviceworker` was removed in `23c72f4`)
- `Database` class — `init`, `exec`, `run`, `transaction`, `close`, `isOpen`
- Versioned migration runner backed by a `migrations` table
- `001_settings` migration + `SettingsRepository`
- Layout store hydrates from SQLite on bootstrap (invalid stored values fall back to defaults) and persists across reloads; visual settings save optimistically and revert on failure
- `Database.init()` enables `PRAGMA foreign_keys = ON`
- Plans: [2026-03-15-persistence-layer-design](docs/plans/2026-03-15-persistence-layer-design.md), [2026-03-15-persistence-layer-plan](docs/plans/2026-03-15-persistence-layer-plan.md)

### Domain schema & repositories

- UUIDv7 helper (`src/db/uuid.ts`, branded `UUID` type)
- Value types
    - `MoneyAmount` — BigDecimal-style `value` + `scale` + `currency`
    - `LocalMoment` — offset-bearing ISO 8601 + IANA zone name
- Column mappers — Money, LocalMoment, JSON arrays, JSON objects, instants, UUIDs
- `002_domain_schema` migration creates six tables with hard FKs:
    - `locations` (since replaced by location tags, see "Tags and categories — data layer")
    - `tags` (natural string PK; since then short ids, see the same section)
    - `accounts`
    - `exchange_rates` (per-provider rows; id is a UUIDv5 of (date, base currency, provider), so one row per key and two devices' copies merge as one row)
    - `account_groupings` (membership: `accounts.grouping_id`, one group per account)
    - `transactions` — double-entry, nullable from/to legs for "Global Economy" income/spend
- Sync columns on every domain table: `created_at_utc`, `updated_at_utc`, `deleted_at_utc`
- Cash vs. non-cash is a property of the account (`accounts.is_cash`), not a flag on each transaction
- Soft-delete pattern; repos filter out deleted rows by default
- Repositories for all six entities (create / find / list / update / softDelete + entity-specific queries)
- Repositories wired into `src/db/init.ts`
- SQLite conventions promoted into [CLAUDE.md](CLAUDE.md)
- Plan: [2026-05-20-database-schema-plan](docs/plans/2026-05-20-database-schema-plan.md)

### Database sync — merge engine & orchestration core

The offline-testable core of database sync, with no real network or
serialization adapter yet (those are the next plan).

- `src/sync/` module — types, localStorage device id + last-known-remote-state,
  schema-version gate, FK-ordered table descriptors, generic row helpers
  (read / compare with byte-by-byte `Uint8Array` support / upsert via
  `INSERT … ON CONFLICT DO UPDATE`), delete-wins + latest-timestamp-wins
  conflict resolution
- Single-transaction full-database merge with parent-before-child ordering and
  rollback on FK violation
- `SyncProvider` + `DatabaseCodec` interfaces — later collapsed into the single
  `SyncBackend` interface (see the backends section)
- `syncOrchestrator` — pure `decideSync` scenario logic + `runSync` covering
  first-sync, identical-DB short-circuit, scenario 2.1 upload, scenario 2.2
  merge-and-CAS (lost races retried from scratch, at most 5 attempts with
  backoff), schema gate (`abort-app-outdated` when the
  remote is newer)
- In-memory fakes for unit tests (now `FakeSyncBackend` & co. in `src/sync/__tests__/fakes.ts`)
- 49 Vitest tests covering every algorithm branch (concurrent CAS re-merge,
  delete-wins-over-newer-edit, FK-violating rollback, conflict snapshot capture)
- Scenarios: [2026-05-22-database-sync-scenarios](docs/scenarios/2026-05-22-database-sync-scenarios.md)
- Plan: [2026-05-22-database-sync-plan](docs/plans/2026-05-22-database-sync-plan.md), commit `8687e17`

### Database sync — settings UI, identity, and provider credentials

The localStorage scaffolding, Settings UI, and `deviceName` identity from
the sync-settings design. The real `SyncProvider` and the app-launch
remote fetch are still ahead (see "External sync" below).

- `src/sync/localState/` directory — `storage.ts` (jsonStore / nullableJsonStore /
  stringStore with `moneytracker.sync.` key prefix; reads merge over a deep copy
  of the default, one level deep, and tolerate unreadable storage), `deviceName.ts` (UA-derived default + 8-char
  random hex suffix from `crypto.getRandomValues`), `remoteSnapshots.ts`
  (lastKnownRemoteState + lastFetchedRemoteSnapshot), `providerConfig.ts`
  (Supabase / S3-compatible / GitHub types + `EMPTY_PROVIDER_CONFIG`), plus
  a barrel `index.ts` preserving the existing import path
- `SyncMetadata.device` / `RemoteState.device` / `SyncDeps.deviceName` —
  renamed from the old UUIDv7 `deviceId`; merge logic unchanged because the
  field is opaque
- Backend registry in `src/db/init.ts` (`getSyncBackend` / `setSyncBackend` /
  `applyProviderConfig`; originally a `DatabaseCodec` slot) — reactive, rebuilt
  whenever the provider config is saved
- `useSyncSettings` composable + three new Divider sections in
  `SettingsView.vue` (This device, Sync status, Sync provider). Settings never
  triggers a network call — the remote row reads only from
  `lastFetchedRemoteSnapshot`
- 40 new Vitest tests covering each storage helper, the UA parser, the
  default-name suffix, snapshot round-trips, provider-config forward
  compatibility, and the composable's reactive behaviour
- Design: [2026-05-27-sync-settings-design](docs/plans/2026-05-27-sync-settings-design.md)
- Plan: [2026-05-28-sync-settings-plan](docs/plans/2026-05-28-sync-settings-plan.md)

### Database sync — GitHub-CSV and SQLite-blob backends

Both SyncBackend implementations, the unified interface, shared content
hashing, and a minimal "Sync now" trigger so the backends can be
exercised end-to-end.

- `SyncBackend` interface (`src/sync/SyncBackend.ts`) replaces the
  previous `SyncProvider` + `DatabaseCodec` seam; the orchestrator no
  longer sees how many files a backend stores.
- Shared content-based `hashDatabase` (`src/sync/hashDatabase.ts`) with
  a `WeakMap` cache keyed on `Database.mutationCounter`. Same logical DB
  yields the same hash across backends.
- `csvCodec` — PapaParse for serialisation, one bulk
  `INSERT … SELECT json_extract(…) FROM json_each(?)` per table on
  import (one Asyncify yield-point per table instead of one per row).
- `GitHubCsvBackend` — REST data API; CAS via `PATCH /git/refs` with
  `force: false`; base_tree preserves any unrelated files in the repo;
  bootstraps empty repos via `POST /git/refs`.
- `sqliteBlobCodec` — `VACUUM INTO` + MemoryVFS round-trip.
- `SqliteBlobBackend` with two transports: `SupabaseStorageTransport`
  (REST + If-Match) and `S3Transport` (aws4fetch sig v4, R2/B2/MinIO
  compatible).
- `backendFactory` wires `providerConfig` → `SyncBackend`; `init.ts`
  registers the backend at app launch.
- Settings UI: per-provider "Validate" button doing an auth-only ping;
  "Sync now" button with inline error display (`lastSyncError`
  localState slot).
- Design: [2026-05-28-sync-backends-design](docs/plans/2026-05-28-sync-backends-design.md)
- Plan: [2026-05-28-sync-backends-plan](docs/plans/2026-05-28-sync-backends-plan.md)

### Review fixes (2026-10-18, before the first live sync)

- Transactions sort by the real instant (`julianday`) with a caller-chosen
  mode — `transaction_at` or `effective` (date override, else
  `transaction_at`) — each backed by an expression index; `id` breaks ties
- `002`: CHECK that `date_override_local`/`_zone` are set together; semantic
  column comments
- `exchange_rates` ids are UUIDv5 of (date, base currency, provider)
- `Database.transaction(fn)` holds the connection lock for the whole unit;
  used by the sync merge, CSV import/export and the migration runner (an app
  write during a sync can no longer be rolled back with it)
- Sync: bounded retries with backoff; every request `no-store` + timeout;
  database-hash cache race fixed; "Sync now" reports an aborted sync
  (remote from a newer app) and shows a summary incl. conflicts; the backend
  follows provider changes without a reload; one sync at a time across
  page instances
- Startup survives unreadable/malformed sync settings; loaded settings no
  longer mutate shared defaults; hydrated layout settings are validated
- UI: real router links with active state, accessible names, `dvh`,
  dark-mode border, loading placeholder and a startup error screen with
  Reload; papaparse/aws4fetch load on demand
- Baseline: tests run on Node ≥ 25 (jsdom storage), committed
  `.oxlintrc.json`, CI type-check, a test that could never fail fixed,
  rollback / UUIDv7-ordering / constraint-specific tests added

### Accounts UI (list, edit, groups, reorder)

- `/accounts` page (nav item "Accounts"): groups as blocks holding their
  accounts, accounts in no group below them; colour + icon badge, currency
  and tags, an Edit button per row (label from `sm` up); empty state
- A group block's background is derived from the group colour, not picked:
  its hue at the neutral block's OKLCH lightness, one shade per theme
  (`groupTint.ts`; chroma lowered to fit sRGB near white/black)
- Create / edit dialog: name, currency (suggests codes in use, then ISO 4217,
  each with its symbol and name; searchable by code or name; custom codes
  like BTC allowed), icon (quick picks + the icon dialog: every pack icon,
  emoji, a word, a picture — see Icons), colour (presets + custom), free-form tags. New accounts
  start at a zero balance (no starting-balance field)
- `src/format/currency.ts`: `currencySymbol` / `currencyName` via `Intl` (the
  currency picker and the dialog); amounts themselves are written from the
  `currency_formats` table (see Currency formats)
- Delete with an inline confirmation; refused while live transactions use
  the account (a soft delete skips the FK check)
- Reorder mode (all grouping is behind it): add / edit / delete groups (name,
  icon, colour; deleting keeps its accounts, they move below the groups),
  reorder groups, reorder accounts and move them between groups. Drag and
  drop with a mouse (native, whole row) or a finger/pen (from the grip,
  `usePointerDrag`: the grip has `touch-action: none` so it never scrolls,
  the rest of the list still does; a 100 ms hold guards against brushes;
  auto-scroll near the edges) — onto an account, a group header, an empty
  group, or (a group) anywhere on another group's block. Native dragging is
  off where no fine pointer exists, so it cannot fight the finger drag.
  Up/down buttons for touch and keyboard — an account's arrows run through
  the whole page, crossing into the neighbouring group. Focus follows the
  moved row, moves are announced
- Schema (`002` edited in place; synced): `account_groupings.sort_order`;
  `accounts.grouping_id` (FK, NULL = no group) + `accounts.sort_order`
  (position within its group). New accounts append to their group;
  `AccountsRepository.arrange(groupingId, ids)` and a `grouping_id` change in
  `update()` place accounts, writing only rows whose place changed;
  `AccountGroupingsRepository.softDelete` re-homes the group's accounts in
  the same transaction. An account pointing at a deleted group (sync race)
  shows with the ungrouped ones
- `useAccountsStore` (Pinia, write-through: persist, then re-read): accounts,
  groups and the `sections` the page renders
- Account tags as tag chips (icon in colour, a nested one by its path,
  archived faint; the by-currency group chip is outlined). The dialog's tags
  field is `ChipsInput` with suggestions (live, active plain tags by name or
  other name; a picked tag is saved as that very tag); chips of existing tags
  show their icon, a new name stays plain

### Base currency setting

- Settings → Money → Base currency: default EUR, any code (ISO suggestions
  with symbol and name, or a custom one like BTC). Device-local like every
  setting: SQLite `settings` key `money.baseCurrency`, `useMoneySettingsStore`
  (write-through, hydrated at startup; an invalid stored value falls back to EUR)
- Shared `CurrencyInput` component and currency-code helpers
  (`currencyCodeError`, `normaliseCurrencyCode`, `currencySuggestions` in
  `src/format/currency.ts`), used by the account dialog too
- Used by the Accounts page: ≈ amounts and mixed-currency totals are shown
  in it (see "Account balances")
- Settings → Money → Partly-known totals (per device, `layout.boundStyle`):
  where ≥ / ≤ goes when some amounts of a total have no rate — "≥ −10.00€"
  (at least this much, the default), "≤ −10.00€" (the value's exact
  relation), "−≥10.00€" (after the minus); applied in `MoneyText`
  (`src/format/bound.ts`), so on the Transactions day headers and the
  Accounts page's totals alike

### Currency formats (Pavel, 2026-10-30)

- Every amount in the app is written from its currency's row in the synced
  `currency_formats` table (migration 005): placement (`10.50€`, `$10.50`),
  symbol, a no-break space or none (`CHF 10.50`), decimals, and units picked
  by size (`1.50 BTC`, `1 mBTC`, `100 sat`); the digits and separators follow
  the locale (`1.234,50€` in German), the minus comes first (U+2212). One
  row → string function, no per-currency branches (`formatMoney` /
  `formatApprox`, `src/format/currency.ts`)
- Seed: every ISO code the build's Intl knew on 2026-10-30, BTC (mBTC, sat)
  and a `'*'` default for custom codes (`DEMO 12.00`), frozen literals with
  fixed timestamps so every device's seed is identical; ids by
  `nameBasedId`. Synced like any domain table (`SYNC_TABLES`); a soft-deleted
  row falls back to `'*'`
- `useCurrencyFormatsStore` (write-through; loaded before the app mounts and
  after "Sync now"; the formatter reads its cache, `src/format/currencyFormats.ts`)
  with the override API `setFormat(code, patch)` / `resetFormat(code)`; no UI
- Design: §14 "Refresh (round 2)" of
  [docs/plans/2026-10-28-transactions-list-design.md](docs/plans/2026-10-28-transactions-list-design.md)

### Account balances (cache)

- `accounts.balance_value` / `balance_scale` cache each account's balance
  in its own currency, from its live transactions (incoming minus outgoing,
  exact across scales; legs in another currency are not its money). Display
  and totals only, never financial truth. `recalculateBalances`
  (`src/db/balances.ts`) rebuilds it: on every transaction create / update /
  delete (same database transaction, every account touched before and
  after), after every sync merge, and on demand. It never bumps
  `updated_at_utc`
- Sync: `DERIVED_COLUMNS` (`src/sync/syncColumns.ts`) — the merge comparison
  and the database hash skip the cache, and `mergeDatabases` rebuilds it in
  its transaction, so devices converge without false conflicts
- An account that transactions use cannot change its currency: the dialog
  shows it read-only (code, symbol, name, transaction count) instead of the
  picker; the store refuses it too
- Accounts page: each account shows its balance in its own currency, plus
  ≈ the base currency (smaller) when that is another. A group header shows
  its accounts' sum: natively when they share one currency (+ ≈ base when
  it is another), only ≈ base when mixed; the page total the same over all
  accounts. Currencies without a rate are named ("no AED, BTC → EUR rate",
  beside the amount or below it); a mixed total then sums the rest as a bound:
  "≥ €3,491" when every left-out balance is ≥ 0, "≤" when ≤ 0, no amount
  when they have both signs
- Yellow "Recalculate balances" button below the list (all accounts) and
  "Recalculate" next to Delete in the account dialog (that account); both
  say whether anything was off
- Conversions use today's applied exchange rates (see Exchange rates — phase 1)

### Exchange rates — phase 1

Per [docs/plans/2026-10-25-exchange-rates-decisions.md](docs/plans/2026-10-25-exchange-rates-decisions.md):

- Providers in code with a `priority` (`src/money/providers.ts`; equal = one
  level): `manual` 0, central banks 10 (phase 2), fawazahmed0 20,
  openexchangerates 30 (phase 3)
- Pure resolution rules (`src/money/resolveRate.ts`): per level a direct rate
  (either direction), else a cross through one currency (legs may come from
  two providers of the level), else the next level; newest rate on or before
  the day, up to 7 days back; `isFinal` / `isBetter` keep rows from
  downgrading
- fawazahmed0 provider: its EUR file only (the other bases are crosses), CDN
  then the Pages mirror, `latest` for today and yesterday (fetched past the
  browser cache: jsDelivr marks it cacheable for a week), a 30 s timeout per
  request, nothing before 2024-03-02, junk codes dropped
- `applied_rates` (synced): one row per (date, A < B), `rate` (NULL = none
  found), `provider` (`manual` = override, `p1+p2` = cross over two),
  `via`, `reference_date`; repository with `saveAuto` (never over a manual
  row), `setManual`, `removeManual`. Sync: rows devices compute alike are no
  conflict and no hash difference (`EQUALITY_IGNORED_COLUMNS`); a conflict
  goes to the higher `ROW_RANK` — manual > direct > cross > none
- `exchange_rates` is the device-local reference library (out of
  `SYNC_TABLES`; rides along unmerged in a SQLite-blob upload), with `save`
  (upsert), `listBetween`, `newestDate`
- `RateService` (`src/money/rateService.ts`): `ensure` resolves a day's pairs,
  fetching each provider day once per session (concurrent callers share the
  request, failures logged as "nothing there"), NULL rows for pairs nothing
  resolves; `refresh` fetches every provider's newest and re-resolves the last
  8 days' non-final rows; `isStale`
- `useRatesStore`: today's `RateTable`; the Accounts page asks for each
  account currency → base pair in the background and updates when rates
  arrive; "Refresh rates" button beside "Recalculate balances" with a status
  line (a refresh also resolves the pairs in use for the current day, so it
  works across midnight); the app refreshes at start when the newest rate is older than
  yesterday

### Exchange rates — phase 2 (app side)

- Central banks from the rates repo ([xobotun/exchange-rates](https://github.com/xobotun/exchange-rates),
  read from `raw.githubusercontent.com`): one provider per bank — `ecb` EUR,
  `nbg` GEL, `nbk` KZT, `cba` AMD, `cbr` RUB — on level 10, above
  fawazahmed0 (`src/money/providers/centralBanks.ts`). A bank asks for
  `latest` only for today (the repo's `latest` is already today's; every
  earlier day has its own file), nothing before 2019-12-24, and a day the
  repo does not hold yet (404) is nothing found. fawazahmed0 and the banks
  share one file reader (`providers/rateFile.ts`: no-store for `latest`, a
  30 s timeout)
- Provider levels and one rank formula live in `src/money/levels.ts`
  (constants only): `isBetter` and the sync conflict rule (`ROW_RANK`) both
  rank by it — manual, then level, then direct over cross, "none found" last —
  so a central bank's cross is never undone on sync by an aggregator's direct
  rate. The db layer takes `MANUAL_PROVIDER` from there
- Checked in the browser: today's pairs came from the banks in 6 requests
  (five `latest` files, plus fawazahmed0 for a code no bank knows); RUB from
  `cbr` directly, not NBK's cross; a refresh upgraded the previous day's
  fawazahmed0 rows to bank rates
- Backfill from the year files, done on the `budgets` branch (budgets step 1 plan, Task 6):
  `RateService.ensureMany` (`src/money/rateService.ts`) downloads the year files of
  the providers that have a `fetchYear` (the central banks, `providers/centralBanks.ts`)
  once per session, so many days resolve without a day file each; a failed year file
  falls back to the day files. `RateHistory` (`src/money/rateHistory.ts`) builds each
  day's `RateTable` from one list of applied rates, read with
  `AppliedRatesRepository.listAll()`


---

### Tags and categories — data layer

- Decided in [docs/plans/2026-10-26-category-vs-tag-decisions.md](docs/plans/2026-10-26-category-vs-tag-decisions.md), built per [docs/plans/2026-10-26-tags-and-categories-plan.md](docs/plans/2026-10-26-tags-and-categories-plan.md)
- One `tags` table for five kinds (category, merchant, location, journey, tag) with short ids, a hierarchy within each kind (no loops), synonyms, merging into another tag (details asked on conflict: `detailConflicts` / `MergeConflictError`), soft delete and restore, duplicates listed; side tables `location_details` (address, coordinates, merchant, nearest-location query), `merchant_details` (default category), `journey_details` (dates; derived ones cover child journeys). Journeys are REQUIREMENTS' named time periods (vacations, rental stays) usable as aggregation intervals. The `locations` table is gone
- Short ids (12 base-62 characters) for tags, accounts and account groups; accounts reference plain tags by id (`useTagsStore`)
- Transactions: category parts as JSON (`categories`, at least one, adding up exactly to both totals), merchant / location / journey ids, plain-tag ids (`transactionRules.ts`)
- Split calculator for the form: `src/money/split.ts` (typed vs. derived parts, the spec's worked example)
- Sync: deferred FKs for self-referencing tags; `repairTags` after every merge (merge cycles, redirects, categories in use, lifts, parent loops); exact ties broken by row content, the same on every device; two-device convergence tests and sync corner-case tests (`src/sync/__tests__/cornerCases/`)

### Sync — change detection

- Which side changed a row is told by per-row base hashes, not timestamps (`src/sync/syncBase.ts`, `changeDetection.ts`); the cutoff stays as the fallback when there is no base. Decision and as-built notes: [docs/plans/2026-10-26-sync-change-detection.md](docs/plans/2026-10-26-sync-change-detection.md)

### Tags page

- Design: [docs/plans/2026-10-27-tags-page-design.md](docs/plans/2026-10-27-tags-page-design.md), plan: [docs/plans/2026-10-27-tags-page-plan.md](docs/plans/2026-10-27-tags-page-plan.md)
- `/tags` (nav item "Tags"): a tab per kind, kept in the URL (`?kind=merchant`); each a tree sorted by name with collapsible branches, a filter over every name, other names in fainter text, Add (a child) and Edit per row, duplicates outlined and explained (merged by hand), "Show deleted" with Restore. A merchant row shows its default category, a location row its merchant (not a link). Parent loops and dead parents that sync leaves show at the top level (`src/tags/tree.ts`)
- Edit dialog for every kind: name, parent (by path, never its own subtree), other names, description, colour and icon (an inherited look shows as derived, with a reset), a location's address, position ("Use my position") and merchant, a merchant's default category, a journey's dates (derived from its transactions and sub-journeys until typed). Saved in one transaction (`TagsRepository.save`): a refused rename no longer leaves a tag moved. Delete confirms with the use count; a category in use goes to merge
- Merge dialog: target of the same kind, what moves, and an answer per differing detail (keep one or type another). A merge now fills the target's empty detail with the source's link to a deleted tag
- `tags.retired_names`: removing a merged name stops it finding the tag (the merged tag's own row still holds it, and edits to a tombstone never sync); a merge carries the list on (`src/tags/otherNames.ts`)
- Plain tags can be nested now, so an account keeps its tags by id when saved and a typed name finds a tag at any level (`resolvePlainTags`)
- Rows: the linked tag (a merchant's default category, a location's merchant) sits in a chip after the name; other names and the description go on a second, fainter line
- Slim or detailed rows, chosen per device (layout setting `layout.tagRows`, a selector beside the filter): slim keeps a row to one line (the chip from sm, other names and description from md up); detailed shows everything, wrapped, plus a location's address or coordinates, radius and matching, or a journey's dates (derived ones fainter). The tags store reads every details row in one go (`TagDetailsRepository.detailsByTag`)
- A location is a circle: `location_details.radius_metres` (whole metres, 10 m by default). `nearestLocations` measures to the circle's edge, 0 inside it. The dialog edits the radius; a merge asks about a differing one
- Map picking in the location dialog: Leaflet with OpenStreetMap tiles, loaded only when the map is shown (`LocationMap.vue`). A click or a drag sets the position, the radius shows as a circle; the map opens on the location, else on its nearest placed ancestor, else the world
- Automatic matching flags, on by default: `location_details.auto_match` (off: never filled in by itself, still offered nearby; `nearestLocations` returns it flagged) and `merchant_details.auto_match` (off: imported lines naming the merchant are not matched by themselves, once import exists). A checkbox in the dialog, "not matched automatically" on a detailed row; a merge asks which flag to keep
- Map view on the Locations tab (a third option, Map, beside Slim and Detailed; layout setting `layout.locationsView`, per device): every placed location the filter lets through, as a circle of its radius in its colour (dashed when not matched automatically) with its icon at the centre; a tap or Enter on an icon opens its edit dialog; a tap on a cluster zooms in, or, when no zoom could split it, lists its locations to pick one; a count of those without a position. Fits all on first show, then keeps the view across edits and filtering. Built for 1,000 locations: circles on one canvas, icons in Leaflet.markercluster, bulk redraws (`LocationsMap.vue`, `src/tags/locationsMap.ts`); both maps share `osm.ts` (lazy Leaflet, OSM tiles, dark tiles)

### Icons

- Design: [docs/plans/2026-10-28-icons-design.md](docs/plans/2026-10-28-icons-design.md) (steps 1 and 2 built, see "As built")
- An icon is a typed JSON value in the `icon` columns of tags, accounts and groups: a pack icon, an emoji or an image; one from a newer app is kept verbatim and draws as the default icon (`src/icons/`)
- Synced `images` table (UUIDv5 of the content, rows never change; WebP, PNG where a browser cannot write WebP, or SVG), `ImagesRepository` (a word's `source` stored with sorted keys), `useImagesStore` (data URLs on demand)
- One badge for every kind (`IconBadge.vue`; `badgeElement.ts` for the map pins): rows, chips, picker options, dialogs, the Accounts page, the map and its pick list
- The icon dialog (`IconDialog.vue`, opened from the "all icons" tile of `IconPicker`; full screen on a phone) with four tabs, opening on the current icon's: Icons (every installed pack, searchable), Emoji (emoji-picker-element, loaded when the tab opens; its data bundled and precached), Text (a word in a system font, bold or not, its own text and background colours with Resets, previewed at badge sizes; `wordSvg.ts`), Image (a file: SVG cleaned with DOMPurify and kept vector, a warning over 100 KB, refused over 1 MB; raster scaled to fit 256 × 256; `upload.ts`, `svgClean.ts`, `raster.ts`)

### Archive (ideas, must-haves 1 and 2)

- Synced `tags.archived_at_utc` and `accounts.archived_at_utc` (NULL = active; `002` edited in place). `archive` / `unarchive` in `TagsRepository` and `AccountsRepository`: live rows only, stamp `updated_at_utc`, a repeat changes nothing. A sync test covers both backends and a transaction recorded offline with an archived category and account (`cornerCases/archive.spec.ts`)
- **A tag**: still live — on its transactions and accounts, in reports, found by name (typing it on an account reuses it), its names taken, a parent, a merge source or target (a merged-into tag stays archived). Not offered: `tagOptions` leaves it out (the "Under" picker, merchant and default-category pickers, the merge target), the map leaves it out, `nearestLocations` never matches it (a closed shop). A picker that already holds one shows "<name> (archived)" (`heldOption`, like "(deleted)")
- Tags page: archived tags leave the tree, except as the faint parent of active ones, marked "Archived"; "Show archived <kind> (N)" per tab lists them all, faint and marked; the filter and the map follow it ("Every merchant is archived." when nothing else is left). Edit dialog: Archive (or Unarchive) in the footer, no confirmation, closes the dialog; an archived tag's dialog says "Archived on <date>: no longer offered in pickers."
- **An account**: out of its group's block, the page and group totals and reorder mode; listed in a collapsed "Archived accounts (N)" section at the bottom with each balance and the section's own total. It keeps its group and place, so unarchiving puts it back. Account dialog: Archive / Unarchive next to Delete; one that still holds money asks first, inline ("It still holds €12.50. Archive it anyway?", from the cached balance: rows still to come are money it still holds, so it asks whatever the Balances setting shows, and adds "(rows still to come included)" while the page leaves them out). Store: `active`, `archived`, `archive`, `unarchive`

### Places, journeys, renames and link dropdowns (ideas: must-haves 5, 7 reworked, 8; nice-to-haves 4, 6)

- **The most specific place wins**: `nearestLocations` ranks the circles that contain the position by radius, smallest first (equal radii: the nearer centre), then the others by distance to their edge; ties by name, then id, as plain text
- **Journey currency**: synced `journey_details.currency` (NULL = inherited down the tree like the look, `src/tags/journeys.ts`; free-form code, stored upper-cased). Dialog field (inherited faint, with Reset); "in GEL" on detailed rows; a merge asks about it
- **Journey dates in one query**: `allJourneyDates` (one recursive CTE, same rules as `journeyDates`), held by the tags store. The Journeys tab sorts siblings by start, newest first, undated ones on top
- **Current journey**: the deepest live, active journey under way today (see the next bullet; then the later start, the later end, the name), shown at the top of the Journeys tab with "Continue journey": the new-journey dialog next to it, starting today, with a note of what saving does. `TagsRepository.continueJourney` (one transaction): a top-level current journey first goes under a new parent named after its months ("Jul–Oct 2026", " (2)" when taken) with its look and currency; its end becomes today; the new journey goes beside it
- **Open journeys, "End journey"**: a typed start with no typed end stays current until an end is typed (its last transaction no longer ends it); a typed end is the day it ended, current only before it; derived-only dates keep their last day (`currentJourney`). "End journey" beside "Continue journey" types today as the end, no confirmation (`TagsRepository.endJourney`); the bar moves on to the next journey under way, if any
- **Rename keeps the old name**: "Keep “Tinkoff” as another name", ticked unless `looksLikeTypoFix` (Damerau–Levenshtein ≤ 2 ignoring case, both names ≥ 3 characters)
- **Link dropdowns** (built beside matching a merchant's names as text, which the Places filter also does since part 2's Task A5, TAGS-11.9): "Merchant" on the Locations tab (Any / No merchant / each), "Category" on the Merchants tab (Any / No default category / each, sub-categories included); list and map, combined with the text filter, reset per tab (`linkFilter`)
- `ChipsInput.vue`: text left typed in a chips field becomes a chip on blur and on save (the tag dialog's other names)

### Hide amounts and Show by currency (ideas: nice-to-haves 8, 9; merged in `cc546a7`)

- **Hide amounts**: a device setting in Settings; every read-only money amount goes through one component (`MoneyText.vue`), blurred while the setting is on until tapped (until leaving the page)
- **"Show by currency" on the Accounts page**: a temporary toggle (eye icon, not kept when leaving the page) that groups accounts by currency, cash and bank counted separately but side by side, each row keeping its group's name (`AccountsByCurrency.vue`, `byCurrency.ts`)

### Transactions list (read-only)

- Design: [docs/plans/2026-10-28-transactions-list-design.md](docs/plans/2026-10-28-transactions-list-design.md) (see "As built"), plan: [docs/plans/2026-10-28-transactions-list-plan.md](docs/plans/2026-10-28-transactions-list-plan.md)
- `/transactions` (nav item "Transactions", first): newest day first, days after today (future dates, date overrides) folded into the Later bar above Today (see the refresh below); endless scroll in pages of 50 rows, each page read to the end of its last day (`TransactionsRepository.listPage`, a keyset cursor, migration `004` list indexes). Rows sit under their date override; with one account, under the day they happened, in `transaction_at` order, matching the bank's statement
- Full rows (badge, time at the place, merchant · location, description and account, category / journey / tag chips, the amount from the account and the amount paid, each over ≈ the base currency) and compact rows (one line, Pavel's neighbour rule); per device (`layout.transactionRows`). Override markers ("paid 28 Oct" / "accounted for 1 Nov"), rows not yet happened at 85 %, derived ≈ amounts with the rate's date on hover
- Day headers: spent and earned in the base currency, a bound and the missing currency when a rate is missing (`src/transactions/dayTotals.ts`); rates for the days shown are resolved in the background, never for a day after today, and redraw only their own day (`useDayRates`)
- One account: its running balance after each row, over all its live transactions whatever the other filters (`src/transactions/runningBalance.ts`), equal to the cached balance for the newest row
- Filters kept in the URL (`account`, `category`, `merchant`, `location`, `journey`, `tag`, `q`; `src/transactions/filter.ts`): any number of accounts (archived ones marked; exactly one is a statement) and of tags per kind, each with its sub-tags (categories add up only their parts in the headers; see 7K below), search over descriptions and tag names folding case beyond ASCII; chips, Clear filters. Jump to a date (no filter since 7J, see below) with Back to today
- Hide amounts covers every amount on the page; read-only, no row is clickable
- Dev builds: Settings → Developer → "Add demo transactions" (about 300 over three months, every case of the design; `src/transactions/demoData.ts`, a dynamic import)
- App shell: only the content (`<main>`) scrolls, the navigation stays put; the Transactions toolbar and the Tags tabs and filter row are pinned, and a control reached with Tab is scrolled clear of them (`usePinnedHeader`); the bottom bar's menu opens upwards
- Refresh, round 2 (Pavel's change plan, 2026-10-30; design §14 "Refresh (round 2)"):
    - Top-bar title and actions: "Transactions" at the left of the one pinned toolbar row on the PC; on a phone with the nav at the top, the title and search, Filter and Hide amounts in the app's top bar. Phone search behind an icon button (stays open while a search is active; Close gives the focus back); the density switch in the Filter panel on the phone; one sideways-scrolling chip row with the selected account's balance beside its chip; Back to today pinned
    - Hide amounts toggle on the page (icon on the phone, labelled on the PC, `aria-pressed`), the same per-device setting as Settings
    - Sticky day headers named "Today" / "Yesterday", totals labelled "spent" / "earned"; with one account, the day's flow ("out" / "in", transfers included) and "end", the account's true end-of-day balance
    - Later bar: days after today folded into "Later · N entries" above Today, closed by default, remembered per device; closed, the list opens at its top, open, at Today; folding keeps the bar in place
    - Full rows: the time on line 2 (phone) or in its own column (PC); phone amounts stacked in one column; PC amounts in labelled columns "From account", "Paid", "Balance" (`columns.ts`); category chips lead with the leaf
    - Statement mode on phones: the running balance in both densities ("= …"); on the PC a pinned statement header (account, "Statement · rows on the day they happened · balance after each row", balance now)
    - PC columns in compact mode too (category and tags, account, amount, ≈ base, balance), a time column on every device, rows ≥ 44 px on phones, the neighbour rule drawn as a line; switching density keeps the first visible row in place
    - Minus sign: negative amounts and balances print "−" (U+2212) everywhere, the Accounts page included
    - Demo data: fixed showcase rows in every batch of 60 or more (the Settings button adds 300): an eight-digit KZT balance paying in GEL, the EUR card abroad, a date override inside the visible days, a row later today, a custom currency `DEMO` without a rate, BTC in each unit

### Pavel's answers on the refresh (2026-10-30)

- "balance now" (the phone's account chip, the PC statement header) stays the balance after today's last row; it shows only once its own account's balances have loaded (`endsFor`), never zero before a load or the previous account's figure (by default; see the Balances setting below)
- A transfer's second amount keeps the "Paid" label (PC) / "paid" (phone)
- Transfer amounts are in normal text; grey and faded text stays for rows not yet happened and for approximate (≈) amounts
- The "Before merging" Safari/iOS focus item and the "Chrome draws its own clear button inside the open phone search field" follow-up were closed by the final fix wave (`172b964`)
- **Balances setting** (Settings → Money → Balances, per device, default "Up to today"): every balance shown as the account's balance leaves out the rows dated after today, or counts them with "Including later rows" (a peek at where it is heading) — the Accounts page (each account, group, page, archived and by-currency totals) through the accounts store's `shownBalance` (the cache minus `sumsAfter(today)`), and "balance now" (the cached balance with later rows). The cache keeps counting every row; "today" moves at midnight and when the page is shown again. The account dialog's archive guard and Recalculate message keep the cached balance. The statement header and the phone chip now show at once; only their balance waits for its figure
- **Group neighbouring transactions** (7H, Settings → Visual, per device, default "Compact rows only"): "Always" / "Compact rows only" / "Full rows only" / "Never" decides which rows apply the neighbour rule. A full-row continuation shows its description as the title with a thin rail in place of the icon and its chips for screen readers only; time and amounts stay. Under "Never" compact rows show their normal text, no rail or dimming
- **Future transactions** (7I): the Later bar is renamed "Future transactions · N", and the bar with the days after today (when unfolded) sits in one rounded block on the app's hover background, down to Today; the sticky headers of those days take it too, the bar keeps a visible hover (darker border)
- **Jump to a date moves the list** (7J): picking a day moves the same list (filters kept) so that day, or the nearest earlier one with rows (else the oldest), sits right under the pinned area, with the page above it loaded; scrolling up loads the newer days a page at a time, the row in view held in place, up to today and the future block (`listPage` with an `after` cursor, `useTransactionList.loadNewer` / `atTop`). No chip, not counted; every filter change, Clear filters included, ended it and reopened at today until 7N (below). "Back to today" shows for as long as the list is moved, also after scrolling up to today (no button coming and going in the pinned area); the day stays in the URL as `at` (an old `date` parameter is dropped); picking today or later reopens at today
- **One filter per tag kind, several values each, and several accounts** (7K): the Filter panel holds Account, Category, Merchant, Location, Journey and Tag, each a multi-select (tags in their tree, indented, searchable by path, archived ones marked; accounts in their groups, archived last). Any pick within the accounts or one kind will do, every kind with a pick must match: (category A or B) and (journey J); sub-tags included, a split matching through one part. One chip per account and tag ("Account: Revolut EUR", "Category: Food › Groceries" from `md` up; the name alone on a phone), each removing its own value; the Filter button counts them all. URL: one comma-separated parameter per kind (`?category=a1,b2&journey=c3`), each id put right on opening (merged → live tag, a tag under its own kind — old `?tag=` links keep working —, deleted or unknown dropped, duplicates collapsed). Exactly one account is the statement (order, balances, `end`, header, Balance column; `statementAccountId`); two or more show the usual list
- **Picking a date closes the Filter panel** (7L, Pavel: "the list flashes and then returns back … after I close the filter submenu, it jumps exactly to where it needs"): a day picked in Jump to a date's calendar closes the panel and moves the list straight to the day in one render (it no longer reloads behind the open panel at the old offset); Back to today appears with the moved list, not a frame before it; the focus goes to the Filter button. A typed day moves the list on Enter or a tap outside the panel; Escape drops it. A day picked after an account or tag pick in the same panel visit moves the list once, to the day (not to today first). Account and tag picks keep the panel open as before
- **Grouped full rows follow the first row's look** (7L, Pavel): with grouping on, rows group only when they share every kind of tag — categories, plain tags, merchant, location and journey (compact rows too; controller ruling) —; a full-row continuation shows its description where the group's first row shows its own — in line 2 (muted, smaller, no title) after a merchant, place, transfer or category title, as its title after a description title — and leaves out the account when the whole group is on one; the rail runs down the icon column's right edge; a continuation sits 12 px below the row above instead of 16 (75 %, no rule between them). Compact rows unchanged
- **A filter change keeps the day on screen** (7N, Pavel: "remember the current date on the screen before updating the list … all the time I spent scrolling down, was lost"): the search, an account or tag picked, a chip removed or Clear filters opens the new list at the day of the first row in view, or the nearest earlier day it has, as a jump (`?at=`, Back to today), instead of at today; from today's position (today or a later day on screen, or the top of the list) it opens at today as before. Today's position is told by the row at the top edge, so today's row nudged under its stuck header still counts; a change made while a move (a jump, Back to today) is still loading opens where the move goes. The Filter panel takes the day as it opens (on a phone with Filter in the top bar, again as the list is scrolled before the first pick); typing on, or a filter tried and taken back, opens at the same day until the list is scrolled to another (`readerPlace`); a list with nothing matching keeps its day, so Clear filters goes back there. Replaces 7J's "every filter change reopens at today"

### Follow-ups from the TASKS review (2026-10-28)

- `accounts.location_id` dropped: no account needs a location (`002` edited in place; reset local IndexedDB), `833d055`
- Tags page: the content is the open tab's panel (`role="tabpanel"`, linked to its tab both ways); the icon dialog already had panels, `f83576b`
- Saving a tag applies only the other names the user changed since the dialog opened (`OtherNamesEdit`), so names merged or synced in meanwhile survive and an unchanged save writes nothing, `a01f3b4`
- Rates, `53bbe76`:
    - Stored rates show at once and each pair updates as it resolves. While today has no rate, a pair shows its newest earlier one (`RateTable.fromApplied` over `AppliedRatesRepository.listNewestRates`; display only, never stored as today's)
    - Offline: nothing is downloaded and nothing is remembered as missing. "Refresh rates" says the device is offline. A failed download is retried after 5 minutes, or at once on the browser's `online` event, which also refreshes stale rates or resolves the pairs on screen again (one listener per page load)
    - One download per provider file: `latest` serves today and yesterday together. A day already in the library is not downloaded again, and `refresh` resolves settled days (before yesterday) from the library only

### Transaction dialog

- Design: [docs/plans/2026-11-01-transaction-dialog-design.md](docs/plans/2026-11-01-transaction-dialog-design.md) (see "As built", §12), with its [UX changes](docs/plans/2026-11-01-transaction-dialog-ux-changes.md); plan: [docs/plans/2026-11-01-transaction-dialog-plan.md](docs/plans/2026-11-01-transaction-dialog-plan.md)
- Add, edit and delete one transaction on the Transactions page, on a phone-sized screen and by keyboard, light and dark:
    - an expense, an income or a transfer, in one or two currencies;
    - a split over categories;
    - the place from the position, and a journey;
    - new tags typed by name.
- **Layouts**: full screen on the phone (2a: Save full width at the bottom, a row of chips for When, Place, Journey, Tags, Note and Accounted for…); every field open on the PC (2d), hung from a fixed top
- **Opening it**: the app opens on Transactions (`/` leads there; Home left the navigation). Ways in: the phone's floating button, the PC's Add (key N), a tap or click on a row, and the URL (`?new=expense|income|transfer`, `?edit=<id>`)
    - Back closes the dialog, asking "Discard your changes?" first when anything was typed; a reload reopens it
    - The manifest has an Android shortcut, "New expense"
- **Typed and derived values** (new transactions only; the draft model in `src/transactions/draft.ts`, `draftSplit.ts`): the account (the statement's, else the last one used on this device), "now", the place, merchant and category from the position, the second amount from the day's applied rate, and the journey and its currency while On a journey is on
    - They look faint, name their source and follow it until typed; a reset brings one back
    - A late rate or position fills only what is still derived
    - An edit opens exactly as saved, and nothing in it derives
- **Saving**: Save is never disabled. A refusal says why under the field and right above Save, and moves the focus there
    - One write creates the dialog's new tags with the transaction (`TransactionsRepository.create` / `update`); Cancel creates nothing
    - A new place takes the position, 10 m and the merchant; a new merchant takes the category
    - The list keeps the reader's place; at today's opening position it shows the new row
- **Delete and Undo**: Delete asks in the footer. A toast then offers Undo for 10 seconds (Ctrl/⌘ + Z on the PC), and `restore` brings the row back as an edit that syncs
- **Per-device settings**: Amount keyboard (Settings → Money: Number pad or Full keyboard), the last-used accounts, journeys already offered, and "On this journey on this device" (on the Journeys tab; Continue journey turns it on). Each journey under way is offered once ("Lisbon is under way. Join it on this device?")
- **Typed dates**: the dialog's dates go into a plain field (`DateInput`: ISO 8601, a calendar in a popover), and times into `TimeInput`, which follows the clock preference
- **Tab order** (fixed after the browser check): the pickers' dropdown Buttons left the PC's tab order where the focus already lists the options, and the currency's got a name
- **Format guide** (Pavel, 2026-11-02): every money field shows a faint `000.00€` / `$000.00` from its currency's row in place of a placeholder, completed as digits are typed (`50` → `.00€`, `123.4` → `0€`); `formatGuide` in `src/transactions/amountGuide.ts`

### Balance corrections (Pavel, 2026-11-29; ideas, must-have 4)

- Design: [docs/plans/2026-11-29-balance-corrections-design.md](docs/plans/2026-11-29-balance-corrections-design.md), built on branch `corrections`. Pavel: "I want to type in how much I have." A correction sets an account's balance to a typed amount at a moment; the difference from the app's balance just before it is derived, never stored
- **Data**: synced `balance_corrections` (migration 009; account, amount in the account's currency, a civil moment, a note), after `accounts` in `SYNC_TABLES`. `BalanceCorrectionsRepository` (create, update, delete, restore, list, count), each write rebuilding the account's balance in the same database transaction
- **Balances**: the cache is the last live correction's amount plus the legs after it, in the statement's order (the day at the place, the instant; at the same moment the transactions come first, corrections go by id). `sumsAfter` counts a correction dated after the day ("Up to today" leaves it out until its day). The statement's running balance and `end` follow it (`accountLegs` lists corrections; `walkBalances`, `balanceBefore`); a parity test holds the cache to the walk
- **Not spending, income or savings**: budgets, their counts, the aggregation rules and the day header's spent and earned never read the table; a statement's out and in leave it out
- **Transactions list**: a row of its own among the transactions, never under a category or tag filter, and under a search when its note matches: "Balance correction", the difference faint in the amount column, the amount typed in a statement's Balance column or as "set to …" on its line; a click edits it
- **Entering**: "Correct" on each account row of the Accounts page (archived ones too), "Correct balance" beside a statement's balance now (the phone: "Correct" beside the account chip's balance). The dialog takes "I have" (below zero too, for an overdraft: a minus, or "±" beside the field), the day and time (now, faint, until typed) and a note, and shows the app's balance then and the difference; an edit keeps its zone and offers Delete, then Undo in the page's toast
- **Accounts**: one a live correction uses cannot be deleted, and its currency is locked, as with transactions
- **For the import**: `TransactionsRepository.convertIncomeToCorrection(id, balance?)` turns a starting income into a correction of its own amount (or `balance`) at its moment, in one database transaction
- **Import's side** (import page task P13, merged on `import`, 2026-12-03): after an Import the result's possible starting income gets "Turn into a correction", which calls `convertIncomeToCorrection` with the income's own amount and then checks the balances again (`recheckBalances`)
- Not built: a "checked on" marker, a warning for two corrections close together, a report line for corrections

## To Do

### Testing: stories, rule IDs, journeys (Pavel, 2026-12-09; docs/plans/2026-12-09-testing-design.md)

- Phase 1, asked for by Pavel: the user-story catalogue in `docs/stories/` — done and merged 2026-12-09.
- Phase 2, done 2026-12-10 under Pavel's "continue until 7d period is 60% used" (not an explicit approval of phase 2): the catalogue compared with the tests and the code, `docs/stories/coverage/`; open points triaged.
- Proposed in design §5 (not approved at the time); built by the stories build, all merged 2026-12-10, the last at 5129d0b, except the last two lines:
  - rule IDs in test names, and a generated rule-to-test matrix. Done, stories build: Task T2 (9c8bad0, the one parser and `npm run stories:coverage`), Task G1 (a167328, the ACCT and TZ tests outside the import) and Task G2 (0e76559, those of the import);
  - journey tests that drive pages over a real database. Done, stories build: Task J1 (f1f458e, the helper `src/test-utils/journey.ts` and the accounts journeys) and Task J2 (07905ac, the cross-zone journeys, the waits on real time);
  - the gate's `behaviour` step (`scripts/check-behaviour-change.mjs`) wants a `Behaviour-change:` line for each tagged test a branch changes; `scripts/merge-task.sh --trailer` repeats. Done, stories build, Task T3 (merged ec84291, 2026-12-10), with R1's fixes (65939b3);
  - a small Playwright suite at 390 and 1440 px with screenshot baselines. Done, stories build: Task P1 (b3eead4, the config, helpers, first journeys and baselines) and Task P2 (88dd956, the journeys of the unknown address and one sync at a time); not in the gate or CI;
  - the `ux-consistency-review` skill reading the catalogue as its yardstick: not built;
  - one shared component per UI pattern, with a static check: not built.

- Fixes found by phase 2 (2026-12-10; each line names its rule in `docs/stories/`, its coverage file in `docs/stories/coverage/` has `file:line`; "call" = Claude's call, stands unless Pavel objects):
  - Built by the stories build, [docs/plans/2026-12-10-stories-build-plan.md](docs/plans/2026-12-10-stories-build-plan.md): each line below that names its task. The build also fixes APP-01.11, APP-08.5 (Task F1) and TXLIST-11.7 (Task F4) of "Known defects / open decisions".
  - Data:
    - STAGE-06.9: a kept edit on a line another line now shows in place of (a pending line's completed line, a copy after Remove file) makes that line wait: Keep mine or Update it. Done, stories build, Task F8.
    - ACCT-04.2: the accounts store refuses a currency change only when transactions exist, not when only corrections do. Done, stories build, Task F2.
    - SYNC-02.4: duplicate device names are not refused. Done, stories build, Task F5.
    - SYNC-12.6: Supabase/S3 write the blob before the compare-and-swap. Not in the stories build: postponed until Supabase or S3 is used ("Known sync defects, postponed").
    - STAGE-16.10 (call): a failed Import that wrote batches offers its Undo beside its error, "Imported N of M lines". Done, stories build, Task F8.
  - Numbers:
    - MATCH-14.5: archived categories and merchants still drive import guesses. Done, stories build, Task F10.
    - GAUGE-02.7 (call, ruled 2026-12-10 "I11 revised" and on the F6 review): changing a category's income flag lists the budgets whose closed periods change and asks "rewrite history" typed (no keep history); with a move in the same save, Keep history only when the flag changes no closed period where the tag is. Done, stories build, Task F6.
    - PERIOD-13.5 (a call, answered by Pavel 2026-12-10, option A): a restart after an early salary and where what was saved for the payday lands. Done, part 2, Task A2 (1cf6629): a choice made from a restart's period is marked with that restart (`from_restart` in the budget history) and stays put.
    - TXLIST-07.8 (call): a split's category chip shows the sum of the parts in the picked category, like the day header. Done, stories build, Task F4.
    - PILE-07.4 (call): warn when a move is larger than what the giving side holds. Done, stories build, Task F7; the final review then fixed the note to compare with what the giving period's gauge shows as available (merge 5129d0b).
    - Minor: GAUGE-12.1 (group total for budgets with no named period), GAUGE-17.3 (a missing rate shrinks the suggestion's sample). Done, stories build, Task F6.
  - Flow:
    - APP-02.2: an unknown path shows an empty page. Done, stories build, Task F1.
    - SYNC-03.2: "one sync at a time" holds only within one tab. Done, stories build, Task F5.
    - SYNC-01.11: blocked storage on a first visit stops the Settings page from rendering. Done, stories build, Task F5.
    - SYNC-02.2: an emptied device name becomes a new random name after a reload. Done, stories build, Task F5.
    - TXLIST-17.4: rows a sync brings in do not appear on an open Transactions page. Done, stories build, Task F11.
    - TZ-04.7: the Journeys tab's current-journey bar is not re-read at midnight. Done, stories build, Task F1.
    - RATES-08.4: the Transactions list never retries a failed rate download while open; the Accounts page retries on reconnect. Done, stories build, Task F4.
    - PILE-08.10 (call): no Spread when the budget has no later period. Done, stories build, Task F7.
    - STMT-05.8 (call, follows Pavel's CSV answer): a PDF or savings row missing only an optional field is named as unreadable while the rest is read. Done, stories build, Task F9.
    - MATCH-14.11 (call): examples respect a merchant's automatic matching being off. Done, stories build, Task F10.
    - SYNC-01.13, SYNC-10.3/10.4, SYNC-06.8 (calls): the unmasked-lines note under every provider; the sync summary says when a sync ran without a base, when the remote went back in history, and which edit lost a conflict. SYNC-01.13: done, stories build, Task F5. SYNC-10.3, SYNC-10.4 and SYNC-06.8: parked with the sync history page (below).
  - Test setup (built by the stories build, Task T1, 0cfb81b: the `TZ` pin in `vitest.config.ts` and `scripts/test-zones.mjs`): the unit suite ran in the machine's zone. Under Asia/Tbilisi, America/New_York and Pacific/Kiritimati, 5 tests that assume Berlin fail; no app bug showed. Pin `TZ` for the suite, make those tests choose their "other" zone per run, and add a run of the zone-sensitive specs under several zones. TZ coverage lists the cross-zone cases with no test. Done, stories build: Task T1 (the pin, the six tests the night's runs showed, `test:zones`), Task J2 (the cross-zone journeys).
  - Small open task, test timing (stories build, wave 1 merges; each passes alone): `TransactionDialog.spec.ts` "offers to create the new merchant, unticked" failed under load 3 times (F1 re-review probe, F4 fix run, F4 merge gate); `BudgetView.spec.ts` "names the budget on a phone too…" (5304 ms) and "a budget's page links back to Budgets with its date" failed once at the T2 merge. Look at their timing. Done, part 2, Task N7 (30419b9): the merchant-offer test's lazy import is loaded in `beforeAll` and BudgetView's cold route import is warmed.
  - Small open task, clock flake: in the post-wave `test-zones.mjs --all` run, `AccountsView.spec.ts` and `TransactionsView.spec.ts` failed 8 tests under Pacific/Kiritimati when the wall clock crossed that zone's midnight mid-run (they pass alone). A repeat at another hour tells a clock flake from a real one; a test that reads "today" twice is a small fix. Done, part 2, Task N7 (30419b9): `AccountsView.spec.ts` and `TransactionsView.spec.ts` run on a file-wide clock fixed at 2026-11-14T12:00Z.
  - Calls for Pavel on this: see the night report linked in docs/plans/2026-12-09-testing-design.md §7.
- Deferred minors from the stories build (2026-12-10; the final review's triage, `progress.md` of the build's workspace has each line; nothing here changes a rule, and none is a known defect of a story). Planned in part 2 of the stories build, [docs/plans/2026-12-10-stories-build-part2-plan.md](docs/plans/2026-12-10-stories-build-part2-plan.md): each line names its task.
  - Move dialog [src/components/budgets]: the note has no `aria-describedby` (the dialog describes itself by the error only), `hasLaterPeriod` runs per row on each render, and the `sharePeriods` test in `spreadForm.spec.ts` has no rule ID in its title; the missing `aria-describedby` matters a little more now that the note shows more often. Part 2, Task A6.
  - Statement readers [src/import]: two checks are coupled to strings (`unreadRows.ts`, `revolutSavings.ts`), and a PDF with every row left out is read with no lines and a note while a savings file in that state is refused, a call to decide. Part 2, Task N3 (6dd9e5d): the string checks are done (`inferNumberStyle`'s error carries `code: 'unreadable'`, `revolutSavings.ts` takes options); the PDF-versus-savings difference stands, the first part's calls 74 and 75.
  - Escape handling in selects [src/composables/selectEscape.ts]: the popover test also passes with the old `[role="dialog"]` guard, and MultiSelect, AutoComplete and TreeSelect are not covered by the Escape handling. Done, part 2, Task N5 (ea6f6a8).
  - Jump to a date [src/components/transactions]: the calendar opens on the current month, not on the typed day's, because the field's model updates on commit. Done, part 2, Task N1 (f6ad416).
  - Jump to a date [src/components/transactions]: a keyboard-only close of the panel (Shift+Tab to Filter, Enter) drops a typed day, and PrimeVue's calendar leaves one keydown listener behind when it unmounts while open. Done, part 2, Task N1 (f6ad416).
  - Rates for a pair [src/components/transactions]: a pair holding only an earlier day's rate, and a partly written batch's resolved pair, are asked again on each `online`. Done, part 2, Task N1 (f6ad416).
  - Undo toasts [src/views/TransactionsView.vue]: the newest toast is wider (the key hint), so stacked toasts have ragged right edges at PC width, and re-deleting an id with a live entry has no test; since F11, another tab's merge can bring a deleted row back onto the open list while its toast still says "Transaction deleted", and Undo is then a no-op and the toast goes (nothing is lost, but this case has no test). Done, part 2, Task N1 (f6ad416).
  - Income-flag change [src/components/tags/TagEditDialog.vue]: a Keep refused on a name clash still saves the flag, because the save path makes two writes; Keep is offered only when the flag changes no closed period, so the stray save alters no past. Done, part 2, Task N5 (ea6f6a8).
  - Playwright helpers [e2e/helpers.ts]: the category step's `expect().toPass` retry can mask a failure for up to 30 s with no log, and TagPicker's focus-browse search may race the typed query's search (test timing or a real autocomplete race, for a UX sweep). Part 2, Task N6 (02227b0): the retry now logs each failed attempt and waits for the option under a 5 s cap; the TagPicker race was not examined.
  - Sync settings [src/views/SettingsView.vue]: typing a token and then clicking a provider radio under refused storage moves the one message under the radios while the token field empties. Done, part 2, Task N2 (4a22483): the behaviour is the first part's calls 46 and 52, kept and pinned by a test.
  - Sync refresh [src/syncRefresh.ts]: the entry chunk grew by 9 KB (it pulls the accounts, tags, currency-formats and transactions stores), and a receiving tab's budgets load can come before the merging tab's `budget_counts` rewrite, which differs only in the stamps. Part 2, Task N2 (4a22483): the stores load lazily (the entry chunk shrank by about 7 KB, not 9); the budgets-load order stands.
  - Settings after a sync [src/views/SettingsView.vue]: a receiving tab's Settings page keeps its last-known state and last sync outcome after another tab's sync, which TXLIST-17.4 does not cover (it covers rows). Done, part 2, Task N2 (4a22483).
  - Import page [src/views/ImportView.vue, src/stores/importReview.ts]: a failed Import's counts are said twice on the page (ruling I6's known cost), the phone layout of the failed-Import section was never looked at, Save now's clearing of `failed_import` and the cross-tab read have no tests of their own, and with seen-before lines staged a held-back Import still replaces the failed record. Done, part 2, Task N3 (6dd9e5d): the counts are said once, the held-back Import keeps the record, tests added, the section's phone look done on a real failed commit.
  - Import page [src/stores/importReview.ts]: `discard()` leaves `store.undoError` set, which the page hides through `dismissedError`. Done, part 2, Task N3 (6dd9e5d): `discard()` clears it.
  - Playwright suite [e2e/]: `helpers.ts` carries an unrelated Prettier reflow of P1 code, `helpersUnit.spec.ts` is outside its task's file list and one title starts with "P1" (not an area prefix, so nothing reads it as an ID), journey 2's final `toBeHidden` could pass trivially, and ESLint reports one warning in `fixture.spec.ts`. Done, part 2, Task N6 (02227b0): the title, the assertion before the final `toBeHidden` and the warning are fixed; the Prettier reflow and the file-list point were not touched.
  - Tag tool [scripts/stories/tag-tests.mjs]: the tool ignores citations with no quoted title (13 were left, reasons in G1's report). Done, part 2, Task N4 (0cab9e7): the tool lists them.
  - Import tests [src/import]: the TZ-12.4 tag on the "journey with no start" test is loose, TZ-04.1 on the Later-bar unfold test is weak (the coverage file says partly), and TZ-11.3 on the outlined-Buttons test also covers Download and Remove. Part 2: TZ-12.4 done in Task N3 (6dd9e5d), TZ-04.1 done in Task N1 (f6ad416), TZ-11.3 still to come in Task Z2.
  - Journey helper [src/test-utils/journey.ts]: with a dialog open, `rowsUnder` searches the whole page (it found the Budget page's row behind the Count-in dialog). Done, part 2, Task N4 (0cab9e7).
  - Journey helper [src/test-utils/journey.ts]: `goTo` to the same path with another query reuses the page, so a spec that seeds a tag after the first visit sees a stale tags store; the helper's comment already says to seed before the first `goTo` (final review r2). Done, part 2, Task N4 (0cab9e7): `goTo(path, { remount: true })`.
  - Behaviour check [scripts/check-behaviour-change.mjs]: a hook or test that gains a `testInfo` parameter only to set its timeout is charged as a change (it fails safe). Done, part 2, Task N4 (0cab9e7).
  - Tag history [src/budgets/tagHistory.ts]: the tag-history question lists only budgets whose closed totals (`by_end`) change, so a budget fed by another budget's carry-over is not named although its closed verdict changes (moves, merges and deletes behave the same way, so this predates F6; a candidate is to compare `ledger.result` too; the final review's "Declined to judge", item 1). Done, part 2, Task A1 (dff3a54): a period whose total stays but whose result changes is listed too.
- Parked until after the test framework and the fixes (Pavel, 2026-12-10): designed in [docs/plans/2026-12-10-stories-build-design.md](docs/plans/2026-12-10-stories-build-design.md) §8, his answers in [docs/plans/2026-12-10-stories-build-decisions.md](docs/plans/2026-12-10-stories-build-decisions.md). Later on 2026-12-10 Pavel moved all of it but the sync history page into part 2 of the stories build, [docs/plans/2026-12-10-stories-build-part2-plan.md](docs/plans/2026-12-10-stories-build-part2-plan.md) (decisions record, "part 2 of the build"). **Part 2 of the stories build is done (2026-12-12):** every task is merged, the last being Z2 (cf44354), N7 (30419b9) and the final review's fix wave (75b92ae); only the sync history page below stays parked.
  - New features:
    - the home time zone, a Settings selector instead of the hard-coded Berlin, synced across devices (Pavel: "Let's make this setting synced, then."). Done, part 2: Task S1 (the `synced_settings` table and the store; merge eb64e99), Task Z1 (the import reads in it; merge 438aadb: `DEFAULT_ZONE` is gone), Task Z2 (the Settings control; merge cf44354);
    - the zone picker (TZ-01.5, his pick C). Done, part 2, Task Z2 (cf44354): one picker in the transaction dialog, the correction form, the import's file list and Settings' home zone;
    - the sync history page with its unread dot, which absorbs SYNC-10.3, SYNC-10.4 and SYNC-06.8. Still parked ("everything else can be left parked").
  - Improvements:
    - The correct-balance button's icon reads as three circles on the phone, and the Accounts row's two buttons take so much width that the balance moves to the middle (Pavel, 2026-12-10, looking at the e2e baselines: "UI looks good – with minor nitpick"): a different icon, and phone spacing that uses the width without crowding. Done, part 2, Task N6 (02227b0): `check-circle` and tighter phone buttons; Pavel is not sold on the icon, see "Parked improvements" below;
    - BUDGET-05.9: ask "rewrite history" whenever a change would alter a closed period of any budget. Done, part 2, Task A1 (dff3a54);
    - TAGS-11.9: a merchant's name finds its stores in the Places filter, places matching by their own names first. Done, part 2, Task A5 (a9bee5e);
    - MATCH-10.8: a transfer pair with evidence adds to the transfer he typed without waiting. Done, part 2, Task A3 (ffda984);
    - MATCH-12.14: a completed line proposes its pending line within ±60 s. Done, part 2, Task A3 (ffda984);
    - the restores of ACCT-11.6 and TAGS-07.7: an account, merchant, place or journey deleted on one device but still used by a live row comes back. Done, part 2, Task A4 (e8a3419); the restore shows as a conflict in the sync's count, and an entry for it waits with the sync history page;
    - PERIOD-13.5, option A: a change saved for the payday applies from an early salary's day, even after a later restart (option C for a late-entered salary, Pavel 2026-12-11). Done, part 2, Task A2 (1cf6629);
    - PILE-08.9: deleting a spread purchase deletes its moves, Undo brings them back, and an amount change warns with "Redo the spread" (Pavel said yes on 2026-12-10: "Ah, yes."). Done, part 2, Task A6 (bf9dbda): a post-merge repair, `repairMoves`, also takes the spread of a purchase deleted on another device.

- Deferred minors from the stories build, part 2 (2026-12-11; the ledger's `minor (deferred` lines of the merged tasks; nothing here changes a rule). Part 2's Task R2 (the seam review) also left one: the Tags page's Rewrite list and the budget form's past confirmation are snapshots, so another tab's merge while one is open leaves a changed closed period unlisted [src/components/tags, src/components/budgets].
  - Sync refresh [src/syncRefresh.ts, src/views/useSyncSettings.ts]: a tab closed or reloaded while its post-sync re-read runs never announces the merge to other tabs, and the `markChanged` dynamic import sits outside the per-store `allSettled`, so a failed chunk load skips the list refresh. Part 2, Task N2 (4a22483).
  - Test tools [scripts/check-behaviour-change.mjs, src/test-utils/journey.ts]: a timeout argument's expression is cut whole, so a changed timeout argument is free (acceptable), and `[role="dialog"]` in `rowsUnder` and `click` also matches PrimeVue overlay panels (DatePicker, Popover) while one is open. Part 2, Task N4 (0cab9e7).
  - Rates on reconnect [src/components/transactions (useDayRates)]: a pair that throws twice and then gets only an earlier day's rate is never asked again on that visit, and `retried` is not reset when the list returns to an earlier day. Part 2, Task N1 (f6ad416).
  - Synced settings [src/db/repositories, src/sync/__tests__]: `SyncedSettingsRepository` imports `EPOCH_UTC` from `src/sync/types` (no other repository depends on `src/sync/`), and the test-writer's `syncedSettingsPaths.spec.ts` sits outside S1's Files block. Part 2, Task S1 (eb64e99).
  - Import failure record [src/stores/importReview.ts, src/components/import/ImportActionBar.vue]: a failure after every batch is written with nothing stuck lets a retry replace the failed record, so that Import's Undo is lost (the old code kept it; read, not probed), and the stuck wording's phone look was not run. Part 2, Task N3 (6dd9e5d).
  - Restores [src/sync/repairAccounts.ts, src/sync/repairTags.ts]: two devices restoring the same delete independently write equal rows only when their copies were equal; they still converge by the content tie-break, and an older rename can lose to it. Part 2, Task A4 (e8a3419).
  - Budget past-changes question [src/stores/budgets.ts]: each question runs two fresh full-history engine passes and the "before" pass repeats for every radio of one pop-up (11–30 ms at 400–2,000 rows, not measured on a phone). Part 2, Task A1 (dff3a54).
  - Budget past-changes question [src/stores/budgets.ts]: the start simulation reads stored data rather than its snapshot, so a start edit placed after other edits in one list would ignore them (no caller does that today). Part 2, Task A1 (dff3a54).
  - Accounts row [src/views/AccountsView.vue, e2e/helpers.ts]: the phone's Correct and Edit buttons are 34 px high (unchanged from before; `min-h-10` below `md` would make them about 40 px), and the e2e category step's 5 s cap leaves room for about one retry. Part 2, Task N6 (02227b0).
  - Import matching [src/import/keys.ts, src/import/reviewSetup.ts]: a "Two separate transactions" choice stored before B's exact completion arrives through a sync still imports B beside it, a duplicate (the sync part by reading), and the day and same-second branches of `lookUp` and `holdsInReview` still disagree, as on main. Part 2, Task A3 (ffda984).
  - Escape in selects [src/composables/selectEscape.ts, src/components/tags/TagEditDialog.vue]: Escape pressed before the AutoComplete's search delay has shown its list goes to the dialog, and the refused-Keep precheck reads the store, so a sync landing in between still meets the repository's own check after the flag write. Part 2, Task N5 (ea6f6a8).
  - Early salary [src/budgets/periods.ts]: a "from this period on" edit saved on the salary's day, after a restart dated that day and before the salary is imported, is overwritten by the earlier payday change once the salary arrives; this is identical on main and is its own task. Part 2, Task A2 (1cf6629).
  - Spread stories [docs/stories/budget-piles.md]: PILE-08.9's app Source names files and functions, not file:line. Part 2, Task A6 (bf9dbda). Done in the final review's fix wave (75b92ae): the Source carries the decisions record and file:line.
  - Zone picker [src/components (derived values)]: on the phone a derived (faint) zone's source shows only on hover, which touch screens lack; this is the app-wide derived-value pattern. Part 2, Task Z2 (cf44354).
  - Import review [src/import/review.ts]: a line given a zone, whose file's zone changes later, keeps its old moment and becomes typed, as every kept time edit already did. Part 2, Task Z2 (cf44354).
  - Test timing [src/components/transactions/dialog/__tests__/TransactionDialog.spec.ts]: at 12 parallel copies, "a typed currency: Enter confirms it, no save; Enter again tries to save" fails in 4–7 of 12, probably because the second Enter lands before the first one's async commit. Part 2, Task N7 (30419b9); watch whether the gate ever flakes on it.
  - Spread redo against a delete [src/sync/mergeEngine.ts, src/sync/repairMoves.ts]: a redo made on one device against a delete of the purchase on another reports the old spread moves' two tombstones as `budget_moves:latest-update-wins` conflicts, so Settings' count includes rows whose outcome is the same either way (the merge's own rule; part 2 makes it reachable in an ordinary flow). The final review's M2 (75b92ae).
- Parked improvements (Pavel, 2026-12-11): the correct-balance button's icon (`check-circle` since N6) is one Pavel is not sold on, so changing it again is postponed (answers.md, look-accounts-row, 2026-12-11: "Still not sold on the icon – let's postpone that.").

### Settings refactor (next)

What the refactor covers beyond the split is to be discussed with Pavel.

- Split the 600-line `SettingsView.vue` (Visual, Money, This device, Sync status, Sync provider) into section components plus a provider-block component; accessibility of the sync sections (the provider choice is no radio group, three identical "Validate" buttons, results not announced)
- A failed localStorage write in the sync settings shows "Could not save: this browser does not let the app store settings." beside the setting and puts the stored value back, a sync the browser does not let record its upload ends with the same message, and blocked storage no longer stops the Settings page from rendering (stories build, Task F5). Visual and Money settings already report save errors.
- After the refactor:
    1. The first real sync with GitHub, against a dedicated data repository once the migrations stop changing (see External sync)
    2. Expose `.sqlite` export (and later import) in Settings — the capability exists as `sqliteBlobCodec` (`exportDatabaseToBlob` / `openDatabaseFromBlob`, `VACUUM INTO` + MemoryVFS)
    3. "Sync now" fills the "Last seen remote" row: nothing writes `lastFetchedRemoteSnapshot` today, so the row always says "No remote connection"

### Domain model gaps

Items called out in [REQUIREMENTS.md](REQUIREMENTS.md) but not yet in the schema:

- Categories, tags of five kinds and short ids: the data layer, the Tags page and the transaction dialog are done (see Done); reports are below
- Later: **fractional category splits** (a part given as a fraction of the transaction) and **recurring transactions** (same doc, TODO)
- Location granularity at FIAS level (location tags cover it now: a hierarchy such as country > city > store, with address and coordinates in `location_details` — FIAS-specific structure TBD) (good as is for now)

### Pinia stores over repositories

- One store per domain repository, mirroring the write-through pattern set by the layout store
    - Done so far:
        - accounts and account groupings: one store (see Accounts UI);
        - tags of every kind, locations included: `useTagsStore` (see Tags page);
        - exchange rates: `useRatesStore` holds today's applied rates;
        - currency formats: `useCurrencyFormatsStore` (see Currency formats);
        - transactions: `useTransactionsStore` writes through (create, update, remove, restore) and bumps a revision for the list. It holds no rows (see Transaction dialog).
- Hydration on bootstrap where the working set is small enough to keep in memory
- Decide what stays repo-only vs. what gets reactive caching (transactions probably too large to fully cache; the read-only list reads pages straight from the repository, `useTransactionList`, with no store)

### CRUD UI

- Accounts (list, create, edit, delete, reorder: done, see Accounts UI)
- Transactions
    - Built: the list with filters (see Done, Transactions list), and adding, editing, deleting and undoing a delete, with every field (see Done, Transaction dialog). Not built: a date range filter (Jump to a date moves the list, it filters nothing)
    - Follow-ups from the list's build (design §14, "Limits found"):
        - A split with two parts in the filtered categories: the chip shows one part's amount, the day header both; compact rows on the phone ignore the filtered categories in their text (the PC tags column follows them)
        - Phone width: a chip's "+2" or part amount wraps onto its own line
        - Search folds case, not accents ("cafe" does not find "Café")
        - Measure scrolling on a mid-range phone (three years of transactions) before deciding on virtualisation
        - Rates: a pair that failed or wrote nothing is not retried until the page is opened again; the ≈ title names no provider (no display names yet)
        - Demo data: some accounts end below zero (the GEL card); runs fall back silently after 100 placement attempts
        - While a search matches nothing, the "Nothing matches" block swaps for the loading line on each typing pause; show the loading line only after Clear filters
        - A failed read of the descriptions (first search of a visit) leaves its error set for the visit, so the empty states stay hidden afterwards; clear it on the next successful load
    - Follow-ups from the refresh (round 2; design §14 "Refresh (round 2)", "Limits, left open"):
        - CP 1.5 (a bottom search bar on the phone) and CP 5.3 (a PC filter panel that is always open): not built, stay here (Pavel, 2026-10-30)
        - iOS Safari has no native scroll anchoring: check the Later bar's and the density switch's hold there, and the page-up hold above a jump (7J; it works through `restoreAnchor`) (checked in Chrome only)
        - Hide amounts: the phone's "= " before a hidden balance shows that one exists; a hidden Accounts total without its sign still shows its flipped relation
        - The DatePickers' month names (Day first, Month first) come from PrimeVue's locale (English), not the browser's
        - A tiny negative approximation that rounds to zero keeps its minus ("−0 sat", "−0.00€"); a sub-unit approximation shows at most two decimals ("≈ 1.23 mBTC")
        - The rows' scroll margin under a sticky day header is a fixed 3.5rem (enough at 390 px, where a hidden one-account header takes two lines); measure the header if one ever wraps to three lines under Hide amounts
        - A phone chip clipped at the end of the scrolling chip row sits right next to "balance now"; when a chip's parent path is ellipsised its " › " goes with it (give it a non-shrinking span)
        - No "loading" sign while a page above a jump loads (the 600 px root margin usually hides it)
        - `TransactionsView.vue` has grown (the Later bar, the density hold, the panel deferral; 7J added `loadNewer`, a second sentinel and a third hold path, 775 lines now): move the hold logic (`HeldRow`, `listShowsFrom`, `topRow`, `holdRow`) into `scrollAnchor.ts` or a composable, and share the optimistic-save block of `setDensity` and `toggleLater`
    - Built with the transaction dialog (see Done):
        - create (expense, income, transfer), edit, soft-delete with Undo;
        - two currencies, the second amount from the day's applied rate; a saved row's amounts final (decided 2026-10-28);
        - amounts by `formatMoney` (symbol where one exists);
        - category picker and split (both warnings, one box);
        - account pickers without archived accounts, an edited row's marked "(archived)";
        - merchant (behind a Button on incomes and transfers), place, journey and #tag pickers (a synonym finds the tag);
        - date, time (the phone's zone) and accounted-for;
        - the place from the position (inside a place's own circle, not ~150 m; nearby ones as chips; New place here);
        - the journey's currency while On a journey; the once-only offer to join; the switch on the Journeys tab;
        - typed vs. derived values.
    - Search for a place or an address on the location map (OSM Nominatim or Photon; online only) (nice-to-have 5)
    - From a tag or an account row, its transactions — through the transactions UI's own filtering UI (nice-to-have 2)
    - Later: a sync that changes or deletes a transaction while its dialog is open (another device edited it). Not handled by the first dialog; decide how the open dialog learns of it and what Save does then (Pavel, 2026-11-01)
    - Follow-ups from the dialog's build (design §12 "Limits found"; the build's ledger):
        - A failed re-read of the descriptions after a write leaves "Could not load the transactions" up after the search is cleared (`searchError` is reset only by a later read): clear it when `searching` turns off (`TransactionsView.vue`, `watch(searching)`)
        - Real phones, not checked yet (iOS):
            - the dialog following the visual viewport as the keyboard opens and the page scrolls;
            - whether the next-tick focus after tapping the dashed second amount raises the keyboard;
            - the selection callout when a refused Save selects a field's text;
            - a tap on the dimmed strip while the keyboard animates;
            - typing into a split part as it re-derives.
        - Keyboard checked in Chrome only (Safari, Firefox)
        - Keys:
            - Enter in the currency field highlights nothing in its list: it commits the typed code (the next Enter saves). The tag pickers pick the first match instead;
            - the account picker (PrimeVue Select) picks on Space, so its type-ahead stops at the first space.
        - Fit:
            - at 1280 × 800 the PC form overflows: 11 px in the till case with a position, 126 px at an unknown place after a refusal;
            - at 390 × 520, two typed amounts, the open Place field, the join offer and an edit with two amounts scroll their fields (2a, the till case, fits);
            - long journey names wrap the join offer on the phone;
            - "· last used" also drops on the PC for long account names.
        - `AmountInput.vue`'s measuring (the guide's room, the split cell's width, the big amount's fit, the overflow) is maths over measured widths inside a component: extract it into a pure, tested module (review of the format guide, 2026-11-02)
        - Typed text across a layout swap (a phone turning across `md`): in an edit, the split's "typed here" digits show rounded after the swap (text that does not parse is kept since the final wave: `unparsedTexts.ts`).
        - Amounts:
            - a kind switch from a one-currency transfer types the price currency, so a later account change shows two currencies;
            - a lone price in another currency lands on From in a transfer and stays hidden there;
            - derived values name generic sources ("from the place", "from your position"), not the tag;
            - BTC's working scale of 12 caps a derived BTC part near 9,007 BTC;
            - a row whose account side is in another currency than its account opens with that amount hidden and refuses Save (only a sync race writes such a row).
        - Place and journey:
            - a fresh income's "+ Place" lists places before the nearby chips arrive;
            - a journey under way while "Discard your changes?" shows can be marked offered unseen;
            - the On a journey switch is unreachable on an empty Journeys tab;
            - Continue journey waits for the settings write before closing;
            - `useGeolocation`'s `request()` after `dispose` still asks the browser.
        - List:
            - the edited row is never held, so if it stays first in view and changes height, it shifts under the pinned area;
            - near today's position but not at it (Future transactions folded, or a short list), a row saved for today can land under the pinned area;
            - a double-click to select a word in a row opens the dialog on the first click;
            - `closeDialog` is not idempotent while a close is in flight.
        - Data:
            - `restore` does not re-check references (a tag deleted during the 10-second Undo window);
            - a new tag whose parent is also new depends on the order given (the dialog creates only top-level tags).
        - Code:
            - `TransactionsView.vue` is ~1,100 lines; `DialogFieldsPhone.vue` ~480;
            - the two layouts repeat their bindings (amount, account and its reason, category picker, `WhenField` four times);
            - the PrimeVue markup the code relies on: `.p-popover`, the DatePicker's cell attributes, the Add button's slot;
            - `rateLine.ts` keeps a second locale-keyed `Intl` cache beside `digitFormat`;
            - `isShortId` sits private in `layout-types.ts`, not `shortId.ts`;
            - the pickers set the derived class on both the input's root and the input;
            - a chip's title is unreachable in a multiple picker;
            - with `exclude`, a child keeps its depth under an excluded parent;
            - `DateInput`'s `toggleCalendar` sets `calendarOpen` itself instead of from the Popover's `show` (only `hide` resets it), so the calendar Button's `aria-expanded` follows the click, not the popover.
        - Tests:
            - `newTags.spec.ts` checks only the type of a new tag's `created_at_utc`, and nothing checks `NEW_TAG_KIND_ORDER` covers every `TagKind`;
            - untested: `zoneNote` with a `Z` time, `remove()` failing, the scroller-focus step in `useDialogOpeners`, the focus after Join / Not now, the edit-mode kind switch clearing a save error, a held pending tag in a multiple picker, `heldPickerOption` of a deleted tag;
            - tests that select by a Tailwind class (`button.border-dashed\!`); a weak negative assertion in `AccountAmount.spec.ts`; an unasserted `console.warn` spy in `layout.spec.ts`; mixed assertions in `dialogUrl.spec.ts`; one `TransactionDialog.spec.ts` wait should be `vi.waitFor`.

### Currency formats

- A Settings UI for currency formats over `useCurrencyFormatsStore().setFormat` / `resetFormat` (the API exists; Pavel: overrides later)
- The currency picker and the account dialog still show Intl's symbol, not an edited row's (the split arithmetic already takes its decimals from the currency formats, `finestDecimals`)
- Seed more currencies on demand (a new seed row needs a new migration; edits already sync); a code a newer ICU adds falls to the `'*'` default until then

### Exchange rates

Decided 2026-10-25 — see [docs/plans/2026-10-25-exchange-rates-decisions.md](docs/plans/2026-10-25-exchange-rates-decisions.md)
(sources checked, priorities, resolution rules, tables, the rates-repo contract).
Phases 1 and 2 (the app side) are done (see Done above). Next:

2. Rates repo — live at [xobotun/exchange-rates](https://github.com/xobotun/exchange-rates) (its README is the contract; updated twice a day; history is being backfilled one year at a time). The app reads ECB, NBG, NBK, CBA and CBR from it since 2026-10-26 (see Done). Left:
    - When a new provider or older data arrives, re-resolve the non-final `applied_rates` rows older than 8 days too (`refresh` only covers the last 8 days). Only converted totals change; stored amounts and balances do not
3. openexchangerates (App ID per device; priority 30) — not a priority yet
4. UI for manual overrides (`setManual` / `removeManual` exist) and the review list (`applied_rates` rows with `via` set or a NULL rate) — not a priority yet
5. Optional: Google Sheet provider; Czech / Polish central banks (direct CZK ↔ PLN)
- Reports: convert each transaction at its own date's applied rate (a leg already in the base currency needs no rate). A transfer between two currencies that are both not the base (EUR → GEL with a USD base) converts both sides to the base at that date's rate and calculates in the base (decided 2026-10-28). The two converted sides differ by what the exchange cost (spread, fees); whether reports show that gap is decided with the reports design
- Follow-ups from the phase-1 review (minor):
    - `isFinal` freezes a fallback row (resolved from the previous day's data) once its date is before yesterday, even when that date's own publication was never fetched — freeze only once the library holds a top-level row dated on or after it (ECB / CBA weekend rows still need a freeze)
    - Applied rates two devices resolved at different times of day (different `reference_date`) count as conflicts in Settings' sync result — don't count machine-written rows, or break ties by the fresher `reference_date`
    - `resolveRate()` is used only by tests (the service has its own level loop); `AppliedRatesRepository.listForDate` is now used only by its own test
- Left from the offline-first rates work (2026-10-28, minor):
    - On a day a bank does not publish (weekend, holiday), `refresh` still downloads its file for yesterday, since that file carries the earlier publication's date
    - A settled day's NULL row whose download failed at the time is no longer retried by `refresh`; only an `ensure` for that date retries it
    - Work in flight for one date and pair is shared whether or not that run may download, so a library-only run of `refresh` could serve an `ensure` that wanted to fetch (only once something ensures past dates)
    - Ideas: `cache: 'no-cache'` for `latest` (an unchanged file comes back as a small 304, if the servers support it); refresh only the providers whose home currency is in use
    - `CHECK (currency_a < currency_b)` uses SQLite's UTF-8 byte order, the code JS's UTF-16 order: they differ for some pairs of exotic non-ASCII custom codes (an emoji and a U+E000–U+FFFF character)

### Budgets (next)

Agreed with Pavel 2026-11-10, before reports (his wife's priority): [Q&A record](docs/plans/2026-11-10-budgets-decisions.md), [design](docs/plans/2026-11-10-budgets-design.md). Pavel handed phase 1 to implementation on 14 Nov, **without the tables**: step 1 builds logic, API and pages over repository interfaces with an in-memory implementation (no tables for budget data; the income flag is the exception, built in step 1 with migration 007, Pavel 14 Nov: "Small things, such as income category flag, refund flag on a transaction, or edits to the tags table are ok."); step 2, after the data discussion with Pavel, adds the tables and their sync. The data discussion took place the same day: [data design](docs/plans/2026-11-14-budgets-data-design.md) (six synced tables in migration 008, cumulative histories, `budget_counts` as the audit log, no cache table). Plans: [step 1](docs/plans/2026-11-14-budgets-step1-plan.md), [step 1 pages](docs/plans/2026-11-14-budgets-step1-pages-plan.md), [step 2](docs/plans/2026-11-14-budgets-step2-plan.md); each plan's "Calls made" lists what was decided while building.

- **Phase 1, step 1: done on the `budgets` branch** (14 Nov; both step 1 plans, a final whole-branch review and its fix wave; in step 1 budget data lived in memory, so a reload lost it; step 2 stores it in SQLite):
    - Aggregation module, reports' first slice (`src/aggregation/`): totals per rule and period, each amount converted at the applied rate of the day it happened (never its override, exchange-rates rule 6), a bound and the missing currency when a rate is missing (design §13). The rates backfill from the year files it depends on is done (Exchange rates above)
    - Computing: all budgets in one pass, kept in memory until something changes; a test that the memoized results equal a fresh computation over random edits (design §13; `src/budgets/engine.ts`)
    - Budgets: a rule (starting as "Any transaction"; tags of every kind with and / or / not, accounts, another budget's rule), what it counts (spending, income, savings, nothing: envelopes fed only by moves and carry-over), "at most / at least", currency, limit, start date, archive
    - Changes kept per period (design §7): limits, rules, counting options, carry-over, groups, the page order and periods have versions; saving asks from this period on (default) / from the next / this period only / all history, the last only after typing "rewrite history"
    - Income categories: a flag on categories (Tags page; a nullable `tags.is_income`, migration 007), inherited, set and stored on a category created while entering an income; refunds vs earnings in budgets (design §4.2)
    - Counting options per budget: which date counts, refunds, later-dated rows, which amount side, prorating periods cut short; forcing a transaction in or leaving it out
    - Named periods: every N days; every N weeks (calendar weeks from a chosen weekday, optionally cut at month end; weeks restarting on the 1st; a 7×N-day chain from a date); every N months from a chosen day, the start a fixed day (weekend shift: previous / next / none, which days are the weekend) or the salary transaction found by a rule (a late salary makes the month run on); every N years; one-off date range, journey, or no period; Start a new period now / on a date (with Undo)
    - Groups: page order = priority; inside shared / once; keep out of every group below or of chosen groups below; a group total for budgets that are like with like (design §5). Built as a replaceable counting policy
    - Carry-over per budget, leftover and overspend each: drop, own pile (cap, expiry), or another budget's pile; what passes a cap dropped or sent to another budget
    - Moves between budgets and between periods, from or to Outside: envelopes, not accounts; a Move dialog; Spread over periods on a purchase; moves editable and removable with Undo; a dedicated agent wrote the tests for piles and moves (design §9)
    - Tag edits that would change budgets' past (merge, move under another parent, delete a parent): the Tags page shows the differences first and offers "rewrite history" (typed) or keep history: archive the old tag with a note and create a copy; rules and payday salary searches get a new version naming the copy (design §7.2)
    - Budgets page (nav after Transactions): group blocks with bars, a date to show (a week or a month back or forward, or picked: future periods are computed, nothing per period is stored, design §7.1; never kept on the device), Sort by fullness until leaving the page, reorder mode as on Accounts, Add budget, empty state; since 24 Nov also a Calendar and a Dials view, the view kept on the device (below)
    - A budget's page: dial, period navigation, history as a list of past periods ("Show 12 more"), the transactions counted and why, "also counted in" / "kept out by", the period's moves; an envelope's page shows what it holds
    - Budget form and rule editor (design §10.3, §10.4), with one limit suggestion as phase 1's placeholder (design §7; configurable suggestions come later: median or average, spending or limits, 1–12 periods, rounding, skipping journey periods); the period dialog; Settings → Budgets: gauge looks (bars / dials), warning thresholds
    - No delete (design §10.5): Archive / Unarchive in the form and on a budget's page (drop the current period / stop counting today / stop at the next period; never the past), an "Archived budgets (N)" section, Hide / Unhide for archived ones ("Show hidden (N)"); groups are ended and named periods no budget uses archived, never deleted
- **Phase 1, step 2: done on the `budgets` branch** (15 Nov; the step 2 plan's tasks, a final whole-branch review and its fix wave; left: the two calls for Pavel below, and re-reading only the saved transaction after a save instead of every one, under "Performance follow-ups") ([data design](docs/plans/2026-11-14-budgets-data-design.md), [step 2 plan](docs/plans/2026-11-14-budgets-step2-plan.md)):
    - First, step 1's two known bugs carried by the final review: a budget with no period shows the rule it started with after a change "from today on"; "stop counting today" and unarchiving "from today" follow the salary when their day falls on an expected payday. Fixed in wave 0 (14 Nov): a budget with no period shows, and opens its form on, the settings of the date shown, each of its rows counted by its own day's; only a version saved from a choice that names a period's start follows the salary (`follows: true` in its history entry)
    - Schema: one migration (008) with six synced tables (`budgets`, `budget_periods`, `budget_groups`, `budget_moves`, `budget_overrides`, `budget_counts`), each budget, period and group keeping a cumulative JSON history; `SYNC_TABLES`, `SYNC_COLUMNS`, `syncColumns.spec.ts`; rule trees join `tagReferences.ts` so merges and `repairTags` redirect their tags; an account that any budget's rule or `into_accounts`, or a named period's salary rule, names in any history entry cannot be deleted, archived budgets included
    - `budget_counts`: which transaction counted in which budget, and why; synced, never shown in the app (Pavel's audit log, data design §5)
    - The in-memory layer between the database and the app, and a cache of tag subtrees in the tags store (data design §4)
    - A three-years measurement of the Budgets page and a transaction save; a device-local cache table of closed periods only if it asks for one (design §13). Measured 15 Nov: on a desktop it does not ask for one; the numbers are under "Performance follow-ups"
- **Phase 1, open calls from building step 2** (step 2 plan calls 55–56, "Left for Pavel's call"): a reorder as an edit of every budget it moves; "keep history" half-applied across devices
- **Phase 1, open calls from building step 1** (each in its plan's "Calls made", marked "Left for Pavel's call"): a budget with no period changing from the day of a change; an archived tag's main name beating an active tag's synonym; an overspend kept in a pile expiring like a leftover; a refund into a savings budget's account counting nothing; a merge keeping the target's income flag; children inheriting the income flag from their new parent after a delete; "Start a new period" not offered on an archived budget; an open-ended spending budget at a past date
- **UX review fixes (18 Nov): done on the `budgets` branch** ([the task file](docs/plans/2026-11-18-budgets-ux-fixes.md) and [its plan](docs/plans/2026-11-18-budgets-ux-fixes-plan.md), whose "Calls made" lists what was decided while building; Pavel's comments are in the Q&A record's 8.11): the 37 findings of Pavel's black-box UX review of the branch (35 to fix, one won't fix, one to discuss, since decided), through shared pieces (one transaction row and filter, one pattern for refused saves, the "Discard your changes?" question, one look picker, an "(i)" info hint, a two-word toggle, a setting for dates without a year), then a budget's page, the budget form and rule editor, the Budgets page, moves and spreads, and the tag, account and account-group dialogs. Every call the plan had left for Pavel by then was accepted by him on 18 Nov. The browser passes over the whole branch afterwards (Z1) found no major problem; fixed from them: a budget that does not count today can be archived (it stops counting from tomorrow), a period is started only on a day one of the budget's periods holds and never in a one-off period, History lists each settings change once on the day it applies, Archive and Unarchive offer Undo, a budget's row actions sit behind the ⋯ menu when its list is under 64 rem wide, Hide amounts masks every amount in the budgets dialogs, a range within one year writes the year once, a saving budget's rule line names its accounts, and the pressed Sort by fullness button is filled. Left:
    - Accepted by Pavel, 24 Nov (plan, "Left for Pavel's call"): the first container query (a budget's row actions show their labels by the list's own width, from 64 rem, and sit behind the ⋯ menu below it; he can drop it); at 768 px with the sidebar open, a compact row's title column on a budget's page is 0 px wide, against 11 px on the Transactions page; a budget whose own start is after today cannot be archived, and its Archive dialog says "It starts on <day>: there is nothing to stop yet."; the choice dialogs (Start a new period, Archive, Unarchive, Count in) close without asking "Discard your changes?"; a one-off period (a date range or a journey) is not restarted, so a budget's page offers no "Start a new period" for it and the store refuses a start in it
    - Later: an Undo after discarding a form's changes, like the app's other undoable actions (task file §1.6; Pavel on `escape-discards-edits`)
    - For the design owner: a restart soon after an early salary takes what was saved for the payday off the salary's day, which changes the past. With the payday on the 25th, the salary on 20 Nov and "from the next period" saved for 25 Nov, a whole-period restart on 26 Nov puts 20–25 Nov back on the old limit, and a budget stopped "at the next period" counts those days again (design §6.4; parked in the E5 review). Answered 2026-12-10 (PERIOD-13.5, option A); done, part 2 of the stories build, Task A2 (1cf6629)
- **Calendar and Dials views (24 Nov)**: on the `budgets-views` branch ([plan](docs/plans/2026-11-24-budgets-calendar-dials-plan.md), whose "Calls made while building" lists what was decided while building; design §10.1 "Views"): a List / Calendar / Dials switch in the Budgets page's header, the view kept on the device (the date shown never is). The engine works out every budget's periods over the month shown, only while Calendar shows. Calendar: the month holding the date shown, week by week from Monday, under a pinned weekday header and a legend; each budget a lane in its group (the group's name in a column on the left), each period a bar in its gauge's colour with how full it ended, striped up to today with how full so far, dashed for what is still to come with "≈ N %" by its end; a period's hover text names it and its gauge's words, and a click opens it on its budget's page; previous / next month and Today move the date shown; envelopes and other budgets with no period show below as dials. Dials: every listed budget as a dial with its name and a few words, in its group. Known limit (plan, Task 4's calls): on a date other than today, a budget not counting then is counted in the collapsed lines and gets no lane, even when one of its periods lies in the month
- **Phase 2, around the app:**
    - A refund switch on income transactions, with the transactions view's editing (design §4.2)
    - Transaction dialog: the budgets the transaction touches and what is left. Per device: one budget touched, always shown; several, those past the threshold, fullest first; or all; or none
    - Transactions page: a budget as a filter (a gauge opens the list filtered to it), a strip of pinned budgets
    - Notifications at the thresholds: per device and per budget on/off, and whether a purchase synced from the other phone notifies too
- **Later, with analytics** (Pavel, 11 Nov: graphs and "smart history" wait for analytics): limits that follow history (per budget); a pace that follows the median or average of the last 1–12 periods, optionally skipping periods with journeys; a read-only overlap map of 2–3 groups (Pavel's Venn idea, design §5); charts of a budget's history
- **TODO, to decide:** more rule terms (purchase currency, cash or not, amount range, note text); a daily digest instead of instant notifications

### Aggregation & reporting

- Aggregation by:
    - Time intervals — day / month / year / custom range
    - Journeys (only the transactions tagged with the journey)
    - Categories (spending and income count only money to or from the world; transfers between own accounts are neither; a period with both expenses and income shows the net and both parts)
    - Merchants, locations
    - Tags
    - Accounts
    - Purchase currency
    - Account currency
    - Mapped base currency
    - Cash vs. non-cash
- Charts / tables for each dimension
- Cross-currency totals using exchange-rate history
- **Aggregate similar transactions weekly or monthly** (Pavel, 2026-11-28, with analytics): a checkbox that shows many small like rows (Revolut's daily "Net interest paid", about 30 a month per deposit) as one per week or month in the list and in reports. Display only: the import keeps one transaction per statement line (Pavel: "One entry in a report must match to one transaction exactly")

### External sync — automatic flows and full UI

The backends are done (see Done above). What remains is wiring sync into
the app's automatic flows and the polished UI.

- App-launch automatic fetch populating `lastFetchedRemoteSnapshot` so
  the Settings "Last seen remote" row shows real data without a manual
  Sync now click. Not a priority yet (Sync now filling the row comes first,
  see Settings refactor).
- Blocking overlay during sync with a "use the local database"
  interrupt button.
- Freeze edits while a sync runs (not a priority yet): disable every control that writes
  (buttons, forms, drag-to-reorder) and show that a sync is in progress.
  The upload exports a copy, so a later write only waits for the next
  sync, but the sync base must describe exactly the rows the upload
  exported (a few milliseconds apart today:
  docs/plans/2026-10-26-sync-change-detection.md §6). Background writers
  bypass the UI — `RateService` filling `applied_rates` — so gate writes
  in the stores, not only in the views. `syncing` in `useSyncSettings.ts`
  already tracks a running sync at module scope; move it to a store the
  views can read. Unfreeze on every exit (done, error, gave up after
  retries), and let the overlay's interrupt button end a long upload.
- Network state / metered-connection detection (PWA heuristic) and the
  auto-sync trigger policy that uses it.
- Conflict-notification email (needs a Supabase Edge Function so the
  loser of every row conflict is preserved off-device).
- See [2026-05-22-database-sync-scenarios.md](docs/scenarios/2026-05-22-database-sync-scenarios.md)

Follow-up items flagged for the next plan:
- Live verification: every backend is unit-tested against in-memory fakes
  only; none has been run against the real service yet (CORS, ETag
  exposure, rate limits). First real target: GitHub, right after the
  Settings refactor, with a dedicated data repository once the migrations
  stop changing. (Reading the rates repo works, but that is plain GETs from
  `raw.githubusercontent.com`; sync writes through `api.github.com` with a
  token.)

Known sync defects, postponed (review 2026-10-18; the blob ones until Supabase or S3 is actually used):
- **Blob backend (Supabase/S3) can lose data on a lost race:** the blob is
  written to a fixed key *before* the sidecar compare-and-swap, so the
  loser overwrites the winner's blob (details + intended fix in
  `SqliteBlobBackend.ts`). Not an orphan-blob/GC problem.
- **Blob CAS may be ineffective:** Supabase Storage (and possibly
  Backblaze B2) may ignore `If-Match` on upload; a CORS-hidden `ETag`
  becomes `""` and every upload then fails as a CAS miss; S3's 409
  `ConditionalRequestConflict` is not treated as a CAS miss. Needs a live
  probe per provider.
- **GitHub REST path limits:** importing an older-schema remote breaks after the first
  column-adding migration; bootstrapping a repository with zero commits is
  unverified (create it with a README). Verified live on 2026-10-18
  (`npm run test:live`): `%2F` path encoding, creating a new branch in a
  non-empty repo, merge, stale CAS. Fixed then: a concurrent first sync
  (`createRef` 422) now counts as a CAS miss, and `''` in optional text
  columns is stored as NULL so it survives the CSV round trip. Browser
  CORS is still untested — needs one manual "Sync now" in the app.
  Long-term idea: sync over real git instead of the REST API.
  **Upload cost:** fixed — an upload sends only the files whose content
  changed (git blob ids computed locally and compared with the pinned
  commit; the live test checks the ids match GitHub's).
  **Device names should be unique** (the default has a random suffix): a remote under this device's name that is not the upload it recorded after its own last sync is merged, never uploaded over, and Settings says the remote was written under this name by another device (stories build, Task F5; SYNC-02.4).
- **Clock skew:** "latest wins" compares timestamps from different devices'
  clocks. Accepted for now; concurrent edits expected to be rare. (Which side
  changed a row no longer depends on clocks: the sync base tells it, and the
  timestamp cutoff is only the fallback when there is no base — see
  docs/plans/2026-10-26-sync-change-detection.md. Exact ties are broken by
  row content, the same on every device.)


### Import

- **Design in review:** [docs/plans/2026-11-28-import-design.md](docs/plans/2026-11-28-import-design.md) (Q&A: [2026-11-28-import-decisions.md](docs/plans/2026-11-28-import-decisions.md)). Revolut CSV, PDF and savings statements first; the build goes into To Do once its plans are approved
- **Phone test, Android's "Send to" (import page task P14; real Android not run):** share a CSV and a PDF statement to Money Tracker from a file manager and from a bank app, and check that the Import page opens with them under "Received from another app", and note which MIME types the senders use for CSVs (the manifest's accept list may need one more). After the first deploy with the share target, accept the update prompt, and reinstall the app if "Money Tracker" is missing from the share sheet
- **Import page and engine, built on the `import` branch so far** (2026-12-09): every task of the engine plan (T1–T22, R1–R5) and of the page plan (P1–P14, C1, P12 included) is merged, with the final whole-branch review and its fixes (Save now and Ignore selected rebuild first, choice writes patch the staged choice, a refused Undo or a failed Import said once, no banner when no line waits), R4 (Combine and Split up drop the kept edits they regroup) and R5 (a kept edit applies only to the lines it was made for, the dialog's grouping fixed when it opens); the PDF crop in the dialog (P12) is built; P11 (the browser pass, P11a, fixes and rulings merged) and engine T22 (the checks no gate runs, P11b: the offline built app, `loadPdfjs` in a browser, `moneytracker-import` after a reload: all passed; GitHub Pages serving the `.mjs` worker with a JavaScript type not run, it needs a deploy) are done. Left: a browser pass over the last fixes (P11c). Pavel answered the build's open calls on 2026-12-09 (decisions record, "2026-12-09: answers on the build's calls (retro page)"); the three changes he asked for, engine calls 188 (a date only, "No exact time"), 343 ("A new transfer, not my row") and 52 (unreadable CSV rows named in the file's note), are built and merged. His two follow-ups of the same day are built too: Decide on a line that adds to a transfer of his by default, and a warning when "Two separate transactions" leaves a kept edit unused (engine calls 461–463). The calls the agents made since are in the engine plan from call 448. Built so far: the start screen, file lists and "Files on this device" (P2), the account and first-time questions (P3), the review (P4), a waiting line decided in place (P5), the transaction dialog for an imported line (P6), the result with Undo and the Transactions "From the import of" filter (P7), turning a starting income into a correction (P13), the end-to-end and sync tests (engine Task 21), the store's partial-Import answers and marks (R2), the store's remaining gaps (R3: refused choices stored nothing, `pickPreview`, ignored lines staying staged) and the cleanup of routed minors (C1). The calls made while building, the ones Pavel has not answered, wait for him in the two plans' "Calls made while building"
- **Known limit of the import (engine calls 106–110):** two equal same-day card holds of one account, one of them reverted and known only from the PDF, can leave a duplicate. Pavel, 2026-12-09: "Rare thing, will likely go away after openbanking api is connected."
- **Known limit (call 188, optional hardening):** a CSV payment booked at exactly 00:00:00 UTC to the second is read as a date only; requiring Completed at 00:00:00 UTC as well would narrow it, but only `report-samples/` can show whether direct debits have that.
- Bank statement import (format TBD — likely CSV / OFX / institution-specific parsers)
- Push notification import (format TBD — Android notification listener export, parsing rules per bank)
- Mapping rules from raw entries to transactions, accounts, and tags
- Matching imported lines to merchants honours `merchant_details.auto_match`: a merchant with it off is not matched by itself
- Dedup against existing transactions (a statement line that matches a hand-entered transaction fills that transaction's `description__auto` instead of adding a second one)
- Later: **open banking: Revolut's open banking API** (Pavel, 2026-11-29: "We need to be able to connect to Revolut's openbanking api."), for transactions and live balances; what the API allows (who may connect, from a static PWA with no server) is not researched yet. The import design's line shape takes an API source (design §15). The 2026-10-28 ideas doc (group 3 item 9) expected a licensed aggregator and per-country coverage for open banking in general
- Later: **scanning receipts**, and **reading them (OCR) with each item sorted into a category**, which splits the transaction by category
- Later: **pasting a screenshot of a bank app's transaction list** (Pavel, 2026-11-28: "accept screenshots in a simple copy-paste way"): the bank apps on the phone and the PC show times that the idbank, bcc.kz and Revolut PDF statements leave out

### Later (decided 2026-10-28, from docs/ideas/2026-10-28-tags-accounts-ideas.md)

- **Check a balance against the bank, and correct it** (ideas, must-have 4): done, see "Balance corrections" under Done. Pavel, 2026-11-29: "I want to have a new type of transaction, not "income" or "withdrawal", but "correction". It will set money to a specific amount at a given time. This way, we'll be able to not count starting money twice, and to simplify cash counting. For example, if my account states I have 150 EUR, and I was able to find only 123.79 EUR in my pockets, I don't want to calculate how much I need to deduct from the current account value. I want to type in how much I have." The import can now offer to turn an account's starting income into a correction (import design §11.2).
- **Probable duplicates** (must-have 6): same names after folding case, accents and punctuation at any level, nearby locations with similar names. Wait for real data
- **Forgiving search** (must-have 9): ignore accents and punctuation; also match addresses and descriptions
- **Usage counts and "last used" per tag** (nice-to-have 1): beware false positives — a trip two years ago with another planned does not make its merchants obsolete
- **Select several tags: merge, move or archive at once** (nice-to-have 3): low priority
- **Category from the place and from history** (nice-to-have 7): after real data
- **Small Tags page comforts** (nice-to-have 15): "Add 'Kaufland'" from a filter with no match, collapsed branches kept per device, Collapse all / Expand all, …
- **Starter categories** (nice-to-have 14): migration 003 with deterministic ids, once Pavel and his wife agree the list
- **Undo a merge, right after it** (ideas, group 3 item 4, narrowed): after a merge the page offers Undo while the user has not left it or touched either tag. Save the rows the merge changes (both tags, their details, the rewritten references) before it, and put them back in one transaction, only while nothing has changed them since (a sync in between turns Undo off)
- **Location shapes instead of circles** (ideas, group 3 item 6): an airport, a mall, a long market street. Unlikely soon: drawing and editing a polygon on a phone is the hard part, plus point-in-polygon matching and syncing the shape

### Polish & operational gaps

- Replace placeholder pages (Page Two, About) with real content or remove them
- Real PWA icons (current 192/512 PNGs are placeholders)
- App branding — name, theme, favicon
- First-run onboarding (prompt to create the first account)
- Rewrite the stale e2e spec (still asserts the create-vue "You did it!" heading) and run it in CI — the spec is rewritten (done 2026-12-10, stories build Task P1: `npm run test:e2e`, phone and PC projects, baselines in `e2e/__screenshots__/`); running it in CI stays open, once transactions and reporting exist
- PWA update UX (not a priority yet): `registerType: 'prompt'` with no prompt UI, so a new version waits until every tab is closed
- App shell: a new page keeps the scroll offset `<main>` had on the last one (the Transactions page resets its own; others may open scrolled down). Keyboard focus and scrolling in the new shell were checked in Chromium only (Safari, Firefox)

### Performance follow-ups

Measured after the covering indexes of migration `006` (Chrome desktop, persisted database; `.superpowers/sdd/2026-10-30-transactions-refresh/perf/findings.md` §5):

- Beyond ~60k rows a transaction save still grows linearly (~80–185 ms desktop at 60k, ~0.3–0.9 s on a phone). Next step: incremental balance updates on write (add the new legs, subtract the old), keeping the full rebuild for sync merges and the manual button
- A transfer save rebuilds both accounts in one call, and the planner falls back to a range scan plus an automatic index (~4× a one-account rebuild): call `recalculateBalances` once per account
- Tag and text filters that match few rows still read every row (~120 ms at 15k, ~470 ms at 60k)
- `descriptions()` (the search's first read) takes ~82 ms at 15k and ~333 ms at 60k, once per visit
- The wider indexes made a bulk insert into the persisted database ~6× slower (60k rows: 2.5 s → ~16 s); matters only for a future big import (a sync download builds an in-memory database first)
- None of this was measured on a phone (estimate ×3–5)

Budgets, three years (15 Nov, step 2 plan Task 10): 15,000 demo transactions over the 1,095 days before today (`addDemoTransactions(db, { count: 15000, days: 1095, seed: 1 })` from the browser console) and the six demo budgets from 36 months back (`addDemoBudgets(…, { monthsBack: 36 })`); Chrome 157 on a desktop (headless, driven by Playwright), the Vite dev server (Vue's development build), a persisted database; in that headless profile the central banks' 2026 year files failed to fetch, so 2026 GEL and KZT amounts computed as bounds and every load asked for them again in the background; medians of five runs:

- A transaction save (`transactions.create`, from the Transactions page): 41 ms with the budgets loaded, 22 ms with no budget: +19 ms, the counter working out the saved row's `budget_counts` inside the save's database transaction
- From a save to the budgets' new result: 460 ms (the transactions, the deleted ids and the tags read again, then the computation). The counts check that follows takes 88 ms more: the diff over every transaction's counts plus writing the saved row. After the step 2 final fix wave (a fresh profile, rates there, so not a clean comparison): a save 39 ms, its new result 301 ms, the check 64 ms more. Next step: re-read only the saved transaction instead of every one (final review)
- `budgets.load()`: 403 ms. Its reads wait for one another on the database lock: `transactions.list()` 186 ms, `deletedIds()` 85 ms, the tags 73 ms, `budget_counts` 30 ms (7,160 rows), the applied rates 8 ms, the nine budget lists (five tables) 5 ms; the computation itself 38 ms (57 ms with building the rate history)
- The Budgets page from the Transactions page: the first bar in 23 ms (the result kept in memory), replaced by the page's own reload after 316 ms. Opening the app on `/budgets`: the first bar at 806–883 ms from navigation start (two runs of five), ~0.5 s in the runs where "Add your first budget" did not show first; in 18 of 21 runs with a timeline of the store's results (8 of 8 where the label itself was checked) it shows for ~340 ms: the startup `loadIfAny()` and the page's `load()` race, and the load whose reads the other overtook still sets `loaded` and computes over the empty lists (`useBudgetsStore`'s `load` and `reread`). Fixed in the step 2 final fix wave (plan call 52): one load at a time, a page entered joins it (a caller after a write waits for it and loads once more), and a list read again meanwhile is read again before `loaded` is set; the startup's load joins the page's
- Startup with any budget: the store reads every transaction at once, so the Transactions page's first row shows at 570 ms instead of 184 ms (the budgets loaded at 540 ms). Fixed in the step 2 final fix wave (plan call 52): the startup's load waits until the Transactions page's first rows are on screen (`src/startupWork.ts`)
- The full `budget_counts` write (the first check after budgets exist, or after a merge that left every row stale): 7,160 rows (the transactions some budget's rule matched; a budget over every transaction would make all 15,010) in one database transaction that holds the lock for 187 ms, so a save landing then waits that long. Fixed in the step 2 final fix wave (plan call 53): 500 rows per database transaction, one read of the rows that differ and one upsert that skips equal rows (the same dataset, 7,150 rows, Chrome: one lock of 179 ms before, 110 ms in all and at most 10 ms per lock after; writing the same rows again 81 → 23 ms)
- `TransactionsRepository.deletedIds()` scans the table (no index serves `deleted_at_utc IS NOT NULL`): 85 ms at 15k rows with no tombstone, on every budgets load and after every save. Replaced in the step 2 final fix wave (plan call 54) by the counts rows minus the live transactions, each through a covering index: 92 → 55 ms and 72 → 47 ms in two runs (Chrome, the same dataset); reading every row in one scan instead was slower (308 ms against 183 + 72)
- The first start after adding the budgets also fetched three years of rates (785 applied rates); meanwhile a query waited up to 863 ms, and the database was busy until ~9 s. Once only; what held the lock then, and for so long, is not identified. That run's "budgets loaded at 60,133 ms" was the measuring script's own artifact, not the app: its marks loop awaited its 60-second lock probe, so it took the mark only when the probe ended; with the probe in a loop of its own the budgets loaded at 470–512 ms (three runs, empty `budget_counts`, rates already there)
- By the plan's rule (the Budgets page over 1 s, or a save more than 100 ms slower, on a desktop) no closed-period cache table is needed. Phones (estimate ×3–5): a save +60–95 ms, the full counts write 0.6–0.9 s, a load 1.2–2.0 s, opening the app on `/budgets` 2.4–4.4 s, a save's new budget result 1.4–2.3 s, the first transaction row at startup 0.6–0.9 s → 1.7–2.9 s
- **Import (measured 3 Dec 2026, Apple M4 Pro, headless Chromium, production build on vite preview, persisted IndexedDB):** "Import all as is" of 1,583 made-up lines took 2.25–2.27 s from click to result, with the longest gap of a 100 ms timer about 252 ms; of 4,956 lines, 8.7–8.9 s with gaps up to about 830 ms. Two review builds per Import (119 + 78 ms at 1,600 lines, 407 + 219 ms at 5,000) and snapshot reads of about 220 / 890 ms. A row decision at 1,600 lines: pickPreview about 138 ms, "Use this row" about 620 ms (gap up to 317 ms). The review screen at 1,600 lines: drop to review 0.4–0.9 s, a tick 16–25 ms, Show all about 555 ms with no long task over 50 ms. The main thread blocks up to ~0.8 s during a 5,000-line Import: a candidate for moving the Import's work off the main thread or yielding between batches.

### Known defects / open decisions

- PrimeVue's DatePicker rewrites its own field while an ISO date is typed ("2026-10-15" becomes "2026-10-051", and Enter then goes to 1 Oct); picking in the calendar works.
    - Closed for the transaction dialog: its dates are typed into a plain field (`DateInput`, with the DatePicker only as the calendar in a popover).
    - Done 2026-12-10 (stories build F4): Jump to a date uses `DateInput`.
- `accounts.balance_*` is a cache now (see "Account balances" under Done); the currency column is still named `currency` rather than `balance_currency`
- A sync conflict on an `accounts` row (edited on two devices) captures both sides' cached balance in its snapshot; the two may differ for no data reason. Cosmetic — matters only once a conflict viewer exists (strip `DERIVED_COLUMNS` from the snapshots then)
- Transactions list, known limit: on the PC (and a phone with the nav at the bottom), a pick in the Filter panel that makes the list shorter than the scroll offset closes the panel — the browser clamps the scroll, and PrimeVue closes a popover when its button's scroller scrolls; the list then opens at the reader's day. Seen in the 7N browser check two months down; a phone with the Filter button in the top bar keeps the panel open
- Resizing the window between 1280 and 390 px throws two Vue errors (`insertBefore` and `emitsOptions` of null), 3 times out of 3, on `main` and on the commit before the stories build's wave 1 (675a7d6); found in the Transactions seam review (P11), pre-existing, not looked into.
- App-wide, found in the budgets browser pass (P7, 14 Nov):
    - Selects are named by their value, not their label: a `<label for>` pointing at a PrimeVue `Select` names nothing, since the combobox it renders is a `span`, not a labelable element
- Settings persistence for items still living only in `useLayoutStore` defaults (e.g., `isTemporarilyToggled` resets on refresh — intentional, document if it stays that way)
