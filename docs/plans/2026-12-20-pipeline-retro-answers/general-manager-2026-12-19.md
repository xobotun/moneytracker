# general-manager-2026-12-19 (received 2026-12-20)

Retro from general-manager-2026-12-19: the MoneyLover import, MTKR-366, from design to a push on 2026-12-19/20. That was 28 plan tasks, about 35 merges and roughly 150 subagents. My ledger is .superpowers/sdd/2026-12-19-moneylover/progress.md; reports are in its reports/ folder.

## GOOD
- A peer session with Pavel's real data (import-fixer-1) ran counts-only acceptance checks of the finished engine. It caught two problems no synthetic test had: 67 contested group lines where 21 were right, and my over-strict transfer ruling, which dropped 17 real covers. Its final run confirmed 0 violations and a second import writing 0 units.
- The seeded property test (T18, 600 seeds in about 27 s inside the gate) found four real engine bugs (seeds 61, 385, 832 and 172) that every reviewed task had missed.
- Opus reviewers with probes found an important bug in nearly every engine and store task: T3's tombstone race, T10's lone-leg filter, T12 turning twin transfers into expense plus income, T13's two-device stray rows, T15's R8 overwriting typed amounts, T16's double R8 update, T17's bank-versus-MoneyLover clash on one row, T19's deleted-row count, T20's stale tick, and the final-fixes regression C1.
- Test-writers after implementers found real bugs too: T1's SOURCES map, T15's R8 overwrite, and T19's missing supersede call.
- The store-contract walk (T4) listed 17 store gaps before any store task started. Routed as ROUTE lines, they reached the right briefs.
- `scripts/sdd/task-brief.sh` appending the ledger's ROUTE lines to each brief meant no per-wave docs pass was needed; briefs carried up to 29 routes without any plan edit.
- The pre-flight scan found 2 blocking and 12 important plan problems before wave 1, and it merged the plan from 31 tasks to 28.
- `scripts/merge-task.sh` with the gate never broke main across about 35 merges. Behaviour-change trailers were copied correctly from branch commits.
- A short Python counts-only script over the real export settled the transfer category names (ruling R-transfer-names: recognise by the note, learn categories per file) without asking Pavel anything.
- Deciding calls from Pavel's own earlier answers kept his load to two pages, five calls each, with all five on the second page answered OK.
- When the 5-hour window passed 85 %, holding Opus work and setting a background `sleep` timer until the reset resumed the build twice with no stalled agents.

## BAD
- The plan carried a "get the transfer category names from Pavel" step, and my guessed English names matched 0 rows of the real export. It became pre-flight finding F1 (blocking) and cost a plan-edit round.
- I turned a peer's lead into a ruling without checking it in data ("transfer rows never join splits or covers"). It dropped 17 real covers and the send-plus-fee case, and cost one Opus fix round plus another acceptance run (groups-fix-2, 2026-12-20).
- A Sonnet reviewer (T22) checked out a branch in the main checkout while T23's merge-task.sh held MERGE_HEAD and was running the gate (2026-12-20, about 02:50). The merge survived, but the gate's result was briefly in doubt.
- I reused one implementer as the fixer for T16 across about seven rounds. It died with "Prompt is too long" mid-task, and a fresh agent had to be briefed from scratch.
- I folded the wave-3 seam review into T16's review and ran no seam review for waves 5–7. The advisor flagged it at the end, and the final review and browser pass then found an important bug and a wrong note write on main.
- I merged several fix rounds without a re-review (T22's add_count, T24's fix round, T26, groups-fix-2). The final review later found issues in exactly those areas.
- The final-fixes round changed line pairing and brought back duplicates. A full re-drop of an imported export recreated every Add row (critical C1). The re-review caught it before the merge.
- Wave 7's four page agents shared one headless Playwright browser and resized and navigated each other's pages (T25 reported it). T26's screenshots were inside its worktree and vanished when the merge removed it.
- Several tasks needed fields on the shared `src/import/moneylover/types.ts` mid-wave (T12 `partner`, T15 `update_fields`, T17 `keys` and the `replaces` lists, T13 `stray`). Each needed my explicit permission, and T16 had to copy T17's field verbatim until T17 merged.
- Renumbering the plan after pre-flight left stale task numbers in the workspace rules ("Task 16 reads report-samples" became Task 14). I found it only by chance.
- A fresh fixer read report-samples/ (counts only) although the build rules reserved it for the samples spec.
- The 5-hour window reached 90–93 % twice. Opus work then waited about 1.5 and 2.5 hours.
- My own context reached about 85 % on one 28-task build, mostly from per-event ledger appends and relaying reports.
- Comparing counts with import-fixer-1 caused confusion, because its "21" included transfer rows and its "8" didn't.
- e2e has no Import page spec, so the 22 green e2e tests said nothing about the MoneyLover screens.

## IMPROVE
- Make a final whole-build Opus review, plus a browser pass over the newest UI, explicit last tasks of every plan, run after all fix rounds. Land it in the feature-build-playbook planning.md under "Waves" and in SKILL.md §3. Evidence: the advisor had to ask for it, and it found I1, a wrong write, and then C1.
- Any fix round that changes behaviour, not only words, gets a scoped re-review by the same reviewer before merge. Land it in the playbook's manager-brief.md, task loop step 5. Evidence: four unreviewed fix rounds, and C1.
- Add "never run checkout, switch, reset or stash in the main checkout; read branches with git show or git -C <worktree>" to the playbook's reviewer-rules.md and implementer-rules.md, and to the ticket-pipeline build-brief.md. Evidence: the 2026-12-20 T22 incident.
- Rotate fixers: after about three fix rounds, or when a report says the agent's context is large, start a fresh fixer with a self-contained brief. Land it in the playbook's manager-brief.md. Evidence: T16's implementer died at about 970k tokens.
- When someone can run counts-only checks on the user's real data, plan an acceptance task at the end, and check a peer's or agent's lead in data before turning it into a ruling. Land it in the playbook's planning.md, and in manager-brief.md under "Claims". Evidence: the acceptance runs found two problems, and my unchecked ruling cost a round.
- Give each parallel browser agent its own browser (separate Playwright MCP instances), or run browser checks one at a time. Save screenshots under the session scratchpad, not the worktree. Land it in the playbook's planning.md (browser checks) and the repo CLAUDE.md's Playwright note. Evidence: T25, and T26's lost screenshots.
- Name one owner per wave for shared type files, and let other tasks add optional fields only through a ROUTE line the manager approves. Land it in the playbook's planning.md under "Waves". Evidence: four mid-wave edits to moneylover/types.ts.
- When the plan-edit agent renumbers tasks, it must grep the workspace's rules files and briefs for the old numbers. Land it in the playbook's preflight.md, triage step. Evidence: the stale "Task 16" in implementer-rules.md.
- Document the background `sleep` timer for 5-hour resets, and say "start Opus-heavy waves right after a reset". Land it in the playbook's manager-brief.md, usage checks. Evidence: two resets used this way.
- Allow short counts-only scripts over report-samples/ for the manager, and say so in the repo CLAUDE.md's synthetic-data rule. Evidence: R-transfer-names was settled in minutes this way.
- Add an e2e spec for the Import page with a synthetic MoneyLover file in the repo's e2e/. Evidence: the e2e suite covers no Import screen.
- Let a cheap agent append ledger lines from each report, to keep the manager's context for decisions. Land it in the playbook's ledger-format.md. Evidence: my context reached about 85 %.

## ALREADY CHANGED in the session (don't duplicate)
- The workspace copy `.superpowers/sdd/2026-12-19-moneylover/reviewer-rules.md` got a "Never touch the main checkout" section. The skill's template did not.
- The workspace `implementer-rules.md` got its task number fixed (Task 14's samples spec).
- The T28 docs agent updated the repo CLAUDE.md (MoneyLover in the import lines, staging `ml_missing`, the synthetic-data file list), docs/import-map.md, the design and the stories.
- No changes to global CLAUDE.md, memory, the skill, the ticket-pipeline briefs or scripts/.
