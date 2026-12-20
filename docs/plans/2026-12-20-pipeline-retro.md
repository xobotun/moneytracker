# The build pipeline, 13 to 20 December: retrospective (2026-12-20)

Pavel asked for it on 2026-12-20: "Run some kind of retro for `general-manager-2026-12-09`, `general-manager-2026-12-14`, `general-manager-2026-12-16`, `general-manager-2026-12-19` and `import-fixer-1`. Ask them if they have something that could improve the pipeline when working with the product. What was bad, what was good, and what can be improved?"

- **How:** a coordinating session asked each of the five sessions the same three questions by cross-session message. Each answered from its own transcript, ledgers and handovers, with a concrete instance for every point. This file compiles their answers. The rules agreed in it were applied the same day to the ticket-pipeline briefs, the `feature-build-playbook` skill, the repo's and the global CLAUDE.md and Claude's memory (see "What changes").
- **The answers, as sent:** [2026-12-20-pipeline-retro-answers/](2026-12-20-pipeline-retro-answers/). Real values from Pavel's data were replaced with placeholders before anyone else read them; counts stayed.
- **Before this one:** [2026-12-12-ticket-pipeline-retro.md](2026-12-12-ticket-pipeline-retro.md), the first Ready For Claude run. Where the two differ, this one is newer: it replaces the earlier rule on full-suite runs (its point 5) and on the merger's wait.

## The sessions

| Session | Dates | Work |
|---|---|---|
| general-manager-2026-12-09 | 13–14 Dec | MTKR-278's UX run, MTKR-38, the artifact archive, a 28-ticket Ready For Claude batch, and Pavel's first real import (MTKR-288, 306, 307, 310, 312) |
| general-manager-2026-12-14 | 14–16 Dec | About 30 tickets, among them MTKR-291 (T1–T4), 312, 317, 324, 330 and 313/314 |
| general-manager-2026-12-16 | 16–19 Dec | About 45 tickets, every merge through the full gate |
| general-manager-2026-12-19 | 19–20 Dec | The MoneyLover import, MTKR-366, from design to a push: 28 plan tasks, about 35 merges and about 150 subagents |
| import-fixer-1 | 18–20 Dec | A repair of Pavel's synced data; the MoneyLover brief, design review and three acceptance runs over his real export; MTKR-371 |

Below, the sessions are named by their date (09, 14, 16, 19) and import-fixer-1 as "the data session".

## What worked (keep)

- **Independent reviews with probes found real bugs on nearly every branch.** All four managers report it, on import writes, money, sync, budgets and tags. Examples: MTKR-171's Save refused after a tag merge on another device (09); MTKR-324's savings statement of another holder folding into Pavel's CSV (14); both legs of a transfer carrying a fee (16, MTKR-327); and critical C1, a full re-drop of an imported MoneyLover export recreating every Add row, caught before the merge (19). Asking each reviewer to force the fix off and watch the test fail made the verdicts trustworthy (09, 14).
- **The same reviewer per area, across tickets.** Re-checks and neighbouring tickets went to the reviewer that already knew the code, by SendMessage, and each round found the next layer (14, 16). Reviewers' probe specs became the builders' tagged tests (14).
- **Reviews in a file, replies of 12 lines at most.** 16's context stood at 69 % after four days and about 45 tickets.
- **Generated tests found what reviews missed.** The MoneyLover engine's seeded property test (600 seeds in about 27 s, inside the gate) found four engine bugs that every reviewed task had missed (19). Performance work was proven by equivalence tests over `seededRandom` cases plus deliberate mutations: results stayed identical while rebuilds got about four times faster (16, MTKR-331, 351, 356).
- **Pavel's real data, counts only.** Every session that used it found something no synthetic test had:
  - The data session's acceptance runs of the finished MoneyLover engine found 67 contested lines where 21 were expected, and contests against groupings the page never showed. Both were fixed before hand-off.
  - A counts-only reproduction for MTKR-306 found that 0 of 419 kept edits followed after a CSV was added (09).
  - A short script settled how to recognise MoneyLover's transfer categories without a question to Pavel (19).
  - Splitting the roles kept the values on one side: the data session held the real export, and only counts crossed to the manager, the tickets and the docs.
- **Checks before the build.**
  - The data session's design review found 6 blocking problems in the MoneyLover design before any code was written.
  - The pre-flight scan found 2 blocking and 12 important plan problems, and merged the plan from 31 tasks to 28 (19).
  - The store-contract walk listed 17 store gaps before any store task started (19).
  - `scripts/sdd/task-brief.sh` carried up to 29 ROUTE lines per brief, so no docs pass was needed (19).
  - Test-writers after implementers found real bugs (19).
- **A sorter first.** It made waves of at most four tickets with no shared files, reserved story IDs, `needs-pavel` with options and `already-done` with evidence (09, 16). Reserved IDs meant no ID clash across about 20 branches (09).
- **`scripts/merge-task.sh` with the gate.** Well over 100 merges across the four managers, and none broke `main`. Its lock serialised them, and its rerun of a failing file alone saved several gates (14).
- **Few calls, decided from Pavel's own answers.** Calls that follow his earlier answers were decided and recorded in the ticket as "Decided (coordinator, date)" (14, 16). The MoneyLover build needed two pages of five calls each (19), and the calls written to stand alone were all answered OK (the data session, 09).
- **Stopping instead of guessing, and investigating first.** MTKR-288, 42 and 286 stopped on a real question (09). Investigation showed that MTKR-321/322/324's suspected trigger was not the cause, so no wrong fix was built (14).
- **Browser checks on production builds.** Two production builds found MTKR-301 and MTKR-309 before Pavel did (09).
- **A second agent vetting the archive.** It looked at all 72 archived images and found a real card's last four digits, which were redacted before they entered history (09).
- **Handovers with the in-flight work.** A handover file plus the in-flight agents' final reports, forwarded by SendMessage, lost no work (09, 14).
- **Repairs through the app's own code.** The data session repaired Pavel's synced data by loading it into an in-memory database through the app's repositories, mutating it and exporting it. It checked the result five ways: a byte-identical round trip, recomputed ids, `recalculateBalances` changing nothing, a simulated device merge with 0 conflicts, and a rebuild of the pushed commit byte for byte.

## What went wrong

1. **Agents told to wait for the merge lock handed back mid-wait.**
   - **What happened:** every brief said "waiting is part of your job". Still, the MTKR-280 and 244 mergers and the MTKR-322 builder stopped (14), and so did `build-mtkr-334` and `merge-356`, each twice (16).
   - **Cost:** a re-dispatch each time. Both managers ended up running the wait loop themselves, which worked.
   - **Change:** D1.
2. **Finished agents left watchers running, and reports were long.**
   - **What happened:** about 6 (09), 8 (14) and 5 (16) finished agents kept a Monitor or a wait loop running and had to be stopped by hand; some handed back twice (14). Final reports of 1,500 to 3,000 words filled the coordinators' context: 09 handed over at 79 %, 14 at 87 %, and 19 reached about 85 % on one build, mostly from per-event ledger appends and relayed reports.
   - **Change:** D9, D17.
3. **Parallel full-suite runs overloaded the machine.**
   - **What happened:** four to seven agents running the whole suite drove the 1-minute load to 25–40, once with about 87 vitest processes (09, 14). Gates then timed out in `story-coverage.spec.ts`, `test-zones.spec.ts`, `gate.spec.ts`, `breakpoints.spec.ts`, PILE-08.9 and ACCT-03.11. MTKR-303 needed three gate attempts (14).
   - **Change:** D2.
4. **Tests that could not catch their bug reached review.**
   - **What happened:**
     - Builders skipped "undo the fix and watch the test fail" (09: MTKR-139, 290, 310).
     - Tests passed without their fix, or left a guarantee unguarded (16: MTKR-343, 329, 349, 353). On MTKR-350 the reviewer broke eight guarantees with the tests still green.
     - Two builders committed frozen copies of old code as test references, among them `memoryReference.ts`, 520 lines (16: MTKR-331, 351).
     - A test our own fix introduced, ACCT-03.11, was flaky. Its first fix treated the wrong cause, which was the frozen clock and Vue's event timestamps (09, MTKR-293, MTKR-311).
   - **Cost:** a fix round each, and four or more gate retries for ACCT-03.11.
   - **Change:** D2, D10.
5. **Agents disturbed each other's shared state.**
   - **What happened:**
     - A builder ran `pkill -f vitest` to stop its own hung run. That killed another merger's gate (exit 143) and a builder's suite (14, 15 Dec).
     - A reviewer checked out a branch in the main checkout while a merge held `MERGE_HEAD` and was running its gate (19, 20 Dec). The merge survived, but its result was briefly in doubt.
     - Several page agents shared one headless Playwright browser and resized and navigated each other's pages (19, 16).
     - One builder's screenshots vanished with its worktree (19).
     - One builder reused the shared Vite cache, so the review server had to be restarted with `--force` (16).
   - **Change:** D7, D16.
6. **Permissions belong to one agent and one session.**
   - **What happened:**
     - Agents started in a worktree were refused `cd` and `git -C` into the main checkout, so they could not run `merge-task.sh` (09, three times on 13 Dec).
     - A builder briefed "do not merge" was refused when a later message told it to merge (14, MTKR-312).
     - A push agent was refused because Pavel's "push once everything is merged" had been said to an earlier session (16, 16 Dec).
   - **Cost:** a round trip each, two of them through Pavel.
   - **Change:** D8.
7. **Each review checked its own branch, and real data was corrupted anyway.**
   - **What happened:**
     - A Revolut CSV and its PDF were keyed to two accounts, duplicating about 100 lines in Pavel's data, although the branches involved (MTKR-330, 341, 346) had all been reviewed (16). No test asserts "one bank line is written once, whatever the import order"; MTKR-359, 362 and 364 were found by hand-written probes.
     - The MTKR-288 build missed that Save allowed an interest line while its fee question was open. Pavel saved 10 such rows in his real import and needed a four-step recovery (09, MTKR-312).
     - The MoneyLover build folded one seam review into a task's review and ran none for waves 5–7. It also merged four fix rounds without a re-review (T22, T24, T26, groups-fix-2). The final review, asked for only at the end, found issues in exactly those areas (19).
   - **Change:** D5, D6, D12, and the property test P3.
8. **An unchecked claim became a ruling.** One incident, reported from both sides.
   - **What happened:**
     - The data session wrote from memory that its model "never puts transfer rows into split or cover groups"; it did.
     - The manager turned that into a ruling unchecked. The ruling dropped 17 real transfer covers and the send-plus-fee case, which cost an Opus fix round and another acceptance run.
     - The data session's first diagnosis compared aggregate counts and guessed the wrong cause. Its counts for the design used its own matching window, not the design's, and had to be redone.
     - The two sessions' counts differed in whether transfers were included, which confused both (19).
   - **Change:** D13.
9. **Real values came close to public files.**
   - **What happened:** the data session put one real amount into a brief for the manager, and managers copy brief text into tickets and docs. The advisor caught it, and neither the ticket nor the design carried it. The archive agent checked only a sample of screenshots; the second agent's full pass found the card digits (09).
   - **Change:** D14, D23.
10. **Builders widened tickets or swapped the approach.**
    - **What happened:**
      - MTKR-123's builder added a new counting rule, GAUGE-03.8, which cost a review round and a calls page (09).
      - That calls page's wording ("gifts, opening money count as saved") made the change read wider than it was (09).
      - MTKR-351's builder deferred a rebuild instead of making it cheaper, as briefed (16).
      - MTKR-281's builder put a ticket comment into CLAUDE.md as a quote (14).
    - **Change:** D11, D24.
11. **Import-write builders re-entered the same edge cases.**
    - **What happened:** MTKR-312, 317, 244, 324 and 330 needed two or three review rounds each, at 400–800k tokens per builder. The rounds kept finding the same few cases: edits kept from before the change, splits, two currencies, picks and the bank's amount, CSV plus PDF, and own transfers (14).
    - **Change:** D12.
12. **Overlaps were found late.**
    - **What happened:**
      - Two tickets touched `rowShared.ts` unnoticed and merged clean by luck (14).
      - Merge order produced conflicts the merger was briefed to skip, so two extra agent runs followed (09). One merger committed conflict markers into `docs/stories/app.md` (09).
      - A sorter named files without checking them (14: MTKR-226, 295).
      - Four tasks needed mid-wave fields on one shared type file (19).
      - Renumbered plan tasks left stale numbers in the workspace rules (19).
      - `check-stories` passed a retired marker covering one sentence of a rule, and live rules citing a retired ID (16: TXN-06.17, ACCT-07.16 to 07.18, TXLIST-08.12).
    - **Change:** D3, D19, and P1, P2, P7.
13. **A known defect was pushed.**
    - **What happened:** a final browser check found that Reload does nothing on a first visit. It was filed in Backlog (MTKR-301) and MTKR-283 was pushed anyway. Pavel hit it in production within the hour, since Ctrl+F5 makes every page uncontrolled, and the fix surfaced MTKR-309 (09).
    - **Change:** D20.
14. **Plan usage and handovers.**
    - **What happened:**
      - The 5-hour window reached 90–93 % twice, and Opus work waited about 1.5 and 2.5 hours (19).
      - A handover to a Fable session freed no room: it read the same 7-day figure and handed back (16).
      - A memory note held a wrong usage threshold, and a handover happened at 87 % under an old rule (14).
      - 09's handover file was stale when sent.
      - Another session's subagents could not be resumed, so re-checks needed fresh reviewers (16).
    - **Change:** D17, D18.
15. **YouTrack slips.**
    - **What happened:**
      - A builder filed MTKR-294 under the wrong epic, which the MCP cannot undo (09).
      - A ticket ID was promised before the ticket existed and came out different (09).
      - Tickets with open questions were left in Backlog (14).
      - Every session's call to tag a ticket `ai-assisted` failed, because the tag does not exist.
    - **Change:** D21, call C2.
16. **The gate went red for reasons outside the branch.**
    - **What happened:** new files in `report-samples/` failed `test-samples` on `main`, and every merge waited several hours for MTKR-341 (16). Lint's `--fix` edited `docs/claude-setup/` and aborted a merge on a dirty tree; 86a6bc72 excluded that folder from lint (16).
    - **Change:** D22.
17. **Only Pavel read the import page's words.**
    - **What happened:** identical button labels, the MoneyLover row repeated beside each candidate, a transfer's other account missing, and an unclear reason surfaced in his own browser pass, after the hand-off (MTKR-371). The design review and the acceptance runs had checked counts, not words. The e2e suite has no Import spec, so its 22 green tests said nothing about the MoneyLover screens (19).
    - **Change:** D15, and P5.
18. **A long debug run preceded a one-line answer.**
    - **What happened:** a four-question dialog about MTKR-306 was declined. Then about 68 minutes and 468k tokens of debugging passed before Pavel's one-line answer ("it was asking about the withheld tax") settled it (09).
    - **Change:** call C1.
19. **Harness friction was rediscovered for every harness.**
    - **What happened:**
      - A vitest config outside the repo needs a `node_modules` symlink.
      - `ImportStagingRepository.addFileIn` rejects bytes from another realm.
      - A remote must load at its own schema version before migrating up (the data session).
    - **Change:** P4, P6.

## What changes, and where it landed

Each rule names where it was written. The briefs are those in [2026-12-12-ticket-pipeline-briefs/](2026-12-12-ticket-pipeline-briefs/), which gained `review-brief.md`. The playbook is the `feature-build-playbook` skill, mirrored in [docs/claude-setup/skills/](../claude-setup/skills/feature-build-playbook/).

- **D1. The coordinator owns the merge wait.** It runs one background `until` loop on `.git/merge-task.lock`, `.git/MERGE_HEAD` and a 1-minute load of 12 or less, then dispatches a fresh merger. A merger that finds the lock held or `MERGE_HEAD` present reports at once: that is another merge in progress, not a dirty tree. *Where:* `merge-brief.md`, the playbook's `manager-brief.md`, memory `parallel-ticket-pipeline`.
- **D2. One rule for test runs.**
  - Builders and fixers iterate with `npm run type-check` and scoped runs.
  - A builder whose change touches shared code (a store, a shared component, a test helper, `src/db/`, `src/sync/`) runs the full suite once before review; nobody else does, and the gate runs it at merge.
  - The coordinator allows at most two full-suite runs at once outside the gate, and starts no builder while the load is above 12.
  - Every new or changed test runs alone and in its file. One that waits on the UI, a timer or the clock also runs ten times in a row.

  *Where:* `build-brief.md`, the playbook's `implementer-rules.md` and `manager-brief.md`.
- **D3. A merger may resolve a conflict whose intent is clear.** In `docs/stories/`, CLAUDE.md or a few lines of code, it keeps both sides, runs the conflicted files' specs and greps for conflict markers before the gate. Otherwise it aborts and reports. *Where:* `merge-brief.md`.
- **D4. Keep the reviewer, rotate the fixer.** Re-checks go to the same reviewer by SendMessage. A fixer is replaced by a fresh one with a self-contained brief after about three rounds, or when its report says its context is large; one fixer died with "Prompt is too long" after about seven rounds (19). *Where:* the playbook's `manager-brief.md`, `review-brief.md`.
- **D5. A fix round that changes behaviour gets a scoped re-review before merge,** by the same reviewer. *Where:* the playbook's `manager-brief.md` and `SKILL.md`.
- **D6. Every plan ends with a whole-build Opus review and a browser pass over the newest UI, after all fix rounds;** seam reviews are never folded into a task's review or skipped. *Where:* the playbook's `planning.md` and `SKILL.md`.
- **D7. Never disturb shared state.**
  - Only the merger, or the coordinator while no merge runs, touches the main checkout. Anyone else reads a branch with `git show`, `git -C <worktree>` or a `git archive` copy.
  - Nobody kills a process they did not start.

  *Where:* the repo's CLAUDE.md (Working rules), `build-brief.md`, `merge-brief.md`, `review-brief.md`, the playbook's `reviewer-rules.md` and `implementer-rules.md`.
- **D8. Who merges and who pushes is settled at dispatch.**
  - Builders in worktrees never merge; a fresh merger started without isolation does.
  - A message never flips "do not merge" into "merge".
  - A push go-ahead holds only in the session Pavel gave it in.

  *Where:* the repo's CLAUDE.md (Workflow), `build-brief.md`, `merge-brief.md`, the playbook's `manager-brief.md` and `handover.md`.
- **D9. Short hand-backs, nothing left running.** A final report is at most about 400 words, with the details in a file it names; reviewers keep 12 lines. Before the report, the agent stops every background task and Monitor it started, and it hands back once. *Where:* the global CLAUDE.md, the three briefs and `review-brief.md`, the playbook's `implementer-rules.md`.
- **D10. Tests prove themselves.**
  - A builder's report states that each new test failed with the fix removed.
  - A reviewer breaks each guard once.
  - Equivalence tests compare against a switch or a second code path, never a frozen copy of old code.

  *Where:* `build-brief.md`, `review-brief.md`, the playbook's `reviewer-rules.md` and `implementer-rules.md`.
- **D11. Stay inside the ticket.** A builder never adds a counting, storing or refusing rule the ticket did not name, and never swaps the brief's approach: it stops and reports. Builders list the facts CLAUDE.md needs; the coordinator applies them. *Where:* `build-brief.md`, the playbook's `implementer-rules.md`.
- **D12. An edge-case matrix for import-write, money and sync work.** The builder's own tests cover, where they apply:
  - edits kept from before the change;
  - splits;
  - two currencies;
  - a pick and the bank's amount;
  - CSV plus PDF of one statement;
  - own transfers with a fee;
  - deleted or merged categories;
  - a second Import of the same file;
  - Undo.

  *Where:* `build-brief.md`, the playbook's `planning.md`.
- **D13. Claims are checked before they become rules.**
  - A claim about one's own script, model or data is checked, and the check quoted, before it becomes a ruling, a ticket requirement or a count in a design.
  - An acceptance comparison diffs items by id, not aggregate counts.
  - A count says which rules and windows it used, and what it includes.

  *Where:* the repo's CLAUDE.md (Working rules), the playbook's `manager-brief.md` and `reviewer-rules.md`, `review-brief.md`.
- **D14. Values never travel; counts may.**
  - "Synthetic data only" covers briefs, messages between sessions and ticket text too.
  - A manager or a data session may run a short counts-only script over `report-samples/` in the main checkout: the script in the scratchpad, the output counts and booleans only.
  - Builders read the samples only when their brief says so.

  *Where:* the repo's CLAUDE.md (Synthetic data only), memory `import-report-samples`.
- **D15. A real-data acceptance and a screen check close a data-merging feature.** When Pavel's data is at hand, the plan's last tasks include:
  - a counts-only acceptance run of the finished engine;
  - a read of the page's words and labels over one line of each outcome kind.

  *Where:* the playbook's `planning.md` and `SKILL.md`.
- **D16. One browser per agent.** Builders run their own headless Playwright script on their own port, or browser checks run one at a time. Screenshots go under the session's scratchpad, never into a worktree. Only the coordinator restarts the review server with `--force`. *Where:* the repo's CLAUDE.md (the Playwright note), `build-brief.md`, the playbook's `planning.md`.
- **D17. Coordinator context and handovers.**
  - Reports go to files, and a cheap agent may append the ledger lines.
  - The handover snapshot stays current; at send time, the message lists what changed since it was written.
  - The handover lists the review files and each area's open findings.
  - Handing over to another model's session did not free plan room. That is an observation from 16 Dec; the cause is unchecked.
  - The playbook's "near 80 %" became the current rule: hand over only over 90 %.

  *Where:* the playbook's `handover.md`, `ledger-format.md` and `SKILL.md`, memory `pause-at-plan-usage`.
- **D18. Pace Opus work by the 5-hour window.** Start Opus-heavy waves right after a reset. Above about 85 %, hold new Opus work and set a background timer to resume at the reset. *Where:* the playbook's `manager-brief.md`.
- **D19. Find overlaps before dispatch.**
  - The sorter greps every file it names.
  - The coordinator lists each open branch's changed files, and tickets that share a file go in different waves.
  - A shared type file has one owner per wave.
  - Renumbered tasks are grepped out of the workspace's rules.

  *Where:* `sort-brief.md`, the playbook's `manager-brief.md`, `planning.md` and `preflight.md`.
- **D20. A final check's defect on a path the user cannot avoid blocks the push.** That covers startup, update, reload, sync and an import's write. Only cosmetic findings wait in Backlog. *Where:* the playbook, `merge-brief.md`.
- **D21. YouTrack hygiene.**
  - The coordinator names the epic of any follow-up.
  - Nobody quotes a ticket ID before the ticket exists.
  - No tag call: YouTrack labels what its MCP writes as AI-assisted itself (Pavel's answer to C2), and the `🤖 ai-assisted` line stays.

  *Where:* the briefs, the playbook's `manager-brief.md`, memory `youtrack-ai-assisted-marker`.
- **D22. New samples can turn the gate red.** When `report-samples/` changes, run `npm run test:samples` on `main` before dispatching merges. *Where:* the repo's CLAUDE.md (`test:samples`), `merge-brief.md`.
- **D23. A second agent vets an artifact archive.** It checks every image and every `db/` answer before the archive is committed. *Where:* the repo's CLAUDE.md (Artifacts), memory `archive-artifacts-in-repo`.
- **D24. A call's options say what stays the same,** with one example per case they change. *Where:* the global CLAUDE.md (Calls), the playbook.
- **D25. A peer's constraint is passed on verbatim** into the builder's brief and the ticket, so the reviewer checks it too (16, MTKR-364). *Where:* the playbook's `manager-brief.md`.
- **D26. Reviewer models by results.** Sonnet reviewers found important issues on UI and store branches (16: MTKR-349, 350, 351, 353), so Sonnet suffices there. Opus stays for import writes, fees, rules, sync, money and seams. *Where:* the playbook's `planning.md`.

## Proposed, not started

Tooling and test changes, filed in Backlog on 2026-12-20 rather than built here (MTKR-379, 380 and 385 under MTKR-14 "Epic: Testing & tooling"; the rest under MTKR-10 "Epic: Import"):

- **P1, MTKR-379.** `scripts/merge-task.sh` learns to wait for the lock, `MERGE_HEAD` and the load itself, and the gate fails on conflict markers in tracked files (14, 09).
- **P2, MTKR-380.** `scripts/check-stories.mjs` reports a `[retired …]` marker that does not cover a whole rule, and a live rule citing a retired ID (16).
- **P3, MTKR-381.** An import invariant property test runs random CSV and PDF pairs through review, commit and Undo, in random orders: pending then completed lines, transfer legs with fees, pockets and savings statements, separate Imports. It asserts that each bank line is written once and every account's balance equals the bank's (16).
- **P4, MTKR-382.** A committed, counts-only acceptance spec over the real MoneyLover export, run by `npm run test:samples` (the data session).
- **P5, MTKR-383.** An e2e journey through the Import page with a synthetic MoneyLover file and a statement CSV (19).
- **P6, MTKR-384.** `ImportStagingRepository.addFileIn` accepts any `ArrayBufferView` (the data session).
- **P7, MTKR-385.** A coordinator script lists the files and story IDs that unmerged branches and a planned batch share (14; it generalises the 2026-12-12 retro's snippet).

The data session's "no two review buttons read alike" test is already asked for in MTKR-371.

## Calls for Pavel

Two points changed Pavel's own standing rules, so they went to him on a calls page: [Pipeline retro calls](../artifacts/2026-12-20-pipeline-retro-calls/) (on claude.ai: https://claude.ai/artifact/W5ig4iNTEnNrV8zt8qzheJ).

- **C1:** whether a session may ask one short chat question about what the screen shows before a long investigation of a symptom he reported (item 18).
- **C2:** whether to create the YouTrack tag `ai-assisted` through the REST API, or drop the tag step (item 15).

His answers, the same evening:

- **C1: OK.** A session may ask one short chat question about what his screen shows before a long investigation of a symptom he reported, and it keeps investigating meanwhile. *Where:* the global CLAUDE.md's Calls section.
- **C2: no change.** Pavel: "Weird thing is, youtrack already marks the ai-assisted items with an ai-assisted label. Maybe it is something internal to it, and we cannot change this behaviour. All's good, no need to change." So no tag is created, the tag call is dropped for good, and the `🤖 ai-assisted` line stays. *Where:* memory `youtrack-ai-assisted-marker`, the briefs.
- **His note:** managers write as if he watched the chat all the time, and he does not, so they should tone down their per-turn reports, unless that makes the results worse. A turn's message is now a line or two, and the detail stays in the record. *Where:* the global CLAUDE.md's delegation section, the playbook's `SKILL.md` §4 and `ledger-format.md`.

## Not adopted

- **A data-repair checklist** (the data session's proposal) belongs in the private data repository's `repair/README.md`, which that session owns and has already updated. Nothing is added here.
- **Rewriting the memory line that says Pavel's mid-week reset covered Fable only** (16's proposal). That line quotes him, so it stays. A dated note now adds what the Fable session observed.
- **Writing the handover at 70 %** (09's proposal). Pavel's rule is to hand over only over 90 %. The playbook already keeps a snapshot current at wave boundaries, and the send-time update covers what 09 missed.
