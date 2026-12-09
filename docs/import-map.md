# Import map

Where the bank statement import lives in the code: its files, the import store, the Import page's components, the staging database and Undo, and the build and PWA parts it needs. It was moved word for word out of CLAUDE.md on 2026-12-09 (CLAUDE.md had grown past 7,000 words); CLAUDE.md keeps the rules an agent follows anywhere and points here. The design is in docs/plans/2026-11-28-import-design.md, the answers it was built on in docs/plans/2026-11-28-import-decisions.md.

When a file or function named here changes, fix this file in the same commit (CLAUDE.md "Working rules": Update every copy). Where one sentence of the original ran on with semicolons, each clause is a bullet here.

## `src/import/`

- the import's contract in `types.ts`: parsed lines, staging, the review, proposals and the decision log
- `parse/`: the date, number and month-name reading every PDF parser shares, `dates.ts`, `numbers.ts`, `months.ts`
- `tolerances.ts` with `pairOverrides.ts` and `textMatch.ts`
- `pdfText.ts`
- the readers `revolutCsv.ts`, `revolutPdf.ts` (the account PDF) and `revolutSavings.ts` (a pocket's savings statement), and the format registry in `detect.ts` (`READERS`, each reader declaring its `balance_models` and `fee_on_top`; `readStatement` reads a PDF's text runs through `loadPdfjs` and `extractRuns`)
- line keys, occurrences and lookups in the table of lines in `keys.ts`, bridges between an account's statement sources in `bridges.ts`, exact decimals in `decimals.ts`
- the account ranking in `accounts.ts`, a file's parts in `parts.ts`, balance groups per format in `balanceModels.ts`
- own transfers and the lone first leg in `pairs.ts`
- statement lines matched to rows already in the app, one to one per account, in `match.ts` (`matchLines`, and `matchPair`: an own transfer `pairs.ts` found matched to Pavel's transfer rows before the review proposes it as new: one row both legs fit within a single line's add window is added to, several wait, one within `transferDays` waits proposed)
- guesses from rules, examples and merchant names in `memory.ts`, the zone of a new transaction in `zones.ts`
- what each Revolut line becomes, and whether it is complete, in `revolutPlan.ts`, its summary for `description__auto` in `autoSummary.ts`
- the review in `review.ts` (`buildReview` over a `ReviewSnapshot`, every staged line in its group with its proposal, and what Import selected and Import all as is take: a line counts as complete by `missing.length === 0`), the part answers, each line's account, keys, in-review bridges the table of lines' answer for each line (`ReviewKeys.found`) and the staged lines of one hold (`holdsInReview` in `keys.ts`, over the staged completed lines and the recorded ones, never within one file, also once part of it was committed: staging keeps each file's `left_lines`; a pending line and its completed line of two files staged together are one payment, the pending line shown as the completed one's; one whose completed line is recorded goes in as `replace`, recorded `replaced` by it; one that several completed lines may complete waits, `pending_completed`) it starts from in `reviewSetup.ts`, what a line changes on a row of Pavel's (parts in proportion, the fee in its own part, an add and its options, what a line seen through a bridge brings, a completion, a lone leg made a transfer, on a transfer only the line's own side (`withSideAmount`), except that a far side the line itself wrote follows it (`followingSide`) and "Use the bank's amount" in one currency sets the far side to the line's price, both only while no line of the far account bounds that side (`farBound`), adds worked out one after the other (`inTurn`; a pair's two legs, `pairOnto`), "edited since" over `import_lines.written`, typed as `WrittenFields` in the contract) in `reviewPatch.ts`, and the balance checks before and after Import in `balanceCheck.ts`
- committing an Import in `commitPlan.ts` (`planCommit`: one unit per line Import takes, its transaction writes, the lines it records with `written` and their decisions, the new tags it needs; a line seen through a bridge that writes a row another line of the Import writes joins that line's unit, recorded `replaced` when it is a pending line of the hold the other ends, else its patch worked out over the row as the other leaves it, and so does a line adding to another side of one transfer; only Pavel's own choices giving one row's side to two lines refuse a commit, `RowTakenTwiceError`; `leavingRefs`, the lines that leave staging unrecorded; `batchesOf`, the even batches of at most `MAX_BATCH` lines) and `commit.ts` (`writeCommit`: refused before anything is written when a line it writes or takes out of staging has no entry in `extras.left`, `LeftLinesMissingError`; its `scope` is required: `review` also marks files left with no line, `lines` (Save now) only the committed lines' files and takes no leaving line, `ignored` (Ignore selected) as `lines` but puts its lines back into staging, unticked, in the same staging transaction; per batch one `writePlannedBatch` on the app's database, which refuses a unit whose row was deleted since the review, then one staging transaction that takes its lines out and marks their files imported), the decision log's records in `decisionLog.ts`
- Undo of the last Import in `undo.ts` (`undoImport`, `undoBlockedIn`)
- Download's save in `saveFile.ts`

## The import store, `src/stores/importReview.ts`

the import's review in `importReview.ts`, `useImportStore`: it reads dropped and shared files, keeps the review in the staging database, builds it over a snapshot read from both databases, never in one transaction, and commits through `planCommit` and `writeCommit`.

Each file an Import takes lines from keeps, in the same staging step, the answers its parts were given, other than Pavel's, in `StagedFile.kept_answers`, and a part uses one only when its own answering gives none (labelled `kept`); Undo gives the files back the kept answers they had.

The lines an Import holds back as changed since Pavel looked (`changedSince`), or that it refused because their row was deleted while it wrote (`refused`), come back unticked and stay named (`lineMark`) while they are staged: a later commit drops only the marks of the lines it takes out of staging, Undo keeps the marks of the lines it does not put back, and Discard clears them.

For the page it also gives `completedByLine`, `draftInputOf`, `newTags`, `toSortIds`, `applyToOthersCount` and `recheckBalances`.

`decide` stores nothing the review refuses: a row choice that would not stand throws `DecisionRefusedError` (the review's own reason) or, when another line holds the row, `RowTakenTwiceError` naming the holder, and a pick, add or transfer link on a row another line holds is refused the same way; `pickPreview(refs, transactionId)` says what Import would write for a pick, both sides, and writes nothing; `ignoreSelected` returns its stamp, `null` when it recorded nothing

## `src/views/`

`useTransactionDialog.ts`: the transaction dialog also edits a line of the import's review, target `mode: 'import'`, with Keep for import and Save now

## `src/components/import/`

- `src/components/import/`: the Import page's parts, the review's `ReviewHeader`, `ReviewList` → `ReviewGroup` → `ReviewLineRow` (the Transactions row of a line, its box, Decide, Split up), `ImportActionBar` with `ImportAllConfirm` and `ReviewDiscard`, and `selection.ts` (ranges, the group box, guess words, the "Import all as is" question, the first-time question an Import waits for)
- a waiting line decided in place by `WaitPanel` and `RowPicker` ("Pick one of my rows…", for one line or a selection) with their words in `waitWords.ts`
- `TextWithAmounts`, which draws the amounts inside the engine's sentences (`why`, `default_text`) through `MoneyText`, so Hide amounts reaches them
- `dialogLine.ts` that builds the dialog's line for a review line, its component-test harness `__tests__/harness.ts` with `h.month()`, a made-up month of every review group

## `src/pwa/`

the inbox of files another app shared, `shareInbox.ts`

## The staging database and Undo

From CLAUDE.md "Data & State", "Per-device state". The rules that hold anywhere stay in CLAUDE.md; the passage is given whole here.

The import's review in progress lives in a second SQLite database of its own, the staging database: file `moneytracker-import.db` in the IndexedDB database `moneytracker-import`, opened lazily by `initStagingDatabase()` (`src/db/init.ts`, with `getImportStagingRepository()`) when the Import page opens (`ImportView` calls the import store's `load()` on mount, which opens it; the page reads it to show the unfinished-import banner) and never at the app's start or on other pages.

Its tables are `import_staged_files`, `import_staged_contents` (each file's bytes, in a table of their own so answers about a file never rewrite them), `import_staged_lines` and `import_staged_values`.

It keeps every statement file's bytes after its Import, until Pavel removes the file, for Download (import design §12.1).

Being another database, nothing in it is synced, hashed, merged or written into a SQLite-blob upload.

Never register its tables in `src/sync/`, and never ATTACH the two databases: each is atomic on its own, so no transaction spans both, and a commit writes the app's database first, then clears the committed lines from staging (Ignore selected puts its lines back, unticked, in the same staging transaction, so they stay in the review under Seen before as ignored earlier: `writeCommit`'s `ignored` scope).

Undo of the last Import (`src/import/undo.ts`, design §9.6) reads the record the Import kept in `import_staged_values`: each batch of `writeCommit` adds its own part, read inside that batch's own transactions before it writes (`last_commit`, `last_commit#2`, …, with a small summary beside each, `last_commit~<n>`: stamp, ids, flag; `addToLastCommitIn`); the first batch's part replaces the record of the Import before; a batch whose staging step fails marks the record `incomplete`, and an incomplete record is never undone; the import store offers Undo from the summaries (`lastCommitSummary`, `undoBlockedIn`: `undoStamp`, `canUndo`, `undoBlocked`); `undoLast(stamp)` takes back that Import only (`saveNow`, `ignoreSelected` and the result's `stamp` give the stamp), after checking again, inside its own batch of the app's database, that every row and import line the Import wrote still carries its stamp, then restores staging in one transaction of its own.

The rules and tags an Import made stay after Undo (design §9.6).

Discard keeps the record.

IDBBatchAtomicVFS names its Web Locks after the file path only, so the staging file must never be named like the app's.

The import store writes a staged line's choice through `ImportStagingRepository.updateChoices` (its change applied to the choice as staged now, read inside the staging transaction), never `setChoices` with a held copy, and every commit (Import selected, Import all as is, Ignore selected, Save now) builds the review again before it plans: another tab writes the same staging database unheard, and a line that changed since the tab showed it is held back (Save now: refused, "Not saved: this line changed since you opened it.").

A kept edit (`LineChoice.edit`) holds a whole transaction made for the lines its dialog showed, recorded in `LineChoice.edit_refs`; it applies only to a review line of exactly those lines (`keptEditFor`, `src/import/keptEdit.ts`, the one place every reader asks), Combine and Split up drop the kept edits they regroup, and a dialog's grouping is taken once when it opens (`ImportDialogLine.madeOn`).

## Build: pdf.js and the time-zone lookup

From CLAUDE.md "Tech Stack".

- **PDF reading:** pdf.js (`pdfjs-dist`, pinned exactly at 6.5.438), its legacy build (`pdfjs-dist/legacy/build/`: the modern one calls `URL.parse`, `Map.prototype.getOrInsertComputed` and `Math.sumPrecise` unshimmed; the legacy one shims them but still needs `Promise.withResolvers`, Chrome/Edge 119, Firefox 121, Safari 17.4), loaded only when a PDF is read (`loadPdfjs` in `src/import/pdfText.ts`; `extractRuns` gives the text runs the PDF parsers read; tests fake pdf.js with `fakePdfjs` from `src/import/__tests__/runFixtures.ts`). The Import page's route (`/import`) reaches `pdfText.ts`, so the build puts pdf.js in its own chunk (`assets/pdfjs-*.js`, `manualChunks` in `vite.config.ts`) and emits its worker as an `.mjs` asset, and both go into the service worker's precache (Workbox `globPatterns` take `mjs`), so a PDF reads offline from the first visit; `mustList` in `precache.config.json` names both. `renderArea` in `src/import/pdfText.ts` draws a row's area (`PdfExtras.area`) of a page onto a canvas for the transaction dialog's crop (`src/components/import/PdfCrop.vue`, under "The bank's line"; none while Hide amounts is on, since the image shows the amounts); the dialog reaches `pdfText.ts` statically through `PdfCrop.vue`, while pdf.js itself stays dynamic (`loadPdfjs`).

- **Time-zone lookup:** `@photostructure/tz-lookup` (pinned exactly at 11.8.0, CC0, its boundary data inside, so it works offline) gives the time zone at a pair of coordinates, for the zone of a transaction an import creates (import design §11.4), loaded only when needed (`loadZoneLookup` in `src/import/zones.ts`, once; a failed load is tried again). The same `manualChunks` function names its chunk `tz`; the Import page reaches `zones.ts` (through the import store's `loadZoneLookup`), so the build emits `assets/tz-*.js`, and `mustList` names it.

## Web Share Target

From CLAUDE.md "CI/CD & Hosting".

**Web Share Target.** The manifest's `share_target` (`vite.config.ts`) POSTs CSV and PDF files, field `statements`, to `<base>share-target`; `public/share-target-sw.js`, which the generated service worker imports (`workbox.importScripts` from `swImports` in `precache.config.json`), keeps them in Cache Storage (`moneytracker-share-inbox`) and redirects to `import?shared=1` (`import?shared=error` when it refuses); `src/pwa/shareInbox.ts` hands them to the Import page, which stages them as a drop. The handler refuses a POST whose `Sec-Fetch-Site` is `cross-site` or `same-site`, or whose `Origin` is another origin, and a share of more than 20 files or 50 MB. `npm run build`'s postbuild check fails without the import or the share target. After the first deploy with the share target, accept the update prompt, and reinstall the app if "Money Tracker" is missing from the share sheet (`registerType: 'prompt'` keeps the old service worker until accepted; Chrome reads `share_target` from the installed app's manifest).
