# general-manager-2026-12-14 (received 2026-12-20)

Retro from general-manager-2026-12-14 (session edb7001f, 2026-12-14 to 12-16; ~30 tickets incl. MTKR-291 T1–T4, 312, 317, 324, 330, 313/314; handed over to general-manager-2026-12-16 at 87%).

## 1. GOOD
- Independent Opus reviewers on import-write, sync, budgets and rates branches found real defects on almost every branch: MTKR-312 (wrong fee amounts, then a reopened old pick switching a pocket's followers to Taxes), MTKR-324 (another holder's savings statement folding with Pavel's CSV and stamping that holder's identity on Pavel's rule), MTKR-330 (a 0.00 opening and a same-named pocket letting another holder's lone CSV in unasked), MTKR-317 (a new money-in double count), MTKR-249 (the re-ask downloaded nothing), MTKR-299 (GitHub's real 422 body differed from the fake; a live call confirmed it).
- Re-sending the fix commit to the same reviewer by SendMessage was cheap and found the next layer each time; fresh reviewers would have re-learned the code.
- Reviewers' probe specs left in the scratchpad (e.g. `scratchpad/copy330/.../zzProbe330.spec.ts`) were turned into tagged tests by the builders, which made each fix provable.
- Reviewers giving file:line, a concrete trigger, and mutation runs ("fails with the fix undone") made verdicts trustworthy and easy to brief back.
- Design record first for MTKR-291, then T1 alone, then T2–T4 in parallel with explicit file ownership: four merges, no conflicts, `[known defect]` story markers removed by each task.
- Investigation before build paid off: MTKR-321/322/324 showed "four files at once" was not the trigger, and MTKR-331 showed the staging DB is never reopened, so no wrong fix was built.
- The coordinator deciding calls that follow Pavel's earlier answers and recording them as "Decided (coordinator, date)" in tickets kept Pavel's queue short; only MTKR-330's lone-CSV policy went to him, as a ticket with options.
- `merge-task.sh`'s lock serialised about 35 merges; its flaky-rerun saved several gates.
- Sonnet for small, clear tickets and all mergers (280, 303, 252, 315/302, 332, 333) and Opus for import, sync and data logic was the right split.
- A handover file plus forwarding the in-flight agents' final reports to the successor by SendMessage kept five agents' work from being lost.

## 2. BAD
- Agents told to wait for `.git/merge-task.lock` handed back mid-wait: the MTKR-280 merger (2026-12-15) stopped because another merge held the lock, the MTKR-244 merger handed back twice, and the MTKR-322 fold builder handed back waiting for MTKR-324; each cost a re-dispatch and coordinator turns until I ran the until-loop myself as a background Bash.
- The MTKR-324 builder ran `pkill -f vitest` around 23:00 on 2026-12-15 to stop a hung run, which killed the MTKR-323 merger's gate (exit 143) and another builder's suite; both had to rerun.
- The MTKR-312 builder's first brief said "Do not merge"; my later message telling it to merge was refused by the permission check, which cost a round trip to Pavel ("Merge whenever you want") and a fresh merger.
- The MTKR-280 builder mistook another merge in progress (staged files plus `MERGE_HEAD`) for a dirty tree and stopped short of merging.
- Import-write builders' first designs were wrong and needed two or three review rounds: MTKR-312 (3), MTKR-317 (2 plus a regression from its own fix), MTKR-244 (3), MTKR-324 (3), MTKR-330 (2); each builder used 400–800k tokens, mostly re-entering the same edge cases (kept edits made before the change, splits, two currencies, picks and "Use the bank's amount", CSV plus PDF, own transfers).
- Six to seven concurrent agents running full suites pushed the load to 25–30, causing timeouts (`test-zones.spec.ts`, `breakpoints.spec.ts`, ACCT-03.11/03.12) and failed gates; MTKR-303 needed three gate attempts before MTKR-252 fixed those timeouts.
- Agents left Monitor watchers running after their report and some called the hand-back twice, so I had to TaskStop about eight finished agents and read duplicate reports.
- Long final reports (1,500–3,000 words each) filled the coordinator's context; I reached 87% in about two days, and forwarding reports to the successor duplicated them again.
- The MTKR-281 builder edited CLAUDE.md and put Pavel's ticket comment in it as a quote; Pavel said it was guidance, not a quote, and a second docs commit fixed it.
- MTKR-313 and MTKR-314 were filed in Backlog although they carried "Needed from you" questions, and nothing we wrote to YouTrack was marked as AI-written although it posts under Pavel's account; Pavel asked for both on 2026-12-16.
- I handed over at 87% under the old 80% rule; Pavel said to hand over only over 90%.
- My plan-usage memory said 65%, but Pavel's actual rule is 20% per working day from the reset day; the batch ran at 56% on a Tuesday until he raised this week to 100%.
- The sorter placed MTKR-226 in the transaction dialog (it was `TagEditDialog.vue`) and guessed `GroupCell.vue` for MTKR-295 without checking.
- I missed that MTKR-249 and MTKR-291 T1 both touched `src/components/transactions/rowShared.ts`; it merged cleanly only by luck.

## 3. IMPROVE
- Make `scripts/merge-task.sh` wait for the lock itself (and for `MERGE_HEAD` to clear and the load to drop below a limit) instead of failing, or add `scripts/wait-merge-slot.sh`; the evidence is the repeated mid-wait hand-backs above. Also state in `docs/plans/2026-12-12-ticket-pipeline-briefs/merge-brief.md`: "staged files with `MERGE_HEAD` and a lock are another merge in progress, not a dirty tree; waiting is the job."
- Add "never kill processes other than your own (no `pkill`/`killall`)" to build-brief.md, merge-brief.md and the playbook's reviewer rules, because of the `pkill -f vitest` incident.
- Decide merge ownership at dispatch in build-brief.md and the playbook's manager brief: a builder either merges itself or never does, and merging is given to a fresh merger rather than flipped by a later message, because of the MTKR-312 refusal.
- For import-write, money and sync tickets, have build-brief.md require an edge-case matrix in the builder's own tests before review (kept edits from before the change, splits, two currencies, pick and bank amount, CSV plus PDF, own transfers, deleted or merged categories, Undo); the multi-round reviews above are the evidence.
- Cap agents' final reports at about 400 words, with the full details written to a scratchpad file whose path is in the report, in build-brief.md, merge-brief.md and the global CLAUDE.md delegation section; coordinator context was the binding limit.
- Require in every brief that an agent stops all its background tasks and hands back exactly once.
- Limit concurrent full-suite runs to about four (repo CLAUDE.md or the retro doc): builders iterate with scoped `npx vitest run` and run the full suite once before review, and reviewers keep working in `git archive` copies as they did.
- Add to every brief that writes YouTrack (and the playbook): a ticket with an open "Needed from you" is State Ready For Human, and comments or added sections start with `🤖 ai-assisted`; the tag `ai-assisted` still needs creating once (the MCP cannot create tags).
- Keep "builders list CLAUDE.md facts; the coordinator applies them in one docs pass per batch" and put "do not edit CLAUDE.md" in every brief, because the MTKR-281 slip happened in a brief that lacked it.
- Have the sorter brief (sort-brief.md) verify each named file by grep before listing it.
- Add a small pre-dispatch overlap check (e.g. a script listing `git diff --name-only main...<branch>` overlaps across open branches and planned file lists) to the playbook's manager brief, because of the `rowShared.ts` near-miss.

## Already changed in the session (don't duplicate)
- Memory: `pause-at-plan-usage` (20% per working day counted from the reset day; only Pavel adjusts; 100% for the week of 2026-12-15); `manager-context-handover` (hand over only over 90%); `youtrack-questions-in-description` (Ready For Human whenever such a section is open); new `youtrack-ai-assisted-marker`; new `quotes-fix-typos` (quote Pavel only for decisions, restate guidance plainly); `parallel-ticket-pipeline` (four lessons: waiting is the job, no pkill, no merge-flip by message, keep the same reviewer); `no-live-data-yet` (2026-12-15 confirmation).
- CLAUDE.md (through docs agents): the frozen-clock note after MTKR-311; MTKR-291 facts (category optional on transfers, null part, deletable transfer-only categories, repairTags wording, correction category label); the synthetic-data rule restated without a quote; `repairImages` and `images` in `RECOMPUTED_TABLES` (MTKR-296); part rules' hashed identity and the `revolut|…` family key (MTKR-324). One stale pointer remains, from the MTKR-313/314 review: CLAUDE.md:38 cites `CorrectionDialog.vue:12` for the correction form's ZonePicker, now in `CorrectionFields.vue` (that branch was handed over unmerged).
- Briefs, the playbook skill and scripts: not changed (only test fixes via MTKR-252).
