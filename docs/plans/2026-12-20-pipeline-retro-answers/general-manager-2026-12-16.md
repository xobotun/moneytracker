# general-manager-2026-12-16 (received 2026-12-20)

Retro from general-manager-2026-12-16 (session 1460587d; 16–19 Dec, about 45 tickets, every merge through the full gate).

## 1. GOOD

- **One reviewer kept per area, across tickets.** Re-checks and neighbouring tickets went to the same reviewer by SendMessage; it already knew the code and reused its probes. `review-mtkr-330` (Opus) reviewed 330, 338, 346/348, 337/358 and 364. `review-mtkr-327` (Opus) reviewed 327, 325/326, 357, 359/360 and 362. Nearly every round found a real wrong-money or duplicate path, for example both transfer legs with a fee (327 I1), a second transaction on `main` (found in the 325/326 review, filed as MTKR-359), and a one-line CSV+PDF statement duplicated (364 I1).
- **Reviews went to a file, with replies of 12 lines at most.** That kept my context at 69 % after four days and about 45 tickets, with review files under `scratchpad/reviews/` for later reading.
- **A Sonnet sorter ran first on 19 Dec** (`ticket-sorter-1219`). Its plan file gave sizes, file overlaps, reviews, reserved story IDs and waves. The wave plan produced no file clashes between parallel builders.
- **Builders made their own worktrees and didn't merge; a fresh Sonnet merger per branch ran `scripts/merge-task.sh`.** The gate caught real problems before `main`: an unused parameter in MTKR-329's test, and a lint fix that dirtied a synced folder (the MTKR-352 merge).
- **Performance work was proven with equivalence tests** (`seededRandom`, `distinctCases`, assert `cases.count`) plus deliberate mutations, on MTKR-331, 351 and 356. Results stayed identical while rebuilds got about four times faster.
- **The coordinator ran its own wait loop.** A background `until` loop on `.git/merge-task.lock`, `MERGE_HEAD` and load ≤ 12, followed by a fresh merger, was reliable where agents' own waits were not.
- **Medium calls were decided and recorded in the tickets, not asked.** Examples: MTKR-326's fee part following the bank's fee, and MTKR-362's recorded completion never vouching. Pavel answered the few real questions (337, 342, 354, 355) in ticket comments within hours.
- **A peer session with domain knowledge** (import-fixer-1) reported a real corruption with a precise diagnosis and later gave constraints (never retire rules carrying `identity` or `via`). That turned MTKR-364 into a precise brief.
- **Plan usage was checked before every dispatch.** On 19 Dec I held an Opus builder until the 5-hour window reset at 06:00 instead of stalling at 80 %.

## 2. BAD

- **Mergers and builders kept handing back mid-wait,** despite "waiting is part of your job" in every brief.
  - Instances: `build-mtkr-334` twice (16 Dec, load about 27), and `merge-356` twice (19 Dec, lock held by the 329 merge).
  - Cost: two extra dispatches, plus a `TaskStop` and the coordinator's own loop.
- **Finished agents left their Monitor watchers running.**
  - Instances: `merge-331-compute`, `merge-352b`, `merge-353`, `merge-329-336` and `merge-364`. Each needed a `TaskStop` by hand.
  - One stopped merger returned a "SECURITY WARNING: unreviewed" result, which had to be checked.
- **Tests that didn't catch their bug kept reaching review.**
  - MTKR-343: the dialog tests were never seen failing.
  - MTKR-329: the no-op-pick test passed without its fix.
  - MTKR-350: eight guarantees were left unguarded, and the reviewer broke them all with tests still green.
  - MTKR-349: the pending label was untested.
  - MTKR-353: the To side was untested.
  - Cost: one extra fix round each.
- **Builders swapped the brief's approach silently.** On MTKR-351, the builder deferred the rebuild instead of making it cheaper, and a second round was needed for the matcher.
- **Frozen copies of old code were committed as test references.**
  - Instances: `memoryReference.ts` (520 lines, MTKR-331) and `matchReference.ts` (MTKR-351). Both were deleted before merge, which cost a commit and a brief each.
- **Story-format mistakes passed `check-stories`.**
  - MTKR-329 retired one sentence of TXN-06.17, not the whole rule.
  - MTKR-336 left ACCT-07.17 untrue, and ACCT-07.16 and TXLIST-08.12 cited the retired ACCT-07.18.
  - Each was found by a reviewer, not the tool.
- **The push approval didn't carry across sessions.**
  - On 16 Dec, a merge + e2e + push agent was refused by the permission classifier, because "push once everything is merged" had been said to the 12-14 session.
  - Cost: a re-dispatch without the push, and a question to Pavel.
- **The handover to the Fable session bought nothing.**
  - On 16 Dec I handed over at 98 % of the 7-day window. The Fable session reported the same 7-day figure (100 % at 16:22) and handed back.
  - My memory note that day says the reset "covered Fable only", but the Fable session's figures contradict it. The note needs correcting.
- **Pavel's new samples turned the gate red on `main`.**
  - On 16 Dec, new files in `report-samples/` failed `test-samples`, and every merge was blocked until the reader fix MTKR-341 landed.
  - Cost: MTKR-340 and 343 waited, ready, for several hours.
- **A synced folder broke the gate.** Pavel's commit c0eea0aa added `docs/claude-setup/`, and lint `--fix` edited a file there, so the MTKR-352 merge aborted on a dirty tree (19 Dec). Fixed by 86a6bc72.
- **Real data was corrupted despite reviews.**
  - What happened: a Revolut CSV and its PDF were keyed to two accounts, duplicating about 100 lines in Pavel's data.
  - The branches 330, 341 and 346 had all been reviewed, but each review checked its own branch's claims, and no test asserts "one bank line is written once whatever the import order".
  - MTKR-359, 362 and 364 were all found by hand-written probes.
- **The shared headless Playwright MCP was steered by one builder while others needed it.**
  - On 19 Dec, the 350, 329 and 336 builders wrote their own Playwright scripts.
  - The 354 builder reused the shared Vite cache, so the review server had to be restarted with `--force`.
- **Subagents of the 12-14 session couldn't be resumed from mine.** The MTKR-313/314 and 330 re-checks needed fresh reviewers that rebuilt their context.
- **The YouTrack tag `ai-assisted` doesn't exist.** Mergers and filers tried it and reported failure every time.

## 3. IMPROVE

1. **Make mergers clean up after themselves.** Add to `docs/plans/2026-12-12-ticket-pipeline-briefs/merge-brief.md`: "When you finish, stop every Monitor or background task you started (TaskStop) and leave none running." Evidence: the five leftover watchers above.
2. **Make the coordinator own the lock wait.**
   - In `merge-brief.md`, say "the coordinator waits for the lock; if it is taken, report at once" instead of asking mergers to wait.
   - In feature-build-playbook's `manager-brief.md`, add the coordinator-side `until` loop as the standard way.
   - Evidence: 334 and 356.
3. **Require evidence that new tests catch their bug.**
   - In `build-brief.md` §3, add: "Your report states, for each new test, that you saw it fail with the fix removed. A test that passes without the fix is deleted or rewritten."
   - In feature-build-playbook's `reviewer-rules.md`, make "break each guard once" mandatory.
   - Evidence: 343, 329, 349, 350 and 353.
4. **Ban frozen copies of old code.** In `build-brief.md`, add: "Equivalence tests compare against a switch or a second code path, never a frozen copy of old code committed to the repo." Evidence: 331 and 351.
5. **Teach `scripts/check-stories.mjs` two more checks:**
   - a `[retired …]` marker that doesn't wrap a whole rule;
   - a live rule's text citing a retired ID.
   Evidence: 329 and 336.
6. **Add an import invariant property test.**
   - A generated spec (`seededRandom`) runs random files and orders through review, commit and Undo: CSV+PDF pairs, pending then completed, transfer legs with fees, pockets and savings statements, separate Imports.
   - It asserts each bank line is written once and every account's balance equals the bank's.
   - The playbook's `planning.md` already says to add a property test after the core module merges; it was never done for the import.
   - Land: a new ticket plus `src/import/__tests__/`. Evidence: MTKR-359, 362 and 364, the last one in real data.
7. **Record that a push word is per session.** In the repo's CLAUDE.md (Workflow, "push only when Pavel asks") and the playbook's `handover.md`, add: "A push go-ahead holds only in the session Pavel gave it in; a new manager asks once." Evidence: 16 Dec.
8. **Correct the plan-usage memory.**
   - In memory `pause-at-plan-usage`, replace my 16 Dec "Fable only" line with: "a handover to another model's session did not free room; the Fable session counted against the same 7-day figure."
   - In feature-build-playbook's `handover.md`, add: "don't hand over to buy plan room".
9. **Guard against new samples.** In the repo's CLAUDE.md (`test:samples`) and `merge-brief.md`: "when `report-samples/` changes, run `npm run test:samples` on `main` before dispatching merges; a red samples step blocks every merge". Evidence: 16 Dec.
10. **Settle the `ai-assisted` tag.** Either Pavel creates the tag, or the briefs and memory `youtrack-ai-assisted-marker` drop the tag step and keep only the `🤖 ai-assisted` line. Evidence: failures on every filing.
11. **Give each builder its own browser.** In `build-brief.md` and the repo's CLAUDE.md (Commands): "never use the shared Playwright MCP from a builder; run a headless Playwright script with its own browser on your own port, and never `--force` the shared Vite cache". Evidence: 19 Dec.
12. **Hand reviews over with the work.** In the playbook's `handover.md`, list the review files folder and each area's reviewer findings, so a new session's reviewers start from them. Evidence: the 12-14 → 16 handover.
13. **Write down reviewer model choice from results.** In the playbook's `planning.md`: Sonnet reviewers found important issues on UI and store branches (349, 350, 351, 353), so Sonnet is enough there; Opus stays for import writes, fees, rules and sync.
14. **Keep a review-only questions channel for peers.** A peer session's constraint, such as import-fixer-1's "never retire identity or `via` rules", goes into the builder's brief verbatim and into the ticket comment, so the reviewer checks it too. This worked on 364; land it in the playbook's `manager-brief.md`.

## Already changed during the session

- **Memory:** `pause-at-plan-usage` got the 16 Dec note about the reset covering "Fable only". It needs the correction in item 8.
- **Repo commits by agents:**
  - 86a6bc72: `docs/claude-setup/` excluded from lint.
  - MTKR-341: the samples spec reads byte-identical copies once.
  - MTKR-364: the samples spec asserts the CSV↔PDF text-match counts.
  - MTKR-313/314: CLAUDE.md's `CorrectionFields.vue` pointer.
  - MTKR-330: CLAUDE.md's Sync tables note on `pattern.via`.
- **No direct edits** by me to the playbook, the briefs or global CLAUDE.md.
