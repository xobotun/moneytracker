# Sync: stories

Prefix: SYNC
Mined: 2026-12-09 at commit a5e2a9e from the docs; compared with the tests and the code on 2026-12-10 (docs/stories/coverage/sync.md). Rules sourced to the app say so in Source.
Sources: docs/scenarios/2026-05-22-database-sync-scenarios.md; docs/plans/2026-05-27-sync-settings-design.md; docs/plans/2026-05-28-sync-backends-design.md; docs/plans/2026-10-26-sync-change-detection.md (§6 "As built"); docs/plans/2026-10-27-sync-base-hashes-plan.md; docs/plans/2026-05-28-sync-settings-plan.md and 2026-05-28-sync-backends-plan.md (grepped); docs/plans/2026-11-28-import-page-plan.md Task P9 and import-design §13; docs/plans/2026-10-26-category-vs-tag-decisions.md; docs/plans/2026-10-25-exchange-rates-decisions.md; docs/plans/2026-10-28-transactions-list-design.md §14; TASKS.md Done "Database sync — merge engine & orchestration core", "… settings UI, identity, and provider credentials", "… GitHub-CSV and SQLite-blob backends", "Review fixes (2026-10-18, before the first live sync)", "Sync — change detection", and To Do "Settings refactor (next)", "External sync — automatic flows and full UI" (with its known defects); CLAUDE.md "Per-device state", "Sync tables", "Cached (derived) columns"; REQUIREMENTS.md "Sync"; docs/plans/2026-12-10-stories-build-design.md (§1d, §2.4, §4.2, §4.4, §7.1); docs/plans/2026-12-10-stories-build-decisions.md (Pavel's answers of 2026-12-10).

A sync starts on its own (SYNC-13: a minute after a change, when the app opens, when the tab comes back) or with the "Sync now" button in Settings. What the scenarios doc says about a slow or roaming network and a blocking overlay while it syncs is decided but not built (see "Decided, not built yet").

## SYNC-01 Connect this device to a provider
The user picks where the data is kept (a GitHub repository, Supabase Storage or an S3-compatible bucket) and types the credentials, once per device.
Where: Settings, "Sync provider" section (phone and PC)

- **SYNC-01.1** (screen) The "Sync provider" section lets the user pick one active provider: None, Supabase, S3-compatible or GitHub; the three credential blocks are visible at once.
  Example: Settings shows None, Supabase, S3-compatible and GitHub with all three blocks of fields below; the user picks GitHub and it becomes the active provider.
  Source: sync-settings-design "Three credential blocks visible at once, one active via radio"; REQUIREMENTS "Sync".
- **SYNC-01.2** (data) The credentials of all three providers are kept whichever one is active, so switching to another provider and back loses nothing the user typed.
  Example: the user fills the GitHub block, switches the active provider to S3-compatible and back to GitHub: the repository, branch and token are still there.
  Source: sync-settings-design "Three credential blocks visible at once…"; REQUIREMENTS "Sync".
- **SYNC-01.3** (screen) A field is saved when it loses focus and the provider choice when it changes; there is no Save button.
  Example: the user types "example-owner/money-data" in GitHub's Repository field and tabs away: it is kept, and reopening Settings shows it.
  Source: sync-settings-design "Settings UI" ("All edits write through immediately on @blur … or @change").
- **SYNC-01.4** (screen) The blocks hold these fields: Supabase: URL, anon key, storage bucket; S3-compatible: endpoint, region, access key ID, secret key, bucket, object key; GitHub: repository ("owner/repo"), branch ("main" by default) and token. A secret (anon key, secret key, token) is typed into a masked field. The bucket defaults to "moneytracker".
  Example: a new device shows GitHub's Branch as "main" and Supabase's bucket as "moneytracker"; the token field shows dots, not the token.
  Source: sync-settings-design "Settings UI" and "EMPTY_PROVIDER_CONFIG"; sync-backends-design "Provider-config reshape" (GitHub's Path field dropped, which overrides the earlier design's Path field).
- **SYNC-01.5** (screen) Each provider block has a "Validate" button that pings the service with the typed credentials and shows success or failure beside it, without touching the data.
  Example: with a correct token, Validate on the GitHub block shows it is connected; with a mistyped token it shows a failure and the Settings page keeps working.
  Source: sync-backends-design "Auth and Settings UI" and "Settings UI — additions"; TASKS Done "… GitHub-CSV and SQLite-blob backends" (Validate).
- **SYNC-01.6** (screen) Under GitHub's Repository field a note always says to keep the repository private, and why: it holds all the data as plain CSV files and imports add the bank's lines as they came, with names, IBANs, card and ID numbers.
  Example: the user opens Settings on a fresh device with no network: the note is already under the Repository field.
  Source: import-decisions Round 4 (Pavel: "Please add a note in the settings that the github repo better be private for that exact reason."); import-design §13; import-page-plan Task P9 (the wording). See also STMT-10.1 (the bank lines are kept whole, unmasked).
- **SYNC-01.7** (screen) After a Validate that works, a public GitHub repository adds a warning beside "Connected." that anyone can read the data, the imported bank lines included, and that it should be made private on GitHub.
  Example: the user validates a token for a public repository: "Connected." shows with the warning; for a private one it shows without.
  Source: import-page-plan Task P9.
- **SYNC-01.8** (screen) Opening Settings never makes a network call; the sync rows show what this device has cached.
  Example: with the network off, Settings opens at once and shows the last sync's data from this device.
  Source: sync-settings-design "Cache the remote snapshot; never fetch from Settings"; REQUIREMENTS "Sync".
- **SYNC-01.9** (data) Sync settings and credentials are kept in this browser, in plain text, and never leave the device by sync; a second device needs its own provider settings.
  Example: the user configures GitHub on the laptop; the phone, after a sync of the data, still shows provider None until its own Settings are filled in.
  Source: sync-settings-design "Secrets stored plaintext in localStorage"; REQUIREMENTS "Sync" (the last bullet); CLAUDE.md "Per-device state".
  See also SYNC-14: a phone can take the GitHub settings from this one by hand, through a QR code; nothing travels by sync.
- **SYNC-01.10** (data) Unreadable or malformed stored sync settings do not stop the app: it starts with defaults for what it cannot read.
  Example: the stored provider settings are damaged text: the app opens, and Settings shows empty provider blocks with provider None.
  Source: TASKS Done "Review fixes (2026-10-18, before the first live sync)" ("Startup survives unreadable/malformed sync settings"); CLAUDE.md "Per-device state".
- **SYNC-01.11** (data) When the browser refuses to store sync settings, the Settings page still opens, with a device name kept for as long as the page stays open, and a setting the browser refuses shows "Could not save: this browser does not let the app store settings." right under that setting's field: the device name, the provider choice, or the provider field that was left. The form shows the stored value again, a refused pick of the provider included, and the provider in use does not change. A sync whose upload landed but which the browser does not let record it ends with the same message as its error.
  Example: the user opens Settings with the browser's site data blocked: the page shows "Chrome on Windows · 5c19e0a2" with the message under it. He types a GitHub token and tabs away: the message shows under the token field, which is empty again, and the active provider stays None; picking GitHub as the active provider shows the message under the choice, with None still picked.
  Source: TASKS To Do "Settings refactor (next)" (a failed write shows an error instead of failing silently or blocking the page); stories-build-design §2.4 (2026-12-10); stories-build-plan "Global Constraints" (the wording). app (2026-12-10): `src/sync/localState/deviceName.ts:34`; `src/views/useSyncSettings.ts:135,149,169,190,279`; `src/views/SettingsView.vue:408,598` and under each provider field (`:805`, the token).
- **SYNC-01.12** (screen) A change of the active provider or of its credentials takes effect for the next sync without reloading the app.
  Example: the user switches from None to GitHub, fills the block and presses Sync now at once: it syncs with GitHub.
  Source: sync-backends-design "Provider-config reshape" (the factory re-invoked, "No reload needed"); TASKS Done "Review fixes (2026-10-18…)" ("the backend follows provider changes without a reload").
- **SYNC-01.13** (screen) Under the bucket field of the Supabase block and of the S3-compatible block, a note always says to keep the bucket private, and why: it holds all the data in one database file and imports add the bank's lines as they came, with names, IBANs, card and ID numbers, as GitHub's note does (SYNC-01.6). The public-repository warning of SYNC-01.7 stays GitHub's alone.
  Example: the user who syncs to an S3-compatible bucket opens Settings: the note is under the Bucket field. Validate on the GitHub block of a public repository shows the warning there and nowhere else.
  Source: design §13 (the note is under the GitHub provider's fields); decisions Round 7; Claude's call 2026-12-10 (the unmasked-lines note under every provider); stories-build-design §2.4 (2026-12-10). app (2026-12-10): `src/views/SettingsView.vue:645,731` (the notes), `822` (GitHub's warning).
- **SYNC-01.14** (screen) Beside the GitHub token field, "Create a token" opens GitHub's fine-grained token page in a new tab, with the name, description, owner, repository, Contents read and write, and expiration pre-filled. It is enabled only once the repository reads `owner/repo`.
  Example: with "acme-co/budget-data" in the Repository field, the button opens the page with the name "Moneytracker sync · Pixel 8", owner acme-co, Contents read and write and an expiration of 365 days (GitHub's URL has no parameter that selects a repository, so the description names it and the user picks it on GitHub); with the field empty it is disabled and says "Enter the repository first".
  Source: MTKR-282; Pavel, 2026-12-13 (365 days: GitHub's docs allow 366, its form refuses it).
- **SYNC-01.15** (screen) While the Repository field reads `owner/repo`, a faint line under the token field says which repository to pick on GitHub, by its name without the owner; with the field empty or malformed the line is absent and "Enter the repository first" shows instead.
  Example: with "acme-co/budget-data" in the Repository field, the line reads "On GitHub, under Repository access, choose Only select repositories and pick budget-data." (GitHub's URL cannot pre-select the repository).
  Source: MTKR-282; Pavel, 2026-12-13.
- **SYNC-01.16** (sync) Once a sync has found the repository empty (SYNC-01.19), the GitHub block says, in faint text, that the repository needs at least one commit, beside a "Create a README" button that opens GitHub's new-file page in a new tab, for a README.md with one line on the Branch field's branch ("main" when the field is empty). The button is enabled once the repository reads `owner/repo`, and until then says "Enter the repository first", as "Create a token" does. A sync to an empty repository, one with no commit at all, fails with that advice and writes nothing; a repository whose only commit is a README syncs as a first upload on top of it, and the README stays.
  Example: after Sync now found "acme-co/budget-data" empty, "Create a README" opens https://github.com/acme-co/budget-data/new/main with the file name README.md and the line "Data of a money tracker app, written by the app. Don't edit the data/ files by hand." pre-filled. Sync now on a repository created without a README shows "Sync failed at …: The GitHub repository is empty. Add a first commit on GitHub (Settings → GitHub → Create a README), then sync again." Once the README is committed, Sync now uploads metadata.json, the data/<table>-NNNN.csv files and `.gitattributes` (SYNC-12.7) in one commit after the README's, and the README is still there.
  Source: MTKR-284; Pavel, 2026-12-13 ("Wait, so the problem is that I need to add a branch and a commit in the repo? I can do it myself. Just add a mention to the settings page."; the "Create a README" link, his idea the same day). GitHub answers 409 "Git Repository is empty." to a repository with no commit (docs.github.com, "Using the REST API to interact with your Git database"). SYNC-03.6's example corrected to match, 2026-12-13. This rule's example corrected 2026-12-13 (MTKR-287): that first upload also writes `.gitattributes`. app (2026-12-13): `src/sync/GitHubTransport.ts` (`GitHubEmptyRepositoryError`), `src/sync/githubTokenUrl.ts` (`githubReadmeUrl`), `src/views/SettingsView.vue` (the GitHub block).
- **SYNC-01.17** (data) GitHub's Branch is saved without its leading and trailing spaces, and as "main" when it is left empty; the field then shows what was saved, so "Create a README" (while it shows, SYNC-01.19) and the sync always use the same branch. A Branch that an earlier version stored empty is read as "main".
  Example: the user clears the Branch field and tabs away: the field shows "main" again, "Create a README" (while it shows) opens …/new/main and Sync now reads and writes the branch main. " money " is saved as "money". A device that stored an empty Branch before this was built syncs with main without the user touching the field.
  Source: MTKR-287 (the review of MTKR-284, 2026-12-13: the README link fell back to main while the sync asked GitHub for a branch with no name); SYNC-01.4 ("main" by default). app (2026-12-13): `src/sync/localState/providerConfig.ts` (`githubBranch`), `src/views/useSyncSettings.ts` (the save).
- **SYNC-01.18** (screen) A Branch that git would refuse as a branch name is not saved: the message ""<name>" is not a valid branch name: <what is wrong>." shows under the Branch field, naming the part that breaks the rule, and no network call is made. The field keeps the typed text so it can be corrected, the stored branch stays as it was (so the sync and "Create a README", while it shows, keep using it; the link follows the stored branch while the field holds a refused name), and the other settings are saved as usual. A branch that an earlier version stored invalid shows the message from the start, and stays stored until the field holds a valid name. The rules are those of `git check-ref-format --branch`: no space, control character, `~ ^ : ? * [` or backslash; no `..`, `@{`, `//`; not starting with `-` or `/`, nor ending with `/` or `.`; no part between slashes starting with `.` or ending with `.lock`; not `HEAD`. Should GitHub still answer a branch write with a 422 saying the name is not a valid ref name (a name stored by an earlier version), or the name breaks the rules above, the sync fails at once with "GitHub refused the branch name "<name>". Change the Branch field in Settings → GitHub to a valid git branch name, then sync again.", instead of retrying five times; a 422 that says "not a fast forward" or "Reference already exists" on a valid name stays a lost race (SYNC-12.8). A branch whose path runs through another branch (Branch "money/2026" while "money" exists, or the other way round) is answered "Reference update failed", retried like a lost race, and when the retries run out the sync fails with "GitHub could not create the branch "money/2026": another branch's name runs through it (for example "money" and "money/2026" cannot both exist). Choose another Branch name in Settings → GitHub, or delete or rename that branch on GitHub.", not guessing which branch is in the way. The name check applies only to creating a branch: an update runs after the branch was found, so GitHub holds that name.
  Example: typing "my data" and tabbing away shows ""my data" is not a valid branch name: it cannot hold a space." and the stored branch stays "money"; "feature/budget-data" and "release/v1.0" are saved.
  Source: MTKR-299 (the review of MTKR-287, 2026-12-13, and its own review, 2026-12-15); `git check-ref-format` documentation; GitHub's answers as reported (octokit.rb #675; rest-api-description#4887) and recorded in a probe (sapientpants/software-factory PR #31). app (2026-12-15): `src/sync/githubBranchName.ts` (`githubBranchProblem`), `src/views/useSyncSettings.ts` (`githubBranchError`, `githubBranchInUse`), `src/sync/GitHubTransport.ts` (`lostOrInvalid`, `GitHubInvalidBranchError`, `GitHubBranchBlockedError`).
- **SYNC-01.19** (screen) The faint line and "Create a README" (SYNC-01.16) show only while the last sync failed because the repository has no commit at all, for the repository and branch the fields hold now. They are hidden before any sync has failed, once a sync succeeds, while any other error is the last one (a bad token, no `metadata.json`, a refused or blocked branch, the network), and as soon as the Repository or Branch setting differs from what that failed sync ran against. The app keeps the failure's kind with its repository and branch beside the last sync error in this device's storage, never reading the message text; a stored value that is not of that shape counts as no failure of this kind. The repository and branch are those stored when the sync started, whatever the fields say by the time it fails. Another open tab shows a change to the stored error as soon as the browser tells it of the write (the `storage` event), whether or not that sync merged anything.
  Example: a new user opens Settings → GitHub and sees no README button. Sync now on a repository with no commit fails with "The GitHub repository is empty. Add a first commit on GitHub (Settings → GitHub → Create a README), then sync again." and the line and the button appear. Changing the Branch to "data", or Sync now succeeding after the README was added, hides them again; a sync that fails with a bad token or a missing `metadata.json` shows no button, as a README would not fix that.
  Source: MTKR-320; Pavel, 2026-12-15 ("'Create a README' button in the settings should be visible only when the repo is unusable. If everything is great, do not show it."). app (2026-12-15): `src/sync/localState/syncError.ts`, `src/views/useSyncSettings.ts` (`recordSyncError`), `src/views/SettingsView.vue` (`showReadmeHelp`).

## SYNC-02 Name this device
The user gives each device a name he recognises, so sync records say who uploaded last.
Where: Settings, "This device" section (phone and PC)

- **SYNC-02.1** (data) A device starts with a name built from its browser and system plus an 8-character random suffix, minted once and then kept across sessions.
  Example: a first visit on Chrome under Windows gives a name like "Chrome on Windows · a3f4b7e1"; reopening the app shows the same name.
  Source: sync-settings-design "Replace deviceId with deviceName" and "Per-concern modules"; REQUIREMENTS "Sync".
- **SYNC-02.2** (screen) The name is an editable field, saved without its leading and trailing spaces when it loses focus; a name left empty is not saved, and the field shows the stored name again. Help text says that the name identifies the device when syncing, that each device needs a name of its own, and that renaming causes one harmless re-merge on the next sync.
  Example: the user changes "Chrome on Windows · a3f4b7e1" to " Office laptop " and tabs away; the field keeps "Office laptop". He clears the field and tabs away: it shows "Office laptop" again, and a reload shows the same.
  Source: sync-settings-design "Settings UI" (This device); stories-build-design §2.4 and §7.1 call 6 (2026-12-10). app (2026-12-10): `src/views/useSyncSettings.ts:149-167`; `src/views/SettingsView.vue:412`.
- **SYNC-02.3** (sync) After a rename, the next sync merges instead of simply uploading, changes no data, and the sync after it is back to normal.
  Example: "Office laptop" was the last to upload and nothing changed since; the user renames it to "Work PC" and presses Sync now: the sync merges the device's own data with itself and uploads, and the data on both sides is the same as before.
  Source: sync-settings-design "Replace deviceId with deviceName" (trade-offs accepted on purpose).
- **SYNC-02.4** (data) Each device should have a name no other device has, and a shared name loses no data: a sync that finds the remote last written under this device's name, but not as the upload this device recorded after its own last sync, merges instead of uploading over it. Settings then says "The remote was last written under this device's name by another device. Give each device its own name." Settings does not refuse a name another device has. The same note shows, with no other device involved, after this device lost its sync records (cleared site data, or an upload the browser did not let it record) and kept or was given its old name again, since these cases look alike. Known limit: the device keeps one record of its last sync for all providers, so the first sync after switching to another provider and back shows the note once, and the sync after it is normal.
  Example: the phone is renamed "Office laptop" like the laptop; the phone holds 3 transactions, and the laptop, which uploaded last, 40. The phone's Sync now merges: the phone and the remote hold all 43, and Settings shows the note. The laptop's next sync merges the phone's upload the same way.
  Source: sync-settings-design "Two user-renamed devices can collide" ("the user's call"); TASKS To Do "External sync" ("Device names must be unique"); stories-build-design §2.4, §4.2 and §7.1 call 4 (2026-12-10: warn at sync time, no refusal in Settings). app (2026-12-10): `src/sync/syncOrchestrator.ts:35-50`; `src/views/SettingsView.vue:543-550`. The provider-switch limit: the manager's ruling of 2026-12-10 (stories build, F5 fix round 1; the record of the last sync is one slot, `src/sync/localState/remoteSnapshots.ts:20`).
- **SYNC-02.5** (data) The device name stays on the device; it is not synced and a second device does not take it over.
  Example: renaming the phone "Anna's phone" leaves the laptop's name as it was after both sync.
  Source: REQUIREMENTS "Sync" (the last bullet: device name per device, never synced); CLAUDE.md "Per-device state".

## SYNC-03 Sync when I choose to
The user presses "Sync now" to bring this device and the provider to the same data.
Where: Settings, "Sync status" section (phone and PC)

- **SYNC-03.1** (screen) "Sync now" is always in Settings; it is disabled while the active provider is None and while a sync is running.
  Example: with provider None the button is disabled; with GitHub set it works, and during a running sync it is disabled again.
  Source: sync-backends-design "Settings UI — additions" (Sync now disabled when); scenarios "When sync runs" (always present in Settings).
- **SYNC-03.2** (sync) Only one sync runs at a time, even when the app is open in two tabs: Sync now pressed while another tab of the same browser syncs starts nothing and says "Another tab is syncing. Try again when it finishes." A tab closed or reloaded in the middle of a sync does not hold up the next one. In a browser that cannot coordinate its tabs, only the guard within one tab applies.
  Example: the user presses Sync now in one tab, then in another tab of the same browser while the first is still syncing: the second shows the message and does not sync. Once the first has finished, Sync now in the second tab syncs.
  Source: TASKS Done "Review fixes (2026-10-18…)" ("one sync at a time across page instances"); stories-build-design §2.4 and §4.4 (2026-12-10); stories-build-plan "Global Constraints" (the wording). app (2026-12-10): `src/views/useSyncSettings.ts:224-251`; `src/views/SettingsView.vue:514`.
- **SYNC-03.3** (sync) When the remote's database is the same as this device's, a sync merges nothing. It uploads only when neither holds a home time zone: then it sets this device's zone as the home zone (TZ-16.5) and uploads it, unless this device cannot tell its zone or a newer app wrote the remote.
  Example: the laptop synced a minute ago and nothing changed anywhere; Sync now finishes with nothing uploaded and nothing merged. On a laptop that never had a home zone, the same sync sets Europe/Berlin as the home zone and uploads it once.
  Source: scenarios §1 (same hash: don't sync); TZ-16.5 and the pre-flight ruling on the seed (Pavel, 2026-12-10: "Or to the timezone of the first device that initialized the github repo, actually."); S1 review r2 M2′. app (2026-12-11): `src/sync/syncOrchestrator.ts:200-206`; `src/views/useSyncSettings.ts:310`; `src/views/SettingsView.vue:127` (`syncedLabel`: "set the home time zone to this device's (<city>) and uploaded it").
- **SYNC-03.4** (sync) When this device made the last upload, a sync merges nothing: it uploads this device's data if it changed since, and does nothing otherwise.
  Example: the laptop uploaded on Monday and added two transactions since: Sync now uploads the laptop's database whole. With nothing added, it does nothing.
  Source: scenarios §2.1.
- **SYNC-03.5** (sync) When another device made the last upload, a sync always merges the two sets of rows, then uploads the result.
  Example: the phone uploaded after the laptop's last sync; the laptop's Sync now takes the phone's rows into the laptop's database and uploads the merged result.
  Source: scenarios §2.2.
- **SYNC-03.6** (sync) The first sync into an empty remote uploads this device's data as it is; no conflict handling applies.
  Example: the user points the laptop at a new repository that holds only its README (with GitHub, a repository needs its first commit: SYNC-01.16) and presses Sync now: the repository gets all of the laptop's rows.
  Source: scenarios §1 ("First sync").
- **SYNC-03.7** (sync) The first sync of a device that already holds data, against a remote that already holds another device's data, merges the two without asking: the rows of both sides are kept, and a row both sides hold with different content is settled by the conflict rules and reported as a conflict.
  Example: the laptop holds 300 transactions entered on its own, and the user sets it up against a repository the phone filled with 500 others: after Sync now the laptop and the repository hold all 800.
  Source: scenarios §1 ("First sync") and §2.2; sync-change-detection §6.3 (no base: the merge uses the cutoff, the epoch when there is none); stories-build-decisions "SYNC-03.7 The first sync of a device that already holds its own data" (Pavel, 2026-12-10: pick B, keep merging without asking; "independently created entries are highly unlikely to have uuids collided", and devices normally start empty and connect to the existing repo); stories-build-design §1d (2026-12-10). app (2026-12-10): `src/sync/syncOrchestrator.ts:202-222`.
- **SYNC-03.8** (screen) After a sync, the "Sync status" rows refresh: when this device last synced, who uploaded, the hashes.
  Example: right after Sync now the "Last sync" row shows the time just now and this device's name as the uploader.
  Source: sync-backends-design "Settings UI — additions" ("The existing rows … refresh").
- **SYNC-03.9** (sync) A sync that fails to write what it merged into this device leaves the old data intact: the merge is one atomic step.
  Example: the app is closed in the middle of a sync: after reopening, this device holds either its rows from before the sync or the fully merged rows, never half of each.
  Source: scenarios "Sync algorithm" step 7 (single atomic transaction).
- **SYNC-03.10** (sync) A remote that holds data is never taken for an empty one: with GitHub, a branch with any CSV file in `data/` but no metadata.json stops Sync now with a message that names the missing metadata.json and the ways out. That sync neither merges nor uploads: the files on GitHub and this device's rows stay as they were, a home zone seed included (SYNC-03.3).
  Example: someone deleted metadata.json on GitHub, and data/tags-0001.csv and the other files the phone uploaded are still there. The laptop's Sync now shows "Sync failed at …: The GitHub repository holds data files (data/*.csv) but no metadata.json, so the app can neither merge them nor write over them. Restore metadata.json from the repository's history on GitHub, or point Settings → GitHub at another branch or a new repository with a README, then sync again." The phone's files on GitHub are unchanged.
  Source: MTKR-298 (the review of MTKR-287, 2026-12-13: such a remote took the first-sync path, and the upload wrote this device's files over the remote's without a merge). Claude's call, 2026-12-13: refuse, not merge at a guessed schema version. Only metadata.json records which app version wrote the files, so a remote from a newer app could not be stopped (SYNC-09.3). The tables and CSV headers do not tell every version apart, and a remote that lost one file may have lost others. app (2026-12-13): `src/sync/GitHubCsvBackend.ts` (`GitHubMissingMetadataError`, `getMetadata`, `tryUpload`).
- **SYNC-03.11** (sync) With Supabase or S3 too, a remote that holds data is never taken for an empty one: a bucket that holds the database file but not its metadata sidecar stops Sync now with a message that names both files and the ways out. That sync neither merges nor uploads: the bucket's files and this device's rows stay as they were, a home zone seed included (SYNC-03.3). A bucket with neither file still gets the first upload (SYNC-03.6), and so does one whose database file was deleted after such a refusal.
  Example: someone deleted moneytracker.sqlite.json in the S3 bucket's console, and the moneytracker.sqlite the phone uploaded is still there. The laptop's Sync now shows "Sync failed at …: The bucket holds the database file moneytracker.sqlite but not its metadata file moneytracker.sqlite.json, so the app can neither merge it nor write over it. Restore moneytracker.sqlite.json from the bucket's earlier versions if it keeps them, delete moneytracker.sqlite if a first sync that failed left it there, or point Settings at another bucket or, with S3-compatible, another object key, then sync again." The phone's file in the bucket is unchanged.
  Source: MTKR-300 (found while fixing MTKR-298, 2026-12-14: such a bucket took the first-sync path, and the upload wrote this device's database file over the remote's without a merge). Claude's call, 2026-12-14: refuse, as SYNC-03.10 does, rather than merge the file without its sidecar, which is the remote's record of who uploaded what and the compare-and-swap handle. An upload writes the database file before the sidecar (SYNC-12.6), so a first upload stopped between the two leaves this same state, one no device has agreed on: hence the way out of deleting the file. Making that upload safe is MTKR-79's. Any answer to the check for the file other than "there" or "not found" (a 403, a 500) fails the sync and is never taken for an empty bucket. app (2026-12-14): `src/sync/SqliteBlobBackend.ts` (`BlobMissingSidecarError`, `getMetadata`, `tryUpload`); `src/sync/BlobTransport.ts` (`hasBlob`).

## SYNC-04 See what the last sync did
The user wants to know whether it worked, who last touched the remote, and what was discarded.
Where: Settings, "Sync status" section (phone and PC)

- **SYNC-04.1** (screen) "Sync status" shows the last sync of this device (when, who uploaded, the data's short hash), the hash of the current local database with a "Recompute" button and whether it matches the last sync, and the last seen remote; it is read from this device's own record.
  Example: after a sync the row reads "Uploaded by: Office laptop (this device)"; the local hash shows "(matches last sync)" until the user adds a transaction and presses Recompute, which then shows a different hash.
  Source: sync-settings-design "Settings UI" (Sync status) and "useSyncSettings"; REQUIREMENTS "Sync".
- **SYNC-04.2** (screen) [retired 2026-12-12: replaced by SYNC-04.9; Sync now caches the remote snapshot] The "Last seen remote" row says "No remote connection" until a snapshot of the remote has been cached; today nothing caches one, so it keeps saying so even after a successful Sync now.
  Example: a device that has synced ten times shows "No remote connection" under "Last seen remote".
  Source: sync-settings-design "Cache the remote snapshot"; TASKS To Do "Settings refactor (next)" (item 3: "nothing writes `lastFetchedRemoteSnapshot` today").
- **SYNC-04.9** (screen) The "Last seen remote" row says "No remote connection" until a snapshot of the remote has been cached; a successful Sync now caches the remote's metadata (uploader, time, hash) as it is after the sync, and the row shows it. A remote that cannot be read, or storage that refuses the write, leaves the row as it was and does not fail the sync.
  Example: a device that has never synced shows "No remote connection"; after its first successful Sync now the row shows this device's name as the uploader.
  Source: MTKR-32.
- **SYNC-04.3** (screen) The sync times in Settings are written in the user's time and date format setting (CONF).
  Example: with the 24-hour time setting the "Last sync" row reads a 24-hour time.
  Source: TASKS Done "Navigation & layout" (the format settings apply to "sync times"); transactions-list-design §14 (Pavel's additions, 7B: "Settings sync times").
- **SYNC-04.4** (screen) When a sync fails, an error message shows beside "Sync now" with the time it happened, and stays until the next successful sync clears it.
  Example: Sync now with the network off shows an error with the time; after the network is back and the sync works, the message is gone.
  Source: sync-backends-design "Settings UI — additions" and "New localState slot" (`lastSyncError`: time and message, cleared on the next successful sync).
- **SYNC-04.5** (screen) After a sync, a summary shows, with the number of conflicts the merge met.
  Example: the phone and the laptop both edited the same transaction; the laptop's Sync now shows a summary that counts one conflict.
  Source: TASKS Done "Review fixes (2026-10-18…)" ("'Sync now' reports an aborted sync … and shows a summary incl. conflicts"). app (2026-12-10): `src/views/SettingsView.vue:537-541`; the summary shows a count, it does not name the conflicts.
- **SYNC-04.6** (screen) The sync summary shows the decision label and a count of conflicts; tag repairs are inside that count; there is no per-row text.
  Example: The sync undid one tag merge and settled two conflicts: the summary shows its decision label and a count of three.
  Source: category-vs-tag-decisions "Loops" ("the later move is undone and the sync result says so"); TASKS Done "Review fixes (2026-10-18…)". app (2026-12-10): `src/views/SettingsView.vue:96-101,537-541`.
- **SYNC-04.7** (sync) A conflict is reported once, by the device whose merge meets it; the other device later takes the settled row as a one-sided change.
  Example: the phone and the laptop edited the same budget; the laptop syncs first and reports the conflict; when the phone syncs next, it takes the laptop's winner and reports nothing.
  Source: sync-change-detection §6 "Effects on the outcomes".
- **SYNC-04.8** (sync) Rows each device works out for itself (the budgets' counts) settle their conflicts without a report.
  Example: both devices recomputed the counts of one transaction at different moments: the merge picks one and the summary lists no conflict for it.
  Source: scenarios "Conflict resolution" (`budget_counts` exception); CLAUDE.md "Sync tables" (`RECOMPUTED_TABLES`). See also GAUGE-19.7 for the budgets' counts, and TAGS-04.17 for pictures, whose conflicts are not reported either.
- **SYNC-04.10** (sync) Exchange rates resolved by each device itself settle their conflicts without a report, to the same row on both devices.
  Example: the phone resolved the EUR/USD rate for 2 May in the morning and the laptop in the evening, with another `reference_date`: after both sync the two hold one and the same row, and the summary lists no conflict. A rate the user typed still outranks (SYNC-06.4).
  Source: MTKR-148; CLAUDE.md "Sync tables" (`RECOMPUTED_TABLES`).

## SYNC-05 Two devices change different things
The user adds a transaction on the phone and an account on the laptop, and both end up with both.
Where: Settings, "Sync now" on each device (phone and PC)

- **SYNC-05.1** (sync) A row changed on only one device is taken by the other device and kept as it is, with no conflict.
  Example: the phone adds a transaction of 12.50 € and the laptop adds an account "Wallet"; after both press Sync now (the laptop last), both hold the transaction and the account.
  Source: scenarios "Sync algorithm" step 6; sync-change-detection §4A.
- **SYNC-05.2** (sync) A change made offline long before it is uploaded is still seen as a change; it cannot slip past the other device's last-sync time.
  Example: at 10:01 the phone, offline, deletes a transaction. At 10:03 the laptop uploads something unrelated; at 10:04 the phone syncs and the delete reaches the remote. At 10:05 the laptop edits the transaction, and at 10:06 syncs: the transaction ends deleted on both devices and the discarded edit is reported; before this was built the delete was lost on both devices without a word.
  Source: sync-change-detection §1 (the table) and §5 (decided 2026-10-27, option A); TASKS Done "Sync — change detection".
- **SYNC-05.3** (sync) The same change made on both devices is no conflict and no duplicate.
  Example: the phone and the laptop each rename the tag "Cafe" to "Cafes" (the same content); after the sync one tag "Cafes" exists and no conflict is reported.
  Source: scenarios "Conflict resolution" (byte-identical versions); sync-change-detection §4 (table: "The same edit on both devices: no conflict").
- **SYNC-05.5** (data) Rows are merged parent before child, so a transaction created on one device for an account created on the other arrives with its account.
  Example: the laptop creates the account "Wallet" and the phone, which had already synced Wallet, adds a transaction on it; after the next syncs the laptop holds the transaction under Wallet.
  Source: scenarios "Sync algorithm" step 6 (parent tables before child tables); CLAUDE.md "Sync tables" (`SYNC_TABLES`, parents before children).

## SYNC-06 Two devices change the same thing
The user edits one transaction, budget or account on the phone and on the laptop, or edits on one and deletes on the other.
Where: Settings, "Sync now" (phone and PC)

- **SYNC-06.1** (sync) When both devices changed the same row, the row with the latest edit (or delete) time wins as a whole: its fields are not mixed with the other's.
  Example: offline, the phone changes a transaction's amount to 20.00 € at 10:00 and the laptop changes its description to "lunch" at 10:05: after the sync both devices hold the laptop's row (the old amount, "lunch"); the phone's amount change is discarded and reported.
  Source: scenarios "Conflict resolution" (last-writer-wins at row granularity: "an accepted limitation of the PoC").
- **SYNC-06.2** (sync) When one device deleted a row and the other edited it, the delete wins, even when the edit is later; the discarded edit is reported.
  Example: the phone deletes a transaction at 10:00; the laptop edits it at 10:30; after the sync the transaction stays deleted on both, and the sync result lists the laptop's edit as discarded.
  Source: scenarios "Conflict resolution" (the delete wins); sync-change-detection §1.
- **SYNC-06.3** (sync) On an exact tie, both devices pick the same winner, by the content of the rows, never "mine".
  Example: two copies of a row with the same edit time but different notes: the copy whose content sorts greater wins on the phone and on the laptop alike.
  Source: scenarios "Conflict resolution" (exact tie).
- **SYNC-06.4** (sync) Some rows win whatever the times: a manual exchange rate beats an automatic one; a rate found beats an empty one; between two manual ones the newest wins.
  Example: the phone has typed a manual USD/EUR rate for 3 Dec; the laptop, later, auto-filled the same day with a central bank's rate: after the sync both devices use the manual rate.
  Source: exchange-rates-decisions "`applied_rates` … Syncs" (`ROW_RANK`); scenarios "Conflict resolution" (`ROW_RANK`).
- **SYNC-06.5** (sync) A budget, a group or a named period is one row with its whole history: edited on two devices, the later edit wins with all its history entries, and the other's edit is reported; the losing edit stays visible in the GitHub history only.
  Example: the phone adds a limit change from 1 Jan to the budget Food and the laptop, later, renames Food: after the sync both hold the laptop's row, with its history as the laptop had it.
  Source: CLAUDE.md "Budgets" ("So a row syncs as a whole, latest wins"). See also ACCT-08.6, ACCT-08.7 and ACCT-10.6 (corrections), ACCT-05.8 (an account's deleted group) and ACCT-11.6 (a deleted account used offline on another device).
- **SYNC-06.8** (sync) [gap] Two edits to different fields of the same row (the phone changes a transaction's amount, the laptop its category) cannot be told from a true overwrite: one edit is lost, and the conflict email that was meant as the safety net is not built, so the user has no record of what was discarded other than the sync summary.
  Example: the phone changes the amount to 20.00 € and the laptop sets the category Food, both offline; after the sync one of the two is gone on both devices. Whether the user can find out what was lost, after the summary is closed, is not recorded.
  Source: scenarios "Conflict resolution" (the quote on field granularity; the email "is deferred"); TASKS To Do "External sync" (conflict-notification email). App today (2026-12-10): row-level latest-wins; the lost edit is only in the conflict list the summary counts; no email, no viewer, `src/sync/resolveConflict.ts`; `src/views/SettingsView.vue:537`. Claude's call 2026-12-10: the losing edit of a row conflict stays listed in the sync summary; to build, see TASKS.md "Testing".
- **SYNC-06.9** (sync) When two devices both deleted the same budget move, the sync settles it without a report, since the move is deleted either way: only the delete times differ.
  Example: the laptop redoes the IKEA purchase's spread, which deletes its two old moves, while the phone, offline, deletes the purchase, which deletes the same two moves: after the sync both are deleted on both devices, and Settings counts no conflict for them. A move deleted on one device and edited on the other is still reported (SYNC-06.2).
  Source: MTKR-162; stories-build part 2 final review, M2. app (2026-12-12): `src/sync/mergeEngine.ts` (`TOMBSTONES_SETTLED_TABLES` in `src/sync/syncColumns.ts`).
- **SYNC-06.10** (sync) A reported conflict on an account carries both sides' rows without the cached balance, which may differ between the devices for no data reason and is rebuilt after the merge.
  Example: the phone and the laptop both rename Cash while their cached balances differ; the conflict lists the two names and no balance.
  Source: MTKR-195; CLAUDE.md "Cached (derived) columns" (`DERIVED_COLUMNS`). app (2026-12-15): `withoutDerivedColumns` in `src/sync/mergeEngine.ts`.

## SYNC-07 Tags changed on two devices
The user merges, moves, deletes or renames tags on two devices, and the app has to end with a tag tree that makes sense on both.
Where: Settings, "Sync now"; the Tags page and the Transactions page show the outcome (phone and PC)

- **SYNC-07.1** (sync) When two devices merge tags into each other, the later merge is undone and the sync result says so.
  Example: the phone merges "Cafe" into "Coffee" and the laptop, later, merges "Coffee" into "Cafe": after the sync one of them stays live again and the sync result reports the undone merge.
  Source: scenarios "Tag repairs" step 1; sync-change-detection §6 (the merge-cycle case is reported once).
- **SYNC-07.2** (sync) Everything that used a tag merged on another device now uses the live tag: transactions, accounts, child tags, tag details, and the tags named in budget rules, salary rules and a journey period's journey; none of those rows gets a new timestamp.
  Example: the laptop merges "Cafe" into "Coffee" while the phone, offline, tags a new transaction "Cafe" and a budget rule names "Cafe": after the sync both hold the transaction and the rule under "Coffee".
  Source: scenarios "Tag repairs" step 2; category-vs-tag-decisions (merge: "a device that used X before it synced the merge is redirected to Y on its next sync"). See also BUDGET-09.1 and PERIOD-04.10.
- **SYNC-07.3** (sync) A category that was deleted on one device while a live expense or income on another still uses it comes back (one that only a transfer or a correction uses: SYNC-07.10). So does an account, merchant, place or journey deleted on one device that another device used, offline, in a way the deleting device never saw: a new row with it, a row the deleting device had elsewhere moved onto it, or a tag merged into it that a row uses (ACCT-11.6, TAGS-07.7). The sync result of the device whose merge restores it counts the undone delete among its conflicts; the other device takes the restored row with no note. A limit: when that device's upload loses a race with another device's sync, its sync tries again, finds the row already live and reports nothing; the restore is then reported only if the racing device's own merge restored the row too, and otherwise on no device.
  Example: the laptop deletes the category "Gifts" and syncs; the phone, offline, records an expense in "Gifts", then syncs: "Gifts" is live again on both, the phone's sync result counts the undone delete, and the laptop's next sync reports nothing. The same goes for a merchant "Corner Café" the laptop deleted while the phone, offline, recorded a coffee there.
  Source: scenarios "Tag repairs" step 3; Pavel, 2026-12-10 (decisions record, ACCT-11.6 and TAGS-07.7): pick A; stories-build-design §8.3; part 2 pre-flight ruling B2; part 2 plan, Task A4 (reported once, by the merge that restores it; manager, 2026-12-10); app (2026-12-10): `src/sync/repairTags.ts:187`, `src/sync/repairAccounts.ts:71`.
- **SYNC-07.4** (sync) The children of a tag deleted or merged on another device move to its nearest live ancestor, or to the top level.
  Example: the laptop deletes "Food"; the phone, offline, adds "Snacks" under it; after the sync "Snacks" sits at the top level.
  Source: scenarios "Tag repairs" step 4.
- **SYNC-07.5** (sync) When two devices create a loop by moving tags under each other, the tag moved last goes back to its other parent (or the top level) and the sync result says so.
  Example: the phone moves "Groceries" under "Food" while the laptop, offline, moves "Food" under "Groceries": after the sync the later of the two moves is undone, so the tree has no loop.
  Source: scenarios "Tag repairs" step 5; category-vs-tag-decisions "Loops".
- **SYNC-07.6** (sync) A tag renamed on one device and deleted or merged on another stays deleted or merged, and the rename is reported as discarded.
  Example: the phone renames "Cafe" to "Cafe & bar" while the laptop merged "Cafe" into "Coffee": after the sync "Cafe" stays merged into "Coffee", and the rename is listed as lost.
  Source: sync-change-detection §6 "Effects on the outcomes" (two convergence tests changed outcome on purpose).
- **SYNC-07.7** (sync) A tag restored on one device is kept when the other device merged the restored tag's parent, with no conflict reported.
  Example: the laptop merges the parent "Travel" into "Trips"; the phone restores the deleted child "Taxi" from Undo: after the sync "Taxi" is live and no conflict is reported for it.
  Source: sync-change-detection §4A and §6.1 (`merges.spec.ts` case "keeps a restore when the other device merged the restored tag's parent").
- **SYNC-07.8** (sync) Every device that meets the same state ends with the same tag rows, including a device that restores a restore the other device made.
  Example: the phone and the laptop both repair the same category restore: after both have synced twice, their tag lists are identical.
  Source: scenarios "Tag repairs" (the closing paragraph); CLAUDE.md "Sync tables" (repairs must make the devices converge).
- **SYNC-07.9** (sync) When both devices deleted a tag, the one that was merged wins over the plain delete, so its references still go where the merge sent them.
  Example: the phone merged "Cafe" into "Coffee"; the laptop deleted "Cafe" plainly: after the sync "Cafe" is still a merged tag pointing to "Coffee".
  Source: scenarios "Conflict resolution" (merged tombstone wins).
- **SYNC-07.10** (sync) A category deleted on one device while only transfers or corrections used it stays deleted after a sync when the deleting device had those uses in view: they keep it, hidden (TAGS-07.4), and no conflict is reported. One that another device put, offline, on a transfer or a correction the deleting device never saw comes back, as a merchant does (TAGS-07.7), and only the sync that brings the delete and the new use together counts the undone delete.
  Example: the laptop deletes Savings, which 12 transfers use: after both sync it stays deleted on both, hidden on the 12. Had the phone, offline, filed a new transfer under Savings, Savings would be live again on both, and the phone's sync would count the undone delete.
  Source: MTKR-291 (Pavel, 2026-12-14: "Expenses and incomes always must have a category. Transfers and corrections normally don't have it. Though they may."); TAGS-07.7 (Pavel, 2026-12-10, pick A: a use the deleting device never saw restores); category-optional-design §7.

## SYNC-08 Work offline and sync later
The user keeps tracking money with no network and catches up when it is back.
Where: the whole app; Settings for the sync (phone and PC)

- **SYNC-08.1** (sync) Without a network the app works fully against its local database; what was entered goes to the provider at the next successful sync.
  Example: on a flight, the user adds 8 transactions on the phone; at the hotel wifi he presses Sync now and the laptop gets all 8 after its own sync.
  Source: REQUIREMENTS "Sync" ("Offline-first"); scenarios (intro).
- **SYNC-08.2** (screen) Sync now with no network, or with the provider unreachable, shows an error and changes no data.
  Example: Sync now in airplane mode shows an error beside the button, and the 8 new transactions are still on the phone.
  Source: sync-backends-design "Settings UI — additions" (errors shown inline); TASKS Done "Review fixes (2026-10-18…)" (every request with a timeout).
- **SYNC-08.3** (sync) A change made while a sync is running is not lost: it stays on the device and goes with the next sync. The app does not freeze edits during a sync.
  Example: the user presses Sync now and adds a transaction a second later; that transaction is on the phone after the sync and reaches the laptop after the phone's next sync.
  Source: TASKS To Do "External sync" ("Freeze edits while a sync runs": "The upload exports a copy, so a later write only waits for the next sync"; the freeze itself is not built).
- **SYNC-08.4** (screen) When a sync has merged rows from another device, the pages show them: currency formats and budgets are read again after Sync now, and the Transactions page when it is shown again.
  Example: the phone's transaction appears on the laptop's Transactions page after the laptop's Sync now, when the user goes to the page.
  Source: transactions-list-design §14 (7D: `afterSync`; "Note, 15 Nov: `afterSync` also reloads the budgets") and §10 ("The list reloads when it is shown again (after a sync elsewhere…)"); TASKS Done "Currency formats" ("after 'Sync now'").
- **SYNC-08.5** (sync) When the merge is done but the upload then fails, the merged rows stay on this device, the pages show them, and the error is shown.
  Example: the laptop merges the phone's rows, then the connection drops before the upload: the laptop's pages show the phone's rows, an error is shown, and the next Sync now uploads.
  Source: scenarios "Sync algorithm" step 8 (last bullet, `SyncDeps.onMerged`); transactions-list-design §14 (7D note of 15 Nov); CLAUDE.md "Sync tables".
- **SYNC-08.6** (sync) When another device uploaded while this device was merging, the sync merges again against the newer remote, up to five attempts with a pause between them; it never overwrites the other device's upload.
  Example: the laptop starts a merge; the phone uploads half a minute later; the laptop's upload is refused, it merges with the phone's new upload and uploads again, and both devices' changes are in the remote.
  Source: scenarios "Sync algorithm" step 8; TASKS Done "Database sync — merge engine…" (at most 5 attempts with backoff).
- **SYNC-08.7** (screen) When all attempts to upload lose to other devices, the sync rejects with "runSync: the remote kept changing during sync; gave up after 5 attempts", shown as the sync error.
  Example: Three devices sync at the same moment and the laptop loses five times: the laptop shows that sync error.
  Source: TASKS Done "Database sync — merge engine…" ("lost races retried from scratch, at most 5 attempts"); sync-backends-design (silent on the message). app (2026-12-10): `src/sync/syncOrchestrator.ts:117-123`.

## SYNC-09 One device runs an older or newer app
The user updates the app on the laptop but not yet on the phone, and the databases have different table layouts.
Where: Settings, "Sync now" (phone and PC)

- **SYNC-09.1** (sync) When the remote was written by an older app (an older table layout), it is brought up to date before the merge, and nothing is lost.
  Example: the phone, still on last month's version, uploaded last; the laptop, updated since, syncs: the phone's rows are merged into the laptop's newer layout.
  Source: scenarios "Sync algorithm" step 3; CLAUDE.md "Migrations" (a downloaded remote older than the app is brought up to date).
- **SYNC-09.2** (sync) A remote that lacks a table the app now has merges as if that table were empty there.
  Example: the remote was written before balance corrections existed: the laptop's corrections are uploaded and the remote's other rows merge as usual.
  Source: CLAUDE.md "Sync tables" ("A remote written before a table existed imports without it").
- **SYNC-09.3** (screen) When the remote was written by a newer app than this one, the sync stops with a message that the app must be updated, and neither merges nor uploads.
  Example: the laptop uploaded with the new version; the phone, still on the old one, presses Sync now: it reports that the remote is from a newer app, and the phone's data and the remote stay as they were.
  Source: scenarios "Sync algorithm" step 3; TASKS Done "Database sync — merge engine…" (`abort-app-outdated`) and "Review fixes (2026-10-18…)" ("'Sync now' reports an aborted sync (remote from a newer app)").
- **SYNC-09.4** (screen) When the remote was written by a newer version of the app, the sync stops with "Sync stopped: the remote database was written by a newer version of the app. Update this app (reload the page) and sync again."; there is no update button.
  Example: The phone syncs against a remote written by a newer app: it shows that error and offers no button.
  Source: scenarios step 3 ("prompt the user to update the app"); TASKS To Do "Polish & operational gaps" (PWA update UX). app (2026-12-10): `src/views/useSyncSettings.ts:286-291`.

## SYNC-10 Move to another provider, or start with a device that lost its sync memory
The user switches from GitHub to S3, clears the browser's site data, or reinstalls the app, and syncs again.
Where: Settings (phone and PC)

- **SYNC-10.1** (sync) After a provider change, a new install or cleared site data, the first sync has no record of what both sides agreed on, so it decides what changed by the edit times alone, against the last known remote's upload time (the epoch when none).
  Example: the laptop synced with remote one; the user switches to remote two, which holds an older copy of a transaction the laptop has since edited: the laptop keeps its newer row.
  Source: sync-change-detection §6.3, and the base-hashes plan Task 3 ("provider switch to stale data" test); scenarios "Sync algorithm" step 5.
- **SYNC-10.2** (sync) After a migration of the app's table layout, the same fallback applies for the first sync.
  Example: the app is updated with a new table layout; the first sync after it decides changes by edit times, then the agreed state is stored again.
  Source: sync-change-detection §6.3 ("After a migration every row's line changes").
- **SYNC-10.3** (sync) [gap] That one fallback sync can report conflicts that are not real (over-including rows is harmless when only one side changed them, but a delete made long ago meets a later restore on the other device and the delete wins), and a device that lost its memory cannot be told from one that never had it; the records call this a known limit and do not say what the user is shown.
  Example: the laptop deleted a transaction last month and the phone restored it from a copy; after the phone clears its site data and syncs, the delete wins and the restore is lost, with a conflict reported that the user did not cause.
  Source: sync-change-detection §4D (over-including creates false conflicts) and §6 "What is left" (No base: "one sync uses the cutoff and has its known gap"). App today (2026-12-10): the fallback sync uses the cutoff and reports what it finds as ordinary conflicts, with no mark that the sync had no base, `src/sync/changeDetection.ts`; `src/views/SettingsView.vue:537`. Claude's call 2026-12-10: the sync summary says when a sync ran without a base; to build, see TASKS.md "Testing".
- **SYNC-10.4** (sync) [gap] A remote that was emptied and seeded again, or rolled back to an older version, with the same address and layout, looks to every device like a remote-side change: rows this device did not touch since its last upload take the remote's older copies, silently. Whether that is wanted is not decided; the record calls a deliberate rollback "arguably what was meant".
  Example: the user restores the repository to last week's commit; the laptop's next sync takes last week's rows over this week's unedited ones with no conflict reported.
  Source: sync-change-detection §6 "What is left" (a remote that keeps its id but not its history). App today (2026-12-10): a remote changed under a base this device holds is read as a remote-side change; its rows are taken with no report, `src/sync/changeDetection.ts`; `src/sync/syncOrchestrator.ts:59-69`. Claude's call 2026-12-10: the sync summary says when the remote went back in history; to build, see TASKS.md "Testing".
- **SYNC-10.5** (sync) The sync memory belongs to one remote: a base agreed with another remote, or at another table layout, is never used.
  Example: the laptop's memory describes GitHub "example-owner/money-data" on branch main; pointing it at another branch starts without that memory.
  Source: sync-change-detection §6.3 and §6.5 (the remote's identity: repository and branch, or endpoint, bucket and object).

## SYNC-11 Know what stays on one device
The user wants to be sure which things follow him between devices and which are local.
Where: Settings (phone and PC)

- **SYNC-11.1** (data) Settings (layout, theme, formats, Hide amounts, the Balances and Partly-known totals options), the device name, the provider settings, the sync records and the last error are per device and never synced.
  Example: Hide amounts is on for the phone and off for the laptop; after a sync both stay as they were.
  Source: REQUIREMENTS "Sync" (the last bullet); CLAUDE.md "Per-device state".
- **SYNC-11.2** (data) The exchange-rate library, the sync memory tables and an import review in progress are device-local: none is merged or written to the provider's rows, and the review waiting on the Import page is seen only on the device that made it.
  Example: the user stages a statement on the laptop and does not import it; the phone's Import page shows no waiting lines, however often it syncs.
  Source: CLAUDE.md "Per-device state", "Sync tables" (`exchange_rates`).
- **SYNC-11.3** (data) The data a person enters (accounts, groups, transactions, corrections, tags, budgets, periods, moves, overrides, import lines and rules, currency formats, applied rates) is synced.
  Example: a budget made on the phone is on the laptop after the laptop's Sync now.
  Source: CLAUDE.md "Sync tables".
- **SYNC-11.4** (data) A cached balance rebuilt after a merge is never an edit: no conflict is reported for it (ACCT-13.5), and the balances shown after a sync equal a fresh computation over the merged rows.
  Example: see ACCT-13.5.
  Source: CLAUDE.md "Cached (derived) columns"; as in ACCT-13.5.

## SYNC-12 Know what lands in my repository or bucket
The user looks at his provider directly (for backup, or to make sure it is private).
Where: the provider's own site; Settings for the choice

- **SYNC-12.1** (data) With GitHub, the data is CSV files named by table, "data/<table>-NNNN.csv", with at most 1,000 rows each, plus other files in the repository left alone.
  Example: 1,200 transactions give two files, one with 1,000 rows and one with 200; the repository's README stays untouched by a sync.
  Source: CLAUDE.md "Tech Stack" (Sync; `ROWS_PER_CSV_FILE`); sync-backends-design (base_tree preserves unrelated files, per TASKS Done "GitHub-CSV and SQLite-blob backends").
- **SYNC-12.2** (data) Each GitHub upload is one commit, whose message carries the time and the device's name; only the files whose content changed are sent.
  Example: the commit "Sync 2026-12-09T10:00:00.000Z from Office laptop" appears in the repository's history after an upload.
  Source: sync-backends-design "GitHubCsvBackend" (commit message, author and committer); TASKS Done "Review fixes…" and "To Do: Upload cost: fixed".
- **SYNC-12.3** (data) With Supabase or S3, the data is one ".sqlite" file and a small metadata sidecar next to it.
  Example: the bucket "moneytracker" holds one database file for the key typed in Settings and its metadata companion.
  Source: CLAUDE.md "Tech Stack" (Sync); sync-backends-design (sidecar), TASKS Done "GitHub-CSV and SQLite-blob backends".
- **SYNC-12.4** (data) An optional text left empty and no text at all are the same after a round trip through the provider.
  Example: the user clears a transaction's note; after the sync on another device the note is empty, not a stray quote or the word "null".
  Source: CLAUDE.md "Sync tables" ("Optional free-text columns store '' as NULL"); TASKS To Do "External sync" (GitHub REST path limits, fixed 2026-10-18).
- **SYNC-12.5** (sync) [retired 2026-12-13: replaced by SYNC-01.16; GitHub answers 409 "Git Repository is empty." to every Git Data API call on a repository with no commit, so no branch can be created there, and the user makes the first commit on GitHub; MTKR-284] The first upload to a repository with no commit creates the branch ref (`createRef`); this is tested against a fake transport only, not against GitHub.
  Example: The user creates an empty repository with no README and presses Sync now: the backend creates the branch ref and uploads; real GitHub was not tried.
  Source: TASKS To Do "External sync" ("bootstrapping a repository with zero commits is unverified (create it with a README)"); sync-backends-design (an empty-repo bootstrap is designed). app (2026-12-10): `src/sync/GitHubCsvBackend.ts:228`.
- **SYNC-12.6** (data) [known defect] On Supabase and S3, an upload that lost a race with another device never overwrites the winner's file. Today the blob is written before the compare-and-swap, so the loser can overwrite the winner's, and the service may ignore the conditional write. These backends have never been run against the real services.
  Example: the phone and the laptop upload to the same S3 object within a second: the loser's file may replace the winner's, and no error is shown.
  Source: scenarios "Abstract sync provider API" (the intended compare-and-swap).
  Defect: TASKS To Do "External sync" ("Known sync defects, postponed (review 2026-10-18; the blob ones until Supabase or S3 is actually used)": "Blob backend (Supabase/S3) can lose data on a lost race", "Blob CAS may be ineffective").
- **SYNC-12.7** (data) With GitHub, the first upload to a repository that holds none of the app's files (no metadata.json) also writes `.gitattributes`, which keeps the CSV, JSON and Markdown files' line endings LF in a clone, and the app's own README.md, each only where the repository has no such file: a README of any name (README, readme.md, …) or a `.gitattributes` already there is kept. Later uploads write neither, so a repository that already holds the app's files gets no new file.
  Example: the repository holds only the README GitHub made: the first Sync now adds metadata.json, the data/ files and `.gitattributes`, and the README is as it was. A repository synced before this was built, with metadata.json but no `.gitattributes`, gets none on its next sync.
  Source: MTKR-287 (the review of MTKR-284, 2026-12-13: a first upload on top of a README never wrote the file that sync-backends-design "Repo layout" and the `csvCodec.ts` comment say is there). Claude's call, 2026-12-13: write the file rather than drop the claims; it is for whoever clones the repository (a Windows clone with `core.autocrlf` would turn the files' LF into CRLF), while the app reads the files through the API and does not need it. app (2026-12-13): `src/sync/GitHubCsvBackend.ts` (`tryUpload`).
- **SYNC-12.8** (sync) With GitHub, a Branch that does not exist yet in a repository that has commits is created by the first sync: a new branch whose one commit has no parent and holds only the app's files (metadata.json, the data/ files, and README.md and `.gitattributes` as SYNC-12.7 says). The repository's other branches and their files are left as they are. When another device creates that branch first, this device's upload is refused and overwrites nothing, and its sync starts over (SYNC-08.6).
  Example: the repository acme-co/budget-data has its code on main; the user types "money" in the Branch field and presses Sync now: a branch money appears with one commit holding metadata.json, the data/<table>-0001.csv files, README.md and `.gitattributes`, and main is as it was.
  Source: MTKR-287 (the review of MTKR-284, 2026-12-13: SYNC-12.5's retirement left this path in no live rule); sync-backends-design "GitHubCsvBackend" (creating the branch is the compare-and-swap of the first upload). app (2026-12-13): `src/sync/GitHubCsvBackend.ts` (`tryUpload`, `createRef`); `src/sync/__tests__/GitHubCsvBackend.live.spec.ts` creates its `unit-test-<hex>` branch through this path against GitHub.

## SYNC-13 Sync on its own
The user enters and edits money on any device and trusts that it reaches the provider, and that the other devices' changes arrive, without pressing anything; when that stops working, the app says so.
Where: the whole app; Settings, "Sync status" section; the navigation (phone and PC)

- **SYNC-13.1** (sync) A local change is uploaded 60 seconds after the last write: each further write within those 60 seconds starts the wait again, so a run of edits makes one sync. A sync that starts meanwhile for another reason takes the changes along, and the wait is dropped.
  Example: the user types three expenses at 10:00:00, 10:00:20 and 10:00:40: the app syncs once, at 10:01:40. Had the tab come back to the foreground at 10:00:50, that sync would have taken all three and nothing would run at 10:01:40.
  Source: MTKR-354 (Pavel, 2026-12-19: "Yes, please make it variant A. 60 seconds after an edit – and whenever the tab opens."; variant A: "Upload 60 seconds after the last local change (a debounce)").
- **SYNC-13.2** (sync) The app syncs once when it opens, once the page it opened on has shown its content. Nothing syncs before that: the tab coming to the front, or a change, while the first page loads waits for that one sync.
  Example: the user opens the app on the laptop at 09:00: the Transactions page shows, then the app syncs and brings the expense the phone uploaded at 08:30. Opened in a background tab and brought to the front while it loads, it still syncs once, after the page has shown.
  Source: MTKR-354 (variant A: "Also sync once when the app opens"); scenarios "When sync runs" (on app open).
- **SYNC-13.3** (sync) The app syncs when its tab comes back to the foreground, at most once in 30 seconds counted from the start of the last automatic sync; going to the background syncs nothing.
  Example: the user switches back to the app's tab at 12:00:00: it syncs. Switching away and back at 12:00:20 does not sync again; at 12:00:40 it does.
  Source: MTKR-354 (Pavel: "whenever the tab opens"; variant A: "when the tab returns to the foreground"); Claude's call, 2026-12-19 (30 seconds, so switching tabs does not hammer the provider).
- **SYNC-13.4** (sync) With no network nothing syncs on its own; a sync that was due (the app opened, a change's 60 seconds ended, the tab came back) runs once the browser says it is online again. Coming online with nothing due syncs nothing.
  Example: on a flight the user opens the app and adds two expenses; nothing is sent. When the plane's wifi connects, the app syncs once and both expenses reach the provider.
  Source: MTKR-354 (variant A: "Skip when offline"); scenarios "When sync runs" ("No network — don't sync").
- **SYNC-13.5** (sync) Never on its own over a metered connection, as far as the browser tells: with Data Saver on, or on a cellular connection. A sync that was due runs when the connection changes to one that is not metered. A browser that tells nothing about its connection counts as not metered. Sync now still syncs.
  Example: on a phone with Data Saver on, an expense added at the market is not sent; at home on wifi with Data Saver off, the app syncs once. Firefox, which tells nothing, syncs as usual.
  Source: scenarios "When sync runs" ("Metered / roaming network — never sync automatically … best-effort heuristic"); MTKR-354 (the brief of 2026-12-19: never on a metered connection, per this file's earlier "Decided, not built yet").
- **SYNC-13.6** (sync) With the provider set to None nothing syncs on its own. Once a provider is set, the next change, app open or return of the tab syncs.
  Example: a device used without sync never contacts any provider; after the user sets up GitHub in Settings, the next expense he adds is uploaded a minute later.
  Source: MTKR-354 (variant A: "Skip … when no provider is set").
- **SYNC-13.7** (sync) Automatic syncs keep the one-sync-at-a-time rule across tabs (SYNC-03.2): an automatic sync waits for another tab's sync to end, then runs, and never shows "Another tab is syncing. Try again when it finishes."; Sync now pressed while another tab syncs on its own shows that message as before.
  Example: the app is open in two tabs and both have an edit due at the same moment: one tab syncs, then the other, which finds nothing left to upload. Pressing Sync now in the second tab while the first syncs shows the message.
  Source: MTKR-354 (the brief of 2026-12-19: one sync at a time, across tabs too); SYNC-03.2; Claude's call, 2026-12-19 (the existing Web Lock `moneytracker-sync`: an automatic sync waits in its queue, Sync now asks only when it is free).
- **SYNC-13.8** (sync) A reason to sync that comes while a sync of the same tab runs (a change's 60 seconds end, the tab comes back, Sync now is running) makes one more sync run right after it, never a second one at the same time. A sync that fails is due again: it runs when the browser next says it is online or the connection changes, or, when that comes within 30 seconds of the failed sync's start, at the end of those 30 seconds; else at the next change, return of the tab or app open. There is no retry on a timer otherwise.
  Example: a merge takes 90 seconds on a slow network; an edit made 10 seconds into it comes due at 70 seconds: the app waits, and syncs again right after the merge ends at 90 seconds. A sync at 10:01:40 fails as the train enters a tunnel; when the phone is back online at 10:05 it syncs again, with the expense that sync was to take. Had the Wi-Fi come back at 10:02:00, it would sync at 10:02:10.
  Source: MTKR-354 (the brief of 2026-12-19: "queues one more sync after it, never a second at the same time"); Claude's call, 2026-12-19 (a failed sync is due again, so its changes are not left until the next edit; no retry timer, and a connection that keeps changing retries at most every 30 seconds).
- **SYNC-13.9** (sync) Only the user's changes to synced data count as a local change: the merge a sync writes, its home zone seed, the balances the app keeps, the budgets' counts and the exchange rates it resolves do not, so a sync never sets off another one. Device-local data (settings, the rates library, the sync records) never syncs and never counts, nor does a write that changes no row.
  Example: the laptop's sync merges the phone's 20 transactions and the balances and budget counts are worked out again: no second sync follows a minute later. An expense the user adds after it is uploaded a minute after he saves it.
  Source: MTKR-354 (the brief of 2026-12-19: derived refreshes do not count, so a sync's own merge does not trigger the next one in a loop); CLAUDE.md "Cached (derived) columns". A manual exchange rate (not built yet) would need to count.
- **SYNC-13.10** (screen) An automatic sync is recorded as Sync now's is: a failure shows in the sync error line with its time (SYNC-04.4), and a sync that worked replaces it with its summary, its count of conflicts included (SYNC-04.5), on a Settings page open meanwhile too. The last successful sync's summary is kept on the device, so Settings shows it after a reload as well.
  Example: the phone and the laptop both renamed the place "Bakery" while apart; the laptop's sync at app open merges them. When the user opens Settings an hour later, the summary says the sync merged remote changes and uploaded, with one conflicting row resolved by the sync rules.
  Source: MTKR-354 (variant A: "Failures show in the existing sync error line. A conflict is merged the same way as a manual sync and listed in the sync notice."); Claude's call, 2026-12-19 (the summary is stored, so it survives until the user looks).
- **SYNC-13.11** (screen) Settings says how long ago this device last synced, any sync that worked counted, one that found nothing to do included: "Last synced 5 minutes ago." in whole minutes, hours or days ("just now" under a minute), with the exact time on hover, kept current while the page stays open; no such line before the first sync. A device that last synced before this was built counts from the remote state it last agreed on (its "Last sync (this device)" time) until its next sync. Choosing another provider, repository, branch or bucket forgets the line and the last sync's summary until the new remote has synced; a new token for the same remote keeps them. Below it a faint line says when the app syncs on its own and when it does not.
  Example: the laptop synced at 09:55 and found nothing to do; at 10:00 Settings reads "Last synced 5 minutes ago."; left open until 12:00, it reads "Last synced 2 hours ago." Its "Last sync (this device)" row still shows when the remote was last uploaded.
  Source: MTKR-354 (Pavel: "And a hint from C, please."; variant C: Settings shows "Last sync 3 days ago"); the review of MTKR-354, 2026-12-19 (a summary of the old remote must not stand for the new one).
- **SYNC-13.12** (screen) While a provider is set and this device's last sync that worked is more than 3 days old, or it has never synced, a warning chip "Not synced" shows in the navigation (an icon only on a phone and in a collapsed sidebar), whose tooltip says when it last synced; it opens Settings. It is hidden while a sync runs or the automatic sync is about to run, and with the provider None. It appears as the 3 days pass with the app open, and goes once any tab's sync works.
  Example: the phone has been on Data Saver since Monday 18:00; on Thursday at 19:00 the chip shows, and hovering it says "Last synced 3 days ago (…). Open Settings to sync." The user taps it, presses Sync now in Settings, and the chip goes.
  Source: MTKR-354 (variant C: "add a warning chip in the nav"; Pavel: "a hint from C"); Claude's call, 2026-12-19 (3 days: automatic sync runs at every open, so a device that has not synced for 3 days is stuck, not idle; Pavel noticed his own stuck device after three days).
- **SYNC-13.13** (screen) An automatic sync that brought nothing from the remote (an upload, or nothing to do) leaves the open pages as they are: the stores, the Transactions list and an open edit (TXN-12.8) are read again only after an automatic sync that merged rows in. Sync now reads them again after every sync that worked, as before (SYNC-03.8). Either way, a sync that worked ends the offer to undo a tag merge (TAGS-15.3).
  Example: the user saves an expense and opens the next one's dialog; a minute later the automatic sync uploads the first: the dialog and the list stay as they are. Had the phone uploaded meanwhile, the merge would show its rows.
  Source: Claude's call, 2026-12-19 (MTKR-354: a re-read after every upload would make an open edit read its row again a minute after each save); TXLIST-17.4 (a sync that only uploaded refreshes no other tab); TAGS-15.3.
- **SYNC-13.14** (sync) A change made in one tab is uploaded even when that tab is closed before its own sync: every other open tab of the app is told of it and syncs 60 seconds after it too, with the rows as they are, not as that tab last saw them.
  Example: the app is open in two tabs; the user adds an expense in the second and closes it 10 seconds later. A minute after the expense was saved, the first tab uploads it.
  Source: the review of MTKR-354, 2026-12-19 (a tab left open found nothing to upload, and said "Last synced just now"); Claude's call, 2026-12-19 (told over the `moneytracker-sync` channel; with both tabs open, the second sync finds nothing left to upload).

## SYNC-14 Move my setup to a new phone
The user connects a second phone to the same GitHub data repository without typing a repository name and a token on a small keyboard: one phone shows a QR code, the other scans it.
Where: Settings, "Share app" section (phone and PC)

- **SYNC-14.1** (screen) With GitHub as the active provider and a repository and token filled in, "Share QR code" first asks, in a dialog, "Show the QR code?", whose text says plainly that the code holds the GitHub token in plain text and that anyone who sees or photographs it can read and change all the data. Only the confirm draws the code (the GitHub repository, branch and token of this device). The code holds the stored GitHub settings, the ones the app syncs with, never unsaved form values (the confirm says when the form has unsaved changes). The code hides itself 60 seconds later, counted by the clock, so a phone that slept does not show it longer; it hides at once when the page goes out of view, and its picture is cleared whenever it hides: after 60 seconds, with "Hide the code", when the dialog is closed or when Settings is left. With another provider active, or none, or no repository or token, or a repository not written as owner/name, the button is disabled and a line beside it says what to do first. The time zone is not in the code: the home zone syncs through the repository once connected.
  Example: with GitHub set up for "acme-co/budget-data", the user presses "Share QR code", reads the warning, presses "Show the code", and the other phone scans it; at 60 seconds the code goes away. With Supabase active the button is greyed, and the line says "Sharing works with GitHub sync. Choose GitHub above first."
  Source: MTKR-355 (Pavel, 2026-12-19: "That's A - and add a dialog for the users to know that QR-code contains sensitive information."; option A: plain text after a confirm, hidden after 60 seconds). Claude's call, 2026-12-23: GitHub provider only; the confirm dialog is the sensitive-content dialog. app: `src/components/ShareAppSetting.vue`.
- **SYNC-14.2** (data) The code holds a versioned text that marks it as this app's: `moneytracker-setup:1:` and the repository, branch and token as JSON. Any other text a scan reads is refused in plain words and changes nothing: a code of another app, a code of a version this app does not know, a code with a missing or malformed repository, branch or token. A token or branch with unusual characters (quotes, colons, spaces, letters like é and ü, other scripts, emoji) reads back unchanged through the real encoder and scanner: the code writes text beyond ASCII as UTF-8. The token and the text are never logged and never put in an error message.
  Example: scanning the code on a restaurant's menu says "This is not a Moneytracker setup code." and the stored settings stay as they were.
  Source: Claude's call, 2026-12-23 (MTKR-355's build; the payload format was left to the builder). app: `src/sync/shareApp.ts`.

- **SYNC-14.3** (screen) "Scan QR code" reads a setup code from the camera or from a picture the user chooses, with whatever provider is active now. A code of this app is saved as if its repository, branch and token had been typed in Settings: GitHub becomes the active provider and the one save runs, with no sync of its own beyond what that save starts. Before anything is saved, a dialog "Connect to this repository?" names the repository and branch the code holds (never the token), also when nothing is stored yet, since a code from someone else would point this phone's data at their repository; when GitHub settings are already stored on this device, the dialog adds that connecting replaces them, and when Supabase or S3 is the active provider, that connecting switches this phone's sync to GitHub. A refused save shows its message beside the scan control. Declining changes nothing. A code that is not this app's (SYNC-14.2) says so and changes nothing; the camera keeps looking, a picture is just refused. A refused or missing camera says so and points to "Choose a picture". The camera stops on success, on "Close", when the dialog closes and when Settings is left.
  Example: on a new phone with no provider set up, the user presses "Scan QR code", points the camera at the other phone, confirms the repository, and Settings shows the GitHub provider with the repository, branch and token filled in. The dialog first reads "…the GitHub repository acme-co/budget-data on the branch main"; on a phone that already syncs elsewhere it also says the stored settings will be replaced.
  Source: MTKR-355 (Pavel, 2026-12-19); Claude's call, 2026-12-23 (picture as well as camera); the coordinator's decision after a security review, 2026-12-23 (always confirm, naming the repository and branch). app: `src/components/ScanSetupDialog.vue`, `src/sync/qrScan.ts`, `src/views/SettingsView.vue` (`applyScannedSetup`).

- **SYNC-14.4** (sync) Connecting to a remote syncs at once, without waiting for the automatic sync's next trigger. A save of the sync settings starts one sync when, after it, the active provider is complete (GitHub: repository and token, the branch falls back to main; Supabase: address, key and bucket; S3: endpoint, both keys, bucket and object key, the region may stay empty) and the save changed what the provider reaches or with which credentials: for GitHub the repository, the branch or the token, for Supabase and S3 their own address, keys, bucket and object fields; choosing another provider that is already complete counts too. A save that changes nothing, one that changes only the device name, a repository without a token (an incomplete provider) and a field of a provider that is not the active one start none. It runs as Sync now runs: the same sync, the same "Synced at" or error line in Settings and the same "Not synced" chip, and the stores are read again after a sync that worked. It runs on a metered connection as Sync now does; offline it does not run and says nothing, and the automatic sync picks the changes up later (SYNC-13.4). When another tab holds the sync lock it waits for it, and never says "Another tab is syncing". The automatic sync's own triggers (SYNC-13) and what a sync does are unchanged.
  Example: on a phone that already shows "acme-co/budget-data" with a token, the user pastes a new token and leaves the field: two seconds later the phone syncs, and "Synced at 12:04" shows. With the repository field filled in but the token still empty, nothing syncs.
  Source: Pavel, 2026-12-23, in the session that shipped MTKR-355 ("after the phone has connected to the remote repo for the first time, it should immediately run the sync. Bonus points if not only after the QR code, but after a manual edit of a branch or a token"); MTKR-387. Claude's call, 2026-12-23 (all providers; metered allowed as Sync now allows). app: `src/sync/syncAfterConnect.ts`, `src/views/useSyncSettings.ts` (`saveProviderConfig`).

- **SYNC-14.5** (screen) The wait. Settings saves each field when it is left, so a sync that a save starts (SYNC-14.4) waits 2 seconds after the last such save, and a newer one starts the 2 seconds again: a token and a branch edited one after the other make one sync. A confirmed QR scan (SYNC-14.3) is one save of a whole setup and syncs at once. Leaving Settings during the wait still syncs.
  Example: the user edits the token, and 1.5 seconds later the branch: the phone syncs 2 seconds after the branch was left, once. After a scan is confirmed, "Synced at" appears without any further press.
  Source: Pavel, 2026-12-23 (as SYNC-14.4); MTKR-387. Claude's call, 2026-12-23 (a 2-second wait; no wait after a scan). app: `src/sync/syncAfterConnect.ts` (`SYNC_AFTER_CONNECT_MS`), `src/views/SettingsView.vue` (`applyScannedSetup`).

## SYNC-15 Keep the data whole when a sync is cut short
The app goes away in the middle of a sync: a swipe reloads it, the tab is closed, or the phone stops the app. The data on the device must come through whole.
Where: any page while a sync runs (phone and PC)

- **SYNC-15.1** (sync) A sync cut short leaves the device's database as it was before that sync, never holding only part of what the sync wrote: the next start opens it whole (it passes SQLite's integrity check), Accounts and Transactions show their rows, and the next sync runs again from its beginning and works. This holds also for a merge too big for the database's page cache, which writes some of its pages to the file before it ends.
  Example: a phone syncs for the first time with a repository of 5,000 transactions, and halfway through the merge the user swipes the app into a reload. The phone opens with what it held before the sync, syncs again, and then shows the 5,000 transactions; it never says that the database disk image is malformed.
  Source: MTKR-388 (Pavel's report, 2026-12-23: after a sync on the phone was cut short, Accounts and Transactions said the database disk image is malformed, also after a restart); the MTKR-388 investigation, 2026-12-23 (the VFS kept a rollback journal at the size of its first chunk, so the start rolled nothing back); the coordinator's decisions, 2026-12-23 (a fixed copy of the VFS, a large page cache). app: `src/db/vfs/IDBBatchAtomicVFS.js`, `src/db/Database.ts` (`PRAGMA cache_size`).
- **SYNC-15.2** (data) The temporary files a run cut short leaves in the browser's storage are removed the next time that database opens, unless another tab is in the middle of a statement on it then; the database itself, its rollback journal (which a start needs to roll a cut-short sync back) and the import review's database are never removed.
  Example: the app is reloaded while it sorts a long query, and SQLite's temporary file stays in the browser's storage; at the next start it is gone and the data is as before. When a second tab is in the middle of writing to the database at that moment, the file is left for a later start.
  Source: the MTKR-388 investigation, 2026-12-23 (a leftover temporary file seen after a cut-short sync, opened again under the same name by a later run); the coordinator's decisions, 2026-12-23. app: `src/db/vfs/leftoverTempFiles.ts`.

## Decided, not built yet

- Not syncing on its own over a slow or roaming network: the scenarios ask to sync only when the network is fast, and a web page is not told it roams. Only offline and metered connections are checked (SYNC-13.4, SYNC-13.5). Source: scenarios "When sync runs"; TASKS To Do "External sync" (network state and auto-sync trigger policy).
- A blocking overlay while a sync runs, with a "use the local database" button that lets the user stop waiting and carry on. Source: scenarios (intro and "When sync runs"); TASKS To Do "External sync".
- Freezing every control that writes while a sync runs, with a visible "sync in progress" and an unfreeze on every exit. Source: TASKS To Do "External sync" ("not a priority yet").
- Conflict-notification email carrying every discarded row off the device (needs a Supabase Edge Function). Source: scenarios "Conflict resolution"; TASKS To Do "External sync".
- Settings sync sections made accessible: the provider choice as a real radio group, distinct names for the three Validate buttons, results announced. Source: TASKS To Do "Settings refactor (next)".
- The first real sync against a dedicated GitHub data repository once migrations stop changing, with a browser CORS check; live verification of all three providers. Source: TASKS To Do "External sync" (follow-up items); "Settings refactor (next)" item 1.
- Fixing the Supabase/S3 lost-race and compare-and-swap defects (see SYNC-12.6). Source: TASKS To Do "External sync" (known sync defects).
- Not counting machine-written applied rates, resolved on two devices at different times of day, as conflicts in the sync result. Source: TASKS To Do "Exchange rates".
- Long term: sync over real git instead of the REST API; column-level merging (option B of the change-detection record) if it becomes a goal. Source: TASKS To Do "External sync"; sync-change-detection §5.

## Declined or undecided

- Per-row version counters (option C), a full copy of the base (option B) and a moved-back cutoff (option D) as ways to tell which side changed a row: not chosen; Pavel's record is "Decided 2026-10-27: option A". Source: sync-change-detection §4 and §5.
- Clock skew: "latest wins" compares edit times from different devices' clocks; accepted for now, concurrent edits "expected to be rare". Source: TASKS To Do "External sync" (known sync defects, "Clock skew").
- Encrypting stored tokens at rest: considered pointless against the realistic threat. Source: sync-settings-design "Secrets stored plaintext in localStorage".

## Gaps and conflicts

- SYNC-06.8 [gap] Different fields of one row edited on two devices: one edit is lost, and no email exists to say which.
- SYNC-10.3 [gap] The fallback sync after a provider change or cleared site data can report conflicts the user did not cause.
- SYNC-10.4 [gap] A remote emptied or rolled back at the same address: older rows win silently; whether that is wanted is not decided.
- SYNC-12.6 [known defect] Supabase and S3: lost-race overwrites and the compare-and-swap, postponed until a blob provider is used.

## Boundary notes

- The scenarios doc describes automatic sync at app open as how the app behaves; TASKS said only "Sync now" existed, and this file followed TASKS until automatic sync was built on 2026-12-19 (MTKR-354, SYNC-13). Every successful sync, an automatic one too, now fills the "Last seen remote" row, which the earlier "App-launch fetch" line of "Decided, not built yet" asked for.
- The plans "2026-05-28-sync-settings-plan.md" and "2026-05-28-sync-backends-plan.md" were grepped, not read whole; their "Calls made" may hold further rulings.
