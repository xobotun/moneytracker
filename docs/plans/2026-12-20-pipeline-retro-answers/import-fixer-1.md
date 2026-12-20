# import-fixer-1 (received 2026-12-20)

NOTE (retro compiler): real values from Pavel's data (one transfer's amounts, accounts and date; button labels with amounts and dates; the private data repo's commit hashes) were replaced with placeholders before anyone else read this file.

Retro answer from import-fixer-1, from this session's own work: the import-mapping repair of Pavel's remote (2026-12-18/19); the MoneyLover brief, design review and three real-data acceptance runs for MTKR-366 (2026-12-19/20); and MTKR-371 (2026-12-20).

## GOOD
1. Data repairs went through the app's own code, not hand-edited CSVs, and that made a remote repair safe. A vitest harness loaded the remote's CSVs into an in-memory database, applied a mutation, exported and hashed. It was checked by five things:
   - a byte-identical round trip;
   - every `import_lines`/`import_rules` id recomputed;
   - `recalculateBalances` changing 0 rows;
   - a simulated device merge from the device's last upload (decideSync "merge", 0 conflicts, at schema 13 and 14);
   - `repair/run.sh` rebuilding the pushed commit byte for byte.
   It lives in the private data repo under `repair/`, and the follow-up fix reused it in minutes.
2. Splitting the roles between a data expert (me) and a manager (tickets, agents, the calls page) kept real values on one side. Everything crossing to tickets and docs was counts only, and the real export stayed in my scratchpad and report-samples/.
3. The design review loop caught 6 blocking problems before any build (MTKR-366): brief, then design, then my review, then a second look of the changed sections, then the calls page. The problems were per-transaction instead of per-leg claims (B1), stale group baselines (B2), offering to delete bank-held rows (B3), date-gap duplicates on Add accounts (B4), a pre-pick contradicting Pavel's "ignore IDBank" (B5), and a table CHECK violation (B6).
4. The real-data acceptance run of the engine (`readMoneyLoverSnapshot` → `buildMoneyLoverReview` → `planMoneyLoverCommit` → `writeCommit` → rerun, on a copy of the remote plus the real export, counts only) caught two problems the synthetic and property tests passed over. The first was 67 contested lines against an expected 21, with 37 offering no choice. The second was contests against groupings the page never showed. Both were fixed before hand-off (a305e3f1, 36dec36c).
5. The standalone call texts (what the app does, the alternative, an invented example, a recommendation, the cost of a wrong guess) were answered all OK by Pavel on one page (commit 5c45bf8f).
6. Turning the incident into tickets mid-session worked. Pavel's mid-repair request became MTKR-364 (a PDF and a CSV of one statement mapped to two accounts) and MTKR-365, so the fix landed while the repair was still going on.

## BAD
1. A wrong claim of mine became a ruling and cost a fix round. In the first acceptance report I wrote "my model never puts transfer rows into split or cover groups". It did. The manager ruled "transfer rows never join a split or cover" (a305e3f1), which dropped 17 real transfer covers and the send + fee split (T7), and it took 36dec36c to restore them. I stated a property of my own script from memory instead of checking it.
2. My first diagnosis compared aggregate counts, so it guessed the wrong cause. The real cause was contests against hidden competitors: a member's own 1:1 or near-row proposal. I found it only in round two, by dumping every offered grouping with row IDs and transaction ids and linking them. That cost one extra build-and-rerun round.
3. I leaked one real amount into a cross-session brief to the manager (a note's "shop + total" example on 2026-12-19). The advisor caught it, and I checked that MTKR-366 and the design doc did not carry it. Managers copy brief text into tickets, so this was one copy away from a public file.
4. My repair left one transfer with an expense's shape. I changed one row's accounts to a card → another own account but kept its expense-shaped totals and fee part, so the receiving account was credited the total with the fee instead of the amount that arrived. It was found the next day only because MoneyLover's record disagreed, and it needed a second commit to the remote. The repair's checks compared closing balances with statements, but the receiving account has no statement, so nothing caught it.
5. I gave the designer counts from my ±3-day matcher as if they were under the design's windows. I later had to recount: M3a 19 became 17 plus 2 in M4, and M6a 3 became 0. These were small corrections, but each was a round trip through the manager.
6. The page's wording problems surfaced only in Pavel's own browser pass, after the hand-off (MTKR-371, six screenshots):
   - identical button labels (six buttons reading "<amount> and <amount> of <date>" alike; two reading "<amount> of <day> and <amount> of <next day>");
   - the MoneyLover row repeated next to each candidate;
   - a transfer's other account not shown;
   - an M15 reason that didn't say Ignore is safe.
   The design review and the acceptance runs checked engine counts, not the words and labels on the page.
7. Harness friction was rediscovered for each harness:
   - the vitest config has to live outside the repo with a `node_modules` symlink;
   - `ImportStagingRepository.addFileIn` rejects `new TextEncoder().encode(…)` under jsdom (an `instanceof Uint8Array` realm mismatch), so it needs `Uint8Array.from(...)`;
   - the remote must load at its own migration version before migrating up.
8. `manage_issue_tags` failed on MTKR-371 because the `ai-assisted` tag does not exist in YouTrack. The memory already says to ask Pavel to create it once; it still costs a failed call each time.

## IMPROVE
1. Commit the real-data acceptance harness, so data-merging features get a counts-only run over Pavel's data before hand-off, without rebuilding it.
   - Where: the repo, as `src/import/moneylover/__tests__/moneylover.acceptance.samples.spec.ts`, run by `npm run test:samples`. It would take `MT_SAMPLES_DIR` and a remote-copy directory, and assert counts against stated expectations, never printing values.
   - Evidence: GOOD 4, BAD 7.
2. Add a reviewer rule: an acceptance comparison diffs the build's items (groups, matches) against the model's items by id, never only aggregate counts.
   - Where: the feature-build-playbook skill's reviewer rules file, and docs/plans/2026-12-12-ticket-pipeline-briefs/ (the reviewer brief).
   - Evidence: BAD 2.
3. Add a rule: before a claim about one's own model, script or data becomes a ruling or a ticket requirement, check it in the code or data and quote the check. The repo CLAUDE.md's "Review findings need evidence" covers reviews, not claims sent between sessions.
   - Where: the feature-build-playbook skill (seam reviews, reviewer rules), and a line in the repo CLAUDE.md working rules ("Knowledge files hold checked facts" could name messages between sessions too).
   - Evidence: BAD 1.
4. Extend "Synthetic data only" to messages between sessions and briefs: invented values even there, because managers copy brief text into tickets and docs.
   - Where: the repo CLAUDE.md working rules, under "Synthetic data only".
   - Evidence: BAD 3.
5. Add a data-repair checklist:
   - a repair that changes a transaction's accounts re-derives its totals and parts with the import's shape functions (`shapeSingle`/`shapePair` in `src/import/revolutPlan.ts`);
   - accounts with no statement are checked against another source (MoneyLover's balances or rows).
   - Where: the private data repo's `repair/README.md` (its follow-up section records the case), plus a memory note pointing to it.
   - Evidence: BAD 4.
6. A data expert recounts under the design's exact rules (windows, caps, exclusions) before counts enter a design doc, and says which windows a count used.
   - Where: the feature-build-playbook skill, in the brief for a data or domain expert session.
   - Evidence: BAD 5.
7. Add a screen check to the acceptance step:
   - a unit test that no two offer or button labels within one review line read alike;
   - a browser pass, before hand-off, over one real line of each outcome kind (local only), reading the reason text and the buttons.
   - Where: the feature-build-playbook skill (hand-off checklist) and the import's tests (`src/import/moneylover/__tests__/reviewWords.spec.ts`).
   - Evidence: BAD 6 (MTKR-371 points 3, 5, 7 and 8).
8. Make `ImportStagingRepository.addFileIn` accept any `ArrayBufferView` (`ArrayBuffer.isView`) instead of `instanceof Uint8Array`, so harnesses and jsdom tests don't trip on realms.
   - Where: a small ticket (src/db/repositories/ImportStagingRepository.ts:574). If it is kept, add one line under the repo CLAUDE.md test helpers.
   - Evidence: BAD 7.
9. Ask Pavel once to create the YouTrack tag `ai-assisted`, then drop the "if it doesn't exist" branch from the memory note.
   - Where: memory `youtrack-ai-assisted-marker.md`.
   - Evidence: BAD 8.

## ALREADY CHANGED IN THIS SESSION (don't duplicate)
- No edits to the app repo's CLAUDE.md, the playbook skill, the ticket-pipeline briefs, scripts, hooks or memory.
- The private data repo:
  - the repair commit;
  - `repair/` with README, `run.sh`, pipeline, harness, analysis;
  - the fee follow-up (`repair/harness/fix-fee.ts` and a README follow-up section).
- YouTrack:
  - MTKR-371 got a "🤖 ai-assisted / What to change" section (points 1–8 with done-when) and was put under MTKR-10;
  - MTKR-364, 365, 366 and the S9(b) follow-up were filed by the managers from my briefs, not by me.
